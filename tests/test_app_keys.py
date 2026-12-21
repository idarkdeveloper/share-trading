import base64
import os
import re
import subprocess
import sys

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa, utils

from trading_agent import app_keys

from .conftest import SIGNED, _b64, _key, _sign

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AT = "2026-12-14T08:00:00Z"
DER, SPKI = serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo

# Known answer: generated once with a throwaway key (the private half was discarded; none is kept anywhere).
# (the v2 message: it also covers mode, side, symbol and quantity)
KAT_PUB = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPm2lzKnhg/uvIKZRylw1SXqxOXvYcKVZMEcLo8irPsEIgzBHML+UA4cfee5sqgmNzOUnUWzS5LX7rZdq7A0SVg=="
KAT_SIG = "MEUCIGzTntWJldFIZBNVOGOTqWZEwkyM5n+eizq2IhBsXnxSAiEAu7jrx3/y3artJ52L/sb8uZpb8Tvflla5G7aCcAoAeiA="
W = SIGNED   # mode, side, symbol, qty of the order the test signatures are about


def test_a_good_signature_verifies_and_any_change_breaks_it():
    k, pub = _key()
    sig = _sign(k, "K7Q2", "code1", AT)
    assert app_keys.verify_approval(pub, "K7Q2", "code1", AT, sig, **W) is True
    assert not app_keys.verify_approval(pub, "K7Q3", "code1", AT, sig, **W)
    assert not app_keys.verify_approval(pub, "K7Q2", "code2", AT, sig, **W)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", "2026-12-14T08:00:01Z", sig, **W)
    assert not app_keys.verify_approval(_key()[1], "K7Q2", "code1", AT, sig, **W)


def test_known_answer_so_a_library_change_cannot_silently_alter_behaviour():
    assert app_keys.verify_approval(KAT_PUB, "K7Q2", "code1", AT, KAT_SIG, **W) is True
    assert app_keys.verify_approval(KAT_PUB, "K7Q2", "code1", AT.replace("08", "09"), KAT_SIG, **W) is False
    assert app_keys.valid_pubkey(KAT_PUB)
    assert app_keys.approval_message("K7Q2", "code1", AT, **W) == b"idev25-approve|v2|K7Q2|code1|2026-12-14T08:00:00Z|dry|buy|SAMPLEA|2"
    assert app_keys.fingerprint(KAT_PUB) == 'af59 77fa c67a f50a'


@pytest.mark.parametrize("pub,sig", [("", "x"), ("not base64!", "x"), ("AAAA", "AAAA"), (None, None), (b"x", b"y"), (5, 6), ([], {})])
def test_garbage_is_false_not_an_error(pub, sig):
    assert app_keys.verify_approval(pub, "K7Q2", "c", "t", sig, **W) is False


def test_the_signature_is_checked_strictly():
    k, pub = _key()
    sig = _sign(k, "K7Q2", "code1", AT)
    raw = base64.b64decode(sig)
    assert app_keys.verify_approval(pub, "K7Q2", "code1", AT, sig, **W)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, sig + "\n", **W)           # whitespace
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, " " + sig, **W)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, sig[:4] + " " + sig[4:], **W)
    assert KAT_SIG.endswith("=") and not app_keys.verify_approval(KAT_PUB, "K7Q2", "code1", AT, KAT_SIG.rstrip("="), **W)  # padding
    urlsafe = base64.urlsafe_b64encode(raw).decode()
    if urlsafe != sig:
        assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, urlsafe, **W)          # not the standard alphabet
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, _b64(raw + b"\x00"), **W)  # trailing bytes after the DER
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, _b64(raw[:-1]), **W)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, "A" * 201, **W)           # length cap
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, _b64(os.urandom(64)), **W)  # valid base64 of garbage


def test_a_signature_from_another_curve_or_a_raw_pair_is_refused():
    k, pub = _key()
    other = ec.generate_private_key(ec.SECP384R1())
    sig384 = _b64(other.sign(app_keys.approval_message("K7Q2", "c", AT, **W), ec.ECDSA(hashes.SHA256())))
    assert not app_keys.verify_approval(pub, "K7Q2", "c", AT, sig384, **W)
    r, s = utils.decode_dss_signature(base64.b64decode(_sign(k, "K7Q2", "c", AT)))
    assert not app_keys.verify_approval(pub, "K7Q2", "c", AT, _b64(r.to_bytes(32, "big") + s.to_bytes(32, "big")), **W)  # P1363, not DER


