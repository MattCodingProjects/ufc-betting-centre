import json
from pathlib import Path

import pytest

from selection import moneyline_selection, normalize_selection

VECTORS = json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "selection_normalization.json")
    .read_text(encoding="utf-8")
)


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: repr(v["input"])[:40])
def test_normalize_selection_matches_shared_vectors(vector):
    assert normalize_selection(vector["input"]) == vector["expected"]


def test_demo_extras_uses_the_shared_function():
    from demo_extras import odds

    assert odds.normalize_selection is normalize_selection


def test_moneyline_selection():
    assert moneyline_selection(17) == "ml:17"
    assert moneyline_selection("4") == "ml:4"
