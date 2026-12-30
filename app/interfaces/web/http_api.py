"""HTTP adapter for email authentication and server-managed sessions."""

from collections.abc import Awaitable, Callable, Iterator
from datetime import UTC, datetime
from time import perf_counter
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5
import hashlib
import logging
import os
from pathlib import Path
import sqlite3
from typing import Annotated
from urllib.parse import urlencode, urlsplit

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from app.application.events import EventNotFoundError
from app.application.participants import DuplicateParticipantError
from app.application.participant_invitations import ParticipantAlreadyLinkedError
from app.infrastructure.database.account_linking_repository import AccountLinkConflict
from app.infrastructure.database.connection import (
    connect,
    migrate,
    transaction,
)
from app.infrastructure.database.mavika_postgres import (
    clear_legacy_mavika_sqlite,
    connect_mavika_postgres,
    migrate_mavika_postgres,
)
from app.infrastructure.database.http_rate_limits_repository import (
    HttpRateLimitsRepository,
)
from app.infrastructure.database.erasure_ledger import (
    AccountErasureLedger,
    ErasureLedgerError,
)
from app.infrastructure.database.privacy_repository import PrivacyRepository
from app.infrastructure.observability import (
    bind_request_id,
    configure_application_logging,
    reset_request_id,
    safe_exception_frames,
)
from app.interfaces.web.constants import SESSION_COOKIE, SESSION_COOKIE_PATH
from app.interfaces.web.dependencies import Dependencies, _email_sender
from app.interfaces.web.operations import router as operations_router
from app.interfaces.web.finance import create_finance_router
from app.interfaces.web.event_tools import create_event_tools_router
from app.interfaces.web.notifications import create_notifications_router
from app.interfaces.web.mavika_friends import create_mavika_friends_router
from app.interfaces.web.mavika_invite_auth import create_mavika_invite_auth_router
from app.interfaces.web.mavika_password_auth import create_mavika_password_auth_router
from app.interfaces.web.mavika_messages import create_mavika_messages_router
from app.interfaces.web.schemas import (
    AcceptParticipantInvitationRequest,
    AddParticipantRequest,
    ChangePasswordRequest,
    CreateEventRequest,
    CreateParticipantInvitationRequest,
    EmailTokenRequest,
    LoginRequest,
    LinkEmailAccountRequest,
    PasswordResetConfirmRequest,
    PasswordResetRequest,
    RegisterRequest,
    TelegramLoginRequest,
    UpdateEventRequest,
)
from app.interfaces.telegram.login_verification import verify_telegram_login
from app.interfaces.web.client_ip import (
    IPNetwork,
    load_trusted_proxy_networks,
    resolve_client_ip,
)
from app.interfaces.web.runtime_config import (
    load_smtp_rate_limit_settings,
    validate_runtime_configuration,
)


logger = logging.getLogger(__name__)


def _log_mavika_postgres_runtime_identity(connection: object) -> None:
    """Log non-secret identity metadata for the active MAVIKA PostgreSQL target."""
    try:
        row = connection.execute(
            """SELECT current_database() AS database_name,
                      current_user AS role_name,
                      inet_server_addr()::text AS server_address,
                      inet_server_port() AS server_port,
                      current_setting('neon.tenant_id', true) AS neon_tenant_id,
                      EXISTS (SELECT 1 FROM mavika_accounts WHERE username_key = 'daniil')
                          AS expected_account_exists"""
        ).fetchone()
        print("MAVIKA_RUNTIME_IDENTITY " + str({key: row[key] for key in ("database_name", "role_name", "server_address", "server_port", "neon_tenant_id", "expected_account_exists")}), flush=True)
        logger.info(
            "MAVIKA PostgreSQL runtime identity",
            extra={
                "event": "mavika.postgres.runtime_identity",
                "database_name": row["database_name"],
                "role_name": row["role_name"],
                "server_address": row["server_address"],
                "server_port": row["server_port"],
                "neon_tenant_id": row["neon_tenant_id"],
                "expected_account_exists": bool(row["expected_account_exists"]),
            },
        )
    except Exception as error:
        logger.warning(
            "MAVIKA PostgreSQL runtime identity check failed",
            extra={
                "event": "mavika.postgres.runtime_identity_failed",
                "exception_type": type(error).__name__,
            },
        )

def _apply_security_headers(response: Response, *, production: bool) -> Response:
    """Apply baseline browser security headers without overriding route policies."""
    response.headers.setdefault("Cache-Control", "no-store")
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=()")
    if production:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
    return response


def _token_fragment_link(base_url: str, token: str) -> str:
    """Build a bearer-token link without placing the token in the HTTP request URL."""
    token_fragment = urlencode({"token": token})
    return f"{base_url.split('#', maxsplit=1)[0]}#{token_fragment}"


def _is_same_origin(candidate: str, request_url: str, *, origin_header: bool) -> bool:
    """Compare an Origin or Referer value with the request's effective origin."""
    if not candidate or candidate != candidate.strip():
        return False
    try:
        supplied = urlsplit(candidate)
        expected = urlsplit(request_url)
        if (
            supplied.scheme.casefold() not in {"http", "https"}
            or not supplied.hostname
            or supplied.username is not None
            or supplied.password is not None
            or expected.scheme.casefold() not in {"http", "https"}
            or not expected.hostname
        ):
            return False
        if origin_header and (supplied.path or supplied.query or supplied.fragment):
            return False
        supplied_port = supplied.port or (443 if supplied.scheme.casefold() == "https" else 80)
        expected_port = expected.port or (443 if expected.scheme.casefold() == "https" else 80)
    except ValueError:
        return False
    return (
        supplied.scheme.casefold() == expected.scheme.casefold()
        and supplied.hostname.casefold() == expected.hostname.casefold()
        and supplied_port == expected_port
    )


GENERIC_REGISTRATION_RESPONSE = {
    "message": "If registration can be completed, verification instructions will be sent."
}


def _demo_login_enabled() -> bool:
    """Keep passwordless demo access explicit and impossible in production."""
    return (
        os.environ.get("APP_ENV", "development").strip().casefold() != "production"
        and os.environ.get("GATHERLY_DEMO_MODE", "").strip().casefold() == "true"
        and os.environ.get("CODESPACES", "").strip().casefold() == "true"
    )


GENERIC_RESET_RESPONSE = {
    "message": (
        "If an eligible account exists for that email address, "
        "password-reset instructions will be sent."
    )
}



def _requester_ip(request: Request) -> str:
    """Return the client IP, trusting forwarding headers only from configured proxies."""
    peer_host = request.client.host if request.client else None
    trusted_proxies: tuple[IPNetwork, ...] = request.app.state.trusted_proxy_networks
    return resolve_client_ip(
        peer_host=peer_host,
        forwarded_for=request.headers.get("x-forwarded-for"),
        trusted_proxies=trusted_proxies,
    )


