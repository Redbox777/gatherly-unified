"""Domain rules for private, owner-scoped personal tasks."""

import re
import unicodedata
from collections.abc import Mapping, Sequence

from app.domain.personal_notes import normalize_date_only


PRIORITIES = frozenset({"urgent", "high", "normal", "low"})
_MAX_TASK_TITLE = 100
_MAX_TASK_DESCRIPTION = 20_000
_MAX_TAGS_PER_TASK = 10
_MAX_TAG_NAME = 40
_MAX_CHECKLIST_ITEM_TITLE = 200
_DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def normalize_personal_task(
    *,
    title: str,
    description: str,
    due_on: str | None,
    completed: bool,
    priority: str,
) -> tuple[str, str, str | None, bool, str]:
    """Normalize task fields and enforce the personal-task contract."""
    if not isinstance(title, str):
        raise ValueError("Task title must be a string")
    if not isinstance(description, str):
        raise ValueError("Task description must be a string")
    normalized_title = title.strip()
    normalized_description = description.strip()
    if not 1 <= len(normalized_title) <= _MAX_TASK_TITLE:
        raise ValueError("Task title must contain 1 to 100 characters")
    if len(normalized_description) > _MAX_TASK_DESCRIPTION:
        raise ValueError("Task description must contain at most 20000 characters")
    if not isinstance(completed, bool):
        raise ValueError("Task completed must be a boolean")
    if not isinstance(priority, str) or priority not in PRIORITIES:
        raise ValueError("Unsupported task priority")
    return (
        normalized_title,
        normalized_description,
        normalize_date_only(due_on),
        completed,
        priority,
    )


def normalize_personal_tags(tags: Sequence[str]) -> tuple[str, ...]:
    """Normalize tag names and reject empty, duplicate, or excessive tags."""
    if isinstance(tags, (str, bytes)) or not isinstance(tags, Sequence):
        raise ValueError("Task tags must be a sequence of strings")
    if len(tags) > _MAX_TAGS_PER_TASK:
        raise ValueError("A task may have at most 10 tags")
    normalized: list[str] = []
    seen: set[str] = set()
    for tag in tags:
        if not isinstance(tag, str):
            raise ValueError("Tag names must be strings")
        name = " ".join(unicodedata.normalize("NFKC", tag).split())
        if not name or len(name) > _MAX_TAG_NAME:
            raise ValueError("Tag names must contain 1 to 40 characters")
        key = name.casefold()
        if key in seen:
            raise ValueError("Task tags must be unique")
        seen.add(key)
        normalized.append(name)
    return tuple(normalized)


def normalize_checklist_item_title(title: str) -> str:
    """Normalize one checklist item title."""
    if not isinstance(title, str):
        raise ValueError("Checklist item title must be a string")
    normalized = title.strip()
    if not 1 <= len(normalized) <= _MAX_CHECKLIST_ITEM_TITLE:
        raise ValueError("Checklist item title must contain 1 to 200 characters")
    return normalized


def validate_task_dependencies(
    *,
    task_id: str,
    depends_on_ids: Sequence[str],
    graph: Mapping[str, Sequence[str]],
) -> tuple[str, ...]:
    """Validate a task's outgoing dependency edges and prevent directed cycles.

    graph maps each task to the task IDs it depends on. The supplied edges
    replace the current task's existing edges for cycle detection.
    """
    if not isinstance(task_id, str) or not task_id.strip():
        raise ValueError("Task ID must be a non-empty string")
    if isinstance(depends_on_ids, (str, bytes)) or not isinstance(
        depends_on_ids, Sequence
    ):
        raise ValueError("Task dependencies must be a sequence")
    dependencies: list[str] = []
    seen: set[str] = set()
    for dependency_id in depends_on_ids:
        if not isinstance(dependency_id, str) or not dependency_id.strip():
            raise ValueError("Dependency IDs must be non-empty strings")
        if dependency_id == task_id:
            raise ValueError("A task cannot depend on itself")
        if dependency_id in seen:
            raise ValueError("Task dependencies must be unique")
        seen.add(dependency_id)
        dependencies.append(dependency_id)

    adjacency = {node: tuple(edges) for node, edges in graph.items()}
    adjacency[task_id] = tuple(dependencies)
    # Iterative depth-first traversal avoids Python recursion limits for
    # long dependency chains while retaining O(V + E) cycle detection.
    state: dict[str, int] = {}  # 1 = visiting, 2 = visited
    for root in adjacency:
        if state.get(root) == 2:
            continue
        state[root] = 1
        stack: list[tuple[str, object]] = [
            (root, iter(adjacency.get(root, ())))
        ]
        while stack:
            node, neighbors = stack[-1]
            try:
                neighbor = next(neighbors)  # type: ignore[arg-type]
            except StopIteration:
                state[node] = 2
                stack.pop()
                continue
            neighbor_state = state.get(neighbor, 0)
            if neighbor_state == 1:
                raise ValueError("Task dependencies cannot contain cycles")
            if neighbor_state == 0:
                state[neighbor] = 1
                stack.append((neighbor, iter(adjacency.get(neighbor, ()))))
    return tuple(dependencies)
