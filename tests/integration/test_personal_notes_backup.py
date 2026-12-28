from datetime import UTC, datetime

from app.infrastructure.database.backup import backup_database, restore_database
from app.infrastructure.database.connection import connect, migrate
from app.infrastructure.database.erasure_ledger import AccountErasureLedger
from app.infrastructure.database.personal_notes_repository import PersonalNotesRepository
from app.infrastructure.database.personal_tasks_repository import PersonalTasksRepository


def test_backup_restore_preserves_personal_notes_and_replays_erasure(tmp_path):
    source = tmp_path / "source.sqlite3"
    backup = tmp_path / "backup.sqlite3"
    restored = tmp_path / "restored.sqlite3"
    connection = connect(source)
    try:
        migrate(connection)
        connection.execute(
            "INSERT INTO users(id, created_at) VALUES (?, ?)",
            ("backup-user", "2026-12-28T10:00:00+00:00"),
        )
        connection.commit()
        PersonalNotesRepository(connection).create(
            owner_id="backup-user",
            title="Private backup note",
            body="Must be erased after restore",
            note_date="2026-12-28",
            now=datetime(2026, 12, 28, 10, 0, tzinfo=UTC),
        )
        PersonalTasksRepository(connection).create(
            owner_id="backup-user",
            title="Private backup task",
            description="Woodwork",
            due_on="2026-12-29",
            completed=False,
            priority="high",
            tags=("Workshop",),
            checklist=(("Prepare tools", False),),
            depends_on_ids=(),
            now=datetime(2026, 12, 28, 10, 0, tzinfo=UTC),
        )
    finally:
        connection.close()

    backup_database(source, backup)
    preserved = tmp_path / "restored-preserved.sqlite3"
    empty_ledger = AccountErasureLedger(tmp_path / "empty-ledger", b"e" * 32)
    restore_database(
        backup,
        preserved,
        confirm_application_stopped=True,
        erasure_ledger=empty_ledger,
    )
    preserved_connection = connect(preserved)
    try:
        assert preserved_connection.execute(
            "SELECT title FROM personal_notes WHERE owner_id = ?", ("backup-user",)
        ).fetchone()["title"] == "Private backup note"
        assert preserved_connection.execute(
            "SELECT title FROM personal_tasks WHERE owner_id = ?", ("backup-user",)
        ).fetchone()["title"] == "Private backup task"
        assert preserved_connection.execute(
            "SELECT title FROM personal_task_items"
        ).fetchone()["title"] == "Prepare tools"
        assert preserved_connection.execute("PRAGMA foreign_key_check").fetchall() == []
    finally:
        preserved_connection.close()

    ledger = AccountErasureLedger(tmp_path / "ledger", b"z" * 32)
    ledger.record_deletion(
        user_id="backup-user",
        deleted_at=datetime(2026, 12, 29, 10, 0, tzinfo=UTC),
    )
    restore_database(
        backup,
        restored,
        confirm_application_stopped=True,
        erasure_ledger=ledger,
    )

    connection = connect(restored)
    try:
        assert connection.execute(
            "SELECT COUNT(*) FROM users WHERE id = ?", ("backup-user",)
        ).fetchone()[0] == 0
        assert connection.execute(
            "SELECT COUNT(*) FROM personal_notes WHERE owner_id = ?", ("backup-user",)
        ).fetchone()[0] == 0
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
