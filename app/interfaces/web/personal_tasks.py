"""Private personal-task HTTP endpoints."""

import base64
import json
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status

from app.infrastructure.database.personal_tasks_repository import (
    PersonalTaskBlockedError,
    PersonalTaskVersionConflict,
)
from app.interfaces.web.constants import SESSION_COOKIE
from app.interfaces.web.dependencies import Dependencies
from app.interfaces.web.schemas import PersonalTaskRequest, UpdatePersonalTaskRequest


def create_personal_tasks_router(
    services: Callable[..., Iterator[Dependencies]],
) -> APIRouter:
    """Build owner-scoped personal-task endpoints."""
    router = APIRouter()
    ServiceDependency = Annotated[Dependencies, Depends(services)]

    def _owner_id(request: Request, deps: Dependencies) -> str:
        owner_id = deps.authentication.resolve_session(
            raw_token=request.cookies.get(SESSION_COOKIE, ""),
            now=datetime.now(UTC),
        )
        if owner_id is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        return owner_id

    def _decode_cursor(cursor: str | None) -> tuple[str, str] | None:
        if cursor is None:
            return None
        try:
            padding = "=" * (-len(cursor) % 4)
            raw = base64.b64decode(cursor + padding, altchars=b"-_", validate=True)
            payload = json.loads(raw)
            if (
                not isinstance(payload, dict)
                or set(payload) != {"updated_at", "id"}
                or not isinstance(payload["updated_at"], str)
                or not isinstance(payload["id"], str)
                or not payload["updated_at"]
                or not payload["id"]
            ):
                raise ValueError("Invalid cursor")
            return payload["updated_at"], payload["id"]
        except ValueError:
            raise HTTPException(
                status_code=422, detail="Invalid pagination cursor"
            ) from None

    def _page(records: list[dict[str, object]], limit: int) -> dict[str, object]:
        has_more = len(records) > limit
        items = records[:limit]
        next_cursor = None
        if has_more and items:
            last = items[-1]
            raw_cursor = json.dumps(
                {"updated_at": last["updated_at"], "id": last["id"]},
                separators=(",", ":"),
            ).encode()
            next_cursor = base64.urlsafe_b64encode(raw_cursor).decode().rstrip("=")
        return {"items": items, "next_cursor": next_cursor, "limit": limit}

    @router.get("/personal-tasks")
    def list_personal_tasks(
        request: Request,
        deps: ServiceDependency,
        limit: Annotated[int, Query(ge=1, le=100)] = 50,
        cursor: Annotated[str | None, Query(max_length=512)] = None,
    ) -> dict[str, object]:
        owner_id = _owner_id(request, deps)
        records = deps.personal_tasks.list_for_owner(
            owner_id=owner_id, limit=limit + 1, cursor=_decode_cursor(cursor)
        )
        return _page(records, limit)

    @router.get("/personal-tasks/{task_id}")
    def get_personal_task(
        task_id: UUID, request: Request, deps: ServiceDependency
    ) -> dict[str, object]:
        owner_id = _owner_id(request, deps)
        task = deps.personal_tasks.get(task_id=str(task_id), owner_id=owner_id)
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
        return task

    @router.post("/personal-tasks", status_code=status.HTTP_201_CREATED)
    def create_personal_task(
        payload: PersonalTaskRequest, request: Request, deps: ServiceDependency
    ) -> dict[str, object]:
        owner_id = _owner_id(request, deps)
        try:
            return deps.personal_tasks.create(
                owner_id=owner_id,
                title=payload.title,
                description=payload.description,
                due_on=payload.due_on,
                completed=payload.completed,
                priority=payload.priority,
                tags=payload.tags,
                checklist=[
                    (item.title, item.completed) for item in payload.checklist
                ],
                depends_on_ids=[str(item) for item in payload.depends_on_ids],
                now=datetime.now(UTC),
            )
        except PersonalTaskBlockedError as error:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": "Task has incomplete dependencies",
                    "dependency_ids": list(error.dependency_ids),
                },
            ) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid personal task") from error

    @router.patch("/personal-tasks/{task_id}")
    def update_personal_task(
        task_id: UUID,
        payload: UpdatePersonalTaskRequest,
        request: Request,
        deps: ServiceDependency,
    ) -> dict[str, object]:
        owner_id = _owner_id(request, deps)
        try:
            task = deps.personal_tasks.update(
                task_id=str(task_id),
                owner_id=owner_id,
                expected_version=payload.expected_version,
                title=payload.title,
                description=payload.description,
                due_on=payload.due_on,
                completed=payload.completed,
                priority=payload.priority,
                tags=payload.tags,
                checklist=[
                    (item.title, item.completed) for item in payload.checklist
                ],
                depends_on_ids=[str(item) for item in payload.depends_on_ids],
                now=datetime.now(UTC),
            )
        except PersonalTaskVersionConflict as error:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": "Personal task has changed",
                    "current_version": error.current_version,
                },
            ) from error
        except PersonalTaskBlockedError as error:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": "Task has incomplete dependencies",
                    "dependency_ids": list(error.dependency_ids),
                },
            ) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid personal task") from error
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
        return task

    @router.delete(
        "/personal-tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT
    )
    def delete_personal_task(
        task_id: UUID, request: Request, deps: ServiceDependency
    ) -> Response:
        owner_id = _owner_id(request, deps)
        if not deps.personal_tasks.delete(task_id=str(task_id), owner_id=owner_id):
            raise HTTPException(status_code=404, detail="Task not found")
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    return router
