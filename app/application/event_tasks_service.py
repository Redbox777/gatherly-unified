"""Application use cases for event-scoped planning tasks."""

from datetime import datetime

from app.domain.event_tasks import normalize_task_due_at, normalize_task_text
from app.infrastructure.database.event_tasks_repository import EventTasksRepository


class EventTasksService:
    """Coordinate task use cases without exposing the SQLite adapter to HTTP."""

    def __init__(self, repository: EventTasksRepository) -> None:
        self._repository = repository

    def list_for_owner(
        self, *, event_id: str, owner_id: str
    ) -> list[dict[str, object]] | None:
        return self._repository.list_for_owner(event_id=event_id, owner_id=owner_id)

    def create(
        self,
        *,
        event_id: str,
        owner_id: str,
        title: str,
        description: str,
        due_at: str | None,
        assignee_participant_id: str | None,
        now: datetime,
    ) -> dict[str, object] | None:
        normalized_title, normalized_description = normalize_task_text(
            title=title, description=description
        )
        normalized_due_at = normalize_task_due_at(due_at)
        return self._repository.create(
            event_id=event_id,
            owner_id=owner_id,
            title=normalized_title,
            description=normalized_description,
            due_at=normalized_due_at,
            assignee_participant_id=assignee_participant_id,
            now=now,
        )

    def update(
        self,
        *,
        task_id: str,
        event_id: str,
        owner_id: str,
        title: str,
        description: str,
        due_at: str | None,
        assignee_participant_id: str | None,
    ) -> dict[str, object] | None:
        normalized_title, normalized_description = normalize_task_text(
            title=title, description=description
        )
        normalized_due_at = normalize_task_due_at(due_at)
        return self._repository.update(
            task_id=task_id,
            event_id=event_id,
            owner_id=owner_id,
            title=normalized_title,
            description=normalized_description,
            due_at=normalized_due_at,
            assignee_participant_id=assignee_participant_id,
        )

    def set_completed(
        self, *, task_id: str, event_id: str, owner_id: str, completed: bool
    ) -> dict[str, object] | None:
        return self._repository.set_completed(
            task_id=task_id,
            event_id=event_id,
            owner_id=owner_id,
            completed=completed,
        )

    def delete(self, *, task_id: str, event_id: str, owner_id: str) -> bool:
        return self._repository.delete(
            task_id=task_id, event_id=event_id, owner_id=owner_id
        )
