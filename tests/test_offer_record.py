"""The lasting offer record: a copy that keeps what the offer book deletes, and never touches the book, a rule or an order."""
import json
from datetime import datetime, timedelta, timezone

import pytest

from trading_agent import offer_record as rec_mod
from trading_agent.live_offers import KEEP_OFFERS, OfferBook
from trading_agent.timezones import IST

NOW = datetime(2026, 12, 28, 11, 0, tzinfo=IST)


def offer(oid, symbol="ALPHA", side="buy", status="pending", at=NOW, **kw):
    history = [{"at": at.isoformat(), "what": "offered"}]
    if status in ("rejected", "expired"):
        history.append({"at": (at + timedelta(minutes=3)).isoformat(), "what": "rejected via app" if status == "rejected" else "expired"})
    return {"id": oid, "code": oid[:4].upper(), "side": side, "symbol": symbol, "qty": 5, "ref_price": 100.0, "est_value": 500.0,
            "mode": "dry", "created_at": at.isoformat(), "expires_at": (at + timedelta(minutes=30)).isoformat(), "status": status,
            "headline": f"{symbol} reason", "confidence": "high", "history": history, **kw}


def call(symbol="ALPHA", side="buy", at=NOW - timedelta(seconds=5), **kw):
    return {"at": at.astimezone(timezone.utc).isoformat(), "action": side, "ticker": symbol, "headline": f"{symbol} reason",
            "confidence": "high", "investor": "Invented Fund", "suggested_notional_usd": 500.0, "rationale": "x", **kw}


def put(tmp_path, offers=(), calls=()):
    (tmp_path / "live_offers.json").write_text(json.dumps({"offers": {o["id"]: o for o in offers}, "ledger": {}}), encoding="utf-8")
    (tmp_path / "state.json").write_text(json.dumps({"seen": {}, "runs": [], "recommendations": list(calls)}), encoding="utf-8")


def test_offers_and_calls_are_copied_and_joined(tmp_path):
    put(tmp_path, [offer("aaaa00000001", status="rejected"), offer("bbbb00000002", "BETA")],
        [call(), call("BETA"), call("GAMMA"), call("DELTA", "hold")])
    book = (tmp_path / "live_offers.json").read_bytes()
    assert rec_mod.update(tmp_path, NOW) is True
    r = rec_mod.load(tmp_path)
    a = r["offers"]["aaaa00000001"]
    assert a["status"] == "rejected" and a["investor"] == "Invented Fund" and a["mode"] == "dry"
    assert datetime.fromisoformat(a["decided_at"]) - datetime.fromisoformat(a["created_at"]) == timedelta(minutes=3)
    assert r["offers"]["bbbb00000002"]["decided_at"] is None
    by = {c["symbol"]: c for c in r["calls"].values()}
    assert set(by) == {"ALPHA", "BETA", "GAMMA"} and "offer" not in by["GAMMA"]          # a call with no offer is kept, marked by that
    assert by["ALPHA"]["offer"] == "aaaa00000001" and r["calls"][a["call"]] is by["ALPHA"]
    assert (tmp_path / "live_offers.json").read_bytes() == book


def test_nothing_is_lost_when_the_book_and_the_list_drop_it_and_nothing_is_doubled(tmp_path):
    put(tmp_path, [offer("aaaa00000001")], [call()])
    rec_mod.update(tmp_path, NOW)
    assert rec_mod.update(tmp_path, NOW) is False                                         # nothing new: nothing written
    put(tmp_path, [offer("aaaa00000001", status="done", filled=5, fill_price=100.5, approved_via="app")], [call(dismissed=True)])
    assert rec_mod.update(tmp_path, NOW) is True
    put(tmp_path, [offer("cccc00000003", "BETA")], [call("BETA")])
    rec_mod.update(tmp_path, NOW)
    r = rec_mod.load(tmp_path)
    assert set(r["offers"]) == {"aaaa00000001", "cccc00000003"} and len(r["calls"]) == 2
    assert r["offers"]["aaaa00000001"]["fill_price"] == 100.5 and r["offers"]["aaaa00000001"]["call"]
    assert next(c for c in r["calls"].values() if c["symbol"] == "ALPHA")["dismissed"] is True


