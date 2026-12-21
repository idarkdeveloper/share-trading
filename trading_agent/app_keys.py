"""Device keys for approving an order from the phone (used by the bridge only).

The phone holds an ECDSA P-256 private key behind its fingerprint sensor and signs ``approval_message`` (the offer, the code, the time and the order's mode, side, share and quantity). The bridge
holds the public key (base64 of DER SubjectPublicKeyInfo) and calls ``verify_approval`` before a real order may be
placed, so every check here is strict and every failure is ``False``, never an exception. Only this module imports
``cryptography``; the phone-facing processes never load it."""

from __future__ import annotations

import base64
import binascii
import hashlib
from typing import Any

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

MAX_B64 = 200   # a size guard only: a P-256 SubjectPublicKeyInfo is 124 base64 characters, a DER signature at most 96
_SEP = "|"


def _field(value: Any) -> str:
    if not (isinstance(value, str) and value and value.isascii() and value.isprintable() and _SEP not in value):
        raise ValueError("a signed field must be non-empty printable ASCII without '|'")
    return value


_MODES, _SIDES = ("dry", "live"), ("buy", "sell")
MAX_QTY = 10 ** 12   # far above any real order; keeps the decimal text short


def approval_message(offer_id: str, code: str, at: str, *, mode: str, side: str, symbol: str, qty: int) -> bytes:
    """The exact bytes the phone signs (version 2): ``idev25-approve|v2|<id>|<code>|<at>|<mode>|<side>|<symbol>|<qty>``.
    The signature therefore covers WHAT is being bought, not only which offer: ``mode`` is "dry" or "live", ``side``
    "buy" or "sell" (lower case), ``symbol`` as the offer has it and ``qty`` the whole-number quantity in decimal. '|'
    separates the fields, so a field containing it is refused (and so is anything but printable ASCII, an empty field, a
    mode or side outside the two allowed, or a quantity that is not a positive whole number): two different orders can
    then never produce the same message. ValueError for any of these."""
    if mode not in _MODES or side not in _SIDES:
        raise ValueError("mode must be dry or live, side must be buy or sell")
    if not (isinstance(qty, int) and not isinstance(qty, bool) and 0 < qty <= MAX_QTY):
        raise ValueError("qty must be a positive whole number")
    parts = [_field(offer_id), _field(code), _field(at), mode, side, _field(symbol), str(qty)]
    return f"idev25-approve|v2|{_SEP.join(parts)}".encode("ascii")


def _decode(text: Any) -> bytes:
    """Standard base64, strictly: str only, capped, no whitespace, correct padding."""
    if not isinstance(text, str) or not text or len(text) > MAX_B64 or not text.isascii():
        raise ValueError("not base64")
    try:
        return base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("not base64") from None


def _load(pubkey_b64: Any) -> ec.EllipticCurvePublicKey:
    der = _decode(pubkey_b64)
    try:
        key = serialization.load_der_public_key(der)
    except Exception:  # noqa: BLE001 - whatever the parser says, the key is not usable
        raise ValueError("not a public key") from None
    if not isinstance(key, ec.EllipticCurvePublicKey) or not isinstance(key.curve, ec.SECP256R1):
        raise ValueError("not a P-256 key")
    if key.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo) != der:
        raise ValueError("not in canonical form")   # trailing garbage or an unusual encoding
    return key


def valid_pubkey(pubkey_b64: str) -> bool:
    try:
        _load(pubkey_b64)
        return True
    except Exception:  # noqa: BLE001
        return False


def fingerprint(pubkey_b64: str) -> str:
    """First 16 hex characters of SHA-256 over the DER bytes, in groups of four. ValueError for an invalid key."""
    _load(pubkey_b64)
    h = hashlib.sha256(base64.b64decode(pubkey_b64, validate=True)).hexdigest()[:16]
    return " ".join(h[i:i + 4] for i in range(0, 16, 4))


def verify_approval(pubkey_b64: str, offer_id: str, code: str, at: str, sig_b64: str, *, mode: str, side: str,
                    symbol: str, qty: int) -> bool:
    """True only if ``sig_b64`` is the key's signature over the version 2 message for exactly this order."""
    try:
        key = _load(pubkey_b64)
        message = approval_message(offer_id, code, at, mode=mode, side=side, symbol=symbol, qty=qty)
        key.verify(_decode(sig_b64), message, ec.ECDSA(hashes.SHA256()))
        return True
    except Exception:  # noqa: BLE001 - any failure at all means "not approved"
        return False
