"""Selection keys for odds_snapshots.selection (shared by every writer).

Two shapes:
  * 'ml:<fighter_id>' for a moneyline side (moneyline_selection),
  * 'bet:<normalized pick text>' for any other bet (normalize_selection).

normalize_selection must agree character for character with the TypeScript
normalizeSelection; both are checked against the shared vectors in
scraper/tests/fixtures/selection_normalization.json.
"""

import re

# Whitespace exactly as JavaScript's \s and String.prototype.trim() see it, so
# the TS normalizeSelection and this function agree character for character
# (Python's str.split() would also split on \x1c-\x1f and \x85).
_JS_WS = "\t\n\x0b\x0c\r    -     　﻿"
_WS_RUN = re.compile(f"[{_JS_WS}]+")
_TRAILING = re.compile(r"[.!]+$")


def normalize_selection(text):
    """Selection key for a free-text pick.

    Lowercase, collapse whitespace runs to one space, trim, strip trailing
    ASCII '.' and '!' characters, trim again, prefix 'bet:'.
    """
    s = _WS_RUN.sub(" ", text.lower()).strip(" ")
    s = _TRAILING.sub("", s).strip(" ")
    return "bet:" + s


def moneyline_selection(fighter_id):
    """Selection key for one side of a fight's moneyline: 'ml:<fighter_id>'."""
    return f"ml:{int(fighter_id)}"