def _consume_http_rate_limit(
    database_path: str | Path, requester: str, route: str
) -> int | None:
    """Perform blocking SQLite throttling work outside the ASGI event loop."""
    connection = connect(database_path)
    try:
        return HttpRateLimitsRepository(connection).consume(
            requester=requester,
            route=route,
            now=datetime.now(UTC),
            limit=60 if route in {"/offline-sync/commands", "/mavika/conversations"} else 5,
            window_seconds=60,
        )
    finally:
        connection.close()


def _enforce_email_send_rate_limit(
    deps: Dependencies, request: Request, recipient: str, now: datetime
) -> None:
    """Apply a shared, database-backed quota before attempting SMTP delivery."""
    requester = _requester_ip(request)
    retry_after = deps.smtp_rate_limits.consume(
        recipient=recipient, requester=requester, now=now
    )
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many email requests; try again later",
            headers={"Retry-After": str(retry_after)},
        )





def _send_verification_email(
    deps: Dependencies, *, identity_id: str, recipient: str, now: datetime
) -> bool:
    """Deliver a staged verification token before rotating the active token."""
    token, token_id = deps.verification.issue_pending(identity_id=identity_id, now=now)
    verify_url = os.environ.get(
        "EMAIL_VERIFICATION_URL", "http://localhost:8000/verify-email"
    )
    verification_link = _token_fragment_link(verify_url, token)
    try:
        deps.email_sender.send_text(
            recipient=recipient,
            subject="Verify your Gatherly email",
            body=(
                "Confirm your email address using this one-time token:\n\n"
                f"{verification_link}\n\n"
                "If you did not create this account, you can ignore this email."
            ),
        )
    except Exception as error:
        try:
            deps.verification.discard_pending(token_id=token_id, now=now)
        except Exception as cleanup_error:
            logger.error(
                "Failed to discard pending verification token (%s)",
                type(cleanup_error).__name__,
            )
        logger.warning(
            "Registration verification email delivery failed (%s)", type(error).__name__
        )
        return False

    if not deps.verification.activate_pending(token_id=token_id, now=now):
        logger.error("Verification token activation failed after email delivery")
        return False
    return True


