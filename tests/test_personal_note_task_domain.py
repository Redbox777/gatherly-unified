"""Unit tests for personal note and task domain invariants."""

import pytest

from app.domain.personal_notes import normalize_date_only, normalize_personal_note
from app.domain.personal_tasks import (
    normalize_checklist_item_title,
    normalize_personal_tags,
    normalize_personal_task,
    validate_task_dependencies,
)


def test_personal_note_normalizes_text_and_preserves_date_only() -> None:
    assert normalize_personal_note(
        title="  Trip ideas  ", body="  First draft  ", note_date="2026-12-28"
    ) == ("Trip ideas", "First draft", "2026-12-28")


@pytest.mark.parametrize(
    ("title", "body", "note_date", "message"),
    [
        (" ", "", None, "Note title"),
        ("x" * 101, "", None, "Note title"),
        ("Title", "x" * 20_001, None, "Note body"),
        ("Title", "", "2026-02-30", "valid calendar date"),
        ("Title", "", "2026-12-28T10:00:00Z", "YYYY-MM-DD"),
        ("Title", "", 20261228, "YYYY-MM-DD"),
        (None, "", None, "title must be a string"),
        ("Title", None, None, "body must be a string"),
    ],
)
def test_personal_note_rejects_invalid_values(
    title: object, body: object, note_date: object, message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        normalize_personal_note(  # type: ignore[arg-type]
            title=title, body=body, note_date=note_date
        )


@pytest.mark.parametrize(
    ("value", "expected"),
    [(None, None), ("2024-02-29", "2024-02-29"), ("2026-12-28", "2026-12-28")],
)
def test_date_only_accepts_valid_calendar_dates(value, expected) -> None:
    assert normalize_date_only(value) == expected


@pytest.mark.parametrize(
    "value",
    ["2026-02-29", "2026-1-01", "20261228", "2026-W01-1", "2026-12-28T00:00:00Z", 20261228],
)
def test_date_only_rejects_noncanonical_or_invalid_dates(value) -> None:
    with pytest.raises(ValueError):
        normalize_date_only(value)  # type: ignore[arg-type]


def test_personal_task_normalizes_fields_and_accepts_all_contract_fields() -> None:
    assert normalize_personal_task(
        title="  Buy materials  ",
        description="  Wood and glass  ",
        due_on="2026-12-29",
        completed=False,
        priority="high",
    ) == ("Buy materials", "Wood and glass", "2026-12-29", False, "high")


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"title": " "}, "Task title"),
        ({"title": "x" * 101}, "Task title"),
        ({"description": "x" * 20_001}, "Task description"),
        ({"due_on": "2026-12-29T10:00:00Z"}, "YYYY-MM-DD"),
        ({"completed": 1}, "boolean"),
        ({"priority": "critical"}, "priority"),
    ],
)
def test_personal_task_rejects_invalid_fields(overrides, message) -> None:
    values = {
        "title": "Task",
        "description": "",
        "due_on": None,
        "completed": False,
        "priority": "normal",
    }
    values.update(overrides)
    with pytest.raises(ValueError, match=message):
        normalize_personal_task(**values)


def test_personal_tags_normalize_unicode_whitespace_and_case_duplicates() -> None:
    assert normalize_personal_tags(["  Work   plan ", "Ｆｏｃｕｓ"]) == (
        "Work plan",
        "Focus",
    )
    with pytest.raises(ValueError, match="unique"):
        normalize_personal_tags(["Focus", " focus "])


@pytest.mark.parametrize(
    "tags",
    [
        [""],
        ["x" * 41],
        [f"tag-{index}" for index in range(11)],
        ["ok", 1],
        "not-a-sequence-of-tags",
    ],
)
def test_personal_tags_reject_invalid_values(tags) -> None:
    with pytest.raises(ValueError):
        normalize_personal_tags(tags)


def test_checklist_item_title_is_trimmed_and_bounded() -> None:
    assert normalize_checklist_item_title("  Prepare tools  ") == "Prepare tools"
    with pytest.raises(ValueError):
        normalize_checklist_item_title(" ")


def test_task_dependencies_accept_acyclic_graph() -> None:
    assert validate_task_dependencies(
        task_id="task-a",
        depends_on_ids=["task-b"],
        graph={"task-b": ["task-c"], "task-c": []},
    ) == ("task-b",)


def test_task_dependencies_support_chains_beyond_recursion_limit() -> None:
    chain_length = 1_500
    graph = {
        f"task-{index}": [f"task-{index + 1}"]
        for index in range(chain_length - 1)
    }
    graph[f"task-{chain_length - 1}"] = []

    assert validate_task_dependencies(
        task_id="root",
        depends_on_ids=["task-0"],
        graph=graph,
    ) == ("task-0",)


@pytest.mark.parametrize(
    ("task_id", "dependencies", "graph", "message"),
    [
        ("task-a", ["task-a"], {}, "itself"),
        ("task-a", ["task-b", "task-b"], {}, "unique"),
        ("task-a", ["task-b"], {"task-b": ["task-a"]}, "cycles"),
        ("task-a", ["task-b"], {"task-b": ["task-c"], "task-c": ["task-b"]}, "cycles"),
        ("task-a", [""], {}, "non-empty"),
    ],
)
def test_task_dependencies_reject_self_duplicate_and_cycles(
    task_id, dependencies, graph, message
) -> None:
    with pytest.raises(ValueError, match=message):
        validate_task_dependencies(
            task_id=task_id, depends_on_ids=dependencies, graph=graph
        )
