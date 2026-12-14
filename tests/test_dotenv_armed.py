"""parse_dotenv, broker_choice and armed: the pure pieces the dashboard's REAL-word guard judges the saved .env with."""
import random

import pytest

from trading_agent.config import arming_needs_word, armed, broker_choice, decode_dotenv, fold_keys, load_settings, parse_dotenv, persisted_flags

VARS = ("AUTO_TRADE", "GROWW_LIVE_ORDERS", "BROKER", "GROWW_ACCESS_TOKEN", "GROWW_API_KEY", "GROWW_API_SECRET",
        "GROWW_TOTP_SECRET", "ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY", "MARKET", "STATE_DIR")


def clean_env(monkeypatch):
    """Take the variables out of the process environment for this test and restore them after it."""
    for name in VARS:
        monkeypatch.setenv(name, "x")
        monkeypatch.delenv(name)


def test_parse_dotenv_line_rules():
    text = ('# a comment\n\nNO_EQUALS\n  A = 1 \nB="two"\nC=\'three\'\nD="a=b"\nA=second\n#E=4\nF=\n'
            'G="x\n')
    got = parse_dotenv(text)
    assert got == {"A": "1", "B": "two", "C": "three", "D": "a=b", "F": "", "G": "x"}   # the first A wins


T = "GROWW_ACCESS_TOKEN=tok\n"
LIVE = "GROWW_LIVE_ORDERS=true\n"
# (file text, the broker the rule gives, whether a watch started from it places real Groww orders by itself).
# The expectations are written by hand from the rule: BROKER if set, else Groww when a token (or key with a secret or
# TOTP) is there, else Alpaca when both its keys are, else local; armed = AUTO_TRADE on, GROWW_LIVE_ORDERS on, Groww.
CASES = [
    (T + LIVE + "AUTO_TRADE=true\n", "groww", True),
    ("GROWW_API_KEY=k\nGROWW_API_SECRET=s\n" + LIVE + "AUTO_TRADE=true\n", "groww", True),
    ("GROWW_API_KEY=k\nGROWW_TOTP_SECRET=t\n" + LIVE + "AUTO_TRADE=1\n", "groww", True),
    ("GROWW_API_KEY=k\n" + LIVE + "AUTO_TRADE=true\n", "local", False),                 # a key alone is no login
    ("BROKER=local\n" + T + LIVE + "AUTO_TRADE=true\n", "local", False),
    ("BROKER=groww\n" + LIVE + "AUTO_TRADE=true\n", "groww", True),                      # no credentials, still Groww
    ("ALPACA_API_KEY_ID=a\nALPACA_API_SECRET_KEY=b\n" + LIVE + "AUTO_TRADE=true\n", "alpaca", False),
    (T + LIVE + "AUTO_TRADE=TRUE\n", "groww", True),
    (T + LIVE + "AUTO_TRADE=yes\n", "groww", True),
    (T + LIVE + "AUTO_TRADE=false\n", "groww", False),
    (T + "GROWW_LIVE_ORDERS=false\nAUTO_TRADE=true\n", "groww", False),
    (T + "AUTO_TRADE=true\n", "groww", False),
    ("GROWW_ACCESS_TOKEN=\n" + LIVE + "AUTO_TRADE=true\n", "local", False),              # an empty token is none
    ("MARKET=us\n" + T + LIVE + "AUTO_TRADE=true\n", "groww", True),                     # the market plays no part
    ("", "local", False),
    ("AUTO_TRADE=false\nAUTO_TRADE=true\n" + T + LIVE, "groww", False),                  # the first of a repeated key wins
    ("AUTO_TRADE=true\nAUTO_TRADE=false\n" + T + LIVE, "groww", True),
    ('GROWW_ACCESS_TOKEN="tok"\nGROWW_LIVE_ORDERS="true"\nAUTO_TRADE=\'true\'\n', "groww", True),   # quotes
    ("GROWW_ACCESS_TOKEN = tok\nGROWW_LIVE_ORDERS = true\nAUTO_TRADE = true\n", "groww", True),    # spaces around =
    ("export GROWW_ACCESS_TOKEN=tok\nexport GROWW_LIVE_ORDERS=true\nexport AUTO_TRADE=true\n", "local", False),   # not keys
    ("AUTO_TRADE=\n" + LIVE + T, "groww", False),                                          # an empty value is off
    ("# AUTO_TRADE=true\n" + LIVE + T + "no equals sign\n", "groww", False),              # comments and junk lines
]


@pytest.mark.parametrize("text,broker,is_armed", CASES)
def test_the_rule_gives_the_hand_written_answer_and_load_settings_agrees(text, broker, is_armed, tmp_path, monkeypatch):
    values = parse_dotenv(text)
    assert broker_choice(values.get) == broker and armed(values.get) is is_armed
    clean_env(monkeypatch)
    f = tmp_path / ".env"
    f.write_text(text, encoding="utf-8")
    s = load_settings(dotenv=f)
    assert s.broker == broker and bool(s.auto_trade and s.groww_live_orders and s.use_groww) is is_armed


