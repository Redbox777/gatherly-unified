"""Persistence and authorization tests for event planning tasks."""

from datetime import UTC, datetime
from uuid import uuid4
from unittest.mock import Mock

import pytest

from app.infrastructure.database.connection import connect, migrate
from app.infrastructure.database.event_tasks_repository import EventTasksRepository
from app.application.event_tasks_service import EventTasksService


@pytest.fixture
def repository(tmp_path):
    connection = connect(tmp_path / "tasks.sqlite3")
    migrate(connection)
    now = datetime.now(UTC).isoformat()
    connection.execute(
        "INSERT INTO users(id, created_at) VALUES (?, ?)", ("owner", now)
    )
    connection.execute(
        "INSERT INTO events(id, owner_id, title, starts_at, created_at) VALUES (?, ?, ?, ?, ?)",
        ("event-1", "owner", "Planning", None, now),
    )
    connection.execute(
        "INSERT INTO event_participants(id, event_id, display_name, added_at) VALUES (?, ?, ?, ?)",
        ("participant-1", "event-1", "Alex", now),
    )
    connection.commit()
    yield EventTasksRepository(connection)
    connection.close()


def test_owner_can_create_assign_complete_update_and_delete_task(repository):
    now = datetime.now(UTC)
    created = repository.create(
        event_id="event-1", owner_id="owner", title="Book a room",
        description="Call the venue", due_at=now.isoformat(),
        assignee_participant_id="participant-1", now=now,
    )
    assert created is not None
    assert created["assignee_participant_id"] == "participant-1"
    assert created["display_name"] == "Alex"
    completed = repository.set_completed(
        task_id=str(created["id"]), event_id="event-1",
        owner_id="owner", completed=True,
    )
    assert completed is not None
    assert completed["completed"] is True
    listed = repository.list_for_owner(event_id="event-1", owner_id="owner")
    assert listed is not None
    assert listed[0]["completed"] is True
    updated = repository.update(
        task_id=str(created["id"]), event_id="event-1", owner_id="owner",
        title="Reserve a room", description="Confirm capacity",
        due_at=None, assignee_participant_id=None,
    )
    assert updated is not None
    assert updated["title"] == "Reserve a room"
    assert updated["completed"] is True
    assert repository.delete(
        task_id=str(created["id"]), event_id="event-1", owner_id="owner"
    )


def test_non_owner_cannot_list_or_mutate_event_tasks(repository):
    created = repository.create(
        event_id="event-1", owner_id="owner", title="Prepare agenda",
        description="", due_at=None, assignee_participant_id=None,
        now=datetime.now(UTC),
    )
    assert created is not None
    assert repository.list_for_owner(event_id="event-1", owner_id="intruder") is None
    assert repository.set_completed(
        task_id=str(created["id"]), event_id="event-1",
        owner_id="intruder", completed=True,
    ) is None
    assert not repository.delete(
        task_id=str(created["id"]), event_id="event-1", owner_id="intruder"
    )


def test_assignee_must_be_a_participant_of_the_same_event(repository):
    with pytest.raises(ValueError, match="belong to this event"):
        repository.create(
            event_id="event-1", owner_id="owner", title="Prepare agenda",
            description="", due_at=None,
            assignee_participant_id=str(uuid4()), now=datetime.now(UTC),
        )


def test_invalid_task_title_is_rejected(repository):
    with pytest.raises(ValueError, match="Task title"):
        repository.create(
            event_id="event-1", owner_id="owner", title="  ",
            description="", due_at=None, assignee_participant_id=None,
            now=datetime.now(UTC),
        )



def test_task_text_update_does_not_reset_completion(repository):
    now = datetime.now(UTC)
    created = repository.create(
        event_id="event-1",
        owner_id="owner",
        title="Prepare agenda",
        description="Initial",
        due_at=None,
        assignee_participant_id=None,
        now=now,
    )
    assert created is not None
    completed = repository.set_completed(
        task_id=str(created["id"]),
        event_id="event-1",
        owner_id="owner",
        completed=True,
    )
    assert completed is not None and completed["completed"] is True

    updated = repository.update(
        task_id=str(created["id"]),
        event_id="event-1",
        owner_id="owner",
        title="Finalize agenda",
        description="Updated details",
        due_at=None,
        assignee_participant_id=None,
    )
    assert updated is not None
    assert updated["completed"] is True


def test_task_assignment_validation_runs_inside_write_transaction(repository):
    original = repository._valid_assignee
    transaction_states = []

    def tracked(event_id, participant_id):
        transaction_states.append(repository._connection.in_transaction)
        return original(event_id, participant_id)

    repository._valid_assignee = tracked

    created = repository.create(
        event_id="event-1",
        owner_id="owner",
        title="Prepare agenda",
        description="",
        due_at=None,
        assignee_participant_id="participant-1",
        now=datetime.now(UTC),
    )
    assert created is not None
    assert transaction_states == [True]


def test_non_owner_cannot_update_or_complete_another_owners_task(repository):
    created = repository.create(
        event_id="event-1",
        owner_id="owner",
        title="Private task",
        description="",
        due_at=None,
        assignee_participant_id=None,
        now=datetime.now(UTC),
    )
    assert created is not None
    task_id = str(created["id"])

    assert repository.update(
        task_id=task_id,
        event_id="event-1",
        owner_id="intruder",
        title="Tampered",
        description="",
        due_at=None,
        assignee_participant_id=None,
    ) is None
    assert repository.set_completed(
        task_id=task_id,
        event_id="event-1",
        owner_id="intruder",
        completed=True,
    ) is None
    unchanged = repository.get_for_owner(
        task_id=task_id, event_id="event-1", owner_id="owner"
    )
    assert unchanged is not None
    assert unchanged["title"] == "Private task"
    assert unchanged["completed"] is False



