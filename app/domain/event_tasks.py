"""Domain rules for event planning tasks."""

def normalize_task_text(*, title: str, description: str) -> tuple[str, str]:
    """Normalize task text and enforce its length constraints."""
    normalized_title = title.strip()
    normalized_description = description.strip()
    if not normalized_title or len(normalized_title) > 160:
        raise ValueError("Task title must contain 1 to 160 characters")
    if len(normalized_description) > 2000:
        raise ValueError("Task description is too long")
    return normalized_title, normalized_description
