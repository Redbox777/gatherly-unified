"""End-to-end tests for MAVIKA IDs and mutual-consent friendships."""
from fastapi.testclient import TestClient

import app.interfaces.web.http_api as http_api
from app.interfaces.web.http_api import create_app


class FakeEmailSender:
    def __init__(self) -> None:
        self.messages: list[tuple[str, str, str]] = []

    def send_text(self, *, recipient: str, subject: str, body: str) -> None:
        self.messages.append((recipient, subject, body))


def _register_and_sign_in(client: TestClient, sender: FakeEmailSender, email: str) -> None:
    response = client.post(
        "/auth/register",
        json={"email": email, "password": "correct horse battery staple"},
    )
    assert response.status_code == 202
    token = sender.messages[-1][2].split("token=", maxsplit=1)[1].splitlines()[0]
    assert client.post("/auth/verify-email", json={"token": token}).status_code == 200
    assert client.post(
        "/auth/login",
        json={"email": email, "password": "correct horse battery staple"},
    ).status_code == 200


def test_mavika_friend_request_requires_mutual_consent_and_can_be_removed(
    tmp_path, monkeypatch
) -> None:
    sender = FakeEmailSender()
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setattr(http_api, "_email_sender", lambda: sender)
    app = create_app(tmp_path / "mavika-friends.sqlite3")

    with (
        TestClient(app, headers={"Origin": "http://testserver"}) as alice,
        TestClient(app, headers={"Origin": "http://testserver"}) as bob,
    ):
        assert alice.get("/mavika/me").status_code == 401
        _register_and_sign_in(alice, sender, "alice@example.test")
        _register_and_sign_in(bob, sender, "bob@example.test")

        alice_id = alice.get("/mavika/me").json()["mavika_id"]
        bob_id = bob.get("/mavika/me").json()["mavika_id"]
        assert alice_id.startswith("MVK-") and len(alice_id) == 10
        assert bob_id.startswith("MVK-") and len(bob_id) == 10
        assert alice_id != bob_id

        assert alice.get(f"/mavika/users/{bob_id}").json() == {"mavika_id": bob_id}
        sent = alice.post("/mavika/friend-requests", json={"mavika_id": bob_id})
        assert sent.status_code == 201
        request_id = sent.json()["request_id"]
        assert alice.get("/mavika/friends").json() == []
        assert bob.get("/mavika/friends").json() == []

        incoming = bob.get("/mavika/friend-requests?direction=incoming")
        assert incoming.status_code == 200
        assert incoming.json()[0]["from"] == alice_id
        assert alice.get("/mavika/friend-requests?direction=outgoing").json()[0]["to"] == bob_id

        accepted = bob.post(f"/mavika/friend-requests/{request_id}/accept")
        assert accepted.status_code == 200
        assert accepted.json() == {"status": "accepted"}
        assert alice.get("/mavika/friends").json() == [{"mavika_id": bob_id}]
        assert bob.get("/mavika/friends").json() == [{"mavika_id": alice_id}]

        duplicate = alice.post("/mavika/friend-requests", json={"mavika_id": bob_id})
        assert duplicate.status_code == 409
        removed = alice.delete(f"/mavika/friends/{bob_id}")
        assert removed.status_code == 204
        assert alice.get("/mavika/friends").json() == []
        assert bob.get("/mavika/friends").json() == []


def test_mavika_friend_request_rejects_self_and_unknown_ids(tmp_path, monkeypatch) -> None:
    sender = FakeEmailSender()
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setattr(http_api, "_email_sender", lambda: sender)
    app = create_app(tmp_path / "mavika-friends-validation.sqlite3")

    with TestClient(app, headers={"Origin": "http://testserver"}) as client:
        _register_and_sign_in(client, sender, "single@example.test")
        own_id = client.get("/mavika/me").json()["mavika_id"]
        assert client.post("/mavika/friend-requests", json={"mavika_id": own_id}).status_code == 400
        assert client.post(
            "/mavika/friend-requests", json={"mavika_id": "MVK-ABC123"}
        ).status_code == 404
        assert client.get("/mavika/users/not-an-id").status_code == 422
