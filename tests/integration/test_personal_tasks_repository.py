import sqlite3
from datetime import UTC, datetime

import pytest

from app.infrastructure.database.connection import connect, migrate
from app.infrastructure.database.erasure_ledger import AccountErasureLedger
from app.infrastructure.database.personal_tasks_repository import (
    PersonalTaskBlockedError,
    PersonalTaskVersionConflict,
    PersonalTasksRepository,
)
from app.infrastructure.database.privacy_repository import PrivacyRepository


NOW = datetime(2026, 12, 28, 10, 0, tzinfo=UTC)


def _database(path):
    connection = connect(path)
    migrate(connection)
    connection.execute(
        "INSERT INTO users(id, created_at) VALUES (?, ?)",
        ("owner-a", NOW.isoformat()),
    )
    connection.execute(
        "INSERT INTO users(id, created_at) VALUES (?, ?)",
        ("owner-b", NOW.isoformat()),
    )
    connection.commit()
    return connection


def _create(repository, *, owner_id="owner-a", title="Task", **overrides):
    values = {
        "owner_id": owner_id,
        "title": title,
        "description": "",
        "due_on": None,
        "completed": False,
        "priority": "normal",
        "tags": (),
        "checklist": (),
        "depends_on_ids": (),
        "now": NOW,
    }
    values.update(overrides)
    return repository.create(**values)


def _update(repository, task, *, expected_version=1, **overrides):
    values = {
        "task_id": task["id"],
        "owner_id": "owner-a",
        "expected_version": expected_version,
        "title": task["title"],
        "description": task["description"],
        "due_on": task["due_on"],
        "completed": task["completed"],
        "priority": task["priority"],
        "tags": task["tags"],
        "checklist": tuple(
            (item["title"], item["completed"]) for item in task["checklist"]
        ),
        "depends_on_ids": task["depends_on_ids"],
        "now": datetime(2026, 12, 28, 11, 0, tzinfo=UTC),
    }
    values.update(overrides)
    return repository.update(**values)


def test_personal_task_crud_normalizes_tags_checklist_and_versions(tmp_path):
    connection = _database(tmp_path / "personal-tasks.sqlite3")
    try:
        repository = PersonalTasksRepository(connection)
        created = _create(
            repository,
            title="  Prepare workshop  ",
            description="  Wood and glass  ",
            due_on="2026-12-29",
            priority="high",
            tags=("  Work   plan ", "Ｆｏｃｕｓ"),
            checklist=((" Cut pieces ", False), ("Sand edges", True)),
        )
        assert created["title"] == "Prepare workshop"
        assert created["description"] == "Wood and glass"
        assert created["version"] == 1
        assert created["completed"] is False
        assert created["priority"] == "high"
        assert created["tags"] == ["Focus", "Work plan"]
        assert [item["title"] for item in created["checklist"]] == [
            "Cut pieces", "Sand edges"
        ]
        assert [item["completed"] for item in created["checklist"]] == [False, True]

        updated = _update(
            repository,
            created,
            title="Workshop prepared",
            description="Ready",
            priority="urgent",
            tags=("Focus",),
            checklist=(("Pack tools", False),),
        )
        assert updated is not None
        assert updated["version"] == 2
        assert updated["tags"] == ["Focus"]
        assert [item["title"] for item in updated["checklist"]] == ["Pack tools"]

        with pytest.raises(PersonalTaskVersionConflict) as conflict:
            _update(repository, created, title="Stale title")
        assert conflict.value.current_version == 2
        assert repository.get(task_id=created["id"], owner_id="owner-b") is None
        assert repository.list_for_owner(owner_id="owner-b") == []
        assert repository.delete(task_id=created["id"], owner_id="owner-b") is False
        assert repository.delete(task_id=created["id"], owner_id="owner-a") is True
    finally:
        connection.close()


