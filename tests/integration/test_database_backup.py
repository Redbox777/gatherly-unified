from datetime import UTC, datetime
import os
from pathlib import Path
import sqlite3

import pytest

from app.infrastructure.database.backup import (
    backup_database,
    backup_database_encrypted,
    prune_backups,
    restore_database,
)
from app.infrastructure.database.connection import connect, migrate
from app.infrastructure.database.erasure_ledger import (
    AccountErasureLedger,
    ErasureLedgerError,
)


def _create_database(path, title="Backed up event"):
    connection = connect(path)
    try:
        migrate(connection)
        connection.execute(
            "INSERT INTO events(id, owner_id, title, starts_at, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            ("event-1", "owner-1", title, None, "2026-11-14T00:00:00Z"),
        )
        connection.commit()
    finally:
        connection.close()


def _ledger(tmp_path):
    return AccountErasureLedger(tmp_path / "erasure-ledger", b"l" * 32)


def _event_title(path):
    connection = connect(path)
    try:
        row = connection.execute(
            "SELECT title FROM events WHERE id = ?", ("event-1",)
        ).fetchone()
        return row["title"]
    finally:
        connection.close()


def test_online_backup_and_restore_preserve_database_contents(tmp_path) -> None:
    source = tmp_path / "live.sqlite3"
    backup = tmp_path / "backups" / "gatherly.sqlite3"
    restored = tmp_path / "restore" / "gatherly.sqlite3"
    _create_database(source)
    backup_database(source, backup)

    restore_database(
        backup,
        restored,
        confirm_application_stopped=True,
        erasure_ledger=_ledger(tmp_path),
    )

    assert _event_title(restored) == "Backed up event"


def test_encrypted_backup_round_trip_and_permissions(tmp_path) -> None:
    source = tmp_path / "live.sqlite3"
    backup = tmp_path / "backups" / "gatherly-20261115.sqlite3.enc"
    restored = tmp_path / "restore" / "gatherly.sqlite3"
    key = os.urandom(32)
    _create_database(source)

    backup_database_encrypted(source, backup, key)
    assert backup.read_bytes().startswith(b"GATHERLY-ENC-BACKUP-V1\n")
    assert backup.stat().st_mode & 0o777 == 0o600

    restore_database(
        backup,
        restored,
        confirm_application_stopped=True,
        erasure_ledger=_ledger(tmp_path),
        encryption_key=key,
    )
    assert _event_title(restored) == "Backed up event"


def test_encrypted_backup_rejects_missing_or_wrong_key_without_overwriting_target(
    tmp_path,
) -> None:
    source = tmp_path / "live.sqlite3"
    backup = tmp_path / "backups" / "gatherly-20261115.sqlite3.enc"
    restored = tmp_path / "restore" / "gatherly.sqlite3"
    _create_database(source)
    backup_database_encrypted(source, backup, os.urandom(32))
    _create_database(restored, title="Keep this data")

    with pytest.raises(ValueError, match="requires the backup encryption key"):
        restore_database(
            backup,
            restored,
            confirm_application_stopped=True,
            erasure_ledger=_ledger(tmp_path),
        )

    with pytest.raises(ValueError, match="authentication failed"):
        restore_database(
            backup,
            restored,
            confirm_application_stopped=True,
            erasure_ledger=_ledger(tmp_path),
            encryption_key=os.urandom(32),
        )
    assert _event_title(restored) == "Keep this data"


def test_encrypted_backup_rejects_tampering(tmp_path) -> None:
    source = tmp_path / "live.sqlite3"
    backup = tmp_path / "backups" / "gatherly-20261115.sqlite3.enc"
    restored = tmp_path / "restore" / "gatherly.sqlite3"
    _create_database(source)
    key = os.urandom(32)
    backup_database_encrypted(source, backup, key)
    contents = bytearray(backup.read_bytes())
    contents[-20] ^= 0x01
    backup.write_bytes(contents)

    with pytest.raises(ValueError, match="authentication failed"):
        restore_database(
            backup,
            restored,
            confirm_application_stopped=True,
            erasure_ledger=_ledger(tmp_path),
            encryption_key=key,
        )


