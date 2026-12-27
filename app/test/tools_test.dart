import 'package:app/ask/ask_claude.dart';
import 'package:app/data/connection_store.dart';
import 'package:app/data/services.dart';
import 'package:app/more/unpair.dart';
import 'package:app/practice/practice_order.dart';
import 'package:app/research/research_screen.dart';
import 'package:app/screener/screener_screen.dart';
import 'package:app/shell/app_shell.dart';
import 'package:app/shell/shell_nav.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<FakeServer> _open(
  WidgetTester t,
  Widget page, {
  Map<String, Map<String, dynamic>> results = const {},
  Map<String, (int, Object)> posts = const {},
  Map<String, (int, Object)> routes = const {},
}) async {
  final server = FakeServer(standardRoutes()..addAll(routes))
    ..results.addAll(results)
    ..postRoutes.addAll(posts);
  setScreen(t, const Size(390, 2400));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: server.services(),
        child: Scaffold(body: SingleChildScrollView(child: page)),
      ),
      overlay: true,
      size: const Size(390, 2400),
    ),
  );
  await t.pumpAndSettle();
  return server;
}

/// The real shell with [page] on the Activity tab, so that switching tab closes it as it does in the app.
Future<(FakeServer, AppServices)> _shell(WidgetTester t, Widget page) async {
  final server = FakeServer(standardRoutes());
  final sv = server.services();
  setScreen(t, const Size(390, 1400));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: AppShell(
          pages: [
            for (var i = 0; i < 5; i++)
              i == tabActivity
                  ? SingleChildScrollView(child: page)
                  : Text('page $i'),
          ],
          onPairAgain: () {},
        ),
      ),
      overlay: true,
      size: const Size(390, 1400),
    ),
  );
  await t.pumpAndSettle();
  await _tab(t, 'Activity');
  return (server, sv);
}

Future<void> _tab(WidgetTester t, String name) async {
  await t.tap(find.bySemanticsLabel(RegExp('^$name')).last);
  await _wait(t);
}