def test_personal_task_dependencies_block_completion_and_allow_it_after_prerequisite(
    tmp_path,
):
    connection = _database(tmp_path / "personal-task-dependencies.sqlite3")
    try:
        repository = PersonalTasksRepository(connection)
        prerequisite = _create(repository, title="Prepare materials")
        dependent = _create(
            repository, title="Build item",
            depends_on_ids=(prerequisite["id"],),
        )
        assert dependent["depends_on_ids"] == [prerequisite["id"]]

        with pytest.raises(PersonalTaskBlockedError) as blocked:
            _update(repository, dependent, completed=True)
        assert blocked.value.dependency_ids == (prerequisite["id"],)
        assert repository.get(
            task_id=dependent["id"], owner_id="owner-a"
        )["version"] == 1

        completed_prerequisite = _update(
            repository, prerequisite, completed=True
        )
        assert completed_prerequisite is not None
        completed_dependent = _update(repository, dependent, completed=True)
        assert completed_dependent is not None
        assert completed_dependent["completed"] is True
    finally:
        connection.close()


def test_personal_task_rejects_cross_owner_dependencies_and_cycles(tmp_path):
    connection = _database(tmp_path / "personal-task-graph.sqlite3")
    try:
        repository = PersonalTasksRepository(connection)
        owner_task = _create(repository, title="Owner task")
        with pytest.raises(ValueError, match="belong to this user"):
            _create(
                repository,
                title="Other user's task",
                owner_id="owner-b",
                depends_on_ids=(owner_task["id"],),
            )
        assert repository.list_for_owner(owner_id="owner-b") == []

        dependent = _create(
            repository, title="Dependent", depends_on_ids=(owner_task["id"],)
        )
        with pytest.raises(ValueError, match="cycles"):
            _update(
                repository,
                owner_task,
                depends_on_ids=(dependent["id"],),
            )
        unchanged = repository.get(task_id=owner_task["id"], owner_id="owner-a")
        assert unchanged is not None
        assert unchanged["version"] == 1
        assert unchanged["depends_on_ids"] == []
    finally:
        connection.close()


def test_personal_task_delete_cascades_checklist_tags_and_dependency_edges(tmp_path):
    connection = _database(tmp_path / "personal-task-cascade.sqlite3")
    try:
        repository = PersonalTasksRepository(connection)
        prerequisite = _create(
            repository, title="Prerequisite", tags=("Shared tag",),
            checklist=(("Step", False),),
        )
        dependent = _create(
            repository, title="Dependent",
            depends_on_ids=(prerequisite["id"],),
        )
        reverse_dependent = _create(
            repository, title="Reverse dependent",
            depends_on_ids=(dependent["id"],),
        )
        assert repository.delete(
            task_id=dependent["id"], owner_id="owner-a"
        )
        assert connection.execute(
            "SELECT COUNT(*) FROM personal_task_items WHERE task_id = ?",
            (dependent["id"],),
        ).fetchone()[0] == 0
        assert connection.execute(
            "SELECT COUNT(*) FROM personal_task_dependencies "
            "WHERE task_id = ? OR depends_on_task_id = ?",
            (dependent["id"], dependent["id"]),
        ).fetchone()[0] == 0
        assert repository.get(
            task_id=prerequisite["id"], owner_id="owner-a"
        ) is not None
        assert repository.get(
            task_id=reverse_dependent["id"], owner_id="owner-a"
        )["depends_on_ids"] == []
        assert connection.execute(
            "SELECT COUNT(*) FROM personal_tags WHERE owner_id = ?",
            ("owner-a",),
        ).fetchone()[0] == 1
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
    finally:
        connection.close()