@pytest.mark.parametrize("damage", ["tag", "truncate"])
def test_failed_encrypted_restore_cleans_temporary_files_and_preserves_target(
    tmp_path, damage
) -> None:
    source = tmp_path / "live.sqlite3"
    backup = tmp_path / "backups" / "gatherly.sqlite3.enc"
    restored = tmp_path / "restore" / "gatherly.sqlite3"
    key = os.urandom(32)
    _create_database(source)
    backup_database_encrypted(source, backup, key)
    _create_database(restored, title="Keep this data")

    contents = bytearray(backup.read_bytes())
    if damage == "tag":
        contents[-1] ^= 0x80
    else:
        contents = contents[:-8]
    backup.write_bytes(contents)

    with pytest.raises(ValueError):
        restore_database(
            backup,
            restored,
            confirm_application_stopped=True,
            erasure_ledger=_ledger(tmp_path),
            encryption_key=key,
        )

    assert _event_title(restored) == "Keep this data"
    assert not list(restored.parent.glob(".gatherly-restore-*.tmp"))
    assert not list(restored.parent.glob(".gatherly-restore-staged-*.tmp"))


def test_restore_requires_explicit_application_stopped_confirmation(tmp_path) -> None:
    with pytest.raises(ValueError, match="Stop the application"):
        restore_database(
            tmp_path / "missing.sqlite3",
            tmp_path / "restored.sqlite3",
            confirm_application_stopped=False,
            erasure_ledger=_ledger(tmp_path),
        )


def test_backup_rejects_same_source_and_destination(tmp_path) -> None:
    source = tmp_path / "same.sqlite3"
    _create_database(source)
    with pytest.raises(ValueError, match="different files"):
        backup_database(source, source)


def test_prune_removes_only_expired_gatherly_encrypted_backups(tmp_path) -> None:
    now = datetime(2026, 11, 15, tzinfo=UTC)
    old_backup = tmp_path / "gatherly-old.sqlite3.enc"
    recent_backup = tmp_path / "gatherly-recent.sqlite3.enc"
    unrelated = tmp_path / "other.sqlite3.enc"
    old_backup.write_bytes(b"old")
    recent_backup.write_bytes(b"recent")
    unrelated.write_bytes(b"keep")
    os.utime(old_backup, (now.timestamp() - 40 * 86_400,) * 2)
    os.utime(recent_backup, (now.timestamp() - 2 * 86_400,) * 2)
    os.utime(unrelated, (now.timestamp() - 90 * 86_400,) * 2)

    removed = prune_backups(tmp_path, retention_days=30, now=now)

    assert removed == [old_backup]
    assert not old_backup.exists()
    assert recent_backup.exists()
    assert unrelated.exists()


def test_prune_rejects_zero_or_negative_retention(tmp_path) -> None:
    with pytest.raises(ValueError, match="at least one day"):
        prune_backups(tmp_path, retention_days=0)


def test_prune_requires_timezone_aware_clock(tmp_path) -> None:
    with pytest.raises(ValueError, match="timezone"):
        prune_backups(
            tmp_path,
            retention_days=30,
            now=datetime(2026, 11, 15),
        )



def _create_database_with_foreign_key_violation(path):
    connection = sqlite3.connect(path)
    try:
        connection.execute("PRAGMA foreign_keys = OFF")
        connection.executescript(
            """
            CREATE TABLE parent (id TEXT PRIMARY KEY);
            CREATE TABLE child (
                id TEXT PRIMARY KEY,
                parent_id TEXT NOT NULL REFERENCES parent(id)
            );
            INSERT INTO child(id, parent_id) VALUES ('orphan', 'missing-parent');
            """
        )
        connection.commit()
    finally:
        connection.close()


def test_backup_rejects_database_with_foreign_key_violations(tmp_path) -> None:
    source = tmp_path / "invalid.sqlite3"
    backup = tmp_path / "backups" / "gatherly.sqlite3"
    _create_database_with_foreign_key_violation(source)

    with pytest.raises(sqlite3.DatabaseError, match="foreign key check failed"):
        backup_database(source, backup)

    assert not backup.exists()


