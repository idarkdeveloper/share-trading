import base64
import os
import re
import subprocess
import sys

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa, utils

from trading_agent import app_keys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AT = "2026-12-14T08:00:00Z"
DER, SPKI = serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo

# Known answer: generated once with a throwaway key (the private half was discarded; none is kept anywhere).
KAT_PUB = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEk7zbXvFZ0utYWf4Sw4EZn3V8Zw6uRDKzslxEI2ACfqdipiJjO3K1tNaNQEeNwS1Xy8sIlXq5851OWkNl55x/LA=="
KAT_SIG = "MEQCIDORN7Z1AH5VoYMHfnGX83m+g5LD598aZWzcRfKYuiUOAiAWiI07c2yU5tphLC3PdHj8rwTyQ7gTYHAE6QzFtgDA5A=="


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def _key():
    k = ec.generate_private_key(ec.SECP256R1())
    return k, _b64(k.public_key().public_bytes(DER, SPKI))


def _sign(k, offer, code, at):
    return _b64(k.sign(app_keys.approval_message(offer, code, at), ec.ECDSA(hashes.SHA256())))


def test_a_good_signature_verifies_and_any_change_breaks_it():
    k, pub = _key()
    sig = _sign(k, "K7Q2", "code1", AT)
    assert app_keys.verify_approval(pub, "K7Q2", "code1", AT, sig) is True
    assert not app_keys.verify_approval(pub, "K7Q3", "code1", AT, sig)
    assert not app_keys.verify_approval(pub, "K7Q2", "code2", AT, sig)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", "2026-12-14T08:00:01Z", sig)
    assert not app_keys.verify_approval(_key()[1], "K7Q2", "code1", AT, sig)


def test_known_answer_so_a_library_change_cannot_silently_alter_behaviour():
    assert app_keys.verify_approval(KAT_PUB, "K7Q2", "code1", AT, KAT_SIG) is True
    assert app_keys.verify_approval(KAT_PUB, "K7Q2", "code1", AT.replace("08", "09"), KAT_SIG) is False
    assert app_keys.valid_pubkey(KAT_PUB)
    assert app_keys.approval_message("K7Q2", "code1", AT) == b"idev25-approve|K7Q2|code1|2026-12-14T08:00:00Z"
    assert app_keys.fingerprint(KAT_PUB) == 'acf7 2f15 adb4 5499'


@pytest.mark.parametrize("pub,sig", [("", "x"), ("not base64!", "x"), ("AAAA", "AAAA"), (None, None), (b"x", b"y"), (5, 6), ([], {})])
def test_garbage_is_false_not_an_error(pub, sig):
    assert app_keys.verify_approval(pub, "K7Q2", "c", "t", sig) is False


def test_the_signature_is_checked_strictly():
    k, pub = _key()
    sig = _sign(k, "K7Q2", "code1", AT)
    raw = base64.b64decode(sig)
    assert app_keys.verify_approval(pub, "K7Q2", "code1", AT, sig)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, sig + "\n")           # whitespace
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, " " + sig)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, sig[:4] + " " + sig[4:])
    assert KAT_SIG.endswith("==") and not app_keys.verify_approval(KAT_PUB, "K7Q2", "code1", AT, KAT_SIG.rstrip("="))  # padding
    urlsafe = base64.urlsafe_b64encode(raw).decode()
    if urlsafe != sig:
        assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, urlsafe)          # not the standard alphabet
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, _b64(raw + b"\x00"))  # trailing bytes after the DER
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, _b64(raw[:-1]))
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, "A" * 201)           # length cap
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, _b64(os.urandom(64)))  # valid base64 of garbage


def test_a_signature_from_another_curve_or_a_raw_pair_is_refused():
    k, pub = _key()
    other = ec.generate_private_key(ec.SECP384R1())
    sig384 = _b64(other.sign(app_keys.approval_message("K7Q2", "c", AT), ec.ECDSA(hashes.SHA256())))
    assert not app_keys.verify_approval(pub, "K7Q2", "c", AT, sig384)
    r, s = utils.decode_dss_signature(base64.b64decode(_sign(k, "K7Q2", "c", AT)))
    assert not app_keys.verify_approval(pub, "K7Q2", "c", AT, _b64(r.to_bytes(32, "big") + s.to_bytes(32, "big")))  # P1363, not DER


@pytest.mark.parametrize("offer,code,at", [
    ("", "c", AT), ("K7Q2", "", AT), ("K7Q2", "c", ""),
    ("K7|Q2", "c", AT), ("K7Q2", "c|d", AT), ("K7Q2", "c", "a|b"),
    ("K7Q2", "c\n", AT), ("K7Q2", "c", "é"), ("K7Q2", "c\x00", AT), (None, "c", AT), ("K7Q2", 5, AT), ("K7Q2", "c", b"t"),
])
def test_fields_that_could_blur_the_message_are_refused(offer, code, at):
    k, pub = _key()
    # sign the raw bytes the phone might have meant, bypassing approval_message's own refusal
    try:
        msg = f"idev25-approve|{offer}|{code}|{at}".encode()
    except Exception:
        msg = b"x"
    sig = _b64(k.sign(msg, ec.ECDSA(hashes.SHA256())))
    assert app_keys.verify_approval(pub, offer, code, at, sig) is False
    with pytest.raises(ValueError):
        app_keys.approval_message(offer, code, at)


def test_two_different_triples_never_make_the_same_message():
    assert app_keys.approval_message("a", "b", "c") == b"idev25-approve|a|b|c"
    with pytest.raises(ValueError):
        app_keys.approval_message("a|b", "c", "d")
    with pytest.raises(ValueError):
        app_keys.approval_message("a", "b|c", "d")


def test_huge_inputs_are_false():
    k, pub = _key()
    sig = _sign(k, "K7Q2", "code1", AT)
    assert not app_keys.verify_approval("A" * 10_000_000, "K7Q2", "code1", AT, sig)
    assert not app_keys.verify_approval(pub, "K7Q2", "code1", AT, "A" * 10_000_000)
    assert not app_keys.verify_approval(pub, "K" * 10_000_000, "code1", AT, sig)
    assert not app_keys.verify_approval(pub + "A" * 200, "K7Q2", "code1", AT, sig)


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
    assert app_keys.verify_approval(pub, "K7Q2", "c", AT, sig) is True
    assert app_keys.verify_approval(bad, "K7Q2", "c", AT, sig) is False


def test_invalid_points_and_infinity_are_not_valid():
    der = bytearray(ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(DER, SPKI))
    off_curve = bytes(der[:-1]) + bytes([der[-1] ^ 1])           # flip a bit of y: not on the curve
    assert not app_keys.valid_pubkey(_b64(off_curve))
    header = bytes(der[:-65])
    assert not app_keys.valid_pubkey(_b64(header + b"\x00" * 65))   # all-zero point
    assert not app_keys.valid_pubkey(_b64(header + b"\x04" + b"\x00" * 64))
    assert not app_keys.valid_pubkey(_b64(header[:-1] + b"\x02" + b"\x00"))  # malformed length / infinity-ish
    assert not app_keys.verify_approval(_b64(off_curve), "K7Q2", "c", AT, KAT_SIG)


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
