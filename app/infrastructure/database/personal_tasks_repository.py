"""Owner-scoped persistence for private personal tasks and their children."""

import sqlite3
import unicodedata
from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import uuid4

from app.domain.personal_tasks import (
    normalize_checklist_item_title,
    normalize_personal_tags,
    normalize_personal_task,
    validate_task_dependencies,
)
from app.infrastructure.database.connection import read_transaction, transaction


class PersonalTaskVersionConflict(Exception):
    """Raised when an update targets an older personal-task version."""

    def __init__(self, current_version: int) -> None:
        super().__init__("Personal task has changed")
        self.current_version = current_version


class PersonalTaskBlockedError(Exception):
    """Raised when an incomplete dependency prevents task completion."""

    def __init__(self, dependency_ids: Sequence[str]) -> None:
        super().__init__("Personal task has incomplete dependencies")
        self.dependency_ids = tuple(dependency_ids)


class PersonalTasksRepository:
    """Persist personal tasks with owner and same-owner child constraints."""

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
            raise ValueError("Personal task page limit must be between 1 and 101")
        with read_transaction(self._connection):
            if cursor is None:
                rows = self._connection.execute(
                    """SELECT id, title, description, due_on, completed, priority,
                              version, created_at, updated_at
                       FROM personal_tasks WHERE owner_id = ?
                       ORDER BY updated_at DESC, id DESC LIMIT ?""",
                    (owner_id, limit),
                ).fetchall()
            else:
                updated_at, task_id = cursor
                rows = self._connection.execute(
                    """SELECT id, title, description, due_on, completed, priority,
                              version, created_at, updated_at
                       FROM personal_tasks
                       WHERE owner_id = ?
                         AND (updated_at < ? OR (updated_at = ? AND id < ?))
                       ORDER BY updated_at DESC, id DESC LIMIT ?""",
                    (owner_id, updated_at, updated_at, task_id, limit),
                ).fetchall()
            return self._serialize_many(rows, owner_id=owner_id)

    def get(self, *, task_id: str, owner_id: str) -> dict[str, object] | None:
        with read_transaction(self._connection):
            return self._get_for_owner(task_id=task_id, owner_id=owner_id)

    def _get_for_owner(
        self, *, task_id: str, owner_id: str
    ) -> dict[str, object] | None:
        row = self._connection.execute(
            """SELECT id, title, description, due_on, completed, priority,
                      version, created_at, updated_at
               FROM personal_tasks WHERE id = ? AND owner_id = ?""",
            (task_id, owner_id),
        ).fetchone()
        return self._serialize(row, owner_id=owner_id) if row is not None else None

    def create(
        self,
        *,
        owner_id: str,
        title: str,
        description: str,
        due_on: str | None,
        completed: bool,
        priority: str,
        tags: Sequence[str],
        checklist: Sequence[tuple[str, bool]],
        depends_on_ids: Sequence[str],
        now: datetime,
    ) -> dict[str, object]:
        normalized = normalize_personal_task(
            title=title,
            description=description,
            due_on=due_on,
            completed=completed,
            priority=priority,
        )
        normalized_tags = normalize_personal_tags(tags)
        normalized_checklist = self._normalize_checklist(checklist)
        timestamp = self._format(now)
        task_id = str(uuid4())
        with transaction(self._connection):
            graph, completed_by_id = self._dependency_graph(owner_id=owner_id)
            dependencies = validate_task_dependencies(
                task_id=task_id, depends_on_ids=depends_on_ids, graph=graph
            )
            self._ensure_dependencies_exist(dependencies, graph)
            self._ensure_not_blocked(completed=normalized[3], dependencies=dependencies,
                                     completed_by_id=completed_by_id)
            self._connection.execute(
                """INSERT INTO personal_tasks(
                    id, owner_id, title, description, due_on, completed, priority,
                    version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)""",
                (
                    task_id, owner_id, normalized[0], normalized[1], normalized[2],
                    int(normalized[3]), normalized[4], timestamp, timestamp,
                ),
            )
            self._write_children(
                task_id=task_id,
                owner_id=owner_id,
                tags=normalized_tags,
                checklist=normalized_checklist,
                dependencies=dependencies,
                timestamp=timestamp,
            )
            result = self._get_for_owner(task_id=task_id, owner_id=owner_id)
            assert result is not None
            return result

    def update(
        self,
        *,
        task_id: str,
        owner_id: str,
        expected_version: int,
        title: str,
        description: str,
        due_on: str | None,
        completed: bool,
        priority: str,
        tags: Sequence[str],
        checklist: Sequence[tuple[str, bool]],
        depends_on_ids: Sequence[str],
        now: datetime,
    ) -> dict[str, object] | None:
        if (
            isinstance(expected_version, bool)
            or not isinstance(expected_version, int)
            or expected_version < 1
        ):
            raise ValueError("Expected version must be a positive integer")
        normalized = normalize_personal_task(
            title=title,
            description=description,
            due_on=due_on,
            completed=completed,
            priority=priority,
        )
        normalized_tags = normalize_personal_tags(tags)
        normalized_checklist = self._normalize_checklist(checklist)
        timestamp = self._format(now)
        with transaction(self._connection):
            current = self._connection.execute(
                "SELECT version FROM personal_tasks WHERE id = ? AND owner_id = ?",
                (task_id, owner_id),
            ).fetchone()
            if current is None:
                return None
            if int(current["version"]) != expected_version:
                raise PersonalTaskVersionConflict(int(current["version"]))
            graph, completed_by_id = self._dependency_graph(owner_id=owner_id)
            dependencies = validate_task_dependencies(
                task_id=task_id, depends_on_ids=depends_on_ids, graph=graph
            )
            self._ensure_dependencies_exist(dependencies, graph)
            self._ensure_not_blocked(
                completed=normalized[3],
                dependencies=dependencies,
                completed_by_id=completed_by_id,
            )
            self._connection.execute(
                """UPDATE personal_tasks
                   SET title = ?, description = ?, due_on = ?, completed = ?,
                       priority = ?, version = version + 1, updated_at = ?
                   WHERE id = ? AND owner_id = ? AND version = ?""",
                (
                    normalized[0], normalized[1], normalized[2], int(normalized[3]),
                    normalized[4], timestamp, task_id, owner_id, expected_version,
                ),
            )
            self._connection.execute(
                "DELETE FROM personal_task_tags WHERE task_id = ? AND owner_id = ?",
                (task_id, owner_id),
            )
            self._connection.execute(
                "DELETE FROM personal_task_items WHERE task_id = ?", (task_id,)
            )
            self._connection.execute(
                "DELETE FROM personal_task_dependencies WHERE task_id = ? AND owner_id = ?",
                (task_id, owner_id),
            )
            self._write_children(
                task_id=task_id,
                owner_id=owner_id,
                tags=normalized_tags,
                checklist=normalized_checklist,
                dependencies=dependencies,
                timestamp=timestamp,
            )
            result = self._get_for_owner(task_id=task_id, owner_id=owner_id)
            assert result is not None
            return result

    def delete(self, *, task_id: str, owner_id: str) -> bool:
        with transaction(self._connection):
            cursor = self._connection.execute(
                "DELETE FROM personal_tasks WHERE id = ? AND owner_id = ?",
                (task_id, owner_id),
            )
        return cursor.rowcount == 1

    def _serialize_many(
        self, rows: Sequence[sqlite3.Row], *, owner_id: str
    ) -> list[dict[str, object]]:
        if not rows:
            return []
        task_ids = [str(row["id"]) for row in rows]
        placeholders = ", ".join("?" for _ in task_ids)
        parameters = (owner_id, *task_ids)

        tag_rows = self._connection.execute(
            f"""SELECT link.task_id, tag.name FROM personal_tags AS tag
                JOIN personal_task_tags AS link ON link.tag_id = tag.id
                WHERE link.owner_id = ? AND link.task_id IN ({placeholders})
                ORDER BY link.task_id, tag.normalized_name""",
            parameters,
        ).fetchall()
        tags_by_task: dict[str, list[str]] = {}
        for item in tag_rows:
            tags_by_task.setdefault(str(item["task_id"]), []).append(
                str(item["name"])
            )

        checklist_rows = self._connection.execute(
            f"""SELECT id, task_id, title, completed, position
                FROM personal_task_items WHERE task_id IN ({placeholders})
                ORDER BY task_id, position, id""",
            task_ids,
        ).fetchall()
        checklist_by_task: dict[str, list[dict[str, object]]] = {}
        for item in checklist_rows:
            checklist_by_task.setdefault(str(item["task_id"]), []).append(
                {
                    "id": str(item["id"]),
                    "title": str(item["title"]),
                    "completed": bool(item["completed"]),
                    "position": int(item["position"]),
                }
            )

        dependency_rows = self._connection.execute(
            f"""SELECT task_id, depends_on_task_id
                FROM personal_task_dependencies
                WHERE owner_id = ? AND task_id IN ({placeholders})
                ORDER BY task_id, depends_on_task_id""",
            parameters,
        ).fetchall()
        dependencies_by_task: dict[str, list[str]] = {}
        for item in dependency_rows:
            dependencies_by_task.setdefault(str(item["task_id"]), []).append(
                str(item["depends_on_task_id"])
            )

        result: list[dict[str, object]] = []
        for row in rows:
            task_id = str(row["id"])
            task: dict[str, object] = dict(row)
            task["completed"] = bool(row["completed"])
            task["tags"] = tags_by_task.get(task_id, [])
            task["checklist"] = checklist_by_task.get(task_id, [])
            task["depends_on_ids"] = dependencies_by_task.get(task_id, [])
            result.append(task)
        return result

    def _serialize(self, row: sqlite3.Row, *, owner_id: str) -> dict[str, object]:
        return self._serialize_many((row,), owner_id=owner_id)[0]

    def _dependency_graph(
        self, *, owner_id: str
    ) -> tuple[dict[str, list[str]], dict[str, bool]]:
        tasks = self._connection.execute(
            "SELECT id, completed FROM personal_tasks WHERE owner_id = ?",
            (owner_id,),
        ).fetchall()
        graph: dict[str, list[str]] = {
            str(row["id"]): [] for row in tasks
        }
        completed = {str(row["id"]): bool(row["completed"]) for row in tasks}
        edges = self._connection.execute(
            """SELECT task_id, depends_on_task_id
               FROM personal_task_dependencies WHERE owner_id = ?""",
            (owner_id,),
        ).fetchall()
        for edge in edges:
            graph[str(edge["task_id"])].append(str(edge["depends_on_task_id"]))
        return graph, completed

    @staticmethod
    def _ensure_dependencies_exist(
        dependencies: Sequence[str], graph: dict[str, list[str]]
    ) -> None:
        if any(dependency_id not in graph for dependency_id in dependencies):
            raise ValueError("Every dependency must belong to this user")

    @staticmethod
    def _ensure_not_blocked(
        *,
        completed: bool,
        dependencies: Sequence[str],
        completed_by_id: dict[str, bool],
    ) -> None:
        if completed:
            incomplete = [
                dependency_id
                for dependency_id in dependencies
                if not completed_by_id.get(dependency_id, False)
            ]
            if incomplete:
                raise PersonalTaskBlockedError(incomplete)

    def _write_children(
        self,
        *,
        task_id: str,
        owner_id: str,
        tags: Sequence[str],
        checklist: Sequence[tuple[str, bool]],
        dependencies: Sequence[str],
        timestamp: str,
    ) -> None:
        for name in tags:
            normalized_name = unicodedata.normalize("NFKC", name).casefold()
            tag = self._connection.execute(
                """SELECT id FROM personal_tags
                   WHERE owner_id = ? AND normalized_name = ?""",
                (owner_id, normalized_name),
            ).fetchone()
            if tag is None:
                tag_id = str(uuid4())
                self._connection.execute(
                    """INSERT INTO personal_tags(id, owner_id, name, normalized_name)
                       VALUES (?, ?, ?, ?)""",
                    (tag_id, owner_id, name, normalized_name),
                )
            else:
                tag_id = str(tag["id"])
            self._connection.execute(
                """INSERT INTO personal_task_tags(task_id, tag_id, owner_id)
                   VALUES (?, ?, ?)""",
                (task_id, tag_id, owner_id),
            )
        for position, (title, item_completed) in enumerate(checklist):
            item_id = str(uuid4())
            self._connection.execute(
                """INSERT INTO personal_task_items(
                    id, task_id, title, position, completed, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    item_id, task_id, title, position, int(item_completed),
                    timestamp, timestamp,
                ),
            )
        for dependency_id in dependencies:
            self._connection.execute(
                """INSERT INTO personal_task_dependencies(
                    task_id, depends_on_task_id, owner_id
                ) VALUES (?, ?, ?)""",
                (task_id, dependency_id, owner_id),
            )

    @staticmethod
    def _normalize_checklist(
        checklist: Sequence[tuple[str, bool]],
    ) -> tuple[tuple[str, bool], ...]:
        if isinstance(checklist, (str, bytes)) or not isinstance(checklist, Sequence):
            raise ValueError("Task checklist must be a sequence")
        if len(checklist) > 50:
            raise ValueError("A task may have at most 50 checklist items")
        normalized: list[tuple[str, bool]] = []
        for item in checklist:
            if (
                not isinstance(item, tuple)
                or len(item) != 2
                or not isinstance(item[1], bool)
            ):
                raise ValueError("Checklist items must contain a title and boolean state")
            normalized.append((normalize_checklist_item_title(item[0]), item[1]))
        return tuple(normalized)

    @staticmethod
    def _format(value: datetime) -> str:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Datetime must be timezone-aware")
        return value.astimezone(UTC).isoformat()
