"""Guards the reviews found untested."""

from trading_agent import killswitch
from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.live_offers import Approvals, Refused

from .test_live_approval import bot  # noqa: F401  (a fixture)
from .test_live_approval import tap
from .test_live_offers import World, make, rec

NOW = "2026-12-14T10:00:00+05:30"


def test_the_look_up_of_the_kill_switch_waits_five_seconds_at_most():
    assert killswitch.UNKNOWN_LOOKUP_TIMEOUT_S == 5.0 and killswitch.UNKNOWN_LOOKUP_MAX == 10 and killswitch.UNKNOWN_LOOKUP_BUDGET_S == 20.0


def test_a_sell_claim_allows_a_rounding_error_in_the_held_quantity_but_not_a_missing_share(tmp_path):
    w, a = make(tmp_path, ddpi_confirmed=True)
    a.book.apply_fill("live", "ITC", "buy", 40, 100.0)
    o = a.make_offer(rec(action="sell", ticker="ITC", notional=0))
    a.book.update(o["id"], None, qty=40)
    d = a.book.load()
    d["ledger"]["live"]["ITC"]["qty"] = 39.9999999999
    a.book._save(d)
    claimed, why = a.book.claim(o["id"], "app", NOW)
    assert claimed is not None
    a.book.update(o["id"], None, status="pending")
    d = a.book.load()
    d["ledger"]["live"]["ITC"]["qty"] = 39.99
    a.book._save(d)
    claimed, why = a.book.claim(o["id"], "app", NOW)
    assert claimed is None and "only 39.99 held" in why


def test_the_claim_guard_looks_at_the_mode(tmp_path):
    w, a = make(tmp_path)
    d = Approvals(tmp_path, w.deps(), mode="dry", live_orders=True, require_review=False)
    other = d.make_offer(rec(ticker="ITC", notional=5_000))
    d.book.update(other["id"], ("pending",), status="executing")                # a practice order being placed
    mine = a.make_offer(rec(ticker="ITC", notional=5_000))                      # the live offer for the same stock and side
    claimed, why = a.book.claim(mine["id"], "app", NOW, limit=1e9)
    assert claimed is not None and why is None


def test_the_owner_command_on_a_damaged_file_says_so_and_changes_nothing(tmp_path, monkeypatch, capsys):
    from trading_agent import cli
    w, a = make(tmp_path)
    (tmp_path / lo.OFFERS_FILE).write_text("{broken")
    monkeypatch.chdir(tmp_path.parent)
    monkeypatch.setenv("STATE_DIR", str(tmp_path))
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None, groww=None: a)
    for argv in (["offer-outcome", "ABCD"], ["offer-outcome", "ABCD", "--not-placed", "--without-lookup"]):
        assert cli.main(argv) == 1
        assert "The approvals file could not be read; approvals are off until it is repaired:" in capsys.readouterr().out
    assert (tmp_path / lo.OFFERS_FILE).read_text() == "{broken"


def test_telegram_says_the_approvals_file_is_the_reason_not_a_made_up_one(bot):  # noqa: F811
    o = bot.a.make_offer(rec(notional=7_600))
    (bot.a.dir / lo.OFFERS_FILE).write_text("{broken")
    bot.bot.handle(tap(f"lo:{o['id']}:pl"))
    last = bot.api.texts()[-1]
    assert last.startswith("Not placed: The approvals file could not be read; approvals are off until it is repaired:") and bot.w.placed == []


def test_the_schema_marker_is_written_and_ignored_by_the_reader(tmp_path):
    import json
    w, a = make(tmp_path)
    a.make_offer(rec())
    raw = json.loads((tmp_path / lo.OFFERS_FILE).read_text())
    assert raw["schema"] == lo.SCHEMA == 2 and "offers" in raw and "ledger" in raw
    assert World is not None and Refused is not None
