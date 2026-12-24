import 'package:flutter_test/flutter_test.dart';
import 'package:app/theme/glass.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/data/services.dart';
import 'package:app/home/holdings_page.dart';
import 'package:app/home/home_screen.dart';
import 'package:app/theme/tokens.dart';
import 'package:app/stop/stop_sheet.dart';
import 'package:app/widgets/entrance.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<List<String>> _open(
  WidgetTester t,
  List<Map<String, dynamic>> holdings, {
  Size size = const Size(390, 900),
  bool reduceEffects = false,
  bool settle = true,
}) async {
  final opened = <String>[];
  final sv = FakeServer(standardRoutes()).services();
  setScreen(t, size);
  await t.pumpWidget(
    wrap(
      HoldingsPage(holdings: holdings, onOpenStock: opened.add),
      services: sv,
      overlay: true,
      size: size,
      reduceEffects: reduceEffects,
    ),
  );
  if (settle) await t.pumpAndSettle();
  return opened;
}

Map<String, dynamic> _h(String s, {num? value, num? pct, List<num>? trend}) =>
    sampleHolding(s, value: value, trend: trend)..['day_change_pct'] = pct;

double _y(WidgetTester t, String text) => t.getTopLeft(find.text(text)).dy;

void main() {
  testWidgets('shows the title, the summary and a row for every holding', (
    t,
  ) async {
    await _open(t, [
      _h('AAA', value: 3000, pct: 0.02),
      _h('BBB', value: 1000, pct: -0.01),
      _h('CCC', value: null, pct: null),
    ]);
    expect(find.text('Holdings (3)'), findsOneWidget);
    expect(find.text('Portfolio value'), findsOneWidget);
    expect(
      find.text('₹4,000'),
      findsOneWidget,
    ); // CCC has no value: left out, not counted as 0
    expect(
      find.textContaining('Leaves out 1 holding with no price now: CCC'),
      findsOneWidget,
    );
    for (final s in ['AAA', 'BBB', 'CCC']) {
      expect(find.text(s), findsOneWidget);
    }
    // one up (AAA), one down (BBB); CCC has no change figure so it is in neither count
    Finder text(String s) => find.byWidgetPredicate(
      (w) => w is Text && (w.data ?? w.textSpan?.toPlainText() ?? '') == s,
    );
    expect(text('▲ 1 gainer'), findsOneWidget);
    expect(text('▼ 1 loser'), findsOneWidget);
    // invested is quantity times average price, summed (sampleHolding: 10 x 90 each) over the two with a price
    expect(find.text('₹1,800'), findsOneWidget);
    expect(find.text('▲ +₹200'), findsOneWidget);
    // a row opens out to its weight: AAA is 3000 of 4000
    await t.tap(find.text('AAA'));
    await t.pumpAndSettle();
    expect(find.text('75.00%'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('the Stop control is still on the page', (t) async {
    await _open(t, [_h('AAA', value: 1, pct: 0.01)]);
    expect(find.byType(StopButton), findsOneWidget);
  });

  testWidgets('the Sort menu reorders the rows and ticks the chosen one', (
    t,
  ) async {
    await _open(t, [
      _h('AAA', value: 3000, pct: -0.01),
      _h('BBB', value: 2000, pct: 0.05),
      _h('CCC', value: 1000, pct: 0.02),
    ]);
    Future<void> sortBy(String item) async {
      await t.tap(find.text('Sort'));
      await t.pumpAndSettle();
      await t.tap(find.text(item));
      await t.pumpAndSettle();
    }

    // starts by value, largest first
    expect(_y(t, 'AAA'), lessThan(_y(t, 'BBB')));
    expect(_y(t, 'BBB'), lessThan(_y(t, 'CCC')));

    await sortBy('Today, best first');
    expect(_y(t, 'BBB'), lessThan(_y(t, 'CCC')));
    expect(_y(t, 'CCC'), lessThan(_y(t, 'AAA')));

    await sortBy('Name, A to Z');
    expect(_y(t, 'AAA'), lessThan(_y(t, 'BBB')));
    expect(_y(t, 'BBB'), lessThan(_y(t, 'CCC')));

    // the open menu carries a tick as well as its colour on the chosen item
    await t.tap(find.text('Sort'));
    await t.pumpAndSettle();
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
  });

  testWidgets('tapping a row opens it out; Open goes to that share', (t) async {
    final opened = await _open(t, [
      _h('AAA', value: 3000, pct: 0.01),
      _h('BBB', value: 2000, pct: 0.02),
    ]);
    await t.tap(find.text('BBB'));
    await t.pumpAndSettle();
    expect(opened, isEmpty); // the first tap only opens the details
    for (final s in [
      'Quantity',
      'Avg. price',
      'Last price',
      'Total P&L',
      'Weight',
    ]) {
      expect(find.text(s), findsOneWidget);
    }
    expect(
      find.text('Invested'),
      findsNWidgets(2),
    ); // the summary's and the row's
    await t.tap(find.text('Open stock'));
    await t.pumpAndSettle();
    expect(opened, ['BBB']);
  });

  testWidgets(
    'the period chips change the figures: 1W and 1M come from the trend, Overall from the return',
    (t) async {
      // 22 closes: 100 a month ago, 110 a week ago, 121 now
      final trend = <num>[
        for (var i = 0; i < 22; i++)
          i == 0
              ? 100
              : i == 16
              ? 110
              : i == 21
              ? 121
              : 105,
      ];
      await _open(t, [_h('AAA', value: 3000, pct: 0.01, trend: trend)]);
      expect(find.text('▲ +1.00%'), findsOneWidget); // Today
      await t.tap(find.text('1W'));
      await t.pumpAndSettle();
      expect(find.text('▲ +10.00%'), findsOneWidget); // 121 against 110
      await t.tap(find.text('1M'));
      await t.pumpAndSettle();
      expect(find.text('▲ +21.00%'), findsOneWidget); // 121 against 100
      await t.tap(find.text('Overall'));
      await t.pumpAndSettle();
      expect(
        find.text('▲ +10.00%'),
        findsOneWidget,
      ); // sampleHolding's pl_pct is 0.1
      expect(find.text('Value / Overall'), findsOneWidget);
    },
  );

  testWidgets('a period the data does not reach says Not available, never 0%', (
    t,
  ) async {
    await _open(t, [
      _h('AAA', value: 3000, pct: 0.01),
    ]); // a 5-point trend: no month
    await t.tap(find.text('1M'));
    await t.pumpAndSettle();
    expect(find.text('Not available'), findsWidgets);
    expect(find.textContaining('0.00%'), findsNothing);
  });

  testWidgets('the eye hides every amount and keeps the percentages', (
    t,
  ) async {
    await _open(t, [_h('AAA', value: 3000, pct: 0.01)]);
    expect(find.text('₹3,000'), findsWidgets);
    await t.tap(find.byTooltip('Hide amounts'));
    await t.pumpAndSettle();
    expect(find.text('₹3,000'), findsNothing);
    expect(find.text('₹900'), findsNothing); // invested
    expect(find.text('••••••'), findsWidgets);
    expect(find.text('▲ +1.00%'), findsWidgets);
    await t.tap(find.text('AAA'));
    await t.pumpAndSettle();
    expect(find.text('₹900'), findsNothing); // the opened details hide them too
    await t.tap(find.byTooltip('Show amounts'));
    await t.pumpAndSettle();
    expect(find.text('₹3,000'), findsWidgets);
  });

  testWidgets(
    'search narrows the rows by symbol or name, and says so when none match',
    (t) async {
      await _open(t, [
        _h('AAA', value: 3000, pct: 0.01),
        _h('BBB', value: 2000, pct: 0.02),
      ]);
      await t.enterText(find.byType(TextField), 'bb');
      await t.pumpAndSettle();
      expect(find.text('AAA'), findsNothing);
      expect(find.text('BBB'), findsOneWidget);
      await t.enterText(find.byType(TextField), 'zzz');
      await t.pumpAndSettle();
      expect(find.text('No holding matches "zzz".'), findsOneWidget);
    },
  );

  testWidgets('the grid toggle shows the holdings as cards and back', (
    t,
  ) async {
    final opened = await _open(t, [
      _h('AAA', value: 3000, pct: 0.01),
      _h('BBB', value: 2000, pct: 0.02),
    ]);
    expect(find.text('Stock'), findsOneWidget); // the table header
    await t.tap(find.byTooltip('Grid view'));
    await t.pumpAndSettle();
    expect(find.text('Stock'), findsNothing);
    expect(find.text('AAA'), findsOneWidget);
    await t.tap(find.text('BBB'));
    await t.pumpAndSettle();
    expect(opened, ['BBB']); // a card opens the share straight away
    expect(find.byTooltip('List view'), findsOneWidget);
  });

  testWidgets('the summary collapses to just the value', (t) async {
    await _open(t, [_h('AAA', value: 3000, pct: 0.01)]);
    expect(find.text('Invested'), findsOneWidget);
    await t.tap(find.byTooltip('Collapse summary'));
    await t.pumpAndSettle();
    expect(find.text('Invested'), findsNothing);
    expect(find.text('₹3,000'), findsWidgets);
    await t.tap(find.byTooltip('Expand summary'));
    await t.pumpAndSettle();
    expect(find.text('Invested'), findsOneWidget);
  });

  group('Analytics', () {
    List<num> trend(num start, num step, num wobble) => [
      for (var i = 0; i < 15; i++)
        start + step * i + (i % 3 == 0 ? wobble : -wobble),
    ];
    final rows = [
      _h('AAA', value: 3000, pct: 0.02, trend: trend(100, 1, 2)),
      _h('BBB', value: 1000, pct: -0.01, trend: trend(50, 2, 1)),
      _h('CCC', value: 500, pct: 0.00, trend: trend(80, -1, 3)),
    ];
    Map<String, dynamic> history(int months) => {
      'points': [
        for (var m = 0; m < months; m++)
          for (final d in [10, 28])
            {
              'date': '2026-${(m + 1).toString().padLeft(2, '0')}-$d',
              'value': 100000 + m * 5000 + (d == 28 ? 2000 : 0),
              'cash': 0,
            },
      ],
    };

    Future<AppServices> open(
      WidgetTester t, {
      bool hist = true,
      List<Map<String, dynamic>>? r,
    }) async {
      final routes = standardRoutes();
      if (hist) {
        routes['/v1/history?range=1m'] = (200, history(2));
        routes['/v1/history?range=all'] = (200, history(5));
      }
      final sv = FakeServer(routes).services();
      setScreen(t, const Size(390, 900));
      await t.pumpWidget(
        wrap(
          HoldingsPage(holdings: r ?? rows, onOpenStock: (_) {}),
          services: sv,
          overlay: true,
          size: const Size(390, 900),
        ),
      );
      await t.pumpAndSettle();
      await t.tap(find.text('Analytics'));
      await t.pumpAndSettle();
      return sv;
    }

    Future<void> view(WidgetTester t, String name) async {
      await t.tap(find.text(name));
      await t.pumpAndSettle();
    }

    testWidgets('has the four views, and Performance is the first', (t) async {
      await open(t);
      for (final n in ['Performance', 'Allocation', 'Risk', 'Returns']) {
        expect(find.text(n), findsOneWidget);
      }
      expect(find.text('Portfolio value'), findsOneWidget);
      expect(t.takeException(), isNull);
    });

    testWidgets(
      'Performance: the value chart and change, month tiles, and who made the money',
      (t) async {
        await open(t);
        expect(find.text('Change in value over the period'), findsOneWidget);
        expect(
          find.textContaining('no NIFTY 50 line'),
          findsOneWidget,
        ); // said plainly, never faked
        expect(find.text('Month by month'), findsOneWidget);
        expect(find.text('Feb 26'), findsOneWidget);
        expect(find.text('Who made the money'), findsOneWidget);
        expect(find.text('AAA'), findsWidgets); // a row in "Who made the money", and the pills under "Best and weakest"
        expect(find.text('Best today'), findsOneWidget);
        expect(
          find.text('▲ +2.00%'),
          findsWidgets,
        ); // best today: the share in a pill, then its change
        expect(t.takeException(), isNull);
      },
    );

    testWidgets(
      'Performance with no history says so instead of drawing a chart',
      (t) async {
        await open(t, hist: false);
        expect(find.text('Not enough history yet.'), findsOneWidget);
        expect(
          find.text('Not enough history yet: it needs at least two months.'),
          findsOneWidget,
        );
        expect(t.takeException(), isNull);
      },
    );

    testWidgets('the eye hides profit amounts in Analytics too', (t) async {
      final sv = await open(t);
      expect(sv, isNotNull);
      await t.tap(find.byTooltip('Hide amounts'));
      await t.pumpAndSettle();
      expect(find.text('▲ +₹100'), findsNothing);
      expect(find.text('••••••'), findsWidgets);
    });

    testWidgets('Allocation: shares, put-in versus now, concentration', (
      t,
    ) async {
      await open(t);
      await view(t, 'Allocation');
      expect(find.text('Put in versus now'), findsOneWidget);
      expect(find.text('66.7%'), findsOneWidget); // AAA: 3000 of 4500
      expect(find.text('AAA · 66.7%'), findsOneWidget);
      expect(find.text('Top 3 holdings'), findsOneWidget);
      expect(find.text('Behaves like'), findsOneWidget);
      expect(find.textContaining('Sector and company-size'), findsOneWidget);
    });

    testWidgets('Put in versus now: the same holdings on both sides', (
      t,
    ) async {
      await open(
        t,
        r: [
          _h('AAA', value: 3000, pct: 0.01), // 10 at 90 each: 900 in
          _h('BBB', value: 1000, pct: 0.01),
          {
            ..._h('NOPRICE', value: null),
            'qty': 1000,
            'avg_price': 90,
          }, // 90,000 in, and in neither side
        ],
      );
      await view(t, 'Allocation');
      final card = find
          .ancestor(
            of: find.text('Put in versus now'),
            matching: find.byType(Glass),
          )
          .first;
      Finder inCard(String s) =>
          find.descendant(of: card, matching: find.textContaining(s));
      expect(inCard('50'), findsNWidgets(2)); // half each of what went in
      expect(inCard('75'), findsOneWidget);
      expect(inCard('25'), findsOneWidget);
      expect(
        inCard('Holdings with no price now are in neither'),
        findsOneWidget,
      );
    });

    testWidgets(
      'Risk: volatility, the what-if slider, correlation and risk shares',
      (t) async {
        await open(t);
        await view(t, 'Risk');
        expect(find.text('Volatility (a year)'), findsOneWidget);
        expect(find.text('What if'), findsOneWidget);
        expect(find.byType(Slider), findsOneWidget);
        // top 3 is every holding here, so -10% on them is -10% on the portfolio
        expect(find.text('▼ −10.00%'), findsWidgets);
        expect(find.textContaining('not a forecast'), findsWidgets);
        expect(find.text('What moves together'), findsOneWidget);
        expect(
          find.text('1.00'),
          findsAtLeastNWidgets(3),
        ); // the diagonal, and any pair that moves in step
        expect(find.text('Where the swings come from'), findsOneWidget);
        expect(t.takeException(), isNull);
      },
    );

    testWidgets('the what-if choices and slider change the impact', (t) async {
      await open(t);
      await view(t, 'Risk');
      await t.tap(find.text('Largest'));
      await t.pumpAndSettle();
      // largest is AAA at 66.7%: -10% gives about -6.67%
      expect(find.text('▼ −6.67%'), findsWidgets);
      // the slider sits below the fold: scroll the list up first
      await t.drag(find.byType(ListView).first, const Offset(0, -600));
      await t.pumpAndSettle();
      await t.drag(
        find.byType(Slider),
        const Offset(300, 0),
      ); // to the far right: +30%
      await t.pumpAndSettle();
      expect(find.text('▲ +20.00%'), findsWidgets); // 66.7% x +30%
    });

    testWidgets('Risk with no price history says so', (t) async {
      await open(t, r: [_h('AAA', value: 3000, pct: 0.01)]); // a 5-point trend
      await view(t, 'Risk');
      expect(
        find.text('Not enough price history to estimate this yet.'),
        findsOneWidget,
      );
      expect(
        find.text('Not enough price history to compare holdings yet.'),
        findsOneWidget,
      );
      expect(t.takeException(), isNull);
    });

    group('Returns', () {
      Map<String, dynamic> report({
        String to = '2026-12-10',
        Object? missing,
      }) => {
        'pnl': {
          'from': '2026-04-01',
          'to': to,
          'realised': 5000.0,
          'unrealised': -1500.0,
          'charges_total': 200.0,
          'charges': [
            {'name': 'STT', 'amount': 200.0},
          ],
          'split': [
            {'name': 'Over a year', 'pnl': 5000.0, 'lots': 3},
            {'name': 'Intraday', 'pnl': 0.0, 'lots': 0},
          ],
          'gaps': missing == null
              ? []
              : [
                  {'from': '2025-04-01', 'to': '2025-05-31'},
                ],
          'sales_missing_before': missing,
        },
        'xirr': {
          'xirr': 0.051,
          'from': '2023-02-06',
          'to': to,
          'with_dividends': false,
          'benchmarks': [
            {'label': 'Nifty 50', 'xirr': 0.062, 'gap': -0.011},
          ],
        },
        'dividends': null,
        'skipped': ['Nifty Midcap 150'],
      };
      Future<void> show(WidgetTester t, Map<String, dynamic>? insights) async {
        setScreen(t, const Size(390, 2600));
        await t.pumpWidget(
          wrap(
            HoldingsPage(
              holdings: [_h('AAA', value: 3000, pct: 0.01)],
              insights: insights,
              onOpenStock: (_) {},
            ),
            services: FakeServer(standardRoutes()).services(),
            overlay: true,
            size: const Size(390, 2600),
          ),
        );
        await t.pumpAndSettle();
        await t.tap(find.text('Analytics'));
        await t.pumpAndSettle();
        await view(t, 'Returns');
      }

      testWidgets(
        'shows the return beside the index, and profit less the charges',
        (t) async {
          await show(t, {'returns': report()});
          expect(find.text('▲ +5.10%'), findsOneWidget);
          expect(find.text('▲ +6.20%'), findsOneWidget);
          expect(find.text('▲ +₹4,800'), findsOneWidget); // 5,000 less 200
          expect(
            find.text('▲ +₹3,300'),
            findsOneWidget,
          ); // and less the 1,500 lost on what is held
          expect(find.text('Sold after over a year (3)'), findsOneWidget);
          expect(find.textContaining('Sold the same day'), findsNothing);
          expect(
            find.textContaining('Your dividends are not counted'),
            findsOneWidget,
          );
          expect(find.textContaining('Nifty Midcap 150'), findsOneWidget);
          expect(find.textContaining('Dividend Report (PDF)'), findsOneWidget);
          expect(find.textContaining('Not your full return'), findsNothing);
          expect(find.textContaining('days ago'), findsNothing);
          expect(t.takeException(), isNull);
        },
      );

      testWidgets(
        'says when earlier sales, a gap or a recent report is missing',
        (t) async {
          await show(t, {
            'returns': report(to: '2026-10-01', missing: '2026-04-01'),
          });
          expect(
            find.textContaining(
              'Not your full return: the reports start on 1 Apr 2026',
            ),
            findsOneWidget,
          );
          expect(
            find.textContaining('No report covers 1 Apr 2025 to 31 May 2025'),
            findsOneWidget,
          );
          expect(find.textContaining('74 days ago'), findsOneWidget);
        },
      );

      testWidgets('tells an old server, no report and no answer apart', (
        t,
      ) async {
        await show(t, {'nifty': []});
        expect(
          find.textContaining('needs the update that adds it'),
          findsOneWidget,
        );
        await t.pumpWidget(const SizedBox());
        await show(t, {'returns': null});
        expect(
          find.textContaining('No Groww report has been read yet'),
          findsOneWidget,
        );
        await t.pumpWidget(const SizedBox());
        await show(t, null);
        expect(find.textContaining('has not answered'), findsOneWidget);
      });
    });

    testWidgets('it fits at 360 wide with the text size turned right up', (
      t,
    ) async {
      final sv = FakeServer(standardRoutes()).services();
      setScreen(t, const Size(360, 800));
      await t.pumpWidget(
        wrap(
          MediaQuery(
            data: const MediaQueryData(
              size: Size(360, 800),
              textScaler: TextScaler.linear(1.8),
            ),
            child: HoldingsPage(holdings: rows, onOpenStock: (_) {}),
          ),
          services: sv,
          overlay: true,
          size: const Size(360, 800),
        ),
      );
      await t.pumpAndSettle();
      await t.tap(find.text('Analytics'));
      await t.pumpAndSettle();
      for (final n in ['Allocation', 'Risk', 'Returns', 'Performance']) {
        await t.tap(find.text(n).first);
        await t.pumpAndSettle();
        expect(t.takeException(), isNull, reason: n);
      }
    });
  });

  testWidgets(
    'AI Insights lists Claude\'s calls on shares you hold, and only those',
    (t) async {
      Map<String, dynamic> rec(String s, {bool dismissed = false}) => {
        'index': 0,
        'symbol': s,
        'action': 'buy',
        'summary': 'Reason for $s',
        'at': istStamp(const Duration(hours: 1)),
        'checks': [],
        'order_state': null,
        'dismissed': dismissed,
      };
      setScreen(t, const Size(390, 2600));
      await t.pumpWidget(
        wrap(
          HoldingsPage(
            holdings: [_h('AAA', value: 3000, pct: 0.01)],
            recs: [rec('AAA'), rec('NOTMINE'), rec('AAA', dismissed: true)],
            onOpenStock: (_) {},
          ),
          overlay: true,
          size: const Size(390, 2600),
        ),
      );
      await t.pumpAndSettle();
      await t.tap(find.text('AI Insights'));
      await t.pumpAndSettle();
      expect(find.text('Reason for AAA'), findsOneWidget);
      expect(find.text('Reason for NOTMINE'), findsNothing);
      expect(find.text('Read only · No orders placed here'), findsOneWidget);
    },
  );

  testWidgets(
    'pushed from Home, where the app\'s services are not above it: AI Insights draws and Stop opens',
    (t) async {
      Map<String, dynamic> rec(String s) => {
        'index': 0,
        'symbol': s,
        'action': 'buy',
        'summary': 'Reason for $s',
        'at': istStamp(const Duration(hours: 1)),
        'checks': [],
        'order_state': null,
        'dismissed': false,
      };
      final sv = FakeServer(
        standardRoutes(
          portfolio: samplePortfolio(holdings: [sampleHolding('AAA')]),
          ideas: sampleIdeas(recs: [rec('AAA')]),
        ),
      ).services();
      setScreen(t, const Size(390, 900));
      sv.portfolio.load();
      sv.ideas.load();
      // like the real app: the services live inside `home`, below the Navigator
      await t.pumpWidget(
        MaterialApp(
          theme: buildTheme(),
          home: ServicesScope(
            services: sv,
            child: Scaffold(body: HomeScreen(onOpenStock: (_) {})),
          ),
        ),
      );
      await t.pumpAndSettle();
      await t.ensureVisible(find.text('Today at a glance'));
      await t.pumpAndSettle();
      await t.tap(find.text('Today at a glance'));
      await t.pumpAndSettle();
      expect(find.text('Holdings (1)'), findsOneWidget);
      await t.tap(find.text('AI Insights'));
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
      expect(find.text('Reason for AAA'), findsOneWidget);
      await t.tap(find.text('Stop'));
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
      expect(find.text(stopLines.first), findsOneWidget);
    },
  );

  testWidgets('AI insights on a row jumps to that tab', (t) async {
    await _open(t, [_h('AAA', value: 3000, pct: 0.01)]);
    await t.tap(find.text('AAA'));
    await t.pumpAndSettle();
    await t.tap(find.text('AI insights'));
    await t.pumpAndSettle();
    expect(find.text('Portfolio briefing'), findsOneWidget);
  });

  group('AI Insights', () {
    Map<String, dynamic> rec(String s, {String action = 'buy', List? checks}) =>
        {
          'index': 0,
          'symbol': s,
          'action': action,
          'summary': 'Reason for $s',
          'at': istStamp(const Duration(hours: 1)),
          'checks': checks ?? [],
          'order_state': null,
          'dismissed': false,
        };
    List<num> trend(num start, num step) => [
      for (var i = 0; i < 15; i++) start + step * i + (i % 3 == 0 ? 2 : -2),
    ];
    final rows = [
      _h('AAA', value: 5000, pct: 0.03, trend: trend(100, 1)),
      _h('BBB', value: 3000, pct: -0.04, trend: trend(50, 2)),
      _h('CCC', value: 1500, pct: 0.01, trend: trend(80, -1)),
      _h('DDD', value: 500, pct: 0.0, trend: trend(20, 1)),
    ];

    Future<void> open(
      WidgetTester t, {
      List<Map<String, dynamic>> recs = const [],
      List<Map<String, dynamic>> deals = const [],
      List<Map<String, dynamic>>? r,
    }) async {
      setScreen(t, const Size(390, 2600));
      await t.pumpWidget(
        wrap(
          HoldingsPage(
            holdings: r ?? rows,
            recs: recs,
            deals: deals,
            onOpenStock: (_) {},
          ),
          overlay: true,
          size: const Size(390, 2600),
        ),
      );
      await t.pumpAndSettle();
      await t.tap(find.text('AI Insights'));
      await t.pumpAndSettle();
    }

    testWidgets('with no recommendation the page still says something useful', (
      t,
    ) async {
      await open(t);
      expect(find.text('Portfolio briefing'), findsOneWidget);
      expect(
        find.textContaining('Your top 3 holdings make up 95.0%'),
        findsOneWidget,
      ); // 9500 of 10000: 95%
      expect(find.text('AAA · 50.0%'), findsOneWidget);
      expect(find.text('No new recommendations'), findsOneWidget);
      // the day's change is said once ("down 0.49%"), not twice
      expect(
        find.byWidgetPredicate(
          (w) => w is Text && RegExp(r'(\d+\.\d+%) \1').hasMatch(w.data ?? ''),
        ),
        findsNothing,
      );
      expect(find.textContaining('together '), findsOneWidget);
      expect(
        find.textContaining('not Claude'),
        findsOneWidget,
      ); // the briefing says what it is
      expect(find.text("Today's movers"), findsOneWidget);
      expect(find.text('Biggest gain'), findsOneWidget);
      expect(find.text('Biggest drop'), findsOneWidget);
      expect(find.text('Holding insights'), findsOneWidget);
      expect(find.text('Read only · No orders placed here'), findsOneWidget);
      expect(t.takeException(), isNull);
    });

    testWidgets('movers are the best and worst day, and open that share', (
      t,
    ) async {
      final opened = <String>[];
      setScreen(t, const Size(390, 2600));
      await t.pumpWidget(
        wrap(
          HoldingsPage(holdings: rows, onOpenStock: opened.add),
          overlay: true,
          size: const Size(390, 2600),
        ),
      );
      await t.pumpAndSettle();
      await t.tap(find.text('AI Insights'));
      await t.pumpAndSettle();
      expect(find.text('▲ +3.00%'), findsWidgets);
      expect(find.text('▼ −4.00%'), findsWidgets);
      await t.tap(find.text('Biggest drop'));
      await t.pumpAndSettle();
      expect(opened, ['BBB']);
    });

    testWidgets(
      'holding insights show the top three, View all shows the rest, and a row opens out',
      (t) async {
        await open(t);
        expect(find.text('View all 4'), findsOneWidget);
        expect(find.text('DDD'), findsNothing);
        await t.tap(find.text('View all 4'));
        await t.pumpAndSettle();
        expect(find.text('DDD'), findsOneWidget);
        expect(find.text('Show fewer'), findsOneWidget);
        await t.tap(find.text('AAA').last);
        await t.pumpAndSettle();
        expect(
          find.text(
            'Claude has no call on this share. The figures below come from its recent prices.',
          ),
          findsOneWidget,
        );
        expect(find.text('Below its recent high'), findsOneWidget);
        expect(find.text('Open stock'), findsOneWidget);
      },
    );

    testWidgets(
      'a call on a held share shows in the list, the briefing and the opened row; one on another share does not',
      (t) async {
        await open(
          t,
          recs: [
            rec(
              'AAA',
              checks: [
                {'name': 'liquidity', 'ok': true, 'text': 'fine'},
                {'name': 'size', 'ok': false, 'text': 'Too big for the budget'},
              ],
            ),
            rec('ZZZ'),
          ],
        );
        expect(find.text('Reason for AAA'), findsOneWidget);
        expect(find.text('Reason for ZZZ'), findsNothing);
        expect(find.text('1 recommendation on your holdings'), findsOneWidget);
        await t.tap(find.text('AAA').last); // the row in Holding insights
        await t.pumpAndSettle();
        expect(
          find.textContaining('Checks: Too big for the budget.'),
          findsOneWidget,
        );
      },
    );

    testWidgets('a call only on other shares is counted, not shown', (t) async {
      await open(t, recs: [rec('ZZZ')]);
      expect(
        find.text('None on your holdings · 1 on other shares'),
        findsOneWidget,
      );
      expect(find.text('Reason for ZZZ'), findsNothing);
    });

    testWidgets('deals on held shares are listed; deals on others are not', (
      t,
    ) async {
      await open(
        t,
        deals: [
          sampleDeal(ticker: 'BBB'),
          sampleDeal(ticker: 'NOPE'),
        ],
      );
      expect(find.text('Smart money on your holdings'), findsOneWidget);
      expect(
        find.textContaining('BBB · Purchase · 100000 shares'),
        findsOneWidget,
      );
      expect(find.textContaining('NOPE'), findsNothing);
      expect(
        find.text('1 disclosed deal involves your shares (below).'),
        findsOneWidget,
      );
    });

    testWidgets(
      'the email\'s summary is shown as written, saying who wrote it and for which email',
      (t) async {
        setScreen(t, const Size(390, 2600));
        await t.pumpWidget(
          wrap(
            HoldingsPage(
              holdings: rows,
              brief: const {
                'kind': 'morning',
                'day': '2026-12-22',
                'writer': 'claude',
                'summary':
                    'Your portfolio closed lower. Coal India held up best.',
              },
              onOpenStock: (_) {},
            ),
            overlay: true,
            size: const Size(390, 2600),
          ),
        );
        await t.pumpAndSettle();
        await t.tap(find.text('AI Insights'));
        await t.pumpAndSettle();
        expect(find.text('From your morning email'), findsOneWidget);
        expect(find.text('Written by Claude · 22 Dec'), findsOneWidget);
        expect(
          find.text('Your portfolio closed lower. Coal India held up best.'),
          findsOneWidget,
        );
        expect(find.textContaining('not live'), findsOneWidget);
        // the on-device briefing is still there, still saying it is not Claude's
        expect(find.text('Portfolio briefing'), findsOneWidget);
        expect(find.textContaining('not Claude'), findsOneWidget);
      },
    );

    testWidgets(
      'a summary the rules wrote is not passed off as Claude\'s, and no summary shows no card',
      (t) async {
        setScreen(t, const Size(390, 2600));
        Future<void> show(Map<String, dynamic>? brief) async {
          await t.pumpWidget(const SizedBox());
          await t.pumpWidget(
            wrap(
              HoldingsPage(holdings: rows, brief: brief, onOpenStock: (_) {}),
              overlay: true,
              size: const Size(390, 2600),
            ),
          );
          await t.pumpAndSettle();
          await t.tap(find.text('AI Insights'));
          await t.pumpAndSettle();
        }

        await show({
          'kind': 'evening',
          'day': '2026-12-22',
          'writer': 'rules',
          'summary': 'Words.',
        });
        expect(find.text('From your evening email'), findsOneWidget);
        expect(
          find.text('Written by the server\'s rules · 22 Dec'),
          findsOneWidget,
        );
        expect(find.textContaining('Written by Claude'), findsNothing);
        await show(null);
        expect(find.textContaining('From your'), findsNothing);
        await show({'kind': 'morning', 'writer': 'claude', 'summary': null});
        expect(find.textContaining('From your'), findsNothing);
      },
    );

    testWidgets('Sources explains where each part comes from', (t) async {
      await open(t);
      await t.tap(find.text('Sources'));
      await t.pumpAndSettle();
      expect(find.text('Where this comes from'), findsOneWidget);
      expect(find.textContaining('not written by Claude'), findsOneWidget);
    });

    testWidgets('no holdings: still a page, with no crash', (t) async {
      await open(t, r: const []);
      expect(find.text('No holding has a value yet.'), findsOneWidget);
      expect(find.text('No holdings to show.'), findsOneWidget);
      expect(t.takeException(), isNull);
    });

    testWidgets('it fits at 360 wide with the text size turned right up', (
      t,
    ) async {
      setScreen(t, const Size(360, 2600));
      await t.pumpWidget(
        wrap(
          MediaQuery(
            data: const MediaQueryData(
              size: Size(360, 2600),
              textScaler: TextScaler.linear(1.8),
            ),
            child: HoldingsPage(
              holdings: rows,
              recs: [rec('AAA')],
              deals: [sampleDeal(ticker: 'AAA')],
              onOpenStock: (_) {},
            ),
          ),
          overlay: true,
          size: const Size(360, 2600),
        ),
      );
      await t.pumpAndSettle();
      await t.tap(find.text('AI Insights'));
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
    });
  });

  testWidgets('a holding with nothing known still draws, and says so', (
    t,
  ) async {
    await _open(t, [
      {'symbol': 'ZZZ'},
      {'name': 'no symbol at all'},
    ]);
    expect(find.text('ZZZ'), findsOneWidget);
    expect(find.text('Not available'), findsWidgets);
    expect(find.text('₹0'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('no holdings says so instead of showing an empty page', (
    t,
  ) async {
    await _open(t, const []);
    expect(find.text('Holdings (0)'), findsOneWidget);
    expect(find.text('No holdings to show.'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets(
    'a 20-letter symbol, a 40-letter name and a ₹10,00,00,00,000 value fit at 360 wide',
    (t) async {
      await _open(t, [
        sampleHolding(
          'A' * 20,
          name: 'N' * 40,
          value: 10000000000,
          price: 10000000000,
        ),
      ], size: const Size(360, 2600));
      expect(t.takeException(), isNull);
      expect(find.text('₹10,00,00,00,000'), findsWidgets);
    },
  );

  testWidgets(
    'with the phone\'s text size turned right up it still fits at 360 wide',
    (t) async {
      final opened = <String>[];
      final sv = FakeServer(standardRoutes()).services();
      setScreen(t, const Size(360, 2600));
      await t.pumpWidget(
        wrap(
          MediaQuery(
            data: const MediaQueryData(
              size: Size(360, 800),
              textScaler: TextScaler.linear(1.8),
            ),
            child: HoldingsPage(
              holdings: [
                _h('AAA', value: 3000, pct: -0.0105),
                sampleHolding('B' * 14, name: 'N' * 30, value: 10000000000),
                {'symbol': 'ZZZ'}, // nothing known: "Not available" at 1.8x
              ],
              onOpenStock: opened.add,
            ),
          ),
          services: sv,
          overlay: true,
          size: const Size(360, 2600),
        ),
      );
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
      // the summary is taller at this size, so the last row is below the fold: scroll to it
      await t.scrollUntilVisible(
        find.text('ZZZ'),
        200,
        scrollable: find.byType(Scrollable).last,
      );
      expect(find.text('ZZZ'), findsOneWidget);
      expect(find.text('Not available'), findsWidgets);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets(
    'rows ease in one by one, and appear at once with reduced effects',
    (t) async {
      final rows = [
        _h('AAA', value: 3000, pct: 0.01),
        _h('BBB', value: 2000, pct: 0.02),
      ];
      double opacityOf(int i) => t
          .widget<FadeTransition>(
            find
                .descendant(
                  of: find.byType(Entrance).at(i),
                  matching: find.byType(FadeTransition),
                )
                .first,
          )
          .opacity
          .value;

      await _open(t, rows, settle: false);
      expect(opacityOf(1), lessThan(1)); // the second row has not arrived yet
      await t.pumpAndSettle();
      expect(opacityOf(0), 1);
      expect(opacityOf(1), 1);

      await t.pumpWidget(const SizedBox());
      await _open(t, rows, reduceEffects: true, settle: false);
      expect(opacityOf(0), 1);
      expect(opacityOf(1), 1);
    },
  );
  testWidgets(
    'the feed\'s read-only parts show: sectors, index line, mood, news, stops, screen and track record',
    (t) async {
      const size = Size(390, 5200);
      setScreen(t, size);
      final points = {
        'points': [
          for (final (d, v) in [
            ('2026-01-10', 100000),
            ('2026-01-28', 104000),
            ('2026-02-10', 110000),
          ])
            {'date': d, 'value': v, 'cash': 0},
        ],
      };
      final routes = standardRoutes()
        ..['/v1/history?range=1m'] = (200, points)
        ..['/v1/history?range=all'] = (200, points);
      final sv = FakeServer(routes).services();
      final opened = <String>[];
      final feed = <String, dynamic>{
        'nifty': [
          {'date': '2026-01-09', 'close': 20000.0},
          {'date': '2026-01-28', 'close': 20400.0},
          {'date': '2026-02-10', 'close': 21000.0},
        ],
        'analysis': {
          'sector': [
            {'name': 'Metals', 'count': 2, 'share_current': 0.7},
            {'name': 'Banks', 'count': 1, 'share_current': 0.3},
          ],
          'cap': [
            {'name': 'Large cap', 'count': 3, 'share_current': 1.0},
          ],
        },
        'stops': [
          {'symbol': 'SAMPLEA', 'qty': 7, 'trigger': 91.5, 'status': 'ACTIVE'},
        ],
        'track_record': {
          'recommendations': 12,
          'pending': 2,
          'benchmark': 'own index fund',
          'by_action': {
            'buy': {
              '20': {'n': 7, 'mean_excess': 0.021},
            },
          },
        },
      };
      final brief = <String, dynamic>{
        'morning': {
          'day': '2026-12-12',
          'mood': {
            'regime': 'risk_off',
            'summary': 'Nifty is below its average.',
            'no_new_buys': true,
          },
          'screen': {
            'universe': 'NIFTY500',
            'wait': true,
            'ideas': [
              {
                'symbol': 'SCREENA',
                'price': 101.0,
                'stop': 95.0,
                'rank': 1,
                'ret_6m_pct': 31.2,
              },
            ],
          },
          'watch': [
            {
              'symbol': 'WATCHB',
              'reasons': ['below its stop'],
              'loss_pct': -12.5,
            },
          ],
        },
        'evening': {
          'day': '2026-12-11',
          'news': [
            {
              'symbol': 'SAMPLEA',
              'title': 'Wins a large order',
              'sentiment': 'positive',
              'source': 'Wire',
            },
          ],
        },
      };
      await t.pumpWidget(
        wrap(
          HoldingsPage(
            holdings: [
              _h('AAA', value: 3000, pct: 0.01),
              _h('BBB', value: 1000, pct: -0.02),
            ],
            onOpenStock: opened.add,
            brief: brief,
            insights: feed,
            initialTab: 2,
          ),
          services: sv,
          overlay: true,
          size: size,
        ),
      );
      await t.pumpAndSettle();
      for (final text in [
        'Market mood',
        'Risk off',
        'Holdings to watch',
        'News on your holdings',
        'Positive',
        'Stops at Groww',
        'Screener',
        '1. SCREENA',
        'Claude\'s track record',
        'Buy calls, 20 days on',
      ]) {
        expect(find.text(text), findsOneWidget, reason: text);
      }
      expect(find.textContaining('Trigger'), findsOneWidget);
      expect(
        find.byType(FilledButton),
        findsNothing,
      ); // look only: nothing to press that acts
      await t.tap(find.text('1. SCREENA'));
      expect(opened, ['SCREENA']);
      expect(t.takeException(), isNull);

      await t.tap(find.text('Analytics'));
      await t.pumpAndSettle();
      expect(find.text('Portfolio vs NIFTY 50'), findsOneWidget);
      expect(
        find.textContaining(RegExp(r'NIFTY 50 over the same days: .*\+5\.00%')),
        findsOneWidget,
      ); // 20000 to 21000
      await t.tap(find.text('Allocation').first);
      await t.pumpAndSettle();
      expect(find.text('By sector'), findsOneWidget);
      expect(find.text('Metals (2)'), findsOneWidget);
      expect(find.text('By company size'), findsOneWidget);
      expect(t.takeException(), isNull);
    },
  );
}
