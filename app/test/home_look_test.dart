import 'package:app/home/holdings_math.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/data/services.dart';
import 'package:app/home/home_screen.dart';
import 'package:app/shell/shell_nav.dart';
import 'package:app/widgets/performance_chart.dart';

import 'fakes.dart';
import 'helpers.dart';

Map<String, dynamic> _history(int n) => {
  'points': [
    for (var i = 0; i < n; i++)
      {
        'date': '2026-10-${(i + 1).toString().padLeft(2, '0')}',
        'value': 1000.0 + i * 50,
        'cash': 10,
      },
  ],
};

Map<String, dynamic> _h(String s, num pct, {num value = 1000}) =>
    sampleHolding(s, value: value)..['day_change_pct'] = pct;

Future<({FakeServer srv, AppServices sv, List<String> opened})> _open(
  WidgetTester t, {
  void Function(int, [int?])? onSelect,
  // tall, because the Home list builds lazily and the lower sections must exist to be found
  Size size = const Size(390, 2400),
  Map<String, (int, Object)>? routes,
}) async {
  final srv = FakeServer(routes ?? standardRoutes());
  final sv = srv.services();
  final opened = <String>[];
  setScreen(t, size);
  Widget home = HomeScreen(onOpenStock: opened.add);
  if (onSelect != null) home = ShellNavScope(select: onSelect, child: home);
  await t.pumpWidget(wrap(home, services: sv, overlay: true, size: size));
  await sv.loadAll();
  await t.pumpAndSettle();
  return (srv: srv, sv: sv, opened: opened);
}

/// The chart's read-out while a finger is on it: "₹1,250 · 6 Oct" (other lines on the card also contain " · ").
final _tip = RegExp(r'₹[\d,]+ · \d+ Oct');

