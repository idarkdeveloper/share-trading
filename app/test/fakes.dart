import 'dart:convert';
import 'dart:typed_data';

import 'package:app/more/app_update.dart';
import 'package:app/data/action_client.dart' show ActionClient;
import 'package:app/data/api_client.dart';
import 'package:app/data/cache.dart';
import 'package:app/data/secret_store.dart';
import 'package:app/data/services.dart';
import 'package:app/more/app_lock.dart';
import 'package:app/pairing/device_key.dart';
import 'package:app/search/dictation.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A fake key: a fixed public key, a recorded sign call, switches for each failure.
class FakeDeviceKey implements DeviceKey {
  FakeDeviceKey({this.fingerprintEnrolled = true, this.failCreate = false});
  bool fingerprintEnrolled;
  bool failCreate;
  bool failSign = false;
  bool has = false;
  int creates = 0;
  final List<List<int>> signed = [];

  /// Real DER SubjectPublicKeyInfo bytes (the vector from the plan), so the fingerprint is af59 77fa c67a f50a.
  static const pubB64 =
      'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPm2lzKnhg/uvIKZRylw1SXqxOXvYcKVZMEcLo8irPsEIgzBHML+UA4cfee5sqgmNzOUnUWzS5LX7rZdq7A0SVg==';
  static const fingerprint = 'af59 77fa c67a f50a';

  @override
  Future<bool> canUseFingerprint() async => fingerprintEnrolled;
  @override
  Future<String> createAndExportPublicKey() async {
    if (failCreate) {
      throw DeviceKeyException('The key could not be created on this phone.');
    }
    creates++;
    has = true;
    return pubB64;
  }

  @override
  Future<bool> exists() async => has;
  @override
  Future<String> sign(List<int> message) async {
    if (failSign) throw DeviceKeyException('cancelled');
    signed.add(message);
    return base64Encode(Uint8List.fromList([1, 2, 3]));
  }

  @override
  Future<void> delete() async => has = false;
}

// ---- a fake server for the screens ------------------------------------------------------------------------------

/// Invented sample data only. Every name here is obviously made up.
class FakeServer {
  FakeServer(this.routes);

  /// path (no query) -> (status, body)
  final Map<String, (int, Object)> routes;
  final Map<String, int> hits = {};

  /// every POST: path and decoded body
  final List<(String, Map<String, dynamic>)> posts = [];

  /// what a POST to a path answers (default 202 with a request id); and what the request id then resolves to
  final Map<String, (int, Object)> postRoutes = {};
  Map<String, dynamic>? result;
  int notReady = 0;
  bool neverAnswer = false;
  Object? postThrows;

  /// per kind: what its request id resolves to, and which kinds never get an answer
  final Map<String, Map<String, dynamic>> results = {};
  final Set<String> silentKinds = {};
  static const _ids = {
    'stop': 'ab',
    'review': 'cd',
    'approve': 'ef',
    'reject': '12',
    'lookup': '34',
    'pair': '56',
    'practice': '78',
    'ask': '9a',
    'research': 'bc',
  };
  static String _idFor(String kind) => (_ids[kind] ?? 'ab') * 16;
  static String _kindOf(String id) => _ids.entries
      .firstWhere(
        (e) => e.value * 16 == id,
        orElse: () => const MapEntry('stop', 'ab'),
      )
      .key;
  Duration stopCheckFor = const Duration(milliseconds: 60);

  MockClient get client => MockClient((r) async {
    if (r.method == 'POST') {
      if (postThrows != null) throw postThrows!;
      posts.add((r.url.path, jsonDecode(r.body) as Map<String, dynamic>));
      final hit = postRoutes[r.url.path];
      return hit != null
          ? _json(hit.$2, hit.$1)
          : http.Response(
              jsonEncode({'request': _idFor(r.url.path.split('/').last)}),
              202,
            );
    }
    if (r.url.path.startsWith('/v1/requests/')) {
      final kind = _kindOf(r.url.path.split('/').last);
      if (neverAnswer || silentKinds.contains(kind) || notReady-- > 0) {
        return http.Response(jsonEncode({'error': 'not ready'}), 404);
      }
      final body =
          results[kind] ??
          (kind == 'stop' ? result : null) ??
          {'ok': true, 'kind': kind, 'summary': 'Stopped.'};
      return _json(body, 200);
    }
    final key = r.url.query.isEmpty
        ? r.url.path
        : '${r.url.path}?${r.url.query}';
    hits[r.url.path] = (hits[r.url.path] ?? 0) + 1;
    final hit = routes[key] ?? routes[r.url.path];
    if (hit == null) {
      return http.Response(jsonEncode({'error': 'not found'}), 404);
    }
    return _json(hit.$2, hit.$1);
  });

