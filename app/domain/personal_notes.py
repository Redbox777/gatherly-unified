"""Domain rules for private, owner-scoped personal notes."""

import re
from datetime import date


_DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def normalize_personal_note(
    *, title: str, body: str, note_date: str | None
) -> tuple[str, str, str | None]:
    """Normalize a personal note without interpreting its date as a datetime."""
    if not isinstance(title, str):
        raise ValueError("Note title must be a string")
    if not isinstance(body, str):
        raise ValueError("Note body must be a string")
    normalized_title = title.strip()
    normalized_body = body.strip()
    if not 1 <= len(normalized_title) <= 100:
        raise ValueError("Note title must contain 1 to 100 characters")
    if len(normalized_body) > 20_000:
        raise ValueError("Note body must contain at most 20000 characters")
    return normalized_title, normalized_body, normalize_date_only(note_date)


def normalize_date_only(value: str | None) -> str | None:
    """Accept only a real YYYY-MM-DD calendar date, never a datetime."""
    if value is None:
        return None
    if not isinstance(value, str) or not _DATE_ONLY.fullmatch(value):
        raise ValueError("Date must use YYYY-MM-DD format")
    try:
        date.fromisoformat(value)
    except ValueError as error:
        raise ValueError("Date must be a valid calendar date") from error
    return value
