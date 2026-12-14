import re
from pathlib import Path

CSS = Path(__file__).resolve().parent.parent / "trading_agent/ui/next/styles/tokens.css"


def _tokens() -> dict[str, str]:
    root = re.search(r":root\s*\{(.*?)\}", CSS.read_text(encoding="utf-8"), flags=re.S).group(1)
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


def test_token_values_match_the_design():
    t = _tokens()
    assert t["--ground"].upper() == "#0C1322" and t["--action"].upper() == "#2563EB"
    assert t["--glass"].replace(" ", "") == "rgba(40,62,104,0.45)"
    assert t["--glass-dense"].replace(" ", "") == "rgba(13,21,38,0.80)"
    assert t["--loss"].upper() == "#FF9A9A" and t["--blur"] == "18px" and t["--radius"] == "18px"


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


def test_glass_falls_back_to_solid():
    css = CSS.read_text(encoding="utf-8")
    assert '[data-effects="reduced"]' in css
    assert "@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))" in css
    assert "prefers-reduced-transparency" in css