def test_personal_tasks_are_exported_and_erased_with_the_account(tmp_path):
    connection = _database(tmp_path / "personal-task-privacy.sqlite3")
    try:
        repository = PersonalTasksRepository(connection)
        prerequisite = _create(
            repository, title="Export prerequisite", tags=("Export",),
            checklist=(("Prepare", True),),
        )
        task = _create(
            repository, title="Export task",
            depends_on_ids=(prerequisite["id"],),
        )
        exported = PrivacyRepository(connection).export_user_data(user_id="owner-a")
        assert exported is not None
        assert len(exported["personal_tasks"]) == 2
        assert exported["personal_task_dependencies"] == [{
            "task_id": task["id"],
            "depends_on_task_id": prerequisite["id"],
        }]
        assert exported["personal_task_items"][0]["title"] == "Prepare"
        assert exported["personal_tags"][0]["name"] == "Export"

        ledger = AccountErasureLedger(tmp_path / "ledger", b"t" * 32)
        assert PrivacyRepository(connection).delete_user_account(
            user_id="owner-a", erasure_ledger=ledger
        )
        for table in (
            "personal_tasks",
            "personal_tags",
            "personal_task_tags",
            "personal_task_items",
            "personal_task_dependencies",
        ):
            assert connection.execute(
                f"SELECT COUNT(*) FROM {table}"
            ).fetchone()[0] == 0
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
    finally:
        connection.close()


def test_personal_task_schema_rejects_invalid_date_and_priority(tmp_path):
    connection = _database(tmp_path / "personal-task-schema.sqlite3")
    try:
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                """INSERT INTO personal_tasks(
                    id, owner_id, title, description, due_on, completed,
                    priority, version, created_at, updated_at
                ) VALUES (?, ?, ?, '', ?, 0, 'normal', 1, ?, ?)""",
                (
                    "invalid-date-task", "owner-a", "Task", "2026-02-30",
                    NOW.isoformat(), NOW.isoformat(),
                ),
            )
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                """INSERT INTO personal_tasks(
                    id, owner_id, title, description, due_on, completed,
                    priority, version, created_at, updated_at
                ) VALUES (?, ?, ?, '', NULL, 0, 'critical', 1, ?, ?)""",
                (
                    "invalid-priority-task", "owner-a", "Task",
                    NOW.isoformat(), NOW.isoformat(),
                ),
            )
    finally:
        connection.close()


def test_personal_task_child_foreign_keys_prevent_cross_owner_links(tmp_path):
    connection = _database(tmp_path / "personal-task-owner-fk.sqlite3")
    try:
        repository = PersonalTasksRepository(connection)
        owner_task = _create(repository, title="Owner task")
        other_task = _create(
            repository, owner_id="owner-b", title="Other task", tags=("Private",)
        )
        other_tag_id = connection.execute(
            "SELECT id FROM personal_tags WHERE owner_id = ?", ("owner-b",)
        ).fetchone()["id"]

        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                """INSERT INTO personal_task_tags(task_id, tag_id, owner_id)
                   VALUES (?, ?, ?)""",
                (owner_task["id"], other_tag_id, "owner-a"),
            )
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                """INSERT INTO personal_task_dependencies(
                    task_id, depends_on_task_id, owner_id
                ) VALUES (?, ?, ?)""",
                (owner_task["id"], other_task["id"], "owner-a"),
            )
    finally:
        connection.close()


def test_personal_task_checklist_limit_is_enforced(tmp_path):
    connection = _database(tmp_path / "personal-task-checklist-limit.sqlite3")
    try:
        repository = PersonalTasksRepository(connection)
        with pytest.raises(ValueError, match="50 checklist items"):
            _create(
                repository,
                title="Too many checklist items",
                checklist=tuple((f"Step {index}", False) for index in range(51)),
            )
        assert repository.list_for_owner(owner_id="owner-a") == []
    finally:
        connection.close()


def test_personal_task_keyset_pagination_is_stable_for_equal_timestamps(tmp_path):
    connection = _database(tmp_path / "personal-task-pagination-ties.sqlite3")
    try:
        repository = PersonalTasksRepository(connection)
        created = [_create(repository, title=f"Task {index}") for index in range(3)]
        expected_ids = sorted((task["id"] for task in created), reverse=True)
        cursor = None
        actual_ids = []
        while True:
            page = repository.list_for_owner(
                owner_id="owner-a", limit=1, cursor=cursor
            )
            if not page:
                break
            actual_ids.extend(task["id"] for task in page)
            last = page[-1]
            cursor = (last["updated_at"], last["id"])
        assert actual_ids == expected_ids
        assert len(actual_ids) == len(set(actual_ids))
    finally:
        connection.close()
