"""Environment-driven configuration."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from types import MappingProxyType
from typing import Any, Callable, Mapping

from .paper_refs import parse_cash_rate_pct


def parse_dotenv(text: str) -> dict[str, str]:
    """The lines of a .env file as a dict (pure). Blank lines, # lines and lines without = are skipped; a key repeated
    keeps its FIRST value, as ``os.environ.setdefault`` does when the file is loaded."""
    out: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        out.setdefault(key, value)
    return out


def fold_keys(values: dict[str, str]) -> dict[str, str]:
    """Names upper-cased, the first value across cases kept (file order). Windows upper-cases environment names, so a
    watch there reads ``groww_live_orders=true`` as set; this is how the dashboard's check reads a file, on every platform."""
    out: dict[str, str] = {}
    for key, value in values.items():
        out.setdefault(key.upper(), value)
    return out


def save_needs_word(after_text: str) -> bool:
    """Does a Settings save that leaves this .env text need the word REAL? Yes when the text is armed (a watch started
    from it would place real Groww orders by itself) under EITHER reading: the exact one (the loader on Linux and macOS)
    and the folded one (on Windows names are upper-cased, so any case counts and the first line for a name wins). The
    file before the save plays no part. The dashboard cannot know which machine's watch will read the file."""
    return armed(parse_dotenv(after_text).get) or armed(fold_keys(parse_dotenv(after_text)).get)


def persisted_flags(text: str) -> tuple[bool, bool]:
    """For the settings page: (real Groww orders are on in this file under EITHER reading, AUTO_TRADE is on under BOTH).
    So the page asks for the word whenever turning AUTO_TRADE on could newly arm the file under some reading."""
    readings = [parse_dotenv(text), fold_keys(parse_dotenv(text))]
    real = any(_bool(r.get("GROWW_LIVE_ORDERS"), False) and broker_choice(r.get) == "groww" for r in readings)
    return real, all(_bool(r.get("AUTO_TRADE"), False) for r in readings)


def auto_trade_mixed(text: str) -> bool:
    """Reporting only: do the two readings of this .env text disagree about AUTO_TRADE (on for the watch on one kind of
    machine, off on the other)? ``persisted_flags`` answers "on under both"; this tells "off" from "not the same"."""
    readings = [parse_dotenv(text), fold_keys(parse_dotenv(text))]
    on = [_bool(r.get("AUTO_TRADE"), False) for r in readings]
    return any(on) and not all(on)


@dataclass(frozen=True)
class Safeguard:
    """One setting that guards against a loss. ``safe`` is the boolean of its safe position and ``default`` what the
    loader gives when the file says nothing (``load_settings``); ``setting`` is its name in the Settings save."""
    setting: str
    safe: bool
    default: bool
    label: str
    guards: str


# The eight safeguards, in the order the Settings page shows them. Moving one to its LESS safe position (``not safe``)
# is what needs the typed word OFF, and is refused while trading is stopped. Two of them (the T1 guard and the DDPI
# warning) are less safe switched ON.
SAFEGUARDS: Mapping[str, Safeguard] = MappingProxyType({
    "PRICE_BAND_FILTER": Safeguard("price_band_filter", True, True, "the price-band filter",
                                   "no buy of stocks with a 2 % or 5 % price band"),
    "ASM_GSM_FILTER": Safeguard("asm_gsm_filter", True, True, "the ASM/GSM filter",
                                "no buy of stocks on NSE's surveillance lists"),
    "RESULTS_BLACKOUT_FILTER": Safeguard("results_blackout_filter", True, True, "the results blackout",
                                         "no new buy with results due within 5 trading days"),
    "PLEDGE_FILTER": Safeguard("pledge_filter", True, True, "the pledge filter",
                               "no buy when promoter pledges are high or rising"),
    "INTEGRATION_CHECK": Safeguard("integration_check", True, True, "the pre-market check",
                                   "the pre-market check and its buy block"),
    "GROWW_GTT_STOPS": Safeguard("groww_gtt_stops", True, False, "GTT stop-losses at Groww",
                                 "a stop-loss kept at Groww for each live holding"),
    "GROWW_SELL_T1": Safeguard("groww_sell_t1", False, False, "the T1 guard",
                               "live sells use free demat shares only (no T1, no short-delivery risk)"),
    "GROWW_DDPI_CONFIRMED": Safeguard("groww_ddpi_confirmed", False, False, "the DDPI warning",
                                      "the daily warning that live sells may be rejected without DDPI"),
})
# MARKET moving from in to us is judged as a weakening too: it switches off the four Indian filters and the pre-market
# check at once. It is reported under the key "MARKET".
MARKET_GUARD = "the Indian buy filters and the pre-market check (switching the market to US)"
_DEFAULT_MARKET = "in"   # what load_settings uses when MARKET is missing or empty


@dataclass(frozen=True)
class Judged:
    """What a settings save does: does it switch AUTO_TRADE on, and which safeguards (keys of ``SAFEGUARDS``, and
    ``"MARKET"``) does it move to their less safe position, in table order."""
    auto_on: bool
    weakened: tuple[str, ...]


def _readings(text: str) -> tuple[Callable[[str], str | None], Callable[[str], str | None]]:
    """The two ways the watch may read a .env text: exactly (Linux and macOS) and with names upper-cased (Windows)."""
    exact = parse_dotenv(text)
    return exact.get, fold_keys(exact).get


def _less_safe(get: Callable[[str], str | None], key: str) -> bool:
    """Is this safeguard (or ``"MARKET"``) in its less safe position in these variables? Read as the loader reads
    them: a missing or empty value is the default, and a value that is not a yes (including garbage) is off."""
    if key == "MARKET":
        return (get("MARKET") or _DEFAULT_MARKET).lower() == "us"
    sg = SAFEGUARDS[key]
    return _bool(get(key), sg.default) != sg.safe


