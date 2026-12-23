import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:app/data/connection_store.dart';
import 'package:app/data/services.dart';
import 'package:app/more/app_lock.dart';
import 'package:app/more/more_screen.dart';
import 'package:app/more/unpair.dart';
import 'package:app/stop/stop_sheet.dart';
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

  testWidgets('"not stopped" is said only when the server has just said so', (
    t,
  ) async {
    const calm = 'Trading is not stopped.';
    Map<String, (int, Object)> routes(Object mode, [int code = 200]) =>
        standardRoutes()
          ..['/v1/system'] = (200, sampleSystem())
          ..['/v1/mode'] = (code, mode);

    await _open(t, server: FakeServer(routes(sampleMode())));
    expect(find.text(calm), findsOneWidget);

    for (final (why, r) in [
      (
        'stopped by the mode, whatever the health page says',
        routes(sampleMode(badge: 'stopped', text: 'Stopped.')),
      ),
      (
        'mode not known',
        routes(sampleMode(badge: 'unknown', text: 'Mode not known')),
      ),
      ('no answer', routes({'error': 'no data yet'}, 503)),
      (
        'an old file',
        routes({
          ...sampleMode(),
          'as_of': istStamp(const Duration(hours: 5)),
          'age_s': 18000,
        }),
      ),
    ]) {
      await t.pumpWidget(const SizedBox());
      await _open(t, server: FakeServer(r));
      expect(find.text(calm), findsNothing, reason: why);
      expect(
        find.text(why.startsWith('stopped') ? 'STOPPED' : 'NOT KNOWN'),
        findsOneWidget,
        reason: why,
      );
    }
    // health says stopped while the mode does not: stopped wins
    await t.pumpWidget(const SizedBox());
    await _open(t, system: sampleSystem(halted: true));
    expect(find.text(calm), findsNothing);
    expect(find.text('STOPPED'), findsOneWidget);
  });

  group('lock after idle', () {
    Future<void> away(
      WidgetTester t,
      void Function(Duration) advance,
      Duration d,
    ) async {
      t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      await t.pump();
      advance(d);
      t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await t.pumpAndSettle();
    }

    Widget gate(
      Authenticator a,
      DateTime Function() now,
      LeftAtStore s, {
      int minutes = 5,
      AppServices? services,
    }) => wrap(
      services: services,
      AppLockGate(
        stop: services == null
            ? null
            : (close) => StopSheet(onClose: close, brief: true),
        lockMinutes: minutes,
        authenticator: a,
        now: now,
        store: s,
        child: const Text('inside'),
      ),
    );

    testWidgets('reopened after the time, it asks; before, it does not', (
      t,
    ) async {
      var now = DateTime.utc(2026, 12, 14, 8);
      final auth = FakeAuthenticator(result: false);
      await t.pumpWidget(gate(auth, () => now, MemoryLeftAtStore()));
      await away(t, (d) => now = now.add(d), const Duration(minutes: 2));
      expect(auth.asked, 0);
      expect(find.text('Locked'), findsNothing);
      await away(t, (d) => now = now.add(d), const Duration(minutes: 6));
      expect(auth.asked, 1);
      expect(find.text('Locked'), findsOneWidget);
      auth.result = true;
      await t.tap(find.text('Unlock'));
      await t.pumpAndSettle();
      expect(find.text('Locked'), findsNothing);
      expect(find.text('inside'), findsOneWidget);
    });

    testWidgets(
      'while locked the app underneath cannot be seen, tapped or read by a screen reader',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        await t.pumpWidget(
          gate(
            FakeAuthenticator(result: false),
            () => now,
            MemoryLeftAtStore(),
          ),
        );
        await away(t, (d) => now = now.add(d), const Duration(minutes: 6));
        expect(
          find.text('inside'),
          findsNothing,
        ); // offstage: not found by default
        expect(
          find.text('inside', skipOffstage: false),
          findsOneWidget,
        ); // but kept alive
        expect(find.bySemanticsLabel('inside'), findsNothing);
      },
    );

    testWidgets('an error while asking leaves it locked', (t) async {
      var now = DateTime.utc(2026, 12, 14, 8);
      final auth = ThrowingAuthenticator();
      await t.pumpWidget(gate(auth, () => now, MemoryLeftAtStore()));
      await away(t, (d) => now = now.add(d), const Duration(minutes: 6));
      expect(find.text('Locked'), findsOneWidget);
    });

    testWidgets('an error finding out if a lock exists leaves it locked', (
      t,
    ) async {
      var now = DateTime.utc(2026, 12, 14, 8);
      await t.pumpWidget(
        gate(
          ThrowingAuthenticator(onAvailable: true),
          () => now,
          MemoryLeftAtStore(),
        ),
      );
      await away(t, (d) => now = now.add(d), const Duration(minutes: 6));
      expect(find.text('Locked'), findsOneWidget);
    });

    testWidgets('a full restart after the time starts locked', (t) async {
      final now = DateTime.utc(2026, 12, 14, 8, 30);
      final store = MemoryLeftAtStore()..value = DateTime.utc(2026, 12, 14, 8);
      await t.pumpWidget(
        gate(FakeAuthenticator(result: false), () => now, store),
      );
      await t.pumpAndSettle();
      expect(find.text('Locked'), findsOneWidget);
    });

    testWidgets(
      'the app is covered while in the background and while the first check runs',
      (t) async {
        final now = DateTime.utc(2026, 12, 14, 8);
        await t.pumpWidget(
          gate(FakeAuthenticator(), () => now, MemoryLeftAtStore()),
        );
        await t.pumpAndSettle();
        expect(find.text('inside'), findsOneWidget);
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
        await t.pump();
        expect(
          find.text('inside'),
          findsNothing,
        ); // the app-switcher picture would show the cover
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await t.pumpAndSettle();
        expect(find.text('inside'), findsOneWidget);
      },
    );

    testWidgets(
      'time away is not reset while locked, so a restart is still locked',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        final store = MemoryLeftAtStore();
        await t.pumpWidget(
          gate(FakeAuthenticator(result: false), () => now, store),
        );
        await away(t, (d) => now = now.add(d), const Duration(minutes: 6));
        expect(find.text('Locked'), findsOneWidget);
        final first = store.value;
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        await t.pump();
        now = now.add(const Duration(minutes: 1));
        expect(store.value, first); // not moved forward by a pause while locked
      },
    );

    testWidgets(
      'an approval under way is not locked over, but a long absence still locks',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        final auth = FakeAuthenticator(result: false);
        addTearDown(() => approvalsUnderWay.value = 0);
        await t.pumpWidget(
          gate(auth, () => now, MemoryLeftAtStore(), minutes: 1),
        );
        approvalsUnderWay.value = 1; // Android's fingerprint window is up
        await away(t, (d) => now = now.add(d), const Duration(seconds: 90));
        expect(find.text('inside'), findsOneWidget);
        expect(auth.asked, 0);
        await away(t, (d) => now = now.add(d), const Duration(minutes: 3));
        expect(find.text('Locked'), findsOneWidget);
        approvalsUnderWay.value = 0;
      },
    );

    testWidgets('without an approval the same 90 seconds locks', (t) async {
      var now = DateTime.utc(2026, 12, 14, 8);
      await t.pumpWidget(
        gate(
          FakeAuthenticator(result: false),
          () => now,
          MemoryLeftAtStore(),
          minutes: 1,
        ),
      );
      await away(t, (d) => now = now.add(d), const Duration(seconds: 90));
      expect(find.text('Locked'), findsOneWidget);
    });

    testWidgets(
      'trading can be stopped from the locked screen, which stays locked and names no order',
      (t) async {
        setScreen(t, const Size(390, 900));
        var now = DateTime.utc(2026, 12, 14, 8);
        final srv = FakeServer(standardRoutes())
          ..result = {
            'ok': true,
            'summary': 'Trading HALTED.\nOpen orders that could not be cancelled: 1.\nNOT cancelled: BUY 2 SAMPLEA',
          };
        await t.pumpWidget(
          gate(
            FakeAuthenticator(result: false),
            () => now,
            MemoryLeftAtStore(),
            services: srv.services(),
          ),
        );
        await away(t, (d) => now = now.add(d), const Duration(minutes: 6));
        await t.tap(find.text('Stop'));
        await t.pumpAndSettle();
        final g = await t.startGesture(
          t.getCenter(find.text('Hold for 2 seconds to stop')),
        );
        await t.pump(const Duration(milliseconds: 2100));
        await g.up();
        await t.pumpAndSettle();
        expect(srv.posts.single.$1, '/v1/stop');
        expect(
          find.textContaining('something was left undone'),
          findsOneWidget,
        );
        expect(find.textContaining('SAMPLEA'), findsNothing);
        expect(find.text('inside'), findsNothing);
        await t.ensureVisible(find.text('Close'));
        await t.tap(find.text('Close'));
        await t.pumpAndSettle();
        expect(find.text('Locked'), findsOneWidget);
      },
    );

    testWidgets('a short absence leaves no time behind to lock on much later', (
      t,
    ) async {
      var now = DateTime.utc(2026, 12, 14, 8);
      final auth = FakeAuthenticator(result: false),
          store = MemoryLeftAtStore();
      await t.pumpWidget(gate(auth, () => now, store));
      await away(t, (d) => now = now.add(d), const Duration(minutes: 1));
      expect(find.text('inside'), findsOneWidget);
      expect(store.value, isNull);
      now = now.add(
        const Duration(hours: 3),
      ); // used all that time, then the notification shade is pulled down
      t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await t.pump();
      t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await t.pumpAndSettle();
      expect(auth.asked, 0);
      expect(find.text('inside'), findsOneWidget);
      // a real absence still locks
      await away(t, (d) => now = now.add(d), const Duration(minutes: 6));
      expect(find.text('Locked'), findsOneWidget);
    });

    testWidgets(
      'leaving again while the return is checked keeps the time, so it still locks',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        final store = SlowStore();
        await t.pumpWidget(
          gate(FakeAuthenticator(result: false), () => now, store),
        );
        await t.pumpAndSettle();
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        await t.pump();
        final left = store.value;
        expect(left, isNotNull);
        store.gate = Completer<void>();
        t.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        ); // back, and the read is slow
        await t.pump();
        t.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.paused,
        ); // gone again before it answers
        store.gate!.complete();
        store.gate = null;
        await t.pump();
        expect(store.value, left);
        now = now.add(const Duration(minutes: 6));
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await t.pumpAndSettle();
        expect(find.text('Locked'), findsOneWidget);
      },
    );

    testWidgets(
      'leaving while the first check runs, with nothing stored yet, is still an absence',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        final store = SlowStore()..gate = Completer<void>();
        await t.pumpWidget(
          gate(FakeAuthenticator(result: false), () => now, store),
        );
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        final left = now;
        now = now.add(
          const Duration(seconds: 30),
        ); // the read answers a little later
        store.gate!.complete();
        store.gate = null;
        await t.pump();
        expect(
          store.value,
          left,
        ); // when it was left, not when the read answered
        now = now.add(const Duration(minutes: 6));
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await t.pumpAndSettle();
        expect(find.text('Locked'), findsOneWidget);
      },
    );

    testWidgets(
      'while locked the stored time is never cleared, whatever the check decides',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        final store = MemoryLeftAtStore();
        addTearDown(() => approvalsUnderWay.value = 0);
        await t.pumpWidget(
          gate(FakeAuthenticator(result: false), () => now, store, minutes: 1),
        );
        await away(t, (d) => now = now.add(d), const Duration(seconds: 90));
        expect(find.text('Locked'), findsOneWidget);
        final left = store.value;
        approvalsUnderWay.value = 1; // the one case where a check while locked would say "not long enough"
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
        await t.pump();
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await t.pumpAndSettle();
        expect(find.text('Locked'), findsOneWidget);
        expect(store.value, left);
      },
    );

    testWidgets(
      'leaving and coming back before the first check answers still locks',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        final store = SlowStore(), first = Completer<void>();
        store.gate = first;
        final auth = FakeAuthenticator(result: false);
        await t.pumpWidget(gate(auth, () => now, store));
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        now = now.add(const Duration(minutes: 6));
        final second = store.gate = Completer<void>();
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await t.pump();
        first.complete(); // the overtaken check answers "nothing stored": it may not open the app
        await t.pump();
        expect(find.text('inside'), findsNothing);
        second.complete();
        await t.pumpAndSettle();
        expect(find.text('Locked'), findsOneWidget);
        expect(find.text('inside'), findsNothing);
        auth.result = true;
        await t.tap(find.text('Unlock'));
        await t.pumpAndSettle();
        expect(find.text('inside'), findsOneWidget);
        // judged and forgotten: a brief loss of focus hours later asks nothing
        now = now.add(const Duration(hours: 2));
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await t.pumpAndSettle();
        expect(find.text('inside'), findsOneWidget);
      },
    );

    testWidgets(
      'locked for an absence that was never stored: it is stored now, and a restart is locked',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        final store = SlowStore(), first = Completer<void>();
        store.gate = first;
        await t.pumpWidget(
          gate(FakeAuthenticator(result: false), () => now, store),
        );
        t.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.paused,
        ); // during the first check: nothing is stored
        now = now.add(const Duration(minutes: 6));
        store.gate = null;
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await t.pumpAndSettle();
        first.complete();
        expect(find.text('Locked'), findsOneWidget);
        expect(store.value, isNotNull);
        await t.pumpWidget(
          const SizedBox(),
        ); // closed by Android, and opened again
        await t.pumpWidget(
          gate(FakeAuthenticator(result: false), () => now, store),
        );
        await t.pumpAndSettle();
        expect(find.text('Locked'), findsOneWidget);
      },
    );

    testWidgets(
      'leaving while an unlock is still being written is an absence',
      (t) async {
        var now = DateTime.utc(2026, 12, 14, 8);
        final store = SlowStore();
        final auth = FakeAuthenticator(result: false);
        await t.pumpWidget(gate(auth, () => now, store));
        await away(t, (d) => now = now.add(d), const Duration(minutes: 6));
        expect(find.text('Locked'), findsOneWidget);
        auth.result = true;
        final writing = store.writeGate = Completer<void>();
        await t.tap(find.text('Unlock'));
        await t.pump();
        t.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.paused,
        ); // before the store has answered
        final left = now;
        writing.complete();
        store.writeGate = null;
        await t.pump();
        expect(store.value, left);
        auth.result = false;
        now = now.add(const Duration(minutes: 6));
        t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await t.pumpAndSettle();
        expect(find.text('Locked'), findsOneWidget);
      },
    );

    testWidgets('a clock that went backwards locks', (t) async {
      final now = DateTime.utc(2026, 12, 14, 8);
      final store = MemoryLeftAtStore()..value = DateTime.utc(2026, 12, 14, 9);
      await t.pumpWidget(
        gate(FakeAuthenticator(result: false), () => now, store),
      );
      await t.pumpAndSettle();
      expect(find.text('Locked'), findsOneWidget);
    });

    testWidgets('a store that cannot be read locks', (t) async {
      final now = DateTime.utc(2026, 12, 14, 8);
      await t.pumpWidget(
        gate(FakeAuthenticator(result: false), () => now, ThrowingStore()),
      );
      await t.pumpAndSettle();
      expect(find.text('Locked'), findsOneWidget);
    });

    testWidgets('a phone with no screen lock is never locked out', (t) async {
      var now = DateTime.utc(2026, 12, 14, 8);
      await t.pumpWidget(
        gate(
          FakeAuthenticator(isAvailable: false),
          () => now,
          MemoryLeftAtStore(),
          minutes: 1,
        ),
      );
      await away(t, (d) => now = now.add(d), const Duration(minutes: 30));
      expect(find.text('Locked'), findsNothing);
      expect(find.text('inside'), findsOneWidget);
    });
  });

  test('prefs are mocked', () {
    SharedPreferences.setMockInitialValues({});
  });
}

/// Its reads and writes can be held back; writes land in the order they were made, as the phone's own store does.
class SlowStore extends MemoryLeftAtStore {
  Completer<void>? gate, writeGate;
  Future<void> _last = Future.value();
  @override
  Future<void> write(DateTime? t) {
    final before = _last, held = writeGate?.future;
    return _last = () async {
      await before;
      await held;
      value = t;
    }();
  }

  @override
  Future<DateTime?> read() async {
    final v = value;
    await gate?.future;
    return v;
  }
}
