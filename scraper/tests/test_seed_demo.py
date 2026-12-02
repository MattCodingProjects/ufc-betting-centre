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
    conn.close()
    assert all(counts.values()), counts
