from datetime import UTC, datetime
from unittest.mock import Mock

from app.application.event_tasks_service import EventTasksService
from app.application.notes_service import NotesService


def test_notes_service_delegates_use_case_without_changing_contract() -> None:
    repository = Mock()
    expected = [{"id": "note-1", "content": "Draft"}]
    repository.list_for_event.return_value = expected
    service = NotesService(repository)
    result = service.list_for_event(event_id="event-1", user_id="user-1")
    assert result is expected
    repository.list_for_event.assert_called_once_with(
        event_id="event-1", user_id="user-1"
    )


def test_notes_service_preserves_authorization_result() -> None:
    repository = Mock()
    repository.create.return_value = None
    service = NotesService(repository)
    result = service.create(
        event_id="event-1",
        author_id="outsider",
        content="No access",
        visibility="private",
        now=datetime(2026, 12, 28, tzinfo=UTC),
    )
    assert result is None


def test_tasks_service_delegates_create_with_existing_contract() -> None:
    repository = Mock()
    expected = {"id": "task-1", "title": "Prepare"}
    repository.create.return_value = expected
    service = EventTasksService(repository)
    now = datetime(2026, 12, 28, tzinfo=UTC)
    result = service.create(
        event_id="event-1",
        owner_id="owner-1",
        title="Prepare",
        description="",
        due_at=None,
        assignee_participant_id=None,
        now=now,
    )
    assert result is expected
    repository.create.assert_called_once_with(
        event_id="event-1",
        owner_id="owner-1",
        title="Prepare",
        description="",
        due_at=None,
        assignee_participant_id=None,
        now=now,
    )


def test_tasks_service_preserves_not_found_result() -> None:
    repository = Mock()
    repository.delete.return_value = False
    service = EventTasksService(repository)
    assert service.delete(
        task_id="missing", event_id="event-1", owner_id="owner-1"
    ) is False
