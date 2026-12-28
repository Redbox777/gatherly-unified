import sqlite3
from datetime import UTC, datetime

import pytest

from app.infrastructure.database.connection import connect, migrate
from app.infrastructure.database.erasure_ledger import AccountErasureLedger
from app.infrastructure.database.personal_notes_repository import (
    PersonalNoteVersionConflict,
    PersonalNotesRepository,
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


def test_personal_note_crud_is_owner_scoped_and_versioned(tmp_path):
    connection = _database(tmp_path / "personal-notes.sqlite3")
    try:
        repository = PersonalNotesRepository(connection)
        created = repository.create(
            owner_id="owner-a", title="  Private note  ", body="  Body  ",
            note_date="2026-12-28", now=NOW,
        )
        assert created["title"] == "Private note"
        assert created["body"] == "Body"
        assert created["version"] == 1
        assert repository.get(note_id=created["id"], owner_id="owner-b") is None
        assert repository.list_for_owner(owner_id="owner-b") == []

        updated = repository.update(
            note_id=created["id"], owner_id="owner-a", expected_version=1,
            title="Updated", body="", note_date=None,
            now=datetime(2026, 12, 28, 11, 0, tzinfo=UTC),
        )
        assert updated is not None
        assert updated["version"] == 2
        assert updated["body"] == ""
        with pytest.raises(PersonalNoteVersionConflict) as conflict:
            repository.update(
                note_id=created["id"], owner_id="owner-a", expected_version=1,
                title="Stale", body="", note_date=None, now=NOW,
            )
        assert conflict.value.current_version == 2
        assert repository.update(
            note_id=created["id"], owner_id="owner-b", expected_version=2,
            title="Intrusion", body="", note_date=None, now=NOW,
        ) is None
        assert repository.delete(note_id=created["id"], owner_id="owner-b") is False
        assert repository.get(note_id=created["id"], owner_id="owner-a")["title"] == "Updated"
        assert repository.delete(note_id=created["id"], owner_id="owner-a") is True
    finally:
        connection.close()


def test_personal_note_rejects_naive_timestamp_without_persisting(tmp_path):
    connection = _database(tmp_path / "personal-notes-time.sqlite3")
    try:
        repository = PersonalNotesRepository(connection)
        with pytest.raises(ValueError, match="timezone-aware"):
            repository.create(
                owner_id="owner-a", title="Note", body="",
                note_date=None, now=datetime(2026, 12, 28, 10, 0),
            )
        assert repository.list_for_owner(owner_id="owner-a") == []
    finally:
        connection.close()


def test_personal_note_invalid_date_is_rejected(tmp_path):
    connection = _database(tmp_path / "personal-notes-date.sqlite3")
    try:
        repository = PersonalNotesRepository(connection)
        with pytest.raises(ValueError):
            repository.create(
                owner_id="owner-a", title="Note", body="",
                note_date="2026-02-30", now=NOW,
            )
        assert repository.list_for_owner(owner_id="owner-a") == []
    finally:
        connection.close()


def test_personal_notes_are_in_export_and_cascade_on_erasure(tmp_path):
    connection = _database(tmp_path / "personal-notes-privacy.sqlite3")
    try:
        repository = PersonalNotesRepository(connection)
        note = repository.create(
            owner_id="owner-a", title="Export me", body="Personal",
            note_date=None, now=NOW,
        )
        exported = PrivacyRepository(connection).export_user_data(user_id="owner-a")
        assert exported is not None
        assert exported["personal_notes"] == [{
            "id": note["id"], "title": "Export me", "body": "Personal",
            "note_date": None, "version": 1,
            "created_at": NOW.isoformat(), "updated_at": NOW.isoformat(),
        }]
        ledger = AccountErasureLedger(tmp_path / "ledger", b"x" * 32)
        assert PrivacyRepository(connection).delete_user_account(
            user_id="owner-a", erasure_ledger=ledger
        )
        assert connection.execute(
            "SELECT COUNT(*) FROM personal_notes WHERE owner_id = ?", ("owner-a",)
        ).fetchone()[0] == 0
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
    finally:
        connection.close()


def test_personal_note_schema_rejects_invalid_date_directly(tmp_path):
    connection = _database(tmp_path / "personal-notes-schema.sqlite3")
    try:
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                """INSERT INTO personal_notes(
                    id, owner_id, title, body, note_date, version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)""",
                (
                    "invalid-date-note", "owner-a", "Note", "",
                    "2026-02-30", NOW.isoformat(), NOW.isoformat(),
                ),
            )
    finally:
        connection.close()


def test_personal_note_keyset_pagination_is_stable_for_equal_timestamps(tmp_path):
    connection = _database(tmp_path / "personal-note-pagination-ties.sqlite3")
    try:
        repository = PersonalNotesRepository(connection)
        created = [
            repository.create(
                owner_id="owner-a", title=f"Note {index}", body="",
                note_date=None, now=NOW,
            )
            for index in range(3)
        ]
        expected_ids = sorted((note["id"] for note in created), reverse=True)
        cursor = None
        actual_ids = []
        while True:
            page = repository.list_for_owner(
                owner_id="owner-a", limit=1, cursor=cursor
            )
            if not page:
                break
            actual_ids.extend(note["id"] for note in page)
            last = page[-1]
            cursor = (last["updated_at"], last["id"])
        assert actual_ids == expected_ids
        assert len(actual_ids) == len(set(actual_ids))
    finally:
        connection.close()
