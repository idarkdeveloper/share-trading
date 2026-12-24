import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:app/app.dart';
import 'package:app/data/api_client.dart';
import 'package:app/data/cache.dart';
import 'package:app/data/connection_store.dart';
import 'package:app/data/secret_store.dart';
import 'package:app/more/settings.dart';
import 'package:app/pairing/pair_link.dart';
import 'package:app/pairing/pairing_controller.dart';
import 'package:app/pairing/pairing_screen.dart';

import 'fakes.dart';
import 'helpers.dart';

const _secret = 'sample-secret-sample-secret-sample-secret';
const _link =
    'idev25://pair?name=pixel&secret=$_secret&server=http://100.101.102.103:8789&api=http://100.101.102.103:8788';
final _rid = 'ab' * 16;

http.Response _j(int code, Object b) => http.Response(jsonEncode(b), code);

/// A server fake: POST /v1/pair, then GET /v1/requests/ID answers "not ready" [notReady] times, then [result].
class Server {
  Server({this.pairCode = 202, this.notReady = 0, Map<String, dynamic>? result})
    : result =
          result ??
          {
            'ok': true,
            'kind': 'pair',
            'fingerprint': FakeDeviceKey.fingerprint,
          };
  final int pairCode;
  int notReady;
  final Map<String, dynamic> result;
  final List<http.Request> seen = [];

  MockClient get client => MockClient((r) async {
    seen.add(r);
    if (r.method == 'POST') {
      return pairCode == 202
          ? _j(202, {'request': _rid})
          : _j(pairCode, {'error': 'x'});
    }
    if (notReady > 0) {
      notReady--;
      return _j(404, {'error': 'not ready'});
    }
    return _j(200, result);
  });
}

ApiClient _api(SecretStore s, Server sv) => ApiClient(
  api: Uri.parse('http://100.101.102.103:8788'),
  actions: Uri.parse('http://100.101.102.103:8789'),
  secret: s.read,
  client: sv.client,
  timeout: const Duration(seconds: 2),
);

PairingController _ctl(MemorySecretStore s, FakeDeviceKey k, Server sv) =>
    PairingController(
      link: parsePairLink(_link)!,
      secrets: s,
      key: k,
      api: _api(s, sv),
      sleep: (_) async {},
    );

Future<void> _open(
  WidgetTester t,
  MemorySecretStore s,
  FakeDeviceKey k,
  Server sv, {
  void Function(PairLink)? onPaired,
}) async {
  await t.pumpWidget(
    wrap(
      PairingScreen(
        secrets: s,
        key_: k,
        apiFor: (_) => _api(s, sv),
        onPaired: onPaired ?? (_) {},
        scan: (_) async => _link,
      ),
      overlay: true,
    ),
  );
}

