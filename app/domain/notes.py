"""Domain rules for event notes."""

def normalize_note(*, content: str, visibility: str) -> tuple[str, str]:
    """Normalize note content and enforce note invariants."""
    normalized = content.strip()
    if not normalized or len(normalized) > 5000:
        raise ValueError("Note content must contain 1 to 5000 characters")
    if visibility not in {"private", "shared"}:
        raise ValueError("Unsupported note visibility")
    return normalized, visibility