def test_empty_task_list_checks_event_ownership_in_same_transaction(repository):
    original = repository._event_exists
    transaction_states = []

    def tracked(event_id, owner_id):
        transaction_states.append(repository._connection.in_transaction)
        return original(event_id=event_id, owner_id=owner_id)

    repository._event_exists = tracked

    assert repository.list_for_owner(event_id="event-1", owner_id="owner") == []
    assert transaction_states == [True]



def test_task_mutations_read_their_result_before_releasing_write_lock(repository):
    original_get = repository.get_for_owner
    transaction_states = []

    def tracked_get(**kwargs):
        transaction_states.append(repository._connection.in_transaction)
        return original_get(**kwargs)

    repository.get_for_owner = tracked_get

    created = repository.create(
        event_id="event-1",
        owner_id="owner",
        title="Prepare agenda",
        description="",
        due_at=None,
        assignee_participant_id=None,
        now=datetime.now(UTC),
    )
    assert created is not None
    updated = repository.update(
        task_id=str(created["id"]),
        event_id="event-1",
        owner_id="owner",
        title="Finalize agenda",
        description="",
        due_at=None,
        assignee_participant_id=None,
    )
    assert updated is not None
    completed = repository.set_completed(
        task_id=str(created["id"]),
        event_id="event-1",
        owner_id="owner",
        completed=True,
    )
    assert completed is not None
    assert transaction_states == [True, True, True]



def test_task_assignment_validation_is_serialized_with_participant_removal(tmp_path) -> None:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from app.infrastructure.database.connection import connect

    path = tmp_path / "concurrent-tasks.sqlite3"
    setup = connect(path)
    migrate(setup)
    now = datetime.now(UTC).isoformat()
    setup.execute("INSERT INTO users(id, created_at) VALUES (?, ?)", ("owner", now))
    setup.execute(
        "INSERT INTO events(id, owner_id, title, created_at) VALUES (?, ?, ?, ?)",
        ("event-1", "owner", "Planning", now),
    )
    setup.execute(
        "INSERT INTO event_participants(id, event_id, display_name, added_at) "
        "VALUES (?, ?, ?, ?)",
        ("participant-1", "event-1", "Alex", now),
    )
    setup.commit()

    existing = EventTasksRepository(setup).create(
        event_id="event-1",
        owner_id="owner",
        title="Existing assignment",
        description="",
        due_at=None,
        assignee_participant_id="participant-1",
        now=datetime.now(UTC),
    )
    assert existing is not None

    worker_connection = connect(path)
    worker_started = Event()
    setup.execute("BEGIN IMMEDIATE")

    def create_assigned_task():
        worker_started.set()
        return EventTasksRepository(worker_connection).create(
            event_id="event-1",
            owner_id="owner",
            title="Concurrent assignment",
            description="",
            due_at=None,
            assignee_participant_id="participant-1",
            now=datetime.now(UTC),
        )

    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(create_assigned_task)
            assert worker_started.wait(timeout=2)
            setup.execute(
                "DELETE FROM event_participants WHERE id = ?", ("participant-1",)
            )
            setup.commit()
            with pytest.raises(ValueError, match="Assignee must belong to this event"):
                future.result(timeout=7)

        rows = setup.execute(
            "SELECT id, assignee_participant_id FROM event_tasks ORDER BY created_at, id"
        ).fetchall()
        assert len(rows) == 1
        assert rows[0]["id"] == existing["id"]
        assert rows[0]["assignee_participant_id"] is None
    finally:
        worker_connection.close()
        setup.close()


def test_task_service_normalizes_due_date_on_update() -> None:
    repository = Mock()
    expected = {"id": "task-1", "title": "Prepare"}
    repository.update.return_value = expected
    service = EventTasksService(repository)

    result = service.update(
        task_id="task-1",
        event_id="event-1",
        owner_id="owner",
        title=" Prepare ",
        description=" Details ",
        due_at="2026-12-28T10:30:00Z",
        assignee_participant_id=None,
    )

    assert result is expected
    repository.update.assert_called_once_with(
        task_id="task-1",
        event_id="event-1",
        owner_id="owner",
        title="Prepare",
        description="Details",
        due_at="2026-12-28T10:30:00+00:00",
        assignee_participant_id=None,
    )


def test_invalid_due_date_update_does_not_mutate_existing_task(repository) -> None:
    created = repository.create(
        event_id="event-1",
        owner_id="owner",
        title="Prepare agenda",
        description="Initial details",
        due_at="2026-12-28T10:30:00Z",
        assignee_participant_id=None,
        now=datetime.now(UTC),
    )
    assert created is not None

    with pytest.raises(ValueError, match="timezone"):
        repository.update(
            task_id=str(created["id"]),
            event_id="event-1",
            owner_id="owner",
            title="Changed title",
            description="Changed details",
            due_at="2026-12-29T10:30:00",
            assignee_participant_id=None,
        )

    unchanged = repository.get_for_owner(
        task_id=str(created["id"]),
        event_id="event-1",
        owner_id="owner",
    )
    assert unchanged is not None
    assert unchanged["title"] == "Prepare agenda"
    assert unchanged["description"] == "Initial details"
    assert unchanged["due_at"] == "2026-12-28T10:30:00+00:00"
