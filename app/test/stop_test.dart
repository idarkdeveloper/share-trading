import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/data/services.dart';
import 'package:app/home/home_screen.dart';
import 'package:app/ideas/ideas_screen.dart';
import 'package:app/more/more_screen.dart';
import 'package:app/approve/orders_screen.dart';
import 'package:app/home/portfolio_screen.dart';
import 'package:app/screener/screener_screen.dart';
import 'package:app/shell/app_shell.dart';
import 'package:app/stock/stock_screen.dart';
import 'package:app/stop/hold_button.dart';
import 'package:app/stop/stop_controller.dart';
import 'package:app/stop/stop_sheet.dart';
import 'package:app/theme/tokens.dart';

import 'fakes.dart';
import 'helpers.dart';

const _stoppedSentence =
    'All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this.';

Future<(FakeServer, AppServices)> _open(
  WidgetTester t, {
  FakeServer? server,
}) async {
  final srv = server ?? FakeServer(standardRoutes());
  final sv = srv.services();
  setScreen(t, const Size(390, 1200));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: Center(
          child: Builder(
            builder: (c) => ElevatedButton(
              onPressed: () => showStopSheet(c),
              child: const Text('open'),
            ),
          ),
        ),
      ),
      overlay: true,
    ),
  );
  await t.tap(find.text('open'));
  await t.pumpAndSettle();
  return (srv, sv);
}

Future<void> _hold(WidgetTester t, Duration d) async {
  final g = await t.startGesture(
    t.getCenter(find.text('Hold for 2 seconds to stop')),
  );
  // frames, as a real finger hold has them: the animation only moves between frames
  for (
    var elapsed = Duration.zero;
    elapsed < d;
    elapsed += const Duration(milliseconds: 100)
  ) {
    await t.pump(const Duration(milliseconds: 100));
  }
  await g.up();
  await t.pump();
}

