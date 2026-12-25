import 'package:app/home/feed_cards.dart';
import 'package:app/replay/replay_screen.dart';
import 'package:app/screener/foreign_market.dart';
import 'package:app/screener/screener_screen.dart';
import 'package:app/shell/app_shell.dart';
import 'package:app/shell/floating_dock.dart';
import 'package:app/theme/format.dart';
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

  testWidgets('Sectors groups the list, and a sector opens its shares', (
    t,
  ) async {
    final (_, _) = await open(t, (
      200,
      {
        'as_of': istStamp(const Duration(minutes: 1)),
        'universe': 'NIFTY50',
        'total': 3,
        'pending': 0,
        'rows': [
          {
            'symbol': 'STEELA',
            'name': 'Steel A',
            'industry': 'Metals',
            'price': 10,
            'chg_1d': -2.0,
          },
          {
            'symbol': 'STEELB',
            'name': 'Steel B',
            'industry': 'Metals',
            'price': 10,
            'chg_1d': -1.0,
          },
          {
            'symbol': 'BANKA',
            'name': 'Bank A',
            'industry': 'Banks',
            'price': 10,
            'chg_1d': 1.5,
          },
        ],
      },
    ));
    expect(find.text('BANKA'), findsOneWidget);
    await t.tap(find.text('Sectors'));
    await t.pumpAndSettle();
    expect(find.text('BANKA'), findsNothing);
    expect(find.text('▲ +1.50%'), findsOneWidget);
    expect(find.text('▼ −1.50%'), findsOneWidget);
    expect(find.text('2 shares  ·  0 up, 2 down'), findsOneWidget);
    await t.tap(find.text('Metals'));
    await t.pumpAndSettle();
    expect(find.text('STEELA'), findsOneWidget);
    expect(find.text('BANKA'), findsNothing); // only that sector's shares
    await t.tap(find.text('Metals  ✕'));
    await t.pumpAndSettle();
    expect(find.text('BANKA'), findsOneWidget);
    expect(t.takeException(), isNull);
    await close(t);
  });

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
      expect(
        find.text('Above 200-day average'),
        findsNothing,
      ); // behind the button
      await t.tap(find.text('Filters'));
      await t.pumpAndSettle();
      await t.tap(find.text('Above 200-day average'));
      await t.pumpAndSettle();
      expect(find.text('BBB'), findsNothing);
      expect(find.text('Filters (1)'), findsOneWidget);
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
      expect(
        find.textContaining('did not say when it read this'),
        findsNWidgets(2),
      );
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
      await t.tap(find.text('Markets'));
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

  group('the list on the page', () {
    const n50 = '/v1/screener?universe=NIFTY50',
        n100 = '/v1/screener?universe=NIFTY100',
        n200 = '/v1/screener?universe=NIFTY200';
    const notStored = (404, {'error': 'not stored', 'lookup': true});
    (int, Object) list(
      Duration ago, {
      int pending = 0,
      List<Map<String, dynamic>>? r,
    }) => (
      200,
      {
        'as_of': istStamp(ago),
        'total': 50,
        'pending': pending,
        'rows': r ?? rows,
      },
    );

    Future<FakeServer> show(
      WidgetTester t,
      Map<String, (int, Object)> screens, {
      int maxAsks = 12,
      bool settle = true,
      Set<String> silent = const {},
    }) async {
      const size = Size(390, 1400);
      setScreen(t, size);
      final server = FakeServer(standardRoutes()..addAll(screens));
      server.silentKinds.addAll(silent);
      await t.pumpWidget(
        wrap(
          ScreenerScreen(
            onOpenStock: (_) {},
            askEvery: const Duration(hours: 1),
            maxAsks: maxAsks,
          ),
          services: server.services(),
          overlay: true,
          size: size,
        ),
      );
      if (settle) await t.pumpAndSettle();
      return server;
    }

    List<Object?> asked(FakeServer s) => [
      for (final p in s.posts)
        if (p.$1 == '/v1/lookup') p.$2['screen'],
    ];

    /// Picks a list without the menu's animation: the look-up under test must still be running.
    Future<void> choose(WidgetTester t, String universe) async {
      t
          .widget<PopupMenuButton<String>>(find.byType(PopupMenuButton<String>))
          .onSelected!(universe);
      await t.pump(const Duration(milliseconds: 1));
    }

    testWidgets(
      'a list chosen while another look-up runs is asked for when that one ends',
      (t) async {
        final server = await show(
          t,
          {n50: notStored, n100: notStored},
          settle: false,
          silent: {'lookup'},
        );
        for (var i = 0; i < 5 && asked(server).isEmpty; i++) {
          await t.pump(const Duration(milliseconds: 1));
        }
        expect(asked(server), ['NIFTY50']);
        await choose(t, 'NIFTY100');
        expect(asked(server), ['NIFTY50']); // one at a time
        server.silentKinds.clear();
        await t.pumpAndSettle();
        expect(asked(server), ['NIFTY50', 'NIFTY100']);
        await close(t);
      },
    );

    testWidgets('a list left again before the look-up ended is not asked for', (
      t,
    ) async {
      final server = await show(
        t,
        {
          n50: notStored,
          n100: notStored,
          n200: list(const Duration(minutes: 1)),
        },
        settle: false,
        silent: {'lookup'},
      );
      for (var i = 0; i < 5 && asked(server).isEmpty; i++) {
        await t.pump(const Duration(milliseconds: 1));
      }
      await choose(t, 'NIFTY100');
      await choose(t, 'NIFTY200');
      server.silentKinds.clear();
      await t.pumpAndSettle();
      expect(asked(server), [
        'NIFTY50',
      ]); // NIFTY 200 was fresh, and NIFTY 100 is no longer on the page
      expect(find.text('BBB'), findsOneWidget);
      await close(t);
    });

    testWidgets(
      'it says when the list is from, and when it is old or only a saved copy',
      (t) async {
        var server = await show(t, {n50: list(const Duration(minutes: 5))});
        expect(find.text('As of 13:55 IST, 5 minutes ago.'), findsOneWidget);
        await close(t);

        server = await show(t, {n50: list(const Duration(days: 3))});
        expect(
          find.text('Old list: from 11 Dec, 14:00 IST, 3 days ago.'),
          findsOneWidget,
        );
        server.routes[n50] = (503, {'error': 'no data yet'});
        await t.tap(find.byTooltip('Ask the server for this list again'));
        await t.pumpAndSettle();
        expect(
          find.text(
            'Saved copy on this phone: from 11 Dec, 14:00 IST, 3 days ago.',
          ),
          findsOneWidget,
        );
        expect(
          find.text('BBB'),
          findsOneWidget,
        ); // still shown, no longer as if it were the server's
        await close(t);
      },
    );

    testWidgets(
      'after its last ask it says it has stopped, and refresh goes on',
      (t) async {
        final server = await show(t, {
          n50: list(const Duration(minutes: 1), pending: 47),
        }, maxAsks: 1);
        expect(asked(server).length, 1);
        expect(find.textContaining('asks again by itself'), findsNothing);
        expect(
          find.textContaining(
            'still fetching 47 when this page stopped asking. Press refresh',
          ),
          findsOneWidget,
        );
        await t.tap(find.byTooltip('Ask the server for this list again'));
        await t.pumpAndSettle();
        expect(asked(server).length, 2);
        await close(t);
      },
    );

    testWidgets(
      'a list still not built when the asking ends does not go on saying it is being asked for',
      (t) async {
        await show(t, {n50: notStored}, maxAsks: 1);
        expect(find.textContaining('Asking the server'), findsNothing);
        expect(
          find.textContaining('Press refresh to ask again'),
          findsOneWidget,
        );
        await close(t);
      },
    );

    testWidgets(
      'at 360 by 740, under the app\'s own bars, at least four shares are in view',
      (t) async {
        const size = Size(360, 740);
        setScreen(t, size);
        final many = [for (var i = 0; i < 20; i++) _row('SHARE$i', m6: 50 - i)];
        final server = FakeServer(
          standardRoutes()..[n50] = list(const Duration(minutes: 1), r: many),
        );
        await t.pumpWidget(
          wrap(
            AppShell(
              onPairAgain: () {},
              initialIndex: 1,
              pages: [
                const SizedBox(),
                ScreenerScreen(onOpenStock: (_) {}),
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
        final dock = t.getTopLeft(find.byType(FloatingDock)).dy;
        final seen = [
          for (final r in many)
            if (find.text('${r['symbol']} Limited').evaluate().isNotEmpty &&
                t.getBottomLeft(find.text('${r['symbol']} Limited')).dy < dock)
              r,
        ];
        expect(seen.length, greaterThanOrEqualTo(4));
        await t.tap(find.text('Filters'));
        await t.pumpAndSettle();
        expect(find.text('RSI under 30'), findsOneWidget);
        expect(t.takeException(), isNull);
        await close(t);
      },
    );
  });

  group('foreign lists', () {
    const us = '/v1/screener?universe=SP500_US';
    Map<String, dynamic> list({
      String symbol = r'$',
      int dec = 2,
      List<Map<String, dynamic>>? r,
    }) => {
      'as_of': istStamp(const Duration(minutes: 1)),
      'total': 503,
      'pending': 0,
      'prices_as_of': '2026-12-11',
      'market': {
        'code': 'US',
        'name': 'United States',
        'symbol': symbol,
        'dec': dec,
        'open': false,
        'local': '03:30',
        'view_only': true,
      },
      'rows':
          r ??
          [
            {
              ..._row('AAPL.US', m6: 12, rsi: 61, pe: 30, above: true),
              'name': 'Apple Inc.',
              'price': 1234.5,
              'chg_1d': -1.2,
            },
          ],
    };

    Future<(FakeServer, List<String>)> show(
      WidgetTester t,
      (int, Object) answer,
    ) async {
      final r = await open(t, (
        200,
        {
          'as_of': istStamp(const Duration(minutes: 1)),
          'total': 3,
          'pending': 0,
          'rows': rows,
        },
      ));
      r.$1.routes[us] = answer;
      await t.tap(find.text('Filters'));
      await t.pumpAndSettle();
      await t.tap(
        find.text('I hold it'),
      ); // Indian only: it must not follow to a foreign list and empty it
      await t.pumpAndSettle();
      await t.tap(find.byTooltip('Choose a list'));
      await t.pumpAndSettle();
      await t.tap(find.text('USA · S&P 500'));
      await t.pumpAndSettle();
      return r;
    }

    testWidgets(
      'are in their own money, say which market and day, and never open the rupee page',
      (t) async {
        final (_, opened) = await show(t, (200, list()));
        expect(find.text(r'$1,234.50'), findsOneWidget);
        expect(find.textContaining('₹'), findsNothing);
        expect(
          find.textContaining(
            'United States · market closed, 03:30 there · view only · prices from 11 Dec',
          ),
          findsOneWidget,
        );
        expect(find.text('I hold it'), findsNothing);
        expect(find.text('Investor bought'), findsNothing);
        await t.tap(find.text('AAPL'));
        await t.pumpAndSettle();
        expect(opened, isEmpty);
        expect(find.textContaining('For viewing only'), findsOneWidget);
        expect(find.text('▼ −1.20%'), findsOneWidget);
        expect(find.textContaining('₹'), findsNothing);
        expect(find.byType(FilledButton), findsNothing);
        expect(t.takeException(), isNull);
        await t.tap(find.text('Close'));
        await t.pumpAndSettle();
        await close(t);
      },
    );

    testWidgets(
      'a server from before them says it needs its update, and is not asked',
      (t) async {
        final (server, _) = await show(t, (400, {'error': 'bad request'}));
        expect(
          find.textContaining('does not have this list yet'),
          findsOneWidget,
        );
        expect(server.posts, isEmpty);
        await close(t);
      },
    );

    test('money: thousands in threes, no paise for yen, and no sign rather than a wrong one', () {
      expect(formatForeign(1234567.891, r'$'), r'$1,234,567.89');
      expect(formatForeign(3576, '¥', decimals: 0), '¥3,576');
      expect(formatForeign(38.22, '£'), '£38.22');
      expect(formatForeign(-999, r'$'), r'−$999.00');
      expect(formatForeign(null, r'$'), notAvailable);
      expect(const ForeignMarket({}).money(5), '5.00');
      expect(
        [
          for (final c in ['AAPL.US', 'BRK-B.US', 'VOD.L', '7203.T'])
            shortCode(c),
        ],
        ['AAPL', 'BRK-B', 'VOD', '7203'],
      );
    });

    test(
      'the market cap order and the Indian filters are left out of them only',
      () {
        for (final u in foreignUniverses) {
          expect(screenUniverses, contains(u));
          expect(sortsFor(u).any((s) => s.field == 'market_cap_cr'), isFalse);
        }
        expect(
          sortsFor('NIFTY50'),
          screenSorts.where((s) => s.field != 'turnover_cr'),
        );
        expect(filtersFor('NIFTY50'), screenFilters.keys);
      },
    );
  });
}
