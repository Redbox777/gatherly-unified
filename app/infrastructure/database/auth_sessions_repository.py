"""Persistence operations for server-managed authentication sessions."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
import sqlite3
from uuid import uuid4

from app.domain.auth_tokens import hash_token, issue_token
from app.infrastructure.database.connection import transaction


@dataclass(frozen=True, slots=True)
class CreatedSession:
    """A newly created session; the raw token is returned only once."""

    session_id: str
    user_id: str
    raw_token: str
    created_at: datetime
    expires_at: datetime


class AuthSessionsRepository:
    """Store token digests and validate sessions against expiry and revocation."""

    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    @property
    def connection(self) -> sqlite3.Connection:
        """Expose the connection so application services can own transactions."""
        return self._connection

    def create(self, *, user_id: str, now: datetime, expires_at: datetime) -> CreatedSession:
        """Create a session, persisting only the digest of its random token."""
        self._validate_times(now=now, expires_at=expires_at)
        issued = issue_token()
        session_id = str(uuid4())
        with transaction(self._connection):
            self._connection.execute(
                """INSERT INTO auth_sessions(
                    id, user_id, token_hash, created_at, expires_at, revoked_at
                ) VALUES (?, ?, ?, ?, ?, NULL)""",
                (
                    session_id,
                    user_id,
                    issued.digest,
                    self._format(now),
                    self._format(expires_at),
                ),
            )
        return CreatedSession(
            session_id=session_id,
            user_id=user_id,
            raw_token=issued.raw,
            created_at=now,
            expires_at=expires_at,
        )

    def create_if_email_identity_matches(
        self,
        *,
        identity_id: str,
        expected_password_hash: str,
        now: datetime,
        expires_at: datetime,
    ) -> CreatedSession | None:
        """Issue a session only if the verified email credential is still current.

        The identity check and session insert share one write transaction. A
        concurrent password change or reset therefore either happens first
        and prevents issuance, or happens afterward and revokes the new session.
        """
        self._validate_times(now=now, expires_at=expires_at)
        if not identity_id.strip() or not expected_password_hash.strip():
            raise ValueError("Identity ID and expected password hash must not be blank")

        with transaction(self._connection):
            identity = self._connection.execute(
                """SELECT user_id FROM auth_identities
                   WHERE id = ? AND provider = 'email'
                     AND verified_at IS NOT NULL AND password_hash = ?""",
                (identity_id, expected_password_hash),
            ).fetchone()
            if identity is None:
                return None

            user_id = str(identity["user_id"])
            issued = issue_token()
            session_id = str(uuid4())
            self._connection.execute(
                """INSERT INTO auth_sessions(
                    id, user_id, token_hash, created_at, expires_at, revoked_at
                ) VALUES (?, ?, ?, ?, ?, NULL)""",
                (
                    session_id,
                    user_id,
                    issued.digest,
                    self._format(now),
                    self._format(expires_at),
                ),
            )

        return CreatedSession(
            session_id=session_id,
            user_id=user_id,
            raw_token=issued.raw,
            created_at=now,
            expires_at=expires_at,
        )

    def get_active_user_id(self, *, raw_token: str, now: datetime) -> str | None:
        """Return the session owner only when the token is valid and active."""
        self._require_aware(now)
        if not raw_token or not raw_token.strip():
            return None
        row = self._connection.execute(
            """SELECT session.user_id FROM auth_sessions AS session
            WHERE session.token_hash = ? AND session.revoked_at IS NULL
              AND session.expires_at > ?
              AND NOT EXISTS (
                  SELECT 1 FROM pending_account_erasures AS pending
                  WHERE pending.user_id = session.user_id
              )""",
            (hash_token(raw_token), self._format(now)),
        ).fetchone()
        return str(row["user_id"]) if row is not None else None

    def is_recently_authenticated(
        self,
        *,
        raw_token: str,
        now: datetime,
        max_age_seconds: int = 600,
    ) -> bool:
        """Require a fresh active session for sensitive account operations."""
        self._require_aware(now)
        if max_age_seconds < 1:
            raise ValueError("Recent authentication window must be positive")
        if not raw_token or not raw_token.strip():
            return False
        cutoff = self._format(now - timedelta(seconds=max_age_seconds))
        row = self._connection.execute(
            """SELECT 1 FROM auth_sessions AS session
               WHERE session.token_hash = ? AND session.revoked_at IS NULL
                 AND session.expires_at > ?
                 AND session.created_at >= ? AND session.created_at <= ?
                 AND NOT EXISTS (
                     SELECT 1 FROM pending_account_erasures AS pending
                     WHERE pending.user_id = session.user_id
                 )""",
            (
                hash_token(raw_token),
                self._format(now),
                cutoff,
                self._format(now),
            ),
        ).fetchone()
        return row is not None

    def revoke(self, *, raw_token: str, now: datetime) -> bool:
        """Revoke a session once; return False for unknown or already revoked tokens."""
        self._require_aware(now)
        if not raw_token or not raw_token.strip():
            return False
        with transaction(self._connection):
            cursor = self._connection.execute(
                """UPDATE auth_sessions SET revoked_at = ?
                WHERE token_hash = ? AND revoked_at IS NULL""",
                (self._format(now), hash_token(raw_token)),
            )
            return cursor.rowcount == 1

    @staticmethod
    def _require_aware(value: datetime) -> None:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Datetime must include a timezone")

    @classmethod
    def _validate_times(cls, *, now: datetime, expires_at: datetime) -> None:
        cls._require_aware(now)
        cls._require_aware(expires_at)
        if expires_at <= now:
            raise ValueError("Session expiry must be after creation")

    @classmethod
    def _format(cls, value: datetime) -> str:
        cls._require_aware(value)
        return value.astimezone(UTC).isoformat(timespec="microseconds").replace(
            "+00:00", "Z"
        )
