"""The research services and the AI research page (stage 6) through a Node harness: fakes for the network, no browser, no DOM.
The fixture `tests/fixtures/next/research.json` is rebuilt here from the engine's own code and compared to the last digit."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent
FIXTURE = HERE / "fixtures" / "next" / "research.json"
NEXT = HERE.parent / "trading_agent" / "ui" / "next"


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_research_services_and_page_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_research_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 40


def _fx():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_research_fixture_is_what_the_engine_builds(tmp_path):
    """The saved file is rebuilt from App.snapshot over a state file written by State, and score_recommendations over invented bars, to the last digit."""
    from tests import next_research_answers as built
    want = built.build(tmp_path)["research"]
    assert _fx() == json.loads(json.dumps(want))


def test_research_fixture_shapes_are_the_engines_shapes(tmp_path):
    from trading_agent.quiver import DisclosedTrade
    from trading_agent.scorecard import HORIZONS, score_recommendations
    fx = _fx()
    st = fx["state"]
    assert set(st) == {"now", "page", "settings", "connections", "halt", "deals", "recommendations", "runs"} and st["page"] == "live" and st["halt"] is None
    assert set(st["deals"][0]) == (set(DisclosedTrade("a", "b", "c", "d", "e", "f", "g", {}).to_dict()) - {"raw"}) | {"status", "client_type", "who"}
    # the recommendation record is built inline by the agent's send_recommendation tool; `at` is added by State.record_recommendation, `index` and `dismissed` by the dashboard
    base = {"at", "action", "ticker", "headline", "rationale", "confidence", "suggested_notional_usd", "currency", "investor", "index"}
    assert all(set(r) in (base, base | {"dismissed"}) for r in st["recommendations"])
    assert [r["index"] for r in st["recommendations"]] == sorted((r["index"] for r in st["recommendations"]), reverse=True)   # newest first
    assert sum(1 for r in st["recommendations"] if r.get("dismissed")) == 1
    assert {r["action"] for r in st["recommendations"]} == {"buy", "sell", "watch", "hold"} and any(r["ticker"] == "PORTFOLIO" for r in st["recommendations"])
    assert any("<img" in r["rationale"] for r in st["recommendations"])
    assert any("<i>" in d["size"] for d in st["deals"]) and any("<i>" in str(r.get("model")) for r in st["runs"]) and any("<script>" in str(r["error"]) for r in fx["scorecard"]["rows"])   # hostile engine text in a deal, a run and an error
    early = [d for d in st["deals"] if d["transaction_date"] < "2026-09-01" and d["ticker"] == "SAMPLE-A"]
    assert early and any(d["transaction_date"] > "2026-09-05" and d["ticker"] == "SAMPLE-A" for d in st["deals"])   # a deal before the first SAMPLE-A call and some after
    assert [r["at"] for r in st["runs"]] == sorted((r["at"] for r in st["runs"]), reverse=True)   # newest first
    shapes = {frozenset(k for k in r if k != "at") for r in st["runs"]}
    full = frozenset({"new_trades", "recommendations", "orders", "model", "refusal", "fallback_used", "stop", "usage"})
    assert shapes == {frozenset({"new_trades", "baseline"}), frozenset({"new_trades", "skipped"}), frozenset({"new_trades", "dry_run"}), full}
    assert {r["stop"] for r in st["runs"] if "stop" in r} == {"end_turn", "refusal", "step_limit", "max_tokens"}
    assert any(r["usage"]["cost_usd"] is None for r in st["runs"] if "usage" in r) and any(isinstance(r["usage"]["cost_usd"], float) for r in st["runs"] if "usage" in r)   # an unknown model has no cost, a priced one has
    assert all(set(r["usage"]) == {"requests", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_usd"} for r in st["runs"] if "usage" in r)
    assert fx["approvals"] == {"on": False}
    # the scorecard: the engine's own key sets, tried on one invented recommendation
    class Bars:
        def history(self, sym, rng):
            return [{"date": f"2026-01-{d:02d}", "close": 100.0 + d, "adj_close": 100.0 + d, "volume": 1} for d in range(1, 29)]
    probe = score_recommendations([{"at": "2026-01-01T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-A", "confidence": "low", "headline": "h", "investor": ""}], Bars(), horizons=HORIZONS)
    sc = fx["scorecard"]
    assert set(sc) == {"summary", "rows"} and set(sc["summary"]) == set(probe["summary"]) - {"by_benchmark"} | {"by_benchmark"}
    keys = set(probe["rows"][0]) | {"benchmark_note"}
    assert all(set(r) <= keys and set(probe["rows"][0]) - {"error", "benchmark_note"} <= set(r) | {"cost", "entry_date", "entry_price"} for r in sc["rows"] if not r["error"] or r["returns"])
    assert set(sc["summary"]["horizons"]) == set(HORIZONS) and sc["summary"]["per_universe"] is True and sc["summary"]["benchmark"] == "own index fund"
    by = sc["summary"]["by_action"]
    assert set(by) == {"buy", "sell", "watch", "hold"} and all(set(h) == {"5", "20", "60"} for h in by.values())
    assert all(set(v) >= {"n", "mean_excess", "median_excess"} for h in by.values() for v in h.values())
    assert all("hit_rate" not in v for a in ("watch", "hold") for v in by[a].values())   # watch and hold are reported, not scored
    # the states the track record must show
    rows = {(r["ticker"], r["action"], r["at"][:10]): r for r in sc["rows"]}
    below = rows[("SAMPLE-B", "buy", "2026-11-10")]
    assert below["returns"]["20"] > 0 and below["excess"]["20"] > 0 and below["correct"]["20"] is False and below["correct"]["60"] is None   # beat its index, not its cost: wrong
    assert rows[("SAMPLE-A", "buy", "2026-09-01")]["correct"] == {"5": True, "20": True, "60": True}
    assert rows[("SAMPLE-C", "sell", "2026-09-03")]["correct"]["20"] is True and rows[("SAMPLE-C", "sell", "2026-09-03")]["excess"]["20"] < 0
    assert all(v is None for v in rows[("SAMPLE-D", "watch", "2026-09-04")]["correct"].values())
    assert rows[("SAMPLE-E", "buy", "2026-12-10")]["error"] is None and all(v is None for v in rows[("SAMPLE-E", "buy", "2026-12-10")]["excess"].values())   # too recent
    assert rows[("SAMPLE-F", "buy", "2026-09-10")]["error"].startswith("RuntimeError: ")                                                                     # its history raised
    assert rows[("SAMPLE-C", "sell", "2026-12-14")]["error"] == "no trading day after the recommendation yet"
    import inspect
    import re
    assert "no trading day after the recommendation yet" in inspect.getsource(score_recommendations)   # the engine's own words, which the page reads as "too recent"
    assert re.search(r'TOO_RECENT_ERROR = "no trading day after the recommendation yet"', (NEXT / "pages" / "research-model.js").read_text(encoding="utf-8"))
    assert 'PORTFOLIO' in (NEXT.parent.parent / "agent.py").read_text(encoding="utf-8") and "offer_for_recommendation" in (NEXT.parent.parent / "agent.py").read_text(encoding="utf-8")
    assert not any(r["ticker"] == "PORTFOLIO" for r in sc["rows"])   # a general note is not scored
    assert fx["scorecard_empty"]["rows"] == [] and fx["scorecard_empty"]["summary"]["recommendations"] == 0 and fx["state_empty"]["recommendations"] == [] and fx["state_empty"]["runs"] == []


def test_the_builder_never_builds_a_groww_broker_or_reads_the_network(tmp_path, monkeypatch):
    """A guard on the builder itself: any attempt to open a socket or to make a Groww broker fails the build."""
    import socket

    def refuse(*a, **k):
        raise AssertionError("the research builder reached for the network")
    monkeypatch.setattr(socket.socket, "connect", refuse)
    from trading_agent import runner
    monkeypatch.setattr(runner, "make_broker", lambda *a, **k: (_ for _ in ()).throw(AssertionError("the research builder made a broker")))
    from tests import next_research_answers as built
    assert built.build(tmp_path / "again")["research"]["approvals"] == {"on": False}
    src = (HERE / "next_research_answers.py").read_text(encoding="utf-8")
    assert not re.search(r"""broker\s*=\s*["']groww|make_broker|build_deps""", src)


def test_the_page_reads_only_and_stays_within_its_files():
    page = (NEXT / "pages" / "research.js").read_text(encoding="utf-8")
    model = (NEXT / "pages" / "research-model.js").read_text(encoding="utf-8")
    perm = (NEXT / "pages" / "permission.js").read_text(encoding="utf-8")
    for name, text in (("research.js", page), ("research-model.js", model), ("permission.js", perm)):
        code = "\n".join(line.split("//")[0] for line in text.splitlines())
        for banned in (".post(", "fetch(", "XMLHttpRequest", "localStorage", "sessionStorage", "document.cookie", "eval(", "new Function", "/api/", "Paper trading only"):
            assert banned not in code, f"{name} holds {banned!r}"
    assert "Execute" not in page and "Buy now" not in page and "Paper buy" not in page
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert html.index("pages/permission.js") < html.index("pages/overview-model.js") < html.index("pages/research-model.js") < html.index("pages/research.js")
