"""Application use cases for event-scoped notes.

The service is the application boundary between HTTP adapters and persistence.
Authorization and race-safe membership enforcement remain in the repository until
they can be moved without weakening its transactional guarantees.
"""

from datetime import datetime

from app.domain.notes import normalize_note
from app.infrastructure.database.notes_repository import NotesRepository


class NotesService:
    """Coordinate event-note use cases through the persistence port."""

    def __init__(self, repository: NotesRepository) -> None:
        self._repository = repository

    def list_for_event(
        self, *, event_id: str, user_id: str
    ) -> list[dict[str, object]] | None:
        return self._repository.list_for_event(event_id=event_id, user_id=user_id)

    def create(
        self,
        *,
        event_id: str,
        author_id: str,
        content: str,
        visibility: str,
        now: datetime,
    ) -> dict[str, object] | None:
        normalized_content, normalized_visibility = normalize_note(
            content=content, visibility=visibility
        )
        return self._repository.create(
            event_id=event_id,
            author_id=author_id,
            content=normalized_content,
            visibility=normalized_visibility,
            now=now,
        )

    def update(
        self,
        *,
        event_id: str,
        note_id: str,
        user_id: str,
        content: str,
        visibility: str,
        now: datetime,
    ) -> dict[str, object] | None:
        normalized_content, normalized_visibility = normalize_note(
            content=content, visibility=visibility
        )
        return self._repository.update(
            event_id=event_id,
            note_id=note_id,
            user_id=user_id,
            content=normalized_content,
            visibility=normalized_visibility,
            now=now,
        )

    def delete(self, *, event_id: str, note_id: str, user_id: str) -> bool:
        return self._repository.delete(
            event_id=event_id, note_id=note_id, user_id=user_id
        )
