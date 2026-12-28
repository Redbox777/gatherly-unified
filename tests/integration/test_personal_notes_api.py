from fastapi.testclient import TestClient

import app.interfaces.web.http_api as http_api
from app.interfaces.web.http_api import create_app


class FakeEmailSender:
    def __init__(self) -> None:
        self.messages: list[tuple[str, str, str]] = []

    def send_text(self, *, recipient: str, subject: str, body: str) -> None:
        self.messages.append((recipient, subject, body))


def _register_and_sign_in(
    client: TestClient, sender: FakeEmailSender, email: str
) -> None:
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


def test_personal_notes_api_enforces_owner_and_version_contract(
    tmp_path, monkeypatch
) -> None:
    sender = FakeEmailSender()
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setattr(http_api, "_email_sender", lambda: sender)
    app = create_app(tmp_path / "personal-notes-api.sqlite3")

    with (
        TestClient(app, headers={"Origin": "http://testserver"}) as owner,
        TestClient(app, headers={"Origin": "http://testserver"}) as other,
    ):
        _register_and_sign_in(owner, sender, "personal-owner@example.test")
        _register_and_sign_in(other, sender, "personal-other@example.test")

        created = owner.post(
            "/personal-notes",
            json={
                "title": "  Workshop idea  ",
                "body": "  Build a small oak box  ",
                "note_date": "2026-12-28",
            },
        )
        assert created.status_code == 201
        note = created.json()
        note_id = note["id"]
        assert note["title"] == "Workshop idea"
        assert note["body"] == "Build a small oak box"
        assert note["version"] == 1

        assert owner.get("/personal-notes").json()["items"][0]["id"] == note_id
        assert owner.get(f"/personal-notes/{note_id}").json()["id"] == note_id
        assert other.get("/personal-notes").json()["items"] == []
        assert other.get(f"/personal-notes/{note_id}").status_code == 404
        assert other.patch(
            f"/personal-notes/{note_id}",
            json={
                "title": "Intrusion",
                "body": "",
                "note_date": None,
                "expected_version": 1,
            },
        ).status_code == 404
        assert other.delete(f"/personal-notes/{note_id}").status_code == 404

        updated = owner.patch(
            f"/personal-notes/{note_id}",
            json={
                "title": "Updated idea",
                "body": "",
                "note_date": None,
                "expected_version": 1,
            },
        )
        assert updated.status_code == 200
        assert updated.json()["version"] == 2

        stale = owner.patch(
            f"/personal-notes/{note_id}",
            json={
                "title": "Stale edit",
                "body": "",
                "note_date": None,
                "expected_version": 1,
            },
        )
        assert stale.status_code == 409
        assert stale.json()["detail"]["current_version"] == 2

        invalid_date = owner.post(
            "/personal-notes",
            json={"title": "Bad date", "note_date": "2026-02-30"},
        )
        assert invalid_date.status_code == 422
        spoofed_owner = owner.post(
            "/personal-notes",
            json={"title": "Spoof", "owner_id": "personal-other"},
        )
        assert spoofed_owner.status_code == 422
        assert owner.get("/personal-notes?limit=101").status_code == 422
        assert owner.get("/personal-notes?cursor=not-a-cursor").status_code == 422

        assert owner.delete(f"/personal-notes/{note_id}").status_code == 204
        assert owner.get(f"/personal-notes/{note_id}").status_code == 404

        first = owner.post("/personal-notes", json={"title": "Page one"}).json()
        second = owner.post("/personal-notes", json={"title": "Page two"}).json()
        first_page = owner.get("/personal-notes?limit=1").json()
        assert len(first_page["items"]) == 1
        assert first_page["next_cursor"] is not None
        second_page = owner.get(
            f"/personal-notes?limit=1&cursor={first_page['next_cursor']}"
        ).json()
        assert len(second_page["items"]) == 1
        assert first_page["items"][0]["id"] != second_page["items"][0]["id"]
        assert {
            first["id"], second["id"]
        } <= {first_page["items"][0]["id"], second_page["items"][0]["id"]}


def test_personal_notes_api_requires_authentication(tmp_path) -> None:
    app = create_app(tmp_path / "personal-notes-auth.sqlite3")
    with TestClient(app, headers={"Origin": "http://testserver"}) as client:
        assert client.get("/personal-notes").status_code == 401
        assert client.post(
            "/personal-notes", json={"title": "Unauthenticated"}
        ).status_code == 401
