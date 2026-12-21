"""The documents about the phone's way in say what the code does (final fix wave, commit 2). Text checks only: nothing here
starts a service or reaches a network."""

import ast
import re
from pathlib import Path

from trading_agent import app_bridge, app_requests, app_views
from trading_agent.app_http import MAX_CONNECTIONS, MAX_PER_ADDRESS

ROOT = Path(__file__).resolve().parent.parent
PLANS = ROOT / "docs" / "superpowers" / "plans"
SPEC_PATH = ROOT / "docs" / "superpowers" / "specs" / "2026-12-14-idev25-rebuild-design.md"


def _text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


PLAN2, PLAN3, PLAN4, ROADMAP = (_text(PLANS / f"2026-12-14-rebuild-{n}.md")
                                for n in ("2-way-in", "3-android-look", "4-android-stop-approve", "roadmap"))
SPEC, RUNBOOK, GUIDE = _text(SPEC_PATH), _text(ROOT / "docs" / "runbook.md"), _text(ROOT / "docs" / "guide.md")
S17 = RUNBOOK[RUNBOOK.index("## 17. Phone app (read-only, stage 1)"):RUNBOOK.index("## 18. Phone app: stop and approve")]
S18 = RUNBOOK[RUNBOOK.index("## 18. Phone app: stop and approve"):RUNBOOK.index("## Install on your phone")]
MODULES = ("app_bridge", "app_actions", "app_api")
SOURCES = {m: _text(ROOT / "trading_agent" / f"{m}.py") for m in MODULES}


def _sentences() -> set[str]:
    """Every module-level upper-case string constant (and the values of the error tables) of the three modules."""
    found: set[str] = set()
    for text in SOURCES.values():
        for node in ast.parse(text).body:
            if not (isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)):
                continue
            name = node.targets[0].id
            if not (name.isupper() or name in ("_ERRORS", "_NOT_READY", "_NO_DATA")):
                continue
            try:
                value = ast.literal_eval(node.value)
            except ValueError:
                continue
            values = [value] if isinstance(value, str) else list(value.values()) if isinstance(value, dict) else []
            found.update(v for v in values if isinstance(v, str) and " " in v and len(v) > 6)
    return found


def test_plan_2_lists_every_fixed_sentence_the_code_has_and_only_those():
    listed = PLAN2[PLAN2.index("- Fixed sentences"):PLAN2.index("### Task 6")]
    for sentence in _sentences():
        assert f'"{sentence}"' in listed, sentence
    quoted = re.findall(r'"([^"]{8,})"', listed.split("HTTP answers of the two services")[0])
    code = "\n".join(SOURCES.values())
    for sentence in quoted:
        if sentence.startswith("No price for"):   # the engine's own example in the lead-in
            continue
        assert sentence in code or sentence in _sentences(), sentence
    # one list, alphabetical inside each of its three bullets
    for bullet in re.findall(r"  - (?:Phone-facing refusals and notes|HTTP answers of the two services[^:]*): (.*)", listed):
        items = [i.lower() for i in re.findall(r'"([^"]+)"', bullet) if i != "lookup"]
        assert items == sorted(items), items


def test_plan_2_and_the_spec_no_longer_say_the_old_things():
    for text in (PLAN2, SPEC):
        assert "refused unread" not in text
    assert "keeps the answer for ten minutes" not in SPEC and "20 look-ups in 10 minutes" in SPEC and "24 hours" in SPEC
    assert "never refused for age" in SPEC and "except a Stop, which is never refused for age" in PLAN2
    assert PLAN2.count("**As built (2026-12-14).**") == 1 and "progress.md" in PLAN2
    assert "https://<host>.<tailnet>.ts.net" not in PLAN2 and "section 18" in PLAN2
    assert "requests/stop" in PLAN2 and "`411`" not in PLAN2 and "411" in PLAN2 and "more than 200 requests" in PLAN2
    assert "--api" in PLAN2 and "approver_key_of" in PLAN2 and "requested_at" in PLAN2 and '"invalid key"' in PLAN2


def test_the_limits_the_documents_quote_are_the_code_s_own():
    assert app_requests.MAX_PENDING == 200 and "more than 200 requests are waiting" in S18 and "more than 200 requests" in PLAN2
    assert MAX_CONNECTIONS == 48 and MAX_PER_ADDRESS == 8 and "at most 48 connections at once and at most 8" in S18
    assert "at most 8" in PLAN2 and "48 connections" in PLAN2
    assert app_bridge.LOOKUPS_PER_WINDOW == 20 and app_bridge.LOOKUP_WINDOW_S == 600 and app_bridge.QUEUE_MAX == 8
    assert "20 shares in 10 minutes" in S18 and "20 look-ups in 10 minutes" in SPEC and "waiting line of 8" in SPEC
    assert app_views.LOOKUP_KEEP.total_seconds() == 24 * 3600
    assert app_bridge.SIG_SKEW_S == 300 and "more than 5 minutes" in S18
    assert app_bridge.CODE_TTL_S == 120


def test_the_runbook_troubleshooting_quotes_sentences_the_code_says():
    engine = (ROOT / "trading_agent" / "live_offers.py").read_text(encoding="utf-8")
    for sentence in ("The approval could not be verified.", "Unknown request.", "The server could not do that.",
                     "Too many look-ups. Try again in a few minutes.", "That is not a share this app can look up.",
                     "That key is not valid.", "The server is busy. Try again.", "Mode not known: settings changed, restarting"):
        assert sentence in S18 and (sentence in "\n".join(SOURCES.values()) or sentence in (ROOT / "trading_agent" / "app_views.py").read_text(encoding="utf-8")), sentence
    for sentence in ("This offer was made in practice mode and approvals are now real. Wait for a new offer.",
                     "This offer was made with real orders and approvals are now practice. Wait for a new offer."):
        assert sentence in S18 and sentence in engine, sentence
    assert "journalctl -u trading-agent-app-bridge" in S18.split('**"The server could not do that."**')[1][:400]
    for needle in ("The services answer 401", "The services answer 429", "only Stop is\n      taken", "plain name (1 to 40 ordinary characters)"):
        assert needle in S18, needle


