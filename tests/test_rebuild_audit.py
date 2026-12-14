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


def test_every_route_has_its_own_row():
    rows = [r for r in _read("docs/design/rebuild/audit/api.md").splitlines() if r.startswith("| `/api/")]
    first_cells = {m.group(1) for r in rows if (m := re.match(r"\| `([^`]+)`", r))}
    assert _routes() <= first_cells, sorted(_routes() - first_cells)


PAGES = (
    "trading_agent/ui/index.html",
    "trading_agent/ui/replay.html",
    "trading_agent/ui/screener.html",
)


def _headings() -> set[str]:
    out = set()
    for page in PAGES:
        for raw in re.findall(r"<h[23][^>]*>(.*?)</h[23]>", _read(page), flags=re.S):
            text = re.sub(r"<[^>]+>", "", raw)
            text = re.sub(r"\$\{[^}]*\}", "", text).strip()
            if text:
                out.add(" ".join(text.split()))
    return out


def _feature_rows() -> list[list[str]]:
    rows = [
        r
        for r in _read("docs/design/rebuild/audit/features.md").splitlines()
        if r.startswith("| ") and not r.startswith("| Feature") and not r.startswith("| ---")
    ]
    return [[c.strip() for c in r.strip("|").split("|")] for r in rows]


def test_every_section_heading_has_a_row():
    # the heading must be the whole first cell of a feature row, not a word that happens to appear elsewhere
    names = {cells[0] for cells in _feature_rows()}
    missing = sorted(h for h in _headings() if h not in names)
    assert not missing, f"sections without a feature row of that exact name in features.md: {missing}"


def test_each_feature_row_has_pages_and_one_destination():
    rows = [
        r
        for r in _read("docs/design/rebuild/audit/features.md").splitlines()
        if r.startswith("| ") and not r.startswith("| Feature") and not r.startswith("| ---")
    ]
    assert len(rows) >= 40
    for r in rows:
        cells = [c.strip() for c in r.strip("|").split("|")]
        assert len(cells) == 5 and all(cells), r
        assert set(p.strip() for p in cells[1].split(",")) <= {"Live", "Demo", "Replay", "Screener"}, r
        assert cells[4] in DESTINATIONS | {"Shell", "Dropped"}, r


def test_nothing_is_dropped_without_the_owner():
    assert "| Dropped |" not in _read("docs/design/rebuild/audit/features.md")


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
        expected = f"{name}: {anonymous} controls without an id"
        found = expected in doc
        assert found, f"controls.md has no line {expected!r} (the scan of {name} finds {anonymous})"


def test_each_control_row_has_four_filled_cells():
    rows = [r for r in _read("docs/design/rebuild/audit/controls.md").splitlines() if r.startswith("| `")]
    assert len(rows) >= 150
    for r in rows:
        cells = [c.strip() for c in r.strip("|").split("|")]
        assert len(cells) == 4 and all(cells), r
        assert cells[1] in {"button", "input", "select", "textarea", "form", "dialog", "details"}, r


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


def test_every_route_in_api_md_still_exists():
    ui = _read("trading_agent/ui.py")
    rows = [r for r in _read("docs/design/rebuild/audit/api.md").splitlines() if r.startswith("| `/")]
    assert rows
    stale = []
    for r in rows:
        route = re.match(r"\| `([^`]+)`", r).group(1)
        if route.startswith(("/api/approvals/", "/replay/api/")):
            continue
        if f'"{route}"' not in ui:
            stale.append(route)
    assert not stale, f"api.md rows for routes that ui.py no longer names: {stale}"


def _page_table_ids(doc: str, page_name: str) -> list[str]:
    """The control ids in the first cells of the table under the `## <page_name>` heading of controls.md."""
    m = re.search(rf"^## {re.escape(page_name)}\n(.*?)(?=^## )", doc, flags=re.S | re.M)
    assert m, f"controls.md has no section for {page_name}"
    return [
        found.group(1)
        for line in m.group(1).splitlines()
        if line.startswith("| `") and (found := re.match(r"\| `([^`]+)` \|", line))
    ]


def test_every_control_id_in_controls_md_still_exists():
    doc = _read("docs/design/rebuild/audit/controls.md")
    for page in PAGES:
        name = page.rsplit("/", 1)[1]
        html = _read(page)
        listed = _page_table_ids(doc, name)
        assert listed, f"no control rows found for {name}"
        stale = sorted(i for i in listed if f'id="{i}"' not in html)
        assert not stale, f"controls.md rows for ids that {name} no longer has: {stale}"
