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


def test_personal_tasks_api_enforces_owner_dependencies_and_versions(
    tmp_path, monkeypatch
) -> None:
    sender = FakeEmailSender()
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setattr(http_api, "_email_sender", lambda: sender)
    app = create_app(tmp_path / "personal-tasks-api.sqlite3")

    with (
        TestClient(app, headers={"Origin": "http://testserver"}) as owner,
        TestClient(app, headers={"Origin": "http://testserver"}) as other,
    ):
        _register_and_sign_in(owner, sender, "personal-task-owner@example.test")
        _register_and_sign_in(other, sender, "personal-task-other@example.test")

        prerequisite = owner.post(
            "/personal-tasks",
            json={
                "title": "Prepare materials",
                "description": "Wood and glass",
                "due_on": "2026-12-29",
                "priority": "high",
                "tags": ["Workshop", "Focus"],
                "checklist": [
                    {"title": "Buy wood", "completed": False},
                    {"title": "Check glass", "completed": True},
                ],
            },
        )
        assert prerequisite.status_code == 201
        prerequisite_task = prerequisite.json()
        prerequisite_id = prerequisite_task["id"]
        assert prerequisite_task["version"] == 1
        assert prerequisite_task["tags"] == ["Focus", "Workshop"]
        assert prerequisite_task["checklist"][1]["completed"] is True

        dependent = owner.post(
            "/personal-tasks",
            json={
                "title": "Build prototype",
                "depends_on_ids": [prerequisite_id],
            },
        )
        assert dependent.status_code == 201
        dependent_task = dependent.json()
        dependent_id = dependent_task["id"]
        assert dependent_task["depends_on_ids"] == [prerequisite_id]

        assert owner.get("/personal-tasks").json()["items"][0]["id"] == dependent_id
        first_page = owner.get("/personal-tasks?limit=1").json()
        assert len(first_page["items"]) == 1
        assert first_page["next_cursor"] is not None
        second_page = owner.get(
            f"/personal-tasks?limit=1&cursor={first_page['next_cursor']}"
        ).json()
        assert len(second_page["items"]) == 1
        assert first_page["items"][0]["id"] != second_page["items"][0]["id"]
        assert owner.get(f"/personal-tasks/{dependent_id}").status_code == 200
        assert other.get("/personal-tasks").json()["items"] == []
        assert other.get(f"/personal-tasks/{dependent_id}").status_code == 404
        assert other.patch(
            f"/personal-tasks/{dependent_id}",
            json={
                "title": "Intrusion",
                "description": "",
                "due_on": None,
                "completed": False,
                "priority": "normal",
                "tags": [],
                "checklist": [],
                "depends_on_ids": [],
                "expected_version": 1,
            },
        ).status_code == 404
        assert other.delete(f"/personal-tasks/{dependent_id}").status_code == 404

        blocked = owner.patch(
            f"/personal-tasks/{dependent_id}",
            json={
                "title": "Build prototype",
                "description": "",
                "due_on": None,
                "completed": True,
                "priority": "normal",
                "tags": [],
                "checklist": [],
                "depends_on_ids": [prerequisite_id],
                "expected_version": 1,
            },
        )
        assert blocked.status_code == 409
        assert blocked.json()["detail"]["dependency_ids"] == [prerequisite_id]

        completed_prerequisite = owner.patch(
            f"/personal-tasks/{prerequisite_id}",
            json={
                "title": "Prepare materials",
                "description": "Wood and glass",
                "due_on": "2026-12-29",
                "completed": True,
                "priority": "high",
                "tags": ["Workshop", "Focus"],
                "checklist": [
                    {"title": "Buy wood", "completed": True},
                    {"title": "Check glass", "completed": True},
                ],
                "depends_on_ids": [],
                "expected_version": 1,
            },
        )
        assert completed_prerequisite.status_code == 200
        assert completed_prerequisite.json()["version"] == 2

        completed_dependent = owner.patch(
            f"/personal-tasks/{dependent_id}",
            json={
                "title": "Build prototype",
                "description": "",
                "due_on": None,
                "completed": True,
                "priority": "normal",
                "tags": [],
                "checklist": [],
                "depends_on_ids": [prerequisite_id],
                "expected_version": 1,
            },
        )
        assert completed_dependent.status_code == 200
        assert completed_dependent.json()["completed"] is True

        stale = owner.patch(
            f"/personal-tasks/{prerequisite_id}",
            json={
                "title": "Stale edit",
                "description": "Wood and glass",
                "due_on": "2026-12-29",
                "completed": True,
                "priority": "high",
                "tags": ["Workshop", "Focus"],
                "checklist": [
                    {"title": "Buy wood", "completed": True},
                    {"title": "Check glass", "completed": True},
                ],
                "depends_on_ids": [],
                "expected_version": 1,
            },
        )
        assert stale.status_code == 409
        assert stale.json()["detail"]["current_version"] == 2

        invalid_date = owner.post(
            "/personal-tasks",
            json={"title": "Bad date", "due_on": "2026-02-30"},
        )
        assert invalid_date.status_code == 422
        spoofed_owner = owner.post(
            "/personal-tasks",
            json={"title": "Spoof", "owner_id": "personal-task-other"},
        )
        assert spoofed_owner.status_code == 422
        assert owner.get("/personal-tasks?limit=101").status_code == 422
        assert owner.get("/personal-tasks?cursor=not-a-cursor").status_code == 422

        assert owner.delete(f"/personal-tasks/{dependent_id}").status_code == 204
        assert owner.get(f"/personal-tasks/{dependent_id}").status_code == 404


def test_personal_tasks_api_requires_authentication(tmp_path) -> None:
    app = create_app(tmp_path / "personal-tasks-auth.sqlite3")
    with TestClient(app, headers={"Origin": "http://testserver"}) as client:
        assert client.get("/personal-tasks").status_code == 401
        assert client.post(
            "/personal-tasks", json={"title": "Unauthenticated"}
        ).status_code == 401
