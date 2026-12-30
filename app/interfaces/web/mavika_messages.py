"""MAVIKA direct text conversations (M1).

Message bodies are transported over HTTPS and stored server-side for this MVP.
This is not end-to-end encryption; clients must not advertise it as such.
"""

from collections.abc import Callable, Iterator
import sqlite3
from datetime import UTC, datetime
from typing import Annotated, Any, cast
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator

from app.infrastructure.database.mavika_postgres import mavika_transaction
from app.interfaces.web.dependencies import Dependencies


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


def _current_user(request: Request, deps: Dependencies) -> str:
    authorization = request.headers.get("authorization", "")
    token = authorization[7:].strip() if authorization.startswith("Bearer ") else ""
    user_id = deps.mavika_authentication.resolve_session(
        raw_token=token, now=datetime.now(UTC)
    )
    if user_id is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return user_id


def _require_member(
    connection: Any, conversation_id: str, user_id: str
) -> sqlite3.Row:
    row = connection.execute(
        """
        SELECT user_id, last_read_sequence
        FROM mavika_conversation_members
        WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL
        """,
        (conversation_id, user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return cast(sqlite3.Row, row)


class DirectConversationPayload(BaseModel):
    mavika_id: str = Field(pattern=r"^MVK-[A-Z0-9]{6}$")


class CreateMessagePayload(BaseModel):
    client_operation_id: UUID
    body: str = Field(min_length=1, max_length=4000)

    @field_validator("body")
    @classmethod
    def validate_body(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Message cannot be empty")
        return value


class ReadCursorPayload(BaseModel):
    sequence: int = Field(ge=0)


def create_mavika_messages_router(
    services: Callable[..., Iterator[Dependencies]],
) -> APIRouter:
    router = APIRouter(prefix="/mavika", tags=["MAVIKA messages"])
    ServiceDependency = Annotated[Dependencies, Depends(services)]

    @router.post("/conversations/direct", status_code=status.HTTP_200_OK)
    def create_or_get_direct_conversation(
        payload: DirectConversationPayload,
        request: Request,
        deps: ServiceDependency,
    ) -> dict[str, object]:
        user_id = _current_user(request, deps)
        peer = deps.mavika_connection.execute(
            "SELECT user_id, mavika_id FROM mavika_profiles WHERE mavika_id = ?",
            (payload.mavika_id,),
        ).fetchone()
        if peer is None:
            raise HTTPException(status_code=404, detail="MAVIKA ID not found")
        peer_id = str(peer["user_id"])
        if peer_id == user_id:
            raise HTTPException(
                status_code=400,
                detail="Cannot create a conversation with yourself",
            )

        low_id, high_id = sorted((user_id, peer_id))
        friendship = deps.mavika_connection.execute(
            """
            SELECT 1 FROM mavika_friendships
            WHERE user_low_id = ? AND user_high_id = ?
            """,
            (low_id, high_id),
        ).fetchone()
        if friendship is None:
            raise HTTPException(status_code=403, detail="Accepted friendship required")

        now = _now()
        with mavika_transaction(deps.mavika_connection):
            candidate_id = str(uuid4())
            inserted = deps.mavika_connection.execute(
                """
                INSERT INTO mavika_conversations(
                    id, kind, pair_low_user_id, pair_high_user_id,
                    created_by, created_at, updated_at, last_message_sequence
                ) VALUES (?, 'direct', ?, ?, ?, ?, ?, 0)
                ON CONFLICT DO NOTHING
                """,
                (candidate_id, low_id, high_id, user_id, now, now),
            )
            created = inserted.rowcount == 1
            if created:
                conversation_id = candidate_id
                for member_id in (low_id, high_id):
                    deps.mavika_connection.execute(
                        """
                        INSERT INTO mavika_conversation_members(
                            conversation_id, user_id, joined_at, last_read_sequence
                        ) VALUES (?, ?, ?, 0)
                        """,
                        (conversation_id, member_id, now),
                    )
                last_sequence = 0
                created_at = now
            else:
                conversation = deps.mavika_connection.execute(
                    """
                    SELECT id, created_at, last_message_sequence
                    FROM mavika_conversations
                    WHERE pair_low_user_id = ? AND pair_high_user_id = ?
                    """,
                    (low_id, high_id),
                ).fetchone()
                if conversation is None:
                    raise HTTPException(
                        status_code=503, detail="Could not create direct conversation"
                    )
                conversation_id = str(conversation["id"])
                last_sequence = int(conversation["last_message_sequence"])
                created_at = str(conversation["created_at"])

        return {
            "conversation_id": conversation_id,
            "kind": "direct",
            "peer_mavika_id": str(peer["mavika_id"]),
            "created_at": created_at,
            "last_message_sequence": last_sequence,
            "created": created,
        }

    @router.get("/conversations")
    def list_conversations(
        request: Request,
        deps: ServiceDependency,
    ) -> list[dict[str, object]]:
        user_id = _current_user(request, deps)
        rows = deps.mavika_connection.execute(
            """
            SELECT
                c.id AS conversation_id,
                c.created_at,
                c.updated_at,
                c.last_message_sequence,
                p.mavika_id AS peer_mavika_id,
                (
                    SELECT m.body FROM mavika_messages AS m
                    WHERE m.conversation_id = c.id
                    ORDER BY m.sequence DESC LIMIT 1
                ) AS last_message_body,
                (
                    SELECT m.created_at FROM mavika_messages AS m
                    WHERE m.conversation_id = c.id
                    ORDER BY m.sequence DESC LIMIT 1
                ) AS last_message_at,
                member.last_read_sequence
            FROM mavika_conversation_members AS member
            JOIN mavika_conversations AS c ON c.id = member.conversation_id
            JOIN mavika_conversation_members AS peer_member
              ON peer_member.conversation_id = c.id
             AND peer_member.user_id <> member.user_id
             AND peer_member.left_at IS NULL
            JOIN mavika_profiles AS p ON p.user_id = peer_member.user_id
            WHERE member.user_id = ? AND member.left_at IS NULL
            ORDER BY c.updated_at DESC, c.id DESC
            """,
            (user_id,),
        ).fetchall()
        return [
            {
                "conversation_id": str(row["conversation_id"]),
                "kind": "direct",
                "peer_mavika_id": str(row["peer_mavika_id"]),
                "created_at": str(row["created_at"]),
                "updated_at": str(row["updated_at"]),
                "last_message_sequence": int(row["last_message_sequence"]),
                "last_read_sequence": int(row["last_read_sequence"]),
                "last_message": (
                    None
                    if row["last_message_body"] is None
                    else {
                        "body": str(row["last_message_body"]),
                        "created_at": str(row["last_message_at"]),
                    }
                ),
            }
            for row in rows
        ]

    @router.get("/conversations/{conversation_id}/messages")
    def list_messages(
        conversation_id: UUID,
        request: Request,
        deps: ServiceDependency,
        before_sequence: int | None = Query(default=None, ge=1),
        limit: int = Query(default=50, ge=1, le=100),
    ) -> dict[str, object]:
        user_id = _current_user(request, deps)
        _require_member(deps.mavika_connection, str(conversation_id), user_id)
        if before_sequence is None:
            rows = deps.mavika_connection.execute(
                """
                SELECT id, sequence, sender_id, body, created_at, client_operation_id
                FROM mavika_messages
                WHERE conversation_id = ?
                ORDER BY sequence DESC LIMIT ?
                """,
                (str(conversation_id), limit),
            ).fetchall()
        else:
            rows = deps.mavika_connection.execute(
                """
                SELECT id, sequence, sender_id, body, created_at, client_operation_id
                FROM mavika_messages
                WHERE conversation_id = ? AND sequence < ?
                ORDER BY sequence DESC LIMIT ?
                """,
                (str(conversation_id), before_sequence, limit),
            ).fetchall()
        messages = [
            {
                "id": str(row["id"]),
                "sequence": int(row["sequence"]),
                "sender_id": str(row["sender_id"]),
                "body": str(row["body"]),
                "created_at": str(row["created_at"]),
                "client_operation_id": str(row["client_operation_id"]),
            }
            for row in reversed(rows)
        ]
        return {
            "messages": messages,
            "has_more": len(rows) == limit,
            "next_before_sequence": messages[0]["sequence"] if messages else None,
        }

    @router.post("/conversations/{conversation_id}/messages", status_code=status.HTTP_201_CREATED)
    def send_message(
        conversation_id: UUID,
        payload: CreateMessagePayload,
        request: Request,
        deps: ServiceDependency,
    ) -> dict[str, object]:
        user_id = _current_user(request, deps)
        conversation_key = str(conversation_id)
        _require_member(deps.mavika_connection, conversation_key, user_id)

        conversation = deps.mavika_connection.execute(
            """
            SELECT pair_low_user_id, pair_high_user_id
            FROM mavika_conversations WHERE id = ? AND kind = 'direct'
            """,
            (conversation_key,),
        ).fetchone()
        if conversation is None:
            raise HTTPException(status_code=404, detail="Conversation not found")
        peer_id = (
            str(conversation["pair_high_user_id"])
            if str(conversation["pair_low_user_id"]) == user_id
            else str(conversation["pair_low_user_id"])
        )
        friendship = deps.mavika_connection.execute(
            """
            SELECT 1 FROM mavika_friendships
            WHERE user_low_id = ? AND user_high_id = ?
            """,
            (*sorted((user_id, peer_id)),),
        ).fetchone()
        if friendship is None:
            raise HTTPException(status_code=403, detail="Friendship is no longer active")

        operation_id = str(payload.client_operation_id)
        with mavika_transaction(deps.mavika_connection):
            existing = deps.mavika_connection.execute(
                """
                SELECT id, conversation_id, sequence, sender_id, body, created_at,
                       client_operation_id
                FROM mavika_messages
                WHERE sender_id = ? AND client_operation_id = ?
                """,
                (user_id, operation_id),
            ).fetchone()
            if existing is not None:
                if (
                    str(existing["conversation_id"]) != conversation_key
                    or str(existing["body"]) != payload.body
                ):
                    raise HTTPException(
                        status_code=409,
                        detail="Operation ID reused with different payload",
                    )
                return {
                    "id": str(existing["id"]),
                    "conversation_id": conversation_key,
                    "sequence": int(existing["sequence"]),
                    "sender_id": user_id,
                    "body": str(existing["body"]),
                    "created_at": str(existing["created_at"]),
                    "client_operation_id": operation_id,
                    "replayed": True,
                }

            sequence_sql = "SELECT last_message_sequence FROM mavika_conversations WHERE id = ?"
            if not isinstance(deps.mavika_connection, sqlite3.Connection):
                sequence_sql += " FOR UPDATE"
            row = deps.mavika_connection.execute(
                sequence_sql,
                (conversation_key,),
            ).fetchone()
            sequence = int(row["last_message_sequence"]) + 1
            message_id = str(uuid4())
            now = _now()
            deps.mavika_connection.execute(
                """
                INSERT INTO mavika_messages(
                    id, conversation_id, sequence, sender_id,
                    client_operation_id, body, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (message_id, conversation_key, sequence, user_id, operation_id, payload.body, now),
            )
            deps.mavika_connection.execute(
                """
                UPDATE mavika_conversations
                SET last_message_sequence = ?, updated_at = ?
                WHERE id = ?
                """,
                (sequence, now, conversation_key),
            )

        return {
            "id": message_id,
            "conversation_id": conversation_key,
            "sequence": sequence,
            "sender_id": user_id,
            "body": payload.body,
            "created_at": now,
            "client_operation_id": operation_id,
            "replayed": False,
        }

    @router.post("/conversations/{conversation_id}/read")
    def advance_read_cursor(
        conversation_id: UUID,
        payload: ReadCursorPayload,
        request: Request,
        deps: ServiceDependency,
    ) -> dict[str, int]:
        user_id = _current_user(request, deps)
        conversation_key = str(conversation_id)
        _require_member(deps.mavika_connection, conversation_key, user_id)
        row = deps.mavika_connection.execute(
            "SELECT last_message_sequence FROM mavika_conversations WHERE id = ?",
            (conversation_key,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Conversation not found")
        if payload.sequence > int(row["last_message_sequence"]):
            raise HTTPException(status_code=422, detail="Read cursor exceeds conversation sequence")
        with mavika_transaction(deps.mavika_connection):
            deps.mavika_connection.execute(
                """
                UPDATE mavika_conversation_members
                SET last_read_sequence = MAX(last_read_sequence, ?)
                WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL
                """,
                (payload.sequence, conversation_key, user_id),
            )
        return {"last_read_sequence": payload.sequence}

    return router
