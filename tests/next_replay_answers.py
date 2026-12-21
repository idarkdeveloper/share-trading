"""The Replay page's home answers (the list of replays, the New replay form's meta and the start jobs), built by the real replay engine with fakes.
`build_home(root)` returns the contents of `tests/fixtures/next/replay-home.json`; tests/test_next_replay.py rebuilds it and compares it with the saved file
(`tests/next_fixture_compare.py`), so a fixture cannot drift from the engine.

What is built, and by what: every answer is taken through `ReplayApp.route(method, path, query, body)`, the engine's own router, so the shapes, the status codes and the
error words are the engine's. The engine is the real one (`ReplayApp`, `Trial`, `list_trials`, `App.run_background`) over a fake price source (the `path()` helper of
tests/replay_fakes.py: invented prices for SAMPLE-A to SAMPLE-E and the three index symbols), a fake index membership, a fake news client and a fake deals fetcher.
No real broker is built, nothing touches the network, and the only clock is the one this file passes in (`ui._now` is patched to tick one second at a time from
`TICK0`; a job's own start time is stamped from it, because a Job's default is bound when the class is made), so a rebuild is identical on any day.

What the engine does not supply, so nothing is invented here: a replay in the list has no company names, no money figures (only the three returns as fractions since the
start, null when the engine has none) and no start time of its own.

A start is held part-way by the fake screen (it waits on an event the builder controls), which is how a running job and a refused job are made by the engine itself:
  - `create_job`: the job route's answer for a start held in the screen (the engine's own progress words, `ok` null).
  - `create_refused`: the answer a start gets, 202 with `ok: false`, while a replay step holds the engine's one exclusive slot. A refused attempt is never recorded, so its id is the id
    the next real job gets: `create_refused` and `create_job` share one id on purpose.
  - `create_done`, `create_failed`, `create_bad_start`: finished jobs, as the job route answers them."""

from __future__ import annotations

import dataclasses
import json
import threading
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from tests.next_research_answers import _settings
from tests.replay_fakes import FakeSource, FakeUniverse, path as _path, top_by_6m
from trading_agent import broker as broker_mod
from trading_agent import ui as ui_mod
from trading_agent.replay.web import ReplayApp
from trading_agent.timezones import IST
from trading_agent.ui import App

NOW = datetime(2026, 12, 15, 10, 30, tzinfo=IST)     # the clock of every record; fixtures never read the real date
TICK0 = datetime(2026, 12, 15, 9, 0, 0, tzinfo=IST)  # the first moment of the build clock: every job time is TICK0 plus whole seconds
TODAY = "2026-10-09"                                 # the replay engine's "today": the last day the fake market has
SYMBOLS = [f"SAMPLE-{c}" for c in "ABCDE"]
KEY = "fake-key-for-tests"                           # an invented string, set only where a state needs claude_ready true
MARKUP = "<img src=x onerror=alert(1)>"


class _Clock:
    """ui._now for the builder: each call is one second after the last, so every job time is the same on any day and any machine."""

    def __init__(self, start: datetime) -> None:
        self.t, self.lock = start, threading.Lock()

    def __call__(self) -> str:
        with self.lock:
            self.t += timedelta(seconds=1)
            return self.t.astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds")


class _News:
    def announcement_history(self, symbol: str) -> list[dict[str, Any]]:
        return []


class _Deals:
    def fetch(self, kind: str, start: Any, end: Any) -> tuple[list[Any], bool]:
        return [], True


def _market() -> FakeSource:
    return FakeSource({
        "^NSEI": _path(10_000, 0.0004), "MID150BEES": _path(100, 0.0005), "NIFTYBEES": _path(150, 0.0004),
        "SAMPLE-A": _path(100, 0.0012), "SAMPLE-B": _path(200, 0.0009), "SAMPLE-C": _path(300, 0.0006),
        "SAMPLE-D": _path(400, 0.0003), "SAMPLE-E": _path(500, -0.0002),
    })


def _universe() -> FakeUniverse:
    u = FakeUniverse(symbols=SYMBOLS)
    u.current = [{"symbol": s, "name": f"Sample Company {s[-1]}", "industry": "Sample Industry"} for s in SYMBOLS]
    return u


def _loads(prices: Any, symbol: str) -> bool:
    try:
        prices.history(symbol, "1y")
        return True
    except Exception:  # noqa: BLE001 - the real screen skips a symbol that fails, and the step then fails on the recorded fetch error
        return False


class Gate:
    """Holds the fake screen (the engine calls it while it starts a replay and at each rebalance) until `release` is set."""

    def __init__(self) -> None:
        self.entered, self.release, self.armed = threading.Event(), threading.Event(), False

    def arm(self) -> None:
        self.entered.clear()
        self.release.clear()
        self.armed = True

    def let_go(self) -> None:
        self.armed = False
        self.release.set()


def make(root: Path, *, key: str | None = None, gate: Gate | None = None, source: Any = None, client: Any = None, fetcher: Any = None, tolerant: bool = False) -> tuple[App, ReplayApp]:
    """An App over practice settings (market "in", the state folder `root`) and the real ReplayApp over the fakes. `key` is the Anthropic key setting (None: Claude not ready).
    `source` is another fake price source (default `_market()`), `client` a fake Anthropic client (the engine's own client_factory is then used), `fetcher` another fake deals fetcher, `tolerant` a screen that skips a symbol whose prices cannot be loaded (as the real screen does)."""
    root = Path(root)
    settings = dataclasses.replace(_settings(root), anthropic_api_key=key, watch_investor="Sample Investor One", watch_investors=["Sample Investor One", "Sample Investor Two"])
    app = App(settings, dotenv=None)

    def screen(members: Any, prices: Any, top: int) -> Any:
        if gate is not None and gate.armed:
            gate.entered.set()
            gate.release.wait(20)
        if tolerant:
            members = [m for m in members if _loads(prices, m["symbol"])]
        return top_by_6m(members, prices, top)
    r = ReplayApp(app, source=source if source is not None else _market(), universe_factory=lambda name: _universe(), news_client=_News(),
                  client_factory=(lambda: client) if client is not None else None, today_fn=lambda: TODAY, screen_fn=screen, deals_fetcher=fetcher if fetcher is not None else _Deals())
    app._replay = r
    return app, r


