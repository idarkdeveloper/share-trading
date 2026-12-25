"""The dashboard's speed rules: a page prices each share once per refresh (never once per figure), reads many shares side by side,
and the browser keeps the dashboard's own files until they change."""
import gzip
import http.client
import json
import re
import threading
import time
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

from trading_agent import groww_hours, runner, ui
from trading_agent.broker import LocalPaperBroker, Position
from trading_agent.corp_actions import ActionBook
from trading_agent.groww import GrowwBroker
from trading_agent.instruments import nse_then_bse
from trading_agent.prices import YahooPrices, map_many, prices_many

from .test_next_shell import shell_server  # noqa: F401  (fixture)


class CountingPrices(YahooPrices):
    """Yahoo without a network: counts what is asked for."""

    def __init__(self, bad=()):
        super().__init__()
        self.asked, self.years, self.bad, self.guard = Counter(), Counter(), set(bad), threading.Lock()

    def latest_price(self, symbol):
        with self.guard:
            self.asked[symbol] += 1
        if symbol in self.bad:
            raise LookupError(symbol)
        return 110.0

    def history(self, symbol, range_="2y"):
        with self.guard:
            self.years[symbol] += 1
        return [{"date": "2026-10-01", "close": 100.0}, {"date": "2026-10-05", "close": 120.0}]


def held(n):
    return [Position(symbol=f"T{i}", qty=2, avg_entry_price=100.0, current_price=100.0) for i in range(n)]


def test_one_practice_refresh_prices_each_share_once(settings):
    prices = CountingPrices()
    broker = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=50_000, price_fn=prices)
    broker.seed(held(30), cash=50_000)
    app = ui.App(settings, broker=broker, prices=prices, dotenv=None, practice=broker)
    app._deals, app._deals_at = [], time.time()
    prices.asked.clear()
    s = app.demo.snapshot()
    assert set(prices.asked) == {f"T{i}" for i in range(30)} and set(prices.asked.values()) == {1}
    assert set(prices.years.values()) <= {1}
    assert s["account"]["equity"] == 50_000 + 30 * 2 * 110 == s["performance"]["equity"]
    assert s["open_totals"]["value"] == 6600


def test_passing_the_positions_changes_no_figure(settings):
    b = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=50_000, price_fn=CountingPrices())
    b.seed(held(3), cash=1_000)
    pos = b.positions()
    assert b.account(pos) == b.account() and b.performance(pos) == b.performance()


def test_a_share_with_no_new_price_keeps_its_last_known_one_and_hides_no_other(settings):
    b = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=50_000, price_fn=CountingPrices(bad=["T0", "T1"]))
    b.seed(held(4), cash=1_000)
    b._state["prices"].clear()
    b.set_price("T0", 95.0)
    assert {p.symbol: p.current_price for p in b.positions()} == {"T0": 95.0, "T1": None, "T2": 110.0, "T3": 110.0}


def test_many_are_read_side_by_side_and_a_failure_stays_with_its_own_share():
    gate = threading.Barrier(4, timeout=10)   # passes only when four calls are in flight together

    def fn(s):
        gate.wait()
        if s == "b":
            raise ValueError(s)
        return s.upper()
    out = map_many(fn, ["a", "b", "c", "d"])
    assert list(out) == ["a", "b", "c", "d"] and isinstance(out.pop("b"), ValueError) and out == {"a": "A", "c": "C", "d": "D"}


def test_a_plain_price_source_is_still_asked_one_by_one():
    seen = []
    assert prices_many(lambda s: seen.append(s) or 1.0, ["a", "b", "a"]) == {"a": 1.0, "b": 1.0} and seen == ["a", "b"]


def test_holdings_fall_back_to_bse_only_for_what_nse_lacks():
    nse, bse = CountingPrices(bad=["T1"]), CountingPrices()
    assert nse_then_bse(nse, bse).many(["T0", "T1"]) == {"T0": 110.0, "T1": 110.0}
    assert dict(bse.asked) == {"T1": 1}


def practice_prices(settings, monkeypatch, *, window, make):
    """The practice account's own price source with Groww linked, never a real client."""
    monkeypatch.setattr(groww_hours, "window_open", lambda *a, **k: window)
    monkeypatch.setattr(groww_hours, "default_calendar", lambda *a, **k: None)
    monkeypatch.setattr(runner, "make_groww", make)
    monkeypatch.setattr(runner, "token_block", lambda s: None)
    free = CountingPrices(bad=["T0"])
    settings.market, settings.broker, settings.groww_access_token = "in", "groww", "sample-not-a-token"
    settings.groww_live_orders = True   # armed: the practice prices must still come from a client that cannot order
    return runner.make_practice_broker(settings, price_fn=free).price_fn, free


