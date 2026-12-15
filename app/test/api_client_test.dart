import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:app/data/api_client.dart';
import 'package:app/data/net_rules.dart';

final _api = Uri.parse('http://100.101.102.103:8788');
final _act = Uri.parse('http://100.101.102.103:8789');
const _secret = 'sample-secret-sample-secret-sample-secret';

ApiClient _client(
  MockClientHandler h, {
  String? secret = _secret,
  Duration? timeout,
}) => ApiClient(
  api: _api,
  actions: _act,
  secret: () async => secret,
  client: MockClient(h),
  timeout: timeout ?? const Duration(seconds: 2),
);

http.Response _json(int code, Object body) => http.Response(
  jsonEncode(body),
  code,
  headers: {'content-type': 'application/json'},
);

void main() {
  test('sends the secret as a bearer token and maps statuses', () async {
    final seen = <http.Request>[];
    final c = _client((r) async {
      seen.add(r);
      switch (r.url.path) {
        case '/v1/ok':
          return _json(200, {'a': 1});
        case '/v1/unpaired':
          return _json(401, {'error': 'unauthorised'});
        case '/v1/busy':
          return _json(429, {'error': 'slow down'});
        case '/v1/nodata':
          return _json(503, {'error': 'no data yet'});
        case '/v1/stock':
          return _json(404, {'error': 'not stored', 'lookup': true});
        case '/v1/other404':
          return _json(404, {'error': 'nope'});
        case '/v1/odd':
          return http.Response('not json', 200);
        case '/v1/redirect':
          return http.Response(
            '',
            302,
            headers: {'location': 'http://evil.example/'},
          );
      }
      return _json(500, {});
    });
    expect(await c.get('/v1/ok'), isA<Ok>());
    expect((await c.get('/v1/ok') as Ok).value, {'a': 1});
    expect(seen.first.headers['Authorization'], 'Bearer $_secret');
    expect(seen.first.followRedirects, isFalse);
    expect(await c.get('/v1/unpaired'), isA<Unpaired>());
    expect(await c.get('/v1/busy'), isA<Busy>());
    expect(await c.get('/v1/nodata'), isA<NoDataYet>());
    expect(
      await c.get('/v1/stock', query: {'symbol': 'ZZZ'}),
      isA<NotStored>(),
    );
    expect(await c.get('/v1/other404'), isA<Unreachable>());
    expect(await c.get('/v1/odd'), isA<Unreachable>());
    expect(await c.get('/v1/redirect'), isA<Unreachable>());
    expect(await c.get('/v1/boom'), isA<Unreachable>());
  });

  test(
    'a socket error and a timeout are Unreachable with the plain reason',
    () async {
      final a = await _client((r) async => throw const SocketException('down'))
          .get('/v1/x');
      expect((a as Unreachable).why, 'Cannot reach the server');
      final b = await _client((r) async {
        await Future<void>.delayed(const Duration(seconds: 1));
        return _json(200, {});
      }, timeout: const Duration(milliseconds: 50)).get('/v1/x');
      expect((b as Unreachable).why, 'Cannot reach the server');
    },
  );

  test('refuses a path outside /v1 and never calls the network', () async {
    var calls = 0;
    final c = _client((r) async {
      calls++;
      return _json(200, {});
    });
    for (final bad in [
      '/api/order',
      'https://evil.example/v1/x',
      '../v1/x',
      '/v1/../api',
      '//evil.example/v1/x',
      '/v1/x?y=1',
      '/v1x',
      '',
    ]) {
      expect(await c.get(bad), isA<Unreachable>(), reason: bad);
    }
    expect(calls, 0);
  });

  test('no secret means unpaired, and nothing is sent', () async {
    var calls = 0;
    final c = _client((r) async {
      calls++;
      return _json(200, {});
    }, secret: null);
    expect(await c.get('/v1/x'), isA<Unpaired>());
    expect(calls, 0);
  });

  test(
    'plain http is refused outside the tailnet before anything is sent',
    () async {
      var calls = 0;
      final c = ApiClient(
        api: Uri.parse('http://8.8.8.8:8788'),
        actions: Uri.parse('http://example.com:8789'),
        secret: () async => _secret,
        client: MockClient((r) async {
          calls++;
          return _json(200, {});
        }),
      );
      expect(await c.get('/v1/x'), isA<Unreachable>());
      expect(await c.pair('KEY'), isA<Unreachable>());
      final https = ApiClient(
        api: Uri.parse('https://example.com'),
        actions: Uri.parse('https://example.com'),
        secret: () async => _secret,
        client: MockClient((r) async {
          calls++;
          return _json(200, {});
        }),
      );
      expect(await https.get('/v1/x'), isA<Unreachable>());
      expect(calls, 0);
    },
  );

  test('pair is a POST to the actions address and the secret never appears in the body', () async {
    late http.Request got;
    final c = _client((r) async {
      got = r;
      return _json(202, {'request': 'a' * 32});
    });
    final res = await c.pair('PUBKEY');
    expect((res as Ok<Map<String, dynamic>>).value['request'], 'a' * 32);
    expect(got.method, 'POST');
    expect(got.url.port, 8789);
    expect(got.url.path, '/v1/pair');
    expect(jsonDecode(got.body), {'pubkey': 'PUBKEY'});
    expect(got.body.contains(_secret), isFalse);
  });

  test('the tailnet rule', () {
    for (final ok in [
      '100.64.0.1',
      '100.101.102.103',
      '100.127.255.254',
      'fd7a:115c:a1e0::1',
      'fd7a:115c:a1e0:ab12::7',
    ]) {
      expect(isTailnetAddress(ok), isTrue, reason: ok);
    }
    for (final no in [
      '100.63.255.255',
      '100.128.0.1',
      '8.8.8.8',
      '192.168.1.5',
      'a.ts.net',
      'evil.example',
      '',
      'fd7a:115c:a1e1::1',
      'fe80::1',
    ]) {
      expect(isTailnetAddress(no), isFalse, reason: no);
    }
    expect(
      requestAllowed(Uri.parse('http://100.101.102.103:8788/v1/x')),
      isTrue,
    );
    expect(
      requestAllowed(Uri.parse('http://[fd7a:115c:a1e0::1]:8788/v1/x')),
      isTrue,
    );
    expect(requestAllowed(Uri.parse('http://8.8.8.8:8788/v1/x')), isFalse);
    expect(requestAllowed(Uri.parse('ftp://100.101.102.103/x')), isFalse);
    expect(requestAllowed(Uri.parse('https://example.com/v1/x')), isFalse);
    expect(requestAllowed(Uri.parse('https://100.101.102.103/v1/x')), isFalse);
  });
}
