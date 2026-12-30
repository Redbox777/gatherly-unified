"""Integration tests for the gated temporary MAVIKA guest mode."""

from uuid import uuid4

from fastapi.testclient import TestClient

import app.interfaces.web.http_api as http_api
from app.interfaces.web.http_api import create_app


class FakeEmailSender:
    def send_text(self, *, recipient: str, subject: str, body: str) -> None:
        raise AssertionError("Guest creation must not send email")


def test_guest_mode_is_disabled_by_default(tmp_path, monkeypatch) -> None:
    monkeypatch.delenv("MAVIKA_TEST_GUESTS_ENABLED", raising=False)
    monkeypatch.setattr(http_api, "_email_sender", FakeEmailSender)
    app = create_app(tmp_path / "mavika-guests-disabled.sqlite3")
    with TestClient(app) as client:
        response = client.post("/mavika/auth/guest")
        assert response.status_code == 404


def test_two_guest_profiles_can_friend_and_exchange_messages(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("MAVIKA_TEST_GUESTS_ENABLED", "true")
    monkeypatch.setattr(http_api, "_email_sender", FakeEmailSender)
    monkeypatch.setattr(http_api, "_consume_http_rate_limit", lambda *args, **kwargs: None)
    app = create_app(tmp_path / "mavika-guests-enabled.sqlite3")

    with TestClient(app) as first, TestClient(app) as second:
        first_response = first.post("/mavika/auth/guest")
        second_response = second.post("/mavika/auth/guest")
        assert first_response.status_code == 201, first_response.text
        assert second_response.status_code == 201, second_response.text
        first_profile = first_response.json()
        second_profile = second_response.json()
        assert first_profile["test_guest"] is True
        assert second_profile["test_guest"] is True
        assert first_profile["user_id"] != second_profile["user_id"]
        assert first_profile["mavika_id"] != second_profile["mavika_id"]

        first_headers = {"Authorization": f"Bearer {first_profile['access_token']}"}
        second_headers = {"Authorization": f"Bearer {second_profile['access_token']}"}
        sent_request = first.post(
            "/mavika/friend-requests",
            headers=first_headers,
            json={"mavika_id": second_profile["mavika_id"]},
        )
        assert sent_request.status_code == 201, sent_request.text
        accepted = second.post(
            f"/mavika/friend-requests/{sent_request.json()['request_id']}/accept",
            headers=second_headers,
        )
        assert accepted.status_code == 200, accepted.text

        opened = first.post(
            "/mavika/conversations/direct",
            headers=first_headers,
            json={"mavika_id": second_profile["mavika_id"]},
        )
        assert opened.status_code == 200, opened.text
        conversation_id = opened.json()["conversation_id"]
        sent_message = first.post(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=first_headers,
            json={
                "client_operation_id": str(uuid4()),
                "body": "Проверка гостевого чата",
            },
        )
        assert sent_message.status_code == 201, sent_message.text

        received = second.get(
            f"/mavika/conversations/{conversation_id}/messages",
            headers=second_headers,
        )
        assert received.status_code == 200, received.text
        assert [message["body"] for message in received.json()["messages"]] == [
            "Проверка гостевого чата"
        ]