void main() {
  testWidgets('the sheet says exactly what stopping does', (t) async {
    await _open(t);
    expect(find.text('Stop all trading'), findsOneWidget);
    for (final l in stopLines) {
      expect(find.text(l), findsOneWidget, reason: l);
    }
    expect(find.text('Also cancel stop-loss orders at Groww'), findsOneWidget);
    expect(find.text('Hold for 2 seconds to stop'), findsOneWidget);
  });

  testWidgets('releasing before two seconds sends nothing', (t) async {
    final (srv, _) = await _open(t);
    await _hold(t, const Duration(milliseconds: 1500));
    await t.pumpAndSettle();
    expect(srv.posts, isEmpty);
  });

  testWidgets(
    'holding two seconds sends one stop with cancel_gtt false by default',
    (t) async {
      final (srv, sv) = await _open(t);
      await _hold(t, const Duration(milliseconds: 2500));
      await t.pumpAndSettle();
      expect(srv.posts.length, 1);
      expect(srv.posts.single.$1, '/v1/stop');
      expect(srv.posts.single.$2, {'cancel_gtt': false});
      expect(sv.stop.state, StopState.stopped);
      expect(find.text('Starting again is done on the server.'), findsWidgets);
    },
  );

  testWidgets(
    'holding much longer, or pressing again while sending, still sends one',
    (t) async {
      final srv = FakeServer(standardRoutes())..notReady = 3;
      final (_, sv) = await _open(t, server: srv);
      final g = await t.startGesture(
        t.getCenter(find.text('Hold for 2 seconds to stop')),
      );
      await t.pump(const Duration(seconds: 2)); // the hold is complete: sent
      unawaitedStop(sv); // a second request while the first is in flight
      await t.pump(const Duration(seconds: 4));
      await g.up();
      await t.pumpAndSettle();
      expect(srv.posts.length, 1);
    },
  );

  testWidgets('the switch sends cancel_gtt true', (t) async {
    final (srv, _) = await _open(t);
    await t.tap(find.byType(Switch));
    await t.pumpAndSettle();
    await _hold(t, const Duration(milliseconds: 2500));
    await t.pumpAndSettle();
    expect(srv.posts.single.$2, {'cancel_gtt': true});
  });

  testWidgets('stop needs no fingerprint and works with no device key', (
    t,
  ) async {
    final (srv, sv) = await _open(t);
    final key = sv.key as FakeDeviceKey;
    key.fingerprintEnrolled = false;
    await _hold(t, const Duration(milliseconds: 2500));
    await t.pumpAndSettle();
    expect(srv.posts.length, 1);
    expect(key.signed, isEmpty);
    expect(key.creates, 0);
  });

  testWidgets(
    'no answer shows "Unknown: checking" and reads the mode until it says stopped',
    (t) async {
      final srv = FakeServer(standardRoutes())
        ..neverAnswer = true
        ..stopCheckFor = const Duration(seconds: 2);
      final (_, sv) = await _open(t, server: srv);
      await _hold(t, const Duration(milliseconds: 2500));
      await t.pump(const Duration(milliseconds: 150));
      await t.pump(const Duration(milliseconds: 16)); // draw what changed
      expect(sv.stop.state, StopState.unknown);
      expect(find.text('Unknown: checking'), findsOneWidget);
      // the server now says stopped: the next mode read settles it, with no second POST
      srv.routes['/v1/mode'] = (
        200,
        sampleMode(badge: 'stopped', text: _stoppedSentence),
      );
      await t.pumpAndSettle(const Duration(milliseconds: 50));
      expect(sv.stop.state, StopState.stopped);
      expect(srv.posts.length, 1);
    },
  );

  testWidgets('no answer and never stopped stays unknown, never "failed"', (
    t,
  ) async {
    final srv = FakeServer(standardRoutes())..neverAnswer = true;
    final (_, sv) = await _open(t, server: srv);
    await _hold(t, const Duration(milliseconds: 2500));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(sv.stop.state, StopState.unknown);
    expect(find.textContaining('Could not confirm'), findsOneWidget);
    expect(srv.posts.length, 1);
  });

  testWidgets(
    'cannot reach the server says so and says to use Telegram /halt',
    (t) async {
      final srv = FakeServer(standardRoutes())
        ..postRoutes['/v1/stop'] = (
          503,
          {'error': 'The server cannot take requests right now.'},
        );
      await _open(t, server: srv);
      await _hold(t, const Duration(milliseconds: 2500));
      await t.pumpAndSettle();
      expect(find.textContaining('/halt'), findsOneWidget);
      expect(
        find.textContaining('The server cannot take requests right now.'),
        findsOneWidget,
      );
    },
  );

  testWidgets('already stopped: the sheet shows it and the hold still works', (
    t,
  ) async {
    final srv = FakeServer(
      standardRoutes(
        mode: sampleMode(badge: 'stopped', text: _stoppedSentence),
      ),
    )..result = {'ok': false, 'refused': 'Already stopped.'};
    final (_, sv) = await _open(t, server: srv);
    await sv.mode.load();
    await _hold(t, const Duration(milliseconds: 2500));
    await t.pumpAndSettle();
    expect(find.text('Already stopped.'), findsOneWidget);
    expect(sv.stop.state, StopState.stopped);
  });

  testWidgets('the sheet has no control that could release the stop', (
    t,
  ) async {
    await _open(t);
    // the only plain buttons are Close and the hold-to-stop control; no filled, outlined or elevated button at all
    final sheet = find.byType(StopSheet);
    for (final type in [FilledButton, OutlinedButton, ElevatedButton]) {
      expect(
        find.descendant(of: sheet, matching: find.byType(type)),
        findsNothing,
        reason: '$type',
      );
    }
    final plain = find.descendant(of: sheet, matching: find.byType(TextButton));
    expect(
      [for (final b in t.widgetList<TextButton>(plain)) (b.child as Text).data],
      ['Close'],
    );
  });

  testWidgets('after a lost answer the saved copy never says "Stopped"', (
    t,
  ) async {
    final srv = FakeServer(
      standardRoutes(
        mode: sampleMode(badge: 'stopped', text: _stoppedSentence),
      ),
    )..neverAnswer = true;
    final (_, sv) = await _open(t, server: srv);
    await sv.mode.load(); // the phone has "stopped" from an earlier stop
    srv.routes['/v1/mode'] = (
      503,
      {'error': 'no data yet'},
    ); // and now the server cannot say
    await _hold(t, const Duration(milliseconds: 2500));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(sv.mode.state.data?['badge'], 'stopped');
    expect(sv.stop.state, StopState.unknown);
    expect(find.textContaining('Could not confirm'), findsOneWidget);
  });

  testWidgets('an old file from the server does not confirm a stop either', (
    t,
  ) async {
    final srv = FakeServer(
      standardRoutes(
        mode: {
          ...sampleMode(badge: 'stopped', text: _stoppedSentence),
          'as_of': istStamp(const Duration(hours: 20)),
          'age_s': 72000,
        },
      ),
    )..neverAnswer = true;
    final (_, sv) = await _open(t, server: srv);
    await _hold(t, const Duration(milliseconds: 2500));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(sv.stop.state, StopState.unknown);
  });

  testWidgets(
    'swiped away after a stop, the sheet starts clean with its hold button',
    (t) async {
      final (srv, sv) = await _open(t);
      await _hold(t, const Duration(milliseconds: 2500));
      await t.pumpAndSettle();
      expect(sv.stop.state, StopState.stopped);
      expect(find.text('Hold for 2 seconds to stop again'), findsOneWidget);
      await t.tapAt(
        const Offset(10, 10),
      ); // outside the sheet: closed without the Close button
      await t.pumpAndSettle();
      expect(find.byType(StopSheet), findsNothing);
      expect(sv.stop.state, StopState.idle);
      await t.tap(find.text('open'));
      await t.pumpAndSettle();
      await _hold(t, const Duration(milliseconds: 2500));
      await t.pumpAndSettle();
      expect(srv.posts.length, 2);
    },
  );

  testWidgets(
    'something not cancelled is never green, and a long report scrolls',
    (t) async {
      final srv = FakeServer(standardRoutes())
        ..result = {
          'ok': true,
          'summary': [
            'Trading HALTED (since 14:00, by phone:pixel).',
            'Open orders that could not be cancelled: 1.',
            'NOT cancelled: BUY 2 SAMPLEA',
            'Cancelled order: BUY 1 SAMPLEB',
            for (var i = 0; i < 30; i++)
              'GTT NOT cancelled: SAMPLE$i qty 1 trigger 90',
          ].join('\n'),
        };
      await _open(t, server: srv);
      await _hold(t, const Duration(milliseconds: 2500));
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
      Color colour(String s) => t.widget<Text>(find.text(s)).style!.color!;
      expect(colour('NOT cancelled: BUY 2 SAMPLEA'), Tokens.warning);
      expect(
        colour('Open orders that could not be cancelled: 1.'),
        Tokens.warning,
      );
      expect(find.textContaining('not everything is done'), findsOneWidget);
      for (final w in t.widgetList<Text>(find.byType(Text))) {
        expect(w.style?.color, isNot(Tokens.profit), reason: w.data);
      }
      await t.scrollUntilVisible(
        find.text('Close'),
        300,
        scrollable: find
            .descendant(
              of: find.byType(StopSheet),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await t.tap(find.text('Close'));
      await t.pumpAndSettle();
      expect(find.byType(StopSheet), findsNothing);
    },
  );

  testWidgets(
    'the locked screen\'s panel has no stop-loss switch and never asks to cancel them',
    (t) async {
      final srv = FakeServer(standardRoutes());
      setScreen(t, const Size(390, 1200));
      await t.pumpWidget(
        wrap(
          StopSheet(brief: true, onClose: () {}),
          services: srv.services(),
          overlay: true,
        ),
      );
      await t.pumpAndSettle();
      expect(find.byType(Switch), findsNothing);
      expect(find.textContaining('stop-loss'), findsNothing);
      await _hold(t, const Duration(milliseconds: 2500));
      await t.pumpAndSettle();
      expect(srv.posts.single.$2, {'cancel_gtt': false});
    },
  );

  test('the lines the server writes every time are not trouble', () {
    for (final l in [
      'Open orders that could not be cancelled: 0.',
      'Cancelled order: BUY 1 SAMPLEB',
      'No open orders at Groww.',
      'Token: cached Groww token deleted.',
      'GTT stop-losses left active (1): SAMPLEA',
    ]) {
      expect(stopLineIsTrouble(l), isFalse, reason: l);
    }
    for (final l in [
      'Open orders that could not be cancelled: 0. Orders not confirmed (outcome not known): 1.',
      'Open orders that could not be cancelled: unknown (Groww could not be reached), check the Groww app.',
      'NOT CONFIRMED: BUY 1 X: outcome not known; CHECK THE GROWW APP',
      'Token: could not delete the cached token.',
      'Trading is stopped, but cancelling open orders at Groww may not have finished.',
    ]) {
      expect(stopLineIsTrouble(l), isTrue, reason: l);
    }
  });

  testWidgets('with animations off the hold still takes the full two seconds', (
    t,
  ) async {
    t.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(t.platformDispatcher.clearAccessibilityFeaturesTestValue);
    var fired = 0;
    await t.pumpWidget(
      wrap(
        Center(
          child: HoldButton(
            hold: const Duration(seconds: 2),
            label: 'hold',
            onHeld: () => fired++,
          ),
        ),
      ),
    );
    final g = await t.startGesture(t.getCenter(find.text('hold')));
    for (var i = 0; i < 19; i++) {
      await t.pump(const Duration(milliseconds: 100));
      expect(fired, 0, reason: '${(i + 1) * 100} ms');
    }
    await t.pump(const Duration(milliseconds: 150));
    expect(fired, 1);
    await g.up();
    await t.pump(const Duration(seconds: 3));
    expect(fired, 1);
  });

  group('the Stop control is on every screen', () {
    Future<void> shell(WidgetTester t, int tab) async {
      final sv = FakeServer(
        standardRoutes()
          ..['/v1/practice'] = (200, samplePractice())
          ..['/v1/system'] = (200, sampleSystem()),
      ).services();
      setScreen(t, const Size(390, 900));
      await t.pumpWidget(
        wrap(
          ServicesScope(
            services: sv,
            child: AppShell(
              initialIndex: tab,
              onPairAgain: () {},
              pages: [
                HomeScreen(onOpenStock: (_) {}),
                ScreenerScreen(onOpenStock: (_) {}),
                PortfolioScreen(onOpenStock: (_) {}),
                IdeasScreen(onOpenStock: (_) {}),
                const OrdersScreen(),
              ],
            ),
          ),
          overlay: true,
        ),
      );
      await t.pumpAndSettle();
    }

    for (final (name, tab) in [
      ('Home', 0),
      ('Markets', 1),
      ('Portfolio', 2),
      ('Intelligence', 3),
      ('Activity', 4),
    ]) {
      testWidgets(name, (t) async {
        await shell(t, tab);
        expect(find.bySemanticsLabel('Stop all trading'), findsOneWidget);
        await t.tap(find.text('Stop'));
        await t.pumpAndSettle();
        expect(find.text('Stop all trading'), findsOneWidget);
      });
    }

    testWidgets('Settings', (t) async {
      final sv = FakeServer(standardRoutes()).services();
      await t.pumpWidget(
        wrap(
          ServicesScope(
            services: sv,
            child: MoreScreen(
              deviceName: 'p',
              serverHost: 'h',
              onUnpair: () async {},
            ),
          ),
          overlay: true,
        ),
      );
      await t.pumpAndSettle();
      expect(find.bySemanticsLabel('Stop all trading'), findsOneWidget);
    });

    testWidgets('Stock', (t) async {
      final sv = FakeServer(
        standardRoutes()..['/v1/stock?symbol=SAMPLEA'] = (200, sampleStock()),
      ).services();
      setScreen(t, const Size(390, 1600));
      await t.pumpWidget(
        wrap(
          ServicesScope(
            services: sv,
            child: const StockScreen(symbol: 'SAMPLEA'),
          ),
          overlay: true,
        ),
      );
      await t.pumpAndSettle();
      expect(find.bySemanticsLabel('Stop all trading'), findsOneWidget);
      final pill = t.getSize(find.byType(StopChip)).height;
      expect(
        pill,
        inInclusiveRange(Tokens.minTouch, Tokens.minTouch + 4),
      ); // not stretched to the bar, and still easy to hit
    });
  });
}

void unawaitedStop(AppServices sv) {
  sv.stop.stop(cancelGtt: false);
}
