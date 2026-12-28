"""Privacy-first MAVIKA identity and friend-request API.

Only account identifiers and explicit friendship relationships are stored here.
Personal notes, files, reminders and other local workspace data are not synced.
"""
from __future__ import annotations

import secrets
import sqlite3
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.infrastructure.database.connection import transaction
from app.interfaces.web.constants import SESSION_COOKIE
from app.interfaces.web.dependencies import Dependencies


class FriendRequestPayload(BaseModel):
    mavika_id: str = Field(min_length=10, max_length=10, pattern=r"^MVK-[A-Z0-9]{6}$")


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


def _user_id(request: Request, deps: Dependencies) -> str:
    token = request.cookies.get(SESSION_COOKIE, "")
    user_id = deps.authentication.resolve_session(raw_token=token, now=datetime.now(UTC))
    if user_id is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    return user_id


def _profile_id(connection: sqlite3.Connection, user_id: str) -> str:
    row = connection.execute(
        "SELECT mavika_id FROM mavika_profiles WHERE user_id = ?", (user_id,)
    ).fetchone()
    if row is not None:
        return str(row["mavika_id"])
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    with transaction(connection):
        for _ in range(20):
            candidate = "MVK-" + "".join(secrets.choice(alphabet) for _ in range(6))
            try:
                connection.execute(
                    "INSERT INTO mavika_profiles(user_id, mavika_id, created_at) VALUES (?, ?, ?)",
                    (user_id, candidate, _now()),
                )
                return candidate
            except sqlite3.IntegrityError:
                existing = connection.execute(
                    "SELECT mavika_id FROM mavika_profiles WHERE user_id = ?", (user_id,)
                ).fetchone()
                if existing is not None:
                    return str(existing["mavika_id"])
        raise HTTPException(status_code=503, detail="Could not allocate MAVIKA ID")