def test_restore_rejects_foreign_key_violations_without_overwriting_target(
    tmp_path,
) -> None:
    invalid_backup = tmp_path / "invalid.sqlite3"
    destination = tmp_path / "restore" / "gatherly.sqlite3"
    _create_database_with_foreign_key_violation(invalid_backup)
    _create_database(destination, title="Keep this data")

    with pytest.raises(sqlite3.DatabaseError, match="foreign key check failed"):
        restore_database(
            invalid_backup,
            destination,
            confirm_application_stopped=True,
            erasure_ledger=_ledger(tmp_path),
        )

    assert _event_title(destination) == "Keep this data"
    assert not list(destination.parent.glob(".gatherly-restore-*.tmp"))
    assert not list(destination.parent.glob(".gatherly-restore-staged-*.tmp"))

def test_restore_replays_account_erasure_before_replacing_database(tmp_path) -> None:
    source = tmp_path / "live.sqlite3"
    backup = tmp_path / "backups" / "gatherly.sqlite3"
    restored = tmp_path / "restore" / "gatherly.sqlite3"
    _create_database(source)
    connection = connect(source)
    try:
        connection.execute(
            "INSERT INTO users(id, created_at) VALUES (?, ?)",
            ("deleted-user", "2026-11-14T00:00:00Z"),
        )
        connection.execute(
            "INSERT INTO auth_identities(id, user_id, provider, provider_subject, "
            "password_hash, verified_at, created_at) VALUES (?, ?, 'email', ?, ?, ?, ?)",
            (
                "deleted-identity",
                "deleted-user",
                "deleted@example.test",
                "password-hash",
                "2026-11-14T00:00:00Z",
                "2026-11-14T00:00:00Z",
            ),
        )
        connection.commit()
    finally:
        connection.close()
    backup_database(source, backup)

    ledger = _ledger(tmp_path)
    ledger.record_deletion(
        user_id="deleted-user",
        deleted_at=datetime(2026, 11, 15, tzinfo=UTC),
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
            "SELECT COUNT(*) FROM users WHERE id = ?", ("deleted-user",)
        ).fetchone()[0] == 0
        assert connection.execute(
            "SELECT COUNT(*) FROM auth_identities WHERE id = ?",
            ("deleted-identity",),
        ).fetchone()[0] == 0
        connection.execute(
            "INSERT INTO users(id, created_at) VALUES (?, ?)",
            ("new-user", "2026-11-16T00:00:00Z"),
        )
        connection.commit()
        assert connection.execute(
            "SELECT COUNT(*) FROM users WHERE id = ?", ("new-user",)
        ).fetchone()[0] == 1
    finally:
        connection.close()


def test_restore_rejects_tampered_erasure_ledger_without_overwriting_target(
    tmp_path,
) -> None:
    source = tmp_path / "backup.sqlite3"
    destination = tmp_path / "restore.sqlite3"
    _create_database(source, title="Snapshot")
    _create_database(destination, title="Keep existing")
    ledger = _ledger(tmp_path)
    ledger.record_deletion(
        user_id="deleted-user", deleted_at=datetime.now(UTC)
    )
    event_file = next((tmp_path / "erasure-ledger").glob("*.json"))
    event_file.write_text('{"tampered":true}', encoding="utf-8")

    with pytest.raises(ErasureLedgerError, match="failed verification"):
        restore_database(
            source,
            destination,
            confirm_application_stopped=True,
            erasure_ledger=ledger,
        )
    assert _event_title(destination) == "Keep existing"





def test_restore_cli_does_not_require_backup_key_for_plaintext_snapshot(
    tmp_path, monkeypatch
) -> None:
    import base64
    import sys

    import app.infrastructure.database.backup as backup_module

    backup = tmp_path / "plain.sqlite3"
    backup.write_bytes(b"SQLite plaintext snapshot")
    destination = tmp_path / "restored.sqlite3"
    captured = {}

    monkeypatch.setenv(
        "GATHERLY_ERASURE_LEDGER_KEY",
        base64.b64encode(b"l" * 32).decode("ascii"),
    )
    monkeypatch.setenv("GATHERLY_ERASURE_LEDGER_PATH", str(tmp_path / "ledger"))
    monkeypatch.delenv("GATHERLY_BACKUP_ENCRYPTION_KEY", raising=False)
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "gatherly-backup",
            "restore",
            str(backup),
            str(destination),
            "--confirm-application-stopped",
        ],
    )
    monkeypatch.setattr(
        backup_module,
        "restore_database",
        lambda *args, **kwargs: captured.update(kwargs),
    )

    backup_module.main()

    assert captured["encryption_key"] is None
    assert captured["confirm_application_stopped"] is True

