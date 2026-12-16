import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/data/services.dart';
import 'package:app/home/home_screen.dart';
import 'package:app/ideas/ideas_screen.dart';
import 'package:app/more/more_screen.dart';
import 'package:app/practice/practice_screen.dart';
import 'package:app/shell/app_shell.dart';
import 'package:app/stock/stock_screen.dart';
import 'package:app/stop/stop_controller.dart';
import 'package:app/stop/stop_sheet.dart';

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
      await t.pump(const Duration(seconds: 6));
      await g.up();
      unawaitedStop(sv); // a second request while the first is in flight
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
                IdeasScreen(onOpenStock: (_) {}),
                PracticeScreen(onOpenStock: (_) {}),
                MoreScreen(
                  deviceName: 'p',
                  serverHost: 'h',
                  onUnpair: () async {},
                ),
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
      ('Ideas', 1),
      ('Practice', 2),
      ('More', 3),
    ]) {
      testWidgets(name, (t) async {
        await shell(t, tab);
        expect(find.bySemanticsLabel('Stop all trading'), findsOneWidget);
        await t.tap(find.text('Stop'));
        await t.pumpAndSettle();
        expect(find.text('Stop all trading'), findsOneWidget);
      });
    }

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
    });
  });
}

void unawaitedStop(AppServices sv) {
  sv.stop.stop(cancelGtt: false);
}
