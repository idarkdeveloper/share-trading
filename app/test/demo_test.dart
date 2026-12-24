import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:app/app.dart';
import 'package:app/data/cache.dart';
import 'package:app/data/connection_store.dart';
import 'package:app/data/secret_store.dart';
import 'package:app/demo/demo_data.dart';
import 'package:app/more/settings.dart';
import 'package:app/shell/floating_dock.dart';
import 'package:app/shell/shell_nav.dart';
import 'package:app/screener/screener_screen.dart';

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
      for (final (tab, sections) in [
        ('Markets', ['Screener', 'Watchlist', 'Holdings news']),
        ('Portfolio', <String>[]),
        ('Intelligence', ['Claude', 'Smart money', 'Track record']),
        ('Activity', ['Orders', 'Practice', 'Replays']),
      ]) {
        await t.tap(find.bySemanticsLabel(RegExp('^$tab')));
        await t.pumpAndSettle();
        expect(t.takeException(), isNull, reason: tab);
        for (final s in sections) {
          await t.tap(find.bySemanticsLabel('Show $s'));
          await t.pumpAndSettle();
          expect(t.takeException(), isNull, reason: s);
          expect(find.text('Stop'), findsOneWidget, reason: s);
        }
      }
    },
  );

  testWidgets(
    'sample mode has a screener with invented shares in every list and for every filter',
    (t) async {
      setScreen(t, const Size(390, 1400));
      await t.pumpWidget(_platformApp(MemorySecretStore()));
      await t.pumpAndSettle();
      await t.tap(find.text('Try with sample data (nothing real)'));
      await t.pumpAndSettle();
      await t.tap(find.text('Markets'));
      await t.pumpAndSettle();
      expect(
        find.textContaining('does not have the screener yet'),
        findsNothing,
      );
      expect(find.textContaining('7 of 7 shares'), findsOneWidget);
      expect(find.text('SAMPLEC'), findsOneWidget);
      expect(t.takeException(), isNull);

      await t.tap(find.byTooltip('Choose a list'));
      await t.pumpAndSettle();
      await t.tap(find.text('My holdings'));
      await t.pumpAndSettle();
      expect(find.textContaining('4 of 4 shares'), findsOneWidget);
      expect(t.takeException(), isNull);

      final client = demoClient();
      for (final u in screenUniverses.keys) {
        final r = await client.get(
          Uri.parse('http://100.64.0.1:8788/v1/screener?universe=$u'),
        );
        final rows = [
          for (final x in (jsonDecode(r.body) as Map)['rows'] as List)
            x as Map<String, dynamic>,
        ];
        expect(rows, isNotEmpty, reason: u);
        expect(
          rows.every((x) => (x['symbol'] as String).startsWith('SAMPLE')),
          isTrue,
        );
        if (u != 'NIFTY50') continue;
        for (final f in screenFilters.keys) {
          final n = screenRows(
            rows,
            sort: screenSorts.first,
            filters: {f},
          ).length;
          expect(n, inExclusiveRange(0, rows.length), reason: f);
        }
      }
    },
  );

  testWidgets(
    'searching "practice" goes there every time, also after leaving by the dock or a shortcut',
    (t) async {
      setScreen(t, const Size(390, 1800));
      await t.pumpWidget(_platformApp(MemorySecretStore()));
      await t.pumpAndSettle();
      await t.tap(find.text('Try with sample data (nothing real)'));
      await t.pumpAndSettle();
      int tab() => t.widget<FloatingDock>(find.byType(FloatingDock)).index;
      Future<void> search(String s) async {
        await t.tap(find.byTooltip('Search'));
        await t.pumpAndSettle();
        await t.enterText(find.byType(EditableText), s);
        await t.testTextInput.receiveAction(TextInputAction.search);
        await t.pumpAndSettle();
      }

      expect(tab(), tabHome);
      for (var i = 0; i < 2; i++) {
        await search('practice');
        expect(tab(), tabActivity, reason: 'time ${i + 1}');
        expect(find.text('Practice portfolio'), findsOneWidget);
        await t.tap(find.text('Home'));
        await t.pumpAndSettle();
        expect(tab(), tabHome);
      }
      // from another section of the same tab, and between tabs
      await search('practice');
      await t.tap(find.bySemanticsLabel('Show Orders'));
      await t.pumpAndSettle();
      expect(find.text('Practice portfolio'), findsNothing);
      await search('practice');
      expect(find.text('Practice portfolio'), findsOneWidget);
      await search('portfolio');
      expect(tab(), tabPortfolio);
      await t.tap(find.text('Analytics'));
      await t.pumpAndSettle();
      expect(find.text('Performance'), findsOneWidget);
      await search('portfolio'); // already on the tab: back to its first page
      expect(find.text('Performance'), findsNothing);
      expect(find.byTooltip('Grid view'), findsOneWidget);
      // unpairing is done in Settings, and the next pairing starts on Home
      await t.tap(find.byTooltip('Settings'));
      await t.pumpAndSettle();
      await t.ensureVisible(find.text('Unpair this phone'));
      await t.tap(find.text('Unpair this phone'));
      await t.pumpAndSettle();
      await t.tap(find.text('Unpair'));
      await t.pumpAndSettle();
      await t.tap(find.text('Try with sample data (nothing real)'));
      await t.pumpAndSettle();
      expect(tab(), tabHome);
      expect(t.takeException(), isNull);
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
      await t.tap(find.byTooltip('Settings'));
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
      expect(find.text('Practice order filled'), findsOneWidget);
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
