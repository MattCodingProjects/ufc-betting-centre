"""Optional demo seed extras, applied by seed_demo.py after the core seed.

Every module in this package whose name does not start with "_" is an extra.
An extra exposes:

    SEED_OFFSET: int      unique per extra; the extra gets its own
                          random.Random(seed_demo.SEED + SEED_OFFSET), so adding,
                          removing or changing one extra never shifts the core
                          demo data or another extra
    apply(db, ctx)        insert or update rows; returns {label: row count}
    remove(db, fight_ids) optional; delete what apply() created for the given
                          demo fight ids (called by --remove and --reset before
                          the core demo rows go); returns {label: row count}
    ORDER: int            optional, default 0; extras run in (ORDER, name)
                          order, so an extra that reads rows another extra
                          writes (bets reads odds and results) sets a higher one

ctx (types.SimpleNamespace) carries: seed, now (aware UTC datetime, no
microseconds), today, events (seed_demo.EVENTS after seeding, with "id",
"date" and "fights"), pool (fighter dicts with "id"), rng (the extra's own
random.Random). Stdlib only: the TS test setup runs the seed with system
python3.
"""

import importlib
import os
import pkgutil

_DIR = os.path.dirname(os.path.abspath(__file__))


def load_extras():
    """Extra modules in (ORDER, file name) order, after checking their SEED_OFFSETs."""
    modules = []
    for info in sorted(pkgutil.iter_modules([_DIR]), key=lambda m: m.name):
        if info.name.startswith("_"):
            continue
        mod = importlib.import_module(f"{__name__}.{info.name}")
        if not hasattr(mod, "apply") or not isinstance(getattr(mod, "SEED_OFFSET", None), int):
            raise RuntimeError(f"demo extra {info.name} needs apply(db, ctx) and an int SEED_OFFSET")
        modules.append(mod)
    modules.sort(key=lambda m: getattr(m, "ORDER", 0))  # stable: names stay in order
    offsets = [m.SEED_OFFSET for m in modules]
    if len(set(offsets)) != len(offsets) or 0 in offsets:
        raise RuntimeError(f"demo extras need unique non-zero SEED_OFFSETs, got {offsets}")
    return modules


def sqlite_utc(dt):
    """Aware UTC datetime -> SQLite datetime('now') format 'YYYY-MM-DD HH:MM:SS'."""
    return dt.strftime("%Y-%m-%d %H:%M:%S")