def create_mavika_friends_router(services: Iterator[Dependencies]) -> APIRouter:
    router = APIRouter(prefix="/mavika", tags=["MAVIKA"])

    @router.get("/me")
    def get_my_mavika_profile(request: Request, deps: Dependencies = Depends(services)) -> dict[str, str]:
        user_id = _user_id(request, deps)
        return {"mavika_id": _profile_id(deps.connection, user_id)}

    @router.get("/users/{mavika_id}")
    def find_user(mavika_id: str, request: Request, deps: Dependencies = Depends(services)) -> dict[str, str]:
        _user_id(request, deps)
        normalized = mavika_id.strip().upper()
        if len(normalized) != 10 or not normalized.startswith("MVK-"):
            raise HTTPException(status_code=422, detail="Invalid MAVIKA ID")
        row = deps.connection.execute(
            "SELECT mavika_id FROM mavika_profiles WHERE mavika_id = ?", (normalized,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="MAVIKA ID not found")
        return {"mavika_id": str(row["mavika_id"])}

    @router.post("/friend-requests", status_code=status.HTTP_201_CREATED)
    def send_friend_request(payload: FriendRequestPayload, request: Request, deps: Dependencies = Depends(services)) -> dict[str, str]:
        sender_id = _user_id(request, deps)
        sender_mavika_id = _profile_id(deps.connection, sender_id)
        target = deps.connection.execute(
            "SELECT user_id, mavika_id FROM mavika_profiles WHERE mavika_id = ?",
            (payload.mavika_id,),
        ).fetchone()
        if target is None:
            raise HTTPException(status_code=404, detail="MAVIKA ID not found")
        recipient_id = str(target["user_id"])
        if recipient_id == sender_id:
            raise HTTPException(status_code=400, detail="You cannot add yourself")
        low_id, high_id = sorted((sender_id, recipient_id))
        if deps.connection.execute(
            "SELECT 1 FROM mavika_friendships WHERE user_low_id = ? AND user_high_id = ?",
            (low_id, high_id),
        ).fetchone():
            raise HTTPException(status_code=409, detail="Already friends")
        with transaction(deps.connection):
            existing = deps.connection.execute(
                """SELECT id, status FROM mavika_friend_requests
                   WHERE sender_id = ? AND recipient_id = ?""",
                (sender_id, recipient_id),
            ).fetchone()
            if existing is not None and str(existing["status"]) == "pending":
                raise HTTPException(status_code=409, detail="Request already sent")
            reverse = deps.connection.execute(
                """SELECT id FROM mavika_friend_requests
                   WHERE sender_id = ? AND recipient_id = ? AND status = 'pending'""",
                (recipient_id, sender_id),
            ).fetchone()
            if reverse is not None:
                raise HTTPException(status_code=409, detail="This user has already sent you a request")
            request_id = str(UUID(int=secrets.randbits(128), version=4))
            now = _now()
            deps.connection.execute(
                """INSERT INTO mavika_friend_requests(
                    id, sender_id, recipient_id, status, created_at, updated_at
                ) VALUES (?, ?, ?, 'pending', ?, ?)
                ON CONFLICT(sender_id, recipient_id) DO UPDATE SET
                    id = excluded.id, status = 'pending',
                    created_at = excluded.created_at, updated_at = excluded.updated_at""",
                (request_id, sender_id, recipient_id, now, now),
            )
        return {"request_id": request_id, "status": "pending", "to": str(target["mavika_id"])}

    @router.get("/friend-requests")
    def list_friend_requests(direction: Literal["incoming", "outgoing"] = "incoming", request: Request = None, deps: Dependencies = Depends(services)) -> list[dict[str, str]]:
        if request is None:
            raise HTTPException(status_code=400, detail="Request context missing")
        user_id = _user_id(request, deps)
        if direction == "incoming":
            rows = deps.connection.execute(
                """SELECT r.id, r.status, r.created_at, p.mavika_id
                   FROM mavika_friend_requests r
                   JOIN mavika_profiles p ON p.user_id = r.sender_id
                   WHERE r.recipient_id = ? AND r.status = 'pending'
                   ORDER BY r.created_at DESC""",
                (user_id,),
            ).fetchall()
            key = "from"
        else:
            rows = deps.connection.execute(
                """SELECT r.id, r.status, r.created_at, p.mavika_id
                   FROM mavika_friend_requests r
                   JOIN mavika_profiles p ON p.user_id = r.recipient_id
                   WHERE r.sender_id = ? AND r.status = 'pending'
                   ORDER BY r.created_at DESC""",
                (user_id,),
            ).fetchall()
            key = "to"
        return [{"request_id": str(row["id"]), "status": str(row["status"]), "created_at": str(row["created_at"]), key: str(row["mavika_id"])} for row in rows]

    @router.post("/friend-requests/{request_id}/accept")
    def accept_friend_request(request_id: str, request: Request, deps: Dependencies = Depends(services)) -> dict[str, str]:
        user_id = _user_id(request, deps)
        try:
            normalized_id = str(UUID(request_id))
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid request ID") from error
        with transaction(deps.connection):
            row = deps.connection.execute(
                """SELECT sender_id, recipient_id, status FROM mavika_friend_requests
                   WHERE id = ? AND recipient_id = ?""",
                (normalized_id, user_id),
            ).fetchone()
            if row is None or str(row["status"]) != "pending":
                raise HTTPException(status_code=404, detail="Pending request not found")
            sender_id = str(row["sender_id"])
            low_id, high_id = sorted((sender_id, user_id))
            now = _now()
            deps.connection.execute(
                """INSERT OR IGNORE INTO mavika_friendships(user_low_id, user_high_id, created_at)
                   VALUES (?, ?, ?)""",
                (low_id, high_id, now),
            )
            deps.connection.execute(
                "UPDATE mavika_friend_requests SET status = 'accepted', updated_at = ? WHERE id = ?",
                (now, normalized_id),
            )
        return {"status": "accepted"}

    @router.delete("/friend-requests/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
    def decline_or_cancel_friend_request(request_id: str, request: Request, deps: Dependencies = Depends(services)) -> None:
        user_id = _user_id(request, deps)
        try:
            normalized_id = str(UUID(request_id))
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid request ID") from error
        with transaction(deps.connection):
            cursor = deps.connection.execute(
                """UPDATE mavika_friend_requests SET status = 'declined', updated_at = ?
                   WHERE id = ? AND status = 'pending'
                     AND (sender_id = ? OR recipient_id = ?)""",
                (_now(), normalized_id, user_id, user_id),
            )
            if cursor.rowcount != 1:
                raise HTTPException(status_code=404, detail="Pending request not found")
        return None

    @router.get("/friends")
    def list_friends(request: Request, deps: Dependencies = Depends(services)) -> list[dict[str, str]]:
        user_id = _user_id(request, deps)
        rows = deps.connection.execute(
            """SELECT p.mavika_id FROM mavika_friendships f
               JOIN mavika_profiles p ON p.user_id =
                   CASE WHEN f.user_low_id = ? THEN f.user_high_id ELSE f.user_low_id END
               WHERE f.user_low_id = ? OR f.user_high_id = ?
               ORDER BY p.mavika_id""",
            (user_id, user_id, user_id),
        ).fetchall()
        return [{"mavika_id": str(row["mavika_id"])} for row in rows]

    @router.delete("/friends/{mavika_id}", status_code=status.HTTP_204_NO_CONTENT)
    def remove_friend(mavika_id: str, request: Request, deps: Dependencies = Depends(services)) -> None:
        user_id = _user_id(request, deps)
        row = deps.connection.execute(
            "SELECT user_id FROM mavika_profiles WHERE mavika_id = ?",
            (mavika_id.strip().upper(),),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Friend not found")
        other_id = str(row["user_id"])
        low_id, high_id = sorted((user_id, other_id))
        with transaction(deps.connection):
            cursor = deps.connection.execute(
                "DELETE FROM mavika_friendships WHERE user_low_id = ? AND user_high_id = ?",
                (low_id, high_id),
            )
            if cursor.rowcount != 1:
                raise HTTPException(status_code=404, detail="Friend not found")
        return None

    return router
