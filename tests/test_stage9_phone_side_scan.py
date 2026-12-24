"""Stage 9, Part A close: the phone side gains no settings power. The phone services and bridge (``trading_agent/app_*.py``) and the
Telegram files (``trading_agent/telegram*.py``) must not save settings, enable real orders, set the budget or the per-order limit, or
hold a new POST route for any of them.

The scan reads the SYNTAX TREE, not the text, so it does not depend on one spelling. It looks at every name a file uses: plain names,
attributes (``x.set_budget`` whatever x is, so ``approvals = ...; f = approvals.set_budget`` is caught at the attribute), import
names and their ``as`` aliases, parameter and keyword names, function and class names, and every string (so ``getattr(o, "set_budget")``
and a dictionary key are caught); strings built with ``+`` or an f-string of constants are put together first. Ways of making a name
at run time (``getattr`` with a name that is not a plain string, ``eval``, ``exec``, ``__import__``, ``globals``, ``vars``,
``attrgetter``, ``methodcaller``, an ``importlib`` call anywhere but the bridge's one fixed preload list) are refused outright, so a
name cannot be hidden by building it. Its limit, plainly: it cannot prove that no code anywhere reaches a setter by a route that
uses none of these (for example a subprocess that runs the command line); the command line has no such command (the plan's engine
fact 12) and the words are checked there by ``test_the_phone_and_chat_surfaces_never_call_these_functions``.
Fakes and source text only: nothing is run, no network."""
import ast
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent / "trading_agent"

# What the phone side must never name. Setters of the saved settings, the approvals switch, the budget and the per-order limit; the
# typed words that unlock them; the files they write; the dashboard routes that reach them.
FORBIDDEN = (
    "save_settings", "update_settings", "_update_settings_locked", "_plan_env_save", "_replace_file", "EDITABLE_ENV_KEYS",
    "api_enable", "api_budget", "api_max_order", "set_live_enabled", "set_budget", "set_max_order_pct",
    "confirm_off", "confirm_real", "OFF_WORD", "AUTO_TRADE_REAL_WORD",
    "SWITCH_FILE", "BUDGET_FILE", "live_budget.json", "live_approval.json",
    "/api/settings", "/api/approvals/enable", "/api/approvals/budget", "/api/approvals/max-order",
)
# Ways of building a name at run time: refused wherever they appear.
DYNAMIC_NAMES = {"eval", "exec", "compile", "__import__", "globals", "locals", "vars", "attrgetter", "methodcaller", "__dict__",
                 "__getattribute__", "__getattr__"}
ATTR_BUILTINS = {"getattr", "setattr", "hasattr", "delattr"}
NINE_POST_ROUTES = {"/v1/stop", "/v1/review", "/v1/approve", "/v1/reject", "/v1/pair", "/v1/lookup",
                    "/v1/practice", "/v1/ask", "/v1/research"}


def phone_files(root: Path = ROOT) -> list[Path]:
    return sorted([*root.glob("app_*.py"), *root.glob("telegram*.py")])


