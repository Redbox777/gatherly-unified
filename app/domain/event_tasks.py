"""Domain rules for event planning tasks."""

from datetime import datetime


def normalize_task_due_at(value: str | None) -> str | None:
    """Validate and canonicalize an optional timezone-aware task due date."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("due_at must be an ISO datetime or null")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("Invalid due_at datetime") from error
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("due_at must include a timezone")
    return parsed.isoformat()


def normalize_task_text(*, title: str, description: str) -> tuple[str, str]:
    """Normalize task text and enforce its length constraints."""
    normalized_title = title.strip()
    normalized_description = description.strip()
    if not normalized_title or len(normalized_title) > 160:
        raise ValueError("Task title must contain 1 to 160 characters")
    if len(normalized_description) > 2000:
        raise ValueError("Task description is too long")
    return normalized_title, normalized_description
