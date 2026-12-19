"""Stage 9, the old dashboard (trading_agent/ui/index.html) until stage 10: the smallest change that lets it use the new server
rules. Source checks and a Node run of its small helpers (no browser here; the browser check is tools/old_page_stage9_check.py).
The typed words (REAL, OFF, RAISE) are never pre-filled or kept; the server compares them, the page only sends what was typed."""
import hashlib
import shutil
import subprocess
from pathlib import Path

import pytest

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
    ('''    <div class="field" id="off-field" hidden><label for="f-off-word">Type OFF to switch a safeguard off</label><input id="f-off-word" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"><div class="sub" id="off-note"></div></div>
    <div class="sub pl-loss" id="set-stop-note" role="alert" hidden></div>
''', ""),
    ('''  // stage9-helpers-begin (tested in tests/stage9_old_page_harness.js: the code between these two markers is run as it stands)
  const askedWord = (e) => (e && e.data && typeof e.data.needs_word === "string") ? e.data.needs_word : "";   // the word the server asks for (REAL or OFF)
  const stoppedSentence = (e) => (e && e.status === 403 && String(e.message || "").startsWith("HALT is set")) ? String(e.message) : "";   // the kill switch refused this save
  const STOPPED_ADVICE = " — Nothing was saved. While trading is stopped, automatic trading cannot be switched on and a safeguard cannot be switched off; untick that change to save the rest.";
  const pendingMaxRaiseText = (b) => b && b.pending_max_order_raise ? ` · per-order raise to ${esc(b.pending_max_order_raise.pct)}% (${inr(b.pending_max_order_raise.max_order)}) at ${esc(aprTime(b.pending_max_order_raise.effective_at))} IST` : "";
  const savedLimitsText = (r1, r2) => { const b = !r1.applied, o = !!r2 && r2.applied === false;
    return b && o ? "Saved. The higher budget and the higher per-order limit take effect after 10 minutes." : b ? "Saved. The higher budget takes effect after 10 minutes." : o ? "Saved. The higher per-order limit takes effect after 10 minutes." : "Saved."; };
  // stage9-helpers-end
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
      toast(e.message); if(String(e.message || "").startsWith("Real Groww orders are switched on")) askForRealWord();
      if(askedWord(e) === "OFF") askForOffWord(e.message);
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
]


def test_nothing_else_in_the_old_page_changed():
    text = HTML
    for new, old in REVERTS:
        assert text.count(new) == 1, new[:80]
        text = text.replace(new, old)
    assert hashlib.sha256(text.encode("utf-8")).hexdigest() == BEFORE_SHA256
