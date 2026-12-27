"""Stage 9, the old dashboard (trading_agent/ui/index.html) until stage 10: the smallest change that lets it use the new server
rules. Source checks and a Node run of its small helpers (no browser here; the browser check is tools/old_page_stage9_check.py).
The typed words (REAL, OFF, RAISE) are never pre-filled or kept; the server compares them, the page only sends what was typed."""
import hashlib
import shutil
import subprocess
from pathlib import Path

import pytest

from .test_ui import server  # noqa: F401  (fixture)

HERE = Path(__file__).resolve().parent
HTML = (HERE.parent / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")


def test_the_off_box_is_labelled_hidden_until_asked_and_there_is_one():
    assert HTML.count('id="f-off-word"') == 1 and HTML.count('id="off-field"') == 1
    assert '<div class="field" id="off-field" hidden><label for="f-off-word">Type OFF to switch a safeguard off</label>' in HTML
    assert 'id="f-off-word" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"' in HTML
    assert 'id="f-off-word" type="text" value' not in HTML and 'id="f-off-word" value' not in HTML     # never pre-filled


def test_the_box_is_cleared_and_hidden_each_time_the_dialog_opens_and_when_it_closes():
    assert '$("f-off-word").value = ""; $("off-field").hidden = true;' in HTML
    assert '$("dlg").addEventListener("close", () => { $("f-off-word").value = ""; $("m-real-word").value = ""; });' in HTML


def test_the_word_is_sent_only_when_typed_and_exactly_as_typed():
    assert 'if($("f-off-word").value) body.confirm_off = $("f-off-word").value;' in HTML
    assert HTML.count("confirm_off") == 1
    assert "f-off-word\").value.trim" not in HTML and "toUpperCase" not in HTML.split("confirm_off")[1][:80]


def test_the_box_appears_when_the_server_says_which_word_and_the_page_uses_the_engines_own_word():
    from trading_agent import ui
    assert ui.OFF_WORD == "OFF" and 'askedWord(e) === "OFF"' in HTML and "askForOffWord(e.message)" in HTML
    assert '$("off-field").hidden = false;' in HTML and '$("f-off-word").focus()' in HTML
    assert "e.data.needs_word" in HTML


def test_a_save_refused_because_trading_is_stopped_says_so_in_the_dialog_not_only_in_a_toast():
    from trading_agent import killswitch
    sentence = killswitch.reason(Path("/nonexistent"), "x")
    assert sentence is None                     # no file: not stopped. The page's prefix must be the start of the real sentence:
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / killswitch.FILE).write_text('{"at": null, "by": "t"}')
        assert killswitch.reason(Path(d), "switch off the price-band filter").startswith("HALT is set")
    assert 'startsWith("HALT is set")' in HTML and 'id="set-stop-note" role="alert" hidden' in HTML
    assert '$("set-stop-note").textContent = stopped + STOPPED_ADVICE' in HTML


def test_the_budget_box_takes_round_numbers():
    assert '<input id="apr-budget" type="number" min="1" step="1"' in HTML and 'step="1000"' not in HTML


def test_the_per_order_limit_has_its_own_raise_word_box_the_waiting_raise_and_a_cancel():
    assert HTML.count('id="apr-confirm-pct"') == 1 and "To raise it, type RAISE<input id=\"apr-confirm-pct\" autocomplete=\"off\"" in HTML
    assert 'value="${esc(b.max_order_pct)}"' in HTML and 'id="apr-confirm-pct" value' not in HTML
    assert 'api("/api/approvals/max-order", {pct: $("apr-pct").value, confirm: $("apr-confirm-pct").value})' in HTML
    assert "pendingMaxRaiseText(b)" in HTML and 'data-apr="cancel-max"' in HTML
    assert 'api("/api/approvals/max-order", {pct: APR.budget.max_order_pct})' in HTML
    assert "!b.pending_raise && !b.pending_max_order_raise" in HTML          # the card does not fold away while a raise waits
    assert "b.max_order_raise_note" in HTML


def test_a_save_that_left_the_per_order_box_alone_does_not_send_it():
    assert 'Number($("apr-pct").value) !== Number(APR.budget.max_order_pct)' in HTML


def test_the_page_never_remembers_a_word():
    for needle in ("localStorage", "sessionStorage", "store.set("):
        for line in HTML.splitlines():
            if "f-off-word" in line or "apr-confirm" in line:
                assert needle not in line, line