def safeguard_states(text: str) -> dict[str, bool | None]:
    """For each safeguard: True when it is in its SAFE position under both readings of the text, False when it is in its
    less safe position under both, None when the two readings disagree (the file means different things on Linux and
    on Windows). Note True is "protects", whichever way the switch itself points."""
    readings = _readings(text)
    out: dict[str, bool | None] = {}
    for key in SAFEGUARDS:
        weak = [_less_safe(get, key) for get in readings]
        out[key] = False if all(weak) else (True if not any(weak) else None)
    return out


def judge_save(before_text: str, after_text: str) -> Judged:
    """Judge a save from the .env text before and after (pure). Each reading (exact, and names upper-cased as on
    Windows) is compared with ITSELF before the save, and a change counts when EITHER reading shows it, so a save is
    never judged lighter than the watch on either kind of machine would read it. ``auto_on``: under some reading
    AUTO_TRADE is on after and was not on before. ``weakened``: each safeguard (and ``"MARKET"``) that under some
    reading is less safe after and was not before. A file already weak under a reading is not weakened again under
    that reading by an unrelated save, so a file whose two readings disagree can still be made safer (D1: switching
    automatic trading off or a safeguard back on is never refused because another line is mixed)."""
    if before_text == after_text:   # nothing is written, so nothing is judged (the caller never asks)
        return Judged(False, ())
    pairs = tuple(zip(_readings(before_text), _readings(after_text)))
    auto_on = any(_bool(after("AUTO_TRADE"), False) and not _bool(before("AUTO_TRADE"), False)
                  for before, after in pairs)
    weakened = tuple(key for key in (*SAFEGUARDS, "MARKET")
                     if any(_less_safe(after, key) and not _less_safe(before, key) for before, after in pairs))
    return Judged(auto_on, weakened)


def judge_memory(settings: Any, applied: dict[str, str]) -> Judged:
    """The same judgement for the offline sample, which has no .env: ``settings`` before, the ``applied`` values (env
    names to the text that would be saved) after. Only the keys in ``applied`` can change."""
    auto_on = (applied.get("AUTO_TRADE") is not None and _bool(applied["AUTO_TRADE"], False)
               and not bool(settings.auto_trade))
    weakened = []
    for key, sg in SAFEGUARDS.items():
        if key in applied:
            after_weak = _bool(applied[key], sg.default) != sg.safe
            if after_weak and bool(getattr(settings, sg.setting)) == sg.safe:
                weakened.append(key)
    if "MARKET" in applied and (applied["MARKET"].strip().lower() or _DEFAULT_MARKET) == "us" \
            and settings.market != "us":
        weakened.append("MARKET")
    return Judged(auto_on, tuple(weakened))