def test_restore_replays_committed_account_merge_against_pre_merge_backup(tmp_path) -> None:
    source = tmp_path / "live.sqlite3"
    backup_path = tmp_path / "backups" / "before-merge.sqlite3"
    restored = tmp_path / "restore" / "gatherly.sqlite3"
    connection = connect(source)
    try:
        migrate(connection)
        connection.execute(
            "INSERT INTO users(id, created_at) VALUES (?, ?)",
            ("target-user", "2026-11-14T00:00:00Z"),
        )
        connection.execute(
            "INSERT INTO users(id, created_at) VALUES (?, ?)",
            ("source-user", "2026-11-14T00:00:00Z"),
        )
        for identity_id, user_id, provider, subject in (
            ("target-identity", "target-user", "telegram", "123456789"),
            ("source-identity", "source-user", "email", "source@example.test"),
        ):
            password_hash = "password-hash" if provider == "email" else None
            connection.execute(
                "INSERT INTO auth_identities(id, user_id, provider, provider_subject, "
                "password_hash, verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    identity_id, user_id, provider, subject, password_hash,
                    "2026-11-14T00:00:00Z", "2026-11-14T00:00:00Z",
                ),
            )
        connection.commit()
    finally:
        connection.close()
    backup_database(source, backup_path)

    ledger = _ledger(tmp_path)
    intent = ledger.record_merge_intent(
        source_user_id="source-user",
        target_user_id="target-user",
        proof_identity_id="source-identity",
        created_at=datetime(2026, 11, 15, tzinfo=UTC),
    )
    assert ledger.record_merge_resolution(intent=intent, committed=True)

    restore_database(
        backup_path,
        restored,
        confirm_application_stopped=True,
        erasure_ledger=ledger,
    )
    connection = connect(restored)
    try:
        assert connection.execute(
            "SELECT 1 FROM users WHERE id = ?", ("target-user",)
        ).fetchone() is not None
        assert connection.execute(
            "SELECT 1 FROM users WHERE id = ?", ("source-user",)
        ).fetchone() is None
        assert connection.execute(
            "SELECT 1 FROM auth_identities WHERE id = ?", ("source-identity",)
        ).fetchone() is None
    finally:
        connection.close()


def test_restore_refuses_unresolved_merge_intent_without_overwriting_target(tmp_path) -> None:
    snapshot = tmp_path / "snapshot.sqlite3"
    destination = tmp_path / "restore.sqlite3"
    _create_database(snapshot, title="Snapshot")
    _create_database(destination, title="Keep existing")
    connection = connect(destination)
    try:
        connection.execute(
            "INSERT INTO users(id, created_at) VALUES (?, ?)",
            ("source-user", "2026-11-14T00:00:00Z"),
        )
        connection.execute(
            "INSERT INTO auth_identities(id, user_id, provider, provider_subject, "
            "password_hash, verified_at, created_at) VALUES (?, ?, 'email', ?, ?, ?, ?)",
            (
                "source-identity", "source-user", "source@example.test",
                "password-hash", "2026-11-14T00:00:00Z", "2026-11-14T00:00:00Z",
            ),
        )
        connection.commit()
    finally:
        connection.close()
    ledger = _ledger(tmp_path)
    ledger.record_merge_intent(
        source_user_id="source-user",
        target_user_id="target-user",
        proof_identity_id="source-identity",
        created_at=datetime.now(UTC),
    )

    with pytest.raises(ValueError, match="unresolved"):
        restore_database(
            snapshot,
            destination,
            confirm_application_stopped=True,
            erasure_ledger=ledger,
        )
    assert _event_title(destination) == "Keep existing"


@pytest.mark.parametrize("encrypted", [False, True])
def test_backup_fsyncs_directory_after_atomic_publish(
    tmp_path, monkeypatch, encrypted
) -> None:
    import app.infrastructure.database.backup as backup_module

    source = tmp_path / "live.sqlite3"
    destination = tmp_path / (
        "gatherly.sqlite3.enc" if encrypted else "gatherly.sqlite3"
    )
    _create_database(source)
    operations = []
    original_replace = os.replace

    def track_replace(source_path, destination_path):
        original_replace(source_path, destination_path)
        operations.append(("replace", destination_path))

    def track_directory_fsync(directory):
        operations.append(("fsync", directory))

    monkeypatch.setattr(backup_module.os, "replace", track_replace)
    monkeypatch.setattr(backup_module, "_fsync_directory", track_directory_fsync)

    if encrypted:
        backup_database_encrypted(source, destination, os.urandom(32))
    else:
        backup_database(source, destination)

    assert operations[-2:] == [
        ("replace", destination.resolve()),
        ("fsync", destination.parent.resolve()),
    ]
    assert destination.is_file()

