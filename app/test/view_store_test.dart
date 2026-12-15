import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:app/data/api_client.dart';
import 'package:app/data/cache.dart';
import 'package:app/data/view_store.dart';
import 'package:app/widgets/freshness_line.dart';

final _now = DateTime.utc(2026, 12, 14, 8, 30); // 14:00 IST
const _secret = 'sample-secret-sample-secret-sample-secret';

http.Response _json(int code, Object body) =>
    http.Response(jsonEncode(body), code);
String _ist(DateTime utc) =>
    '${utc.add(const Duration(hours: 5, minutes: 30)).toIso8601String().split('.').first}+05:30';

ApiClient _api(MockClientHandler h) => ApiClient(
  api: Uri.parse('http://100.101.102.103:8788'),
  actions: Uri.parse('http://100.101.102.103:8789'),
  secret: () async => _secret,
  client: MockClient(h),
  timeout: const Duration(seconds: 2),
);

ViewStore _store(ApiClient api, Cache cache, {String path = '/v1/portfolio'}) =>
    ViewStore(path: path, api: api, cache: cache, now: () => _now);

void main() {
  test('opens on the saved answer, then replaces it', () async {
    final cache = MemoryCache();
    await cache.put('/v1/portfolio', {
      'as_of': _ist(DateTime.utc(2026, 12, 12, 10, 5)),
      'total': 1,
    });
    final gate = Completer<void>();
    final store = _store(
      _api((r) async {
        await gate.future;
        return _json(200, {
          'as_of': _ist(_now.subtract(const Duration(minutes: 3))),
          'age_s': 180,
          'total': 2,
        });
      }),
      cache,
    );
    final seen = <ViewState>[];
    store.addListener(() => seen.add(store.state));
    final done = store.load();
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(store.state.data!['total'], 1);
    expect(store.state.freshness, Freshness.stale);
    expect(store.state.loading, isTrue);
    gate.complete();
    await done;
    expect(store.state.data!['total'], 2);
    expect(store.state.freshness, Freshness.fresh);
    expect(store.state.loading, isFalse);
    expect((await cache.get('/v1/portfolio'))!['total'], 2);
  });

  test(
    'server unreachable with a saved answer is stale with the reason',
    () async {
      final cache = MemoryCache();
      await cache.put('/v1/portfolio', {
        'as_of': _ist(_now.subtract(const Duration(minutes: 1))),
        'total': 1,
      });
      final store = _store(_api((r) async => throw Exception('down')), cache);
      await store.load();
      expect(store.state.data!['total'], 1);
      expect(store.state.freshness, Freshness.stale);
      expect(store.state.why, 'Cannot reach the server');
      expect(store.state.loading, isFalse);
    },
  );

  test('server unreachable with nothing saved is unavailable, and the spinner ends', () async {
    final store = _store(
      _api((r) async => throw Exception('down')),
      MemoryCache(),
    );
    await store.load();
    expect(store.state.data, isNull);
    expect(store.state.freshness, Freshness.unavailable);
    expect(store.state.why, 'Cannot reach the server');
    expect(store.state.loading, isFalse);
  });

  test('an answer with no as_of is unknown, never fresh', () async {
    final store = _store(
      _api((r) async => _json(200, {'total': 5})),
      MemoryCache(),
    );
    await store.load();
    expect(store.state.freshness, Freshness.unknown);
    expect(store.state.data!['total'], 5);
  });

  test('an old answer from the server is stale, in words', () async {
    final store = _store(
      _api(
        (r) async => _json(200, {
          'as_of': _ist(_now.subtract(const Duration(hours: 3))),
          'age_s': 10800,
        }),
      ),
      MemoryCache(),
    );
    await store.load();
    expect(store.state.freshness, Freshness.stale);
    expect(store.state.why, 'figures are old');
  });

  test("the server's own stale flag is honoured", () async {
    final store = _store(
      _api(
        (r) async =>
            _json(200, {'as_of': _ist(_now), 'age_s': 5, 'stale': true}),
      ),
      MemoryCache(),
    );
    await store.load();
    expect(store.state.freshness, Freshness.stale);
  });

  test('market closed is said in words', () async {
    final store = _store(
      _api(
        (r) async => _json(200, {
          'as_of': _ist(_now),
          'age_s': 5,
          'market_closed': true,
        }),
      ),
      MemoryCache(),
    );
    await store.load();
    expect(store.state.freshness, Freshness.stale);
    expect(store.state.why, 'Market closed: figures from the close');
  });

  test('stopped is said in words', () async {
    final store = _store(
      _api(
        (r) async =>
            _json(200, {'as_of': _ist(_now), 'age_s': 5, 'badge': 'stopped'}),
      ),
      MemoryCache(),
      path: '/v1/mode',
    );
    await store.load();
    expect(store.state.why, 'stopped');
    expect(store.state.freshness, Freshness.stale);
  });

  test('unpaired clears every saved answer and says so', () async {
    final cache = MemoryCache();
    await cache.put('/v1/portfolio', {'as_of': _ist(_now), 'total': 1});
    await cache.put('/v1/ideas', {'as_of': _ist(_now)});
    final store = _store(
      _api((r) async => _json(401, {'error': 'unauthorised'})),
      cache,
    );
    await store.load();
    expect(store.state.unpaired, isTrue);
    expect(store.state.data, isNull);
    expect(cache.data, isEmpty);
  });

  test('a share the server has not stored says so', () async {
    final store = ViewStore(
      path: '/v1/stock',
      query: const {'symbol': 'ZZZ'},
      cache: MemoryCache(),
      now: () => _now,
      api: _api(
        (r) async => _json(404, {'error': 'not stored', 'lookup': true}),
      ),
    );
    await store.load();
    expect(store.state.notStored, isTrue);
  });

  test('a saved answer for one share is not shown for another', () async {
    final cache = MemoryCache();
    await cache.put('/v1/stock?symbol=AAA', {
      'as_of': _ist(_now),
      'symbol': 'AAA',
    });
    final store = ViewStore(
      path: '/v1/stock',
      query: const {'symbol': 'BBB'},
      cache: cache,
      now: () => _now,
      api: _api((r) async => throw Exception('down')),
    );
    await store.load();
    expect(store.state.data, isNull);
  });

  test('busy and no-data-yet keep what is on screen', () async {
    final cache = MemoryCache();
    await cache.put('/v1/portfolio', {'as_of': _ist(_now), 'total': 1});
    final busy = _store(_api((r) async => _json(429, {})), cache);
    await busy.load();
    expect(busy.state.data!['total'], 1);
    expect(busy.state.why, contains('busy'));
    final none = _store(_api((r) async => _json(503, {})), cache);
    await none.load();
    expect(none.state.data!['total'], 1);
  });
}