def decode_dotenv(data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:  # saved by an older writer or a Windows editor in the local code page
        return data.decode("cp1252", errors="replace")


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader (no extra dependency). Existing env vars win."""
    if not path.exists():
        return
    for key, value in parse_dotenv(decode_dotenv(path.read_bytes())).items():
        os.environ.setdefault(key, value)


def broker_choice(get: Callable[[str], str | None]) -> str:
    """The broker the settings pick from these variables (pure, never exits): BROKER if set, else Groww when its
    credentials are there, else Alpaca when both its keys are, else local. ``load_settings`` checks the answer."""
    broker = (get("BROKER") or "").lower()
    if not broker:
        if get("GROWW_ACCESS_TOKEN") or (get("GROWW_API_KEY") and (get("GROWW_API_SECRET") or get("GROWW_TOTP_SECRET"))):
            broker = "groww"
        elif get("ALPACA_API_KEY_ID") and get("ALPACA_API_SECRET_KEY"):
            broker = "alpaca"
        else:
            broker = "local"
    return broker


def armed(get: Callable[[str], str | None]) -> bool:
    """Would a watch started with these variables place real Groww orders by itself?"""
    return (_bool(get("AUTO_TRADE"), False) and _bool(get("GROWW_LIVE_ORDERS"), False)
            and broker_choice(get) == "groww")


def _bool(value: str | None, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _number(name: str, value: str | None, default: float, lo: float, hi: float) -> float:
    """A number setting between lo and hi (inclusive); SystemExit with a plain message otherwise."""
    try:
        x = float(value) if value not in (None, "") else float(default)
    except ValueError:
        raise SystemExit(f"{name} must be a number, e.g. {default:g}") from None
    if not lo <= x <= hi:
        raise SystemExit(f"{name} must be between {lo:g} and {hi:g}, got {x:g}")
    return x


MAX_INVESTORS = 10
DIGEST_WRITERS = ("rules", "auto", "ollama", "claude", "none")


DIGEST_TIME_RANGE = {"morning": ("06:00", "11:00"), "evening": ("15:30", "19:00")}


def parse_digest_time(kind: str, value: object) -> str:
    """HH:MM for the morning or evening email, inside the hours that make sense for it (the morning one is sent
    before the market opens, the evening one after it closes). ValueError with a plain message otherwise."""
    t = parse_hhmm(value)
    lo, hi = DIGEST_TIME_RANGE[kind]
    if not lo <= t <= hi:
        raise ValueError(f"the {kind} email can be sent between {lo} and {hi} IST")
    return t


def parse_hhmm(value: object) -> str:
    """"9:05" or "09:05" as "09:05"; ValueError with a plain message for anything that is not a time of day."""
    m = re.fullmatch(r"\s*(\d{1,2}):(\d{2})\s*", str(value))
    if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
        raise ValueError("enter a time as HH:MM, for example 09:00")
    return f"{int(m.group(1)):02d}:{m.group(2)}"


def parse_investors(raw: "str | list[str] | tuple[str, ...] | None") -> list[str]:
    """Followed-investor names from INVESTORS (comma separated) or a list (one name per line also works).

    Trimmed, de-duplicated ignoring case (the first spelling and the order are kept). Raises ValueError with a
    plain message when nothing is left or there are more than ``MAX_INVESTORS``.
    """
    if raw is None:
        items: list[str] = []
    elif isinstance(raw, str):
        items = [raw]
    else:
        items = [str(i) for i in raw]
    parts = [p for item in items for p in re.split(r"[,\r\n]+", item)]
    out: list[str] = []
    seen: set[str] = set()
    for part in parts:
        name = " ".join(part.split())
        if name and name.upper() not in seen:
            seen.add(name.upper())
            out.append(name)
    if not out:
        raise ValueError("name at least one investor to follow (INVESTORS is empty)")
    if len(out) > MAX_INVESTORS:
        raise ValueError(f"you can follow at most {MAX_INVESTORS} investors, got {len(out)}")
    return out


TELEGRAM_TOKEN_RE = re.compile(r"\d+:[A-Za-z0-9_-]{30,}")
TELEGRAM_CHAT_RE = re.compile(r"-?\d+|@[A-Za-z][A-Za-z0-9_]{3,}")


_HOST = re.compile(r"[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?")


def _dashboard_url(value: object) -> str:
    """DASHBOARD_URL: an http(s) address without a path, or "" (nothing is guessed from anything else)."""
    v = str(value or "").strip().rstrip("/")
    return v if re.fullmatch(r"https?://[A-Za-z0-9.-]+(?::\d{1,5})?", v) else ""


def parse_allowed_hosts(value: object) -> list[str]:
    """TA_ALLOWED_HOSTS: extra Host names the dashboard answers to (for example your tailnet name,
    box.tail1234.ts.net), as a comma list. Exact names only, with an optional :port; no wildcards."""
    if isinstance(value, (list, tuple)):
        value = ",".join(str(v) for v in value)
    out: list[str] = []
    for item in str(value or "").split(","):
        h = item.strip().lower()
        if not h:
            continue
        if not _HOST.fullmatch(h):
            raise ValueError("TA_ALLOWED_HOSTS must be a comma list of host names such as box.tail1234.ts.net (no wildcards, no scheme)")
        if h not in out:
            out.append(h)
    if len(out) > 10:
        raise ValueError("TA_ALLOWED_HOSTS: at most 10 host names")
    return out


def parse_heartbeat_url(value: object) -> str | None:
    """HEARTBEAT_URL: an https URL (the path is a secret token, so it is never echoed in an error); empty means off."""
    from urllib.parse import urlparse
    text = str(value or "").strip()
    if not text:
        return None
    u = urlparse(text)
    if u.scheme != "https" or not u.hostname or any(c.isspace() for c in text):
        raise ValueError("HEARTBEAT_URL must be an https URL (for example your healthchecks.io ping URL)")
    return text


NOTIFY_EMAIL_TEXT = "NOTIFY_EMAIL_TO must be one email address, for example you@example.com"
NOTIFY_WEBHOOK_TEXT = "NOTIFY_WEBHOOK_URL must be an https address (the path is kept secret, so it is not repeated here)"


def _has_hidden_character(text: str) -> bool:
    """A control character (tab and new line included), a zero-width or right-to-left/left-to-right mark or override, or a line or
    paragraph separator anywhere in the text: they make an address look like another one or split it in two."""
    import unicodedata
    return any(unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp") for c in text)


_NUMBER_PART = r"(?:0x[0-9a-f]*|[0-9]+)"
_NUMBER_HOST = re.compile(rf"{_NUMBER_PART}(?:\.{_NUMBER_PART})*")
_HOME_SUFFIXES = (".localhost", ".local", ".internal", ".lan", ".home.arpa")


def _bad_ipv4(ip: Any) -> bool:
    import ipaddress
    return bool(ip.is_loopback or ip.is_private or ip.is_link_local or ip.is_unspecified or ip.is_multicast
                or ip in ipaddress.ip_network("100.64.0.0/10"))           # the carrier / tailnet range is not "private" to Python


def _internal_host(host: str) -> bool:
    """True for a host the alert must never be sent to: ``localhost``, names ending .localhost, .local, .internal, .lan or .home.arpa,
    a single-label name (no dot: a name on the local network), an IP address in a loopback, private, link-local, unspecified,
    multicast or carrier (100.64.0.0/10) range (IPv6 too, and an IPv4 address written inside an IPv6 one: mapped, NAT64, 6to4,
    SIIT or IPv4-compatible), the deprecated site-local IPv6 range (fec0::/10), and the old whole-number or hex spellings of an IPv4 address. Text only: nothing is looked up, so a public name
    that points at a private address is NOT caught here."""
    import ipaddress
    h = host.strip().lower().rstrip(".")
    if h == "localhost" or h.endswith(_HOME_SUFFIXES) or h in ("local", "internal", "lan", "home.arpa"):
        return True
    try:
        ip = ipaddress.ip_address(h)
    except ValueError:
        return bool(_NUMBER_HOST.fullmatch(h)) or "." not in h        # 2130706433, 0x7f.1: a spelling of an IPv4 address; no dot: a local name
    if isinstance(ip, ipaddress.IPv4Address):
        return _bad_ipv4(ip)
    packed = ip.packed
    embedded = []
    if ip.ipv4_mapped is not None:
        embedded.append(ip.ipv4_mapped)
    if packed[:12] == bytes.fromhex("0064ff9b0000000000000000") or packed[:12] == bytes(12):        # NAT64 64:ff9b::/96, IPv4-compatible ::/96
        embedded.append(ipaddress.IPv4Address(packed[12:]))
    if packed[:2] == b"\x20\x02":                                                                      # 6to4 2002::/16
        embedded.append(ipaddress.IPv4Address(packed[2:6]))
    if packed[:12] == bytes(8) + bytes.fromhex("ffff0000"):                                            # SIIT ::ffff:0:0:0/96 (RFC 6145)
        embedded.append(ipaddress.IPv4Address(packed[12:]))
    return bool(ip.is_loopback or ip.is_private or ip.is_link_local or ip.is_unspecified or ip.is_multicast
                or ip.is_site_local                                                                    # fec0::/10, deprecated site-local
                or any(_bad_ipv4(v4) for v4 in embedded))


def parse_notify_email(value: object) -> str | None:
    """NOTIFY_EMAIL_TO: one plausible email address; empty (or only spaces) clears it. A check for slips, not a full mail parser."""
    text = str(value or "").strip()
    if not text:
        return None
    local, at, domain = text.partition("@")
    labels = domain.split(".")
    ok = (len(text) <= 254 and not _has_hidden_character(text) and at == "@" and "@" not in domain and bool(local)
          and not any(c.isspace() or c in ',;<>"\'' for c in local)
          and not any(c.isspace() or c in ',;<>"\'@' for c in domain)
          and len(labels) >= 2 and all(labels) and len(labels[-1]) >= 2 and labels[-1].isalpha() and labels[-1].isascii())
    if not ok:
        raise ValueError(NOTIFY_EMAIL_TEXT)
    return text


def parse_notify_webhook(value: object) -> str | None:
    """NOTIFY_WEBHOOK_URL: an https address with a host, no spaces, hidden characters or user or password in it, and a host that is
    not this computer or a private network (localhost, .local, .internal, loopback, private, link-local, unspecified and multicast
    addresses); empty clears it. Text checks only, nothing is resolved. The error never repeats the value (the path is a secret)."""
    from urllib.parse import urlparse

    import requests
    text = str(value or "").strip()
    if not text:
        return None
    try:
        u = urlparse(text)
        _ = u.port    # a port that is not a number raises here
        ok = (u.scheme == "https" and bool(u.hostname) and u.username is None and u.password is None and "@" not in u.netloc
              and "%" not in u.netloc                      # a percent-encoded host can be read as another address by the sender
              and not any(c.isspace() for c in text) and not _has_hidden_character(text) and not _internal_host(u.hostname or ""))
        if ok:
            # the strongest check: the host the sender will really use (no network is touched); if preparing fails, refuse
            sent = urlparse(requests.Request("POST", text).prepare().url or "").hostname
            ok = bool(sent) and not _internal_host(sent or "")
    except (ValueError, requests.exceptions.RequestException):
        ok = False
    if not ok:
        raise ValueError(NOTIFY_WEBHOOK_TEXT)
    return text


def parse_forward_start(value: object) -> str | None:
    """FORWARD_START: the YYYY-MM-DD the paper forward test started on (empty means unset)."""
    from datetime import datetime
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return datetime.strptime(text, "%Y-%m-%d").date().isoformat()
    except ValueError:
        raise ValueError("FORWARD_START must be a date as YYYY-MM-DD, for example 2026-10-09") from None


MODEL_PAPER_DEFAULT = "2026-10-19"


def parse_model_paper_start(value: object) -> str | None:
    """MODEL_PAPER_START: the YYYY-MM-DD the prediction model's paper account starts (unset: 2026-10-19; off: never)."""
    text = str(value if value is not None else "").strip()
    if not text:
        return MODEL_PAPER_DEFAULT
    if text.lower() in ("off", "false", "no", "0", "none"):
        return None
    try:
        return parse_forward_start(text)
    except ValueError:
        raise ValueError("MODEL_PAPER_START must be a date as YYYY-MM-DD, or off") from None


RESMOM_PAPER_DEFAULT = "2026-10-19"
TOP10_PAPER_DEFAULT = "2026-10-19"
BRAKE_PAPER_DEFAULT = "2026-10-20"
CLUSTER_PAPER_DEFAULT = "2026-10-22"


def parse_cluster_paper_start(value: object) -> str | None:
    """CLUSTER_PAPER_START: the YYYY-MM-DD the cluster-buying paper account starts (unset: 2026-10-22; off: never)."""
    text = str(value if value is not None else "").strip()
    if not text:
        return CLUSTER_PAPER_DEFAULT
    if text.lower() in ("off", "false", "no", "0", "none"):
        return None
    try:
        return parse_forward_start(text)
    except ValueError:
        raise ValueError("CLUSTER_PAPER_START must be a date as YYYY-MM-DD, or off") from None


def parse_brake_paper_start(value: object) -> str | None:
    """BRAKE_PAPER_START: the YYYY-MM-DD the drawdown brake's paper account starts (unset: 2026-10-20; off: never)."""
    text = str(value if value is not None else "").strip()
    if not text:
        return BRAKE_PAPER_DEFAULT
    if text.lower() in ("off", "false", "no", "0", "none"):
        return None
    try:
        return parse_forward_start(text)
    except ValueError:
        raise ValueError("BRAKE_PAPER_START must be a date as YYYY-MM-DD, or off") from None


def parse_top10_paper_start(value: object) -> str | None:
    """TOP10_PAPER_START: the YYYY-MM-DD variant B's (top 10) paper account starts (unset: 2026-10-19; off: never)."""
    text = str(value if value is not None else "").strip()
    if not text:
        return TOP10_PAPER_DEFAULT
    if text.lower() in ("off", "false", "no", "0", "none"):
        return None
    try:
        return parse_forward_start(text)
    except ValueError:
        raise ValueError("TOP10_PAPER_START must be a date as YYYY-MM-DD, or off") from None


def parse_resmom_paper_start(value: object) -> str | None:
    """RESMOM_PAPER_START: the YYYY-MM-DD residual momentum's (variant E's) paper account starts (unset: 2026-10-19,
    the first trading day after the backward check; off: never)."""
    text = str(value if value is not None else "").strip()
    if not text:
        return RESMOM_PAPER_DEFAULT
    if text.lower() in ("off", "false", "no", "0", "none"):
        return None
    try:
        return parse_forward_start(text)
    except ValueError:
        raise ValueError("RESMOM_PAPER_START must be a date as YYYY-MM-DD, or off") from None


def parse_telegram_token(value: object) -> str | None:
    """TELEGRAM_BOT_TOKEN as given by @BotFather (digits, a colon, 30+ letters/digits/_/-); never echoed in an error."""
    text = str(value or "").strip()
    if not text:
        return None
    if not TELEGRAM_TOKEN_RE.fullmatch(text):
        raise ValueError("TELEGRAM_BOT_TOKEN does not look like a bot token from @BotFather (digits:letters)")
    return text


def parse_telegram_chat(value: object) -> str | None:
    """TELEGRAM_CHAT_ID: a whole number (a chat or a group, groups are negative) or a public @channel name."""
    text = str(value or "").strip()
    if not text:
        return None
    if not TELEGRAM_CHAT_RE.fullmatch(text):
        raise ValueError("TELEGRAM_CHAT_ID must be a whole number or an @channel name")
    return text


@dataclass
class Settings:
    # Claude
    anthropic_api_key: str | None
    claude_model: str
    # Market
    market: str  # "in" (NSE + Groww) or "us" (QuiverQuant + Alpaca)
    data_source: str  # "nse" | "quiver"
    broker: str  # "local" | "groww" | "alpaca"
    # Market data
    quiver_api_key: str | None
    # Brokerage: Groww (India)
    groww_access_token: str | None
    groww_api_key: str | None
    groww_api_secret: str | None
    groww_totp_secret: str | None
    groww_live_orders: bool
    groww_exchange: str
    # Brokerage: Alpaca paper (US)
    alpaca_key_id: str | None
    alpaca_secret: str | None
    alpaca_base_url: str
    # Strategy
    watch_investor: str
    watch_source: str
    paper_starting_cash: float
    auto_trade: bool
    # Notifications
    resend_api_key: str | None
    notify_email_to: str | None
    notify_email_from: str
    notify_webhook_url: str | None
    # Paths
    state_dir: Path = field(default_factory=lambda: Path("state"))
    # Live-order safety (Groww)
    max_slippage_pct: float = 0.5  # limit price = LTP +/- this percent
    # Opening collar: no buys before OPEN_COLLAR_START (IST); until OPEN_COLLAR_END the buy limit is min(the MAX_SLIPPAGE
    # cap, today's opening price + OPEN_COLLAR_BPS basis points); a buy still unfilled after BUY_TIMEOUT_S is cancelled.
    open_collar_start: str = "09:17"
    open_collar_end: str = "09:45"   # after this the buy limit is the MAX_SLIPPAGE cap alone
    open_collar_bps: float = 30.0
    buy_timeout_s: int = 120
    day_brake_pct: float = 3.5  # live account down this much from the previous close: no new buys for the session
    groww_gtt_stops: bool = False  # keep a GTT stop-loss at Groww per live holding
    groww_ddpi_confirmed: bool = False  # you confirmed DDPI is active in the Groww app (sells need it)
    live_approval: bool = False  # offers of real buys/sells that you approve in Telegram, email or the app (needs AUTO_TRADE=false)
    live_approval_ttl_min: float = 30.0  # how long an offer stays valid (never past 15:15 IST)
    live_approval_budget: float = 100_000.0  # the starting budget in rupees; the live one is kept in state/live_budget.json
    groww_sell_t1: bool = False  # live sells may include T1 shares (BTST: short-delivery / auction risk)
    groww_allowed_ip: str | None = None  # the static IP registered with Groww (SEBI 2026); live orders refuse elsewhere
    groww_proxy_url: str | None = None  # send Groww calls through this fixed-IP proxy (e.g. from GitHub Actions)
    # Groww is called mainly in this window (IST, NSE trading days); after it the holdings saved at the close are used.
    groww_window_start: str = "08:30"
    groww_window_end: str = "16:00"
    app_feed: bool = False  # the watch service writes state/app/app_feed.json for the phone app (read-only)
    app_outlook: bool = False  # APP_OUTLOOK: the 3-month outlook lists for the phone (downloads NSE's public daily files)
    app_feed_every_s: int = 300  # at most one Groww read for it per this many seconds (minimum 60)
    live_prices: bool = False  # the watch service writes state/app/live_prices.json from Groww's read-only LTP (dashboard prices)
    live_prices_every_s: int = 60  # seconds between those reads while the NSE is open (minimum 30)
    # Needed when the API key is not scoped to one workspace (the API then asks for it).
    anthropic_workspace_id: str | None = None
    # News headline tagging: auto = local Ollama when it is running, else untagged (never Claude implicitly)
    news_tagger: str = "auto"  # auto | ollama | claude | none
    # Where each news alert goes: "" (the default) = Telegram only when Telegram is set up, else email; or both | telegram | email
    news_alert_channels: str = ""
    # Ask (the palette's typed or spoken commands; read-only): on/off, whether a local Ollama may help when no rule fits, per-minute limit
    ask_enabled: bool = True
    ask_ollama: bool = True
    ask_rate_per_min: int = 30
    dashboard_url: str = ""   # DASHBOARD_URL: the dashboard's public address; Telegram alerts get Open / All deals buttons only when it (or TA_ALLOWED_HOSTS) gives one
    voice_ui: bool = True   # the voice assistant bar at the bottom of every page (VOICE_UI)
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen2.5:3b"
    news_claude_model: str = "claude-haiku-4-5"
    news_full_story: bool = True   # news alerts fetch the publisher's article and put a summary in the email
    # Everyone followed, from INVESTORS. Empty means "just watch_investor" (the single-name setting).
    watch_investors: list[str] = field(default_factory=list)
    # BSE bulk/block deals are read beside NSE's (Indian market only); bse_host is the page's host
    # (beta.bseindia.com: the WebForms page; www.bseindia.com now serves a JavaScript shell).
    bse_deals: bool = True
    insider_trades: bool = True      # INSIDER_TRADES: the watch reads every NSE insider filing (alerts + dashboard)
    insider_min_buy: float = 1e7     # INSIDER_MIN_BUY: rupees; smallest insider open-market buy on the dashboard list
    big_money: bool = True           # BIG_MONEY: institutions' bulk/block deals in every stock (alerts + dashboard)
    big_money_min: float = 1e8       # BIG_MONEY_MIN: rupees; smallest institutional deal on the dashboard list
    bse_host: str = "beta.bseindia.com"
    # Market data (flows.py, breadth.py, bands.py): FII/DII flows + breadth lines in the morning email; price-band filter.
    flows_breadth: bool = True
    price_band_filter: bool = True
    asm_gsm_filter: bool = True          # India: never buy stocks on NSE's ASM or GSM lists
    results_blackout_filter: bool = True  # India: no new buy when results are due within 5 trading days
    pledge_filter: bool = True            # India: no buy when promoter pledges > 20% or rose > 5 points
    # Daily emails (digest.py): a morning "today" brief and an evening "close" report, sent by the watch service.
    digest_enabled: bool = True  # still needs an email or webhook channel
    digest_morning_on: bool = True
    digest_evening_on: bool = True
    digest_morning: str = "09:00"  # IST, HH:MM
    digest_evening: str = "15:45"
    digest_universe: str = "NIFTYMIDCAP150"
    digest_top: int = 10
    digest_writer: str = "claude"  # claude (default; the rules summary when it is unavailable or rejected) | auto (Ollama, then Claude) | ollama | rules | none
    digest_claude_model: str = "claude-haiku-5-5"
    digest_bulletin: bool = True  # the market bulletin (Nifty levels, global markets, commodities, concept) in the evening email
    digest_charts: bool = True  # its chart images (needs matplotlib); False sends the bulletin as text only
    monthly_report: bool = False  # MONTHLY_REPORT: a reminder to import the Groww report, then one message a month (monthly_message.py)
    # Dead-man's switch: the watch loop pings this https URL every minute (healthchecks.io style); the path is a secret.
    heartbeat_url: str | None = None
    # Extra Host names the dashboard answers to besides localhost (a tailnet name); anything else gets 421.
    allowed_hosts: list[str] = field(default_factory=list)
    # Telegram alerts: with both the token and the chat id set, every alert also goes to Telegram (switch: telegram_alerts).
    telegram_bot_token: str | None = None
    telegram_chat_id: str | None = None
    telegram_alerts: bool = True
    telegram_commands: bool = False   # obey /commands from TELEGRAM_CHAT_ID (typed /buy and /sell are practice only); off by default
    heartbeat_fail: bool = False  # also send /fail to a heartbeat provider other than hc-ping.com
    forward_start: str | None = None  # YYYY-MM-DD the forward test started; the server rebuilds from it when the account is missing
    forward_universe: str = "NIFTYMIDCAP150"  # the paper forward test the server runs once a day after the close
    model_paper_start: str | None = MODEL_PAPER_DEFAULT  # the prediction model's own paper account from this date
    top10_paper_start: str | None = TOP10_PAPER_DEFAULT  # variant B's (top 10) paper account from this date
    brake_paper_start: str | None = BRAKE_PAPER_DEFAULT  # the drawdown brake's paper account from this date
    cluster_paper_start: str | None = CLUSTER_PAPER_DEFAULT  # the cluster-buying paper account from this date
    cash_rate_pct: float = 6.0  # the cash line on the Paper accounts tab: an assumed yearly rate (display only)
    resmom_paper_start: str | None = RESMOM_PAPER_DEFAULT  # residual momentum's (variant E's) paper account from this date
    # Read-only check of the real services (integration.py), run by the watch service at 08:35 IST on trading days.
    integration_check: bool = True
    integration_claude: bool = False  # also make one tiny Claude call (spends a few tokens); off unless asked for
    # Stock screener page: extra TradingView columns (display only; unofficial endpoint, off unless you turn it on).
    tradingview_screener: bool = False
    # Where this copy runs: "server" on the cloud box whose IP is registered with Groww (TA_ROLE=server in its .env),
    # which never calls TradingView; empty on the laptop.
    ta_role: str = ""

    def __post_init__(self) -> None:
        self.watch_investors = list(self.watch_investors)  # never shared between copies of the settings

    @property
    def news_alert_mode(self) -> str:
        """both | telegram | email for the news alerts. Telegram (alone or as the default) needs Telegram to be set up: without
        it the alert goes by email, so nothing silently disappears."""
        want = self.news_alert_channels or "telegram"
        if want in ("telegram", "both") and not self.telegram_on:
            return "email"
        return want

    @property
    def telegram_on(self) -> bool:
        return bool(self.telegram_alerts and self.telegram_bot_token and self.telegram_chat_id)

    @property
    def investors(self) -> list[str]:
        """The followed names, in order. ``watch_investor`` is the first of them."""
        return list(self.watch_investors) or [self.watch_investor]

    @investors.setter
    def investors(self, names: "list[str]") -> None:
        names = parse_investors(names)
        self.watch_investors, self.watch_investor = names, names[0]

    @property
    def use_alpaca(self) -> bool:
        return self.broker == "alpaca"

    @property
    def use_groww(self) -> bool:
        return self.broker == "groww"

    @property
    def has_groww_credentials(self) -> bool:
        return bool(self.groww_access_token or (self.groww_api_key and
                                                (self.groww_api_secret or self.groww_totp_secret)))

    @property
    def currency(self) -> str:
        return "INR" if self.market == "in" else "USD"


def _groww_window(start: str | None, end: str | None) -> tuple[str, str]:
    """GROWW_WINDOW_START / GROWW_WINDOW_END as HH:MM (IST); start must be before end."""
    from datetime import time as dtime
    out = []
    for name, raw, default in (("GROWW_WINDOW_START", start, "08:30"), ("GROWW_WINDOW_END", end, "16:00")):
        text = (raw or default).strip()
        try:
            t = dtime.fromisoformat(text)
        except ValueError:
            raise SystemExit(f"{name} must be a time like {default}, got {text!r}") from None
        out.append(t.strftime("%H:%M"))
    if out[0] >= out[1]:
        raise SystemExit("GROWW_WINDOW_START must be earlier than GROWW_WINDOW_END")
    return out[0], out[1]


def load_settings(dotenv: Path | None = Path(".env")) -> Settings:
    if dotenv is not None:
        _load_dotenv(dotenv)
    env = os.environ.get
    market = (env("MARKET") or "in").lower()
    if market not in {"in", "us"}:
        raise SystemExit(f"MARKET must be 'in' or 'us', got {market!r}")
    groww_token = env("GROWW_ACCESS_TOKEN") or None
    groww_key = env("GROWW_API_KEY") or None
    groww_secret = env("GROWW_API_SECRET") or None
    groww_totp = env("GROWW_TOTP_SECRET") or None
    alpaca_key = env("ALPACA_API_KEY_ID") or None
    alpaca_secret = env("ALPACA_API_SECRET_KEY") or None
    broker = broker_choice(env)
    if broker not in {"local", "groww", "alpaca"}:
        raise SystemExit(f"BROKER must be local, groww or alpaca, got {broker!r}")
    try:
        slippage = float(env("MAX_SLIPPAGE_PCT") or 0.5)
    except ValueError:
        raise SystemExit("MAX_SLIPPAGE_PCT must be a number (percent), e.g. 0.5") from None
    if not 0 < slippage <= 5:
        raise SystemExit(f"MAX_SLIPPAGE_PCT must be between 0 and 5 percent, got {slippage}")
    try:
        collar_start = parse_hhmm(env("OPEN_COLLAR_START") or "09:17")
    except ValueError:
        raise SystemExit("OPEN_COLLAR_START must be a time as HH:MM, e.g. 09:17") from None
    if not "09:15" <= collar_start <= "15:00":
        raise SystemExit(f"OPEN_COLLAR_START must be between 09:15 and 15:00 IST, got {collar_start}")
    try:
        collar_end = parse_hhmm(env("OPEN_COLLAR_END") or "09:45")
    except ValueError:
        raise SystemExit("OPEN_COLLAR_END must be a time as HH:MM, e.g. 09:45") from None
    if not collar_start < collar_end <= "15:30":
        raise SystemExit(f"OPEN_COLLAR_END must be after OPEN_COLLAR_START ({collar_start}) and at most 15:30, got {collar_end}")
    collar_bps = _number("OPEN_COLLAR_BPS", env("OPEN_COLLAR_BPS"), 30.0, 1.0, 200.0)
    buy_timeout = int(_number("BUY_TIMEOUT_S", env("BUY_TIMEOUT_S"), 120, 10, 900))
    day_brake = _number("DAY_BRAKE_PCT", env("DAY_BRAKE_PCT"), 3.5, 0.5, 20.0)
    news_tagger = (env("NEWS_TAGGER") or "auto").lower()
    if news_tagger not in {"auto", "ollama", "claude", "none"}:
        raise SystemExit(f"NEWS_TAGGER must be auto, ollama, claude or none, got {news_tagger!r}")
    news_alert_channels = (env("NEWS_ALERT_CHANNELS") or "").strip().lower()
    if news_alert_channels not in {"", "both", "telegram", "email"}:
        raise SystemExit(f"NEWS_ALERT_CHANNELS must be both, telegram or email (or empty), got {news_alert_channels!r}")
    bse_host = (env("BSE_HOST") or "beta.bseindia.com").strip().lower()
    if not re.fullmatch(r"[a-z0-9.-]+\.bseindia\.com", bse_host):
        raise SystemExit(f"BSE_HOST must be a bseindia.com host such as beta.bseindia.com, got {bse_host!r}")
    digest_writer = (env("DIGEST_WRITER") or "claude").lower()
    if digest_writer not in DIGEST_WRITERS:
        raise SystemExit(f"DIGEST_WRITER must be claude, auto, ollama, rules or none, got {digest_writer!r}")
    try:
        digest_top = int(env("DIGEST_TOP") or 10)
        digest_morning = parse_digest_time("morning", env("DIGEST_MORNING") or "09:00")
        digest_evening = parse_digest_time("evening", env("DIGEST_EVENING") or "15:45")
    except ValueError as e:
        raise SystemExit(f"DIGEST_TOP must be a whole number; DIGEST_MORNING / DIGEST_EVENING a time (HH:MM): {e}") from None
    if not 1 <= digest_top <= 50:
        raise SystemExit(f"DIGEST_TOP must be between 1 and 50, got {digest_top}")
    try:
        heartbeat_url = parse_heartbeat_url(env("HEARTBEAT_URL"))
        allowed_hosts = parse_allowed_hosts(env("TA_ALLOWED_HOSTS"))
        telegram_token = parse_telegram_token(env("TELEGRAM_BOT_TOKEN"))
        telegram_chat = parse_telegram_chat(env("TELEGRAM_CHAT_ID"))
        forward_start = parse_forward_start(env("FORWARD_START"))
        model_paper_start = parse_model_paper_start(env("MODEL_PAPER_START"))
        resmom_paper_start = parse_resmom_paper_start(env("RESMOM_PAPER_START"))
        top10_paper_start = parse_top10_paper_start(env("TOP10_PAPER_START"))
        brake_paper_start = parse_brake_paper_start(env("BRAKE_PAPER_START"))
        cluster_paper_start = parse_cluster_paper_start(env("CLUSTER_PAPER_START"))
    except ValueError as e:
        raise SystemExit(str(e)) from None
    data_source = (env("DATA_SOURCE") or ("nse" if market == "in" else "quiver")).lower()
    default_investor = "ASHISH KACHOLIA" if market == "in" else "Nancy Pelosi"
    raw_investors = (env("INVESTORS") or "").strip()
    try:
        investors = parse_investors(raw_investors) if raw_investors else []
    except ValueError as e:
        raise SystemExit(f"INVESTORS: {e}") from None
    default_source = "deals" if data_source == "nse" else "congress"
    groww_window = _groww_window(env("GROWW_WINDOW_START"), env("GROWW_WINDOW_END"))
    return Settings(
        anthropic_api_key=env("ANTHROPIC_API_KEY") or None,
        claude_model=env("CLAUDE_MODEL") or "claude-opus-5-5",
        market=market,
        data_source=data_source,
        broker=broker,
        quiver_api_key=env("QUIVER_API_KEY") or None,
        groww_access_token=groww_token,
        groww_api_key=groww_key,
        groww_api_secret=groww_secret,
        groww_totp_secret=groww_totp,
        groww_live_orders=_bool(env("GROWW_LIVE_ORDERS"), False),
        groww_exchange=(env("GROWW_EXCHANGE") or "NSE").upper(),
        alpaca_key_id=alpaca_key,
        alpaca_secret=alpaca_secret,
        alpaca_base_url=env("ALPACA_BASE_URL") or "https://paper-api.alpaca.markets",
        watch_investor=investors[0] if investors else (env("WATCH_INVESTOR") or default_investor),
        watch_investors=investors,
        watch_source=(env("WATCH_SOURCE") or default_source).lower(),
        paper_starting_cash=float(env("PAPER_STARTING_CASH") or (500_000 if market == "in" else 80_000)),
        auto_trade=_bool(env("AUTO_TRADE"), False),
        resend_api_key=env("RESEND_API_KEY") or None,
        notify_email_to=env("NOTIFY_EMAIL_TO") or None,
        notify_email_from=env("NOTIFY_EMAIL_FROM") or "Trading Agent <onboarding@resend.dev>",
        notify_webhook_url=env("NOTIFY_WEBHOOK_URL") or None,
        state_dir=Path(env("STATE_DIR") or "state"),
        max_slippage_pct=slippage,
        open_collar_start=collar_start, open_collar_end=collar_end, open_collar_bps=collar_bps, buy_timeout_s=buy_timeout, day_brake_pct=day_brake,
        groww_gtt_stops=_bool(env("GROWW_GTT_STOPS"), False),
        groww_ddpi_confirmed=_bool(env("GROWW_DDPI_CONFIRMED"), False),
        live_approval=_bool(env("LIVE_APPROVAL"), False),
        live_approval_ttl_min=float(env("LIVE_APPROVAL_TTL_MIN") or 30),
        live_approval_budget=float(env("LIVE_APPROVAL_BUDGET") or 100000),
        groww_sell_t1=_bool(env("GROWW_SELL_T1"), False),
        groww_allowed_ip=env("GROWW_ALLOWED_IP") or None,
        groww_proxy_url=env("GROWW_PROXY_URL") or None,
        groww_window_start=groww_window[0],
        groww_window_end=groww_window[1],
        app_feed=_bool(env("APP_FEED"), False),
        app_outlook=_bool(env("APP_OUTLOOK"), False),
        app_feed_every_s=int(_number("APP_FEED_EVERY_S", env("APP_FEED_EVERY_S"), 300, 60, 86400)),
        live_prices=_bool(env("LIVE_PRICES"), False),
        live_prices_every_s=int(_number("LIVE_PRICES_EVERY_S", env("LIVE_PRICES_EVERY_S"), 60, 30, 3600)),
        anthropic_workspace_id=env("ANTHROPIC_WORKSPACE_ID") or None,
        news_tagger=news_tagger,
        news_alert_channels=news_alert_channels,
        ask_enabled=_bool(env("ASK_ENABLED"), True),
        ask_ollama=_bool(env("ASK_OLLAMA"), True),
        voice_ui=_bool(env("VOICE_UI"), True),
        dashboard_url=_dashboard_url(env("DASHBOARD_URL")),
        ask_rate_per_min=int(_number("ASK_RATE_PER_MIN", env("ASK_RATE_PER_MIN"), 30, 1, 600)),
        ollama_url=(env("OLLAMA_URL") or "http://127.0.0.1:11434").rstrip("/"),
        ollama_model=env("OLLAMA_MODEL") or "qwen2.5:3b",
        news_claude_model=env("NEWS_CLAUDE_MODEL") or "claude-haiku-4-5",
        news_full_story=_bool(env("NEWS_FULL_STORY"), True),
        bse_deals=_bool(env("BSE_DEALS"), True),
        insider_trades=_bool(env("INSIDER_TRADES"), True),
        insider_min_buy=float(env("INSIDER_MIN_BUY") or 1e7),
        big_money=_bool(env("BIG_MONEY"), True),
        big_money_min=float(env("BIG_MONEY_MIN") or 1e8),
        bse_host=bse_host,
        flows_breadth=_bool(env("FLOWS_BREADTH"), True),
        price_band_filter=_bool(env("PRICE_BAND_FILTER"), True),
        asm_gsm_filter=_bool(env("ASM_GSM_FILTER"), True),
        results_blackout_filter=_bool(env("RESULTS_BLACKOUT_FILTER"), True),
        pledge_filter=_bool(env("PLEDGE_FILTER"), True),
        digest_enabled=_bool(env("DIGEST_ENABLED"), True),
        digest_morning_on=_bool(env("DIGEST_MORNING_ON"), True),
        digest_evening_on=_bool(env("DIGEST_EVENING_ON"), True),
        digest_morning=digest_morning,
        digest_evening=digest_evening,
        digest_universe=(env("DIGEST_UNIVERSE") or "NIFTYMIDCAP150").strip().upper().replace(" ", ""),
        digest_top=digest_top,
        digest_writer=digest_writer,
        digest_claude_model=env("DIGEST_CLAUDE_MODEL") or "claude-haiku-5-5",
        digest_bulletin=_bool(env("DIGEST_BULLETIN"), True),
        digest_charts=_bool(env("DIGEST_CHARTS"), True),
        monthly_report=_bool(env("MONTHLY_REPORT"), False),
        heartbeat_url=heartbeat_url,
        allowed_hosts=allowed_hosts,
        telegram_bot_token=telegram_token,
        telegram_chat_id=telegram_chat,
        telegram_alerts=_bool(env("TELEGRAM_ALERTS"), True), telegram_commands=_bool(env("TELEGRAM_COMMANDS"), False),
        heartbeat_fail=_bool(env("HEARTBEAT_FAIL"), False),
        forward_start=forward_start,
        model_paper_start=model_paper_start,
        resmom_paper_start=resmom_paper_start,
        top10_paper_start=top10_paper_start,
        brake_paper_start=brake_paper_start,
        cluster_paper_start=cluster_paper_start,
        cash_rate_pct=parse_cash_rate_pct(env("CASH_RATE_PCT")),
        forward_universe=(env("FORWARD_UNIVERSE") or "NIFTYMIDCAP150").strip().upper().replace(" ", ""),
        integration_check=_bool(env("INTEGRATION_CHECK"), True),
        integration_claude=_bool(env("INTEGRATION_CLAUDE"), False),
        tradingview_screener=_bool(env("TRADINGVIEW_SCREENER"), False),
        ta_role=(env("TA_ROLE") or "").strip().lower(),
    )