def test_groww_prices_the_whole_list_in_one_request(settings, monkeypatch):
    calls, asked_with = [], []
    # the stand-in has these three things and nothing else: any other call on it, above all an order, fails the test
    g = SimpleNamespace(exchange="NSE", latest_price=lambda s: 5.0, ltp_many=lambda ss: calls.append(ss) or {s: 7.0 for s in ss})
    fn, free = practice_prices(settings, monkeypatch, window=True, make=lambda s, *a: asked_with.append(s.groww_live_orders) or g)
    assert fn("T1") == 5.0 and asked_with == [False]
    assert fn.many(["T0", "T1", "NSE_T2"]) == {"T0": 7.0, "T1": 7.0, "NSE_T2": 7.0}
    assert calls == [["T0", "T1", "T2"]] and not free.asked and asked_with == [False]
    assert fn.many(["T1"]) == {"T1": 5.0} and len(calls) == 1 and fn.many([]) == {}


def test_outside_groww_hours_groww_is_never_asked_and_a_bad_first_share_hides_no_other(settings, monkeypatch):
    def never(*a):
        raise AssertionError("Groww must not be opened outside its hours")
    fn, _ = practice_prices(settings, monkeypatch, window=False, make=never)
    assert fn.many(["T0", "T1", "T2"]) == {"T1": 110.0, "T2": 110.0}


def test_a_refused_groww_login_is_tried_once_for_the_list(settings, monkeypatch):
    tries = []
    monkeypatch.setattr(runner, "warn_token_block_once", lambda *a: None)

    def refuse(*a):
        tries.append(1)
        raise runner.GrowwTokenUnavailable("refused")
    fn, _ = practice_prices(settings, monkeypatch, window=True, make=refuse)
    tries.clear()   # opening the account tried once by itself
    assert fn.many(["T0", "T1", "T2"]) == {"T1": 110.0, "T2": 110.0} and len(tries) == 1


def test_groww_asks_the_free_source_only_for_what_it_lacks(monkeypatch):
    free = CountingPrices()
    g = GrowwBroker("token", price_fallback=free)
    monkeypatch.setattr(g, "_req", lambda *a, **k: {"NSE_T0": 9.0})
    assert g.ltp_many(["T0", "T1", "T2"]) == {"T0": 9.0, "T1": 110.0, "T2": 110.0} and set(free.asked) == {"T1", "T2"}


def test_the_corporate_actions_file_is_read_once_and_again_when_it_changes(tmp_path, monkeypatch):
    b = ActionBook(tmp_path)
    b.path.write_text(json.dumps({"date": "2026-10-01"}))
    reads, real = [], Path.read_text
    monkeypatch.setattr(Path, "read_text", lambda self, *a, **k: reads.append(self) or real(self, *a, **k))
    assert [b.load()["date"] for _ in range(3)] == ["2026-10-01"] * 3 and reads == [b.path]
    b._save({"date": "2026-10-02"})
    assert [b.load()["date"] for _ in range(3)] == ["2026-10-02"] * 3 and reads == [b.path] * 2


# ---- the dashboard's own files ------------------------------------------------------------------------------------------------
def fetch(port, path, **headers):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    try:
        c.request("GET", path, headers={k.replace("_", "-"): v for k, v in headers.items()})
        r = c.getresponse()
        return r, r.read()
    finally:
        c.close()


def test_every_file_of_the_page_is_kept_by_the_browser_until_it_changes(shell_server):  # noqa: F811
    r, page = fetch(shell_server, "/next")
    assert r.getheader("Cache-Control") == "no-cache"   # the page itself is always asked for: it names the stamps
    links = re.findall(r'(?:src|href)="(/(?:next/)?static/[^"]+)"', page.decode())
    assert len(links) > 100 and all(re.search(r"\?v=[0-9a-f]{16}$", x) for x in links)
    for link in links:
        r, _ = fetch(shell_server, link)
        assert r.status == 200 and r.getheader("Cache-Control") == ui.KEEP_FOR_GOOD, link


def test_a_missing_or_old_stamp_is_never_kept(shell_server):  # noqa: F811
    for q in ("", "?v=", "?v=0000000000000000", "?x=1"):
        for f in ("/next/static/app.js", "/static/lightweight-charts.js"):
            r, _ = fetch(shell_server, f + q)
            assert r.status == 200 and r.getheader("Cache-Control") == "no-cache", f + q


def test_a_changed_file_gets_a_new_stamp(tmp_path):
    f = tmp_path / "a.js"
    f.write_text("one")
    first = ui.file_stamp(f)
    assert ui.file_stamp(f) == first
    f.write_text("three")
    assert ui.file_stamp(f) != first


def test_text_travels_compressed_only_to_a_browser_that_takes_it(shell_server):  # noqa: F811
    for path in ("/next/static/app.js", "/next", "/api/state"):
        plain, raw = fetch(shell_server, path)
        packed, small = fetch(shell_server, path, Accept_Encoding="br, gzip")
        refused, _ = fetch(shell_server, path, Accept_Encoding="gzip;q=0")
        assert plain.getheader("Content-Encoding") is None and refused.getheader("Content-Encoding") is None
        assert packed.getheader("Content-Encoding") == "gzip" and packed.getheader("Vary") == "Accept-Encoding"
        assert int(packed.getheader("Content-Length")) == len(small) < len(raw)
        if path != "/api/state":
            assert gzip.decompress(small) == raw
    assert packed.getheader("Cache-Control") == "no-store" and "settings" in json.loads(gzip.decompress(small))
