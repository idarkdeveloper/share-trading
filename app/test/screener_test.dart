import 'package:app/home/feed_cards.dart';
import 'package:app/replay/replay_screen.dart';
import 'package:app/screener/screener_screen.dart';
import 'package:app/shell/app_shell.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'fakes.dart';
import 'helpers.dart';

Map<String, dynamic> _row(
  String s, {
  num? m6,
  num? rsi,
  num? pe,
  bool above = false,
  bool held = false,
}) => {
  'symbol': s,
  'name': '$s Limited',
  'price': 100.0,
  'ret_6m': m6,
  'rsi': rsi,
  'pe': pe,
  'above_200': above,
  'held': held,
  'deal': false,
  'mom_score': m6 == null ? null : m6 / 10,
  'mom_eligible': above,
};

void main() {
  final rows = [
    _row('AAA', m6: 10, rsi: 25, pe: 30, above: true, held: true),
    _row('BBB', m6: 40, rsi: 75, pe: 12),
    _row('CCC', rsi: 50, above: true),
  ];

  test(
    'rows are ordered, filtered and searched; a share with no figure goes last',
    () {
      final by6m = screenSorts.firstWhere((s) => s.field == 'ret_6m');
      final byPe = screenSorts.firstWhere((s) => s.field == 'pe');
      List<String> names(List<Map<String, dynamic>> r) => [
        for (final x in r) x['symbol'] as String,
      ];
      expect(names(screenRows(rows, sort: by6m)), ['BBB', 'AAA', 'CCC']);
      expect(names(screenRows(rows, sort: byPe)), [
        'BBB',
        'AAA',
        'CCC',
      ]); // lowest first, none last
      expect(
        names(screenRows(rows, sort: by6m, filters: {'Above 200-day average'})),
        ['AAA', 'CCC'],
      );
      expect(
        names(
          screenRows(
            rows,
            sort: by6m,
            filters: {'Above 200-day average', 'RSI under 30'},
          ),
        ),
        ['AAA'],
      );
      expect(names(screenRows(rows, sort: by6m, filters: {'I hold it'})), [
        'AAA',
      ]);
      expect(names(screenRows(rows, sort: by6m, query: 'bbb lim')), ['BBB']);
      expect(screenValue(rows[1], by6m), contains('40.00%'));
      expect(screenValue(rows[2], by6m), isNot(contains('%')));
    },
  );

  Future<(FakeServer, List<String>)> open(
    WidgetTester t,
    (int, Object) answer, {
    Map<String, dynamic>? result,
  }) async {
    const size = Size(390, 1400);
    setScreen(t, size);
    final server = FakeServer(
      standardRoutes()..['/v1/screener?universe=NIFTY50'] = answer,
    );
    if (result != null) server.results['lookup'] = result;
    final opened = <String>[];
    await t.pumpWidget(
      wrap(
        ScreenerScreen(
          onOpenStock: opened.add,
          askEvery: const Duration(hours: 1),
        ),
        services: server.services(),
        overlay: true,
        size: size,
      ),
    );
    await t.pumpAndSettle();
    return (server, opened);
  }

  Future<void> close(WidgetTester t) async {
    await t.pumpWidget(
      const SizedBox(),
    ); // disposes the page, which cancels its wait to ask again
    await t.pump();
  }

  testWidgets(
    'a list still filling is shown, and the server is asked for that one universe',
    (t) async {
      final (server, opened) = await open(t, (
        200,
        {
          'as_of': istStamp(const Duration(minutes: 1)),
          'universe': 'NIFTY50',
          'total': 50,
          'pending': 47,
          'rows': rows,
        },
      ));
      expect(server.posts.where((p) => p.$1 == '/v1/lookup').map((p) => p.$2), [
        {'screen': 'NIFTY50'},
      ]);
      expect(find.textContaining('still fetching 47'), findsOneWidget);
      expect(find.text('BBB'), findsOneWidget);
      await t.tap(find.text('Above 200-day average'));
      await t.pumpAndSettle();
      expect(find.text('BBB'), findsNothing);
      expect(find.textContaining('2 of 3 shares shown'), findsOneWidget);
      await t.tap(find.text('AAA'));
      expect(opened, ['AAA']);
      expect(
        find.byType(FilledButton),
        findsNothing,
      ); // nothing here acts on an order
      expect(t.takeException(), isNull);
      await close(t);
    },
  );

  testWidgets(
    'a list the server has not built is asked for, and a refusal is shown in its own words',
    (t) async {
      final (server, _) = await open(
        t,
        (404, {'error': 'not stored', 'lookup': true}),
        result: {
          'ok': false,
          'refused': 'Too many look-ups. Try again in a few minutes.',
        },
      );
      expect(server.posts.where((p) => p.$1 == '/v1/lookup').length, 1);
      expect(
        find.text('Too many look-ups. Try again in a few minutes.'),
        findsOneWidget,
      );
      expect(t.takeException(), isNull);
      await close(t);
    },
  );

  testWidgets(
    'replays are shown to look at, with nothing to press that changes one',
    (t) async {
      const size = Size(390, 1600);
      setScreen(t, size);
      final server = FakeServer(
        standardRoutes()
          ..['/v1/replays'] = (
            200,
            {
              'as_of': istStamp(const Duration(minutes: 1)),
              'replays': [
                {
                  'slug': 'crash-2020',
                  'name': 'Crash of 2020',
                  'start': '2020-01-01',
                  'clock': '2020-11-20',
                  'universe': 'NIFTY50',
                  'ended': '2020-11-20',
                  'cash': 100000,
                  'tiles': {
                    'you': {
                      'value': 129900,
                      'return': 0.299,
                      'worst_fall': -0.02,
                    },
                    'agent': {
                      'value': 91000,
                      'return': -0.09,
                      'worst_fall': -0.21,
                    },
                    'nifty': {
                      'value': 105000,
                      'return': 0.05,
                      'worst_fall': -0.38,
                    },
                  },
                  'race': {
                    'dates': ['2020-01-01', '2020-06-01', '2020-11-20'],
                    'you': [100000, 110000, 129900],
                    'agent': [100000, 95000, 91000],
                    'nifty': [100000, 70000, 105000],
                  },
                  'holdings': {
                    'you': [
                      {'symbol': 'SAMPLEA', 'qty': 12},
                    ],
                    'agent': <Map<String, dynamic>>[],
                  },
                  'scorecard': {
                    'you': {
                      'cagr': 0.34,
                      'trades': 14,
                      'charges': 310.5,
                      'hit_rate': 0.6,
                    },
                  },
                },
              ],
            },
          ),
      );
      final sv = server.services();
      await sv.replays.load();
      await t.pumpWidget(
        wrap(const ReplayScreen(), services: sv, overlay: true, size: size),
      );
      await t.pumpAndSettle();
      for (final text in [
        'Crash of 2020',
        'Ended',
        'You',
        'The agent',
        'Index fund',
        'Scorecard',
      ]) {
        expect(find.text(text), findsOneWidget, reason: text);
      }
      expect(find.textContaining('worst fall 38.0%'), findsOneWidget);
      expect(find.textContaining('SAMPLEA × 12'), findsOneWidget);
      expect(find.textContaining('14 trades'), findsOneWidget);
      expect(find.byType(FilledButton), findsNothing);
      expect(find.byType(TextButton), findsNothing);
      expect(t.takeException(), isNull);
    },
  );
  testWidgets(
    'the live mood and news are shown in place of the emailed ones, and say they are live',
    (t) async {
      const morning = {
        'day': '2026-12-12',
        'mood': {'regime': 'risk_on', 'summary': 'Old words from the email.'},
      };
      const evening = {
        'day': '2026-12-11',
        'news': [
          {
            'symbol': 'OLD',
            'title': 'Old headline',
            'sentiment': 'neutral',
            'source': 'Wire',
          },
        ],
      };
      Widget page({Map<String, dynamic>? mood, Map<String, dynamic>? news}) =>
          wrap(
            ListView(
              children: [
                MarketMoodCard(morning, live: mood),
                HoldingsNewsCard(evening, live: news),
              ],
            ),
          );
      await t.pumpWidget(page());
      expect(find.text('Risk on'), findsOneWidget);
      expect(find.text('Old headline'), findsOneWidget);
      expect(find.textContaining('From the morning email'), findsOneWidget);
      await t.pumpWidget(
        page(
          mood: {
            'regime': 'risk_off',
            'summary': 'Weak breadth.',
            'no_new_buys': true,
          },
          news: {
            'items': [
              {
                'symbol': 'NEW',
                'title': 'Fresh headline',
                'sentiment': 'negative',
                'source': 'Mint',
                'time_ist': '10:05',
              },
            ],
          },
        ),
      );
      expect(find.text('Risk off'), findsOneWidget);
      expect(find.text('Old words from the email.'), findsNothing);
      expect(find.text('Fresh headline'), findsOneWidget);
      expect(find.text('Old headline'), findsNothing);
      expect(find.text('Negative'), findsOneWidget);
      expect(find.text('Mint · 10:05'), findsOneWidget);
      expect(find.textContaining('about every 15 minutes'), findsOneWidget);
      expect(find.textContaining('From the morning email'), findsNothing);
      await t.pumpWidget(
        page(news: {'items': <Map<String, dynamic>>[]}),
      ); // nothing live today: the email's stay
      expect(find.text('Old headline'), findsOneWidget);
    },
  );

  testWidgets(
    'as a tab it has one Stop, and asks the server only once it is opened',
    (t) async {
      const size = Size(390, 900);
      setScreen(t, size);
      final server = FakeServer(
        standardRoutes()
          ..['/v1/screener?universe=NIFTY50'] = (
            404,
            {'error': 'not stored', 'lookup': true},
          ),
      );
      await t.pumpWidget(
        wrap(
          AppShell(
            onPairAgain: () {},
            pages: [
              const SizedBox(),
              ScreenerScreen(
                onOpenStock: (_) {},
                askEvery: const Duration(hours: 1),
              ),
              const SizedBox(),
              const SizedBox(),
              const SizedBox(),
            ],
          ),
          services: server.services(),
          overlay: true,
          size: size,
        ),
      );
      await t.pumpAndSettle();
      expect(server.posts, isEmpty);
      await t.tap(find.text('Screener'));
      await t.pumpAndSettle();
      expect(server.posts.length, 1);
      expect(find.text('Stop'), findsOneWidget);
      expect(t.takeException(), isNull);
      await close(t);
    },
  );

  testWidgets(
    'a server from before the screener is said to need its update, and is not asked',
    (t) async {
      final (server, _) = await open(t, (404, {'error': 'not found'}));
      expect(
        find.textContaining('does not have the screener yet'),
        findsOneWidget,
      );
      expect(server.posts, isEmpty);
      expect(
        find.byType(TextField),
        findsNothing,
      ); // nothing to search or filter without a list
      await close(t);
    },
  );

  testWidgets('the shown list can be searched', (t) async {
    await open(t, (
      200,
      {
        'as_of': istStamp(const Duration(minutes: 1)),
        'total': 3,
        'pending': 0,
        'rows': rows,
      },
    ));
    await t.enterText(find.byType(TextField), 'bbb');
    await t.pumpAndSettle();
    expect(find.text('BBB'), findsOneWidget);
    expect(find.text('AAA'), findsNothing);
    expect(t.takeException(), isNull);
    await close(t);
  });
}
