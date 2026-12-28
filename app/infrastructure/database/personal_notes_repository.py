"""Owner-scoped persistence for private personal notes."""

import sqlite3
from datetime import UTC, datetime
from uuid import uuid4

from app.domain.personal_notes import normalize_personal_note
from app.infrastructure.database.connection import transaction


class PersonalNoteVersionConflict(Exception):
    """Raised when an update targets an older personal-note version."""

    def __init__(self, current_version: int) -> None:
        super().__init__("Personal note has changed")
        self.current_version = current_version


class PersonalNotesRepository:
    """Persist personal notes with SQL-enforced owner isolation."""

    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def list_for_owner(
        self,
        *,
        owner_id: str,
        limit: int = 50,
        cursor: tuple[str, str] | None = None,
    ) -> list[dict[str, object]]:
        if not 1 <= limit <= 101:
            raise ValueError("Personal note page limit must be between 1 and 101")
        if cursor is None:
            rows = self._connection.execute(
                """SELECT id, title, body, note_date, version, created_at, updated_at
                   FROM personal_notes WHERE owner_id = ?
                   ORDER BY updated_at DESC, id DESC LIMIT ?""",
                (owner_id, limit),
            ).fetchall()
        else:
            updated_at, note_id = cursor
            rows = self._connection.execute(
                """SELECT id, title, body, note_date, version, created_at, updated_at
                   FROM personal_notes
                   WHERE owner_id = ?
                     AND (updated_at < ? OR (updated_at = ? AND id < ?))
                   ORDER BY updated_at DESC, id DESC LIMIT ?""",
                (owner_id, updated_at, updated_at, note_id, limit),
            ).fetchall()
        return [dict(row) for row in rows]

    def get(self, *, note_id: str, owner_id: str) -> dict[str, object] | None:
        row = self._connection.execute(
            """SELECT id, title, body, note_date, version, created_at, updated_at
               FROM personal_notes WHERE id = ? AND owner_id = ?""",
            (note_id, owner_id),
        ).fetchone()
        return dict(row) if row is not None else None

    def create(
        self, *, owner_id: str, title: str, body: str,
        note_date: str | None, now: datetime,
    ) -> dict[str, object]:
        normalized_title, normalized_body, normalized_date = normalize_personal_note(
            title=title, body=body, note_date=note_date
        )
        timestamp = self._format(now)
        note_id = str(uuid4())
        with transaction(self._connection):
            self._connection.execute(
                """INSERT INTO personal_notes(
                    id, owner_id, title, body, note_date, version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)""",
                (
                    note_id, owner_id, normalized_title, normalized_body,
                    normalized_date, timestamp, timestamp,
                ),
            )
            result = self.get(note_id=note_id, owner_id=owner_id)
            assert result is not None
            return result

    def update(
        self, *, note_id: str, owner_id: str, expected_version: int,
        title: str, body: str, note_date: str | None, now: datetime,
    ) -> dict[str, object] | None:
        if (
            isinstance(expected_version, bool)
            or not isinstance(expected_version, int)
            or expected_version < 1
        ):
            raise ValueError("Expected version must be a positive integer")
        normalized_title, normalized_body, normalized_date = normalize_personal_note(
            title=title, body=body, note_date=note_date
        )
        with transaction(self._connection):
            current = self._connection.execute(
                "SELECT version FROM personal_notes WHERE id = ? AND owner_id = ?",
                (note_id, owner_id),
            ).fetchone()
            if current is None:
                return None
            if int(current["version"]) != expected_version:
                raise PersonalNoteVersionConflict(int(current["version"]))
            cursor = self._connection.execute(
                """UPDATE personal_notes
                   SET title = ?, body = ?, note_date = ?, version = version + 1,
                       updated_at = ?
                   WHERE id = ? AND owner_id = ? AND version = ?""",
                (
                    normalized_title, normalized_body, normalized_date, self._format(now),
                    note_id, owner_id, expected_version,
                ),
            )
            if cursor.rowcount != 1:
                return None
            result = self.get(note_id=note_id, owner_id=owner_id)
            assert result is not None
            return result

    def delete(self, *, note_id: str, owner_id: str) -> bool:
        with transaction(self._connection):
            cursor = self._connection.execute(
                "DELETE FROM personal_notes WHERE id = ? AND owner_id = ?",
                (note_id, owner_id),
            )
        return cursor.rowcount == 1

    @staticmethod
    def _format(value: datetime) -> str:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Datetime must be timezone-aware")
        return value.astimezone(UTC).isoformat()