  AppServices services({DateTime? now, AppUpdate? update}) {
    SharedPreferences.setMockInitialValues({});
    final api = ApiClient(
      api: Uri.parse('http://100.101.102.103:8788'),
      actions: Uri.parse('http://100.101.102.103:8789'),
      secret: () async => 'sample-secret-sample-secret-sample-secret',
      client: client,
      timeout: const Duration(seconds: 2),
    );
    return AppServices(
      update: update,
      api: api,
      actions: ActionClient(
        actionsServer: Uri.parse('http://100.101.102.103:8789'),
        api: api,
        secret: () async => 'sample-secret-sample-secret-sample-secret',
        client: client,
        pollEvery: const Duration(milliseconds: 5),
        giveUpAfter: const Duration(milliseconds: 60),
      ),
      stopCheckEvery: const Duration(milliseconds: 10),
      stopCheckFor: stopCheckFor,
      cache: MemoryCache(),
      secrets: MemorySecretStore('x'),
      key: FakeDeviceKey(),
      now: () => now ?? sampleNow,
    );
  }
}

final sampleNow = DateTime.utc(2026, 12, 14, 8, 30); // 14:00 IST
String istStamp(Duration ago) =>
    '${sampleNow.subtract(ago).add(const Duration(hours: 5, minutes: 30)).toIso8601String().split('.').first}+05:30';

Map<String, dynamic> sampleHolding(
  String symbol, {
  String? name,
  num? price = 100,
  num? value = 1000,
  List<num>? trend,
}) => {
  'symbol': symbol,
  'name': name ?? '$symbol Sample Ltd',
  'qty': 10,
  'avg_price': 90,
  'price': price,
  'value': value,
  'pl': 100,
  'pl_pct': 0.1,
  'day_change': 12,
  'day_change_pct': 0.012,
  'trend': trend ?? [1, 2, 3, 2, 4],
};

Map<String, dynamic> samplePortfolio({
  num? value = 1248300,
  List<Map<String, dynamic>>? holdings,
  String? error,
}) => {
  'as_of': istStamp(const Duration(minutes: 2)),
  'age_s': 120,
  'stale': false,
  'market_closed': false,
  'source': 'groww',
  'cash': 5000,
  'value': value,
  'invested': 1000000,
  'pl': 248300,
  'pl_pct': 0.2483,
  'day_change': 8420,
  'day_change_pct': 0.0068,
  'holdings': holdings ?? [sampleHolding('SAMPLEA'), sampleHolding('SAMPLEB')],
  'unpriced': [],
  'error': error,
};

Map<String, dynamic> sampleMode({
  String badge = 'recommend',
  String text = 'Recommendations only: no orders',
}) => {
  'as_of': istStamp(const Duration(minutes: 1)),
  'age_s': 60,
  'badge': badge,
  'text': text,
  'halted': null,
  'can_approve': false,
  'dry_run': false,
};

Map<String, dynamic> sampleOffers({
  List<Map<String, dynamic>> open = const [],
}) => {
  'as_of': istStamp(const Duration(minutes: 1)),
  'age_s': 60,
  'on': open.isNotEmpty,
  'mode': 'dry',
  'open': open,
  'recent': [],
};

Map<String, dynamic> sampleOffer() => {
  'id': 'a1b2c3d4e5f6',
  'code': 'A1B2',
  'side': 'buy',
  'symbol': 'SAMPLEA',
  'qty': 2,
  'est_value': 200,
  'status': 'open',
  'mode': 'dry',
};

Map<String, dynamic> sampleIdeas({List<Map<String, dynamic>>? recs}) => {
  'as_of': istStamp(const Duration(minutes: 3)),
  'age_s': 180,
  'recommendations':
      recs ??
      [
        {
          'index': 0,
          'symbol': 'SAMPLEA',
          'action': 'buy',
          'summary': 'Sample reason for the call',
          'at': istStamp(const Duration(hours: 1)),
          'checks': [],
          'order_state': null,
          'dismissed': false,
        },
      ],
  'deals': [],
  'insider': [],
  'funds': [],
};

Map<String, (int, Object)> standardRoutes({
  Map<String, dynamic>? portfolio,
  Map<String, dynamic>? offers,
  Map<String, dynamic>? ideas,
  Map<String, dynamic>? mode,
}) => {
  '/v1/mode': (200, mode ?? sampleMode()),
  '/v1/portfolio': (200, portfolio ?? samplePortfolio()),
  '/v1/offers': (200, offers ?? sampleOffers()),
  '/v1/ideas': (200, ideas ?? sampleIdeas()),
  '/v1/practice': (503, {'error': 'no data yet'}),
  '/v1/system': (503, {'error': 'no data yet'}),
};