@pytest.mark.parametrize("offer,code,at", [
    ("", "c", AT), ("K7Q2", "", AT), ("K7Q2", "c", ""),
    ("K7|Q2", "c", AT), ("K7Q2", "c|d", AT), ("K7Q2", "c", "a|b"),
    ("K7Q2", "c\n", AT), ("K7Q2", "c", "é"), ("K7Q2", "c\x00", AT), (None, "c", AT), ("K7Q2", 5, AT), ("K7Q2", "c", b"t"),
])
def test_fields_that_could_blur_the_message_are_refused(offer, code, at):
    k, pub = _key()
    # sign the raw bytes the phone might have meant, bypassing approval_message's own refusal
    try:
        msg = f"idev25-approve|v2|{offer}|{code}|{at}|dry|buy|SAMPLEA|2".encode()
    except Exception:
        msg = b"x"
    sig = _b64(k.sign(msg, ec.ECDSA(hashes.SHA256())))
    assert app_keys.verify_approval(pub, offer, code, at, sig, **W) is False
    with pytest.raises(ValueError):
        app_keys.approval_message(offer, code, at, **W)


def test_two_different_triples_never_make_the_same_message():
    assert app_keys.approval_message("a", "b", "c", **W) == b"idev25-approve|v2|a|b|c|dry|buy|SAMPLEA|2"
    with pytest.raises(ValueError):
        app_keys.approval_message("a|b", "c", "d", **W)
    with pytest.raises(ValueError):
        app_keys.approval_message("a", "b|c", "d", **W)


# -- task 7, commit 3: the signature covers what is being bought ---------------------------------------------------------------
def test_the_message_is_exactly_the_v2_layout_for_each_mode_and_side():
    for mode in ("dry", "live"):
        for side in ("buy", "sell"):
            got = app_keys.approval_message("a1b2c3d4e5f6", "CODE", AT, mode=mode, side=side, symbol="M&M-BE.NS_1", qty=96)
            assert got == f"idev25-approve|v2|a1b2c3d4e5f6|CODE|{AT}|{mode}|{side}|M&M-BE.NS_1|96".encode()


@pytest.mark.parametrize("field,value", [("mode", "paper"), ("mode", "DRY"), ("mode", ""), ("mode", None), ("mode", "d|ry"),
                                        ("side", "BUY"), ("side", "short"), ("side", ""), ("side", None),
                                        ("symbol", ""), ("symbol", "A|B"), ("symbol", "A\n"), ("symbol", "É"), ("symbol", None),
                                        ("symbol", 5), ("qty", 0), ("qty", -1), ("qty", 2.5), ("qty", "2"), ("qty", None),
                                        ("qty", True), ("qty", 10 ** 30)])
def test_a_field_that_could_blur_or_misstate_the_order_is_refused(field, value):
    k, pub = _key()
    what = {**W, field: value}
    with pytest.raises(ValueError):
        app_keys.approval_message("K7Q2", "c", AT, **what)
    sig = _sign(k, "K7Q2", "c", AT)
    assert app_keys.verify_approval(pub, "K7Q2", "c", AT, sig, **what) is False


@pytest.mark.parametrize("field,value", [("mode", "live"), ("side", "sell"), ("symbol", "SAMPLEB"), ("qty", 3), ("qty", 20)])
def test_a_signature_for_one_order_never_verifies_for_another(field, value):
    k, pub = _key()
    sig = _sign(k, "K7Q2", "c", AT)
    assert app_keys.verify_approval(pub, "K7Q2", "c", AT, sig, **W) is True
    assert app_keys.verify_approval(pub, "K7Q2", "c", AT, sig, **{**W, field: value}) is False


def test_the_fields_are_required_so_an_old_style_call_cannot_slip_through():
    with pytest.raises(TypeError):
        app_keys.approval_message("K7Q2", "c", AT)   # type: ignore[call-arg]
    with pytest.raises(TypeError):
        app_keys.verify_approval(_key()[1], "K7Q2", "c", AT, "x")   # type: ignore[call-arg]


def test_a_v1_signature_over_id_code_and_time_alone_is_refused():
    from cryptography.hazmat.primitives import hashes as h
    k, pub = _key()
    v1 = _b64(k.sign(f"idev25-approve|K7Q2|c|{AT}".encode(), ec.ECDSA(h.SHA256())))
    assert app_keys.verify_approval(pub, "K7Q2", "c", AT, v1, **W) is False


def test_huge_inputs_are_false():
    k, pub = _key()
    sig = _sign(k, "K7Q2", "code1", AT)
    assert not app_keys.verify_approval("A" * 10_000_000, "K7Q2", "code1", AT, sig, **W)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, "A" * 10_000_000, **W)
    assert not app_keys.verify_approval(pub, "K" * 10_000_000, "code1", AT, sig, **W)
    assert not app_keys.verify_approval(pub + "A" * 200, "K7Q2", "code1", AT, sig, **W)


def _pub_of(private) -> bytes:
    return private.public_key().public_bytes(DER, SPKI)


def test_only_p256_keys_in_canonical_der_are_valid():
    good = _key()[1]
    assert app_keys.valid_pubkey(good) is True
    assert not app_keys.valid_pubkey(_b64(_pub_of(ec.generate_private_key(ec.SECP384R1()))))
    assert not app_keys.valid_pubkey(_b64(_pub_of(ec.generate_private_key(ec.SECP256K1()))))
    assert not app_keys.valid_pubkey(_b64(_pub_of(rsa.generate_private_key(65537, 2048))))
    assert not app_keys.valid_pubkey(_b64(_pub_of(ed25519.Ed25519PrivateKey.generate())))


