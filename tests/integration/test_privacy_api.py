from datetime import UTC, datetime, timedelta
import base64
import json
import subprocess

import pytest
from fastapi.testclient import TestClient

import app.interfaces.web.http_api as http_api
from app.infrastructure.database.connection import connect, migrate
from app.infrastructure.database.erasure_ledger import AccountErasureLedger
from app.infrastructure.database.privacy_repository import PrivacyRepository
from app.interfaces.web.constants import SESSION_COOKIE
from app.interfaces.web.http_api import create_app


class FakeEmailSender:
    def __init__(self) -> None:
        self.messages: list[tuple[str, str, str]] = []

    def send_text(self, recipient: str, subject: str, body: str) -> None:
        self.messages.append((recipient, subject, body))


def _verified_client(tmp_path, monkeypatch):
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("GATHERLY_ERASURE_LEDGER_PATH", str(tmp_path / "erasure-ledger"))
    monkeypatch.setenv(
        "GATHERLY_ERASURE_LEDGER_KEY",
        base64.urlsafe_b64encode(b"e" * 32).decode("ascii"),
    )
    sender = FakeEmailSender()
    monkeypatch.setattr(http_api, "_email_sender", lambda: sender)
    database_path = tmp_path / "privacy-api.sqlite3"
    app = create_app(database_path)
    client = TestClient(app, headers={"Origin": "http://testserver"})
    registration = client.post(
        "/auth/register",
        json={
            "email": "privacy@example.test",
            "password": "correct horse battery staple",
        },
    )
    assert registration.status_code == 202
    token = sender.messages[0][2].split("token=", maxsplit=1)[1].splitlines()[0]
    verification = client.post("/auth/verify-email", json={"token": token})
    assert verification.status_code == 200
    login = client.post(
        "/auth/login",
        json={
            "email": "privacy@example.test",
            "password": "correct horse battery staple",
        },
    )
    assert login.status_code == 200
    return client, database_path


def test_account_export_contains_user_data_but_not_credentials_or_bearer_hashes(
    tmp_path, monkeypatch
) -> None:
    client, _ = _verified_client(tmp_path, monkeypatch)
    event = client.post("/events", json={"title": "Private planning"})
    assert event.status_code == 201

    response = client.get("/account/export")

    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    payload = response.json()
    assert payload["export_format"] == "gatherly-account-export-v1"
    assert payload["events"][0]["title"] == "Private planning"
    assert payload["identities"][0]["provider"] == "email"
    serialized = json.dumps(payload).casefold()
    assert "password_hash" not in serialized
    assert "token_hash" not in serialized
    assert "correct horse battery staple" not in serialized


def test_account_deletion_requires_confirmation_and_fresh_login(
    tmp_path, monkeypatch
) -> None:
    client, database_path = _verified_client(tmp_path, monkeypatch)
    event = client.post("/events", json={"title": "Delete this event"})
    assert event.status_code == 201

    missing_confirmation = client.delete("/account")
    assert missing_confirmation.status_code == 400
    assert client.get("/auth/me").status_code == 200

    connection = connect(database_path)
    try:
        connection.execute(
            "UPDATE auth_sessions SET created_at = ?",
            ((datetime.now(UTC) - timedelta(hours=1)).isoformat(),),
        )
        connection.commit()
    finally:
        connection.close()

    stale_session = client.delete(
        "/account",
        headers={"x-account-deletion-confirmation": "DELETE"},
    )
    assert stale_session.status_code == 403
    assert client.get("/auth/me").status_code == 200


def test_account_deletion_erases_owned_data_and_revokes_cookie(
    tmp_path, monkeypatch
) -> None:
    client, database_path = _verified_client(tmp_path, monkeypatch)
    event = client.post("/events", json={"title": "Account-owned event"})
    assert event.status_code == 201
    assert client.get("/account/export").status_code == 200
    user_id = client.get("/auth/me").json()["user_id"]

    deletion = client.delete(
        "/account",
        headers={"x-account-deletion-confirmation": "DELETE"},
    )

    assert deletion.status_code == 204
    assert client.get("/auth/me").status_code == 401
    assert client.cookies.get(SESSION_COOKIE) is None
    tombstones = list((tmp_path / "erasure-ledger").glob("*.json"))
    assert len(tombstones) == 1
    tombstone_text = tombstones[0].read_text(encoding="utf-8")
    assert user_id not in tombstone_text
    assert "user_id_hash" in tombstone_text

    connection = connect(database_path)
    try:
        for table in (
            "users",
            "auth_identities",
            "auth_sessions",
            "auth_email_tokens",
            "events",
            "notifications",
            "notification_preferences",
            "event_notes",
        ):
            assert connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0
    finally:
        connection.close()


def test_account_deletion_fails_closed_when_off_host_ledger_is_unavailable(
    tmp_path, monkeypatch
) -> None:
    client, database_path = _verified_client(tmp_path, monkeypatch)
    user_id = client.get("/auth/me").json()["user_id"]
    client.app.state.erasure_ledger.remote = "backup:erasure-ledger"

    def fail_remote(*args, **kwargs):
        raise subprocess.CalledProcessError(1, "rclone")

    monkeypatch.setattr(
        "app.infrastructure.database.erasure_ledger.subprocess.run",
        fail_remote,
    )
    response = client.delete(
        "/account",
        headers={"x-account-deletion-confirmation": "DELETE"},
    )

    assert response.status_code == 503
    assert client.get("/auth/me").status_code == 200
    connection = connect(database_path)
    try:
        assert connection.execute(
            "SELECT COUNT(*) FROM users WHERE id = ?", (user_id,)
        ).fetchone()[0] == 1
    finally:
        connection.close()
    assert len(list((tmp_path / "erasure-ledger").glob("*.json"))) == 1


