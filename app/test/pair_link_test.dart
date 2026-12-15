import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/pairing/pair_link.dart';

final _s = 'a' * 43;
const _ok = 'server=http%3A%2F%2F100.101.102.103%3A8789&api=http%3A%2F%2F100.101.102.103%3A8788';

void main() {
  test('parsePairLink accepts the server command output', () {
    final p = parsePairLink('idev25://pair?name=pixel&secret=$_s&$_ok')!;
    expect(p.name, 'pixel');
    expect(p.secret, _s);
    expect(p.server.host, '100.101.102.103');
    expect(p.server.port, 8789);
    expect(p.api.host, '100.101.102.103');
    expect(p.api.port, 8788);
  });

  test('parsePairLink accepts an IPv6 tailnet address and a name of 40 characters', () {
    final p = parsePairLink('idev25://pair?name=${'n' * 40}&secret=$_s&server=http://[fd7a:115c:a1e0::1]:8789&api=http://[fd7a:115c:a1e0::1]:8788')!;
    expect(p.api.host, 'fd7a:115c:a1e0::1');
    expect(p.name.length, 40);
  });

  test('parsePairLink refuses anything else', () {
    const plain = 'server=http://100.101.102.103:8789&api=http://100.101.102.103:8788';
    final bad = <String>[
      '',
      'https://evil.example',
      'idev25://pair?name=p&secret=short&$plain',
      'idev25://pair?name=p&secret=$_s&server=http://a.ts.net&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=$_s&server=http://evil.example&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=$_s&server=http://8.8.8.8:8789&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=$_s&server=http://100.128.0.1:8789&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=$_s&server=https://a.ts.net&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=$_s&server=https://100.101.102.103:8789&api=http://100.101.102.103:8788',
      // both addresses are required and both must be inside the tailnet
      'idev25://pair?name=p&secret=$_s&server=http://100.101.102.103:8789',
      'idev25://pair?name=p&secret=$_s&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=$_s&server=http://100.101.102.103:8789&api=http://8.8.8.8:8788',
      // no port, extra parts, credentials
      'idev25://pair?name=p&secret=$_s&server=http://100.101.102.103&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=$_s&server=http://100.101.102.103:8789/x&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=$_s&server=http://u:p@100.101.102.103:8789&api=http://100.101.102.103:8788',
      // wrong scheme or host, missing or repeated parts, bad name
      'idev25://approve?name=p',
      'idev25://pair?secret=$_s&$plain',
      'idev25://pair?name=&secret=$_s&$plain',
      'idev25://pair?name=${'n' * 41}&secret=$_s&$plain',
      'idev25://pair?name=p&secret=$_s&secret=$_s&$plain',
      'idev25://pair?name=p&secret=${'a' * 19}&$plain',
      'idev25://pair?name=p&secret=${'a' * 129}&$plain',
      'idev25://pair?name=p&secret=${'a' * 42}!&$plain',
      'http://pair?name=p&secret=$_s&$plain',
    ];
    for (final b in bad) {
      expect(parsePairLink(b), isNull, reason: b);
    }
  });

  test('the fingerprint is computed locally from known DER bytes', () {
    // the vector from the plan: made with the server\'s app_keys.fingerprint on a throwaway key
    const der =
        'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPm2lzKnhg/uvIKZRylw1SXqxOXvYcKVZMEcLo8irPsEIgzBHML+UA4cfee5sqgmNzOUnUWzS5LX7rZdq7A0SVg==';
    expect(fingerprintOf(base64Decode(der)), 'af59 77fa c67a f50a');
  });

  test('sameFingerprint ignores spaces and case, and never matches nothing', () {
    expect(sameFingerprint('af59 77fa c67a f50a', 'AF5977FAC67AF50A'), isTrue);
    expect(sameFingerprint('af59 77fa c67a f50a', 'af59 77fa c67a f50b'), isFalse);
    expect(sameFingerprint('', ''), isFalse);
  });
}
