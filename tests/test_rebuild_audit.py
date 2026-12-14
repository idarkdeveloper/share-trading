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