def test_an_offer_the_real_book_deletes_stays_in_the_record(tmp_path):
    book = OfferBook(tmp_path)
    first = offer("aaaa00000000", "FIRST", status="expired", at=NOW - timedelta(days=400))
    book.add(first)
    rec_mod.update(tmp_path, NOW)
    for i in range(KEEP_OFFERS + 5):
        book.add(offer(f"{i:012x}", f"S{i}", status="expired", at=NOW - timedelta(days=300) + timedelta(minutes=i)))
    assert first["id"] not in book.load()["offers"]
    rec_mod.update(tmp_path, NOW)
    assert first["id"] in rec_mod.load(tmp_path)["offers"]


def test_a_repeat_call_is_joined_to_its_own_offer(tmp_path):
    later = NOW + timedelta(hours=2)
    put(tmp_path, [offer("aaaa00000001", status="expired"), offer("bbbb00000002", at=later)],
        [call(), call(at=later - timedelta(seconds=5)), call(at=later + timedelta(hours=1))])
    rec_mod.update(tmp_path, NOW)
    r = rec_mod.load(tmp_path)
    assert sorted(c.get("offer", "") for c in r["calls"].values()) == ["", "aaaa00000001", "bbbb00000002"]
    for oid, o in r["offers"].items():
        assert timedelta(0) <= datetime.fromisoformat(o["created_at"]) - datetime.fromisoformat(r["calls"][o["call"]]["at"]) <= timedelta(minutes=1)


@pytest.mark.parametrize("text", ["{half", "[]", '{"offers": [], "calls": {}}', '{"offers": {"a": 1}, "calls": {}}'])
def test_a_damaged_record_is_set_aside_and_said_once(tmp_path, text):
    put(tmp_path, [offer("aaaa00000001")], [call()])
    (tmp_path / rec_mod.RECORD_FILE).write_text(text, encoding="utf-8")
    sent = []

    class Notifier:
        def send(self, subject, body, **kw):
            sent.append(subject)
    for _ in range(2):
        rec_mod.update(tmp_path, NOW, Notifier())
    aside = list(tmp_path.glob("offer_record.damaged-*.json"))
    assert len(aside) == 1 and aside[0].read_text(encoding="utf-8") == text and len(sent) == 1
    assert "aaaa00000001" in rec_mod.load(tmp_path)["offers"]


def test_a_damaged_offer_book_or_call_list_loses_nothing(tmp_path):
    put(tmp_path, [offer("aaaa00000001")], [call()])
    rec_mod.update(tmp_path, NOW)
    before = rec_mod.load(tmp_path)
    (tmp_path / "live_offers.json").write_text("{half", encoding="utf-8")
    assert rec_mod.update(tmp_path, NOW) is False and rec_mod.load(tmp_path) == before
    assert (tmp_path / "live_offers.json").read_text(encoding="utf-8") == "{half"
    (tmp_path / "state.json").write_text("{half", encoding="utf-8")
    assert rec_mod.update(tmp_path, NOW) is False and rec_mod.load(tmp_path) == before


def test_nothing_to_keep_makes_no_file(tmp_path):
    assert rec_mod.update(tmp_path, NOW) is False
    assert not (tmp_path / rec_mod.RECORD_FILE).exists()


def test_the_backup_copies_the_record(tmp_path):
    from trading_agent.backup import backup_now
    put(tmp_path, [offer("aaaa00000001")], [call()])
    rec_mod.update(tmp_path, NOW)
    backup_now(tmp_path, NOW.date())
    assert list((tmp_path / "backups").glob(f"*/{rec_mod.RECORD_FILE}"))


def test_the_watch_copies_every_five_minutes_and_a_failure_never_stops_it(settings, monkeypatch):
    from trading_agent import watch as watch_mod
    calls, clock = [], [1000.0]
    monkeypatch.setattr(watch_mod.time, "monotonic", lambda: clock[0])

    def boom(state_dir, now, notifier):
        calls.append(state_dir)
        raise RuntimeError("disk full")
    monkeypatch.setattr(rec_mod, "update", boom)
    w = watch_mod.Watcher(settings, every=60)
    monkeypatch.setattr(w, "market_window_open", lambda now=None: False)
    night = datetime(2026, 12, 27, 22, 0, tzinfo=IST)   # a Sunday night: the record is copied outside market hours too
    for _ in range(3):
        assert w.tick(night)["skipped"] is True
    assert calls == [settings.state_dir]
    clock[0] += 301
    w.tick(night)
    assert len(calls) == 2