Map<String, dynamic> sampleDeal({
  String ticker = 'SAMPLEA',
  String type = 'institution',
  String source = 'bulk',
}) => {
  'source': source,
  'investor': 'Sample Fund One',
  'ticker': ticker,
  'transaction': 'Purchase',
  'transaction_date': '2026-12-12',
  'report_date': '2026-12-13',
  'size': '100000 shares',
  'exchange': 'NSE',
  'key': 'k-$ticker',
  'status': 'new',
  'client_type': type,
  'who': <String>[],
};

Map<String, dynamic> sampleRec({
  String symbol = 'SAMPLEA',
  List<Map<String, dynamic>>? checks,
  String? orderState,
  String? confidence,
}) => {
  'index': 0,
  'symbol': symbol,
  'action': 'buy',
  'summary': 'Sample reason for the call',
  'at': istStamp(const Duration(hours: 1)),
  'checks':
      checks ??
      [
        {'name': 'Liquidity', 'ok': true, 'text': 'Enough volume'},
        {'name': 'Price', 'ok': true, 'text': 'Near the plan'},
      ],
  'order_state': orderState,
  'dismissed': false,
  'confidence': ?confidence,
};

Map<String, dynamic> samplePractice({bool started = true}) => {
  'as_of': istStamp(const Duration(minutes: 2)),
  'age_s': 120,
  'started': started,
  'since': '2026-11-01',
  'cash': 50000,
  'starting_cash': 100000,
  'value': 104500,
  'pl': 4500,
  'pl_pct': 0.045,
  'fees_paid': 120,
  'priced_at': istStamp(const Duration(minutes: 2)),
  'positions': [
    {
      'symbol': 'SAMPLEA',
      'qty': 10,
      'avg_price': 90,
      'price': 100,
      'value': 1000,
      'pl': 100,
      'pl_pct': 0.11,
      'stop': null,
    },
  ],
  'orders': [],
  'accounts': {
    'universe': 'SAMPLEIDX',
    'accounts': [
      {
        'key': 'fwd',
        'title': 'Forward test',
        'about': 'A sample practice strategy',
        'started': true,
        'since': '2026-10-01',
        'benchmark': 'SAMPLEIDX',
        'value': 105000,
        'strategy_return': 0.05,
        'benchmark_return': 0.03,
        'gap': 0.02,
      },
      {
        'key': 'top10',
        'title': 'Top ten',
        'about': 'Another sample strategy',
        'started': false,
      },
    ],
  },
};

List<Map<String, dynamic>> sampleCandles(int n, {double start = 100}) => [
  for (var i = 0; i < n; i++)
    {
      'd': '2026-11-${(i % 28 + 1).toString().padLeft(2, '0')}',
      'o': start + i,
      'h': start + i + 2,
      'l': start + i - 1,
      'c': start + i + 1,
      'v': 1000,
    },
];

/// The research fields a newer server adds to a stock file (see `_stock_research` in app_views.py).
Map<String, dynamic> sampleResearch() => {
  'day': {'open': 161.13, 'low': 159.27, 'high': 161.49, 'volume': 14050079},
  'week52': {'low': 90.0, 'high': 150.0},
  'circuit': {'state': 'none', 'band': 'no band', 'lower': null, 'upper': null},
  'fundamentals': {
    'fund': false,
    'market_cap_cr': 199051.0,
    'market_cap_text': '1,99,051 Cr',
    'roe': 0.1118,
    'pe': 17.16,
    'eps': 9.3,
    'pb': 1.92,
    'dividend_yield': 0.0247,
    'industry_pe': 16.9,
    'book_value': 83.18,
    'debt_to_equity': 0.97,
    'face_value': 1.0,
    'operating_cash_cr': 29751.0,
    'free_cash_cr': null,
    'price_to_cash': 6.7,
    'price_to_free_cash': null,
    'cash_note': null,
  },
  'industry_pe_n': 18,
  'financials': {
    'quarterly': [
      {
        'label': "Jun '26",
        'revenue_cr': 500.0,
        'profit_cr': -20.0,
        'revenue_change': null,
        'profit_change': null,
      },
      {
        'label': "Sep '26",
        'revenue_cr': 550.0,
        'profit_cr': 30.0,
        'revenue_change': 0.1,
        'profit_change': null,
      },
    ],
    'yearly': [
      {
        'label': "Mar '25",
        'revenue_cr': 132500.0,
        'profit_cr': 13970.0,
        'revenue_change': null,
        'profit_change': null,
      },
      {
        'label': "Mar '26",
        'revenue_cr': 232140.0,
        'profit_cr': 16065.0,
        'revenue_change': 0.752,
        'profit_change': 0.15,
      },
    ],
    'growth': {
      'revenue': {'y1': 0.752, 'cagr3': 0.216},
      'profit': {'y1': 0.15, 'cagr3': null},
    },
  },
  'about': {
    'summary': 'Makes sample steel in several plants.',
    'sector': 'Materials',
    'industry': 'Steel',
    'nse_industry': 'Metals',
  },
  'shareholding': {
    'state': 'ok',
    'quarters': [
      {
        'date': '30-SEP-2026',
        'label': "Sep '26",
        'promoters': 32.94,
        'dii': null,
        'public': 67.06,
        'fii': null,
      },
      {
        'date': '30-JUN-2026',
        'label': "Jun '26",
        'promoters': 33.5,
        'dii': 10.0,
        'public': 50.0,
        'fii': 6.5,
      },
    ],
  },
  'technicals': {
    'available': true,
    'adx': 26.7,
    'plus_di': 16.1,
    'minus_di': 28.5,
    'adx_reading': 'downtrend, strong (-DI above +DI)',
  },
  'source': 'Yahoo Finance',
  'momentum': {
    'ret_1m': -0.103,
    'ret_3m': -0.13,
    'ret_6m': -0.198,
    'ret_12m': 0.02,
    'ret_12_1': 0.051,
    'ma200': 189.18,
    'pct_from_52w_high': -0.263,
    'above_200dma': false,
    'verdict': 'weak',
    'as_of': '2026-12-22',
  },
  'dividends': [
    {'date': '2026-07-15', 'amount': 6.5},
    {'date': '2025-07-18', 'amount': 5},
  ],
  'announcements': [
    {
      'at': '2026-12-18 17:52:01',
      'category': 'Copy of Newspaper Publication',
      'text':
          'The company informed the Exchange about a newspaper advertisement.',
    },
  ],
};

