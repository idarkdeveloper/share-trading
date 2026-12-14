"""parse_dotenv, broker_choice and armed: the pure pieces the dashboard's REAL-word guard judges the saved .env with."""
import pytest

from trading_agent.config import armed, broker_choice, decode_dotenv, fold_keys, load_settings, parse_dotenv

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
