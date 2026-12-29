"""Integration coverage for MAVIKA password login, recovery, and sessions."""

from fastapi.testclient import TestClient

import app.interfaces.web.http_api as http_api
from app.interfaces.web.http_api import create_app


class FakeEmailSender:
    def send_text(self, *, recipient: str, subject: str, body: str) -> None:
        raise AssertionError("MAVIKA password auth must not send email")


def test_password_login_single_use_recovery_and_session_revocation(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("MAVIKA_FOUNDER_CODE", "founder-bootstrap-secret-2026")
    monkeypatch.setattr(http_api, "_email_sender", FakeEmailSender)
    app = create_app(tmp_path / "mavika-password-auth.sqlite3")

    with TestClient(app) as client:
        activated = client.post(
            "/mavika/auth/activate",
            json={"username": "Founder", "promo_code": "founder-bootstrap-secret-2026"},
                "password": "test-password-long-enough-2026",
        )
        assert activated.status_code == 201
        founder = activated.json()
        bearer = {"Authorization": f"Bearer {founder['access_token']}"}

        configured = client.post(
            "/mavika/auth/set-password",
            headers=bearer,
            json={"password": "a-very-long-password-2026"},
        )
        assert configured.status_code == 200
        recovery_key = configured.json()["recovery_key"]
        assert recovery_key.startswith("MVK-REC-")

        login = client.post(
            "/mavika/auth/login",
            json={"username": "Founder", "password": "a-very-long-password-2026"},
        )
        assert login.status_code == 200
        login_token = login.json()["access_token"]
        sessions = client.get(
            "/mavika/auth/sessions",
            headers={"Authorization": f"Bearer {login_token}"},
        )
        assert sessions.status_code == 200
        assert len(sessions.json()) >= 2

        recovered = client.post(
            "/mavika/auth/recover",
            json={
                "username": "Founder",
                "recovery_key": recovery_key,
                "new_password": "another-long-password-2026",
            },
        )
        assert recovered.status_code == 200
        assert recovered.json()["recovery_key"] != recovery_key

        old_session = client.get(
            "/mavika/auth/me",
            headers={"Authorization": f"Bearer {login_token}"},
        )
        assert old_session.status_code == 401

        replay = client.post(
            "/mavika/auth/recover",
            json={
                "username": "Founder",
                "recovery_key": recovery_key,
                "new_password": "third-long-password-2026",
            },
        )
        assert replay.status_code == 401

        new_login = client.post(
            "/mavika/auth/login",
            json={"username": "Founder", "password": "another-long-password-2026"},
        )
        assert new_login.status_code == 200
        logout = client.post(
            "/mavika/auth/logout",
            headers={"Authorization": f"Bearer {new_login.json()['access_token']}"},
        )
        assert logout.status_code == 204