def test_an_invalid_broker_is_returned_as_it_is_and_load_settings_refuses_it(tmp_path, monkeypatch):
    text = "BROKER=xyz\n" + T + LIVE + "AUTO_TRADE=true\n"
    assert broker_choice(parse_dotenv(text).get) == "xyz" and armed(parse_dotenv(text).get) is False
    clean_env(monkeypatch)
    f = tmp_path / ".env"
    f.write_text(text, encoding="utf-8")
    with pytest.raises(SystemExit):
        load_settings(dotenv=f)


def test_a_bom_first_line_is_read_through_decode_dotenv(tmp_path, monkeypatch):
    data = b"\xef\xbb\xbfAUTO_TRADE=true\n" + (T + LIVE).encode()
    assert armed(parse_dotenv(decode_dotenv(data)).get) is True
    assert "AUTO_TRADE" not in parse_dotenv(data.decode("utf-8"))   # undecoded, the first key is wrong: why the callers decode
    clean_env(monkeypatch)
    f = tmp_path / ".env"
    f.write_bytes(data)
    s = load_settings(dotenv=f)
    assert s.auto_trade and s.groww_live_orders and s.use_groww


def test_fold_keys_upper_cases_and_the_first_across_cases_wins():
    assert fold_keys({"auto_trade": "false", "AUTO_TRADE": "true", "Broker": "groww"}) == {"AUTO_TRADE": "false", "BROKER": "groww"}
    assert list(fold_keys(parse_dotenv("b=1\nA=2\nB=3\n")).items()) == [("B", "1"), ("A", "2")]
    mixed = "auto_trade=true\nBroker=groww\ngroww_access_token=t\nGroww_Live_Orders=true\n"
    assert armed(fold_keys(parse_dotenv(mixed)).get) is True       # the way a Windows watch reads these names
    assert armed(parse_dotenv(mixed).get) is False                 # the loader itself is case-sensitive: unchanged
    assert armed(fold_keys(parse_dotenv("auto_trade=false\nAUTO_TRADE=true\n" + T + LIVE)).get) is False
    assert armed(fold_keys(parse_dotenv("AUTO_TRADE=true\nauto_trade=false\n" + T + LIVE)).get) is True


B = "GROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\n"
# (before, after, the word is needed). A file is judged on each reading of it (exact = the loader on Linux and macOS,
# folded = the loader on Windows), and each reading is compared with itself.
PAIRS = [
    (B + "AUTO_TRADE=false\n", B + "AUTO_TRADE=true\n", True),                                  # a plain arm
    (B + "AUTO_TRADE=true\n", B + "AUTO_TRADE=true\nBSE_DEALS=false\n", False),                  # armed under both before and after
    (B + "auto_trade=false\nAUTO_TRADE=true\n", B + "auto_trade=false\nAUTO_TRADE=true\nBSE_DEALS=false\n", False),   # armed under exact only
    (B + "auto_trade=true\n", B + "auto_trade=true\nBSE_DEALS=false\n", False),               # armed under folded only
    (B + "auto_trade=false\nAUTO_TRADE=false\n", B + "auto_trade=false\nAUTO_TRADE=true\n", True),   # newly armed under exact only
    (B + "auto_trade=false\n", B + "auto_trade=true\n", True),                                 # newly armed under folded only
    (B + "AUTO_TRADE=true\n", B + "AUTO_TRADE=false\n", False),                                # disarm
    (B + "AUTO_TRADE=true\nBSE_DEALS=true\n", B + "AUTO_TRADE=true\nBSE_DEALS=false\n", False),   # unrelated change while armed
    (B + "AUTO_TRADE=false\nBSE_DEALS=true\n", B + "AUTO_TRADE=false\nBSE_DEALS=false\n", False),   # unrelated change while not armed
    (B + "AUTO_TRADE=false\nauto_trade=true\n", B + "AUTO_TRADE=true\nauto_trade=true\n", True),    # mixed case, one order
    (B + "auto_trade=true\nAUTO_TRADE=false\n", B + "auto_trade=true\nAUTO_TRADE=true\n", True),    # mixed case, the other
    ("AUTO_TRADE=false\nGROWW_LIVE_ORDERS=true\n", "AUTO_TRADE=true\nGROWW_LIVE_ORDERS=true\n", False),   # no Groww login: local
    ("groww_live_orders=false\n" + B + "AUTO_TRADE=false\n", "groww_live_orders=false\n" + B + "AUTO_TRADE=true\n", True),
    ("broker=local\nBROKER=groww\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=false\n", "broker=local\nBROKER=groww\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n", True),
    ("groww_access_token=\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=false\n", "groww_access_token=\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n", True),
]


@pytest.mark.parametrize("before,after,needs", PAIRS)
def test_arming_needs_the_word_when_either_reading_becomes_armed(before, after, needs):
    assert arming_needs_word(before, after) is needs


