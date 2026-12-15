import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:app/data/connection_store.dart';
import 'package:app/data/services.dart';
import 'package:app/more/app_lock.dart';
import 'package:app/more/more_screen.dart';
import 'package:app/more/unpair.dart';
import 'package:app/theme/glass.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<AppServices> _open(
  WidgetTester t, {
  Map<String, dynamic>? system,
  Future<void> Function()? onUnpair,
  FakeServer? server,
}) async {
  final routes = standardRoutes()
    ..['/v1/system'] = (200, system ?? sampleSystem());
  final sv = (server ?? FakeServer(routes)).services();
  setScreen(t, const Size(390, 2000));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: MoreScreen(
          deviceName: 'pixel',
          serverHost: '100.101.102.103',
          onUnpair: onUnpair ?? () async {},
        ),
      ),
      overlay: true,
    ),
  );
  await sv.loadAll();
  await t.pumpAndSettle();
  return sv;
}

void main() {
  testWidgets('failing sources are listed first', (t) async {
    await _open(t);
    double y(String s) => t.getTopLeft(find.text(s)).dy;
    expect(y('Broken source'), lessThan(y('Late source')));
    expect(y('Late source'), lessThan(y('Fine source')));
    expect(find.text('Refused by the exchange'), findsOneWidget);
    expect(find.text('3 of 10 token requests used'), findsOneWidget);
  });

  testWidgets(
    'the kill switch state is said in words and there is no control for it',
    (t) async {
      await _open(t, system: sampleSystem(halted: true));
      expect(
        find.text('All trading is stopped. Only the server can undo this.'),
        findsOneWidget,
      );
      expect(find.text('STOPPED'), findsOneWidget);
      for (final w in ['Stop', 'Release', 'Resume', 'Engage']) {
        expect(find.text(w), findsNothing, reason: w);
      }
      await t.pumpWidget(const SizedBox());
      await _open(t);
      expect(find.text('Trading is not stopped.'), findsOneWidget);
    },
  );

  testWidgets('orders show practice and real apart', (t) async {
    await _open(t);
    expect(find.textContaining('BUY SAMPLEA ×2  ·  filled'), findsOneWidget);
    expect(find.textContaining('SELL SAMPLEB ×1  (practice)'), findsOneWidget);
  });

  testWidgets('Reduce effects removes every blur in the app', (t) async {
    final sv = await _open(t);
    expect(find.byType(BackdropFilter), findsWidgets);
    await t.tap(find.byType(Switch));
    await t.pumpAndSettle();
    expect(sv.settings.reduceEffects, isTrue);
    // the app root passes this choice down; here we show the effect on a glass panel
    await t.pumpWidget(
      wrap(
        const Glass(child: Text('x')),
        reduceEffects: sv.settings.reduceEffects,
      ),
    );
    expect(find.byType(BackdropFilter), findsNothing);
  });

  testWidgets('lock after can be chosen and is remembered', (t) async {
    final sv = await _open(t);
    await t.tap(find.text('15 min'));
    await t.pumpAndSettle();
    expect(sv.settings.lockMinutes, 15);
  });

  testWidgets(
    'unpair asks first, then clears the secret, the key, the saved answers and the address',
    (t) async {
      final sv = await _open(t);
      final conn = ConnectionStore();
      await conn.save((
        api: Uri.parse('http://100.101.102.103:8788'),
        actions: Uri.parse('http://100.101.102.103:8789'),
        name: 'pixel',
      ));
      var done = 0;
      await t.pumpWidget(const SizedBox());
      setScreen(t, const Size(390, 2000));
      await t.pumpWidget(
        wrap(
          ServicesScope(
            services: sv,
            child: MoreScreen(
              deviceName: 'pixel',
              serverHost: 'h',
              onUnpair: () async {
                await unpairThisPhone(sv, conn);
                done++;
              },
            ),
          ),
          overlay: true,
        ),
      );
      await t.pumpAndSettle();
      await sv.cache.put('/v1/portfolio', {'as_of': 'x'});
      await t.ensureVisible(find.text('Unpair this phone'));
      await t.tap(find.text('Unpair this phone'));
      await t.pumpAndSettle();
      expect(find.text('Unpair this phone?'), findsOneWidget);
      expect(done, 0);
      await t.tap(find.text('Keep'));
      await t.pumpAndSettle();
      expect(done, 0);
      expect(await sv.secrets.read(), isNotNull);
      await t.tap(find.text('Unpair this phone'));
      await t.pumpAndSettle();
      await t.tap(find.text('Unpair'));
      await t.pumpAndSettle();
      expect(done, 1);
      expect(await sv.secrets.read(), isNull);
      expect(await sv.cache.get('/v1/portfolio'), isNull);
      expect(await conn.load(), isNull);
    },
  );

  testWidgets('no figures yet still draws the settings', (t) async {
    final routes = standardRoutes();
    await _open(t, server: FakeServer(routes));
    expect(find.text('This app'), findsOneWidget);
  });

  group('lock after idle', () {
    Future<void> away(
      WidgetTester t,
      DateTime Function() clock,
      void Function(Duration) advance,
      Duration d,
    ) async {
      t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      advance(d);
      t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await t.pumpAndSettle();
    }

    testWidgets('reopened after the time, it asks; before, it does not', (
      t,
    ) async {
      var now = DateTime.utc(2026, 12, 14, 8);
      final auth = FakeAuthenticator(result: false);
      await t.pumpWidget(
        wrap(
          AppLockGate(
            lockMinutes: 5,
            authenticator: auth,
            now: () => now,
            child: const Text('inside'),
          ),
        ),
      );
      await away(
        t,
        () => now,
        (d) => now = now.add(d),
        const Duration(minutes: 2),
      );
      expect(auth.asked, 0);
      expect(find.text('Locked'), findsNothing);
      await away(
        t,
        () => now,
        (d) => now = now.add(d),
        const Duration(minutes: 6),
      );
      expect(auth.asked, 1);
      expect(find.text('Locked'), findsOneWidget);
      auth.result = true;
      await t.tap(find.text('Unlock'));
      await t.pumpAndSettle();
      expect(find.text('Locked'), findsNothing);
    });

    testWidgets('a phone with no screen lock is never locked out', (t) async {
      var now = DateTime.utc(2026, 12, 14, 8);
      final auth = FakeAuthenticator(isAvailable: false);
      await t.pumpWidget(
        wrap(
          AppLockGate(
            lockMinutes: 1,
            authenticator: auth,
            now: () => now,
            child: const Text('inside'),
          ),
        ),
      );
      await away(
        t,
        () => now,
        (d) => now = now.add(d),
        const Duration(minutes: 30),
      );
      expect(find.text('Locked'), findsNothing);
      expect(find.text('inside'), findsOneWidget);
    });
  });

  test('prefs are mocked', () {
    SharedPreferences.setMockInitialValues({});
  });
}