def _fold(node: ast.AST) -> str | None:
    """The text of a string made only of constants (joined with + or an f-string with no filled-in part), else None."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = _fold(node.left), _fold(node.right)
        return left + right if left is not None and right is not None else None
    if isinstance(node, ast.JoinedStr) and all(isinstance(v, ast.Constant) for v in node.values):
        return "".join(str(v.value) for v in node.values if isinstance(v, ast.Constant))
    return None


def scan_source(text: str, name: str = "<source>", *, bridge_preload: bool = False) -> list[str]:
    """Every problem found in one file's text, as short sentences naming the line. ``bridge_preload`` allows the one
    ``importlib.import_module`` of ``app_bridge._preload``."""
    tree = ast.parse(text, filename=name)
    problems: list[str] = []

    def bad(node: ast.AST, why: str) -> None:
        problems.append(f"{name}:{getattr(node, 'lineno', 0)}: {why}")

    def check_word(node: ast.AST, word: str | None, kind: str) -> None:
        if word:
            for f in FORBIDDEN:
                if f in word:
                    bad(node, f"{kind} names {f!r}")

    preload_nodes: set[int] = set()
    if bridge_preload:
        for fn in ast.walk(tree):
            if isinstance(fn, ast.FunctionDef) and fn.name == "_preload":
                preload_nodes = {id(n) for n in ast.walk(fn)}
    for node in ast.walk(tree):
        if isinstance(node, ast.Name):
            check_word(node, node.id, "name")
            if node.id in DYNAMIC_NAMES:
                bad(node, f"builds a name at run time ({node.id})")
        elif isinstance(node, ast.Attribute):
            check_word(node, node.attr, "attribute")
            if node.attr in DYNAMIC_NAMES - {"compile"}:   # re.compile is ordinary; the builtin compile is a Name
                bad(node, f"builds a name at run time (.{node.attr})")
        elif isinstance(node, ast.alias):
            check_word(node, node.name, "import")
            check_word(node, node.asname, "import alias")
            if node.name in DYNAMIC_NAMES:
                bad(node, f"imports {node.name}")
        elif isinstance(node, ast.ImportFrom):
            check_word(node, node.module, "import")
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            check_word(node, node.name, "definition")
        elif isinstance(node, ast.arg):
            check_word(node, node.arg, "parameter")
        elif isinstance(node, ast.keyword):
            check_word(node, node.arg, "keyword")
        elif isinstance(node, (ast.Constant, ast.BinOp, ast.JoinedStr)):
            word = _fold(node)
            if isinstance(node, ast.Constant) and not isinstance(node.value, str):
                continue
            check_word(node, word, "string")
        if isinstance(node, ast.Call):
            fn = node.func
            fname = fn.id if isinstance(fn, ast.Name) else fn.attr if isinstance(fn, ast.Attribute) else ""
            if fname in ATTR_BUILTINS:
                if len(node.args) < 2 or _fold(node.args[1]) is None or not isinstance(node.args[1], ast.Constant):
                    bad(node, f"{fname} with a name that is not a plain string")
            if fname in ("import_module", "reload") and id(node) not in preload_nodes:
                bad(node, "imports a module by a name built at run time")
    # a fixed list read by the preload is the one place a module name is built; it must be plain strings
    return sorted(set(problems))


def scan_tree(root: Path = ROOT) -> list[str]:
    out: list[str] = []
    for f in phone_files(root):
        out += scan_source(f.read_text(encoding="utf-8"), f.name, bridge_preload=(f.name == "app_bridge.py"))
    return out


def test_the_phone_side_has_no_settings_or_approval_limit_power():
    assert scan_tree() == []


def test_the_scan_reads_the_files_it_should():
    names = {f.name for f in phone_files()}
    assert {"app_bridge.py", "app_actions.py", "app_api.py", "app_views.py", "app_requests.py", "app_http.py",
            "telegram_bot.py"} <= names
    assert all((ROOT / n).exists() for n in names)


# -- the scan itself: each spelling must be caught (these are the permanent mutation proofs) ----------------------------------------

@pytest.mark.parametrize("snippet", [
    "app.save_settings({})",
    "f = app.save_settings\nf({})",                                  # aliasing a bound method: the attribute is still named
    "from .ui import App as A\nA.update_settings",                   # a different attribute spelling
    "from .live_approval import api_budget as harmless\nharmless(1, 2)",   # aliased on import
    "from .live_approval import api_enable",
    "import trading_agent.live_offers as lo\nlo.set_budget(d, 1, now)",
    "ap.set_max_order_pct(d, 5, now)",
    "x = getattr(approvals, 'set_live_enabled')",                    # a string name
    "x = getattr(approvals, 'set_' + 'budget')",                     # a name put together from constants
    "x = getattr(approvals, name)",                                  # a name not fixed in the source
    "x = getattr(approvals, f'set_{kind}')",
    "post({'confirm_off': 'OFF'})",                                  # the typed-word field, as a key
    "post(confirm_off='OFF')",                                       # as a keyword
    "def go(confirm_real): pass",                                    # as a parameter
    "u = '/api/settings'",
    "u = '/api/' + 'approvals/budget'",
    "u = f'/api/approvals/max-order'",
    "p = d / 'live_budget.json'",
    "p = d / BUDGET_FILE",
    "h = {'save_settings': 1}",
    "import importlib\nimportlib.import_module(name)",             # a module chosen at run time
    "eval('1')",
    "g = globals()",
    "import operator\nf = operator.attrgetter('x')",
    "class H:\n    def save_settings(self): pass",
])
def test_the_scan_catches_every_spelling(snippet):
    assert scan_source(snippet), snippet


def test_the_scan_lets_ordinary_code_through():
    ok = ("import os\nflags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)\n"
          "from . import killswitch, live_approval\nlive_approval.api_state(settings)\nkillswitch.engage(settings, by='phone')\n"
          "mode = getattr(ap, 'mode', None)\n")
    assert scan_source(ok) == []


def test_the_preload_is_the_only_place_a_module_is_imported_by_a_built_name():
    fn = "import importlib\ndef _preload():\n    for n in ('a',):\n        importlib.import_module(n)\n"
    assert scan_source(fn, bridge_preload=True) == []
    assert scan_source(fn) != []
    other = fn + "def other(n):\n    importlib.import_module(n)\n"
    assert scan_source(other, bridge_preload=True) != []


def test_the_scan_is_not_fooled_by_a_scratch_copy_with_a_planted_call(tmp_path):
    """The mutation check, kept: a copy of the real files with one planted call fails; the untouched copy passes."""
    for f in phone_files():
        (tmp_path / f.name).write_text(f.read_text(encoding="utf-8"), encoding="utf-8")
    assert scan_tree(tmp_path) == []
    target = tmp_path / "app_bridge.py"
    original = target.read_text(encoding="utf-8")
    for planted in ("\n_x = lambda ap: ap.set_budget\n", "\nfrom .ui import App as _A\n_y = _A.save_settings\n",
                    "\nfrom .live_approval import api_max_order as _m\n"):
        target.write_text(original + planted, encoding="utf-8")
        assert scan_tree(tmp_path), planted
    target.write_text(original, encoding="utf-8")
    assert scan_tree(tmp_path) == []


# -- no new POST route ----------------------------------------------------------------------------------------------------------------

def test_the_action_service_has_exactly_its_nine_post_routes():
    from trading_agent import app_actions, app_requests
    assert set(app_actions.ROUTES) == NINE_POST_ROUTES
    assert set(app_requests.KINDS) == {r.rsplit("/", 1)[1] for r in NINE_POST_ROUTES}


def test_only_the_action_service_answers_a_post_and_no_file_names_a_dashboard_route():
    for f in phone_files():
        tree = ast.parse(f.read_text(encoding="utf-8"), filename=f.name)
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name == "do_POST":
                assert f.name == "app_actions.py", f"{f.name}:{node.lineno} defines do_POST"
            if isinstance(node, ast.Assign):
                for t in node.targets:
                    if isinstance(t, ast.Name) and t.id == "do_POST" and f.name != "app_actions.py":
                        # the read-only API refuses every method but GET: do_POST must be its refusal and nothing else
                        assert f.name == "app_api.py" and isinstance(node.value, ast.Name) and node.value.id == "_refuse", \
                            f"{f.name}:{node.lineno} assigns do_POST"
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                assert not node.value.startswith("/api/"), f"{f.name}:{node.lineno} names a dashboard route {node.value!r}"
                assert not re.match(r"^/(demo|replay)/api/", node.value), f"{f.name}:{node.lineno} names a dashboard route"


def test_every_phone_route_string_is_one_of_the_known_routes():
    from trading_agent import app_actions, app_api
    known = set(app_actions.ROUTES) | set(app_api._ROUTES) | {"/v1/", "/v1/requests/", "/v1/requests/<id>"}
    for f in phone_files():
        tree = ast.parse(f.read_text(encoding="utf-8"), filename=f.name)
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and re.fullmatch(r"/v1/[a-z/<>]*", node.value):
                assert node.value in known, f"{f.name}:{node.lineno} names {node.value!r}"