class _World:
    """The patches every build runs under: the build clock, a job's start stamped from it, and order ids counted instead of random."""

    def __init__(self) -> None:
        self.clock, self.n, self.patches = _Clock(TICK0), 0, []

    def __enter__(self) -> "_World":
        orig = App._claim
        clock = self.clock

        def claim(app: App, kind: str) -> Any:
            job = orig(app, kind)
            # a Job's own start time is bound to the real clock when the class is made; a refused attempt started and finished in the same second
            job.started_at = job.finished_at if job.finished_at else clock()
            return job

        def uid() -> uuid.UUID:
            self.n += 1
            return uuid.UUID(int=self.n)
        self.patches = [mock.patch.object(ui_mod, "_now", clock), mock.patch.object(App, "_claim", claim), mock.patch.object(broker_mod.uuid, "uuid4", uid)]
        for p in self.patches:
            p.start()
        return self

    def __exit__(self, *a: Any) -> None:
        for p in reversed(self.patches):
            p.stop()


def _wait(job: Any) -> None:
    for _ in range(3000):
        if job.finished_at:
            return
        time.sleep(0.01)
    raise AssertionError("the job did not finish")


def _wait_message(job: Any, text: str) -> None:
    for _ in range(3000):
        if job.message == text:
            return
        time.sleep(0.01)
    raise AssertionError(f"the job never said {text!r}: {job.message!r}")


def _body(name: str, start: str, **kw: Any) -> dict[str, Any]:
    return {"name": name, "start": start, "cash": 100000, "universe": "NIFTYMIDCAP150", "top": 3, "dividends": "reinvest", **kw}


def _ask(r: ReplayApp, method: str, path: str, query: dict[str, str] | None = None, body: dict[str, Any] | None = None) -> tuple[int, Any]:
    st, out = r.route(method, path, query or {}, body)
    return st, json.loads(json.dumps(out))


def _started(app: App, r: ReplayApp, body: dict[str, Any]) -> dict[str, Any]:
    """Start a replay through the router and wait for its job; the answer is the finished job."""
    st, j = _ask(r, "POST", "/replay/api/trials", None, body)
    assert st == 202, (st, j)
    job = app.jobs[j["id"] - 1]
    _wait(job)
    assert job.ok, job.message
    return json.loads(json.dumps(job.to_dict()))


def _error(st: int, body: Any) -> dict[str, Any]:
    return {"__error": {"status": st, "message": body["error"]}}


