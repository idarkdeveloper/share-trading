import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:app/app.dart';
import 'package:app/data/cache.dart';
import 'package:app/data/connection_store.dart';
import 'package:app/data/secret_store.dart';
import 'package:app/demo/demo_data.dart';
import 'package:app/more/settings.dart';

import 'fakes.dart';
import 'helpers.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets(
    'sample mode runs the whole app on invented data, with no secret and no server',
    (t) async {
      setScreen(t, const Size(390, 900));
      final secrets = MemorySecretStore();
      await t.pumpWidget(_platformApp(secrets));
      await t.pumpAndSettle();
      expect(find.text('Try with sample data (nothing real)'), findsOneWidget);
      await t.tap(find.text('Try with sample data (nothing real)'));
      await t.pumpAndSettle();
      expect(
        find.text(demoModeText),
        findsWidgets,
      ); // the header, and the trading agent card
      expect(find.text('₹12,48,300'), findsOneWidget);
      expect(find.text('SAMPLEA'), findsWidgets);
      expect(
        await secrets.read(),
        isNull,
      ); // nothing was saved as a real pairing
      // every screen draws
      for (final tab in ['Ideas', 'Practice', 'More']) {
        await t.tap(find.bySemanticsLabel(RegExp(tab)));
        await t.pumpAndSettle();
        expect(t.takeException(), isNull, reason: tab);
      }
    },
  );

  testWidgets(
    'leaving sample mode returns to pairing and touches no real pairing',
    (t) async {
      setScreen(t, const Size(390, 1800));
      final secrets = MemorySecretStore('real-secret-real-secret-real-secret');
      final conn = ConnectionStore();
      await t.pumpWidget(_platformApp(secrets, conn: conn));
      await t.pumpAndSettle();
      // a real pairing is not present (no connection saved), so the pairing screen shows
      await t.tap(find.text('Try with sample data (nothing real)'));
      await t.pumpAndSettle();
      await t.tap(find.bySemanticsLabel(RegExp('More')));
      await t.pumpAndSettle();
      await t.ensureVisible(find.text('Unpair this phone'));
      await t.tap(find.text('Unpair this phone'));
      await t.pumpAndSettle();
      await t.tap(find.text('Unpair'));
      await t.pumpAndSettle();
      expect(find.text('Pair this phone'), findsOneWidget);
      expect(
        await secrets.read(),
        'real-secret-real-secret-real-secret',
      ); // untouched
    },
  );

  testWidgets(
    'sample mode: review, place a practice order, all without a server or a fingerprint',
    (t) async {
      setScreen(t, const Size(390, 1800));
      await t.pumpWidget(_platformApp(MemorySecretStore()));
      await t.pumpAndSettle();
      await t.tap(find.text('Try with sample data (nothing real)'));
      await t.pumpAndSettle();
      await t.tap(find.text('1 order is waiting for you'));
      await t.pumpAndSettle();
      expect(
        find.text('Dry run: this goes to the practice account.'),
        findsOneWidget,
      );
      await t.tap(find.text('Place practice order'));
      await t.pumpAndSettle();
      expect(find.text('Order placed'), findsOneWidget);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets('sample mode: reject an offer', (t) async {
    setScreen(t, const Size(390, 1800));
    await t.pumpWidget(_platformApp(MemorySecretStore()));
    await t.pumpAndSettle();
    await t.tap(find.text('Try with sample data (nothing real)'));
    await t.pumpAndSettle();
    await t.tap(find.text('1 order is waiting for you'));
    await t.pumpAndSettle();
    await t.tap(find.text('Reject'));
    await t.pumpAndSettle();
    await t.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text('Reject'),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('Offer rejected'), findsOneWidget);
  });

  test(
    'every sample route answers and the sample client needs no network',
    () async {
      final c = demoClient();
      for (final p in [
        '/v1/mode',
        '/v1/portfolio',
        '/v1/offers',
        '/v1/ideas',
        '/v1/practice',
        '/v1/system',
        '/v1/stock?symbol=SAMPLEA',
        '/v1/search?q=SAMPLE',
      ]) {
        final r = await c.get(Uri.parse('http://100.64.0.1:8788$p'));
        expect(r.statusCode, 200, reason: p);
      }
      expect(
        (await c.get(Uri.parse('http://100.64.0.1:8788/v1/stock?symbol=ZZZ')))
            .statusCode,
        404,
      );
    },
  );
}

Widget _platformApp(MemorySecretStore s, {ConnectionStore? conn}) =>
    ShareTradeApp(
      platform: Platform(
        secrets: s,
        key: FakeDeviceKey(),
        cache: MemoryCache(),
        connection: conn ?? ConnectionStore(),
        settings: AppSettings(),
        authenticator: FakeAuthenticator(),
        dictation: FakeDictation(null),
      ),
    );
