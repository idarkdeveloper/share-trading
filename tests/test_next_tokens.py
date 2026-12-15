import re
import sys
from pathlib import Path

CSS = Path(__file__).resolve().parent.parent / "trading_agent/ui/next/styles/tokens.css"


def _read() -> str:
    return CSS.read_text(encoding="utf-8")


def _tokens() -> dict[str, str]:
    root = re.search(r":root\s*\{(.*?)\}", _read(), flags=re.S).group(1)
    return {k: v.strip() for k, v in re.findall(r"(--[a-z-]+)\s*:\s*([^;]+);", root)}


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
    "--ground": "#0C1322",
    "--light-blue": "rgba(59,130,246,0.40)",
    "--light-teal": "rgba(73,214,160,0.26)",
    "--light-indigo": "rgba(99,102,241,0.34)",
    "--glass": "rgba(40,62,104,0.45)",
    "--glass-dense": "rgba(13,21,38,0.80)",
    "--edge": "rgba(190,212,245,0.26)",
    "--blur": "18px",
    "--solid": "#182438",
    "--text": "#EDF3FB",
    "--muted": "#B4C2D6",
    "--action": "#2563EB",
    "--on-action": "#FFFFFF",
    "--profit": "#5FE0AC",
    "--loss": "#FF9A9A",
    "--warning": "#F8C257",
    "--radius": "18px",
}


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


def test_one_root_block_and_no_tokens_declared_elsewhere():
    css = _strip_comments(_read())
    assert len(re.findall(r":root\s*\{", css)) == 1
    outside = re.sub(r":root\s*\{.*?\}", "", css, count=1, flags=re.S)
    assert not re.search(r"--[a-z-]+\s*:", outside), "a custom property is declared outside :root"


def test_text_is_readable_on_glass_and_on_the_bare_ground_at_every_light():
    t = _tokens()
    ground = _rgba(t["--ground"])
    for light in ("--light-blue", "--light-teal", "--light-indigo"):
        bare = _over(_rgba(t[light]), ground)
        for surface in (bare, _over(_rgba(t["--glass"]), bare), _over(_rgba(t["--glass-dense"]), bare)):
            for ink in ("--text", "--muted", "--profit", "--loss", "--warning"):
                assert _contrast(_rgba(t[ink]), surface) >= 4.5, (light, ink)


def test_action_and_solid_fallback_are_readable():
    t = _tokens()
    assert _contrast(_rgba(t["--on-action"]), _rgba(t["--action"])) >= 4.5
    for ink in ("--text", "--muted", "--profit", "--loss", "--warning"):
        assert _contrast(_rgba(t[ink]), _rgba(t["--solid"])) >= 4.5


def _decls(body: str) -> set[str]:
    return {re.sub(r"\s+", " ", d.strip()) for d in body.split(";") if d.strip()}


def _fallback_rules() -> dict[str, tuple[str, set[str]]]:
    css = _strip_comments(_read())
    pats = {
        "attribute": r'([^{}]*\[data-effects="reduced"\][^{}]*)\{([^{}]*)\}',
        "supports": r"@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)\s*\{\s*([^{}]*)\{([^{}]*)\}",
        "media": r"@media \(prefers-reduced-transparency: reduce\)\s*\{\s*([^{}]*)\{([^{}]*)\}",
    }
    out = {}
    for name, pat in pats.items():
        m = re.search(pat, css)
        assert m, f"fallback missing: {name}"
        out[name] = (m.group(1), _decls(m.group(2)))
    return out


def test_glass_falls_back_to_solid():
    for name, (selector, decls) in _fallback_rules().items():
        parts = [x.strip() for x in selector.split(",")]
        assert any(x.endswith(".glass") for x in parts), name
        assert any(x.endswith(".glass-dense") for x in parts), name
        for need in ("background: var(--solid)", "backdrop-filter: none", "-webkit-backdrop-filter: none"):
            assert need in decls, (name, need)