def test_p256_in_the_wrong_form_is_not_valid():
    k = ec.generate_private_key(ec.SECP256R1()).public_key()
    assert not app_keys.valid_pubkey(_b64(k.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.CompressedPoint)))
    assert not app_keys.valid_pubkey(_b64(k.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)))
    assert not app_keys.valid_pubkey(_b64(k.public_bytes(serialization.Encoding.PEM, SPKI)))
    der = k.public_bytes(DER, SPKI)
    assert not app_keys.valid_pubkey(_b64(der + b"\x00"))       # trailing garbage
    assert not app_keys.valid_pubkey(_b64(der[:-1]))
    assert app_keys.valid_pubkey(_b64(der))


def _compressed_spki(x_bytes: bytes, prefix: int) -> bytes:
    """A hand-built SubjectPublicKeyInfo holding a COMPRESSED P-256 point (ecPublicKey, prime256v1)."""
    alg = bytes.fromhex("301306072a8648ce3d020106082a8648ce3d030107")
    bits = b"\x03" + bytes([1 + 1 + 32]) + b"\x00" + bytes([prefix]) + x_bytes
    body = alg + bits
    return b"\x30" + bytes([len(body)]) + body


def test_a_compressed_point_in_a_proper_spki_is_refused_by_the_canonical_check():
    k, pub = _key()
    nums = k.public_key().public_numbers()
    x = nums.x.to_bytes(32, "big")
    spki = _compressed_spki(x, 2 + (nums.y & 1))
    # the library accepts it (that is why the re-encode comparison matters)
    loaded = serialization.load_der_public_key(spki)
    assert loaded.public_numbers() == nums
    bad = _b64(spki)
    assert app_keys.valid_pubkey(bad) is False
    sig = _sign(k, "K7Q2", "c", AT)
    assert app_keys.verify_approval(pub, "K7Q2", "c", AT, sig, **W) is True
    assert app_keys.verify_approval(bad, "K7Q2", "c", AT, sig, **W) is False


def test_invalid_points_and_infinity_are_not_valid():
    der = bytearray(ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(DER, SPKI))
    off_curve = bytes(der[:-1]) + bytes([der[-1] ^ 1])           # flip a bit of y: not on the curve
    assert not app_keys.valid_pubkey(_b64(off_curve))
    header = bytes(der[:-65])
    assert not app_keys.valid_pubkey(_b64(header + b"\x00" * 65))   # all-zero point
    assert not app_keys.valid_pubkey(_b64(header + b"\x04" + b"\x00" * 64))
    assert not app_keys.valid_pubkey(_b64(header[:-1] + b"\x02" + b"\x00"))  # malformed length / infinity-ish
    assert not app_keys.verify_approval(_b64(off_curve), "K7Q2", "c", AT, KAT_SIG, **W)


@pytest.mark.parametrize("bad", [None, b"x", 5, "", "A" * 201, "not base64!", "MFkw\n", " MFkw", [], "AAAA"])
def test_valid_pubkey_never_raises(bad):
    assert app_keys.valid_pubkey(bad) is False


def test_pubkey_base64_must_be_strict():
    good = _key()[1]
    assert not app_keys.valid_pubkey(good + "\n")
    assert not app_keys.valid_pubkey(good[:10] + " " + good[10:])
    assert not app_keys.valid_pubkey(good.rstrip("=") if good.endswith("=") else good + "=")


def test_fingerprint_shape_and_value():
    _, pub = _key()
    fp = app_keys.fingerprint(pub)
    assert re.fullmatch(r"([0-9a-f]{4} ){3}[0-9a-f]{4}", fp)
    import hashlib
    h = hashlib.sha256(base64.b64decode(pub)).hexdigest()[:16]
    assert fp.replace(" ", "") == h
    assert app_keys.fingerprint(pub) == fp


def test_fingerprint_refuses_an_invalid_key():
    for bad in ("", "AAAA", None, _b64(_pub_of(ec.generate_private_key(ec.SECP384R1())))):
        with pytest.raises(ValueError):
            app_keys.fingerprint(bad)


def test_no_private_key_is_in_the_repo_fixtures():
    src = open(__file__, encoding="utf-8").read()
    assert "BEGIN" + " PRIVATE" not in src and "BEGIN EC " + "PRIVATE" not in src


def test_cryptography_is_loaded_by_app_keys_alone():
    code = ("import sys\n"
            f"sys.path.insert(0, {ROOT!r})\n"
            "import trading_agent.app_auth, trading_agent.app_api, trading_agent.app_actions, trading_agent.app_requests\n"
            "print(','.join(m for m in ('cryptography', 'segno', 'trading_agent.app_keys') if m in sys.modules))\n")
    out = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, check=True)
    assert out.stdout.strip() == ""
