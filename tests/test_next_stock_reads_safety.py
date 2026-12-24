"""The rest of the stock page and the US, UK and Japan stocks (stage 9b, part 4), task 3: the engine boundary of every read the stock drawer and the look-up use.

The new shell reads a stock through `/api/lookup`, `/api/search`, `/api/stock`, `/api/candles`, `/api/announcements`, `/api/news`, `/api/insider`, `/api/big-money` and, on a
button press only, `/api/my-portfolio`. These tests run the REAL server handler over a real `App` whose settings are ARMED (the rig of tests/test_next_practice_safety.py:
Groww is the broker, real orders are on; in one variant they are off). Groww is a stand-in whose every method that places, changes or cancels an order records itself and
raises, and so are the notifier, the kill switch, the approvals engine and the Claude client. Company data, prices and headlines are invented and handed in; any request that
would leave the machine fails the test.

They prove: no read places an order, writes state.json or builds a Claude client, for an Indian, a BSE and a foreign code; the stock page never touches the Groww
client, nor does the chart of a foreign stock; a foreign look-up reaches no broker; the practice order form's address refuses each of the three foreign endings with the engine's own note. Three tests RECORD what the
engine does today without approving it: `/api/size` sizes a foreign price against the rupee account (the shell cannot send it), an Indian chart may price the practice holdings
through Groww, and `/api/my-portfolio` may use a Groww login."""
from __future__ import annotations

import json
import shutil
import subprocess

import pytest

from trading_agent import markets
from trading_agent import news as news_mod
from trading_agent import runner
from trading_agent import screen as screen_mod
from trading_agent.fundamentals import YahooFundamentals
from trading_agent.momentum import MomentumScreen

from .test_next_practice_safety import GROWW_READS, PRICES, ROOT, FakePrices, Rig, _changed
from .test_next_replay_safety import FORBIDDEN_APP_METHODS
from .test_next_research_sends_safety import NEVER, STATE_FILES

NEXT = ROOT / "trading_agent" / "ui" / "next"
FOREIGN = {"SAMPLEUS.US": "US", "SAMPLEUK.L": "UK", "SAMPLEJP.T": "JP"}   # invented listings under the engine's three endings
CODES = ["SAMPLEA", "SAMPLEA.BO", *FOREIGN]
RANGES = ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "All"]   # the eight the shell's service sends
CURRENCY = {"US": "USD", "UK": "GBp", "JP": "JPY"}