void main() {
  group('the portfolio card', () {
    testWidgets('the eye hides every amount and shows them again', (t) async {
      await _open(t);
      expect(find.text('₹12,48,300'), findsOneWidget);
      await t.tap(find.bySemanticsLabel('Hide amounts'));
      await t.pumpAndSettle();
      expect(find.text('₹12,48,300'), findsNothing);
      expect(find.text('₹10,00,000'), findsNothing); // invested
      expect(find.text('••••••'), findsWidgets);
      expect(find.bySemanticsLabel('Show amounts'), findsOneWidget);
      await t.tap(find.bySemanticsLabel('Show amounts'));
      await t.pumpAndSettle();
      expect(find.text('₹12,48,300'), findsOneWidget);
      expect(t.takeException(), isNull);
    });

    testWidgets('the graph shows the money invested as a second line', (
      t,
    ) async {
      final h = _history(10);
      final points = (h['points'] as List).cast<Map<String, dynamic>>();
      for (final i in [2, 5, 9]) {
        points[i]['invested'] = 1200;
      }
      await _open(
        t,
        routes: standardRoutes()..['/v1/history?range=1m'] = (200, h),
      );
      final chart = t.widget<PerformanceChart>(find.byType(PerformanceChart));
      expect(chart.compare!.nonNulls, [1200, 1200, 1200]);
      expect(chart.compare![3], isNull); // a day not saved is not filled in
      expect(find.textContaining('Dashed line: money invested'), findsOne);
      final box = t.getRect(find.byType(PerformanceChart));
      final g = await t.startGesture(box.centerRight - const Offset(2, 0));
      await t.pump(const Duration(milliseconds: 200));
      expect(find.text('₹1,450 · invested ₹1,200 · 10 Oct'), findsOne);
      await g.up();
      await t.pumpAndSettle();
    });

    testWidgets('without saved days there is no invested line', (t) async {
      await _open(
        t,
        routes: standardRoutes()
          ..['/v1/history?range=1m'] = (200, _history(10)),
      );
      expect(find.textContaining('Dashed line'), findsNothing);
    });

    testWidgets('shows invested, total return and cash', (t) async {
      await _open(t);
      expect(find.text('Invested'), findsOneWidget);
      expect(find.text('₹10,00,000'), findsOneWidget);
      expect(find.text('Total return'), findsOneWidget);
      expect(find.text('▲ +₹2,48,300'), findsOneWidget);
      expect(find.text('Cash'), findsOneWidget);
      expect(find.text('₹5,000'), findsOneWidget);
    });

    testWidgets(
      'draws the history from the server and re-reads it for a new range',
      (t) async {
        final routes = standardRoutes()
          ..['/v1/history?range=1m'] = (200, _history(10))
          ..['/v1/history'] = (200, {'points': <Object>[]});
        final r = await _open(t, routes: routes);
        expect(find.byType(PerformanceChart), findsOneWidget);
        expect(
          t.widget<PerformanceChart>(find.byType(PerformanceChart)).points,
          hasLength(10),
        );
        expect(
          find.text('Estimated from your holdings\' recent prices.'),
          findsNothing,
        );

        // one week is the change over 5 trading days: 6 closes of the same month data
        await t.tap(find.text('1W'));
        await t.pumpAndSettle();
        expect(
          t.widget<PerformanceChart>(find.byType(PerformanceChart)).points,
          hasLength(6),
        );

        // three months is asked for from the server, which has none stored here: say so instead of drawing
        final before = r.srv.hits['/v1/history'] ?? 0;
        await t.tap(find.text('3M'));
        await t.pumpAndSettle();
        expect(r.srv.hits['/v1/history'], greaterThan(before));
        expect(find.text('Not enough history yet.'), findsOneWidget);
        expect(t.takeException(), isNull);
      },
    );

    testWidgets(
      'with no stored history the month is estimated from the holdings, and says so',
      (t) async {
        await _open(t);
        expect(find.byType(PerformanceChart), findsOneWidget);
        expect(
          find.text('Estimated from your holdings\' recent prices.'),
          findsOneWidget,
        );
      },
    );

    testWidgets(
      'dragging along the chart reads off the value and date, and lets go',
      (t) async {
        final routes = standardRoutes()
          ..['/v1/history?range=1m'] = (200, _history(10));
        await _open(t, routes: routes);
        expect(find.textContaining(_tip), findsNothing);
        final g = await t.startGesture(
          t.getCenter(find.byType(PerformanceChart)),
        );
        await g.moveBy(const Offset(40, 0));
        await t.pump();
        await g.moveBy(const Offset(40, 0));
        await t.pump();
        expect(find.textContaining(_tip), findsOneWidget); // "₹1,250 · 6 Oct"
        await g.up();
        await t.pump();
        expect(find.textContaining(_tip), findsNothing);
      },
    );

    testWidgets(
      'there is no 1D button: the server has no intraday figures to draw',
      (t) async {
        await _open(t);
        expect(find.text('1D'), findsNothing);
        for (final r in ['1W', '1M', '3M', '1Y', 'All']) {
          expect(find.text(r), findsOneWidget, reason: r);
        }
      },
    );
  });

  group('the market strip', () {
    testWidgets('shows the indices when the server sends them', (t) async {
      final p = samplePortfolio()
        ..['indices'] = [
          {'name': 'NIFTY 50', 'value': 25420.35, 'change_pct': 0.0082},
          {'name': 'BANK NIFTY', 'value': 56110, 'change_pct': -0.0032},
        ];
      await _open(t, routes: standardRoutes(portfolio: p));
      expect(find.text('NIFTY 50'), findsOneWidget);
      expect(find.text('25,420'), findsOneWidget);
      expect(find.text('▲ +0.82%'), findsOneWidget);
      expect(find.text('▼ −0.32%'), findsOneWidget);
    });

    testWidgets(
      'draws nothing, and invents nothing, when the server sends none',
      (t) async {
        await _open(t);
        expect(find.text('NIFTY 50'), findsNothing);
        expect(find.text('SENSEX'), findsNothing);
      },
    );
  });

  group('ideas, summary and holdings', () {
    testWidgets(
      'the ideas row says how many and jumps to the Intelligence tab',
      (t) async {
        int? picked;
        await _open(t, onSelect: (i, [_]) => picked = i);
        expect(find.text('1 idea to review'), findsOneWidget);
        await t.tap(find.text('Review'));
        expect(picked, tabIntelligence);
      },
    );

    testWidgets(
      'outside the shell there is no Review button that would do nothing',
      (t) async {
        await _open(t);
        expect(find.text('1 idea to review'), findsOneWidget);
        expect(find.text('Review'), findsNothing);
      },
    );

    testWidgets(
      'the zero line puts what fell left and what rose right, biggest first',
      (t) async {
        final h = [
          _h('AAA', -0.01),
          _h('BBB', 0.02),
          _h('CCC', 0.005),
          _h('DDD', 0),
        ];
        final picked = <(int, int?)>[];
        final r = await _open(
          t,
          onSelect: (i, [s]) => picked.add((i, s)),
          routes: standardRoutes(portfolio: samplePortfolio(holdings: h)),
        );
        expect(find.text('2 up, 1 down, 1 unchanged'), findsOneWidget);
        double y(String s) => t.getTopLeft(find.textContaining(s).first).dy;
        double x(String s) => t.getTopLeft(find.textContaining(s).first).dx;
        expect(y('AAA'), lessThan(y('BBB')));
        expect(y('BBB'), lessThan(y('CCC')));
        expect(
          x('AAA'),
          greaterThan(x('BBB')),
        ); // names sit across from their bars
        expect(find.textContaining('DDD'), findsNothing);
        // the eye hides every rupee figure here too
        final money = RegExp(r'BBB {2}\+₹');
        expect(find.textContaining(money), findsOneWidget);
        await t.tap(find.byIcon(Icons.visibility_outlined));
        await t.pump();
        expect(find.textContaining(money), findsNothing);
        await t.tap(find.textContaining('BBB').first);
        expect(r.opened, ['BBB']);
        await t.ensureVisible(find.text('View all 4'));
        await t.tap(find.text('View all 4'));
        expect(picked, [(tabPortfolio, sectionHoldings)]);
        expect(r.sv.nextHoldingSort, HoldingSort.today);
      },
    );
  });

  group('the agent status card', () {
    testWidgets(
      'shows the mode in the server\'s words, the Groww link and what is waiting',
      (t) async {
        await _open(t);
        expect(find.text('Trading agent'), findsOneWidget);
        expect(find.text('Trading mode'), findsOneWidget);
        expect(
          find.textContaining('Recommendations only: no orders'),
          findsOneWidget,
        );
        expect(find.text('Groww connection'), findsOneWidget);
        expect(find.textContaining('Connected'), findsOneWidget);
        expect(find.text('Waiting for you'), findsOneWidget);
        expect(find.textContaining('Nothing'), findsOneWidget);
      },
    );

    testWidgets('says when the figures are a saved copy, not live', (t) async {
      final p = samplePortfolio()..['source'] = 'saved';
      await _open(t, routes: standardRoutes(portfolio: p));
      expect(find.textContaining('Using a saved copy'), findsOneWidget);
    });
  });

  testWidgets('everything fits a 360-wide phone, hidden or shown', (t) async {
    final routes = standardRoutes()
      ..['/v1/history?range=1m'] = (200, _history(10));
    await _open(t, size: const Size(360, 800), routes: routes);
    expect(t.takeException(), isNull);
    await t.tap(find.bySemanticsLabel('Hide amounts'));
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
  });

  group('the layout from the newer mockup', () {
    testWidgets(
      'the analysis row on the portfolio card opens Portfolio on Analytics',
      (t) async {
        final picked = <(int, int?)>[];
        await _open(t, onSelect: (i, [s]) => picked.add((i, s)));
        await t.tap(find.text('Analyse portfolio and allocation'));
        expect(picked, [(tabPortfolio, sectionAnalytics)]);
      },
    );

    testWidgets(
      'one waiting order opens its review; with more, the list in Activity',
      (t) async {
        final picked = <(int, int?)>[];
        await _open(
          t,
          onSelect: (i, [s]) => picked.add((i, s)),
          routes: standardRoutes(
            offers: sampleOffers(
              open: [
                sampleOffer(),
                {...sampleOffer(), 'id': 'second'},
              ],
            ),
          ),
        );
        await t.tap(find.text('2 orders are waiting for you'));
        await t.pumpAndSettle();
        expect(picked, [(tabActivity, sectionOrders)]);
      },
    );

    testWidgets('total return shows its percentage as well', (t) async {
      final p = samplePortfolio()..['pl_pct'] = 0.2483;
      await _open(t, routes: standardRoutes(portfolio: p));
      expect(find.text('(+24.83%)'), findsOneWidget);
    });

    testWidgets(
      'Claude recommends: Review idea goes to Intelligence, and the first share can be starred',
      (t) async {
        final picked = <int>[];
        final r = await _open(t, onSelect: (i, [_]) => picked.add(i));
        expect(find.text('Claude recommends'), findsOneWidget);
        await t.tap(find.text('Review idea'));
        expect(picked, [tabIntelligence]);
        final sv = r.srv;
        expect(sv, isNotNull);
        await t.tap(find.text('Add SAMPLEA to watchlist'));
        await t.pumpAndSettle();
        expect(find.text('SAMPLEA is in your watchlist'), findsOneWidget);
      },
    );

    testWidgets('the watchlist is no longer a section of Home', (t) async {
      await _open(t);
      expect(
        find.text('Watchlist'),
        findsNothing,
      ); // outside the shell there is not even the shortcut
    });
  });
}
