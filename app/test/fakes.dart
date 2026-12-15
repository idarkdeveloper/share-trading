import 'dart:convert';
import 'dart:typed_data';
import 'package:app/data/api_client.dart';
import 'package:app/data/cache.dart';
import 'package:app/data/secret_store.dart';
import 'package:app/data/services.dart';
import 'package:app/pairing/device_key.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// A fake key: a fixed public key, a recorded sign call, switches for each failure.
class FakeDeviceKey implements DeviceKey {
  FakeDeviceKey({this.fingerprintEnrolled = true, this.failCreate = false});
  bool fingerprintEnrolled;
  bool failCreate;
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
    if (failCreate) throw DeviceKeyException('The key could not be created on this phone.');
    creates++;
    has = true;
    return pubB64;
  }

  @override
  Future<bool> exists() async => has;
  @override
  Future<String> sign(List<int> message) async {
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

  MockClient get client => MockClient((r) async {
        final key = r.url.query.isEmpty ? r.url.path : '${r.url.path}?${r.url.query}';
        hits[r.url.path] = (hits[r.url.path] ?? 0) + 1;
        final hit = routes[key] ?? routes[r.url.path];
        if (hit == null) return http.Response(jsonEncode({'error': 'not found'}), 404);
        return http.Response(jsonEncode(hit.$2), hit.$1);
      });

  AppServices services({DateTime? now}) {
    final api = ApiClient(
      api: Uri.parse('http://100.101.102.103:8788'), actions: Uri.parse('http://100.101.102.103:8789'),
      secret: () async => 'sample-secret-sample-secret-sample-secret', client: client, timeout: const Duration(seconds: 2),
    );
    return AppServices(api: api, cache: MemoryCache(), secrets: MemorySecretStore('x'), key: FakeDeviceKey(), now: () => now ?? sampleNow);
  }
}

final sampleNow = DateTime.utc(2026, 12, 14, 8, 30); // 14:00 IST
String istStamp(Duration ago) =>
    '${sampleNow.subtract(ago).add(const Duration(hours: 5, minutes: 30)).toIso8601String().split('.').first}+05:30';

Map<String, dynamic> sampleHolding(String symbol, {String? name, num? price = 100, num? value = 1000, List<num>? trend}) => {
      'symbol': symbol, 'name': name ?? '$symbol Sample Ltd', 'qty': 10, 'avg_price': 90, 'price': price, 'value': value,
      'pl': 100, 'pl_pct': 0.1, 'day_change': 12, 'day_change_pct': 0.012, 'trend': trend ?? [1, 2, 3, 2, 4],
    };

Map<String, dynamic> samplePortfolio({num? value = 1248300, List<Map<String, dynamic>>? holdings, String? error}) => {
      'as_of': istStamp(const Duration(minutes: 2)), 'age_s': 120, 'stale': false, 'market_closed': false, 'source': 'groww',
      'cash': 5000, 'value': value, 'invested': 1000000, 'pl': 248300, 'pl_pct': 0.2483, 'day_change': 8420, 'day_change_pct': 0.0068,
      'holdings': holdings ?? [sampleHolding('SAMPLEA'), sampleHolding('SAMPLEB')], 'unpriced': [], 'error': error,
    };

Map<String, dynamic> sampleMode({String badge = 'recommend', String text = 'Recommendations only: no orders'}) =>
    {'as_of': istStamp(const Duration(minutes: 1)), 'age_s': 60, 'badge': badge, 'text': text, 'halted': null, 'can_approve': false, 'dry_run': false};

Map<String, dynamic> sampleOffers({List<Map<String, dynamic>> open = const []}) =>
    {'as_of': istStamp(const Duration(minutes: 1)), 'age_s': 60, 'on': open.isNotEmpty, 'mode': 'dry', 'open': open, 'recent': []};

Map<String, dynamic> sampleOffer() => {'id': 'a1b2c3d4e5f6', 'code': 'A1B2', 'side': 'buy', 'symbol': 'SAMPLEA', 'qty': 2, 'est_value': 200, 'status': 'open', 'mode': 'dry'};

Map<String, dynamic> sampleIdeas({List<Map<String, dynamic>>? recs}) => {
      'as_of': istStamp(const Duration(minutes: 3)), 'age_s': 180,
      'recommendations': recs ?? [{'index': 0, 'symbol': 'SAMPLEA', 'action': 'buy', 'summary': 'Sample reason for the call', 'at': istStamp(const Duration(hours: 1)), 'checks': [], 'order_state': null, 'dismissed': false}],
      'deals': [], 'insider': [], 'funds': [],
    };

Map<String, (int, Object)> standardRoutes({Map<String, dynamic>? portfolio, Map<String, dynamic>? offers, Map<String, dynamic>? ideas, Map<String, dynamic>? mode}) => {
      '/v1/mode': (200, mode ?? sampleMode()),
      '/v1/portfolio': (200, portfolio ?? samplePortfolio()),
      '/v1/offers': (200, offers ?? sampleOffers()),
      '/v1/ideas': (200, ideas ?? sampleIdeas()),
      '/v1/practice': (503, {'error': 'no data yet'}),
      '/v1/system': (503, {'error': 'no data yet'}),
    };
