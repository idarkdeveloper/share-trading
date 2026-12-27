"""A lasting record of every offer and every buy or sell call (docs/superpowers/plans/2026-12-27-offer-record-and-costs.md).

The offer book keeps about 300 offers and the list of calls keeps 500; the oldest are deleted. The watch service copies both into
``state/offer_record.json`` every few minutes, so what was approved, rejected or left to expire can be scored months later.

It only READS the offer book and the list of calls. Nothing here is read by a rule, a gate or an order, and a failure never stops the
watch. Nothing is ever removed from the record; a damaged file is set aside under another name and reported."""
from __future__ import annotations

import hashlib
import json
import logging
import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from .state import atomic_write
from .timezones import IST

log = logging.getLogger(__name__)

RECORD_FILE = "offer_record.json"   # a .json file: the daily backup copies state/*.json only
SCHEMA = 1
EVERY_S = 300.0                     # how often the watch copies
LINK_WITHIN = timedelta(minutes=10)  # an offer is made moments after its call
OFFER_FIELDS = ("id", "code", "side", "symbol", "qty", "ref_price", "est_value", "mode", "created_at", "expires_at", "status",
                "headline", "confidence", "approved_at", "approved_via", "filled", "fill_price", "error", "history")
_DECIDED = ("approved via ", "rejected via ", "expired")


def _time(v: Any) -> datetime | None:
    try:
        t = datetime.fromisoformat(str(v))
    except ValueError:
        return None
    return t if t.tzinfo is not None else None


def _empty(now: datetime) -> dict[str, Any]:
    return {"schema": SCHEMA, "started_at": now.astimezone(IST).isoformat(timespec="seconds"), "offers": {}, "calls": {}}


def _good(d: Any) -> bool:
    return isinstance(d, dict) and all(isinstance(d.get(k), dict) and all(isinstance(v, dict) for v in d[k].values())
                                       for k in ("offers", "calls"))


def load(state_dir: Path) -> dict[str, Any] | None:
    """The record, or None when there is none yet. ValueError when the file is damaged."""
    try:
        d = json.loads((Path(state_dir) / RECORD_FILE).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    if not _good(d):
        raise ValueError("not an offer record")
    return d


def _set_aside(path: Path, now: datetime) -> Path:
    stamp = now.astimezone(IST).strftime("%Y%m%d-%H%M%S")
    n, to = 1, path.with_name(f"offer_record.damaged-{stamp}.json")
    while to.exists():
        n += 1
        to = path.with_name(f"offer_record.damaged-{stamp}-{n}.json")
    os.replace(path, to)
    return to


def _offer_row(o: dict[str, Any]) -> dict[str, Any]:
    row = {k: o.get(k) for k in OFFER_FIELDS}
    events = o.get("history")
    row["decided_at"] = next((h.get("at") for h in (events if isinstance(events, list) else []) if isinstance(h, dict) and str(h.get("what")).startswith(_DECIDED)), None)
    return row


def _call_rows(state_dir: Path) -> dict[str, dict[str, Any]]:
    """Every buy or sell call still in the list, by a key that is the same on every read."""
    try:
        recs = json.loads((state_dir / "state.json").read_text(encoding="utf-8")).get("recommendations")
    except FileNotFoundError:
        return {}
    out: dict[str, dict[str, Any]] = {}
    for r in recs if isinstance(recs, list) else []:
        if not isinstance(r, dict) or r.get("action") not in ("buy", "sell"):
            continue
        symbol, headline = str(r.get("ticker") or "").upper().strip(), str(r.get("headline") or "")[:200]
        key = hashlib.sha256("|".join((str(r.get("at")), r["action"], symbol, headline)).encode()).hexdigest()[:16]
        out[key] = {"at": r.get("at"), "side": r["action"], "symbol": symbol, "headline": headline, "confidence": r.get("confidence"),
                    "investor": r.get("investor"), "suggested": r.get("suggested_notional_usd"), "dismissed": bool(r.get("dismissed"))}
    return out


def _call_of(offer: dict[str, Any], calls: dict[str, dict[str, Any]], taken: set[str]) -> str | None:
    """The newest free call for the same share, side and headline from the few minutes before the offer."""
    made = _time(offer.get("created_at"))
    best: tuple[datetime, str] | None = None
    for key, c in calls.items():
        at = _time(c.get("at"))
        if (key in taken or made is None or at is None or not timedelta(0) <= made - at <= LINK_WITHIN
                or (c.get("side"), c.get("symbol"), c.get("headline")) != (offer.get("side"), offer.get("symbol"), offer.get("headline"))):
            continue
        if best is None or at > best[0]:
            best = (at, key)
    return best[1] if best else None


def update(state_dir: Path, now: datetime | None = None, notifier: Any = None) -> bool:
    """Copy what is new or changed. True when the record was written."""
    from .live_offers import OfferBook, _locked
    state_dir, now = Path(state_dir), now or datetime.now(IST)
    path = state_dir / RECORD_FILE
    try:
        offers = OfferBook(state_dir).load()["offers"]
    except Exception as e:  # noqa: BLE001 - a damaged offer book is reported by the approvals code; the calls are still copied
        log.warning("offer record: the offer book could not be read (%s)", type(e).__name__)
        offers = {}
    try:
        calls = _call_rows(state_dir)
    except (OSError, ValueError, AttributeError) as e:
        log.warning("offer record: the list of calls could not be read (%s)", type(e).__name__)
        calls = {}
    if not offers and not calls:
        return False
    moved: Path | None = None
    with _locked(path):
        try:
            rec = load(state_dir) or _empty(now)
        except ValueError:
            moved = _set_aside(path, now)
            rec = _empty(now)
        before = json.dumps(rec, sort_keys=True)
        for key, call in calls.items():
            rec["calls"][key] = {**rec["calls"].get(key, {}), **call}
        for oid, o in offers.items():
            rec["offers"][oid] = {**rec["offers"].get(oid, {}), **_offer_row(o)}
        taken = {str(o["call"]) for o in rec["offers"].values() if o.get("call")}
        for oid in sorted(offers, key=lambda i: str(offers[i].get("created_at"))):
            row = rec["offers"][oid]
            if row.get("call"):
                continue
            found = _call_of(row, rec["calls"], taken)
            if found:
                taken.add(found)
                row["call"], row["investor"] = found, rec["calls"][found].get("investor")
                rec["calls"][found]["offer"] = oid
        changed = json.dumps(rec, sort_keys=True) != before
        if changed:
            atomic_write(path, json.dumps(rec, ensure_ascii=False))
    if moved is not None:
        log.error("the offer record could not be read; it was set aside as %s and a new one was started", moved.name)
        if notifier is not None:
            notifier.send("[RECORD] the lasting record of calls could not be read",
                          f"It was set aside as state/{moved.name} and a new record was started with what is still kept. No order or offer "
                          "is affected. An earlier copy is in state/backups.")
    return changed
