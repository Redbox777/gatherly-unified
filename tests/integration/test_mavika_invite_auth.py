"""Tests for invite-only MAVIKA account activation and chained invitations."""

from fastapi.testclient import TestClient

import app.interfaces.web.http_api as http_api
from app.interfaces.web.http_api import create_app


class FakeEmailSender:
    def send_text(self, *, recipient: str, subject: str, body: str) -> None:
        raise AssertionError("MAVIKA invite activation must not send email")


def test_founder_bootstrap_and_one_time_invitation_chain(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("MAVIKA_FOUNDER_CODE", "founder-bootstrap-secret-2026")
    monkeypatch.setattr(http_api, "_email_sender", FakeEmailSender)
    app = create_app(tmp_path / "mavika-invite-auth.sqlite3")

    with TestClient(app) as client:
        founder_response = client.post(
            "/mavika/auth/activate",
            json={
                "username": "Founder",
                "promo_code": "founder-bootstrap-secret-2026",
                "password": "test-password-long-enough-2026",
            },
        )
        assert founder_response.status_code == 201
        founder = founder_response.json()
        assert founder["role"] == "founder"
        assert founder["mavika_id"].startswith("MVK-")
        assert founder["token_type"] == "Bearer"
        assert founder["invite_code"]

        friend_response = client.post(
            "/mavika/auth/activate",
            json={
                "username": "FriendOne",
                "promo_code": founder["invite_code"],
                "password": "test-password-long-enough-2026",
            },
        )
        assert friend_response.status_code == 201
        friend = friend_response.json()
        assert friend["role"] == "member"
        assert friend["invite_code"]

        replay = client.post(
            "/mavika/auth/activate",
            json={
                "username": "FriendTwo",
                "promo_code": founder["invite_code"],
                "password": "test-password-long-enough-2026",
            },
        )
        assert replay.status_code == 401

        third_response = client.post(
            "/mavika/auth/activate",
            json={
                "username": "FriendTwo",
                "promo_code": friend["invite_code"],
                "password": "test-password-long-enough-2026",
            },
        )
        assert third_response.status_code == 201
        third = third_response.json()
        assert third["role"] == "member"

        profile = client.get(
            "/mavika/auth/me",
            headers={"Authorization": f"Bearer {friend['access_token']}"},
        )
        assert profile.status_code == 200
        assert profile.json()["username"] == "FriendOne"
        assert profile.json()["mavika_id"] == friend["mavika_id"]

        own_profile = client.get(
            "/mavika/me",
            headers={"Authorization": f"Bearer {friend['access_token']}"},
        )
        assert own_profile.status_code == 200
        assert own_profile.json()["mavika_id"] == friend["mavika_id"]


def test_founder_bootstrap_code_cannot_create_second_founder(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("MAVIKA_FOUNDER_CODE", "founder-bootstrap-secret-2026")
    monkeypatch.setattr(http_api, "_email_sender", FakeEmailSender)
    app = create_app(tmp_path / "mavika-single-founder.sqlite3")

    with TestClient(app) as client:
        first = client.post(
            "/mavika/auth/activate",
            json={
                "username": "FirstFounder",
                "promo_code": "founder-bootstrap-secret-2026",
                "password": "test-password-long-enough-2026",
            },
        )
        assert first.status_code == 201
        second = client.post(
            "/mavika/auth/activate",
            json={
                "username": "SecondFounder",
                "promo_code": "founder-bootstrap-secret-2026",
                "password": "test-password-long-enough-2026",
            },
        )
        assert second.status_code == 401


def test_authenticated_account_can_issue_a_fresh_one_time_invitation(
    tmp_path, monkeypatch
) -> None:
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("MAVIKA_FOUNDER_CODE", "founder-bootstrap-secret-2026")
    monkeypatch.setattr(http_api, "_email_sender", FakeEmailSender)
    app = create_app(tmp_path / "mavika-invitation-reissue.sqlite3")

    with TestClient(app) as client:
        unauthorized = client.post("/mavika/invitations")
        assert unauthorized.status_code == 401

        founder_response = client.post(
            "/mavika/auth/activate",
            json={
                "username": "Founder",
                "promo_code": "founder-bootstrap-secret-2026",
                "password": "test-password-long-enough-2026",
            },
        )
        assert founder_response.status_code == 201
        founder = founder_response.json()
        headers = {"Authorization": f"Bearer {founder['access_token']}"}

        issued = client.post("/mavika/invitations", headers=headers)
        assert issued.status_code == 201
        invite_code = issued.json()["invite_code"]
        assert invite_code.startswith("MVK-")
        assert issued.json()["uses"] == "1"

        expired_previous = client.post(
            "/mavika/auth/activate",
            json={
                "username": "OldInviteUser",
                "promo_code": founder["invite_code"],
                "password": "test-password-long-enough-2026",
            },
        )
        assert expired_previous.status_code == 401

        member = client.post(
            "/mavika/auth/activate",
            json={
                "username": "InvitedMember",
                "promo_code": invite_code,
                "password": "test-password-long-enough-2026",
            },
        )
        assert member.status_code == 201
        assert member.json()["role"] == "member"

        replay = client.post(
            "/mavika/auth/activate",
            json={
                "username": "ReplayMember",
                "promo_code": invite_code,
                "password": "test-password-long-enough-2026",
            },
        )
        assert replay.status_code == 401
