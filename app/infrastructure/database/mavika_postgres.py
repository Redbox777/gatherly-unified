"""PostgreSQL persistence for MAVIKA Online Core.

The legacy Gatherly workspace repositories remain on their existing SQLite store;
MAVIKA identity, friendship, session, and direct-message records use PostgreSQL.
"""

from contextlib import contextmanager
from collections.abc import Iterator, Sequence
from datetime import UTC, datetime, timedelta
import os
import re
import sqlite3
from typing import Any
from uuid import uuid4

import psycopg
from psycopg import pq
from psycopg.rows import dict_row

from app.domain.auth_tokens import hash_token, issue_token
from app.infrastructure.database.auth_sessions_repository import CreatedSession
from app.infrastructure.database.connection import transaction as sqlite_transaction


_SCHEMA: tuple[str, ...] = (
    """CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL, revoked_at TEXT NULL,
        CHECK (expires_at > created_at)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_mavika_auth_sessions_user_expiry "
    "ON auth_sessions(user_id, expires_at)",
    """CREATE TABLE IF NOT EXISTS mavika_accounts (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('founder', 'team', 'member')),
        invited_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
        level BIGINT NOT NULL DEFAULT 1 CHECK (level >= 1),
        experience BIGINT NOT NULL DEFAULT 0 CHECK (experience >= 0),
        password_hash TEXT NULL, recovery_key_hash TEXT NULL, created_at TEXT NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_mavika_accounts_invited_by ON mavika_accounts(invited_by)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_mavika_single_founder "
    "ON mavika_accounts(role) WHERE role = 'founder'", 
    """CREATE TABLE IF NOT EXISTS mavika_profiles (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        mavika_id TEXT NOT NULL UNIQUE CHECK (mavika_id ~ '^MVK-[A-Z0-9]{6}$'),
        created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS mavika_invite_codes (
        id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL, expires_at TEXT NULL,
        redeemed_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
        redeemed_at TEXT NULL,
        CHECK ((redeemed_by IS NULL) = (redeemed_at IS NULL)),
        CHECK (expires_at IS NULL OR expires_at > created_at)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_mavika_invite_codes_creator "
    "ON mavika_invite_codes(created_by, created_at)",
    """CREATE TABLE IF NOT EXISTS mavika_friend_requests (
        id TEXT PRIMARY KEY, sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        CHECK (sender_id <> recipient_id), UNIQUE(sender_id, recipient_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_mavika_friend_requests_recipient "
    "ON mavika_friend_requests(recipient_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_mavika_friend_requests_sender "
    "ON mavika_friend_requests(sender_id, status, created_at)",
    """CREATE TABLE IF NOT EXISTS mavika_friendships (
        user_low_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_high_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL, PRIMARY KEY(user_low_id, user_high_id),
        CHECK (user_low_id < user_high_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_mavika_friendships_high ON mavika_friendships(user_high_id)",
    """CREATE TABLE IF NOT EXISTS mavika_conversations (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('direct', 'group')),
        pair_low_user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE,
        pair_high_user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        last_message_sequence BIGINT NOT NULL DEFAULT 0 CHECK (last_message_sequence >= 0),
        CHECK ((kind = 'direct' AND pair_low_user_id IS NOT NULL AND pair_high_user_id IS NOT NULL
                AND pair_low_user_id < pair_high_user_id)
            OR (kind = 'group' AND pair_low_user_id IS NULL AND pair_high_user_id IS NULL))
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_mavika_direct_pair "
    "ON mavika_conversations(pair_low_user_id, pair_high_user_id) WHERE kind = 'direct'",
    """CREATE TABLE IF NOT EXISTS mavika_conversation_members (
        conversation_id TEXT NOT NULL REFERENCES mavika_conversations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined_at TEXT NOT NULL, left_at TEXT NULL,
        last_read_sequence BIGINT NOT NULL DEFAULT 0 CHECK (last_read_sequence >= 0),
        PRIMARY KEY(conversation_id, user_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_mavika_conversation_members_user "
    "ON mavika_conversation_members(user_id, left_at, conversation_id)",
    """CREATE TABLE IF NOT EXISTS mavika_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES mavika_conversations(id) ON DELETE CASCADE,
        sequence BIGINT NOT NULL CHECK (sequence >= 1),
        sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        client_operation_id TEXT NOT NULL CHECK (
            length(trim(client_operation_id)) BETWEEN 1 AND 80
        ),
        body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
        created_at TEXT NOT NULL, UNIQUE(conversation_id, sequence),
        UNIQUE(sender_id, client_operation_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_mavika_messages_conversation_sequence "
    "ON mavika_messages(conversation_id, sequence DESC)",
    "CREATE INDEX IF NOT EXISTS idx_mavika_messages_sender_created "
    "ON mavika_messages(sender_id, created_at DESC)",
)


class MavikaPostgresConnection:
    """Small DB-API compatibility wrapper for existing MAVIKA SQL modules."""

    def __init__(self, raw: psycopg.Connection[Any]) -> None:
        self.raw = raw

    @property
    def in_transaction(self) -> bool:
        return self.raw.info.transaction_status != pq.TransactionStatus.IDLE

    def execute(self, query: str, params: Sequence[Any] | None = None) -> Any:
        sql = re.sub(r"(?<!\?)\?(?!\?)", "%s", query)
        sql = re.sub(r"\bMAX\s*\(", "GREATEST(", sql, flags=re.IGNORECASE)
        sql = re.sub(r"^\s*BEGIN\s+IMMEDIATE\s*$", "BEGIN", sql, flags=re.IGNORECASE)
        try:
            return self.raw.execute(sql, tuple(params or ()))
        except psycopg.IntegrityError as error:
            raise sqlite3.IntegrityError(str(error)) from error

    def commit(self) -> None:
        self.raw.commit()

    def rollback(self) -> None:
        self.raw.rollback()

    def close(self) -> None:
        self.raw.close()


def connect_mavika_postgres(database_url: str | None = None) -> MavikaPostgresConnection:
    """Open one request-scoped PostgreSQL connection through the Neon pooler."""
    url = database_url or os.environ.get("DATABASE_URL", "")
    if not url.startswith(("postgres://", "postgresql://")):
        raise RuntimeError("DATABASE_URL must contain a PostgreSQL connection URL")
    raw = psycopg.connect(
        url, autocommit=True, row_factory=dict_row, prepare_threshold=None,
        connect_timeout=10, application_name="mavika-api",
    )
    return MavikaPostgresConnection(raw)



def clear_legacy_mavika_sqlite(connection: sqlite3.Connection) -> None:
    """Remove obsolete MAVIKA test records from the retired SQLite store.

    The shared users table is intentionally retained because it also backs
    legacy Gatherly identities and other workspace records.
    """
    with sqlite_transaction(connection):
        connection.execute(
            "DELETE FROM auth_sessions WHERE user_id IN (SELECT user_id FROM mavika_accounts)"
        )
        for table in (
            "mavika_messages",
            "mavika_conversation_members",
            "mavika_conversations",
            "mavika_friendships",
            "mavika_friend_requests",
            "mavika_invite_codes",
            "mavika_profiles",
            "mavika_accounts",
        ):
            connection.execute(f"DELETE FROM {table}")


def migrate_mavika_postgres(connection: MavikaPostgresConnection) -> None:
    """Create/update the isolated MAVIKA Online Core schema idempotently."""
    connection.execute(
        "CREATE TABLE IF NOT EXISTS mavika_schema_migrations "
        "(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)"
    )
    with mavika_transaction(connection):
        for statement in _SCHEMA:
            connection.execute(statement)
        connection.execute(
            "INSERT INTO mavika_schema_migrations(version, applied_at) "
            "VALUES (?, ?) ON CONFLICT(version) DO NOTHING",
            (1, datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")),
        )


@contextmanager
def mavika_transaction(connection: Any) -> Iterator[Any]:
    """Use the matching transaction strategy for PostgreSQL or SQLite tests."""
    if isinstance(connection, sqlite3.Connection):
        with sqlite_transaction(connection):
            yield connection
        return
    if connection.in_transaction:
        raise RuntimeError("Cannot start a transaction while another is active")
    try:
        connection.execute("BEGIN IMMEDIATE")
        yield connection
        connection.commit()
    except BaseException:
        connection.rollback()
        raise


class MavikaPostgresSessions:
    """Bearer-session service backed by the persistent MAVIKA PostgreSQL schema."""

    def __init__(self, connection: MavikaPostgresConnection) -> None:
        self.connection = connection

    def create(self, *, user_id: str, now: datetime) -> CreatedSession:
        issued = issue_token()
        session_id = str(uuid4())
        expires_at = now + timedelta(days=14)
        with mavika_transaction(self.connection):
            self.connection.execute(
                "INSERT INTO auth_sessions(id,user_id,token_hash,created_at,expires_at,revoked_at) "
                "VALUES (?,?,?,?,?,NULL)",
                (session_id, user_id, issued.digest, self._format(now), self._format(expires_at)),
            )
        return CreatedSession(session_id, user_id, issued.raw, now, expires_at)

    def resolve(self, *, raw_token: str, now: datetime) -> str | None:
        if not raw_token.strip():
            return None
        row = self.connection.execute(
            "SELECT user_id FROM auth_sessions WHERE token_hash = ? "
            "AND revoked_at IS NULL AND expires_at > ?",
            (hash_token(raw_token), self._format(now)),
        ).fetchone()
        return str(row["user_id"]) if row else None

    def revoke(self, *, raw_token: str, now: datetime) -> bool:
        if not raw_token.strip():
            return False
        with mavika_transaction(self.connection):
            result = self.connection.execute(
                "UPDATE auth_sessions SET revoked_at = ? "
                "WHERE token_hash = ? AND revoked_at IS NULL",
                (self._format(now), hash_token(raw_token)),
            )
        return bool(result.rowcount == 1)

    @staticmethod
    def _format(value: datetime) -> str:
        return value.astimezone(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


class MavikaPostgresAuthentication:
    """Authentication facade matching the existing MAVIKA router contract."""

    def __init__(self, sessions: MavikaPostgresSessions) -> None:
        self.sessions = sessions

    def resolve_session(self, *, raw_token: str, now: datetime) -> str | None:
        return self.sessions.resolve(raw_token=raw_token, now=now)
