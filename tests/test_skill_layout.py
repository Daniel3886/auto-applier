"""A SKILL.md names every file in its reference/ folder, and every one it names exists."""

import re
from pathlib import Path

import pytest

SKILLS = Path(__file__).resolve().parents[1] / ".claude" / "skills"
WITH_REFERENCE = sorted(p.parent for p in SKILLS.glob("*/reference") if p.is_dir())


@pytest.mark.parametrize("skill", WITH_REFERENCE, ids=lambda p: p.name)
def test_reference_files_and_their_triggers_match(skill):
    text = (skill / "SKILL.md").read_text()
    named = set(re.findall(r"(?<![\w/-])reference/([\w-]+\.md)", text))
    present = {p.name for p in (skill / "reference").glob("*.md")}
    assert named == present
