"""parse_dotenv, broker_choice and armed: the pure pieces the dashboard's REAL-word guard judges the saved .env with."""
import pytest

from trading_agent.config import armed, broker_choice, load_settings, parse_dotenv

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


CASES = [
    "GROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n",
    "GROWW_API_KEY=k\nGROWW_API_SECRET=s\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n",
    "GROWW_API_KEY=k\nGROWW_TOTP_SECRET=t\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=1\n",
    "GROWW_API_KEY=k\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n",                       # a key alone is no login
    "BROKER=local\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n",
    "BROKER=groww\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n",                           # no credentials, still Groww
    "ALPACA_API_KEY_ID=a\nALPACA_API_SECRET_KEY=b\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n",
    "GROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=TRUE\n",
    "GROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=yes\n",
    "GROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=false\n",
    "GROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=false\nAUTO_TRADE=true\n",
    "GROWW_ACCESS_TOKEN=tok\nAUTO_TRADE=true\n",
    "GROWW_ACCESS_TOKEN=\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n",                    # an empty token is none
    "MARKET=us\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n",      # the market plays no part
    "",
]


@pytest.mark.parametrize("text", CASES)
def test_pure_rules_agree_with_load_settings(text, tmp_path, monkeypatch):
    clean_env(monkeypatch)
    f = tmp_path / ".env"
    f.write_text(text, encoding="utf-8")
    values = parse_dotenv(text)
    s = load_settings(dotenv=f)
    assert broker_choice(values.get) == s.broker
    assert armed(values.get) is bool(s.auto_trade and s.groww_live_orders and s.use_groww)


def test_the_table_has_armed_and_unarmed_rows(tmp_path, monkeypatch):
    clean_env(monkeypatch)
    flags = {armed(parse_dotenv(t).get) for t in CASES}
    assert flags == {True, False}
