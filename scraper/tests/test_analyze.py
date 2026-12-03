import asyncio
import json
from types import SimpleNamespace

import pytest

import analyze
from conftest import add_event, add_fight

# The fight page reads predictions with this ORDER BY and shows the first
# 'ai' row as Claude's pick (src/app/api/events/[eventId]/fights/[fightId]/route.ts).
ROUTE_ORDER = "SELECT * FROM predictions WHERE fight_id = ? ORDER BY source_type ASC, created_at DESC"


def answer(**overrides):
    base = {
        "picked_winner": "B",
        "winner_confidence": 0.64,
        "method_of_victory": "Submission",
        "analysis": "B lands more and defends takedowns better.",
        "recommended_bets": [
            {"bet_type": "moneyline", "pick": "B ML", "reasoning": "edge", "confidence": 0.6},
            {"bet_type": "Method", "pick": "B by sub", "reasoning": "grappling", "confidence": 0.55},
            {"bet_type": "prop", "pick": "x", "reasoning": "y", "confidence": 0.5},
        ],
    }
    base.update(overrides)
    return base


def reply(payload, stop_reason="end_turn", thinking=True):
    content = []
    if thinking:
        content.append(SimpleNamespace(type="thinking", thinking=""))
    if payload is not None:
        text = payload if isinstance(payload, str) else json.dumps(payload)
        content.append(SimpleNamespace(type="text", text=text))
    return SimpleNamespace(content=content, stop_reason=stop_reason, stop_details=None)


# --- normalize_result --------------------------------------------------------


def test_normalize_result_clamps_and_derives_loser():
    r = analyze.normalize_result(answer(winner_confidence=0.99))
    assert r["winner_confidence"] == 0.95
    assert r["loser_confidence"] == 0.05
    assert r["method_of_victory"] == "Submission"
    # bet types are lowercased; unknown types are dropped
    assert [b["bet_type"] for b in r["recommended_bets"]] == ["moneyline", "method"]


@pytest.mark.parametrize("raw,expected", [("ko/tko", "KO/TKO"), ("TKO", "KO/TKO"),
                                          ("decision", "Decision"), ("Draw", None), (None, None)])
def test_normalize_method(raw, expected):
    assert analyze.normalize_result(answer(method_of_victory=raw))["method_of_victory"] == expected


@pytest.mark.parametrize("raw", [0.3, 0.5, 0.505])
def test_normalize_low_confidence_is_raised_above_half(raw):
    r = analyze.normalize_result(answer(winner_confidence=raw))
    assert r["winner_confidence"] == 0.51
    assert r["loser_confidence"] == 0.49


def test_coin_flip_pick_is_counted_once_by_the_accuracy_query(db):
    """src/app/api/accuracy/route.ts counts AI rows with confidence >= 0.5. A
    0.50 pick used to store 0.50 for both sides, so one fight counted twice
    (once right, once wrong)."""
    f1, _ = _seed(db)
    analyze.save_prediction(db, _fight_row(db, f1),
                            analyze.normalize_result(answer(winner_confidence=0.5)))
    db.execute("UPDATE fights SET winner_id = fighter_a_id WHERE id = ?", (f1,))
    rows = db.execute(
        """SELECT f.id FROM fights f JOIN predictions p ON p.fight_id = f.id
           WHERE f.winner_id IS NOT NULL AND p.source_type = 'ai' AND p.confidence >= 0.5"""
    ).fetchall()
    assert len(rows) == 1


@pytest.mark.parametrize(
    "bad",
    [answer(picked_winner="C"), answer(winner_confidence="high"),
     {k: v for k, v in answer().items() if k != "winner_confidence"},
     answer(analysis="  "), ["not", "a", "dict"]],
)
def test_normalize_rejects_bad_answers(bad):
    with pytest.raises(analyze.AnalysisError):
        analyze.normalize_result(bad)


# --- reply handling ----------------------------------------------------------


def test_extract_skips_thinking_blocks():
    assert json.loads(analyze.extract_json_text(reply(answer())))["picked_winner"] == "B"


def test_extract_refusal_and_truncation():
    with pytest.raises(analyze.AnalysisError, match="refusal"):
        analyze.extract_json_text(reply(None, stop_reason="refusal"))
    with pytest.raises(analyze.AnalysisError, match="max_tokens"):
        analyze.extract_json_text(reply(answer(), stop_reason="max_tokens"))
    with pytest.raises(analyze.AnalysisError, match="no text"):
        analyze.extract_json_text(reply(None))


def test_parse_reply_text_tolerates_fences():
    assert analyze.parse_reply_text('```json\n{"a": 1}\n```') == {"a": 1}
    with pytest.raises(analyze.AnalysisError):
        analyze.parse_reply_text("not json")


