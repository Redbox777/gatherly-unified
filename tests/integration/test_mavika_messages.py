"""Integration tests for MAVIKA M1 direct text conversations."""

from uuid import uuid4

from fastapi.testclient import TestClient

import app.interfaces.web.http_api as http_api
from app.interfaces.web.http_api import create_app


class FakeEmailSender:
    def send_text(self, *, recipient: str, subject: str, body: str) -> None:
        raise AssertionError("MAVIKA invite activation must not send email")


def _activate(client: TestClient, username: str, code: str) -> dict:
    response = client.post(
        "/mavika/auth/activate",
        json={
            "username": username,
            "promo_code": code,
            "password": "test-password-long-enough-2026",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def _make_friends(client: TestClient, founder: dict, member: dict) -> None:
    founder_headers = {"Authorization": f"Bearer {founder['access_token']}"}
    member_headers = {"Authorization": f"Bearer {member['access_token']}"}
    sent = client.post(
        "/mavika/friend-requests",
        headers=founder_headers,
        json={"mavika_id": member["mavika_id"]},
    )
    assert sent.status_code == 201, sent.text
    accepted = client.post(
        f"/mavika/friend-requests/{sent.json()['request_id']}/accept",
        headers=member_headers,
    )
    assert accepted.status_code == 200, accepted.text


def test_direct_message_round_trip_and_idempotent_retry(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("MAVIKA_FOUNDER_CODE", "founder-bootstrap-secret-2026")
    monkeypatch.setattr(http_api, "_email_sender", FakeEmailSender)
    app = create_app(tmp_path / "mavika-messages.sqlite3")

    with TestClient(app) as client:
        founder = _activate(client, "Founder", "founder-bootstrap-secret-2026")
        member = _activate(client, "MemberOne", founder["invite_code"])
        _make_friends(client, founder, member)
        founder_headers = {"Authorization": f"Bearer {founder['access_token']}"}
        member_headers = {"Authorization": f"Bearer {member['access_token']}"}

        opened = client.post(
            "/mavika/conversations/direct",
            headers=founder_headers,
            json={"mavika_id": member["mavika_id"]},
        )
        assert opened.status_code == 200, opened.text
        conversation_id = opened.json()["conversation_id"]
        assert opened.json()["created"] is True

        opened_again = client.post(
            "/mavika/conversations/direct",
            headers=founder_headers,
            json={"mavika_id": member["mavika_id"]},
        )
        assert opened_again.status_code == 200
        assert opened_again.json()["conversation_id"] == conversation_id
        assert opened_again.json()["created"] is False

        operation_id = str(uuid4())
        payload = {"client_operation_id": operation_id, "body": "Привет! Проверка связи."}
        sent = client.post(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=founder_headers,
            json=payload,
        )
        assert sent.status_code == 201, sent.text
        assert sent.json()["sequence"] == 1
        assert sent.json()["replayed"] is False

        replay = client.post(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=founder_headers,
            json=payload,
        )
        assert replay.status_code == 201, replay.text
        assert replay.json()["id"] == sent.json()["id"]
        assert replay.json()["sequence"] == 1
        assert replay.json()["replayed"] is True

        changed_replay = client.post(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=founder_headers,
            json={"client_operation_id": operation_id, "body": "Другой текст"},
        )
        assert changed_replay.status_code == 409

        received = client.get(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=member_headers,
        )
        assert received.status_code == 200, received.text
        assert [item["body"] for item in received.json()["messages"]] == [
            "Привет! Проверка связи."
        ]

        conversations = client.get("/mavika/conversations", headers=member_headers)
        assert conversations.status_code == 200
        assert len(conversations.json()) == 1
        assert conversations.json()[0]["last_message"]["body"] == "Привет! Проверка связи."

        read = client.post(
            f"/mavika/conversations/{conversation_id}/read",
            headers=member_headers,
            json={"sequence": 1},
        )
        assert read.status_code == 200
        assert read.json()["last_read_sequence"] == 1


def test_messages_require_auth_membership_and_active_friendship(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("MAVIKA_FOUNDER_CODE", "founder-bootstrap-secret-2026")
    monkeypatch.setattr(http_api, "_email_sender", FakeEmailSender)
    monkeypatch.setattr(http_api, "_consume_http_rate_limit", lambda *args, **kwargs: None)
    app = create_app(tmp_path / "mavika-messages-access.sqlite3")

    with TestClient(app) as client:
        founder = _activate(client, "Founder", "founder-bootstrap-secret-2026")
        member = _activate(client, "MemberOne", founder["invite_code"])
        stranger = _activate(client, "Stranger", member["invite_code"])
        _make_friends(client, founder, member)
        founder_headers = {"Authorization": f"Bearer {founder['access_token']}"}
        stranger_headers = {"Authorization": f"Bearer {stranger['access_token']}"}

        opened = client.post(
            "/mavika/conversations/direct",
            headers=founder_headers,
            json={"mavika_id": member["mavika_id"]},
        )
        assert opened.status_code == 200
        conversation_id = opened.json()["conversation_id"]

        unauthenticated = client.get(f"/mavika/conversations/{conversation_id}/messages")
        assert unauthenticated.status_code == 401

        hidden = client.get(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=stranger_headers,
        )
        assert hidden.status_code == 404

        stranger_send = client.post(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=stranger_headers,
            json={"client_operation_id": str(uuid4()), "body": "Не участник"},
        )
        assert stranger_send.status_code == 404

        # Removing the friendship preserves the conversation but blocks new sends.
        removed = client.delete(
            f"/mavika/friends/{member['mavika_id']}",
            headers=founder_headers,
        )
        assert removed.status_code == 204, removed.text
        blocked = client.post(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=founder_headers,
            json={"client_operation_id": str(uuid4()), "body": "После удаления"},
        )
        assert blocked.status_code == 403
