"""Application use cases for owner-scoped personal tasks."""

from collections.abc import Sequence
from datetime import datetime

from app.domain.personal_tasks import (
    normalize_personal_tags,
    normalize_personal_task,
)
from app.infrastructure.database.personal_tasks_repository import PersonalTasksRepository


class PersonalTasksService:
    """Apply personal-task domain rules before delegating to persistence."""

    def __init__(self, repository: PersonalTasksRepository) -> None:
        self._repository = repository

    def list_for_owner(
        self,
        *,
        owner_id: str,
        limit: int = 50,
        cursor: tuple[str, str] | None = None,
    ) -> list[dict[str, object]]:
        return self._repository.list_for_owner(
            owner_id=owner_id, limit=limit, cursor=cursor
        )

    def get(self, *, task_id: str, owner_id: str) -> dict[str, object] | None:
        return self._repository.get(task_id=task_id, owner_id=owner_id)

    def create(
        self,
        *,
        owner_id: str,
        title: str,
        description: str,
        due_on: str | None,
        completed: bool,
        priority: str,
        tags: Sequence[str],
        checklist: Sequence[tuple[str, bool]],
        depends_on_ids: Sequence[str],
        now: datetime,
    ) -> dict[str, object]:
        normalized = normalize_personal_task(
            title=title,
            description=description,
            due_on=due_on,
            completed=completed,
            priority=priority,
        )
        normalized_tags = normalize_personal_tags(tags)
        return self._repository.create(
            owner_id=owner_id,
            title=normalized[0],
            description=normalized[1],
            due_on=normalized[2],
            completed=normalized[3],
            priority=normalized[4],
            tags=normalized_tags,
            checklist=checklist,
            depends_on_ids=depends_on_ids,
            now=now,
        )

    def update(
        self,
        *,
        task_id: str,
        owner_id: str,
        expected_version: int,
        title: str,
        description: str,
        due_on: str | None,
        completed: bool,
        priority: str,
        tags: Sequence[str],
        checklist: Sequence[tuple[str, bool]],
        depends_on_ids: Sequence[str],
        now: datetime,
    ) -> dict[str, object] | None:
        normalized = normalize_personal_task(
            title=title,
            description=description,
            due_on=due_on,
            completed=completed,
            priority=priority,
        )
        normalized_tags = normalize_personal_tags(tags)
        return self._repository.update(
            task_id=task_id,
            owner_id=owner_id,
            expected_version=expected_version,
            title=normalized[0],
            description=normalized[1],
            due_on=normalized[2],
            completed=normalized[3],
            priority=normalized[4],
            tags=normalized_tags,
            checklist=checklist,
            depends_on_ids=depends_on_ids,
            now=now,
        )

    def delete(self, *, task_id: str, owner_id: str) -> bool:
        return self._repository.delete(task_id=task_id, owner_id=owner_id)
