"""Invite-only MAVIKA account activation and bearer-session API."""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
import secrets
import sqlite3
from typing import Any

from argon2 import PasswordHasher
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.infrastructure.database.mavika_postgres import mavika_transaction
from app.interfaces.web.dependencies import Dependencies


logger = logging.getLogger(__name__)
_PASSWORD_HASHER = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)


class ActivateAccountPayload(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    promo_code: str = Field(min_length=8, max_length=256)
    password: str = Field(min_length=12, max_length=1024)


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


def _hash_code(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _new_recovery_key() -> str:
    return "MVK-REC-" + secrets.token_urlsafe(32)


def _new_invite_code() -> str:
    return "MVK-" + secrets.token_urlsafe(24)


def _create_invite(connection: Any, creator_id: str) -> str:
    code = _new_invite_code()
    connection.execute(
        """
        INSERT INTO mavika_invite_codes(id, code_hash, created_by, created_at)
        VALUES (?, ?, ?, ?)
        """,
        (str(uuid4()), _hash_code(code), creator_id, _now()),
    )
    return code


def _resolve_user(request: Request, deps: Dependencies) -> str:
    authorization = request.headers.get("authorization", "")
    token = authorization[7:].strip() if authorization.startswith("Bearer ") else ""
    user_id = deps.mavika_authentication.resolve_session(
        raw_token=token, now=datetime.now(UTC)
    )
    if user_id is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return user_id


def create_mavika_invite_auth_router(
    services: Callable[..., Iterator[Dependencies]],
) -> APIRouter:
    router = APIRouter(prefix="/mavika", tags=["MAVIKA identity"])
    ServiceDependency = Depends(services)

    @router.post("/auth/guest", status_code=status.HTTP_201_CREATED)
    def create_test_guest(deps: Dependencies = ServiceDependency) -> dict[str, object]:
        """Create an isolated temporary test identity; disabled unless explicitly enabled."""
        if os.environ.get("MAVIKA_TEST_GUESTS_ENABLED", "").strip().casefold() != "true":
            raise HTTPException(status_code=404, detail="Not found")

        now = datetime.now(UTC)
        now_text = _now()
        user_id = str(uuid4())
        username = "Guest-" + secrets.token_hex(4)
        username_key = username.casefold()
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        mavika_id = "MVK-" + "".join(secrets.choice(alphabet) for _ in range(6))
        with mavika_transaction(deps.mavika_connection):
            deps.mavika_connection.execute(
                "INSERT INTO users(id, created_at) VALUES (?, ?)", (user_id, now_text)
            )
            deps.mavika_connection.execute(
                """
                INSERT INTO mavika_accounts(
                    user_id, username, username_key, role, invited_by,
                    password_hash, recovery_key_hash, created_at
                ) VALUES (?, ?, ?, 'member', NULL, NULL, NULL, ?)
                """,
                (user_id, username, username_key, now_text),
            )
            deps.mavika_connection.execute(
                "INSERT INTO mavika_profiles(user_id, mavika_id, created_at) VALUES (?, ?, ?)",
                (user_id, mavika_id, now_text),
            )

        session = deps.mavika_sessions.create(user_id=user_id, now=now)
        return {
            "user_id": user_id,
            "username": username,
            "mavika_id": mavika_id,
            "role": "member",
            "level": 1,
            "experience": 0,
            "access_token": session.raw_token,
            "token_type": "Bearer",
            "expires_at": session.expires_at.isoformat(),
            "test_guest": True,
        }

    @router.post("/auth/activate", status_code=status.HTTP_201_CREATED)
    def activate_account(
        payload: ActivateAccountPayload,
        deps: Dependencies = ServiceDependency,
    ) -> dict[str, object]:
        username = payload.username.strip()
        if re.fullmatch(r"[\w.-]{3,32}", username, flags=re.UNICODE) is None:
            raise HTTPException(
                status_code=422,
                detail="Nickname must be 3–32 letters, digits, dots, dashes or underscores",
            )
        username_key = username.casefold()
        code = payload.promo_code.strip()
        founder_code = os.environ.get("MAVIKA_FOUNDER_CODE", "")
        now = datetime.now(UTC)
        now_text = _now()
        password_hash = _PASSWORD_HASHER.hash(payload.password)
        recovery_key = _new_recovery_key()
        recovery_key_hash = _hash_code(recovery_key)
        user_id = str(uuid4())
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        mavika_id = "MVK-" + "".join(secrets.choice(alphabet) for _ in range(6))

        try:
            with mavika_transaction(deps.mavika_connection):
                if deps.mavika_connection.execute(
                    "SELECT 1 FROM mavika_accounts WHERE username_key = ?",
                    (username_key,),
                ).fetchone():
                    raise HTTPException(status_code=409, detail="Nickname is already taken")

                # The invite's redeemed_by column references users(id), so the
                # user row must exist before the one-time redemption update.
                deps.mavika_connection.execute(
                    "INSERT INTO users(id, created_at) VALUES (?, ?)",
                    (user_id, now_text),
                )

                founder_exists = deps.mavika_connection.execute(
                    "SELECT 1 FROM mavika_accounts WHERE role = 'founder' LIMIT 1"
                ).fetchone() is not None
                invited_by: str | None = None
                if founder_code and not founder_exists and hmac.compare_digest(code, founder_code):
                    role = "founder"
                else:
                    invite = deps.mavika_connection.execute(
                        """
                        SELECT id, created_by FROM mavika_invite_codes
                        WHERE code_hash = ? AND redeemed_at IS NULL
                          AND (expires_at IS NULL OR expires_at > ?)
                        """,
                        (_hash_code(code), now_text),
                    ).fetchone()
                    if invite is None:
                        raise HTTPException(
                            status_code=401,
                            detail="Invalid or already used invitation code",
                        )
                    role = "member"
                    invited_by = str(invite["created_by"])
                    redeemed = deps.mavika_connection.execute(
                        """
                        UPDATE mavika_invite_codes
                        SET redeemed_by = ?, redeemed_at = ?
                        WHERE id = ? AND redeemed_at IS NULL
                        """,
                        (user_id, now_text, str(invite["id"])),
                    )
                    if redeemed.rowcount != 1:
                        raise HTTPException(
                            status_code=409,
                            detail="Invitation code was already used",
                        )

                deps.mavika_connection.execute(
                    """
                    INSERT INTO mavika_accounts(
                        user_id, username, username_key, role, invited_by,
                        password_hash, recovery_key_hash, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (user_id, username, username_key, role, invited_by,
                     password_hash, recovery_key_hash, now_text),
                )
                deps.mavika_connection.execute(
                    """
                    INSERT INTO mavika_profiles(user_id, mavika_id, created_at)
                    VALUES (?, ?, ?)
                    """,
                    (user_id, mavika_id, now_text),
                )
                invite_code = _create_invite(deps.mavika_connection, user_id)
        except sqlite3.IntegrityError:
            logger.exception("MAVIKA account activation failed due to a database constraint")
            raise HTTPException(status_code=409, detail="Account or invitation conflict") from None

        session = deps.mavika_sessions.create(user_id=user_id, now=now)
        return {
            "user_id": user_id,
            "username": username,
            "mavika_id": mavika_id,
            "role": role,
            "level": 1,
            "experience": 0,
            "access_token": session.raw_token,
            "token_type": "Bearer",
            "expires_at": session.expires_at.isoformat(),
            "invite_code": invite_code,
            "recovery_key": recovery_key,
        }

    @router.get("/auth/me")
    def current_mavika_account(
        request: Request,
        deps: Dependencies = ServiceDependency,
    ) -> dict[str, object]:
        user_id = _resolve_user(request, deps)
        row = deps.mavika_connection.execute(
            """
            SELECT a.username, a.role, a.level, a.experience, p.mavika_id
            FROM mavika_accounts AS a
            JOIN mavika_profiles AS p ON p.user_id = a.user_id
            WHERE a.user_id = ?
            """,
            (user_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="MAVIKA account not found")
        return {
            "user_id": user_id,
            "username": str(row["username"]),
            "mavika_id": str(row["mavika_id"]),
            "role": str(row["role"]),
            "level": int(row["level"]),
            "experience": int(row["experience"]),
        }

    @router.post("/invitations", status_code=status.HTTP_201_CREATED)
    def create_invitation(
        request: Request,
        deps: Dependencies = ServiceDependency,
    ) -> dict[str, str]:
        user_id = _resolve_user(request, deps)
        if deps.mavika_connection.execute(
            "SELECT 1 FROM mavika_accounts WHERE user_id = ?", (user_id,)
        ).fetchone() is None:
            raise HTTPException(status_code=404, detail="MAVIKA account not found")
        with mavika_transaction(deps.mavika_connection):
            # Keep one active invitation per account. Issuing a replacement
            # immediately expires any older, unredeemed codes.
            now_text = _now()
            deps.mavika_connection.execute(
                """
                UPDATE mavika_invite_codes
                SET expires_at = ?
                WHERE created_by = ? AND redeemed_at IS NULL
                  AND (expires_at IS NULL OR expires_at > ?)
                """,
                (now_text, user_id, now_text),
            )
            code = _create_invite(deps.mavika_connection, user_id)
        return {"invite_code": code, "uses": "1"}

    return router
