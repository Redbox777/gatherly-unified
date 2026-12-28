"""Application use cases for owner-scoped personal notes."""

from datetime import datetime

from app.domain.personal_notes import normalize_personal_note
from app.infrastructure.database.personal_notes_repository import PersonalNotesRepository


class PersonalNotesService:
    """Apply personal-note domain rules before delegating to persistence."""

    def __init__(self, repository: PersonalNotesRepository) -> None:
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

    def get(self, *, note_id: str, owner_id: str) -> dict[str, object] | None:
        return self._repository.get(note_id=note_id, owner_id=owner_id)

    def create(
        self, *, owner_id: str, title: str, body: str,
        note_date: str | None, now: datetime,
    ) -> dict[str, object]:
        title, body, note_date = normalize_personal_note(
            title=title, body=body, note_date=note_date
        )
        return self._repository.create(
            owner_id=owner_id, title=title, body=body, note_date=note_date, now=now
        )

    def update(
        self, *, note_id: str, owner_id: str, expected_version: int,
        title: str, body: str, note_date: str | None, now: datetime,
    ) -> dict[str, object] | None:
        title, body, note_date = normalize_personal_note(
            title=title, body=body, note_date=note_date
        )
        return self._repository.update(
            note_id=note_id, owner_id=owner_id, expected_version=expected_version,
            title=title, body=body, note_date=note_date, now=now,
        )

    def delete(self, *, note_id: str, owner_id: str) -> bool:
        return self._repository.delete(note_id=note_id, owner_id=owner_id)