GRADIENT = re.compile(
    r"radial-gradient\(\s*ellipse\s+([\d.]+)%\s+([\d.]+)%\s+at\s+([\d.]+)%\s+([\d.]+)%\s*,"
    r"\s*var\((--[a-z-]+)\)\s*,\s*transparent 100%\s*\)"
)


def _lights() -> list[tuple[float, float, float, float, str]]:
    css = _strip_comments(_read())
    body = re.search(r"\bbody\s*\{(.*?)\}", css, flags=re.S).group(1)
    n = body.count("radial-gradient(")
    found = GRADIENT.findall(body)
    assert n == 3 and len(found) == 3, (
        "each of the three radial-gradients needs an explicit 'ellipse A% B% at X% Y%' and a last stop of 'transparent 100%'"
    )
    return [(float(a) / 100, float(b) / 100, float(x) / 100, float(y) / 100, tok) for a, b, x, y, tok in found]


def _backdrop(x: float, y: float, lights, t) -> tuple[float, float, float, float]:
    c = _rgba(t["--ground"])
    for a, b, cx, cy, tok in reversed(lights):  # first listed is on top
        d = (((x - cx) / a) ** 2 + ((y - cy) / b) ** 2) ** 0.5
        if d < 1:
            r, g, bl, alpha = _rgba(t[tok])
            c = _over((r, g, bl, alpha * (1 - d)), c)
    return c


def test_text_is_readable_over_the_real_backdrop():
    t = _tokens()
    lights = _lights()
    n = 80
    best = max(
        (_backdrop(i / n, j / n, lights, t) for i in range(n + 1) for j in range(n + 1)),
        key=_lum,
    )
    blue_alone = _over(_rgba(t["--light-blue"]), _rgba(t["--ground"]))
    assert _lum(best) <= _lum(blue_alone) + 0.002, (_lum(best), _lum(blue_alone))
    for surface in (best, _over(_rgba(t["--glass"]), best), _over(_rgba(t["--glass-dense"]), best)):
        for ink in ("--text", "--muted", "--profit", "--loss", "--warning"):
            assert _contrast(_rgba(t[ink]), surface) >= 4.5, ink


STYLES = CSS.parent
NESTED = (".detail-drawer .glass", ".detail-drawer .glass-dense", "dialog .glass", "dialog .glass-dense", ".section .glass", ".section .glass-dense")


def _rules(css: str) -> list[tuple[list[str], str]]:
    bare = _strip_comments(css)
    return [([x.strip() for x in sel.split(",") if x.strip()], body) for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", bare)]


def test_glass_inside_the_drawer_or_a_dialog_does_not_blur_again():
    hits = [body for sels, body in _rules(_read()) if all(n in sels for n in NESTED)]
    assert hits, "tokens.css must hold one rule that clears the glass of anything placed inside the drawer or a dialog"
    decls = _decls(hits[0])
    for need in ("background: transparent", "backdrop-filter: none", "-webkit-backdrop-filter: none"):
        assert need in decls, need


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


def test_the_tests_catch_tampering(monkeypatch):
    original = _read()
    reduced = re.search(r'\[data-effects="reduced"\] \.glass,.*?\}', original, flags=re.S).group(0)
    mutations = {
        "second :root": original + "\n:root { --muted: #4A5A70; --loss: #803030; }\n",
        "light alpha": original.replace("rgba(59,130,246,0.40)", "rgba(59,130,246,0.10)"),
        "edge red": re.sub(r"--edge: [^;]+;", "--edge: red;", original),
        "reduced rule gutted": original.replace(
            reduced, reduced.replace('[data-effects="reduced"] .glass,\n', "").replace("background: var(--solid);", "")
        ),
    }
    checks = (test_token_values_match_the_design, test_one_root_block_and_no_tokens_declared_elsewhere, test_glass_falls_back_to_solid)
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