def test_section_17_can_be_followed_on_its_own_and_section_18_restarts_both_services():
    step3 = S17.split("3. Create the folders")[1].split("4. Install the unit")[0]
    for needle in ("requests/stop", "state/app/results", "chmod 700", "agent 700", "226/NAMESPACE"):
        assert needle in step3, needle
    assert step3.index("mkdir") < S17.index("systemctl enable --now trading-agent-app-api")
    assert "restart BOTH\n   `trading-agent-app-api` and `trading-agent-app-actions`" in S18


def test_section_18_tells_the_truth_about_floods_proves_requests_stop_and_the_pairing_link():
    assert "a flood of slow connections cannot keep your Stop out" not in RUNBOOK
    assert "one misbehaving device\n   cannot hold more than 8 of the 48 connections" in S18
    assert "Several devices together still could" in S18 and "Telegram bot and the server command always remain" in S18
    step6 = S18.split("6. **Prove the actions service is shut in.**")[1].split("7. **Pair a phone.**")[0]
    assert "requests/stop/probe" in step6 and "rm /opt/trading-agent/state/app/requests/stop/probe" in step6
    step7 = S18.split("7. **Pair a phone.**")[1].split("8. **First use")[0]
    assert "`server=`" in step7 and "`api=`" in step7 and "--api http://100.101.102.103:8788" in step7
    assert "(stage 3) will ask" not in RUNBOOK and "carries only the one address" not in RUNBOOK
    assert "The phone signs the mode (practice or real), buy or sell, the share and the quantity" in S18


def test_the_table_separates_the_two_taken_over_services():
    table = S18[S18.index("### What someone could do with..."):S18.index("### Stop from the phone")]
    read = next(r for r in table.splitlines() if "taken-over READ service" in r)
    actions = next(r for r in table.splitlines() if "taken-over ACTIONS service" in r)
    assert "cannot write requests itself" in read and "show a phone wrong information" in read and "each phone's secret" in read
    for word in ("Forge Stop, reject, review, look-up and pair", "Release a Stop"):
        assert word in actions
    assert "Release a Stop" in read and "taken-over phone-facing service" not in table


def test_the_list_to_prove_on_the_server_has_all_eight_items_and_the_checklist_points_to_it():
    block = S18.split("### To prove on your server before real approvals")[1].split("### Before you switch real approvals on")[0]
    for needle in ("Seccomp:", "IP firewall", "226/NAMESPACE", "write only under `state/`", "Tailscale rules work",
                   "after a reboot", "requests/stop", "Several dry-run approvals"):
        assert needle in block, needle
    assert len(re.findall(r"^\d\. \*\*", block, re.M)) == 8
    assert S18.index("### To prove on your server before real approvals") < S18.index("### Before you switch real approvals on")
    assert "every line of\n   \"To prove on your server before real approvals\" above is ticked" in S18


def test_the_plans_and_the_spec_say_one_thing_about_addresses_links_and_the_stopped_badge():
    for name, text in (("plan 2", PLAN2), ("plan 3", PLAN3), ("plan 4", PLAN4), ("spec", SPEC), ("roadmap", ROADMAP)):
        assert "https://<host>.<tailnet>.ts.net" not in text, name
        assert "`tailscale serve` address" not in text, name
    for text in (PLAN3, PLAN4):   # a ts.net name appears only as a REFUSED example or as "there is none"
        for line in (ln for ln in text.splitlines() if "ts.net" in ln):
            assert "a.ts.net" in line or "no `*.ts.net`" in line or "https://a.ts.net" in line, line
    assert "parsePairLink" in PLAN3 and "&api=" in PLAN3 and "Uri api" in PLAN3 and "BOTH" in PLAN3 and "1 to 40 characters" in PLAN3
    assert "8788" in PLAN4 and "pairedApi" in PLAN4 and "host AND port equal the paired READ address" in PLAN4
    stopped = app_views.STOPPED_TEXT
    for name, text in (("plan 2", PLAN2), ("spec", SPEC), ("plan 3", PLAN3), ("plan 4", PLAN4)):
        assert "STOPPED" in text and ("STOPPED_TEXT" in text or stopped in text), name
    assert stopped in SPEC and "STOPPED_TEXT" in ROADMAP and "word STOPPED" in PLAN3 and "word STOPPED" in SPEC


def test_the_telegram_link_is_marked_as_stage_4_work_while_the_code_has_no_such_route():
    api = SOURCES["app_api"]
    assert "open/offer" not in api and "APP_LINK_BASE" not in (ROOT / "trading_agent" / "config.py").read_text(encoding="utf-8")
    assert "**Not built yet" in PLAN4 and "stage 4 work" in PLAN4
    assert "Stage 4 work, not built yet" in SPEC and "stage 4 work" in ROADMAP


def test_the_roadmap_rows_the_build_decisions_and_the_guide_lines():
    assert "| Built; not switched on; checks on the server pending (runbook section 18) |" in ROADMAP
    assert "| Built; look approved by the owner (2026-12-14) |" in ROADMAP
    decisions = ROADMAP.split("## Build decisions (2026-12-14)")[1]
    assert "controller's decisions" in decisions and "not the owner's" in decisions
    section = GUIDE.split("### The phone: Stop and Approve")[1].split("## Replay and Demo")[0]
    assert "sections 17" in section and "18" in section and "Nothing is on until" in section
