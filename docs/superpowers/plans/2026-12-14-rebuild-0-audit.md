# Rebuild Stage 0: Audit of the Current Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Four checked lists of what the current dashboard does (features, API routes, controls, safety rules) and baseline screenshots, so every later stage builds against facts.

**Architecture:** Each list is a Markdown file under `docs/design/rebuild/audit/`. A pytest file reads the real sources (`ui.py`, the three HTML pages) with regular expressions and fails when a route, section or control is missing from its list, so the lists cannot go stale while the old dashboard lives.

**Tech Stack:** Python 3.15, pytest, regular expressions over source text. Playwright (already installed in cloud sessions) for screenshots only; it is not a CI dependency.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (sections "Destinations, and where every current feature goes" and "Build order", stage 0).

## Global Constraints

- No product code changes. This stage adds documents, one test file and one script only.
- The eight destinations are exactly: `Overview`, `Portfolio`, `Deals and orders`, `AI research`, `Strategy lab`, `Replay`, `Screener`, `System health`.
- No real keys, account figures or holdings in any document or screenshot. Screenshots come from `ui --demo` only.
- `ruff`, `mypy` and the full `pytest` suite stay green.
- Documents use plain words; file and function names go in backticks.

## Review Focus

1. A route built by string concatenation (for example `"/api/approvals/" + action`) is missed by a literal-string scan. Task 1 adds a test for the prefix form.
2. A section whose heading is written by JavaScript, not in the static HTML, is missed. Task 2 scans template headings too and lists them.
3. A control with no `id` (a button found by class or `data-*`) is missed. Task 3 counts those separately and fails if the count in the list differs.
4. A safety rule enforced only in the browser (a disabled button) and not on the server. Task 4 records, per rule, where it is enforced, and the test requires that column to be filled.
5. A feature present on `/demo` but not on the Live page, or the reverse. Task 2 records a "pages" column and the test requires it.

---

### Task 1: API route list

**Files:**
- Create: `docs/design/rebuild/audit/api.md`
- Create: `tests/test_rebuild_audit.py`

**Interfaces:**
- Produces: `tests/test_rebuild_audit.py` helpers `ROOT: Path`, `AUDIT: Path = ROOT / "docs/design/rebuild/audit"`, `_read(rel: str) -> str`, `_listed(doc: str) -> set[str]` (every back-ticked token in a document). Later tasks add tests to the same file and reuse these.

- [ ] **Step 1: Write the failing tests**