def test_the_page_helpers_run_as_they_stand():
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "stage9_old_page_harness.js")], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0 and r.stdout.strip() == "ok", r.stderr + r.stdout


# Nothing else in the page changed: put the edits above back, and the file must be the one that was there before them.
# (A later edit to this page must add its own pair here, so that it is listed and reviewed.)
BEFORE_SHA256 = "4a4549996071f4d8a5ab5d652ff31fb8a4cfce15c640339922c63a70ecb8e17e"
REVERTS: list[tuple[str, str]] = [
    # 2026-12-27: what a waiting offer costs, the engine's own sentence (offer_costs.py)
    ('''      ${o.cost ? `<div class="sub">${esc(o.cost)}</div>` : ""}
''', ""),
    # 2026-12-26: the monthly report, in the card with your return: your shares against the same money in the Nifty 50 fund, in rupees
    ('''  // In rupees, after charges, against the same money in the Nifty 50 fund (monthly_report.py). The figures and what is missing are the engine's.
  function anMonthly(m, row){
    if(!m) return "";
    const day = d => esc(shortDate(d)), note = t => `<div class="sub">${t}</div>`;
    const place = v => Math.round(v) ? `${inr(Math.abs(v))} ${v > 0 ? "ahead of" : "behind"} the fund` : "Level with the fund";
    const fig = v => `<b class="${toneOf(v)}">${esc(sinr(v))}</b>`;
    let h = '<div class="sub an-top" style="font-weight:600">In rupees, after charges</div>';
    if(m.state !== "ready") return h + note("No total yet.") + m.why.map(w => note(esc(w))).join("") + (m.last ? note(`Last complete month, to ${day(m.last.to)}: ${esc(place(m.last.lead))}.`) : "");
    h += `<div class="an-big ${toneOf(m.lead)}">${esc(place(m.lead))}</div>` + note("to " + day(m.to))
      + row("Your shares", fig(m.yours)) + row(`Same money in the ${esc(m.fund_label)} fund`, fig(m.fund));
    if(m.month) h += row(`Since ${day(m.month.since)}`, `<b class="${toneOf(m.month.change)}">${Math.round(m.month.change) ? esc(inr(Math.abs(m.month.change))) + (m.month.change > 0 ? " better" : " worse") : "no change"}</b>`);
    h += m.helped.map(s => row(`Helped: ${esc(s.name)}`, fig(s.lead))).join("") + m.hurt.map(s => row(`Hurt: ${esc(s.name)}`, fig(s.lead))).join("")
      + m.large.map(s => row(`Large holding: ${esc(s.name)}`, `<b>${(s.share * 100).toFixed(0)}%</b> of your shares`)).join("");
    return h + note(`Helped and hurt are against the fund, before charges and dividends. Charges so far ${esc(inr(m.charges))}, dividends ${esc(inr(m.dividends))}. Before tax. Information only.`)
      + (m.as_of !== m.to ? note(`Shares you still hold are priced on ${day(m.as_of)}.`) : "") + m.notes.map(n => note(esc(n))).join("")
      + (m.few_months ? note("A month or two proves nothing: judge this after a year.") : "");
  }
''', ""),
    ('''    $("an-ret").innerHTML += anMonthly(GR && GR.monthly, row);
''', ""),
    # 2026-12-20: the Telegram commands label and help say what the chat can do
    ('Telegram commands</label></div><div class="sub">Type /lookup, /size, /portfolio, /brief, /stops, and practice /buy and /sell in your own bot chat; company names work. Only your private chat is obeyed. Takes effect when the watch service restarts; the Health tab shows whether it is listening. Typed /buy and /sell are practice only. When real orders are enabled, a real order offered in the chat can be placed there with Review and Place.</div>', 'Telegram commands (practice only)</label></div><div class="sub">Type /lookup, /size, /portfolio, /brief, /stops, and practice /buy and /sell in your own bot chat; company names work. Only your private chat is obeyed and no command can place a real order. Takes effect when the watch service restarts; the Health tab shows whether it is listening.</div>'),
    # 2026-12-20: the webhook box behaves like the token box (never shows the saved address; empty keeps it; "clear" removes it)
    ('''<input id="f-webhook" type="password" autocomplete="off" placeholder="https://hooks.slack.com/…"><div class="sub" id="f-webhook-hint"></div></div>''', '''<input id="f-webhook" name="notify_webhook_url" type="url" placeholder="https://hooks.slack.com/…"></div>'''),
    ('''$("f-webhook").value = ""; $("f-webhook").placeholder = s.notify_webhook_set ? "saved: leave blank to keep, type clear to remove" : "https://hooks.slack.com/…"; $("f-webhook-hint").textContent = webhookHint(s.notify_webhook_set);''', '''$("f-webhook").value = s.notify_webhook_url;'''),
    ('''  const webhookHint = (set) => set === true ? "A webhook is saved. Leave empty to keep it. Type clear to remove it." : set === false ? "No webhook saved." : "";   // the page is never told the address, only whether one is saved
  const webhookChange = (typed) => { const t = String(typed == null ? "" : typed).trim(); return t === "" ? undefined : t.toLowerCase() === "clear" ? "" : t; };   // undefined: nothing typed, so the key is not sent and a saved webhook is kept
''', ""),
    ('''{ const w = webhookChange($("f-webhook").value); if(w !== undefined) body.notify_webhook_url = w; } ''', ""),
    ('''    const quiet = !open.length && !b.pending_raise && !b.pending_max_order_raise && !b.raise_cancelled_note && !b.max_order_raise_cancelled_note;   // nothing to decide or to read: one line, the rest opens with a tap''', '''    const quiet = !open.length && !b.pending_raise && !b.pending_max_order_raise;   // nothing to decide: one line, the rest opens with a tap'''),
    # D8 (2026-12-19): the two notes saying a stop cancelled a waiting raise, shown under the waiting-raise line
    ('''        ${b.max_order_raise_note ? `<div class="sub" role="status">${esc(b.max_order_raise_note)}</div>` : ""}
        ${b.raise_cancelled_note ? `<div class="sub" role="status">${esc(b.raise_cancelled_note)}</div>` : ""}
        ${b.max_order_raise_cancelled_note ? `<div class="sub" role="status">${esc(b.max_order_raise_cancelled_note)}</div>` : ""}</div>''', '''        ${b.max_order_raise_note ? `<div class="sub" role="status">${esc(b.max_order_raise_note)}</div>` : ""}</div>'''),
    ('''    <div class="field" id="off-field" hidden><label for="f-off-word">Type OFF to switch a safeguard off</label><input id="f-off-word" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"><div class="sub" id="off-note"></div></div>
    <div class="sub pl-loss" id="set-stop-note" role="alert" hidden></div>
''', ""),
    ('''  // stage9-helpers-begin (tested in tests/stage9_old_page_harness.js: the code between these two markers is run as it stands)
  const askedWord = (e) => (e && e.data && typeof e.data.needs_word === "string") ? e.data.needs_word : "";   // the word the server asks for (REAL or OFF)
  const wordsAsked = (e) => ({off: askedWord(e) === "OFF", real: askedWord(e) === "REAL" || String((e && e.message) || "").startsWith("Real Groww orders are switched on")});   // which word boxes THIS failure's answer asks for
  const stoppedSentence = (e) => (e && e.status === 403 && String(e.message || "").startsWith("HALT is set")) ? String(e.message) : "";   // the kill switch refused this save
  const STOPPED_ADVICE = " — Nothing was saved. While trading is stopped, automatic trading cannot be switched on and a safeguard cannot be switched off; untick that change to save the rest.";
  const pendingMaxRaiseText = (b) => b && b.pending_max_order_raise ? ` · per-order raise to ${esc(b.pending_max_order_raise.pct)}% (${inr(b.pending_max_order_raise.max_order)}) at ${esc(aprTime(b.pending_max_order_raise.effective_at))} IST` : "";
  const savedLimitsText = (r1, r2) => { const b = !r1.applied, o = !!r2 && r2.applied === false;
    return b && o ? "Saved. The higher budget and the higher per-order limit take effect after 10 minutes." : b ? "Saved. The higher budget takes effect after 10 minutes." : o ? "Saved. The higher per-order limit takes effect after 10 minutes." : "Saved."; };
  // stage9-helpers-end
  function forgetWords(){   // a typed word belongs to one request: after a failed save both word boxes are emptied and put back to how they start
    $("f-off-word").value = ""; $("off-field").hidden = true; $("off-note").textContent = ""; $("m-real-word").value = ""; syncRealWord();
  }
  function askForOffWord(sentence){   // the server asked for OFF: show the box (it is hidden until then), say what it is for, and focus it
    $("off-field").hidden = false; $("off-note").textContent = sentence || ""; $("f-off-word").focus();
  }
''', ""),
    ('''    $("f-off-word").value = ""; $("off-field").hidden = true; $("off-note").textContent = ""; $("set-stop-note").hidden = true;   // the typed word is never pre-filled or kept
''', ""),
    ('''
  $("dlg").addEventListener("close", () => { $("f-off-word").value = ""; $("m-real-word").value = ""; });   // however it closed, no typed word stays''', ""),
    ('''      $("set-stop-note").hidden = true;
      if($("f-off-word").value) body.confirm_off = $("f-off-word").value;   // sent as typed, only when something is typed; the server compares it exactly
''', ""),
    ('''    catch(e){
      forgetWords(); const asked = wordsAsked(e);   // only this answer can ask for a word again, empty
      toast(e.message); if(asked.real) askForRealWord();
      if(asked.off) askForOffWord(e.message);
      const stopped = stoppedSentence(e); if(stopped){ $("set-stop-note").textContent = stopped + STOPPED_ADVICE; $("set-stop-note").hidden = false; }
    }''', '''    catch(e){ toast(e.message); if(String(e.message || "").startsWith("Real Groww orders are switched on")) askForRealWord(); }'''),
    ('type="number" min="1" step="1" value="${esc(Math.round(b.budget))}"', 'type="number" min="1" step="1000" value="${esc(Math.round(b.budget))}"'),
    ('''
          <label class="field" style="margin:0">To raise it, type RAISE<input id="apr-confirm-pct" autocomplete="off" placeholder="only when raising"></label>''', ""),
    ("raising the budget or the one-order limit needs RAISE and waits 10 minutes (a notice shows above). Sells", "raising waits 10 minutes (a notice shows above). Sells"),
    ('''${pendingMaxRaiseText(b)}</div>
        ${b.pending_max_order_raise ? '<div class="row" style="margin-top:6px"><button type="button" class="small" data-apr="cancel-max">Cancel the waiting per-order raise</button></div>' : ""}
        ${b.max_order_raise_note ? `<div class="sub" role="status">${esc(b.max_order_raise_note)}</div>` : ""}</div>''', "</div></div>"),
    ("!b.pending_raise && !b.pending_max_order_raise;", "!b.pending_raise;"),
    ('''      // the per-order limit is sent only when its box was changed: a Save that left it alone must not cancel a waiting raise of it
      const r2 = Number($("apr-pct").value) !== Number(APR.budget.max_order_pct) ? await api("/api/approvals/max-order", {pct: $("apr-pct").value, confirm: $("apr-confirm-pct").value}) : null;
      toast(savedLimitsText(r1, r2));''', '''      await api("/api/approvals/max-order", {pct: $("apr-pct").value});
      toast(r1.applied ? "Saved." : "Saved. The higher budget takes effect after 10 minutes.");'''),
    ('''
      if(act === "cancel-max"){ await api("/api/approvals/max-order", {pct: APR.budget.max_order_pct}); toast("The waiting per-order raise is cancelled."); }''', ""),
    # fix round 1: the Health summary, the tab badge and the "What needs you today" chip use the engine's needs_you count (not failing only)
    ('''      const need = Number.isFinite(h.needs_you) ? h.needs_you : (c.failing || 0);   // the engine's own count (failing, late, unknown and unreadable)
      $("hl-sub").textContent = `${need} need${need === 1 ? "s" : ""} you · ${c.failing || 0} failing${c.unreadable ? ` · ${c.unreadable} unreadable` : ""}${c.unknown ? ` · ${c.unknown} unknown` : ""} · ${c.late || 0} late · ${c.ok || 0} ok · ${c.off || 0} not configured · ${hlTime(h.at)}`;
      HEALTH_NEEDS_YOU = need; renderNeeds();
      const badge = $("ws-health-count"); badge.hidden = !need; badge.textContent = need ? String(need) : "";
      badge.title = need ? `${need} data source${need === 1 ? "" : "s"} need${need === 1 ? "s" : ""} you` : "";
      $("wst-health").setAttribute("aria-label", need ? `Health, ${need} need you` : "Health");''', '''      $("hl-sub").textContent = `${c.failing || 0} failing · ${c.late || 0} late · ${c.ok || 0} ok · ${c.off || 0} not configured · ${hlTime(h.at)}`;
      HEALTH_FAILING = c.failing || 0; renderNeeds();
      const badge = $("ws-health-count"); badge.hidden = !c.failing; badge.textContent = c.failing ? String(c.failing) : "";
      badge.title = c.failing ? `${c.failing} data source${c.failing === 1 ? "" : "s"} failing` : "";
      $("wst-health").setAttribute("aria-label", c.failing ? `Health, ${c.failing} failing` : "Health");'''),
    ("let HEALTH_NEEDS_YOU = 0, FRICTION_TRIPPED = false;", "let HEALTH_FAILING = 0, FRICTION_TRIPPED = false;"),
    ('''    if(HEALTH_NEEDS_YOU) out.push({n: HEALTH_NEEDS_YOU, label: HEALTH_NEEDS_YOU === 1 ? "data source needs you" : "data sources need you", go: "health"});''', '''    if(HEALTH_FAILING) out.push({n: HEALTH_FAILING, label: HEALTH_FAILING === 1 ? "data source failing" : "data sources failing", go: "health"});'''),
    ("// the tab badge counts the sources that need you (the engine's figure)", "// the tab badge counts failing sources"),
    ('const HL_PILL = {ok: "ok", late: "warn", failing: "bad", unknown: "warn", unreadable: "bad", off: ""};', 'const HL_PILL = {ok: "ok", late: "warn", failing: "bad", off: ""};'),
    ('last ? "Last run " + last.at.replace("T", " ").slice(0, 16) : j && j.unreadable ? "Result file unreadable" : "Not run yet";', 'last ? "Last run " + last.at.replace("T", " ").slice(0, 16) : "Not run yet";'),
]