/// Not pumpAndSettle: the bar that says a request is waiting never settles.
Future<void> _wait(WidgetTester t) async {
  for (var i = 0; i < 8; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

bool _enabled(WidgetTester t, String label) =>
    t
        .widget<FilledButton>(find.widgetWithText(FilledButton, label))
        .onPressed !=
    null;

const _old = (404, {'error': 'not found'});

void main() {
  testWidgets(
    'a practice buy sends one practice request and says what it did',
    (t) async {
      final server = await _open(
        t,
        const PracticeOrderCard(),
        results: {
          'practice': {'ok': true, 'qty': 3, 'price': 100.0, 'charges': 12.0},
        },
      );
      await t.tap(find.text('Practice buy'));
      await t.pumpAndSettle();
      expect(find.text('Type the NSE code of the share.'), findsOneWidget);
      expect(server.posts, isEmpty);
      await t.enterText(find.byType(TextField).at(0), 'samplea');
      await t.enterText(find.byType(TextField).at(1), '3');
      await t.tap(find.text('Practice buy'));
      await t.pumpAndSettle();
      expect(server.posts, hasLength(1));
      expect(server.posts.single.$1, '/v1/practice');
      expect(server.posts.single.$2, {
        'side': 'buy',
        'symbol': 'SAMPLEA',
        'qty': 3,
        'anyway': false,
      });
      expect(
        find.textContaining('Bought 3 SAMPLEA at ₹100 with practice money'),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'a buy can name its own price and stop-loss, and says when it waits',
    (t) async {
      final server = await _open(
        t,
        const PracticeOrderCard(symbol: 'SAMPLEA'),
        results: {
          'practice': {'ok': true, 'qty': 3, 'pending': true, 'limit': 95.5},
        },
      );
      await t.enterText(find.byType(TextField).at(0), '3');
      await t.tap(find.text('Custom'));
      await t.tap(find.text('Percent'));
      await t.pumpAndSettle();
      await t.tap(find.text('Practice buy'));
      await t.pumpAndSettle();
      expect(find.text('Type the price you want to buy at.'), findsOneWidget);
      expect(server.posts, isEmpty);
      await t.enterText(find.byType(TextField).at(1), '95.5');
      await t.enterText(find.byType(TextField).at(2), '80');
      await t.tap(find.text('Practice buy'));
      await t.pumpAndSettle();
      expect(
        find.text('Type a stop between 0.5 and 50 percent.'),
        findsOneWidget,
      );
      await t.enterText(find.byType(TextField).at(2), '5');
      await t.tap(find.text('Practice buy'));
      await t.pumpAndSettle();
      expect(server.posts.single.$2, {
        'side': 'buy',
        'symbol': 'SAMPLEA',
        'qty': 3,
        'anyway': false,
        'limit': 95.5,
        'stop_type': 'percent',
        'stop_value': 5.0,
      });
      expect(
        find.textContaining('Waiting to buy 3 SAMPLEA at ₹95.50 or lower'),
        findsOneWidget,
      );
      // a sell has no price or stop of its own
      await t.tap(find.text('Sell'));
      await t.pumpAndSettle();
      expect(find.text('Stop-loss'), findsNothing);
    },
  );

  testWidgets('a warning is shown first, and only a second tap goes past it', (
    t,
  ) async {
    final server = await _open(
      t,
      const PracticeOrderCard(symbol: 'SAMPLEA'),
      results: {
        'practice': {'ok': false, 'warning': 'SAMPLEA: on a watch list'},
      },
    );
    await t.enterText(find.byType(TextField), '2');
    await t.tap(find.text('Practice buy'));
    await t.pumpAndSettle();
    expect(find.text('SAMPLEA: on a watch list'), findsOneWidget);
    expect(server.posts, hasLength(1));
    server.results['practice'] = {'ok': true, 'qty': 2};
    await t.tap(find.text('Buy anyway with practice money'));
    await t.pumpAndSettle();
    expect(server.posts.last.$2['anyway'], true);
    expect(server.posts.last.$2['qty'], 2);
    expect(find.textContaining('Bought 2 SAMPLEA'), findsOneWidget);
  });

  testWidgets('a question goes to Claude once and the answer says its cost', (
    t,
  ) async {
    final server = await _open(
      t,
      const AskClaudeCard(symbol: 'SAMPLEA'),
      results: {
        'ask': {
          'ok': true,
          'answer': 'Two sides.',
          'model': 'sample-model',
          'cost_usd': 0.0123,
          'left_today': 19,
        },
      },
    );
    await t.enterText(find.byType(TextField), 'Why did\nit fall?');
    await t.tap(find.text('Ask'));
    await t.pumpAndSettle();
    expect(server.posts.single.$2, {
      'question': 'Why did it fall?',
      'symbol': 'SAMPLEA',
    });
    expect(find.text('Two sides.'), findsOneWidget);
    expect(
      find.textContaining('sample-model, cost \$0.012, 19 questions left'),
      findsOneWidget,
    );
  });

  testWidgets(
    'an answer that comes while another tab is open is there on return',
    (t) async {
      final (server, _) = await _shell(t, const AskClaudeCard());
      server.silentKinds.add('ask');
      await t.enterText(find.byType(TextField), 'Why did it fall?');
      await t.tap(find.text('Ask'));
      await _wait(t);
      await _tab(t, 'Home');
      expect(find.byType(AskClaudeCard), findsNothing);
      // back too early: still waiting, and it cannot be sent again
      await _tab(t, 'Activity');
      expect(_enabled(t, 'Claude is reading…'), isFalse);
      await _tab(t, 'Home');
      server.results['ask'] = {'ok': true, 'answer': 'Two sides.'};
      server.silentKinds.clear();
      await _wait(t);
      await _tab(t, 'Activity');
      expect(find.text('Two sides.'), findsOneWidget);
      expect(find.text('Why did it fall?'), findsOneWidget);
      expect(_enabled(t, 'Ask'), isTrue);
      expect(server.posts, hasLength(1));
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a practice order filled while another tab is open is reported on return',
    (t) async {
      final (server, _) = await _shell(t, const PracticeOrderCard());
      server.silentKinds.add('practice');
      await t.enterText(find.byType(TextField).at(0), 'SAMPLEA');
      await t.enterText(find.byType(TextField).at(1), '3');
      await t.tap(find.text('Practice buy'));
      await _wait(t);
      await _tab(t, 'Home');
      expect(find.byType(PracticeOrderCard), findsNothing);
      await _tab(t, 'Activity');
      expect(_enabled(t, 'Sending…'), isFalse);
      await _tab(t, 'Home');
      final reads = server.hits['/v1/practice'] ?? 0;
      server.results['practice'] = {'ok': true, 'qty': 3, 'price': 100.0};
      server.silentKinds.clear();
      await _wait(t);
      expect(server.hits['/v1/practice'] ?? 0, greaterThan(reads));
      await _tab(t, 'Activity');
      expect(
        find.textContaining('Bought 3 SAMPLEA at ₹100 with practice money'),
        findsOneWidget,
      );
      expect(_enabled(t, 'Practice buy'), isTrue);
      expect(server.posts, hasLength(1));
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('unpairing drops an answer, also one still on its way', (
    t,
  ) async {
    final (server, sv) = await _shell(t, const AskClaudeCard());
    server.silentKinds.add('ask');
    await t.enterText(find.byType(TextField), 'Why did it fall?');
    await t.tap(find.text('Ask'));
    await _wait(t);
    await unpairThisPhone(sv, ConnectionStore());
    server.results['ask'] = {'ok': true, 'answer': 'Two sides.'};
    server.silentKinds.clear();
    await _wait(t);
    expect(sv.job('ask ').result, isNull);
    expect(sv.job('ask ').sent, isNull);
    expect(find.text('Two sides.'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('an older server is named as the reason, on all three', (
    t,
  ) async {
    await _open(
      t,
      const Column(
        children: [
          AskClaudeCard(symbol: 'SAMPLEA'),
          PracticeOrderCard(symbol: 'SAMPLEA'),
          CostsCard(),
        ],
      ),
      posts: {'/v1/ask': _old, '/v1/practice': _old, '/v1/research': _old},
    );
    await t.enterText(find.byType(TextField).at(1), '2');
    await t.enterText(find.byType(TextField).at(2), '5000');
    for (final b in [
      'What are the main risks here?',
      'Practice buy',
      'Show the charges',
    ]) {
      await t.tap(find.text(b));
      await t.pumpAndSettle();
    }
    expect(
      find.textContaining('It needs the update that adds it'),
      findsNWidgets(3),
    );
  });

  testWidgets('a test is started once, asked about again, then shown', (
    t,
  ) async {
    final server = await _open(
      t,
      const TestCard.factor(askEvery: Duration(seconds: 1)),
      results: {
        'research': {'ok': true, 'state': 'running', 'message': 'reading'},
      },
    );
    await t.tap(find.text('Run the test'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 200));
    expect(find.text('Running…'), findsOneWidget);
    server.results['research'] = {
      'ok': true,
      'state': 'done',
      'result': {
        'universe': 'NIFTY100',
        'months': 36,
        'top': 20,
        'stats': {
          'strategy': {'cagr': 0.12},
          'benchmark': {'cagr': 0.10},
        },
        'verdict': 'Could be luck.',
      },
    };
    await t.pump(const Duration(seconds: 1));
    await t.pumpAndSettle();
    expect([for (final p in server.posts) p.$2['start']], [true, false]);
    expect(find.text('Could be luck.'), findsOneWidget);
    expect(find.text('▲ +12.00%'), findsOneWidget);
    expect(find.text('Not available'), findsWidgets); // figures it did not send
  });

  test('sizes pick by the server\'s word, and no word is outside the 500', () {
    final rows = [
      {'symbol': 'A', 'cap': 'large'},
      {'symbol': 'B', 'cap': 'small'},
      {'symbol': 'C'},
    ];
    List<Object?> pick(String? size) => [
      for (final r in screenRows(rows, sort: screenSorts.first, size: size))
        r['symbol'],
    ];
    expect(pick(null), ['A', 'B', 'C']);
    expect(pick('large'), ['A']);
    expect(pick(''), ['C']);
  });

  testWidgets('all shares are called closing prices, and can be cut by size', (
    t,
  ) async {
    final server = FakeServer(
      standardRoutes()
        ..['/v1/screener'] = (
          200,
          {
            'as_of': DateTime.now().toIso8601String(),
            'universe': 'ALL',
            'total': 2,
            'pending': 0,
            'prices_as_of': '2026-12-11',
            'rows': [
              {
                'symbol': 'BIGCO',
                'price': 100.0,
                'chg_1d': 1.0,
                'cap': 'large',
              },
              {'symbol': 'TINYCO', 'price': 5.0, 'turnover_cr': 1.2},
            ],
          },
        ),
    );
    final sv = server.services();
    setScreen(t, const Size(390, 1400));
    await t.pumpWidget(
      wrap(
        ServicesScope(
          services: sv,
          child: ScreenerScreen(onOpenStock: (_) {}),
        ),
        overlay: true,
        size: const Size(390, 1400),
      ),
    );
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Choose a list'));
    await t.pumpAndSettle();
    await t.tap(find.text('All NSE shares').last);
    await t.pumpAndSettle();
    expect(find.textContaining('daily file, not live'), findsOneWidget);
    expect(find.text('TINYCO'), findsOneWidget);
    await t.tap(find.byTooltip('Company size'));
    await t.pumpAndSettle();
    await t.tap(find.text('Large cap').last);
    await t.pumpAndSettle();
    expect(find.text('BIGCO'), findsOneWidget);
    expect(find.text('TINYCO'), findsNothing);
    // the next answer has no sizes: the menu goes, and the size picked before must not empty the list
    final body = server.routes['/v1/screener']!.$2 as Map;
    ((body['rows'] as List).first as Map).remove('cap');
    await sv.screen('ALL').refresh();
    await t.pumpAndSettle();
    expect(find.byTooltip('Company size'), findsNothing);
    expect(find.text('TINYCO'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });
}