def build_home(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    with _World():
        # the form's own answers: Claude not ready (no key) and ready (a key set), and no replay yet
        app, r = make(root / "none")
        st, out["meta"] = _ask(r, "GET", "/replay/api/meta")
        assert st == 200
        st, out["trials_none"] = _ask(r, "GET", "/replay/api/trials")
        assert st == 200 and out["trials_none"] == []
        with mock.patch.object(ReplayApp, "list", lambda self: (_ for _ in ()).throw(OSError("the replay folder could not be read (fixture)"))):
            st, body = _ask(r, "GET", "/replay/api/trials")
        assert st == 500
        out["trials_failed"] = _error(st, body)

        # three replays: one stepped a month, one fresh, one ended (its name is markup, which the engine passes through as text)
        app, r = make(root / "list", key=KEY)
        st, out["meta_ready"] = _ask(r, "GET", "/replay/api/meta")
        assert st == 200
        _started(app, r, _body("Sample replay one", "2021-03-15"))
        st, o = _ask(r, "POST", "/replay/api/trial/sample-replay-one/order", None, {"symbol": "SAMPLE-D", "side": "buy", "qty": 5})   # a practice buy, so the replay's own return is not zero
        assert st == 200 and o["ok"] is True
        st, j = _ask(r, "POST", "/replay/api/trial/sample-replay-one/step", None, {"by": "month"})
        assert st == 202
        _wait(app.jobs[j["id"] - 1])
        assert app.jobs[j["id"] - 1].ok, app.jobs[j["id"] - 1].message
        _started(app, r, _body("Sample replay two", "2021-09-01", universe="NIFTY50", top=2, dividends="cash"))
        _started(app, r, _body(MARKUP, "2021-02-01"))
        st, ended = _ask(r, "POST", "/replay/api/trial/img-src-x-onerror-alert-1/end", None, {})
        assert st == 200 and ended["trial"]["ended"]
        st, out["trials"] = _ask(r, "GET", "/replay/api/trials")
        assert st == 200 and len(out["trials"]) == 3

        # the start jobs, in the order the engine numbers them
        gate = Gate()
        app, r = make(root / "jobs", gate=gate)
        out["create_done"] = _started(app, r, _body("Sample replay one", "2021-03-15"))          # job 1
        for name, start, key in (("Sample replay one", "2021-03-15", "create_failed"), ("Sample replay three", TODAY, "create_bad_start")):   # jobs 2 and 3
            st, j = _ask(r, "POST", "/replay/api/trials", None, _body(name, start))
            assert st == 202
            _wait(app.jobs[j["id"] - 1])
            st, out[key] = _ask(r, "GET", f"/replay/api/job/{j['id']}")
            assert st == 200 and out[key]["ok"] is False
        gate.arm()                                                                               # job 4: a step held in the screen
        st, j = _ask(r, "POST", "/replay/api/trial/sample-replay-one/step", None, {"by": "month"})
        assert st == 202 and gate.entered.wait(10)
        step = app.jobs[j["id"] - 1]
        st, out["create_refused"] = _ask(r, "POST", "/replay/api/trials", None, _body("Sample replay two", "2021-09-01"))   # refused: 202, ok false, not recorded
        assert st == 202 and out["create_refused"]["ok"] is False and out["create_refused"]["finished_at"] and len(app.jobs) == 4
        gate.let_go()
        _wait(step)
        assert step.ok, step.message
        st, body = _ask(r, "GET", "/replay/api/job/999")
        assert st == 404
        out["job_missing"] = _error(st, body)
        gate.arm()                                                                               # job 5, the id the refused attempt had: a real start held in the screen
        st, j = _ask(r, "POST", "/replay/api/trials", None, _body("Sample replay two", "2021-09-01"))
        assert st == 202 and gate.entered.wait(10) and j["id"] == out["create_refused"]["id"]
        held = app.jobs[j["id"] - 1]
        _wait_message(held, "Loading NIFTYMIDCAP150 membership and prices…")
        st, out["create_job"] = _ask(r, "GET", f"/replay/api/job/{j['id']}")
        assert st == 200 and out["create_job"]["ok"] is None and out["create_job"]["finished_at"] is None
        gate.let_go()
        _wait(held)
        assert held.ok, held.message
    return {k: out[k] for k in ("meta", "meta_ready", "trials_none", "trials", "trials_failed", "create_job", "create_done", "create_failed", "create_refused", "create_bad_start", "job_missing")}


# ======================= the open replay (stage 8a, task 4) ==========================================================================================================
"""`build_trial(root)` returns the contents of `tests/fixtures/next/replay-trial.json`: the snapshot of one replay at each state the engine can produce, the answers of a step and of
End, the deals summary of an ended replay, and two cuts of the server's own state. Every answer is taken through `ReplayApp.route` over the same fakes as the home.

The invented market of these builds: SAMPLE-C falls by almost half on 15 Jul 2026 (the agent's trailing stop sells it), and SAMPLE-E stops trading on 30 Jun 2026 (a holding of it is
suspended some weeks later). Replays start on 1 Jun 2026 (the engine's "today" is 9 Oct 2026), so what happened next is a few weeks long and the fixture stays small; `ended_long`
starts on 1 Sep 2025 and steps a year, so it spans more than 365 days.

  fresh                  just created: one race point, no summary, picks set
  stepped                two monthly steps, practice buys and a sell, a stop by the agent, a summary, one Claude entry from the fake client, a blind test read from a saved report
                         (the replay's name carries markup, the engine passing it through as text; so does Claude's summary, and SAMPLE-D's company name in the picks)
  stepped_suspended      a practice holding of SAMPLE-E more than 7 days after its last trade
  ended / end_answer     stepped, then ended: the Scorecard with graded Claude rows, and what happened next (`end_answer` is what POST end answers, `ended` what a later read answers)
  ended_offline          the same ended replay reopened by a second ReplayApp whose price source cannot be read: `next` is {error}
  ended_long             an ended replay of more than a year (the Scorecard's a-year figure shows)
  busy                   the snapshot read while a step holds the replay: 409 in the engine's words;  step_busy: the same words for a second step
  step_job / step_running / step_done / step_failed / step_refused / step_ended_refused   a step: the POST's answer, the job route's answer while it runs (the engine's own progress words),
                         when it is done, when the price load fails (nothing changed), the answer of a step refused because another job holds the engine's one exclusive slot (202, ok false,
                         not recorded), and a step on an ended replay (a job that fails, as the engine does it: the route itself answers 202)
  missing                the snapshot of a replay that does not exist (404)
  followed / followed_none / followed_not_ended   the deals summary of an ended replay, with priced deals from the fake fetcher, with none public, and asked for too early (400)
  state_running / state_halted   `App.snapshot()` cut to what the page reads (`now`, `halt`, `running_jobs`)
  order_buy / order_sell         the 200 answers of a practice order (a buy of 3 shares and the sale of them), `{ok: true, order}` with the broker's own order keys
  order_refused_suspended / order_refused_ended   a buy of a stock that stopped trading more than 7 days before the replay day (400), and an order on an ended replay (400)
  autostop_on / autostop_ended   turning auto-sell on (200) and on an ended replay (400)
  deals / deals_none / deals_unavailable / deals_failed   the replay day's disclosed deals (30 days, two followed investors, a purchase, a sale and a purchase that carries no price), no followed
                                 deal public, a deals feed that is not there (`available: false` with the engine's note), and a read that fails (500)
  lookup_price                   `lookup?ticker=SAMPLE-A&news=0` on the replay day, which the order box reads for the close under it. These keys are built after the others, in their own replays."""
from trading_agent import killswitch  # noqa: E402
from trading_agent.quiver import DisclosedTrade  # noqa: E402

CLIENT_SUMMARY = f"{MARKUP} The market is calm; the practice portfolio is mostly in stocks that have been rising."
FOLLOWED_INVESTOR = "SAMPLE INVESTOR ONE"           # a bulk deal names the investor in capitals; the engine matches the followed name without regard to case


def _trial_market(*, fail: str | None = None) -> FakeSource:
    """The home's market, with SAMPLE-C halving-ish on 15 Jul 2026 and SAMPLE-E ending on 30 Jun 2026. `fail`: a symbol whose price download fails with a network error (not a missing symbol)."""
    bars = {
        "^NSEI": _path(10_000, 0.0004), "MID150BEES": _path(100, 0.0005), "NIFTYBEES": _path(150, 0.0004),
        "SAMPLE-A": _path(100, 0.0012), "SAMPLE-B": _path(200, 0.0009), "SAMPLE-C": _path(300, 0.0006),
        "SAMPLE-D": _path(400, 0.0003), "SAMPLE-E": _path(500, -0.0002, end="2026-06-30"),
    }
    bars["SAMPLE-C"] = [({**b, "close": round(b["close"] * 0.55, 4), "adj_close": round(b["adj_close"] * 0.55, 4)} if b["date"] >= "2026-07-15" else b) for b in bars["SAMPLE-C"]]
    src = FakeSource(bars)
    if fail:
        inner = src.history

        def history(symbol: str, range_: str = "2y") -> list[dict[str, Any]]:
            if symbol.upper() == fail:
                raise OSError("the price download failed (fixture)")
            return inner(symbol, range_)
        src.history = history  # type: ignore[method-assign]
    return src


class _Offline:
    """A price source that cannot be read at all (a laptop with no connection): every call raises LookupError, the engine's word for "no history"."""

    def history(self, symbol: str, range_: str = "2y") -> list[dict[str, Any]]:
        raise LookupError(f"Yahoo returned no history for {symbol} (fixture: offline)")

    def dividends(self, symbol: str, range_: str = "10y") -> list[dict[str, Any]]:
        return []


class _Claude:
    """The fake Anthropic client: one forced tool call with a recommendation on SAMPLE-D that goes the way it said, and one on SAMPLE-E that does not."""

    def __init__(self) -> None:
        from types import SimpleNamespace
        self.messages = self
        self._ns = SimpleNamespace

    def create(self, **kw: Any) -> Any:
        return self._ns(model="claude-sample", content=[self._ns(type="tool_use", input={"summary": CLIENT_SUMMARY, "recommendations": [
            {"action": "buy", "ticker": "SAMPLE-D", "headline": "Steady rise", "rationale": "The price has risen on most days of the last months.", "confidence": "medium"},
            {"action": "sell", "ticker": "SAMPLE-A", "headline": "Stretched", "rationale": "It has run up faster than the market.", "confidence": "low"}]})])


class _Followed:
    """Bulk deals by the followed investor, public during the replays: what a fetch of NSE would return, as `(rows, complete)`."""

    def __init__(self, rows: list[DisclosedTrade]) -> None:
        self.rows = rows

    def fetch(self, kind: str, start: Any, end: Any) -> tuple[list[Any], bool]:
        return [t for t in self.rows if t.source == kind and start.isoformat() <= t.transaction_date <= end.isoformat()], True


def _bulk(day: str, ticker: str, who: str = FOLLOWED_INVESTOR) -> DisclosedTrade:
    return DisclosedTrade(source="bulk", investor=who, ticker=ticker, transaction="Purchase", transaction_date=day, report_date=day, size="35000 sh @ ₹1000.0", raw={"name": f"Sample Company {ticker[-1]}"})


def _post(r: ReplayApp, slug: str, action: str, body: dict[str, Any] | None = None) -> tuple[int, Any]:
    return _ask(r, "POST", f"/replay/api/trial/{slug}/{action}", None, body if body is not None else {})


def _stepped(app: App, r: ReplayApp, slug: str, by: str = "month") -> dict[str, Any]:
    st, j = _post(r, slug, "step", {"by": by})
    assert st == 202, (st, j)   # not `ok is None`: a short step can already be done when the answer is read, and nothing is taken from this answer
    job = app.jobs[j["id"] - 1]
    _wait(job)
    assert job.ok, job.message
    return json.loads(json.dumps(job.to_dict()))


def _snapshot(r: ReplayApp, slug: str) -> dict[str, Any]:
    st, snap = _ask(r, "GET", f"/replay/api/trial/{slug}")
    assert st == 200, (st, snap)
    return snap


def _universe_marked() -> FakeUniverse:
    u = _universe()
    u.current[3]["name"] = MARKUP    # SAMPLE-D's company name, as a hostile name would come from a list
    return u


def _build_stepped(root: Path, name: str, *, claude: bool, fetcher: Any = None) -> tuple[App, ReplayApp, str]:
    """A replay of two monthly steps with practice trades and, when `claude`, one ask."""
    app, r = make(root, key=KEY, source=_trial_market(), client=_Claude() if claude else None, fetcher=fetcher)
    r.universe_factory = lambda n: _universe_marked()
    slug = _started(app, r, _body(name, "2026-06-01"))["result"]["slug"]
    for body in ({"symbol": "SAMPLE-D", "side": "buy", "qty": 5}, {"symbol": "SAMPLE-B", "side": "buy", "notional": 20000}):
        st, o = _post(r, slug, "order", body)
        assert st == 200 and o["ok"] is True, (st, o)
    _stepped(app, r, slug)
    st, o = _post(r, slug, "order", {"symbol": "SAMPLE-D", "side": "sell", "qty": 5})
    assert st == 200
    if claude:
        st, entry = _post(r, slug, "ask", {})
        assert st == 200 and entry["hindsight"] is True, (st, entry)
    _stepped(app, r, slug)
    return app, r, slug


def _blind(root: Path) -> None:
    """A saved blind test of invented results, read by the page's snapshot (blind.latest_verdict)."""
    from trading_agent.replay import blind
    blind.save_report(root, {"run_at": "2026-12-14T10:00:00+05:30", "model": "claude-sample", "complete": True, "summary": {
        "verdict": "no sign that the company's name changed the answer", "cases": 12, "stance_flips": 1, "mean_abs_confidence_gap": 4.5, "net_flips": 0, "net_gap": 1.0,
        "noise_flips": 2, "mean_noise_gap": 5.0, "possible_hindsight": 0, "hindsight_signature_cases": 0, "scored_cases": 12}}, today="2026-12-14")


def _cut(app: App) -> dict[str, Any]:
    with mock.patch.object(App, "deals", lambda self: []), mock.patch.object(App, "holidays", None):
        snap = app.snapshot()
    return {"now": NOW.astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds"), "halt": snap["halt"], "running_jobs": snap["running_jobs"]}


def build_trial(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    with _World():
        # a replay just created
        app, r = make(root / "fresh", source=_trial_market())
        slug = _started(app, r, _body("Sample replay one", "2026-06-01"))["result"]["slug"]
        out["fresh"] = _snapshot(r, slug)
        st, body = _ask(r, "GET", "/replay/api/trial/no-such-replay")
        assert st == 404
        out["missing"] = _error(st, body)

        # stepped twice, with practice trades, a stop by the agent, an ask and a blind test
        _blind(root / "stepped")
        app, r, slug = _build_stepped(root / "stepped", MARKUP, claude=True)
        out["stepped"] = _snapshot(r, slug)
        st, body = _ask(r, "GET", f"/replay/api/trial/{slug}/deals-summary")
        assert st == 400
        out["followed_not_ended"] = _error(st, body)

        # a practice holding of a stock that stopped trading
        app, r = make(root / "suspended", source=_trial_market())
        slug = _started(app, r, _body("Sample replay one", "2026-06-01"))["result"]["slug"]
        _post(r, slug, "order", {"symbol": "SAMPLE-E", "side": "buy", "qty": 10})
        _stepped(app, r, slug)
        _stepped(app, r, slug)
        out["stepped_suspended"] = _snapshot(r, slug)

        # ended, and what following the followed investor's buys would have returned
        deals = _Followed([_bulk("2026-06-03", "SAMPLE-A"), _bulk("2026-06-10", "SAMPLE-B"), _bulk("2026-06-12", "SAMPLE-B"), _bulk("2026-06-15", "SAMPLE-C", "SAMPLE INVESTOR TWO")])
        app, r, slug = _build_stepped(root / "ended", "Sample replay two", claude=True, fetcher=deals)
        st, out["end_answer"] = _post(r, slug, "end")
        assert st == 200 and out["end_answer"]["trial"]["ended"]
        out["ended"] = _snapshot(r, slug)
        assert out["ended"]["scorecard"] == out["end_answer"]["scorecard"] and out["ended"]["next"] and "error" not in out["ended"]["next"]
        st, out["followed"] = _ask(r, "GET", f"/replay/api/trial/{slug}/deals-summary")
        assert st == 200 and out["followed"]["priced"] >= 1, out["followed"]
        st, out["step_ended_job"] = _post(r, slug, "step", {"by": "week"})
        assert st == 202
        _wait(app.jobs[out["step_ended_job"]["id"] - 1])
        st, out["step_ended_refused"] = _ask(r, "GET", f"/replay/api/job/{out['step_ended_job']['id']}")
        assert out["step_ended_refused"]["ok"] is False and out["step_ended_refused"]["message"] == "this replay has ended; it is read-only"
        del out["step_ended_job"]
        app2, r2 = make(root / "ended", key=KEY, source=_Offline())
        out["ended_offline"] = _snapshot(r2, slug)
        assert out["ended_offline"]["next"]["error"].startswith("What happened next needs price data that could not be loaded")

        app, r, slug = _build_stepped(root / "ended-none", "Sample replay two", claude=False, fetcher=_Followed([]))
        _post(r, slug, "end")
        st, out["followed_none"] = _ask(r, "GET", f"/replay/api/trial/{slug}/deals-summary")
        assert st == 200 and out["followed_none"]["deals"] == 0

        # more than a year
        app, r = make(root / "long", source=_trial_market())
        slug = _started(app, r, _body("Sample replay three", "2025-09-01"))["result"]["slug"]
        _post(r, slug, "order", {"symbol": "SAMPLE-A", "side": "buy", "qty": 20})
        _stepped(app, r, slug, "year")
        _post(r, slug, "end")
        out["ended_long"] = _snapshot(r, slug)

        # a step, held part-way
        gate = Gate()
        app, r = make(root / "steps", gate=gate, source=_trial_market())
        slug = _started(app, r, _body("Sample replay one", "2026-06-01"))["result"]["slug"]      # job 1
        gate.arm()
        # The 202 answer is the job as it was made. The job's thread starts at once and writes progress words, so what the answer holds would depend on thread timing; the
        # thread is therefore held (an Event, set after the answer is taken) before it runs anything, and the answer is always the job just made: message "", ok null.
        begin = threading.Event()
        real_run = app.run_background
        app.run_background = lambda kind, fn: real_run(kind, lambda job: (begin.wait(20), fn(job))[1])   # type: ignore[method-assign]
        try:
            st, out["step_job"] = _post(r, slug, "step", {"by": "month"})                        # job 2
        finally:
            del app.run_background    # the class's own method again
        begin.set()
        assert st == 202 and out["step_job"]["ok"] is None and out["step_job"]["message"] == "" and gate.entered.wait(10)
        step = app.jobs[out["step_job"]["id"] - 1]
        _wait_message(step, "rebalancing the agent on 2026-07-01")
        st, out["step_running"] = _ask(r, "GET", f"/replay/api/job/{step.id}")
        st, body = _ask(r, "GET", f"/replay/api/trial/{slug}")
        assert st == 409
        out["busy"] = _error(st, body)
        st, body = _post(r, slug, "step", {"by": "week"})
        assert st == 409 and body["error"] == out["busy"]["__error"]["message"]
        out["step_busy"] = _error(st, body)
        gate.let_go()
        _wait(step)
        st, out["step_done"] = _ask(r, "GET", f"/replay/api/job/{step.id}")
        assert out["step_done"]["ok"] is True and out["step_done"]["result"]["to"] == "2026-07-01"
        _stepped(app, r, slug)                                                                   # to 2026-08-01; the next step crosses the August rebalance
        gate.arm()
        st, j = _post(r, slug, "step", {"by": "month"})
        assert st == 202 and gate.entered.wait(10)
        held = app.jobs[j["id"] - 1]
        _wait_message(held, "rebalancing the agent on 2026-08-03")
        out["state_running"] = _cut(app)
        assert [x["kind"] for x in out["state_running"]["running_jobs"]] == ["replay_step"]
        gate.let_go()
        _wait(held)
        # a start held in the screen takes the engine's one exclusive slot: a step is refused (202, ok false, not recorded)
        gate.arm()
        st, c = _ask(r, "POST", "/replay/api/trials", None, _body("Sample replay two", "2026-06-01"))
        assert st == 202 and gate.entered.wait(10)
        created = app.jobs[c["id"] - 1]
        n_jobs = len(app.jobs)
        st, out["step_refused"] = _post(r, slug, "step", {"by": "week"})
        assert st == 202 and out["step_refused"]["ok"] is False and out["step_refused"]["finished_at"] and len(app.jobs) == n_jobs
        gate.let_go()
        _wait(created)

        # a step whose price download fails: nothing changes
        app, r = make(root / "steps", source=_trial_market(fail="SAMPLE-B"), tolerant=True)
        st, j = _post(r, slug, "step", {"by": "week"})
        assert st == 202
        _wait(app.jobs[j["id"] - 1])
        st, out["step_failed"] = _ask(r, "GET", f"/replay/api/job/{j['id']}")
        assert out["step_failed"]["ok"] is False, out["step_failed"]

        # the server's state with the kill switch engaged
        app, r = make(root / "halted")
        killswitch.engage(app.settings, by="sample", now=NOW - timedelta(minutes=5))
        out["state_halted"] = _cut(app)
        assert out["state_halted"]["halt"] and out["state_halted"]["running_jobs"] == []
        out.update(_build_desk(root))
    return out


def _deal(day: str, ticker: str, who: str, transaction: str, size: str) -> DisclosedTrade:
    return DisclosedTrade(source="bulk", investor=who, ticker=ticker, transaction=transaction, transaction_date=day, report_date=day, size=size, raw={"name": f"Sample Company {ticker[-1]}"})


def _build_desk(root: Path) -> dict[str, Any]:
    """The practice desk's answers (task 5), each from the real router over the same fakes, in replays of their own so the snapshots above are not touched."""
    out: dict[str, Any] = {}
    deals = _Followed([_deal("2026-07-06", "SAMPLE-A", FOLLOWED_INVESTOR, "Purchase", "35000 sh @ ₹1000.0"),
                       _deal("2026-07-14", "SAMPLE-B", "SAMPLE INVESTOR TWO", "Sale", "12000 sh @ ₹2000.0"),
                       _deal("2026-07-20", "SAMPLE-C", FOLLOWED_INVESTOR, "Purchase", "9000 sh")])
    app, r = make(root / "desk", key=KEY, source=_trial_market(), fetcher=deals)
    slug = _started(app, r, _body("Sample replay one", "2026-06-01"))["result"]["slug"]
    _stepped(app, r, slug)
    _stepped(app, r, slug)
    st, out["order_buy"] = _post(r, slug, "order", {"symbol": "SAMPLE-A", "side": "buy", "qty": 3})
    assert st == 200 and out["order_buy"]["ok"] is True
    st, out["order_sell"] = _post(r, slug, "order", {"symbol": "SAMPLE-A", "side": "sell", "qty": 3})
    assert st == 200 and out["order_sell"]["ok"] is True
    st, out["autostop_on"] = _post(r, slug, "auto-stop", {"on": True})
    assert st == 200
    st, out["deals"] = _ask(r, "GET", f"/replay/api/trial/{slug}/deals", {"days": "30"})
    assert st == 200 and len(out["deals"]["deals"]) == 3
    st, out["lookup_price"] = _ask(r, "GET", f"/replay/api/trial/{slug}/lookup", {"ticker": "SAMPLE-A", "news": "0"})
    assert st == 200 and out["lookup_price"]["price"] is not None
    _post(r, slug, "end")
    st, body = _post(r, slug, "order", {"symbol": "SAMPLE-A", "side": "buy", "qty": 1})
    assert st == 400
    out["order_refused_ended"] = _error(st, body)
    st, body = _post(r, slug, "auto-stop", {"on": True})
    assert st == 400
    out["autostop_ended"] = _error(st, body)

    # a stock that stopped trading: a buy of it is refused in the engine's words
    app, r = make(root / "desk-suspended", source=_trial_market())
    slug = _started(app, r, _body("Sample replay one", "2026-06-01"))["result"]["slug"]
    _stepped(app, r, slug)
    _stepped(app, r, slug)
    st, body = _post(r, slug, "order", {"symbol": "SAMPLE-E", "side": "buy", "qty": 1})
    assert st == 400
    out["order_refused_suspended"] = _error(st, body)

    # no followed deal public, no deals feed at all, and a read that fails
    app, r = make(root / "desk-none", source=_trial_market(), fetcher=_Followed([]))
    slug = _started(app, r, _body("Sample replay one", "2026-06-01"))["result"]["slug"]
    _stepped(app, r, slug)
    st, out["deals_none"] = _ask(r, "GET", f"/replay/api/trial/{slug}/deals", {"days": "30"})
    assert st == 200 and out["deals_none"]["deals"] == []
    r.deal_feed.fetcher = None
    st, out["deals_unavailable"] = _ask(r, "GET", f"/replay/api/trial/{slug}/deals", {"days": "30"})
    assert st == 200 and out["deals_unavailable"]["available"] is False
    with mock.patch.object(ReplayApp, "_deal_rows", lambda self, day, days, ticker: (_ for _ in ()).throw(OSError("the deals could not be read (fixture)"))):
        st, body = _ask(r, "GET", f"/replay/api/trial/{slug}/deals", {"days": "30"})
    assert st == 500
    out["deals_failed"] = _error(st, body)
    return out


# ======================= look-up, position size, trade cost, the two tools and Claude's earlier answers (stage 8a, task 6) ===============================================
"""`build_tools(root)` returns the contents of `tests/fixtures/next/replay-tools.json`: each answer the page reads for the look-up, position size, trade cost, the two research tools and Claude's
earlier answers, taken from the real router over the same fakes, in replays of their own (after everything above), so no snapshot of the other fixtures changes. The market is the open replay's
(`_trial_market`) with SAMPLE-F, which lists on 1 Sep 2026, a month after the replay day.

  lookup / lookup_unlisted / lookup_bad    `lookup?ticker=SAMPLE-A&news=0` for a stock held in the replay (`position` set), for SAMPLE-F before its listing (the engine's clocked words in
                                           `momentum_summary`, an empty `history`, no price), and for text that is not a ticker (400, `check_ticker`'s words)
  news / news_error                        `news?ticker=SAMPLE-A`: three announcements from the fake NSE client (one with a file under https://example.invalid/, one whose file is a javascript: address,
                                           one that carries markup), and a client that fails (the engine's words in `announcements_error`)
  deals_stock                              `deals?days=90&ticker=SAMPLE-A`: every investor's deals in the one stock that were public on the replay day
  size / size_warning / size_zero / size_bad   `size`: a share count, a stock that stopped trading (the engine's warning), a limit too small for one share (`qty` 0 with the engine's basis; its `reason` key exists only for a replay with no equity, which a replay cannot reach), and a risk of 0 (400)
  cost / cost_bad                          `cost?amount=25000`, and an amount of 0 (400)
  tool_job / tool_busy / tool_step_busy / tool_done_signal / tool_done_factor / tool_refused / tools / tools_none
                                           a tool's 202 answer (its thread held until the answer is taken, so it never depends on timing), a look-up while it runs (409, the engine's words), the
                                           two finished jobs, a tool while a step holds the replay (409), a tool refused because a start holds the engine's one exclusive slot (202, ok false, not recorded), the stored results of the replay day
                                           and none
  claude_none / claude_two / blind_partial   snapshots: no earlier answer and no key, two earlier answers (one per replay day) with a complete blind test, and an interrupted blind test
  ask_answer / ask_snapshot                  POST ask with the stock SAMPLE-A through the real `claude.ask` and the fake client (the entry: date, summary, recommendations, model, hindsight), and the replay read after it
                                             (one earlier answer, `claude_presses` 1)
  ask_no_key / ask_ended / ask_busy          the route's refusals: no key (403), the replay has ended (400), a step holds the replay (409)"""
ANNOUNCEMENTS = [
    {"id": "1", "symbol": "SAMPLE-A", "company": "Sample Company A", "at": "2026-07-20 10:15:00", "category": "Board Meeting", "text": "Sample Company A will meet to consider the results.", "file": "https://example.invalid/files/a1.pdf"},
    {"id": "2", "symbol": "SAMPLE-A", "company": "Sample Company A", "at": "2026-07-22 11:00:00", "category": "Outcome of Board Meeting", "text": "Results approved. See the attachment.", "file": "javascript:alert(1)"},
    {"id": "3", "symbol": "SAMPLE-A", "company": "Sample Company A", "at": "2026-07-25 09:30:00", "category": MARKUP, "text": f"{MARKUP} A change in the board.", "file": ""},
]


class _NewsRows:
    def __init__(self, rows: list[dict[str, Any]] | None = None, error: str | None = None) -> None:
        self.rows, self.error = rows or [], error

    def announcement_history(self, symbol: str) -> list[dict[str, Any]]:
        if self.error:
            raise OSError(self.error)
        return [dict(r) for r in self.rows]


def _tools_market() -> FakeSource:
    src = _trial_market()
    src.bars["SAMPLE-F"] = _path(60, 0.001, start="2026-09-01")
    return src


def _tools_app(root: Path, **kw: Any) -> tuple[App, ReplayApp, str]:
    from tests.next_research_answers import _names as names
    app, r = make(root, source=_tools_market(), **kw)
    app._names = names()
    slug = _started(app, r, _body("Sample replay one", "2026-06-01"))["result"]["slug"]
    return app, r, slug


def build_tools(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    deals = _Followed([_deal("2026-07-06", "SAMPLE-A", FOLLOWED_INVESTOR, "Purchase", "35000 sh @ ₹1000.0"), _deal("2026-07-14", "SAMPLE-A", "SAMPLE INVESTOR TWO", "Sale", "12000 sh @ ₹2000.0"),
                       _deal("2026-07-21", "SAMPLE-A", "SAMPLE INVESTOR THREE", "Purchase", "9000 sh")])
    with _World():
        # the look-up, the news, the deals in one stock, position size and trade cost: a replay of two steps that holds SAMPLE-A and reaches 1 Aug 2026
        app, r, slug = _tools_app(root / "reads", fetcher=deals)
        _post(r, slug, "order", {"symbol": "SAMPLE-A", "side": "buy", "qty": 10})
        _stepped(app, r, slug)
        _stepped(app, r, slug)
        q = f"/replay/api/trial/{slug}"
        st, out["lookup"] = _ask(r, "GET", f"{q}/lookup", {"ticker": "SAMPLE-A", "news": "0"})
        assert st == 200 and out["lookup"]["position"] and out["lookup"]["announcements_pending"] is True and out["lookup"]["history"]
        st, out["lookup_unlisted"] = _ask(r, "GET", f"{q}/lookup", {"ticker": "SAMPLE-F", "news": "0"})
        assert st == 200 and out["lookup_unlisted"]["history"] == [] and out["lookup_unlisted"]["price"] is None and out["lookup_unlisted"]["momentum_summary"]
        st, body = _ask(r, "GET", f"{q}/lookup", {"ticker": "bad one!", "news": "0"})
        assert st == 400
        out["lookup_bad"] = _error(st, body)
        r.news_client = _NewsRows(ANNOUNCEMENTS)
        st, out["news"] = _ask(r, "GET", f"{q}/news", {"ticker": "SAMPLE-A"})
        assert st == 200 and len(out["news"]["announcements"]) == 3
        r.news_client = _NewsRows(error="NSE did not answer (fixture)")
        st, out["news_error"] = _ask(r, "GET", f"{q}/news", {"ticker": "SAMPLE-A"})
        assert st == 200 and out["news_error"]["announcements"] == [] and out["news_error"]["announcements_error"]
        st, out["deals_stock"] = _ask(r, "GET", f"{q}/deals", {"days": "90", "ticker": "SAMPLE-A"})
        assert st == 200 and len(out["deals_stock"]["deals"]) == 3 and out["deals_stock"]["ticker"] == "SAMPLE-A"
        st, out["size"] = _ask(r, "GET", f"{q}/size", {"ticker": "SAMPLE-B", "risk_pct": "1", "max_pct": "10"})
        assert st == 200 and out["size"]["qty"] > 0 and out["size"]["name_today"] == "Sample Company B" and out["size"]["round_trip_cost"]
        st, out["size_warning"] = _ask(r, "GET", f"{q}/size", {"ticker": "SAMPLE-E", "risk_pct": "1", "max_pct": "10"})
        assert st == 200 and out["size_warning"]["warning"]
        st, out["size_zero"] = _ask(r, "GET", f"{q}/size", {"ticker": "SAMPLE-D", "risk_pct": "1", "max_pct": "0.1"})
        assert st == 200 and out["size_zero"]["qty"] == 0 and out["size_zero"]["basis"] and "reason" not in out["size_zero"]
        st, body = _ask(r, "GET", f"{q}/size", {"ticker": "SAMPLE-B", "risk_pct": "0", "max_pct": "10"})
        assert st == 400
        out["size_bad"] = _error(st, body)
        st, out["cost"] = _ask(r, "GET", f"{q}/cost", {"amount": "25000"})
        assert st == 200 and out["cost"]["total_bps"] > 0
        st, body = _ask(r, "GET", f"{q}/cost", {"amount": "0"})
        assert st == 400
        out["cost_bad"] = _error(st, body)

        # the two tools: a replay on the same day as the look-ups above (1 Aug 2026); a tool's thread is held until its 202 answer is taken
        gate = Gate()
        app, r, slug = _tools_app(root / "tools", gate=gate)
        _stepped(app, r, slug)
        _stepped(app, r, slug)
        q = f"/replay/api/trial/{slug}"
        st, out["tools_none"] = _ask(r, "GET", f"{q}/tools")
        assert st == 200 and out["tools_none"] == {}
        begin = threading.Event()
        real_run = app.run_background
        app.run_background = lambda kind, fn: real_run(kind, lambda job: (begin.wait(20), fn(job))[1])   # type: ignore[method-assign]
        try:
            st, out["tool_job"] = _post(r, slug, "tool", {"kind": "signal_lab", "years": 3})
        finally:
            del app.run_background
        assert st == 202 and out["tool_job"]["kind"] == "replay_tool" and out["tool_job"]["ok"] is None and out["tool_job"]["message"] == ""
        st, body = _ask(r, "GET", f"{q}/lookup", {"ticker": "SAMPLE-A", "news": "0"})   # the tool holds the replay's lock for as long as it runs
        assert st == 409
        out["tool_busy"] = _error(st, body)
        begin.set()
        job = app.jobs[out["tool_job"]["id"] - 1]
        _wait(job)
        assert job.ok, job.message
        st, out["tool_done_signal"] = _ask(r, "GET", f"/replay/api/job/{job.id}")
        assert st == 200 and out["tool_done_signal"]["ok"] is True
        st, j = _post(r, slug, "tool", {"kind": "factor_backtest", "years": 3})
        assert st == 202
        _wait(app.jobs[j["id"] - 1])
        st, out["tool_done_factor"] = _ask(r, "GET", f"/replay/api/job/{j['id']}")
        assert out["tool_done_factor"]["ok"] is True, out["tool_done_factor"]
        st, out["tools"] = _ask(r, "GET", f"{q}/tools")
        assert st == 200 and set(out["tools"]) == {"signal_lab", "factor_backtest"} and all(v["date"] == out["lookup"]["today"] for v in out["tools"].values())
        gate.arm()                                                      # a replay step holds the replay: a tool for it answers 409 in the engine's words
        st, j = _post(r, slug, "step", {"by": "month"})
        assert st == 202 and gate.entered.wait(10)
        held = app.jobs[j["id"] - 1]
        st, body = _post(r, slug, "tool", {"kind": "signal_lab", "years": 3})
        assert st == 409
        out["tool_step_busy"] = _error(st, body)
        gate.let_go()
        _wait(held)
        assert held.ok, held.message
        gate.arm()                                                      # a start held in the screen takes the engine's one exclusive slot: a tool is refused (202, ok false, not recorded)
        st, c = _ask(r, "POST", "/replay/api/trials", None, _body("Sample replay two", "2026-06-01"))
        assert st == 202 and gate.entered.wait(10)
        created = app.jobs[c["id"] - 1]
        n_jobs = len(app.jobs)
        st, out["tool_refused"] = _post(r, slug, "tool", {"kind": "signal_lab", "years": 3})
        assert st == 202 and out["tool_refused"]["ok"] is False and out["tool_refused"]["finished_at"] and len(app.jobs) == n_jobs
        gate.let_go()
        _wait(created)

        # Claude's earlier answers: none (no key), two (one on each of two replay days) with a complete blind test, and an interrupted blind test
        app, r, slug = _tools_app(root / "claude-none")
        out["claude_none"] = _snapshot(r, slug)
        assert out["claude_none"]["claude"] == [] and out["claude_none"]["claude_ready"] is False and out["claude_none"]["blind_test"] is None
        _blind(root / "claude-two")
        app, r, slug = _tools_app(root / "claude-two", key=KEY, client=_Claude())
        _stepped(app, r, slug)
        for _ in range(2):
            st, entry = _post(r, slug, "ask", {})
            assert st == 200 and entry["hindsight"] is True, (st, entry)
            _stepped(app, r, slug)
        out["claude_two"] = _snapshot(r, slug)
        assert len(out["claude_two"]["claude"]) == 2 and out["claude_two"]["claude_presses"] == 2 and out["claude_two"]["blind_test"]["partial"] is False
        from trading_agent.replay import blind
        blind.save_report(root / "claude-partial", {"run_at": "2026-12-14T10:00:00+05:30", "model": "claude-sample", "complete": False, "planned": [{}, {}, {}, {}, {}], "summary": {
            "verdict": "no sign that the company's name changed the answer", "cases": 2, "stance_flips": 0, "mean_abs_confidence_gap": 0.0, "net_flips": 0, "net_gap": 0.0,
            "noise_flips": 1, "mean_noise_gap": 2.0, "possible_hindsight": 0, "hindsight_signature_cases": 0, "scored_cases": 2}}, today="2026-12-14")
        app, r, slug = _tools_app(root / "claude-partial", key=KEY, client=_Claude())
        out["blind_partial"] = _snapshot(r, slug)
        assert out["blind_partial"]["blind_test"]["partial"] is True and "(partial, 2 of 5 cases)" in out["blind_partial"]["blind_test"]["verdict"]

        # Ask Claude (task 7): one paid call, through the real `claude.ask` with the fake client; every refusal the route has for it
        app, r, slug = _tools_app(root / "ask", key=KEY, client=_Claude())
        _stepped(app, r, slug)
        st, out["ask_answer"] = _post(r, slug, "ask", {"ticker": "SAMPLE-A"})
        assert st == 200 and out["ask_answer"]["hindsight"] is True and out["ask_answer"]["date"] == "2026-07-01" and out["ask_answer"]["recommendations"], (st, out["ask_answer"])
        st, out["ask_snapshot"] = _ask(r, "GET", f"/replay/api/trial/{slug}")
        assert st == 200 and out["ask_snapshot"]["claude"] == [out["ask_answer"]] and out["ask_snapshot"]["claude_presses"] == 1
        st, body = _post(r, slug, "end", {})
        assert st == 200
        st, body = _post(r, slug, "ask", {})
        assert st == 400
        out["ask_ended"] = _error(st, body)
        app, r, slug = _tools_app(root / "ask-nokey")
        st, body = _post(r, slug, "ask", {})
        assert st == 403
        out["ask_no_key"] = _error(st, body)
        gate = Gate()
        app, r, slug = _tools_app(root / "ask-busy", key=KEY, client=_Claude(), gate=gate)
        gate.arm()                                                      # a replay step holds the replay: an ask for it answers 409 in the engine's words
        st, j = _post(r, slug, "step", {"by": "month"})
        assert st == 202 and gate.entered.wait(10)
        st, body = _post(r, slug, "ask", {"ticker": "SAMPLE-A"})
        assert st == 409
        out["ask_busy"] = _error(st, body)
        gate.let_go()
        _wait(app.jobs[j["id"] - 1])
        assert out["ask_busy"]["__error"]["message"].startswith("A step is running")
    return out