def test_restore_rejects_unrecognized_encrypted_format_without_overwriting_target(
    tmp_path,
) -> None:
    source = tmp_path / "live.sqlite3"
    backup = tmp_path / "backups" / "gatherly.sqlite3.enc"
    restored = tmp_path / "restore" / "gatherly.sqlite3"
    _create_database(source)
    backup_database_encrypted(source, backup, os.urandom(32))
    _create_database(restored, title="Keep this data")
    contents = bytearray(backup.read_bytes())
    contents[0] ^= 0x01
    backup.write_bytes(contents)

    with pytest.raises(sqlite3.DatabaseError):
        restore_database(
            backup,
            restored,
            confirm_application_stopped=True,
            erasure_ledger=_ledger(tmp_path),
            encryption_key=os.urandom(32),
        )

    assert _event_title(restored) == "Keep this data"
    assert not list(restored.parent.glob(".gatherly-restore-*.tmp"))


def test_restore_aborts_without_removing_wal_sidecars_when_checkpoint_is_busy(
    tmp_path, monkeypatch
) -> None:
    import app.infrastructure.database.backup as backup_module

    destination = tmp_path / "destination.sqlite3"
    _create_database(destination)
    wal_path = Path(str(destination) + "-wal")
    shm_path = Path(str(destination) + "-shm")
    wal_path.write_bytes(b"committed-wal-frames")
    shm_path.write_bytes(b"shared-memory-state")

    class BusyCheckpointCursor:
        def fetchone(self):
            return (1, 3, 0)

    class BusyCheckpointConnection:
        def execute(self, statement):
            assert statement == "PRAGMA wal_checkpoint(TRUNCATE)"
            return BusyCheckpointCursor()

        def close(self):
            pass

    monkeypatch.setattr(
        backup_module.sqlite3, "connect", lambda path, timeout: BusyCheckpointConnection()
    )

    with pytest.raises(sqlite3.OperationalError, match="Could not checkpoint"):
        backup_module._prepare_destination_for_replace(destination)

    assert wal_path.read_bytes() == b"committed-wal-frames"
    assert shm_path.read_bytes() == b"shared-memory-state"


def test_failed_restore_preserves_committed_wal_data_in_existing_target(
    tmp_path, monkeypatch
) -> None:
    import app.infrastructure.database.backup as backup_module

    source = tmp_path / "source.sqlite3"
    destination = tmp_path / "destination.sqlite3"
    backup = tmp_path / "backup.sqlite3"
    _create_database(source, title="Replacement snapshot")
    _create_database(destination, title="Old checkpointed value")

    connection = connect(destination)
    try:
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute(
            "UPDATE events SET title = ? WHERE id = ?",
            ("Keep committed WAL data", "event-1"),
        )
        connection.commit()
        wal_path = Path(str(destination) + "-wal")
        wal_snapshot = wal_path.read_bytes()
        main_snapshot = destination.read_bytes()
    finally:
        connection.close()

    # Simulate a crash: restore the pre-checkpoint main file plus committed WAL frames.
    destination.write_bytes(main_snapshot)
    Path(str(destination) + "-wal").write_bytes(wal_snapshot)
    Path(str(destination) + "-shm").unlink(missing_ok=True)

    backup_database(source, backup)
    original_replace = os.replace

    def fail_final_publish(source_path, destination_path):
        if Path(destination_path) == destination.resolve():
            raise OSError("simulated failure publishing restored database")
        original_replace(source_path, destination_path)

    monkeypatch.setattr(backup_module.os, "replace", fail_final_publish)

    with pytest.raises(OSError, match="simulated failure"):
        restore_database(
            backup,
            destination,
            confirm_application_stopped=True,
            erasure_ledger=_ledger(tmp_path),
        )

    assert _event_title(destination) == "Keep committed WAL data"