def test_prompt_asks_for_method():
    row = {f"{p}_{k}": None for p in ("fa", "fb") for k in
           ("height", "reach", "stance", "sspm", "sacc", "td", "tdacc", "tddef", "sub")}
    row.update(fa_name="A", fb_name="B", fa_wins=1, fa_losses=0, fa_draws=0,
               fb_wins=2, fb_losses=1, fb_draws=0, weight_class="Lightweight", fa_sspm=4.5)
    prompt = analyze.build_prompt(row)
    assert "method_of_victory" in prompt and "Sig. Strikes/Min: 4.5" in prompt
    assert "No detailed stats available" in prompt  # fighter B has none


def _prompt_row(**over):
    row = {f"{p}_{k}": None for p in ("fa", "fb") for k in
           ("height", "reach", "stance", "sspm", "sacc", "td", "tdacc", "tddef", "sub")}
    row.update(fa_name="A", fb_name="B", fa_wins=1, fa_losses=0, fa_draws=0,
               fb_wins=2, fb_losses=1, fb_draws=0, weight_class="Lightweight")
    row.update(over)
    return row


@pytest.mark.parametrize("over, rounds, why", [
    ({}, 3, "3 rounds"),
    ({"title_bout": 0, "main_event": 0}, 3, "3 rounds"),
    ({"weight_class": "Lightweight Title Bout"}, 5, "5 rounds (title fight)"),
    ({"title_bout": 1, "main_event": 1}, 5, "5 rounds (title fight)"),
    ({"title_bout": 0, "main_event": 1}, 5, "5 rounds (main event)"),
])
def test_prompt_states_the_scheduled_rounds(over, rounds, why):
    prompt = analyze.build_prompt(_prompt_row(**over))
    assert f"Scheduled Length: {why}\n" in prompt
    assert f"scheduled for {rounds} rounds of 5 minutes" in prompt
    assert f'"goes the distance" means all {rounds} rounds' in prompt
    assert f"Never describe it as a {3 if rounds == 5 else 5}-round fight" in prompt


def test_prompt_keeps_the_answer_schema():
    # The scheduled length only adds prompt text; the structured output
    # schema the reply must match is unchanged.
    prompt = analyze.build_prompt(_prompt_row(main_event=1))
    for field in analyze.RESULT_SCHEMA["required"]:
        assert field in prompt
    assert set(analyze.RESULT_SCHEMA["properties"]) == {
        "picked_winner", "winner_confidence", "method_of_victory", "analysis", "recommended_bets"}


def test_fights_sql_marks_title_bouts_and_the_main_event(db):
    eid = add_event(db, "UFC 998", days=2)
    main = add_fight(db, eid, "Aldric Ashcombe", "Mateusz Rębecki", 3)
    co = add_fight(db, eid, "Dorian Dunmore", "Emeric Everhart", 2)
    title = add_fight(db, eid, "Fabian Fairweather", "Gideon Greaves", 1)
    db.execute("UPDATE fights SET weight_class = 'Flyweight Title Bout' WHERE id = ?", (title,))
    db.commit()
    rows = {r["id"]: r for r in db.execute(analyze.FIGHTS_SQL).fetchall()}
    assert analyze.scheduled_length(rows[main]) == (5, "5 rounds (main event)")
    assert analyze.scheduled_length(rows[co]) == (3, "3 rounds")
    assert analyze.scheduled_length(rows[title]) == (5, "5 rounds (title fight)")
    assert "Scheduled Length: 5 rounds (main event)" in analyze.build_prompt(rows[main])


# --- DB ----------------------------------------------------------------------


def _seed(db):
    eid = add_event(db, "UFC 999", days=2)
    f1 = add_fight(db, eid, "Aldric Ashcombe", "Mateusz Rębecki", 2)
    f2 = add_fight(db, eid, "Dorian Dunmore", "Emeric Everhart", 1)
    return f1, f2


def _fight_row(db, fight_id):
    return next(r for r in db.execute(analyze.FIGHTS_SQL).fetchall() if r["id"] == fight_id)


def test_save_prediction_winner_row_first_and_idempotent(db):
    f1, _ = _seed(db)
    fight = _fight_row(db, f1)
    result = analyze.normalize_result(answer())
    analyze.save_prediction(db, fight, result)
    analyze.save_prediction(db, fight, result)  # re-run replaces, never duplicates

    rows = db.execute(ROUTE_ORDER, (f1,)).fetchall()
    assert len(rows) == 2
    winner, loser = rows
    assert winner["picked_fighter_id"] == fight["fb_id"]
    assert winner["confidence"] == 0.64 and winner["method_of_victory"] == "Submission"
    assert winner["reasoning"].startswith("B lands")
    assert loser["picked_fighter_id"] == fight["fa_id"]
    assert loser["confidence"] == 0.36 and loser["reasoning"] is None
    assert winner["created_at"] > loser["created_at"]
    assert db.execute("SELECT COUNT(*) FROM recommended_bets WHERE fight_id = ?", (f1,)).fetchone()[0] == 2


