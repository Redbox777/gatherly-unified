"""Unit tests for note and task domain invariants."""

import pytest

from app.domain.event_tasks import normalize_task_due_at, normalize_task_text
from app.domain.notes import normalize_note


@pytest.mark.parametrize(
    ("content", "visibility", "expected"),
    [
        ("  Draft note  ", "private", ("Draft note", "private")),
        ("Shared update", "shared", ("Shared update", "shared")),
        ("x" * 5000, "private", ("x" * 5000, "private")),
    ],
)
def test_normalize_note_accepts_valid_content(content, visibility, expected):
    assert normalize_note(content=content, visibility=visibility) == expected


@pytest.mark.parametrize(
    ("content", "visibility", "message"),
    [
        ("   ", "private", "1 to 5000"),
        ("x" * 5001, "private", "1 to 5000"),
        ("Text", "public", "visibility"),
    ],
)
def test_normalize_note_rejects_invalid_values(content, visibility, message):
    with pytest.raises(ValueError, match=message):
        normalize_note(content=content, visibility=visibility)


def test_normalize_task_text_trims_and_accepts_boundaries():
    title, description = normalize_task_text(
        title="  Prepare agenda  ", description=f"  {'d' * 2000}  "
    )
    assert title == "Prepare agenda"
    assert description == "d" * 2000


@pytest.mark.parametrize(
    ("title", "description", "message"),
    [
        ("  ", "", "Task title"),
        ("t" * 161, "", "Task title"),
        ("Valid", "d" * 2001, "description"),
    ],
)
def test_normalize_task_text_rejects_invalid_values(title, description, message):
    with pytest.raises(ValueError, match=message):
        normalize_task_text(title=title, description=description)



@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, None),
        ("2026-12-28T10:30:00Z", "2026-12-28T10:30:00+00:00"),
        ("2026-12-28T13:30:00+03:00", "2026-12-28T13:30:00+03:00"),
    ],
)
def test_normalize_task_due_at_accepts_timezone_aware_values(value, expected):
    assert normalize_task_due_at(value) == expected


@pytest.mark.parametrize(
    ("value", "message"),
    [
        ("2026-12-28T10:30:00", "timezone"),
        ("not-a-date", "Invalid due_at"),
        (123, "ISO datetime"),
    ],
)
def test_normalize_task_due_at_rejects_invalid_values(value, message):
    with pytest.raises(ValueError, match=message):
        normalize_task_due_at(value)
