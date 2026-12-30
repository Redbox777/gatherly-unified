"""MAVIKA username/password authentication and recovery endpoints."""

import hashlib
import logging
import hmac
import secrets
from collections.abc import Callable, Iterator
from datetime import UTC, datetime

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.infrastructure.database.mavika_postgres import mavika_transaction
from app.interfaces.web.dependencies import Dependencies

logger = logging.getLogger(__name__)

_HASHER = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)


class SetPasswordPayload(BaseModel):
    password: str = Field(min_length=12, max_length=1024)


class LoginPayload(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=1, max_length=1024)


class RecoverPayload(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    recovery_key: str = Field(min_length=20, max_length=256)
    new_password: str = Field(min_length=12, max_length=1024)


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


def _recovery_key() -> str:
    return "MVK-REC-" + secrets.token_urlsafe(32)


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _user_id(request: Request, deps: Dependencies) -> tuple[str, str]:
    header = request.headers.get("authorization", "")
    token = header[7:].strip() if header.startswith("Bearer ") else ""
    user_id = deps.mavika_authentication.resolve_session(raw_token=token, now=datetime.now(UTC))
    if user_id is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return user_id, token


def create_mavika_password_auth_router(
    services: Callable[..., Iterator[Dependencies]],
) -> APIRouter:
    router = APIRouter(prefix="/mavika/auth", tags=["MAVIKA authentication"])
    ServiceDependency = Depends(services)

    @router.post("/set-password")
    def set_password(
        payload: SetPasswordPayload, request: Request, deps: Dependencies = ServiceDependency
    ) -> dict[str, str]:
        user_id, _ = _user_id(request, deps)
        row = deps.mavika_connection.execute(
            "SELECT password_hash FROM mavika_accounts WHERE user_id = ?", (user_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="MAVIKA account not found")
        if row["password_hash"] is not None:
            raise HTTPException(status_code=409, detail="Password is already configured")
        recovery = _recovery_key()
        with mavika_transaction(deps.mavika_connection):
            cursor = deps.mavika_connection.execute(
                """UPDATE mavika_accounts SET password_hash = ?, recovery_key_hash = ?
                   WHERE user_id = ? AND password_hash IS NULL""",
                (_HASHER.hash(payload.password), _digest(recovery), user_id),
            )
        if cursor.rowcount != 1:
            raise HTTPException(status_code=409, detail="Password was configured concurrently")
        return {"recovery_key": recovery}

    @router.post("/login")
    def login(payload: LoginPayload, deps: Dependencies = ServiceDependency) -> dict[str, str]:
        row = deps.mavika_connection.execute(
            "SELECT user_id, password_hash FROM mavika_accounts WHERE username_key = ?",
            (payload.username.strip().casefold(),),
        ).fetchone()
        if row is None or not row["password_hash"]:
            raise HTTPException(status_code=401, detail="Invalid username or password")
        stored = str(row["password_hash"])
        try:
            valid: bool = _HASHER.verify(stored, payload.password)
        except (VerifyMismatchError, VerificationError, InvalidHashError):
            valid = False
        if not valid:
            raise HTTPException(status_code=401, detail="Invalid username or password")
        user_id = str(row["user_id"])
        if _HASHER.check_needs_rehash(stored):
            deps.mavika_connection.execute(
                "UPDATE mavika_accounts SET password_hash = ? WHERE user_id = ?",
                (_HASHER.hash(payload.password), user_id),
            )
        session = deps.mavika_sessions.create(user_id=user_id, now=datetime.now(UTC))
        return {
            "user_id": user_id, "access_token": session.raw_token,
            "token_type": "Bearer", "expires_at": session.expires_at.isoformat(),
        }

    @router.post("/recover")
    def recover(payload: RecoverPayload, deps: Dependencies = ServiceDependency) -> dict[str, str]:
        row = deps.mavika_connection.execute(
            "SELECT user_id, recovery_key_hash FROM mavika_accounts WHERE username_key = ?",
            (payload.username.strip().casefold(),),
        ).fetchone()
        # Recovery keys are URL-safe ASCII tokens; discard transport whitespace only.
        # Preserve case and every non-whitespace character exactly.
        normalized_key = "".join(payload.recovery_key.split())
        supplied = _digest(normalized_key)
        username_found = row is not None
        recovery_hash_matches = bool(
            row is not None
            and hmac.compare_digest(str(row["recovery_key_hash"] or ""), supplied)
        )
        # Temporary diagnostic: record only booleans, never username, key, or hashes.
        logger.info(
            "MAVIKA recovery credential check",
            extra={
                "event": "mavika.auth.recovery_check",
                "username_found": username_found,
                "recovery_hash_matches": recovery_hash_matches,
            },
        )
        if not username_found or not recovery_hash_matches:
            raise HTTPException(status_code=401, detail="Invalid recovery credentials")
        user_id = str(row["user_id"])
        replacement = _recovery_key()
        now = datetime.now(UTC)
        with mavika_transaction(deps.mavika_connection):
            changed = deps.mavika_connection.execute(
                """UPDATE mavika_accounts SET password_hash = ?, recovery_key_hash = ?
                   WHERE user_id = ? AND recovery_key_hash = ?""",
                (_HASHER.hash(payload.new_password), _digest(replacement), user_id, supplied),
            )
            if changed.rowcount != 1:
                raise HTTPException(status_code=409, detail="Recovery key was already used")
            deps.mavika_connection.execute(
                "UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
                (now.isoformat(), user_id),
            )
        session = deps.mavika_sessions.create(user_id=user_id, now=now)
        return {
            "user_id": user_id, "access_token": session.raw_token,
            "token_type": "Bearer", "expires_at": session.expires_at.isoformat(),
            "recovery_key": replacement,
        }

    @router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
    def logout(request: Request, deps: Dependencies = ServiceDependency) -> None:
        _, token = _user_id(request, deps)
        if not deps.mavika_sessions.revoke(raw_token=token, now=datetime.now(UTC)):
            raise HTTPException(status_code=401, detail="Session is no longer active")

    @router.get("/sessions")
    def list_sessions(
        request: Request, deps: Dependencies = ServiceDependency
    ) -> list[dict[str, object]]:
        user_id, _ = _user_id(request, deps)
        rows = deps.mavika_connection.execute(
            """SELECT id, created_at, expires_at, revoked_at FROM auth_sessions
               WHERE user_id = ? ORDER BY created_at DESC""",
            (user_id,),
        ).fetchall()
        return [
            {"session_id": str(row["id"]), "created_at": str(row["created_at"]),
             "expires_at": str(row["expires_at"]), "revoked": row["revoked_at"] is not None}
            for row in rows
        ]

    @router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
    def revoke_session(
        session_id: str, request: Request, deps: Dependencies = ServiceDependency
    ) -> None:
        user_id, _ = _user_id(request, deps)
        with mavika_transaction(deps.mavika_connection):
            changed = deps.mavika_connection.execute(
                """UPDATE auth_sessions SET revoked_at = ?
                   WHERE id = ? AND user_id = ? AND revoked_at IS NULL""",
                (_now(), session_id, user_id),
            )
        if changed.rowcount != 1:
            raise HTTPException(status_code=404, detail="Active session not found")

    return router