```python
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUDIT = ROOT / "docs/design/rebuild/audit"
DESTINATIONS = {"Overview", "Portfolio", "Deals and orders", "AI research", "Strategy lab", "Replay", "Screener",
                "System health"}

def _read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")

def _listed(doc: str) -> set[str]:
    return set(re.findall(r"`([^`\n]+)`", doc))

def _routes() -> set[str]:
    return set(re.findall(r'"(/api/[a-zA-Z0-9/_-]+)"', _read("trading_agent/ui.py")))

def test_every_api_route_is_listed():
    missing = sorted(_routes() - _listed(_read("docs/design/rebuild/audit/api.md")))
    assert not missing, f"routes missing from api.md: {missing}"

def test_prefix_routes_are_listed_with_their_actions():
    doc = _read("docs/design/rebuild/audit/api.md")
    for action in ("state", "review", "approve", "reject", "budget", "max-order", "enable"):
        assert f"`/api/approvals/{action}`" in doc

def test_each_route_row_names_method_handler_and_destination():
    rows = [r for r in _read("docs/design/rebuild/audit/api.md").splitlines() if r.startswith("| `/api/")]
    assert len(rows) >= len(_routes())
    for r in rows:
        cells = [c.strip() for c in r.strip("|").split("|")]
        assert len(cells) == 6 and all(cells), r
        assert cells[1] in {"GET", "POST", "GET, POST"}, r
        assert set(d.strip() for d in cells[5].split(",")) <= DESTINATIONS | {"Shell"}, r
```

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_rebuild_audit.py -q`
Expected: FAIL, `api.md` not found.

- [ ] **Step 3: Write `docs/design/rebuild/audit/api.md`**

One table, one row per route, six columns in this order: route (back-ticked), method, handler (the `App` method or function in `ui.py`, back-ticked), what it returns or changes (one line, with the top-level response fields), who may call it (Live page only, Demo only, both; refused under the kill switch or not, from `HALT_REFUSED_POSTS`), new destination(s). Read each handler in `ui.py` to fill the row; do not guess from the name. Use `Shell` as the destination for routes every page uses (search, state, kill switch).

- [ ] **Step 4: Run the tests and see them pass**

Run: `python -m pytest tests/test_rebuild_audit.py -q`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add docs/design/rebuild/audit/api.md tests/test_rebuild_audit.py
git commit -m "audit: every dashboard API route, its handler and its new home"
```

### Task 2: Feature list

**Files:**
- Create: `docs/design/rebuild/audit/features.md`
- Modify: `tests/test_rebuild_audit.py`

**Interfaces:**
- Consumes: `_read`, `_listed`, `DESTINATIONS` from Task 1.

- [ ] **Step 1: Write the failing tests**

```python
PAGES = ("trading_agent/ui/index.html", "trading_agent/ui/replay.html", "trading_agent/ui/screener.html")

def _headings() -> set[str]:
    out = set()
    for page in PAGES:
        for raw in re.findall(r"<h[23][^>]*>(.*?)</h[23]>", _read(page), flags=re.S):
            text = re.sub(r"<[^>]+>", "", raw)
            text = re.sub(r"\$\{[^}]*\}", "", text).strip()
            if text:
                out.add(" ".join(text.split()))
    return out

def test_every_section_heading_has_a_row():
    doc = _read("docs/design/rebuild/audit/features.md")
    missing = sorted(h for h in _headings() if h not in doc)
    assert not missing, f"sections missing from features.md: {missing}"

def test_each_feature_row_has_pages_and_one_destination():
    rows = [r for r in _read("docs/design/rebuild/audit/features.md").splitlines()
            if r.startswith("| ") and not r.startswith("| Feature") and not r.startswith("| ---")]
    assert len(rows) >= 40
    for r in rows:
        cells = [c.strip() for c in r.strip("|").split("|")]
        assert len(cells) == 5 and all(cells), r
        assert set(p.strip() for p in cells[1].split(",")) <= {"Live", "Demo", "Replay", "Screener"}, r
        assert cells[4] in DESTINATIONS | {"Shell", "Dropped"}, r

def test_nothing_is_dropped_without_the_owner():
    assert "| Dropped |" not in _read("docs/design/rebuild/audit/features.md")
```

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_rebuild_audit.py -q -k "section or feature or dropped"`
Expected: FAIL, `features.md` not found.

- [ ] **Step 3: Write `docs/design/rebuild/audit/features.md`**

One table, five columns: Feature (the heading text exactly as the page shows it, plus features with no heading such as the command palette, voice, the theme switch, the installable-app files, auto refresh), Pages (which of Live, Demo, Replay, Screener show it), What it does (one line), Routes it calls (back-ticked, from `api.md`), New destination. Start from the destination table in the spec; where the page has a feature the spec's table does not name, give it a destination and add a line under a heading "Not in the design's table" at the end. No row may be `Dropped`: a feature that looks unused is still listed with a destination and noted under a heading "Candidates to drop, for the owner".

- [ ] **Step 4: Run the tests and see them pass**

Run: `python -m pytest tests/test_rebuild_audit.py -q`
Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git add docs/design/rebuild/audit/features.md tests/test_rebuild_audit.py
git commit -m "audit: every dashboard feature and its new home"
```

### Task 3: Controls list

**Files:**
- Create: `docs/design/rebuild/audit/controls.md`
- Modify: `tests/test_rebuild_audit.py`

**Interfaces:**
- Consumes: `_read`, `_listed`, `PAGES`.

- [ ] **Step 1: Write the failing tests**

```python
CONTROL = re.compile(r"<(button|select|input|textarea|form|details|dialog)\b([^>]*)>", re.I)

def _controls(page: str) -> tuple[set[str], int]:
    ids, anonymous = set(), 0
    for _, attrs in CONTROL.findall(_read(page)):
        m = re.search(r'\bid="([^"$]+)"', attrs)
        if m:
            ids.add(m.group(1))
        else:
            anonymous += 1
    return ids, anonymous

def test_every_control_with_an_id_is_listed():
    listed = _listed(_read("docs/design/rebuild/audit/controls.md"))
    for page in PAGES:
        ids, _ = _controls(page)
        missing = sorted(ids - listed)
        assert not missing, f"{page}: controls missing from controls.md: {missing}"

def test_controls_without_an_id_are_counted():
    doc = _read("docs/design/rebuild/audit/controls.md")
    for page in PAGES:
        _, anonymous = _controls(page)
        name = page.rsplit("/", 1)[1]
        assert f"{name}: {anonymous} controls without an id" in doc
```

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_rebuild_audit.py -q -k control`
Expected: FAIL, `controls.md` not found.

- [ ] **Step 3: Write `docs/design/rebuild/audit/controls.md`**

Per page, a table with four columns: control id (back-ticked), kind (button, input, select, form, dialog, details), what it does (including the route it calls and any confirm step or typed word such as HALT or ENABLE), feature it belongs to (the Feature name from `features.md`). Then one line per page in exactly this form: `index.html: N controls without an id`, followed by a short list grouping those by how the script finds them (class, `data-*` attribute, position). Also list keyboard shortcuts (Ctrl K and any others found in `common.js`, `palette.js`, `replay.js`, `screener.js`) in a final table.

- [ ] **Step 4: Run the tests and see them pass**

Run: `python -m pytest tests/test_rebuild_audit.py -q`
Expected: 8 passed.

- [ ] **Step 5: Commit**

```bash
git add docs/design/rebuild/audit/controls.md tests/test_rebuild_audit.py
git commit -m "audit: every dashboard control, what it does and what it calls"
```

### Task 4: Safety list

**Files:**
- Create: `docs/design/rebuild/audit/safety.md`
- Modify: `tests/test_rebuild_audit.py`

**Interfaces:**
- Consumes: `_read`, `_listed`.

- [ ] **Step 1: Write the failing tests**

```python
def test_every_halt_refused_route_is_in_the_safety_list():
    block = re.search(r"HALT_REFUSED_POSTS = \{(.*?)\}", _read("trading_agent/ui.py"), flags=re.S).group(1)
    refused = set(re.findall(r'"(/api/[^"]+)"', block))
    assert refused, "HALT_REFUSED_POSTS not found"
    assert refused <= _listed(_read("docs/design/rebuild/audit/safety.md"))

def test_each_safety_rule_says_where_it_is_enforced_and_tested():
    rows = [r for r in _read("docs/design/rebuild/audit/safety.md").splitlines() if re.match(r"\| S\d+ \|", r)]
    assert len(rows) >= 15
    for r in rows:
        cells = [c.strip() for c in r.strip("|").split("|")]
        assert len(cells) == 5 and all(cells), r
        assert cells[2] in {"Server", "Server and browser", "Browser only"}, r
        assert "tests/" in cells[3] or cells[3] == "No test", r

def test_no_rule_is_browser_only_without_a_note():
    doc = _read("docs/design/rebuild/audit/safety.md")
    if "| Browser only |" in doc:
        assert "## Rules enforced only in the browser" in doc
```

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_rebuild_audit.py -q -k "halt or safety or browser"`
Expected: FAIL, `safety.md` not found.

- [ ] **Step 3: Write `docs/design/rebuild/audit/safety.md`**

One table, five columns: id (`S1`, `S2`, …), rule in plain words, enforced where (`Server`, `Server and browser`, `Browser only`), the test that proves it (path and test name, or `No test`), what the new screens must keep (one line). Cover at least: the Host and Origin check; Live-page-only routes; Demo-only routes (`_demo_only`); each route in `HALT_REFUSED_POSTS`; the typed word HALT; the typed word ENABLE and the green scorecard; review before approve; one order per offer; the budget and per-order limit with the raise delay; the settings the dashboard may never write (`GROWW_LIVE_ORDERS`); the dashboard order path being practice-only; the palette never sending an order; headlines treated as data; secrets redacted in Health errors; the Groww cool-down and the 145 login stop. For every `Browser only` rule add an entry under `## Rules enforced only in the browser` saying what would happen if the new frontend forgot it.

- [ ] **Step 4: Run the tests and see them pass**

Run: `python -m pytest tests/test_rebuild_audit.py -q`
Expected: 11 passed.

- [ ] **Step 5: Commit**

```bash
git add docs/design/rebuild/audit/safety.md tests/test_rebuild_audit.py
git commit -m "audit: every safety rule the dashboard relies on and where it is enforced"
```

### Task 5: Baseline screenshots

**Files:**
- Create: `tools/rebuild_baseline.js`
- Create: `docs/design/rebuild/baseline/` (JPEG files) and `docs/design/rebuild/baseline/README.md`

**Interfaces:**
- Produces: files named `<page>-<tab>-<width>.jpg`, for example `demo-overview-1440.jpg`, that stages 5 to 9 compare against.

- [ ] **Step 1: Write `tools/rebuild_baseline.js`**

A Node script using `require('playwright')`. It takes the base URL as its only argument (default `http://127.0.0.1:8787`), opens `/demo` and clicks through each workspace tab in `WORKSPACES` (`overview`, `deals`, `research`, `paper`, `tools`, `health`), then `/replay` and `/demo/screener`, at widths 1440 and 390 (height 900 and 844), waits for the network to be idle, and saves a full-page JPEG at quality 70 into `docs/design/rebuild/baseline/`. It exits non-zero if any page logs a console error.

- [ ] **Step 2: Run it against the demo dashboard**

Run, in two shells: `python -m trading_agent ui --demo` then `node tools/rebuild_baseline.js`
Expected: 16 files written (8 views at 2 widths), exit code 0.

- [ ] **Step 3: Look at every screenshot**

Open each file. Expected: sample data only, no blank or half-loaded panel. Re-run for any that is.

- [ ] **Step 4: Write `docs/design/rebuild/baseline/README.md`**

Say what the files are, the commit they were taken at (`git rev-parse --short HEAD`), the command that made them, and that they show bundled sample data.

- [ ] **Step 5: Run the checks and commit**

Run: `python -m ruff check . && python -m mypy && python -m pytest -q -n auto`
Expected: all pass.

```bash
git add tools/rebuild_baseline.js docs/design/rebuild/baseline
git commit -m "audit: baseline screenshots of every current dashboard view"
```

### Task 6: Report to the owner

**Files:**
- Create: `docs/design/rebuild/audit/README.md`

- [ ] **Step 1: Write the summary**

One page: the counts (routes, features, controls with and without an id, safety rules), every item under "Not in the design's table", every item under "Candidates to drop, for the owner", every `Browser only` safety rule, and every place the audit contradicts the design document, each with the file and line. End with the questions only the owner can answer, if any.

- [ ] **Step 2: Commit**

```bash
git add docs/design/rebuild/audit/README.md
git commit -m "audit: summary and open questions for the owner"
```
