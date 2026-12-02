import os
import sqlite3
import subprocess
import sys

from conftest import SCRAPER_DIR


def test_seed_demo_runs_against_a_temp_db(tmp_path):
    db_path = tmp_path / "demo.db"
    env = {**os.environ, "UFC_DB_PATH": str(db_path)}
    for args in ([], [], ["--reset"]):
        proc = subprocess.run(
            [sys.executable, str(SCRAPER_DIR / "seed_demo.py"), *args],
            env=env, capture_output=True, text=True, timeout=120,
        )
        assert proc.returncode == 0, proc.stderr
    conn = sqlite3.connect(db_path)
    counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
              for t in ("events", "fights", "predictions")}
    # Exactly one AI row per analysed fight passes the accuracy route's
    # "confidence >= 0.5" filter (no 0.50/0.50 pairs).
    per_fight = conn.execute(
        """SELECT fight_id, SUM(confidence >= 0.5) FROM predictions
           WHERE source_type = 'ai' GROUP BY fight_id"""
    ).fetchall()
    conn.close()
    assert all(counts.values()), counts
    assert per_fight and all(n == 1 for _, n in per_fight)
