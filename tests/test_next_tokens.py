import re
import sys
from pathlib import Path

CSS = Path(__file__).resolve().parent.parent / "trading_agent/ui/next/styles/tokens.css"


def _read() -> str:
    return CSS.read_text(encoding="utf-8")


def _tokens() -> dict[str, str]:
    root = re.search(r":root\s*\{(.*?)\}", _read(), flags=re.S).group(1)
    return {k: v.strip() for k, v in re.findall(r"(--[a-z0-9-]+)\s*:\s*([^;]+);", root)}


def _rgba(v: str) -> tuple[float, float, float, float]:
    if v.startswith("#"):
        return (*[int(v[i:i + 2], 16) for i in (1, 3, 5)], 1.0)
    r, g, b, *a = [float(x) for x in re.findall(r"[\d.]+", v)]
    return r, g, b, (a[0] if a else 1.0)


def _over(top, bottom):
    a = top[3]
    return tuple(top[i] * a + bottom[i] * (1 - a) for i in range(3)) + (1.0,)


def _lum(c):
    def f(v):
        return v / 255 / 12.92 if v / 255 <= 0.03928 else ((v / 255 + 0.055) / 1.055) ** 2.4

    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])


def _contrast(a, b):
    hi, lo = sorted((_lum(a), _lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


EXPECTED = {
    "--ground": "#061016",
    "--panel": "#0B1C24",
    "--panel-2": "#112A34",
    "--glass": "var(--panel)",          # kept names; the look is flat since 2026-12-15
    "--glass-dense": "var(--panel-2)",
    "--solid": "var(--panel-2)",
    "--edge": "rgba(126,170,190,0.28)",
    "--edge-strong": "rgba(126,170,190,0.45)",
    "--blur": "0",
    "--text": "#E6F0F4",
    "--muted": "#9DB4BF",
    "--accent": "#7AD7EE",
    "--action": "#2B6577",
    "--action-hover": "#357A8F",
    "--on-action": "#FFFFFF",
    "--profit": "#5FE0AC",
    "--loss": "#FF9A9A",
    "--warning": "#F8C257",
    "--replay": "#C3B1FF",             # the Replay page's violet: the edge and the badge word (2026-12-16)
    "--practice": "#EE82D8",           # the Practice account's orchid: the edge, the badge word and the notice (2026-12-22)
    "--radius": "6px",
    "--radius-sm": "4px",
}
MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace'
INKS = ("--text", "--muted", "--accent", "--profit", "--loss", "--warning", "--replay", "--practice")
SURFACES = ("--ground", "--panel", "--panel-2")


def _same(actual: str, want: str) -> bool:
    if want.startswith("#"):
        return actual.strip().lower() == want.lower()
    if want.startswith("rgba"):
        return (actual.strip().startswith("rgba")
                and [float(x) for x in re.findall(r"[\d.]+", actual)] == [float(x) for x in re.findall(r"[\d.]+", want)])
    return actual.strip() == want


def _strip_comments(css: str) -> str:
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


def test_token_values_match_the_design():
    t = _tokens()
    for name, want in EXPECTED.items():
        assert name in t and _same(t[name], want), (name, t.get(name), want)
    assert t["--font"].startswith('"Inter"')
    assert t["--mono"] == MONO
    assert not [k for k in t if k.startswith("--light")], "the background lights are gone"


def test_one_root_block_and_no_tokens_declared_elsewhere():
    css = _strip_comments(_read())
    phone = "@media (max-width: 699px) { :root {"          # the one exception: a phone's text sizes, and nothing but text sizes
    assert len(re.findall(r":root\s*\{", css)) == 2 and css.count(phone) == 1
    larger = css[css.index(phone) + len(phone):].split("}", 1)[0]
    assert set(re.findall(r"(--[a-z0-9-]+)\s*:", larger)) == {"--fs-1", "--fs-2", "--fs-3"}
    outside = re.sub(r":root\s*\{.*?\}", "", css, count=2, flags=re.S)
    assert not re.search(r"--[a-z0-9-]+\s*:", outside), "a custom property is declared outside :root"


def _resolve(t: dict[str, str], name: str) -> str:
    v = t[name]
    m = re.fullmatch(r"var\((--[a-z0-9-]+)\)", v)
    return _resolve(t, m.group(1)) if m else v


def test_every_ink_is_readable_on_the_ground_the_panel_and_the_raised_panel():
    t = _tokens()
    for surface in SURFACES:
        for ink in INKS:
            ratio = _contrast(_rgba(_resolve(t, ink)), _rgba(_resolve(t, surface)))
            assert ratio >= 4.5, (ink, surface, round(ratio, 2))


def test_the_replay_colour_is_measured_not_assumed_at_least_4_5_to_1_on_every_panel_colour():
    t = _tokens()
    assert t["--replay"].upper() == "#C3B1FF"
    ratios = {surface: _contrast(_rgba(t["--replay"]), _rgba(_resolve(t, surface))) for surface in SURFACES}
    assert all(r >= 4.5 for r in ratios.values()), {k: round(v, 2) for k, v in ratios.items()}


def _hue(c):
    import colorsys
    return colorsys.rgb_to_hsv(c[0] / 255, c[1] / 255, c[2] / 255)[0] * 360


def test_the_practice_colour_is_measured_not_assumed_at_least_4_5_to_1_on_every_panel_colour_and_unlike_every_other_signal_colour():
    t = _tokens()
    assert t["--practice"].upper() == "#EE82D8"
    ratios = {surface: _contrast(_rgba(t["--practice"]), _rgba(_resolve(t, surface))) for surface in SURFACES}
    assert all(r >= 4.5 for r in ratios.values()), {k: round(v, 2) for k, v in ratios.items()}
    assert {k: round(v, 2) for k, v in ratios.items()} == {"--ground": 8.07, "--panel": 7.31, "--panel-2": 6.28}
    mine = _hue(_rgba(t["--practice"]))
    for other in ("--accent", "--action", "--profit", "--loss", "--warning", "--replay"):   # at least 40 degrees round the colour wheel from each
        gap = abs(mine - _hue(_rgba(t[other])))
        assert min(gap, 360 - gap) >= 40, (other, round(min(gap, 360 - gap)))
        assert t[other].upper() != t["--practice"].upper()


def test_action_buttons_and_the_kept_panel_names_are_readable():
    t = _tokens()
    for action in ("--action", "--action-hover"):
        assert _contrast(_rgba(t["--on-action"]), _rgba(t[action])) >= 4.5, action
    for kept in ("--glass", "--glass-dense", "--solid"):   # the kept names point at flat panel colours
        for ink in INKS:
            assert _contrast(_rgba(_resolve(t, ink)), _rgba(_resolve(t, kept))) >= 4.5, (kept, ink)


def test_the_page_is_one_flat_colour_with_no_lights_and_no_gradients():
    css = _strip_comments(_read())
    assert "gradient" not in css and "--light" not in css
    body = re.search(r"\bbody\s*\{(.*?)\}", css, flags=re.S).group(1)
    assert "background-color: var(--ground)" in body and "background-image" not in body and "background-attachment" not in body


def _decls(body: str) -> set[str]:
    return {re.sub(r"\s+", " ", d.strip()) for d in body.split(";") if d.strip()}


STYLES = CSS.parent
NESTED = (".detail-drawer .glass", ".detail-drawer .glass-dense", "dialog .glass", "dialog .glass-dense", ".section .glass", ".section .glass-dense")


def _rules(css: str) -> list[tuple[list[str], str]]:
    bare = _strip_comments(css)
    return [([x.strip() for x in sel.split(",") if x.strip()], body) for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", bare)]


def test_panels_inside_a_section_the_drawer_or_a_dialog_are_hairline_boxes_on_their_parent():
    hits = [body for sels, body in _rules(_read()) if all(n in sels for n in NESTED)]
    assert hits, "tokens.css must hold one rule that clears the fill of a panel placed inside the drawer, a dialog or a section"
    assert "background: transparent" in _decls(hits[0])


def test_there_is_no_backdrop_filter_or_blur_anywhere_in_the_next_styles():
    for f in sorted(STYLES.glob("*.css")):
        bare = _strip_comments(f.read_text(encoding="utf-8"))
        assert not re.search(r"backdrop-filter|blur\(|@supports not|data-effects|data-dialog-open", bare), f.name


def test_only_tokens_css_sets_glass_backgrounds_and_the_shell_panels_use_the_glass_classes():
    seen = []
    for f in sorted(STYLES.glob("*.css")):
        if f.name == "tokens.css":
            continue
        seen.append(f.name)
        for sels, body in _rules(f.read_text(encoding="utf-8")):
            if any(".glass" in x for x in sels):   # also matches .glass-dense
                assert not re.search(r"(^|;|\s)(background|background-color|background-image|backdrop-filter|-webkit-backdrop-filter)\s*:", body), (f.name, sels)
            for x in sels:   # the sidebar and the header take their look from .glass, not from a rule of their own
                if re.search(r"(^|[\s>+~])((?:nav)?#nav|header)(?![\w-])[^\s>+~]*$", x):   # the last compound is the nav or the header, alone or after any ancestors
                    assert not re.search(r"(^|;|\s)(background[\w-]*|backdrop-filter|-webkit-backdrop-filter)\s*:", body), (f.name, x)
    assert "layout.css" in seen and "components.css" in seen
    html = (STYLES.parent / "index.html").read_text(encoding="utf-8")
    assert re.search(r'<nav id="nav" class="glass"', html) and re.search(r'<header class="glass"', html)


def _hard_coded_fills(css: str) -> list[str]:
    """Background declarations whose value holds a hard-coded colour (hex, rgb, hsl or a colour name other than transparent)."""
    bad = []
    for sels, body in _rules(css):
        for m in re.finditer(r"(?:^|;)\s*(background[\w-]*)\s*:\s*([^;]+)", body):
            value = m.group(2)
            if re.search(r"#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:white|black|red|blue|green|gray|grey)\b", value):
                bad.append(f"{sels[0]} {{ {m.group(1)}: {value.strip()} }}")
    return bad


def test_panel_fills_outside_tokens_css_use_only_the_panel_tokens():
    seen = []
    for f in sorted(STYLES.glob("*.css")):
        if f.name == "tokens.css":
            continue
        seen.append(f.name)
        assert _hard_coded_fills(f.read_text(encoding="utf-8")) == [], f.name
    assert {"layout.css", "components.css", "tables.css", "charts.css", "pages.css"} <= set(seen)


def test_a_hard_coded_fill_would_be_caught():
    assert _hard_coded_fills(".metric { background: #0A1920; }")
    assert _hard_coded_fills(".metric { border: 0; background-color: rgba(1,2,3,0.5) }")
    assert _hard_coded_fills(".metric { background: linear-gradient(red, blue) }")
    assert not _hard_coded_fills(".metric { background: var(--panel); } .x { background: transparent; } .y { background: none }")


def _page_css(name: str) -> str:
    return _strip_comments((STYLES / name).read_text(encoding="utf-8"))


def test_a_tile_figure_may_wrap_and_never_forces_the_page_sideways():
    pages = _page_css("pages.css")
    for sels, body in _rules(pages):
        if any(x.endswith(".metric-value") for x in sels):
            assert "nowrap" not in body, sels   # nowrap lives only on the small sign-and-arrow span
    value = " ".join(body for sels, body in _rules(pages) if ".ov-tiles .metric-value" in sels)
    assert re.search(r"font-size:\s*clamp\(15px,\s*1\.25vw,\s*20px\)", value) and "overflow-wrap: break-word" in value, value
    assert re.search(r"\.ov-tiles \.metric-value \.nb[^{}]*\{[^}]*white-space:\s*nowrap", pages)
    assert ".pf-tiles .metric-value" in value or any(".pf-tiles .metric-value" in sels for sels, _ in _rules(pages))   # the Portfolio tiles share the rule
    assert "@media (min-width: 1600px)" in pages and "repeat(6," in pages.split("@media (min-width: 1600px)")[1].split("}")[0]
    assert "min-width: 1440px" not in pages


def test_the_sub_line_is_nowrap_only_on_its_dotted_parts():
    css = _page_css("pages.css") + _page_css("components.css")
    for sels, body in _rules(css):
        if any(x.endswith(".metric-sub") for x in sels):
            assert "nowrap" not in body, sels


def test_mode_badge_keeps_the_server_sentence_in_sentence_case_and_toast_mark_is_not_upper_cased():
    css = _page_css("components.css") + _page_css("charts.css")
    rules = _rules(css)
    plain = " ".join(b for sels, b in rules if ".mode-badge" in sels)
    assert "text-transform: none" in plain and "uppercase" not in plain
    only_words = [b for sels, b in rules if sels and all(x.startswith(".mode-banner[data-badge=") for x in sels)]
    assert only_words and all("uppercase" in b for b in only_words)
    assert "text-transform: none" in " ".join(b for sels, b in rules if ".toast-mark" in sels)
    assert not any(".toast-mark" in x and "uppercase" in b for sels, b in rules for x in sels if len(sels) > 1)


def test_the_company_cell_never_breaks_mid_symbol():
    pages = _page_css("pages.css")
    cell = " ".join(b for sels, b in _rules(pages) if ".ov-table td:nth-child(2)" in sels)
    assert "white-space: nowrap" in cell and "overflow-wrap: normal" in cell, cell


def test_wide_tables_are_cards_where_they_do_not_fit_and_no_figure_breaks_in_the_middle():
    """On a phone the figures ran off the right edge, and prices broke across lines ("₹34 / 5.1 / 0"). Each row is a card there, and each figure names itself from data-label."""
    pages, deals = _page_css("pages.css"), _page_css("deals.css")
    assert ".ov-table td { white-space: normal; overflow-wrap: break-word; }" in pages
    holdings = pages[pages.index("@media (max-width: 1023px) {\n  .pf-table { max-height: none"):]
    assert ".pf-table tbody { display: grid;" in holdings and holdings.count("content: attr(data-label)") >= 2
    phone = deals[deals.index("@media (max-width: 699px) {\n  .dx-table {"):]
    assert "min-width: 0" in phone and "content: attr(data-label)" in phone
    for name, css in (("pages.css", holdings), ("deals.css", phone)):
        for rule in re.findall(r"thead \{[^}]*\}", css):
            assert "display: none" not in rule, f"{name}: the headings stay in the page for a screen reader"


def test_the_tests_catch_tampering(monkeypatch):
    original = _read()
    mutations = {
        "second :root": original + "\n:root { --muted: #4A5A70; --loss: #803030; }\n",
        "panel alpha": original.replace("--panel: #0B1C24;", "--panel: rgba(11,28,36,0.5);"),
        "edge red": re.sub(r"--edge: [^;]+;", "--edge: red;", original),
        "a light came back": original.replace("--ground: #061016;", "--ground: #061016;\n  --light-blue: rgba(59,130,246,0.40);"),
        "dim muted": original.replace("--muted: #9DB4BF;", "--muted: #4A5A70;"),
        "gradient body": original.replace("background-color: var(--ground);", "background-color: var(--ground);\n  background-image: radial-gradient(circle, red, transparent);"),
    }
    checks = (test_token_values_match_the_design, test_one_root_block_and_no_tokens_declared_elsewhere,
              test_every_ink_is_readable_on_the_ground_the_panel_and_the_raised_panel, test_the_page_is_one_flat_colour_with_no_lights_and_no_gradients)
    for name, css in mutations.items():
        assert css != original, name
        failed = False
        with monkeypatch.context() as m:
            m.setattr(sys.modules[__name__], "_read", lambda css=css: css)
            for check in checks:
                try:
                    check()
                except AssertionError:
                    failed = True
        assert failed, f"no test noticed: {name}"


def test_the_eight_pages_float_in_one_bar_at_the_bottom_with_room_kept_for_it():
    css = _strip_comments((STYLES / "layout.css").read_text(encoding="utf-8"))
    nav = re.search(r"(?m)^#nav \{([^}]*)\}", css).group(1)
    assert "position: fixed" in nav and "bottom: 12px" in nav
    assert "repeat(8, minmax(0, 104px))" in css and "repeat(4, minmax(0, 1fr))" in css   # eight in a row; four and More on a phone
    # since 1 Jan 2027 the owner wants one row on a phone: the last four pages wait behind More, there and nowhere else
    hides = re.findall(r"(?m)^(\s*)(#nav[^{]*)\{[^}]*display:\s*none", css)
    assert [(i, s.strip()) for i, s in hides] == [("", "#nav-more"), ("  ", "#nav:not([data-open]) li:nth-child(n+5)")], hides
    phone = css[css.index("#nav-more { display: none; }"):]
    assert re.match(r"#nav-more \{ display: none; \}\s*@media \(max-width: 699px\) \{", phone), "More is drawn, and pages wait behind it, on a phone only"
    assert re.search(r"#nav a, #nav-more \{ min-height: 48px", css), "More is as tall as the pages beside it"
    assert "scroll-padding-bottom: var(--dock)" in css and re.search(r"\.shell \{ padding: 12px 12px var\(--dock\)", css)   # nothing is left behind the bar
    assert "bottom: var(--dock)" in (STYLES / "charts.css").read_text(encoding="utf-8")   # the short messages stay above it


def test_no_text_is_under_12_px_and_a_phone_gets_larger_text():
    """Three sizes for the small text, in one place (2027-01-02). Before this, labels were 10 or 11 px on every screen."""
    css = _read()
    laptop = {k: int(v[:-2]) for k, v in _tokens().items() if k.startswith("--fs-")}
    assert laptop == {"--fs-1": 12, "--fs-2": 13, "--fs-3": 14}
    block = re.search(r"@media \(max-width: 699px\) \{ :root \{([^}]*)\} \}", css).group(1)
    phone = {k: int(v) for k, v in re.findall(r"(--fs-\d): (\d+)px", block)}
    assert phone == {k: v + 1 for k, v in laptop.items()}
    small = []
    for sheet in sorted(CSS.parent.glob("*.css")):
        for n, line in enumerate(sheet.read_text(encoding="utf-8").splitlines(), 1):
            sizes = re.findall(r"font-size:\s*(?:clamp\()?(\d+(?:\.\d+)?)px", line)
            small += [f"{sheet.name}:{n}: {px} px" for px in sizes if 0 < float(px) < 12]
    assert small == []
    for script in sorted((CSS.parent.parent / "components").glob("*.js")):      # a chart draws its own labels
        assert not [px for px in re.findall(r"fontSize:\s*(\d+)", script.read_text(encoding="utf-8")) if int(px) < 12], script.name


def test_the_paper_accounts_are_cards_on_a_phone_and_every_figure_keeps_its_name():
    css = (CSS.parent / "strategy.css").read_text(encoding="utf-8")
    page = (CSS.parent.parent / "pages/strategy.js").read_text(encoding="utf-8")
    cards = css[css.index("the six paper accounts as cards"):]
    assert "@media (max-width: 1023px)" in cards and "content: attr(data-label)" in cards
    assert "min-width: 0" in re.search(r'#page \.sg-table\[aria-label="The six paper accounts"\] table \{([^}]*)\}', cards).group(1)   # else the 880 px floor keeps the sideways scroll
    assert "display: none" not in cards            # the headings stay for a screen reader
    for label in ("Value", "Worst fall", "Charges", "Rebalances", "Since"):
        assert f'data-label="{label}"' in page, label
    assert 'r.ret, "right", "Return"' in page and 'r.gap, "right", "Gap to its fund"' in page