def test_nothing_else_in_the_old_page_changed():
    text = HTML
    for new, old in REVERTS:
        assert text.count(new) == 1, new[:80]
        text = text.replace(new, old)
    assert hashlib.sha256(text.encode("utf-8")).hexdigest() == BEFORE_SHA256


# ---- the two health words the engine now sends (stage 9, Task 5) -------------------------------------------------------------
def test_hl_pill_names_every_status_the_engine_sends():
    import re

    from trading_agent import health
    m = re.search(r"const HL_PILL = \{([^}]*)\};", HTML)
    assert m, "HL_PILL is missing"
    pills = dict(re.findall(r'(\w+): "(\w*)"', m.group(1)))
    assert set(pills) == set(health.STATUS_ORDER)                       # a status added to the engine fails here until the page names it
    assert pills["unknown"] == "warn" and pills["unreadable"] == "bad"
    assert pills["failing"] == "bad" and pills["late"] == "warn" and pills["ok"] == "ok" and pills["off"] == ""


def test_the_integration_note_does_not_say_not_run_yet_for_a_result_it_could_not_read():
    assert 'j && j.unreadable ? "Result file unreadable" : "Not run yet"' in HTML


def _engine_answers(server, tmp_path):
    """Health reports and /api/integration answers the real engine builds for every state this task adds (fakes, a fixed clock for the
    reports, the app for the integration answers)."""
    import json
    from datetime import datetime, timedelta

    from trading_agent import health, integration, safety
    from trading_agent.timezones import IST
    base, app = server
    sd = app.settings.state_dir
    sd.mkdir(parents=True, exist_ok=True)
    app.settings.market, app.settings.data_source, app.settings.watch_source = "in", "nse", "deals"

    class Cal:
        def is_trading_day(self, d):
            return d.weekday() < 5

    mon, evening = datetime(2026, 10, 12, 11, 0, tzinfo=IST), datetime(2026, 10, 12, 20, 0, tzinfo=IST)
    beat = lambda at, **kw: (sd / safety.WATCH_FILE).write_text(json.dumps({"at": at.isoformat(), "every": 60, **kw}))   # noqa: E731
    reports = [health.report(app.settings, mon, Cal())]                                    # no heartbeat: unknown
    hostile = "<img src=x onerror=alert(1)> token=abc"
    health.note_run(sd, "news", ok=False, error=hostile, now=mon)
    beat(mon - timedelta(seconds=1000), last_error=hostile)                                # failing, hostile error text
    reports.append(health.report(app.settings, mon, Cal()))
    beat(mon - timedelta(seconds=400))                                                     # late
    reports.append(health.report(app.settings, mon, Cal()))
    beat(evening - timedelta(minutes=2))                                                   # after the close: ok, last seen
    reports.append(health.report(app.settings, evening, Cal()))
    (sd / safety.WATCH_FILE).write_bytes(b"\xff\xfe")                                      # unreadable
    (sd / health.RUNS_FILE).write_bytes(b"{")
    reports.append(health.report(app.settings, mon, Cal()))
    (sd / health.RUNS_FILE).unlink()
    (sd / safety.WATCH_FILE).unlink()
    ints = []
    for case, body in (("never run", None), ("unreadable", b"\xff"), ("empty", b""), ("wrong shape", b"[]")):
        for f in (sd / integration.RESULT_FILE,):
            f.unlink(missing_ok=True)
            if body is not None:
                f.write_bytes(body)
        ints.append({"case": case, **app.integration()})
    at = datetime.now(IST).replace(microsecond=0)
    st = lambda n, ok=True, sk=False: {"name": n, "ok": ok, "ms": 1, "detail": "d <b>x</b>", **({"skipped": True} if sk else {})}   # noqa: E731
    for case, steps, ok in (("2 passed 5 skipped", [st("a"), st("b")] + [st(f"s{i}", sk=True) for i in range(5)], True),
                            ("only skipped", [st(f"s{i}", sk=True) for i in range(3)], True),
                            ("failed and skipped", [st("a"), st("b", ok=False), st("c", sk=True)], False)):
        (sd / integration.RESULT_FILE).write_text(json.dumps({"at": at.isoformat(), "last_trading_day": "2026-10-09", "ok": ok, "steps": steps}))
        ints.append({"case": case, **app.integration()})
    return {"status_order": list(health.STATUS_ORDER), "reports": reports, "integrations": ints}