class FakeMessages:
    def __init__(self, replies):
        self.replies = replies
        self.calls = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        user = kwargs["messages"][0]["content"]
        for needle, value in self.replies.items():
            if needle in user:
                if isinstance(value, Exception):
                    raise value
                return value
        raise AssertionError("unexpected prompt")


class FakeAsyncClient:
    def __init__(self, replies):
        self.beta = SimpleNamespace(messages=FakeMessages(replies))


def test_generate_predictions_isolates_failures_and_keeps_old_rows(db):
    f1, f2 = _seed(db)
    # Previous run left an analysis for fight 2; its new call fails.
    analyze.save_prediction(db, _fight_row(db, f2), analyze.normalize_result(answer(picked_winner="A")))

    client = FakeAsyncClient({
        "Aldric Ashcombe": reply(answer()),
        "Dorian Dunmore": RuntimeError("overloaded"),
    })
    stats = asyncio.run(analyze.generate_predictions(db=db, client=client))
    assert (stats.updated, stats.failed) == (1, 1)
    assert stats.finish(analyze.log) == 0

    call = client.beta.messages.calls[0]
    assert call["model"] == analyze.MODEL
    assert call["output_config"]["format"]["schema"] is analyze.RESULT_SCHEMA
    assert call["fallbacks"] == "default"
    assert "temperature" not in call

    first = db.execute(ROUTE_ORDER, (f1,)).fetchone()
    assert first["method_of_victory"] == "Submission"
    kept = db.execute(ROUTE_ORDER, (f2,)).fetchone()
    assert kept["reasoning"] is not None  # old analysis survived the failure


def test_generate_predictions_total_failure_exits_nonzero(db):
    _seed(db)
    client = FakeAsyncClient({"Aldric": reply(None, stop_reason="refusal"),
                              "Dorian": reply("{not json")})
    stats = asyncio.run(analyze.generate_predictions(db=db, client=client))
    assert stats.finish(analyze.log) == 1


def test_no_api_key_skips_cleanly(db, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    stats = asyncio.run(analyze.generate_predictions(db=db))
    assert stats.finish(analyze.log) == 0


# --- run deadline and client settings ----------------------------------------


class SlowMessages(FakeMessages):
    """Answers fights listed in `slow` only after `delay` seconds."""

    def __init__(self, replies, slow, delay):
        super().__init__(replies)
        self.slow, self.delay = slow, delay

    async def create(self, **kwargs):
        if any(n in kwargs["messages"][0]["content"] for n in self.slow):
            await asyncio.sleep(self.delay)
        return await super().create(**kwargs)


def test_run_deadline_ends_gracefully_and_keeps_finished_fights(db):
    f1, f2 = _seed(db)
    # A previous analysis of fight 2 must survive its call being cut off.
    analyze.save_prediction(db, _fight_row(db, f2), analyze.normalize_result(answer(picked_winner="A")))
    before = [tuple(r) for r in db.execute(ROUTE_ORDER, (f2,))]

    client = FakeAsyncClient({})
    client.beta.messages = SlowMessages(
        {"Aldric Ashcombe": reply(answer()), "Dorian Dunmore": reply(answer())},
        slow=["Dorian Dunmore"], delay=30,
    )
    stats = asyncio.run(analyze.generate_predictions(db=db, client=client, deadline=0.3))
    assert (stats.updated, stats.failed) == (1, 1)
    assert stats.finish(analyze.log) == 0
    assert db.execute(ROUTE_ORDER, (f1,)).fetchone()["method_of_victory"] == "Submission"
    assert [tuple(r) for r in db.execute(ROUTE_ORDER, (f2,))] == before


def test_default_deadline_comes_from_config(db, monkeypatch):
    import config

    monkeypatch.setattr(config, "AI_RUN_DEADLINE", 0.3)
    _seed(db)
    client = FakeAsyncClient({})
    client.beta.messages = SlowMessages({"Aldric": reply(answer()), "Dorian": reply(answer())},
                                        slow=["Aldric", "Dorian"], delay=30)
    stats = asyncio.run(analyze.generate_predictions(db=db, client=client))
    assert (stats.updated, stats.failed) == (0, 2)
    assert stats.finish(analyze.log) == 1


def test_sdk_client_gets_bounded_timeout_and_retries(db, monkeypatch):
    import anthropic

    made = {}

    class FakeSDK(FakeAsyncClient):
        def __init__(self, **kwargs):
            made.update(kwargs)
            super().__init__({})

        async def close(self):
            made["closed"] = True

    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr(anthropic, "AsyncAnthropic", FakeSDK)
    stats = asyncio.run(analyze.generate_predictions(db=db))
    assert stats.finish(analyze.log) == 0
    assert made == {"timeout": 120.0, "max_retries": 2, "closed": True}
