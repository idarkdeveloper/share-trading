import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import '../data/net_rules.dart';

typedef PairLink = ({Uri server, Uri api, String name, String secret});

final _secretRe = RegExp(r'^[A-Za-z0-9_-]{20,128}$');

/// `idev25://pair?name=…&secret=…&server=…&api=…` where `server` is the actions service and `api` the read service.
/// Null unless every part is present exactly once and both addresses are plain http to a tailnet address with a port.
PairLink? parsePairLink(String text) {
  final u = Uri.tryParse(text.trim());
  if (u == null || u.scheme != 'idev25' || u.host != 'pair') return null;
  String? one(String k) {
    final v = u.queryParametersAll[k];
    return (v != null && v.length == 1) ? v.single : null;
  }

  final name = one('name'), secret = one('secret');
  if (name == null || name.isEmpty || name.runes.length > 40 || name.runes.any((r) => r < 0x20 || r == 0x7f)) return null;
  if (secret == null || !_secretRe.hasMatch(secret)) return null;
  final server = _tailnetBase(one('server')), api = _tailnetBase(one('api'));
  if (server == null || api == null) return null;
  return (server: server, api: api, name: name, secret: secret);
}

Uri? _tailnetBase(String? s) {
  if (s == null) return null;
  final u = Uri.tryParse(s);
  if (u == null || u.scheme != 'http' || !u.hasPort || u.userInfo.isNotEmpty || u.hasQuery || u.hasFragment) return null;
  if (u.path.isNotEmpty && u.path != '/') return null;
  if (!isTailnetAddress(u.host)) return null;
  return Uri(scheme: 'http', host: u.host, port: u.port);
}

/// The first 16 hex characters of SHA-256 over the DER SubjectPublicKeyInfo bytes, in groups of four.
/// The same rule as the server's `app_keys.fingerprint`, computed here from the phone's own key.
String fingerprintOf(List<int> derSpki) {
  final h = sha256.convert(Uint8List.fromList(derSpki)).toString().substring(0, 16);
  return [for (var i = 0; i < 16; i += 4) h.substring(i, i + 4)].join(' ');
}

/// Compare two fingerprints ignoring spaces and case.
bool sameFingerprint(String a, String b) =>
    a.replaceAll(' ', '').toLowerCase() == b.replaceAll(' ', '').toLowerCase() && a.trim().isNotEmpty;