def test_the_two_readings_can_disagree_and_each_is_judged_on_its_own():
    # (text, armed by the Linux reading, armed by the Windows reading), written by hand
    rows = [
        (B + "auto_trade=false\nAUTO_TRADE=true\n", True, False),    # the loader on Linux ignores the lowercase line; Windows takes the first
        (B + "auto_trade=true\n", False, True),
        ("groww_live_orders=false\n" + B + "AUTO_TRADE=true\n", True, False),
        ("broker=local\nBROKER=groww\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n", True, False),
        ("groww_access_token=\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n", True, False),
        (B + "AUTO_TRADE=true\nauto_trade=false\n", True, True),
    ]
    for text, linux, windows in rows:
        assert armed(parse_dotenv(text).get) is linux and armed(fold_keys(parse_dotenv(text)).get) is windows, text


def test_persisted_flags_for_the_page():
    assert persisted_flags(B + "AUTO_TRADE=false\n") == (True, False)
    assert persisted_flags("groww_live_orders=false\n" + B) == (True, False)                 # live under the Linux reading
    assert persisted_flags("broker=local\nBROKER=groww\nGROWW_LIVE_ORDERS=true\n") == (True, False)
    assert persisted_flags("groww_access_token=\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\n") == (True, False)
    assert persisted_flags("GROWW_ACCESS_TOKEN=tok\ngroww_live_orders=true\n") == (True, False)   # live under the Windows reading
    assert persisted_flags("GROWW_LIVE_ORDERS=true\n") == (False, False)
    assert persisted_flags(B + "AUTO_TRADE=true\n") == (True, True)
    assert persisted_flags(B + "auto_trade=false\nAUTO_TRADE=true\n") == (True, False)      # on under one reading only: not "on"


# -- independent emulations of the loader (written out here so this test does not lean on the code it checks) ----------
def _emulate(text, windows):
    env = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        if windows:
            key = key.upper()
        value = value.strip().strip('"').strip("'")
        if key not in env:
            env[key] = value
    g = lambda k: env.get(k) or None   # noqa: E731
    broker = (g("BROKER") or "").lower()
    if not broker:
        if g("GROWW_ACCESS_TOKEN") or (g("GROWW_API_KEY") and (g("GROWW_API_SECRET") or g("GROWW_TOTP_SECRET"))):
            broker = "groww"
        else:
            broker = "local"
    on = lambda k: (env.get(k) or "").strip().lower() in ("1", "true", "yes", "on")   # noqa: E731
    return on("AUTO_TRADE") and on("GROWW_LIVE_ORDERS") and broker == "groww"


def _emulate_bytes(data, windows):
    """The loader's reading of the bytes, written out independently: one UTF-8 BOM stripped, else cp1252."""
    data = data[3:] if data.startswith(b"\xef\xbb\xbf") else data
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = data.decode("cp1252", errors="replace")
    return _emulate(text, windows)


def test_no_accepted_auto_trade_request_arms_either_reading_without_the_word():
    """Generated files as BYTES (0-3 leading BOMs, U+FEFF inside a name, CRLF, no trailing newline, any case): the
    save plan judges exactly the bytes it would write, and no accepted plan arms either reading of them."""
    from trading_agent.ui import _plan_env_save
    rng = random.Random(20261214)
    keys = ["AUTO_TRADE", "GROWW_LIVE_ORDERS", "BROKER", "GROWW_ACCESS_TOKEN"]
    values = {"AUTO_TRADE": ["true", "false", "false", ""], "GROWW_LIVE_ORDERS": ["true", "true", "false", ""],
              "BROKER": ["groww", "local", ""], "GROWW_ACCESS_TOKEN": ["tok", "tok", ""]}
    noise = ["# AUTO_TRADE=true", "", "BSE_DEALS=false", "export AUTO_TRADE=true", "MARKET=in"]
    accepted = refused = 0
    for _ in range(4000):
        lines = []
        for _ in range(rng.randint(2, 9)):
            if rng.random() < 0.1:
                lines.append(rng.choice(noise))
                continue
            k = rng.choice(keys)
            name = rng.choice([k, k.lower(), k.title(), k, k[:4] + "\ufeff" + k[4:], "\ufeff" + k])
            lines.append(f"{name}={rng.choice(values[k])}")
        sep = rng.choice(["\n", "\r\n"])
        text = sep.join(lines) + (sep if rng.random() < 0.7 else "")
        before = b"\xef\xbb\xbf" * rng.randint(0, 3) + text.encode("utf-8")
        before_text, after, judged = _plan_env_save(before, {"AUTO_TRADE": "true"})
        assert before_text == decode_dotenv(before) and judged == decode_dotenv(after)
        assert not after.startswith(b"\xef\xbb\xbf")
        if arming_needs_word(before_text, judged):
            refused += 1
            continue
        accepted += 1
        for windows in (False, True):
            assert not (_emulate_bytes(after, windows) and not _emulate_bytes(before, windows)), (windows, before)
    assert accepted > 200 and refused > 200   # the generator reaches both outcomes