void main() {
  testWidgets(
    'pairing saves the secret, sends the public key and shows the locally computed fingerprint',
    (t) async {
      final s = MemorySecretStore(),
          k = FakeDeviceKey(),
          sv = Server(notReady: 2);
      var done = false;
      await _open(t, s, k, sv, onPaired: (_) => done = true);
      await t.tap(find.text('Scan the code'));
      await t.pumpAndSettle();
      expect(find.text('Pair this phone?'), findsOneWidget);
      expect(find.textContaining('pixel'), findsOneWidget);
      await t.tap(find.text('Pair this phone'));
      await t.pumpAndSettle();
      expect(await s.read(), _secret);
      expect(sv.seen.first.method, 'POST');
      expect(jsonDecode(sv.seen.first.body), {'pubkey': FakeDeviceKey.pubB64});
      expect(find.text('af59 77fa c67a f50a'), findsOneWidget);
      expect(
        find.textContaining('app-device confirm pixel af59 77fa c67a f50a'),
        findsOneWidget,
      );
      expect(
        find.textContaining('never one copied from the server'),
        findsOneWidget,
      );
      await t.tap(find.text('Continue'));
      expect(done, isTrue);
    },
  );

  testWidgets(
    'a pair result whose fingerprint differs shows the blocking red warning and offers no code',
    (t) async {
      final s = MemorySecretStore(), k = FakeDeviceKey();
      final sv = Server(
        result: {
          'ok': true,
          'kind': 'pair',
          'fingerprint': '0000 1111 2222 3333',
        },
      );
      await _open(t, s, k, sv);
      await t.tap(find.text('Scan the code'));
      await t.pumpAndSettle();
      await t.tap(find.text('Pair this phone'));
      await t.pumpAndSettle();
      expect(
        find.text(
          'This server registered a different key. Do not confirm. Revoke this phone on the server.',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('app-device confirm'), findsNothing);
      expect(find.text('af59 77fa c67a f50a'), findsNothing);
      expect(find.text('0000 1111 2222 3333'), findsNothing);
      expect(await s.read(), isNull);
      expect(k.has, isFalse);
    },
  );

  testWidgets(
    'no fingerprint enrolled: pairs for looking and says approving is off',
    (t) async {
      final s = MemorySecretStore(),
          k = FakeDeviceKey(fingerprintEnrolled: false),
          sv = Server();
      await _open(t, s, k, sv);
      await t.tap(find.text('Scan the code'));
      await t.pumpAndSettle();
      await t.tap(find.text('Pair this phone'));
      await t.pumpAndSettle();
      expect(find.text(noFingerprintNote), findsOneWidget);
      expect(await s.read(), _secret);
      expect(k.creates, 0);
      expect(sv.seen, isEmpty);
    },
  );

  testWidgets(
    'the pair request refused: the secret is cleared and the reason is shown',
    (t) async {
      final s = MemorySecretStore(), k = FakeDeviceKey();
      final sv = Server(
        result: {
          'ok': false,
          'kind': 'pair',
          'refused': 'The pairing time has passed. Run app-device pair-again on the server.',
        },
      );
      await _open(t, s, k, sv);
      await t.tap(find.text('Scan the code'));
      await t.pumpAndSettle();
      await t.tap(find.text('Pair this phone'));
      await t.pumpAndSettle();
      expect(
        find.text(
          'The pairing time has passed. Run app-device pair-again on the server.',
        ),
        findsOneWidget,
      );
      expect(await s.read(), isNull);
      expect(k.has, isFalse);
    },
  );

  testWidgets('the secret is never shown on screen', (t) async {
    final s = MemorySecretStore(), k = FakeDeviceKey(), sv = Server();
    await _open(t, s, k, sv);
    await t.enterText(find.byType(EditableText), _link);
    await t.tap(find.text('Use this link'));
    await t.pumpAndSettle();
    expect(find.textContaining(_secret), findsNothing);
    expect(find.byType(EditableText), findsNothing);
    await t.tap(find.text('Pair this phone'));
    await t.pumpAndSettle();
    expect(find.textContaining(_secret), findsNothing);
    final texts = t
        .widgetList<Text>(find.byType(Text))
        .map((w) => w.data ?? '')
        .join('|');
    expect(texts.contains(_secret), isFalse);
  });

  testWidgets('a bad link is refused with a sentence', (t) async {
    await _open(t, MemorySecretStore(), FakeDeviceKey(), Server());
    await t.enterText(find.byType(EditableText), 'https://evil.example/pair');
    await t.tap(find.text('Use this link'));
    await t.pumpAndSettle();
    expect(find.textContaining('not a valid pairing link'), findsOneWidget);
  });

  test('the server never answers: pairing stops after the allowed time and clears everything', () async {
    final s = MemorySecretStore(),
        k = FakeDeviceKey(),
        sv = Server(notReady: 1000);
    final c = _ctl(s, k, sv);
    await c.pair();
    expect(c.phase, PairPhase.failed);
    expect(c.failure, contains('did not answer in time'));
    expect(await s.read(), isNull);
    expect(k.has, isFalse);
  });

  test(
    'a key that cannot be created fails with a sentence and keeps no secret',
    () async {
      final s = MemorySecretStore(), k = FakeDeviceKey(failCreate: true);
      final c = _ctl(s, k, Server());
      await c.pair();
      expect(c.phase, PairPhase.failed);
      expect(await s.read(), isNull);
    },
  );

  test(
    'a link the server no longer accepts says so and clears the secret',
    () async {
      final s = MemorySecretStore(), k = FakeDeviceKey();
      final c = _ctl(s, k, Server(pairCode: 401));
      await c.pair();
      expect(c.phase, PairPhase.failed);
      expect(c.failure, contains('app-device add'));
      expect(await s.read(), isNull);
    },
  );

  test(
    'the code is saved before it is shown, and forgotten with the pairing',
    () async {
      SharedPreferences.setMockInitialValues({});
      final s = MemorySecretStore(),
          k = FakeDeviceKey(),
          conn = ConnectionStore();
      late PairingController c;
      PairPhase? whenSaved;
      c = PairingController(
        link: parsePairLink(_link)!,
        secrets: s,
        key: k,
        api: _api(s, Server()),
        sleep: (_) async {},
        onCode: (link, code) async {
          whenSaved = c.phase;
          await conn.saveCode(code);
        },
      );
      await c.pair();
      expect(whenSaved, PairPhase.working);
      expect(c.phase, PairPhase.showCode);
      expect(await conn.code(), FakeDeviceKey.fingerprint);
      expect(await conn.codeWaiting(), isTrue);
      await conn.clear();
      expect(await conn.code(), isNull);
      expect(await conn.codeWaiting(), isFalse);
    },
  );

  testWidgets(
    'closed by Android while the code shows: the app opens on the code again, and Settings keeps it',
    (t) async {
      setScreen(t, const Size(390, 3000));
      SharedPreferences.setMockInitialValues({});
      final conn = ConnectionStore();
      await conn.save((
        api: Uri.parse('http://100.101.102.103:8788'),
        actions: Uri.parse('http://100.101.102.103:8789'),
        name: 'pixel',
      ));
      await conn.saveCode('af59 77fa c67a f50a');
      Widget app() => ShareTradeApp(
        key: UniqueKey(),
        platform: Platform(
          secrets: MemorySecretStore(_secret),
          key: FakeDeviceKey(),
          cache: MemoryCache(),
          connection: conn,
          settings: AppSettings(),
          authenticator: FakeAuthenticator(),
          dictation: FakeDictation(null),
        ),
      );
      await t.pumpWidget(app());
      await t.pumpAndSettle();
      expect(
        find.text('app-device confirm pixel af59 77fa c67a f50a'),
        findsOneWidget,
      );
      await t.tap(find.text('Continue'));
      await t.pumpAndSettle();
      expect(await conn.codeWaiting(), isFalse);
      await t.pumpWidget(app()); // opened once more: straight in
      await t.pumpAndSettle();
      expect(find.text('Continue'), findsNothing);
      await t.tap(find.byTooltip('Settings'));
      await t.pumpAndSettle();
      expect(
        find.text('app-device confirm pixel af59 77fa c67a f50a'),
        findsOneWidget,
      );
    },
  );
}
