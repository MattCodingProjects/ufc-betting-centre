"""Run the `doctor.py check` expectations over real pages captured with
`doctor.py capture` into tests/fixtures/live/. Skipped while that directory
holds no captures (the fixtures next to it are synthetic)."""

import pytest

import doctor

from conftest import FIXTURES

LIVE_DIR = FIXTURES / "live"
CAPTURES = sorted(
    p for p in (LIVE_DIR.iterdir() if LIVE_DIR.is_dir() else ()) if p.name in doctor.FILE_KEYS
)
NO_CAPTURES = pytest.param(
    None, marks=pytest.mark.skip(reason="no live captures in tests/fixtures/live "
                                        "(run: python scraper/doctor.py capture)"))


@pytest.mark.parametrize("path", CAPTURES or [NO_CAPTURES], ids=lambda p: getattr(p, "name", "none"))
def test_live_capture_meets_check_expectations(path):
    checks = doctor.evaluate_capture(path)
    fails = [f"{c.name} [{c.selector}] count={c.count} {c.note}".strip()
             for c in checks if c.status == doctor.FAIL]
    assert not fails, f"{path.name}: " + "; ".join(fails)