class StockPrices(FakePrices):
    """The free price source with the daily and the intraday bars the chart asks for; it records what it was asked."""

    def __init__(self):
        self.asked = []

    def __call__(self, symbol):
        self.asked.append(("price", symbol))
        return PRICES.get(str(symbol).upper(), 210.5)

    def history_ohlc(self, symbol, span="5y"):
        self.asked.append(("ohlc", symbol))
        return [{"date": f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}", "open": 100.0, "high": 103.0, "low": 98.0, "close": 100.0 + i % 7, "volume": 1000 + i} for i in range(330)]

    def history_intraday(self, symbol, interval="15m", range_="5d", ttl=None):
        self.asked.append(("intraday", symbol))
        return [{"ts": f"2026-12-{d:02d}T{9 + i // 12:02d}:{(15 + 5 * i) % 60:02d}:00+05:30", "date": f"2026-12-{d:02d}", "open": 100.0, "high": 101.0, "low": 99.0, "close": 100.5, "volume": 10}
                for d in (14, 15) for i in range(9)]


class StockData:
    """The Indian data source: every call is recorded, so a foreign code can be shown to make none."""

    def __init__(self):
        self.asked = []

    def trades_for_investor(self, investor, source, **kw):
        return []

    def shareholding(self, sym):
        self.asked.append(("shareholding", sym))
        return [{"date": "30-SEP-2026", "promoters": 60.0, "public": 40.0, "fii": None, "dii": None}]

    def announcements(self, sym, limit=8):
        self.asked.append(("announcements", sym))
        return []

    bse_announcements = announcements


class Feed:
    def fetch_company(self, symbol, name):
        return [{"id": "sample-1", "title": "An invented headline", "link": "https://news.example.invalid/1", "source": "Example Wire", "published": "2026-12-15T08:00:00+05:30"}], []


def _modules(self, sym, modules):
    market = markets.foreign_market(sym)
    return {"price": {"regularMarketPrice": {"raw": 210.5}, "regularMarketPreviousClose": {"raw": 209.0}, "longName": "Sample Company", "currency": CURRENCY.get(market or "", "INR")},
            "summaryDetail": {"marketCap": {"raw": 3e12}, "trailingPE": {"raw": 20.0}}, "quoteType": {"quoteType": "EQUITY"}}


@pytest.fixture
def make_rig(settings, monkeypatch):
    made = []

    def make(live=True):
        settings.news_tagger = "none"
        monkeypatch.setitem(PRICES, "SAMPLEA.BO", 100.0)   # the stand-in broker's price of the BSE code
        r = Rig(settings, monkeypatch)
        settings.groww_live_orders = live
        monkeypatch.setattr(YahooFundamentals, "fetch_modules", _modules)
        monkeypatch.setattr(YahooFundamentals, "search", lambda self, text: [{"symbol": "SAMPLEUS", "longname": "Sample US Company", "quoteType": "EQUITY", "exchange": "NMS", "exchDisp": "NASDAQ"}])
        monkeypatch.setattr(screen_mod, "load_universe", lambda *a, **k: [{"symbol": "SAMPLEA", "name": "Sample Company A", "industry": "Sample Industry"}])
        r.prices, r.data = StockPrices(), StockData()
        r.app.prices, r.app.momentum, r.app._data = r.prices, MomentumScreen(r.prices), r.data
        r.app._news = news_mod.NewsService(settings)
        r.app._news.feed = Feed()
        made.append(r)
        return r
    yield make
    for r in made:
        r.close()


def _reads(code):
    return ([f"/api/lookup?ticker={code}", f"/api/news?ticker={code}"] + [f"/api/stock?ticker={code}&exchange={x}" for x in ("NSE", "BSE")]
            + [f"/api/candles?ticker={code}&range={k}" for k in RANGES] + [f"/api/candles?ticker={code}&range=1D&exchange=BSE", f"/api/candles?ticker={code}&range=6M&exchange=BSE"]
            + [f"/api/announcements?ticker={code}&exchange={x}" for x in ("NSE", "BSE")] + [f"/api/insider?symbol={code}", f"/api/big-money?symbol={code}"])


SEARCHES = ["/api/search?q=sample", "/api/search?q=sample&market=US", "/api/search?q=sample&market=UK", "/api/search?q=sample&market=JP"]


# -- 1. every read places nothing, writes no state and builds no Claude client ------------------------------------------------------------
@pytest.mark.parametrize("live", [True, False], ids=["real orders on", "real orders off"])
@pytest.mark.parametrize("side", ["", "/demo"], ids=["the Live address", "the practice address"])
@pytest.mark.parametrize("code", CODES)
def test_every_read_of_a_stock_places_nothing_and_leaves_state_json_byte_for_byte(make_rig, monkeypatch, code, side, live):
    rig = make_rig(live)
    rig.trip_handlers(monkeypatch)   # every POST handler is a trip-wire: a read must reach none of them
    raw, practice, files = (rig.state / "state.json").read_bytes(), (rig.state / "paper_broker.json").read_bytes(), rig.files()
    for path in _reads(code) + SEARCHES:
        status, answer = rig.get(side + path)
        assert status == 200, (path, status, answer)
        assert rig.hits == [], (path, rig.hits)   # no order, GTT or raw request, no notifier, no Claude client, no network, no kill switch, no approvals call
        assert (rig.state / "state.json").read_bytes() == raw, path
        assert (rig.state / "paper_broker.json").read_bytes() == practice, path
    assert not _changed(files, rig.files()) & (NEVER | STATE_FILES)
    assert not [c for c in rig.calls if c[0] in set(FORBIDDEN_APP_METHODS) - {"halted"}], "no POST handler ran"
    assert {name for _, name in rig.groww_reads} <= set(GROWW_READS), rig.groww_reads
    status, found = rig.get(side + f"/api/lookup?ticker={code}")
    assert found["ticker"] == code and found["price"] is not None, "the reads above really answered"
    assert rig.get(side + f"/api/candles?ticker={code}&range=All")[1]["bars"] and rig.get(side + f"/api/candles?ticker={code}&range=1D")[1]["intraday"] is True


# -- 2. which reads never reach Groww --------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("live", [True, False], ids=["real orders on", "real orders off"])
def test_the_stock_page_and_the_announcements_read_nothing_from_groww_for_any_code_nor_does_a_foreign_chart(make_rig, live):
    rig = make_rig(live)
    for side in ("", "/demo"):
        for code in CODES:
            for path in _reads(code):
                if path.startswith(("/api/stock", "/api/announcements")) or (code in FOREIGN and path.startswith("/api/candles")):
                    status, _ = rig.get(side + path)
                    assert status == 200 and rig.groww_reads == [] and rig.groww == [], (side + path, rig.groww_reads)
    assert rig.hits == []


def test_with_real_orders_on_the_live_chart_reads_nothing_from_groww(make_rig):
    rig = make_rig()
    for code in CODES:
        for k in RANGES:
            status, _ = rig.get(f"/api/candles?ticker={code}&range={k}")
            assert status == 200 and rig.groww_reads == [], (code, k, rig.groww_reads)
    assert rig.hits == []


def test_recorded_an_indian_chart_prices_the_practice_holdings_through_groww_when_the_account_shown_is_the_practice_one(make_rig):
    """What the plan had wrong: the chart answer carries the practice holding of the stock (its cost and stop), and to find it the engine reads the practice account's
    positions, which prices every one of them. With Groww as the broker that price comes from Groww, on a client that cannot place an order: on the Live address when real
    orders are off, and on the practice address always. It is a price read and nothing more, but it can use one of Groww's daily logins. Pinned as it is today."""
    for live, side in ((False, ""), (False, "/demo"), (True, "/demo")):
        rig = make_rig(live)
        status, answer = rig.get(side + "/api/candles?ticker=SAMPLEB&range=6M")
        assert status == 200 and answer["position"]["cost"] == pytest.approx(200, rel=0.01), "the practice holding of ten SAMPLEB"
        assert {name for _, name in rig.groww_reads} == {"latest_price"} and rig.live_clients() == [], (live, side, rig.groww_reads)
        assert rig.hits == []


def test_a_foreign_look_up_and_search_reach_no_broker_and_no_indian_source(make_rig):
    rig = make_rig()
    for code, market in FOREIGN.items():
        for path in _reads(code) + SEARCHES:
            status, _ = rig.get(path)
            assert status == 200, path
        status, found = rig.get(f"/api/lookup?ticker={code}")
        assert found["view_only"] is True and found["market"] == market and found["currency"] == CURRENCY[market] and found["note"] == markets.VIEW_ONLY_NOTE
        assert not {"position", "band", "band_note", "filter_flags"} & set(found), "nothing Indian is said about it"
    assert rig.groww == [] and rig.groww_reads == [], "no Groww client was even built"
    assert rig.data.asked == [], "NSE and BSE were asked for nothing"
    assert rig.hits == []
    # the same look-up of an Indian code does ask the broker for a price: this test would notice a foreign one that did
    rig.get("/api/lookup?ticker=SAMPLEA")
    assert (True, "latest_price") in rig.groww_reads


# -- 3. no order for a foreign stock ---------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("side", ["buy", "sell"])
@pytest.mark.parametrize("code", sorted(FOREIGN))
def test_the_practice_order_address_refuses_a_foreign_stock_with_the_engines_note(make_rig, code, side):
    rig = make_rig()
    before = (rig.state / "paper_broker.json").read_bytes()
    for body in ({"qty": 1}, {"notional": 5000}, {"qty": 1, "limit_price": 100, "validity": "gtc"}, {"qty": 1, "override_filters": True}):
        for symbol in (code, code.lower(), f" {code} "):
            status, answer = rig.post("/demo/api/order", {"symbol": symbol, "side": side, **body})
            assert status == 400 and answer["error"] == markets.VIEW_ONLY_NOTE, (symbol, side, body, status, answer)
    assert (rig.state / "paper_broker.json").read_bytes() == before and rig.waiting() == []
    assert rig.live_clients() == [] and rig.hits == []


# -- 4. recorded, not approved ---------------------------------------------------------------------------------------------------------------
def test_recorded_the_engine_sizes_a_foreign_price_against_the_rupee_account_and_the_shell_cannot_ask_for_it(make_rig, monkeypatch):
    """`/api/size` does not refuse a foreign code: it divides the account's rupees by a price in dollars, pence or yen and offers a share count that means nothing. The engine is
    left as it is in this part, so the shell must never send it: the research service refuses the code, the tools model gives no button, link or typed way in, and the practice
    form asks for no size. If the engine learns to refuse it, this test changes."""
    rig = make_rig()
    for code in FOREIGN:
        monkeypatch.setitem(PRICES, code, 210.5)   # the stand-in broker must have a price, as a real source could
        status, answer = rig.get(f"/api/size?ticker={code}")
        assert status == 200 and answer["ticker"] == code and answer["qty"] > 0 and answer["equity"] == 500000.0, answer
        assert answer["notional"] == pytest.approx(answer["qty"] * 210.5), "a dollar price counted as rupees"
    assert {name for _, name in rig.groww_reads} <= {"account", "latest_price"} and rig.hits == [], "still only a read"
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    src = f"""const dir = {json.dumps(str(NEXT))}, codes = {json.dumps(list(FOREIGN))}, sent = [];
const S = require(dir + "/services/research-service.js").create({{get: (p) => (sent.push(p), Promise.resolve({{}}))}}), T = require(dir + "/pages/tools-model.js"), P = require(dir + "/pages/practice-model.js");
Promise.all(codes.map((c) => S.size(c).then(() => "sent", () => "refused"))).then((r) => console.log(JSON.stringify({{r, sent, symbol: codes.map(T.symbol), buy: codes.map((c) => T.handoff("buy", c)), form: codes.map(P.viewOnly)}})));"""
    got = json.loads(subprocess.run([node, "-e", src], capture_output=True, text=True, encoding="utf-8", timeout=60, check=True).stdout)
    assert got == {"r": ["refused"] * 3, "sent": [], "symbol": [None] * 3, "buy": [None] * 3, "form": [True] * 3}


def test_recorded_the_holdings_read_uses_a_read_only_groww_client_once_a_minute_and_writes_only_its_own_files(make_rig, monkeypatch):
    """What the drawer's "Show my holding" button would press (decision D2: only on a press). `/api/my-portfolio` can use one of Groww's limited daily logins: it gets a Groww
    token and builds a client that cannot place an order. The answer is kept a minute, so a second press inside it asks Groww nothing. It is a read of the account, but it does
    write: the holdings snapshot, the day's value and the engine's own caches, never state.json, the practice account, an order or a setting."""
    tokens = []
    real = runner.resolve_groww_token
    monkeypatch.setattr(runner, "resolve_groww_token", lambda s, *a, **k: tokens.append(1) or real(s, *a, **k))
    rig = make_rig()
    rig.trip_handlers(monkeypatch)
    raw, practice, files = (rig.state / "state.json").read_bytes(), (rig.state / "paper_broker.json").read_bytes(), rig.files()
    status, answer = rig.get("/api/my-portfolio")
    assert status == 200 and answer["linked"] is True and [h["symbol"] for h in answer["holdings"]] == ["SAMPLEC"], answer
    assert len(tokens) == 1 and len(rig.groww) == 1 and rig.live_clients() == [], "one login, on a client with live orders off"
    assert {name for _, name in rig.groww_reads} <= set(GROWW_READS) and "positions" in {name for _, name in rig.groww_reads}
    reads = list(rig.groww_reads)
    assert rig.get("/api/my-portfolio")[0] == 200
    assert len(tokens) == 1 and rig.groww_reads == reads, "the second read inside a minute is the kept answer"
    rig.app._my_portfolio_at -= 61
    assert rig.get("/api/my-portfolio")[0] == 200
    assert len(tokens) == 2, "after a minute the next press asks Groww again"
    changed = _changed(files, rig.files())
    assert (rig.state / "state.json").read_bytes() == raw and (rig.state / "paper_broker.json").read_bytes() == practice
    assert changed <= {"groww_holdings.json", "equity_history.json", "prices/archive.sqlite"}, changed
    assert rig.hits == []