Map<String, dynamic> sampleStock({
  String symbol = 'SAMPLEA',
  bool candles = true,
  Map<String, dynamic>? holding,
  Map<String, dynamic>? claude,
  String? offer,
}) => {
  'as_of': istStamp(const Duration(minutes: 2)),
  'age_s': 120,
  'symbol': symbol,
  'name': '$symbol Sample Ltd',
  'price': 105.5,
  'prev_close': 104,
  'candles': {
    '1w': candles ? sampleCandles(5) : [],
    '1m': candles ? sampleCandles(22) : [],
    '1y': <Object>[],
  },
  'holding': holding,
  'claude': claude,
  'deals': [sampleDeal(ticker: symbol)],
  'offer': offer,
};

class FakeAuthenticator implements Authenticator {
  FakeAuthenticator({this.isAvailable = true, this.result = true});
  bool isAvailable;
  bool result;
  int asked = 0;
  @override
  Future<bool> available() async => isAvailable;
  @override
  Future<bool> authenticate() async {
    asked++;
    return result;
  }
}

class FakeDictation extends Dictation {
  FakeDictation(this.said);
  final String? said;
  @override
  Future<String?> listen() async => said;
}

Map<String, dynamic> sampleSystem({bool halted = false}) => {
  'as_of': istStamp(const Duration(minutes: 2)),
  'age_s': 120,
  'health': {
    'sources': [
      {
        'id': 'a',
        'name': 'Fine source',
        'status': 'ok',
        'status_text': 'OK',
        'error': null,
      },
      {
        'id': 'b',
        'name': 'Broken source',
        'status': 'failing',
        'status_text': 'Failing',
        'error': 'Refused by the exchange',
      },
      {
        'id': 'c',
        'name': 'Late source',
        'status': 'late',
        'status_text': 'Late',
        'error': null,
      },
    ],
    'counts': {'failing': 1, 'late': 1, 'ok': 1},
    'groww': {
      'configured': true,
      'logins': {'sent': 3, 'limit': 10},
    },
    'halt': halted
        ? {
            'at': 'x',
            'by': 'y',
            'text': 'All trading is stopped. Only the server can undo this.',
          }
        : null,
  },
  'orders': [
    {
      'symbol': 'SAMPLEA',
      'side': 'buy',
      'qty': 2,
      'status': 'filled',
      'live': true,
    },
    {'symbol': 'SAMPLEB', 'side': 'sell', 'qty': 1, 'status': 'filled'},
  ],
};

class ThrowingAuthenticator implements Authenticator {
  ThrowingAuthenticator({this.onAvailable = false});
  final bool onAvailable;
  @override
  Future<bool> available() async => onAvailable ? throw StateError('no') : true;
  @override
  Future<bool> authenticate() async => throw StateError('no');
}

class ThrowingStore implements LeftAtStore {
  @override
  Future<DateTime?> read() async => throw StateError('unreadable');
  @override
  Future<void> write(DateTime? t) async {}
}

/// A reply as the real server sends it: JSON in UTF-8 (the http package's default is Latin-1, which has no rupee sign).
http.Response _json(Object? body, int code) => http.Response(
  jsonEncode(body),
  code,
  headers: const {'content-type': 'application/json; charset=utf-8'},
);