def create_app(database_path: str | Path | None = None) -> FastAPI:
    """Create an API app; tests may inject a temporary SQLite database path."""
    configure_application_logging()
    validate_runtime_configuration(os.environ)
    smtp_rate_limit_settings = load_smtp_rate_limit_settings(os.environ)
    app = FastAPI(title="Gatherly Authentication API", version="0.1.0")
    app.state.trusted_proxy_networks = load_trusted_proxy_networks(
        os.environ.get("TRUSTED_PROXY_CIDRS")
    )
    production = (
        os.environ.get("APP_ENV", "development").strip().casefold() == "production"
    )
    rate_limit_paths = {
        "/auth/login",
        "/mavika/auth/activate",
        "/mavika/auth/login",
        "/mavika/auth/recover",
        "/mavika/auth/set-password",
        "/mavika/auth/logout",
        "/mavika/invitations",
        "/auth/demo/login",
        "/auth/telegram/login",
        "/auth/register",
        "/auth/password-reset/request",
        "/auth/password-reset/confirm",
        "/auth/password/change",
        "/auth/verify-email",
        "/auth/verification/request",
        "/participant-invitations/accept",
        "/diagnostics/bug-reports",
        "/account",
        "/account/link/email",
        "/account/link/telegram",
        "/push-subscriptions",
        "/offline-sync/commands",
        "/mavika/friend-requests",
        "/mavika/conversations",
    }

    @app.middleware("http")
    async def validate_browser_origin(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = uuid4().hex
        request.state.request_id = request_id
        context_token = bind_request_id(request_id)
        started_at = perf_counter()

        def finish(response: Response) -> Response:
            response.headers["X-Request-ID"] = request_id
            if request.url.path in {"/", "/index.html", "/auth.html"}:
                response.headers.setdefault(
                    "Content-Security-Policy",
                    "default-src 'self'; style-src 'self'; font-src 'self'; "
                    "img-src 'self' data:; "
                    "script-src 'self' https://telegram.org; "
                    "frame-src https://oauth.telegram.org; connect-src 'self'; "
                    "base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
                )
            secured = _apply_security_headers(response, production=production)
            logger.info(
                "HTTP request completed",
                extra={
                    "request_id": request_id,
                    "event": "http.request.completed",
                    "method": request.method,
                    "path": request.url.path,
                    "status_code": secured.status_code,
                    "duration_ms": round((perf_counter() - started_at) * 1000, 2),
                },
            )
            return secured

        try:
            rate_limit_route = request.url.path
            if rate_limit_route.startswith("/mavika/conversations/"):
                rate_limit_route = "/mavika/conversations"
            elif rate_limit_route.startswith("/mavika/friend-requests/"):
                rate_limit_route = "/mavika/friend-requests"
            elif rate_limit_route.startswith("/mavika/friends/"):
                rate_limit_route = "/mavika/friends"
            if request.method in {"POST", "DELETE"} and (
                rate_limit_route in rate_limit_paths
                or rate_limit_route == "/mavika/friends"
            ):
                requester = _requester_ip(request)
                retry_after = await run_in_threadpool(
                    _consume_http_rate_limit,
                    request.app.state.database_path,
                    requester,
                    rate_limit_route,
                )
                if retry_after is not None:
                    return finish(
                        Response(
                            content='{"detail":"Too many requests; try again later"}',
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            headers={"Retry-After": str(retry_after)},
                            media_type="application/json",
                        )
                    )

            if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
                origin = request.headers.get("origin")
                referer = request.headers.get("referer")
                request_url = os.environ.get("PUBLIC_ORIGIN", "").strip() or str(
                    request.base_url
                )
                if origin is not None:
                    # An explicit Origin takes precedence; malformed, opaque ("null"),
                    # and cross-origin values are rejected rather than ignored.
                    same_origin = _is_same_origin(
                        origin, request_url, origin_header=True
                    )
                elif referer is not None:
                    # Some clients omit Origin but send Referer. Validate its origin.
                    same_origin = _is_same_origin(
                        referer, request_url, origin_header=False
                    )
                else:
                    # Cookie-authenticated state changes must prove their browser
                    # origin. Header-less requests remain available to clients that
                    # do not rely on the server-managed browser session cookie.
                    same_origin = SESSION_COOKIE not in request.cookies
                if not same_origin:
                    return finish(
                        Response(
                            content='{"detail":"Cross-origin request rejected"}',
                            status_code=status.HTTP_403_FORBIDDEN,
                            media_type="application/json",
                        )
                    )

            return finish(await call_next(request))
        except Exception as error:
            logger.error(
                "Unhandled HTTP request exception",
                extra={
                    "request_id": request_id,
                    "event": "http.request.exception",
                    "method": request.method,
                    "path": request.url.path,
                    "exception_type": type(error).__name__,
                    "exception_frames": safe_exception_frames(error),
                },
            )
            return finish(
                JSONResponse(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    content={
                        "detail": "Internal server error",
                        "request_id": request_id,
                    },
                )
            )
        finally:
            reset_request_id(context_token)
    path = database_path or os.environ.get("GATHERLY_DATABASE_PATH", "var/gatherly.sqlite3")
    use_mavika_postgres = database_path is None and bool(os.environ.get("DATABASE_URL", "").strip())
    erasure_ledger = AccountErasureLedger.from_environment(os.environ)
    migration_connection = connect(path)
    try:
        migrate(migration_connection)
        if erasure_ledger is not None:
            # Startup is gated on the external ledger being readable and verified.
            # This also completes any deletion interrupted after the tombstone was
            # replicated but before the SQLite transaction committed.
            events = erasure_ledger.load_events()
            identity_owners = {
                str(row["id"]): str(row["user_id"])
                for row in migration_connection.execute(
                    "SELECT id, user_id FROM auth_identities"
                ).fetchall()
            }
            erasure_ledger.resolve_pending_merge_intents(
                identity_owners=identity_owners, events=events
            )
            events = erasure_ledger.load_events()
            user_ids = [
                str(row["id"])
                for row in migration_connection.execute("SELECT id FROM users").fetchall()
            ]
            privacy_repository = PrivacyRepository(migration_connection)
            for merged_source_id in erasure_ledger.matching_merged_source_user_ids(
                user_ids, events
            ):
                privacy_repository.apply_recorded_erasure(user_id=merged_source_id)
            for erased_user_id in erasure_ledger.matching_user_ids(user_ids, events):
                privacy_repository.apply_recorded_erasure(user_id=erased_user_id)
    finally:
        migration_connection.close()

    if use_mavika_postgres:
        mavika_migration_connection = connect_mavika_postgres()
        try:
            migrate_mavika_postgres(mavika_migration_connection)
            _log_mavika_postgres_runtime_identity(mavika_migration_connection)
        finally:
            mavika_migration_connection.close()

        legacy_connection = connect(path)
        try:
            clear_legacy_mavika_sqlite(legacy_connection)
        finally:
            legacy_connection.close()

    app.state.database_path = path
    app.state.use_mavika_postgres = use_mavika_postgres
    app.state.erasure_ledger = erasure_ledger

    def services(request: Request) -> Iterator[Dependencies]:
        # A connection is never shared across HTTP requests. SQLite still
        # serializes writers, while independent request connections prevent
        # one request's commit/rollback from affecting another request.
        connection = connect(request.app.state.database_path)
        mavika_connection = (
            connect_mavika_postgres() if request.app.state.use_mavika_postgres else None
        )
        try:
            yield Dependencies(
                connection,
                smtp_rate_limit_settings,
                email_sender_factory=_email_sender,
                erasure_ledger=request.app.state.erasure_ledger,
                mavika_connection=mavika_connection,
            )
        finally:
            connection.close()
            if mavika_connection is not None:
                mavika_connection.close()

    ServiceDependency = Annotated[Dependencies, Depends(services)]
    app.include_router(create_finance_router(services))
    app.include_router(create_event_tools_router(services))
    app.include_router(create_notifications_router(services))
    app.include_router(create_mavika_friends_router(services))
    app.include_router(create_mavika_invite_auth_router(services))
    app.include_router(create_mavika_password_auth_router(services))
    app.include_router(create_mavika_messages_router(services))

    @app.get("/verify-email", response_class=HTMLResponse)
    def verify_email_page() -> HTMLResponse:
        """Serve the same-origin email verification page."""
        return HTMLResponse(
            content="""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>Подтверждение почты — Gatherly</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1rem; }
    main { width: min(100%, 28rem); box-sizing: border-box; padding: 1.5rem;
      border: 1px solid #8886; border-radius: 1rem; }
    button { width: 100%; padding: .75rem; margin-top: 1rem; font: inherit; cursor: pointer; }
    #status { min-height: 1.5em; overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <main>
    <h1>Подтвердите электронную почту</h1>
    <p>Это поможет защитить ваш аккаунт Gatherly.</p>
    <button id="verify" type="button">Подтвердить почту</button>
    <p id="status" role="status" aria-live="polite"></p>
    <p><a href="/auth.html">Перейти ко входу</a></p>
  </main>
  <script>
    (() => {
      let token = new URLSearchParams(window.location.hash.slice(1)).get("token") || "";
      window.history.replaceState({}, document.title, window.location.pathname);
      const button = document.getElementById("verify");
      const status = document.getElementById("status");
      button.addEventListener("click", async () => {
        if (!token) {
          status.textContent = "В ссылке нет токена. " +
            "Запросите новое письмо для подтверждения почты.";
          return;
        }
        button.disabled = true;
        try {
          const response = await fetch("/auth/verify-email", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token })
          });
          token = "";
          status.textContent = response.ok
            ? "Почта подтверждена. Теперь можно войти в Gatherly."
            : "Ссылка недействительна, устарела или уже использована. Запросите новое письмо.";
          if (response.ok) button.hidden = true;
        } catch (_) {
          status.textContent = "Ошибка соединения. Проверьте интернет и попробуйте ещё раз.";
        } finally {
          button.disabled = false;
        }
      });
    })();
  </script>
</body>
</html>""",
            headers={
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "Content-Security-Policy": (
                    "default-src 'none'; style-src 'unsafe-inline'; "
                    "script-src 'unsafe-inline'; connect-src 'self'; "
                    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
                ),
            },
        )

    @app.get("/reset-password", response_class=HTMLResponse)
    def reset_password_page() -> HTMLResponse:
        """Serve the same-origin password-reset page."""
        return HTMLResponse(
            content="""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>Сброс пароля — Gatherly</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1rem; }
    main { width: min(100%, 28rem); box-sizing: border-box; padding: 1.5rem;
      border: 1px solid #8886; border-radius: 1rem; }
    label { display: block; margin-top: 1rem; }
    input, button { box-sizing: border-box; width: 100%; padding: .75rem;
      margin-top: .35rem; font: inherit; }
    button { margin-top: 1.25rem; cursor: pointer; }
    #status { min-height: 1.5em; overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <main>
    <h1>Создайте новый пароль</h1>
    <form id="reset-form">
      <label for="password">Новый пароль
        <input id="password" name="password" type="password" autocomplete="new-password"
          minlength="12" maxlength="1024" required>
      </label>
      <button id="submit" type="submit">Сохранить пароль</button>
    </form>
    <p id="status" role="status" aria-live="polite"></p>
    <p><a href="/auth.html">Перейти ко входу</a></p>
  </main>
  <script>
    (() => {
      let token = new URLSearchParams(window.location.hash.slice(1)).get("token") || "";
      window.history.replaceState({}, document.title, window.location.pathname);
      const form = document.getElementById("reset-form");
      const password = document.getElementById("password");
      const button = document.getElementById("submit");
      const status = document.getElementById("status");
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!token) {
          status.textContent = "В ссылке нет токена. " +
            "Запросите новое письмо для сброса пароля.";
          return;
        }
        button.disabled = true;
        try {
          const response = await fetch("/auth/password-reset/confirm", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, new_password: password.value })
          });
          token = "";
          if (response.ok) {
            password.value = "";
            form.hidden = true;
            status.textContent = "Пароль обновлён. Теперь можно войти в Gatherly.";
          } else {
            status.textContent = "Ссылка недействительна, устарела или уже использована. " +
              "Запросите новое письмо для сброса пароля.";
          }
        } catch (_) {
          status.textContent = "Ошибка соединения. Проверьте интернет и попробуйте ещё раз.";
        } finally {
          button.disabled = false;
        }
      });
    })();
  </script>
</body>
</html>""",
            headers={
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "Content-Security-Policy": (
                    "default-src 'none'; style-src 'unsafe-inline'; "
                    "script-src 'unsafe-inline'; connect-src 'self'; "
                    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
                ),
            },
        )

    @app.post("/auth/register", status_code=status.HTTP_202_ACCEPTED)
    def register(
        payload: RegisterRequest, request: Request, deps: ServiceDependency
    ) -> dict[str, str]:
        now = datetime.now(UTC)
        _enforce_email_send_rate_limit(deps, request, payload.email, now)
        try:
            identity = deps.identities.register_email(
                email=payload.email, password=payload.password, now=now
            )
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid registration data") from error
        except sqlite3.IntegrityError:
            # Do not reveal whether this email already belongs to an account.
            return GENERIC_REGISTRATION_RESPONSE
        _send_verification_email(
            deps,
            identity_id=identity.identity_id,
            recipient=identity.provider_subject,
            now=now,
        )
        # Delivery failures use the same public response; the user can request
        # another verification message without learning whether an account exists.
        return GENERIC_REGISTRATION_RESPONSE

    @app.post("/auth/verification/request", status_code=status.HTTP_202_ACCEPTED)
    def request_verification(
        payload: PasswordResetRequest, request: Request, deps: ServiceDependency
    ) -> dict[str, str]:
        normalized_email = payload.email.strip().casefold()
        now = datetime.now(UTC)
        retry_after = deps.smtp_rate_limits.consume(
            recipient=normalized_email,
            requester=_requester_ip(request),
            now=now,
        )
        identity = (
            None
            if retry_after is not None
            else deps.identities.find_identity(
                provider="email", provider_subject=normalized_email
            )
        )
        if identity is not None and identity.verified_at is None:
            _send_verification_email(
                deps,
                identity_id=identity.identity_id,
                recipient=identity.provider_subject,
                now=now,
            )
        return {
            "message": (
                "If an unverified account exists for that email address, "
                "verification instructions will be sent."
            )
        }

    @app.post("/auth/verify-email")
    def verify_email(payload: EmailTokenRequest, deps: ServiceDependency) -> dict[str, str]:
        if not deps.verification.verify(raw_token=payload.token, now=datetime.now(UTC)):
            raise HTTPException(status_code=400, detail="Invalid or expired verification token")
        return {"message": "Email verified"}

    @app.get("/auth/demo/status")
    def demo_login_status() -> dict[str, bool]:
        """Expose only whether the local Codespaces demo button should be shown."""
        return {"enabled": _demo_login_enabled()}

    @app.post("/auth/demo/login")
    def demo_login(response: Response, deps: ServiceDependency) -> dict[str, str]:
        """Issue a normal server-managed session for the isolated demo account."""
        if not _demo_login_enabled():
            raise HTTPException(status_code=404, detail="Not found")

        now = datetime.now(UTC)
        demo_user_id = str(
            uuid5(NAMESPACE_URL, "https://gatherly.local/system/codespaces-demo-user/v1")
        )
        with transaction(deps.connection):
            deps.connection.execute(
                "INSERT INTO users(id, created_at) VALUES (?, ?) "
                "ON CONFLICT(id) DO NOTHING",
                (demo_user_id, now.isoformat()),
            )

        session = deps.sessions.create(user_id=demo_user_id, now=now)
        response.set_cookie(
            key=SESSION_COOKIE,
            value=session.raw_token,
            httponly=True,
            secure=os.environ.get("COOKIE_SECURE", "true").casefold() == "true",
            samesite="lax",
            path=SESSION_COOKIE_PATH,
            max_age=max(0, int((session.expires_at - session.created_at).total_seconds())),
        )
        return {"message": "Signed in to the demo"}
    
    @app.post("/auth/login")
    def login(payload: LoginRequest, response: Response, deps: ServiceDependency) -> dict[str, str]:
        session = deps.authentication.login_email(
            email=payload.email, password=payload.password, now=datetime.now(UTC)
        )
        if session is None:
            raise HTTPException(status_code=401, detail="Invalid email or password")
        response.set_cookie(
            key=SESSION_COOKIE,
            value=session.raw_token,
            httponly=True,
            secure=os.environ.get("COOKIE_SECURE", "true").casefold() == "true",
            samesite="lax",
            path=SESSION_COOKIE_PATH,
            max_age=max(0, int((session.expires_at - session.created_at).total_seconds())),
        )
        return {"message": "Signed in"}

    @app.post("/auth/telegram/login")
    def login_telegram(
        payload: TelegramLoginRequest, response: Response, deps: ServiceDependency
    ) -> dict[str, str]:
        now = datetime.now(UTC)
        bot_token = os.environ.get("TELEGRAM_BOT_TOKEN", "")
        telegram_payload = {
            key: value
            for key, value in payload.model_dump().items()
            if isinstance(value, str)
        }
        if not verify_telegram_login(
            payload=telegram_payload, bot_token=bot_token, now=now
        ):
            raise HTTPException(status_code=401, detail="Invalid Telegram login")
        verified_at = datetime.fromtimestamp(int(payload.auth_date), tz=UTC)
        signature_hash = hashlib.sha256(payload.hash.encode("ascii")).hexdigest()
        try:
            # Keep the one-time-use record only for the Login Widget validity
            # window, while the unique key makes concurrent replays atomic.
            with transaction(deps.connection):
                deps.connection.execute(
                    "DELETE FROM auth_telegram_login_payloads WHERE consumed_at < ?",
                    (datetime.fromtimestamp(now.timestamp() - 600, tz=UTC).isoformat(),),
                )
                deps.connection.execute(
                    "INSERT INTO auth_telegram_login_payloads(payload_hash, consumed_at) "
                    "VALUES (?, ?)",
                    (signature_hash, now.isoformat()),
                )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=401, detail="Invalid Telegram login"
            ) from None
        try:
            session = deps.authentication.login_telegram(
                telegram_subject=payload.id, now=now, verified_at=verified_at
            )
        except ValueError as error:
            raise HTTPException(status_code=401, detail="Invalid Telegram login") from error
        response.set_cookie(
            key=SESSION_COOKIE,
            value=session.raw_token,
            httponly=True,
            secure=os.environ.get("COOKIE_SECURE", "true").casefold() == "true",
            samesite="lax",
            path=SESSION_COOKIE_PATH,
            max_age=max(0, int((session.expires_at - session.created_at).total_seconds())),
        )
        return {"message": "Signed in with Telegram"}

    @app.post("/auth/logout")
    def logout(request: Request, response: Response, deps: ServiceDependency) -> dict[str, str]:
        token = request.cookies.get(SESSION_COOKIE, "")
        deps.authentication.logout(raw_token=token, now=datetime.now(UTC))
        response.delete_cookie(
            key=SESSION_COOKIE,
            httponly=True,
            secure=os.environ.get("COOKIE_SECURE", "true").casefold() == "true",
            samesite="lax",
            path=SESSION_COOKIE_PATH,
        )
        return {"message": "Signed out"}

    @app.get("/auth/me")
    def current_user(request: Request, deps: ServiceDependency) -> dict[str, str]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        return {"user_id": user_id}

    @app.get("/account/identities")
    def list_account_identities(
        request: Request, deps: ServiceDependency
    ) -> list[dict[str, str | bool | None]]:
        """Return provider labels and safe identifiers for the signed-in account."""
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        return [
            {
                "provider": identity.provider,
                "identifier": (
                    identity.provider_subject if identity.provider == "email" else None
                ),
                "verified": identity.verified_at is not None,
            }
            for identity in deps.identities.list_for_user_id(user_id=user_id)
        ]

    @app.get("/account/link/config")
    def account_link_config() -> dict[str, str]:
        """Expose only the public Telegram bot username needed by the Login Widget."""
        username = os.environ.get("TELEGRAM_BOT_USERNAME", "").strip().lstrip("@")
        if (
            not 5 <= len(username) <= 32
            or not username[0].isalpha()
            or not all(character.isalnum() or character == "_" for character in username)
        ):
            username = ""
        return {"telegram_bot_username": username}

    @app.post("/account/link/email")
    def link_email_account(
        payload: LinkEmailAccountRequest,
        request: Request,
        response: Response,
        deps: ServiceDependency,
    ) -> dict[str, str]:
        """Merge a separately authenticated, verified email account into this account."""
        token = request.cookies.get(SESSION_COOKIE, "")
        now = datetime.now(UTC)
        target_user_id = deps.authentication.resolve_session(raw_token=token, now=now)
        if target_user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        if not deps.sessions.is_recently_authenticated(
            raw_token=token, now=now, max_age_seconds=600
        ):
            raise HTTPException(status_code=403, detail="Sign in again before linking accounts")

        identity = deps.identities.authenticate_email(
            email=payload.email, password=payload.password
        )
        if identity is None:
            raise HTTPException(status_code=401, detail="Second account verification failed")
        # Authentication may transparently upgrade a legacy password hash. Re-read
        # the identity so the transactional merge compares against the current hash.
        identity = deps.identities.find_identity(
            provider="email", provider_subject=identity.provider_subject
        )
        if identity is None or identity.verified_at is None or identity.password_hash is None:
            raise HTTPException(status_code=401, detail="Second account verification failed")
        if deps.erasure_ledger is None:
            raise HTTPException(
                status_code=503,
                detail="Account linking is unavailable until the erasure ledger is configured",
            )
        try:
            ledger_synced = deps.account_linking.merge_accounts(
                target_user_id=target_user_id,
                source_user_id=identity.user_id,
                proof_identity_id=identity.identity_id,
                proof_provider="email",
                expected_password_hash=identity.password_hash,
                now=now,
                erasure_ledger=deps.erasure_ledger,
            )
        except ErasureLedgerError:
            logger.error("Account linking blocked because merge intent replication failed")
            raise HTTPException(
                status_code=503,
                detail="Account linking could not be durably recorded; please retry",
            ) from None
        except AccountLinkConflict as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        if not ledger_synced:
            logger.error("Account merge committed with remote ledger resolution pending")

        session = deps.sessions.create(user_id=target_user_id, now=now)
        response.set_cookie(
            key=SESSION_COOKIE,
            value=session.raw_token,
            httponly=True,
            secure=os.environ.get("COOKIE_SECURE", "true").casefold() == "true",
            samesite="lax",
            path=SESSION_COOKIE_PATH,
            max_age=max(0, int((session.expires_at - session.created_at).total_seconds())),
        )
        return {"message": "Email account linked; previous sessions were revoked"}

    @app.post("/account/link/telegram")
    def link_telegram_account(
        payload: TelegramLoginRequest,
        request: Request,
        response: Response,
        deps: ServiceDependency,
    ) -> dict[str, str]:
        """Merge the account proven by a fresh, signed Telegram Login Widget payload."""
        token = request.cookies.get(SESSION_COOKIE, "")
        now = datetime.now(UTC)
        target_user_id = deps.authentication.resolve_session(raw_token=token, now=now)
        if target_user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        if not deps.sessions.is_recently_authenticated(
            raw_token=token, now=now, max_age_seconds=600
        ):
            raise HTTPException(status_code=403, detail="Sign in again before linking accounts")

        telegram_payload = {
            key: value
            for key, value in payload.model_dump().items()
            if isinstance(value, str)
        }
        bot_token = os.environ.get("TELEGRAM_BOT_TOKEN", "")
        if not verify_telegram_login(
            payload=telegram_payload, bot_token=bot_token, now=now
        ):
            raise HTTPException(status_code=401, detail="Second account verification failed")
        try:
            verified_timestamp = int(payload.auth_date)
            verified_at = datetime.fromtimestamp(verified_timestamp, tz=UTC)
        except (ValueError, OverflowError):
            raise HTTPException(
                status_code=401, detail="Second account verification failed"
            ) from None
        age_seconds = (now - verified_at).total_seconds()
        if age_seconds < 0 or age_seconds > 300:
            raise HTTPException(status_code=401, detail="Telegram confirmation has expired")

        signature_hash = hashlib.sha256(payload.hash.encode("ascii")).hexdigest()
        try:
            with transaction(deps.connection):
                deps.connection.execute(
                    "DELETE FROM auth_telegram_login_payloads WHERE consumed_at < ?",
                    (datetime.fromtimestamp(now.timestamp() - 600, tz=UTC).isoformat(),),
                )
                deps.connection.execute(
                    """INSERT INTO auth_telegram_login_payloads(payload_hash, consumed_at)
                       VALUES (?, ?)""",
                    (signature_hash, now.isoformat()),
                )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=401, detail="Second account verification failed"
            ) from None

        identity = deps.identities.find_identity(
            provider="telegram", provider_subject=payload.id
        )
        if identity is None or identity.verified_at is None:
            raise HTTPException(status_code=401, detail="No existing Telegram account was found")
        if deps.erasure_ledger is None:
            raise HTTPException(
                status_code=503,
                detail="Account linking is unavailable until the erasure ledger is configured",
            )
        try:
            ledger_synced = deps.account_linking.merge_accounts(
                target_user_id=target_user_id,
                source_user_id=identity.user_id,
                proof_identity_id=identity.identity_id,
                proof_provider="telegram",
                expected_password_hash=None,
                now=now,
                erasure_ledger=deps.erasure_ledger,
            )
        except ErasureLedgerError:
            logger.error("Account linking blocked because merge intent replication failed")
            raise HTTPException(
                status_code=503,
                detail="Account linking could not be durably recorded; please retry",
            ) from None
        except AccountLinkConflict as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        if not ledger_synced:
            logger.error("Account merge committed with remote ledger resolution pending")

        session = deps.sessions.create(user_id=target_user_id, now=now)
        response.set_cookie(
            key=SESSION_COOKIE,
            value=session.raw_token,
            httponly=True,
            secure=os.environ.get("COOKIE_SECURE", "true").casefold() == "true",
            samesite="lax",
            path=SESSION_COOKIE_PATH,
            max_age=max(0, int((session.expires_at - session.created_at).total_seconds())),
        )
        return {"message": "Telegram account linked; previous sessions were revoked"}

    @app.get("/account/export")
    def export_account_data(request: Request, deps: ServiceDependency) -> JSONResponse:
        """Download a portable account-data export without credential secrets."""
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        exported = deps.privacy.export_user_data(user_id=user_id)
        if exported is None:
            raise HTTPException(status_code=404, detail="Account not found")
        return JSONResponse(
            content=exported,
            headers={
                "Content-Disposition": 'attachment; filename="gatherly-account-export.json"'
            },
        )

    @app.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
    def delete_account(
        request: Request,
        response: Response,
        deps: ServiceDependency,
    ) -> Response:
        """Erase the account after explicit confirmation and fresh authentication."""
        token = request.cookies.get(SESSION_COOKIE, "")
        now = datetime.now(UTC)
        user_id = deps.authentication.resolve_session(raw_token=token, now=now)
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        if request.headers.get("x-account-deletion-confirmation") != "DELETE":
            raise HTTPException(
                status_code=400,
                detail="Explicit account deletion confirmation is required",
            )
        if not deps.sessions.is_recently_authenticated(
            raw_token=token,
            now=now,
            max_age_seconds=600,
        ):
            raise HTTPException(
                status_code=403,
                detail="Sign in again before deleting your account",
            )
        if deps.erasure_ledger is None:
            raise HTTPException(
                status_code=503,
                detail="Account deletion is unavailable until the erasure ledger is configured",
            )
        try:
            deleted = deps.privacy.delete_user_account(
                user_id=user_id,
                erasure_ledger=deps.erasure_ledger,
            )
        except ErasureLedgerError:
            logger.error("Account deletion blocked because erasure ledger replication failed")
            raise HTTPException(
                status_code=503,
                detail="Account deletion could not be durably recorded; please retry",
            ) from None
        if not deleted:
            raise HTTPException(status_code=404, detail="Account not found")
        response.delete_cookie(
            key=SESSION_COOKIE,
            httponly=True,
            secure=os.environ.get("COOKIE_SECURE", "true").casefold() == "true",
            samesite="lax",
            path=SESSION_COOKIE_PATH,
        )
        response.status_code = status.HTTP_204_NO_CONTENT
        return response

    @app.post("/auth/password/change")
    def change_password(
        payload: ChangePasswordRequest,
        request: Request,
        response: Response,
        deps: ServiceDependency,
    ) -> dict[str, str]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        changed = deps.identities.change_email_password(
            user_id=user_id,
            current_password=payload.current_password,
            new_password=payload.new_password,
            now=datetime.now(UTC),
        )
        if not changed:
            raise HTTPException(status_code=400, detail="Current password is incorrect")
        response.delete_cookie(
            key=SESSION_COOKIE,
            httponly=True,
            secure=os.environ.get("COOKIE_SECURE", "true").casefold() == "true",
            samesite="lax",
            path=SESSION_COOKIE_PATH,
        )
        return {"message": "Password updated; sign in again"}


    @app.post("/events", status_code=status.HTTP_201_CREATED)
    def create_event(
        payload: CreateEventRequest, request: Request, deps: ServiceDependency
    ) -> dict[str, str | None]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        try:
            event = deps.events.create_event(
                owner_id=user_id,
                title=payload.title,
                starts_at=payload.starts_at,
            )
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid event data") from error
        return {
            "id": str(event.id),
            "title": event.title,
            "starts_at": event.starts_at.isoformat() if event.starts_at else None,
            "created_at": event.created_at.isoformat(),
        }

    @app.get("/events")
    def list_events(request: Request, deps: ServiceDependency) -> list[dict[str, str | None]]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        events = deps.events.list_events(owner_id=user_id)
        return [
            {
                "id": str(event.id),
                "title": event.title,
                "starts_at": event.starts_at.isoformat() if event.starts_at else None,
                "created_at": event.created_at.isoformat(),
            }
            for event in events
        ]

    @app.get("/events/{event_id}")
    def get_event(
        event_id: UUID, request: Request, deps: ServiceDependency
    ) -> dict[str, str | None]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(raw_token=token, now=datetime.now(UTC))
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        try:
            event = deps.events.get_event(event_id=event_id, owner_id=user_id)
        except EventNotFoundError as error:
            raise HTTPException(status_code=404, detail="Event not found") from error
        return {
            "id": str(event.id),
            "title": event.title,
            "starts_at": event.starts_at.isoformat() if event.starts_at else None,
            "created_at": event.created_at.isoformat(),
        }

    @app.patch("/events/{event_id}")
    def update_event(
        event_id: UUID,
        payload: UpdateEventRequest,
        request: Request,
        deps: ServiceDependency,
    ) -> dict[str, str | None]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        try:
            event = deps.events.update_event(
                event_id=event_id, owner_id=user_id,
                title=payload.title, starts_at=payload.starts_at,
            )
        except EventNotFoundError as error:
            raise HTTPException(status_code=404, detail="Event not found") from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid event data") from error
        deps.notifications.clear_pending_event_reminders(event_id=str(event_id))
        notification_time = datetime.now(UTC)
        linked_participants = deps.participants.list_participants(
            event_id=event_id, owner_id=user_id
        )
        for participant in linked_participants:
            recipient_id = (
                str(participant.linked_user_id) if participant.linked_user_id else None
            )
            if recipient_id is None or recipient_id == user_id:
                continue
            preferences = deps.notifications.get_preferences(user_id=recipient_id)
            if preferences["event_updates_enabled"]:
                deps.notifications.create(
                    user_id=recipient_id,
                    event_id=str(event_id),
                    kind="event_updated",
                    title="Встреча обновлена",
                    body=f"Встреча «{event.title}» была изменена.",
                    dedupe_key=f"event-updated:{event_id}:{recipient_id}:{notification_time.isoformat()}",
                    now=notification_time,
                )
        return {
            "id": str(event.id), "title": event.title,
            "starts_at": event.starts_at.isoformat() if event.starts_at else None,
            "created_at": event.created_at.isoformat(),
        }

    @app.delete("/events/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_event(
        event_id: UUID, request: Request, deps: ServiceDependency
    ) -> Response:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        try:
            deps.events.delete_event(event_id=event_id, owner_id=user_id)
        except EventNotFoundError as error:
            raise HTTPException(status_code=404, detail="Event not found") from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/events/{event_id}/participants", status_code=status.HTTP_201_CREATED)
    def add_event_participant(
        event_id: UUID,
        payload: AddParticipantRequest,
        request: Request,
        deps: ServiceDependency,
    ) -> dict[str, str]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        try:
            participant = deps.participants.add_participant(
                event_id=event_id,
                owner_id=user_id,
                display_name=payload.display_name,
            )
        except EventNotFoundError as error:
            raise HTTPException(status_code=404, detail="Event not found") from error
        except DuplicateParticipantError as error:
            raise HTTPException(status_code=409, detail="Participant already exists") from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid participant data") from error
        event = deps.events.get_event(event_id=event_id, owner_id=user_id)
        notification_time = datetime.now(UTC)
        for existing_participant in deps.participants.list_participants(
            event_id=event_id, owner_id=user_id
        ):
            recipient_id = (
                str(existing_participant.linked_user_id)
                if existing_participant.linked_user_id else None
            )
            if recipient_id is None or recipient_id == user_id:
                continue
            try:
                preferences = deps.notifications.get_preferences(user_id=recipient_id)
                if preferences["participant_added_enabled"]:
                    deps.notifications.create(
                        user_id=recipient_id,
                        event_id=str(event_id),
                        kind="participant_added",
                        title="Новый участник встречи",
                        body=(
                            f"К встрече «{event.title}» добавлен участник: "
                            f"{participant.display_name}."
                        ),
                        dedupe_key=(
                            f"participant-added:{participant.id}:{recipient_id}"
                        ),
                        now=notification_time,
                    )
            except Exception as error:
                # Participant creation has already committed. A secondary inbox
                # failure must not turn a successful mutation into an HTTP error.
                logger.warning(
                    "Participant-added notification creation failed (%s)",
                    type(error).__name__,
                )
        return {
            "id": str(participant.id),
            "event_id": str(participant.event_id),
            "display_name": participant.display_name,
            "added_at": participant.added_at.isoformat(),
        }

    @app.delete(
        "/events/{event_id}/participants/{participant_id}",
        status_code=status.HTTP_204_NO_CONTENT,
    )
    def remove_event_participant(
        event_id: UUID,
        participant_id: UUID,
        request: Request,
        deps: ServiceDependency,
    ) -> Response:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        try:
            deps.participants.remove_participant(
                event_id=event_id, owner_id=user_id, participant_id=participant_id
            )
        except EventNotFoundError as error:
            raise HTTPException(status_code=404, detail="Event not found") from error
        except LookupError as error:
            raise HTTPException(status_code=404, detail="Participant not found") from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.get("/events/{event_id}/participants")
    def list_event_participants(
        event_id: UUID, request: Request, deps: ServiceDependency
    ) -> list[dict[str, str]]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        try:
            participants = deps.participants.list_participants(
                event_id=event_id, owner_id=user_id
            )
        except EventNotFoundError as error:
            raise HTTPException(status_code=404, detail="Event not found") from error
        return [
            {
                "id": str(participant.id),
                "event_id": str(participant.event_id),
                "display_name": participant.display_name,
                "added_at": participant.added_at.isoformat(),
            }
            for participant in participants
        ]

    @app.post(
        "/events/{event_id}/participants/{participant_id}/invitation",
        status_code=status.HTTP_201_CREATED,
    )
    def create_participant_invitation(
        event_id: UUID,
        participant_id: UUID,
        payload: CreateParticipantInvitationRequest,
        request: Request,
        deps: ServiceDependency,
    ) -> dict[str, str]:
        token = request.cookies.get(SESSION_COOKIE, "")
        owner_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if owner_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        now = datetime.now(UTC)
        _enforce_email_send_rate_limit(deps, request, payload.email, now)
        try:
            created = deps.participant_invitations.create_invitation(
                event_id=event_id,
                participant_id=participant_id,
                owner_id=owner_id,
                target_email=payload.email,
                now=now,
            )
        except EventNotFoundError as error:
            raise HTTPException(status_code=404, detail="Event not found") from error
        except LookupError as error:
            raise HTTPException(status_code=404, detail="Participant not found") from error
        except ParticipantAlreadyLinkedError as error:
            raise HTTPException(status_code=409, detail="Participant is already linked") from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid invitation data") from error

        invitation_url = os.environ.get(
            "PARTICIPANT_INVITATION_URL", "http://localhost:8000/accept-invitation"
        )
        # Put the bearer token in the fragment so it is not sent in the HTTP request URL.
        link = f"{invitation_url}#{urlencode({'token': created.raw_token})}"
        try:
            deps.email_sender.send_text(
                recipient=created.invitation.target_email,
                subject="You have a Gatherly participant invitation",
                body=(
                    "An event owner invited you to link your Gatherly account to an "
                    "event participant record.\n\n"
                    f"Sign in to Gatherly and open this link to accept the invitation:\n{link}\n\n"
                    "The link expires in seven days and can be used only once."
                ),
            )
        except Exception as error:
            # Keep operational visibility without logging recipient, token, or message.
            logger.warning(
                "Invitation email delivery failed (%s)", type(error).__name__
            )
            # A failed delivery must not leave the newly issued token usable.
            try:
                revoked = deps.participant_invitations.revoke_invitation(
                    event_id=event_id,
                    invitation_id=created.invitation.id,
                    owner_id=owner_id,
                    now=datetime.now(UTC),
                )
            except Exception:
                revoked = False
            if not revoked:
                raise HTTPException(
                    status_code=500,
                    detail="Invitation delivery failed and invitation state could not be confirmed",
                ) from None
            raise HTTPException(
                status_code=503, detail="Invitation email delivery is unavailable"
            ) from None
        return {
            "id": str(created.invitation.id),
            "expires_at": created.invitation.expires_at.isoformat(),
            "message": "Invitation sent",
        }

    @app.delete(
        "/events/{event_id}/participant-invitations/{invitation_id}",
        status_code=status.HTTP_204_NO_CONTENT,
    )
    def revoke_participant_invitation(
        event_id: UUID,
        invitation_id: UUID,
        request: Request,
        deps: ServiceDependency,
    ) -> Response:
        token = request.cookies.get(SESSION_COOKIE, "")
        owner_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if owner_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        try:
            revoked = deps.participant_invitations.revoke_invitation(
                event_id=event_id,
                invitation_id=invitation_id,
                owner_id=owner_id,
                now=datetime.now(UTC),
            )
        except EventNotFoundError as error:
            raise HTTPException(status_code=404, detail="Event not found") from error
        if not revoked:
            raise HTTPException(status_code=404, detail="Invitation not found")
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.get("/accept-invitation", response_class=HTMLResponse)
    def accept_invitation_page() -> HTMLResponse:
        """Serve a minimal same-origin page for signing in and accepting an invite."""
        return HTMLResponse(
            content="""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>Accept Gatherly invitation</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center;
      padding: 1rem; }
    main { width: min(100%, 28rem); box-sizing: border-box; padding: 1.5rem;
      border: 1px solid #8886; border-radius: 1rem; }
    h1 { font-size: 1.5rem; margin-top: 0; }
    label { display: block; margin-top: 1rem; }
    input, button { box-sizing: border-box; width: 100%; padding: .75rem;
      margin-top: .35rem; font: inherit; }
    button { margin-top: 1.25rem; cursor: pointer; }
    #status { min-height: 1.5em; overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <main>
    <h1>Accept your Gatherly invitation</h1>
    <p>Sign in to the account whose verified email received this invitation.</p>
    <form id="accept-form">
      <div id="credentials">
        <label for="email">Email
          <input id="email" name="email" type="email"
            autocomplete="username" required maxlength="254">
        </label>
        <label for="password">Password
          <input id="password" name="password" type="password"
            autocomplete="current-password" required maxlength="1024">
        </label>
      </div>
      <button id="submit" type="submit">Sign in and accept invitation</button>
    </form>
    <p id="status" role="status" aria-live="polite"></p>
  </main>
  <script>
    (() => {
      const token = new URLSearchParams(window.location.hash.slice(1)).get("token") || "";
      window.history.replaceState({}, document.title, window.location.pathname);
      const form = document.getElementById("accept-form");
      const credentials = document.getElementById("credentials");
      const email = document.getElementById("email");
      const password = document.getElementById("password");
      const button = document.getElementById("submit");
      const status = document.getElementById("status");
      let authenticated = false;

      const showStatus = (message) => { status.textContent = message; };
      fetch("/auth/me", { credentials: "same-origin" })
        .then((response) => {
          if (response.ok) {
            authenticated = true;
            credentials.hidden = true;
            email.disabled = true;
            password.disabled = true;
            button.textContent = "Accept invitation";
          }
        })
        .catch(() => {});

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!token) {
          showStatus("This invitation link is missing its token. " +
            "Ask the event owner for a new invitation.");
          return;
        }
        button.disabled = true;
        try {
          if (!authenticated) {
            const login = await fetch("/auth/login", {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email: email.value, password: password.value })
            });
            if (!login.ok) {
              showStatus(login.status === 401
                ? "Email or password is incorrect. Check the account and try again."
                : "Could not sign in. Please try again.");
              return;
            }
            authenticated = true;
          }
          const acceptance = await fetch("/participant-invitations/accept", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token })
          });
          if (acceptance.ok) {
            showStatus("Invitation accepted. This participant record " +
              "is now linked to your account.");
            form.hidden = true;
          } else if (acceptance.status === 400) {
            showStatus("This invitation is invalid, expired, revoked, or already used. " +
              "Ask the event owner for a new one.");
          } else if (acceptance.status === 401) {
            authenticated = false;
            credentials.hidden = false;
            email.disabled = false;
            password.disabled = false;
            showStatus("Please sign in to accept this invitation.");
          } else {
            showStatus("Could not accept the invitation. Please try again later.");
          }
        } catch (_) {
          showStatus("Network error. Check your connection and try again.");
        } finally {
          button.disabled = false;
        }
      });
    })();
  </script>
</body>
</html>""",
            headers={
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "Content-Security-Policy": (
                    "default-src 'none'; style-src 'unsafe-inline'; "
                    "script-src 'unsafe-inline'; connect-src 'self'; "
                    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
                ),
            },
        )

    @app.post("/participant-invitations/accept")
    def accept_participant_invitation(
        payload: AcceptParticipantInvitationRequest,
        request: Request,
        deps: ServiceDependency,
    ) -> dict[str, str]:
        token = request.cookies.get(SESSION_COOKIE, "")
        user_id = deps.authentication.resolve_session(
            raw_token=token, now=datetime.now(UTC)
        )
        if user_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        accepted = deps.participant_invitations.accept_invitation(
            raw_token=payload.token,
            authenticated_user_id=user_id,
            now=datetime.now(UTC),
        )
        if not accepted:
            raise HTTPException(status_code=400, detail="Invalid or unavailable invitation")
        return {"message": "Invitation accepted"}

    @app.post("/auth/password-reset/request", status_code=status.HTTP_202_ACCEPTED)
    def request_password_reset(
        payload: PasswordResetRequest, request: Request, deps: ServiceDependency
    ) -> dict[str, str]:
        normalized_email = payload.email.strip().casefold()
        now = datetime.now(UTC)
        retry_after = deps.smtp_rate_limits.consume(
            recipient=normalized_email,
            requester=_requester_ip(request),
            now=now,
        )
        if retry_after is None:
            deps.reset_requests.request(email=normalized_email, now=now)
        return GENERIC_RESET_RESPONSE

    @app.post("/auth/password-reset/confirm")
    def confirm_password_reset(
        payload: PasswordResetConfirmRequest, deps: ServiceDependency
    ) -> dict[str, str]:
        changed = deps.resets.reset_password(
            raw_token=payload.token,
            new_password=payload.new_password,
            now=datetime.now(UTC),
        )
        if not changed:
            raise HTTPException(status_code=400, detail="Invalid or expired reset token")
        return {"message": "Password updated"}


    app.include_router(operations_router)

    static_directory = Path(__file__).resolve().parent / "static"

    @app.get("/manifest.webmanifest")
    def get_pwa_manifest() -> Response:
        return Response(
            content=(static_directory / "manifest.webmanifest").read_text(encoding="utf-8"),
            media_type="application/manifest+json",
            headers={"Cache-Control": "public, max-age=3600"},
        )

    app.mount(
        "/",
        StaticFiles(directory=static_directory, html=True),
        name="frontend",
    )
    return app


app = create_app()