def test_the_old_health_tab_and_integration_line_render_every_status_the_engine_can_send(server, tmp_path):
    import json

    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    answers = _engine_answers(server, tmp_path)
    seen = {r["status"] for rep in answers["reports"] for r in rep["sources"]}
    assert {"unknown", "unreadable", "failing", "late", "ok", "off"} <= seen
    assert {i["case"]: (i["unreadable"], i["counts"]) for i in answers["integrations"]}["unreadable"] == (True, None)
    f = tmp_path / "answers.json"
    f.write_text(json.dumps(answers), encoding="utf-8")
    r = subprocess.run([node, str(HERE / "stage9_health_old_page_harness.js"), str(f)], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0 and r.stdout.strip() == "ok", r.stderr + r.stdout


# ---- the shared script (trading_agent/ui/common.js): the same lock, for the one place stage 9 changed ------------------------------
COMMON = (HERE.parent / "trading_agent" / "ui" / "common.js").read_text(encoding="utf-8")
COMMON_BEFORE_SHA256 = "94dab87c3c4a87313e4c0d80487b1cdf6a965e71bd215376ec34f8d1cf7ec709"
COMMON_REVERTS: list[tuple[str, str]] = [
    ('''    const WS_LEVEL = {ok: "ok", late: "warn", failing: "bad", unknown: "warn", unreadable: "bad", off: "idle"};   // the engine's watch statuses -> the chip's colours
''', ""),
    ('''      const ws = f.watch_status && f.watch_status.status ? f.watch_status : null;   // the engine's own words for the watch service (unknown, unreadable, late, failing, ok)
''', ""),
    ('''      if(ws){
        level = WS_LEVEL[ws.status] || "warn"; text = String(ws.text || ws.status_text || ws.status);
        if(ws.status === "ok" && !f.market_open) level = "idle";   // a quiet watch after the close is normal: the engine's sentence, in the quiet colour
      } else if(!f.market_open){''', "      if(!f.market_open){"),
    ('bits.push(ws ? String(ws.text || "") : w.seen ?', "bits.push(w.seen ?"),
]


def test_nothing_else_in_the_shared_script_changed():
    text = COMMON
    for new, old in COMMON_REVERTS:
        assert text.count(new) == 1, new[:80]
        text = text.replace(new, old)
    assert hashlib.sha256(text.encode("utf-8")).hexdigest() == COMMON_BEFORE_SHA256