def test_app_startup_replays_external_erasure_before_serving_requests(
    tmp_path, monkeypatch
) -> None:
    monkeypatch.setenv("GATHERLY_ERASURE_LEDGER_PATH", str(tmp_path / "erasure-ledger"))
    monkeypatch.setenv(
        "GATHERLY_ERASURE_LEDGER_KEY",
        base64.urlsafe_b64encode(b"e" * 32).decode("ascii"),
    )
    database_path = tmp_path / "restored-old-snapshot.sqlite3"
    connection = connect(database_path)
    try:
        migrate(connection)
        connection.execute(
            "INSERT INTO users(id, created_at) VALUES (?, ?)",
            ("deleted-before-restore", "2026-11-14T00:00:00Z"),
        )
        connection.execute(
            "INSERT INTO auth_identities(id, user_id, provider, provider_subject, "
            "password_hash, verified_at, created_at) VALUES (?, ?, 'email', ?, ?, ?, ?)",
            (
                "restored-identity",
                "deleted-before-restore",
                "deleted@example.test",
                "password-hash",
                "2026-11-14T00:00:00Z",
                "2026-11-14T00:00:00Z",
            ),
        )
        connection.commit()
    finally:
        connection.close()

    ledger = AccountErasureLedger(tmp_path / "erasure-ledger", b"e" * 32)
    ledger.record_deletion(
        user_id="deleted-before-restore",
        deleted_at=datetime.now(UTC),
    )
    app = create_app(database_path)

    connection = connect(database_path)
    try:
        assert connection.execute(
            "SELECT COUNT(*) FROM users WHERE id = ?",
            ("deleted-before-restore",),
        ).fetchone()[0] == 0
        assert connection.execute(
            "SELECT COUNT(*) FROM auth_identities WHERE id = ?",
            ("restored-identity",),
        ).fetchone()[0] == 0
    finally:
        connection.close()
    assert app.state.erasure_ledger is not None


def test_account_export_requires_authentication(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("COOKIE_SECURE", "false")
    app = create_app(tmp_path / "privacy-unauthenticated.sqlite3")

    with TestClient(app, headers={"Origin": "http://testserver"}) as client:
        response = client.get("/account/export")

    assert response.status_code == 401

def test_startup_recovers_deletion_interrupted_after_tombstone_commit(
    tmp_path, monkeypatch
) -> None:
    ledger_directory = tmp_path / "erasure-ledger"
    monkeypatch.setenv("GATHERLY_ERASURE_LEDGER_PATH", str(ledger_directory))
    monkeypatch.setenv(
        "GATHERLY_ERASURE_LEDGER_KEY",
        base64.urlsafe_b64encode(b"e" * 32).decode("ascii"),
    )
    database_path = tmp_path / "interrupted-account-deletion.sqlite3"
    connection = connect(database_path)
    try:
        migrate(connection)
        connection.execute(
            "INSERT INTO users(id, created_at) VALUES (?, ?)",
            ("interrupted-delete-user", "2026-11-14T00:00:00Z"),
        )
        connection.execute(
            """INSERT INTO personal_notes(
                id, owner_id, title, body, note_date, version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                "interrupted-delete-note",
                "interrupted-delete-user",
                "Private note",
                "Must be erased during recovery",
                "2026-11-14",
                1,
                "2026-11-14T00:00:00Z",
                "2026-11-14T00:00:00Z",
            ),
        )
        connection.commit()

        repository = PrivacyRepository(connection)
        ledger = AccountErasureLedger(ledger_directory, b"e" * 32)

        def simulate_process_failure(user_id: str) -> bool:
            raise RuntimeError("simulated failure after durable tombstone")

        monkeypatch.setattr(
            repository, "_erase_user_account_in_transaction", simulate_process_failure
        )
        with pytest.raises(RuntimeError, match="simulated failure"):
            repository.delete_user_account(
                user_id="interrupted-delete-user",
                erasure_ledger=ledger,
            )

        # The SQLite transaction rolled back, while the independent tombstone survived.
        assert connection.execute(
            "SELECT COUNT(*) FROM users WHERE id = ?",
            ("interrupted-delete-user",),
        ).fetchone()[0] == 1
        assert len(ledger.load_events()) == 1
        assert connection.execute(
            "SELECT COUNT(*) FROM pending_account_erasures WHERE user_id = ?",
            ("interrupted-delete-user",),
        ).fetchone()[0] == 1
    finally:
        connection.close()

    # A new application process replays the tombstone before serving requests.
    create_app(database_path)

    verification = connect(database_path)
    try:
        assert verification.execute(
            "SELECT COUNT(*) FROM users WHERE id = ?",
            ("interrupted-delete-user",),
        ).fetchone()[0] == 0
        assert verification.execute(
            "SELECT COUNT(*) FROM personal_notes WHERE id = ?",
            ("interrupted-delete-note",),
        ).fetchone()[0] == 0
        assert verification.execute(
            "SELECT COUNT(*) FROM pending_account_erasures WHERE user_id = ?",
            ("interrupted-delete-user",),
        ).fetchone()[0] == 0
    finally:
        verification.close()
