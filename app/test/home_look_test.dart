import 'package:app/watchlist/watchlist_screen.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/home/holding_tile.dart';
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

Future<({FakeServer srv, List<String> opened})> _open(
  WidgetTester t, {
  ValueChanged<int>? onSelect,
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
  return (srv: srv, opened: opened);
}

/// The chart's read-out while a finger is on it: "₹1,250 · 6 Oct" (other lines on the card also contain " · ").
final _tip = RegExp(r'₹[\d,]+ · \d+ Oct');

Finder _plain(String s) => find.byWidgetPredicate(
  (w) => w is Text && (w.data ?? w.textSpan?.toPlainText() ?? '') == s,
);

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
    testWidgets('the ideas row says how many and jumps to the Ideas tab', (
      t,
    ) async {
      int? picked;
      await _open(t, onSelect: (i) => picked = i);
      expect(find.text('1 idea to review'), findsOneWidget);
      await t.tap(find.text('Review'));
      expect(picked, 2); // Ideas is the third tab, after Screener
    });

    testWidgets(
      'outside the shell there is no Review button that would do nothing',
      (t) async {
        await _open(t);
        expect(find.text('1 idea to review'), findsOneWidget);
        expect(find.text('Review'), findsNothing);
      },
    );

    testWidgets(
      'Today at a glance counts the holdings, names the best and weakest, and opens the list',
      (t) async {
        final h = [_h('AAA', -0.01), _h('BBB', 0.02), _h('CCC', 0.005)];
        await _open(
          t,
          routes: standardRoutes(portfolio: samplePortfolio(holdings: h)),
        );
        expect(find.text('Today at a glance'), findsOneWidget);
        expect(find.text('2 of 3 holdings are up today.'), findsOneWidget);
        expect(
          find.text('Best BBB ▲ +2.00% · Weakest AAA ▼ −1.00%'),
          findsOneWidget,
        );
        expect(_plain('2 gainers'), findsOneWidget);
        expect(_plain('1 losers'), findsOneWidget);
        await t.tap(find.text('Today at a glance'));
        await t.pumpAndSettle();
        expect(find.text('Holdings (3)'), findsOneWidget);
      },
    );

    testWidgets('a holding opens out to its details and on to the stock page', (
      t,
    ) async {
      final r = await _open(t);
      expect(find.text('Quantity'), findsNothing);
      // (an idea row further down also says SAMPLEA, so aim at the holding's own row)
      final symbol = find.descendant(
        of: find.byType(HoldingTile).first,
        matching: find.text('SAMPLEA'),
      );
      await t.tap(symbol);
      await t.pumpAndSettle();
      expect(find.text('Quantity'), findsOneWidget);
      expect(find.text('Average price'), findsOneWidget);
      expect(
        find.text('Invested'),
        findsNWidgets(2),
      ); // the card's, and this holding's
      await t.tap(find.text('Open SAMPLEA'));
      expect(r.opened, ['SAMPLEA']);
      await t.tap(symbol);
      await t.pumpAndSettle();
      expect(find.text('Quantity'), findsNothing); // closes again
    });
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
    testWidgets('quick actions open the pages and switch the tabs', (t) async {
      final picked = <int>[];
      await _open(t, onSelect: picked.add);
      expect(find.text('Quick actions'), findsOneWidget);
      await t.tap(find.text('Practice orders'));
      expect(picked, [tabPractice]);
      await t.tap(find.text('Watchlist'));
      await t.pumpAndSettle();
      expect(
        find.byType(WatchlistScreen),
        findsOneWidget,
      ); // a page of its own, no longer a tab
      await t.pageBack();
      await t.pumpAndSettle();
      await t.tap(find.text('View holdings'));
      await t.pumpAndSettle();
      expect(
        find.textContaining('Holdings ('),
        findsOneWidget,
      ); // the Holdings page
    });

    testWidgets(
      'outside the shell the tab shortcuts are left out, the page ones stay',
      (t) async {
        await _open(t);
        expect(find.text('View holdings'), findsOneWidget);
        expect(find.text('Analytics'), findsOneWidget);
        expect(find.text('Practice orders'), findsNothing);
      },
    );

    testWidgets(
      'the analysis row on the portfolio card opens Holdings on Analytics',
      (t) async {
        await _open(t);
        await t.tap(find.text('Analyse portfolio and allocation'));
        await t.pumpAndSettle();
        expect(
          find.text('Performance'),
          findsOneWidget,
        ); // the Analytics view chips
        expect(find.text('Allocation'), findsOneWidget);
      },
    );

    testWidgets('total return shows its percentage as well', (t) async {
      final p = samplePortfolio()..['pl_pct'] = 0.2483;
      await _open(t, routes: standardRoutes(portfolio: p));
      expect(find.text('(+24.83%)'), findsOneWidget);
    });

    testWidgets(
      'Claude recommends: Review idea goes to Ideas, and the first share can be starred',
      (t) async {
        final picked = <int>[];
        final r = await _open(t, onSelect: picked.add);
        expect(find.text('Claude recommends'), findsOneWidget);
        await t.tap(find.text('Review idea'));
        expect(picked, [tabIdeas]);
        final sv = r.srv;
        expect(sv, isNotNull);
        await t.tap(find.text('Add SAMPLEA to watchlist'));
        await t.pumpAndSettle();
        expect(find.text('SAMPLEA is in your watchlist'), findsOneWidget);
      },
    );

    testWidgets('the holdings sit in one card, and a row still opens out', (
      t,
    ) async {
      final r = await _open(t);
      expect(find.byType(HoldingTile), findsWidgets);
      await t.tap(
        find.descendant(
          of: find.byType(HoldingTile).first,
          matching: find.text('SAMPLEA'),
        ),
      );
      await t.pumpAndSettle();
      expect(find.text('Quantity'), findsOneWidget);
      await t.tap(find.text('Open SAMPLEA'));
      expect(r.opened, ['SAMPLEA']);
    });

    testWidgets('the watchlist is no longer a section of Home', (t) async {
      await _open(t);
      expect(
        find.text('Watchlist'),
        findsNothing,
      ); // outside the shell there is not even the shortcut
    });
  });
}
