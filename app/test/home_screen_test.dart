import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/home/home_screen.dart';
import 'package:app/home/holding_card.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<AppServices> _open(
  WidgetTester t,
  Map<String, (int, Object)> routes, {
  Size size = const Size(390, 900),
  FakeServer? server,
}) async {
  final srv = server ?? FakeServer(routes);
  final sv = srv.services();
  setScreen(t, size);
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: HomeScreen(onOpenStock: (_) {}),
      ),
      overlay: true,
      size: size,
    ),
  );
  await sv.loadAll();
  await t.pumpAndSettle();
  return sv;
}

void main() {
  testWidgets('home shows the total, change and freshness from the feed', (
    t,
  ) async {
    await _open(t, standardRoutes());
    expect(find.text('Total value · Groww'), findsOneWidget);
    expect(find.text('₹12,48,300'), findsOneWidget);
    expect(
      find.text('▲ +₹8,420'),
      findsOneWidget,
    );
    expect(find.text('▲ +0.68%'), findsOneWidget);
    expect(find.text('▲ +24.83%'), findsOneWidget);
    expect(find.textContaining('Returns'), findsOneWidget);
    expect(
      find.textContaining(RegExp(r'Fresh · as of .*13:58 IST')),
      findsOneWidget,
    );
    expect(find.text('Holdings'), findsOneWidget);
    expect(find.text('Claude recommends'), findsOneWidget);
    expect(find.text('SAMPLEA'), findsWidgets);
  });

  testWidgets('sort ranks the whole portfolio and restores feed order', (t) async {
    final holdings = [
      sampleHolding('UNKNOWN')..['day_change_pct'] = null,
      sampleHolding('FIRST'),
      sampleHolding('SECOND'),
      sampleHolding('DOWN')..['day_change_pct'] = -0.02,
      sampleHolding('UP')..['day_change_pct'] = 0.05,
    ];
    await _open(t, standardRoutes(portfolio: samplePortfolio(holdings: holdings)));
    List<String> symbols() => t
        .widgetList<HoldingCard>(find.byType(HoldingCard))
        .map((card) => card.h['symbol'] as String)
        .toList();

    Future<void> sortBy(String label) async {
      await t.tap(find.byTooltip('Sort holdings'));
      await t.pumpAndSettle();
      await t.tap(find.text(label).last);
      await t.pumpAndSettle();
    }

    await sortBy('Top gainers');
    expect(symbols(), ['UP', 'FIRST', 'SECOND', 'DOWN']);
    await sortBy('Top losers');
    expect(symbols(), ['DOWN', 'FIRST', 'SECOND', 'UP']);
    await sortBy('Default order');
    expect(symbols(), ['UNKNOWN', 'FIRST', 'SECOND', 'DOWN']);
  });

  testWidgets('small screens stack the two holdings', (t) async {
    await _open(t, standardRoutes(), size: const Size(320, 900));
    final cards = find.byType(HoldingCard);
    expect(t.getTopLeft(cards.first).dx, t.getTopLeft(cards.last).dx);
    expect(t.getBottomLeft(cards.first).dy, lessThan(t.getTopLeft(cards.last).dy));
    expect(t.takeException(), isNull);
  });

  testWidgets('a stale feed says Stale with the reason, in words', (t) async {
    final p = samplePortfolio()..['stale'] = true;
    await _open(t, standardRoutes(portfolio: p));
    expect(
      find.textContaining(
        RegExp(r'Stale · from .*13:58 IST · figures are old'),
      ),
      findsOneWidget,
    );
  });

  testWidgets('home with no feed yet says so and still draws', (t) async {
    await _open(
      t,
      standardRoutes()..['/v1/portfolio'] = (503, {'error': 'no data yet'}),
    );
    expect(
      find.text('No figures yet. The server writes them in market hours.'),
      findsOneWidget,
    );
    expect(find.text('Total value · Groww'), findsNothing);
  });

  testWidgets(
    'the server unreachable with nothing saved says so, and the progress bar ends',
    (t) async {
      final sv = FakeServer({})
          .services(); // every path 404s: not a stored share, so Unreachable
      setScreen(t, const Size(390, 900));
      await t.pumpWidget(
        wrap(
          ServicesScope(
            services: sv,
            child: HomeScreen(onOpenStock: (_) {}),
          ),
          overlay: true,
          size: const Size(390, 900),
        ),
      );
      await sv.loadAll();
      await t.pumpAndSettle();
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(find.text('Total value · Groww'), findsNothing);
    },
  );

  testWidgets('a holding with no price shows Not available', (t) async {
    final h = [
      sampleHolding('SAMPLEA', price: null, value: null, trend: [])
        ..['day_change_pct'] = null,
    ];
    await _open(t, standardRoutes(portfolio: samplePortfolio(holdings: h)));
    expect(find.text('Not available'), findsWidgets);
    expect(find.text('₹0'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('a response with odd fields still draws', (t) async {
    final p = <String, dynamic>{
      'as_of': istStamp(const Duration(minutes: 1)),
      'value': 'not a number',
      'holdings': [
        1,
        'x',
        null,
        {'symbol': 5},
      ],
    };
    await _open(t, standardRoutes(portfolio: p));
    expect(t.takeException(), isNull);
    expect(find.text('Not available'), findsWidgets);
  });

  testWidgets('the banner appears only while an offer is open', (t) async {
    await _open(t, standardRoutes());
    expect(find.textContaining('waiting for you'), findsNothing);
    await t.pumpWidget(const SizedBox());
    await _open(t, standardRoutes(offers: sampleOffers(open: [sampleOffer()])));
    expect(find.text('1 order is waiting for you'), findsOneWidget);
    await t.tap(find.text('1 order is waiting for you'));
    await t.pumpAndSettle();
    expect(
      find.text(
        'Approving from the phone arrives in the next update. Use Telegram for now.',
      ),
      findsOneWidget,
    );
    expect(find.textContaining('#A1B2'), findsOneWidget);
    expect(find.textContaining('Place'), findsNothing);
    expect(find.textContaining('Approve now'), findsNothing);
  });

  testWidgets(
    'a 40-character name and a ₹10,00,00,00,000 total do not overflow at 360 wide',
    (t) async {
      final h = [
        sampleHolding(
          'A' * 20,
          name: 'N' * 40,
          value: 10000000000,
          price: 10000000000,
        ),
      ];
      await _open(
        t,
        standardRoutes(
          portfolio: samplePortfolio(value: 10000000000, holdings: h),
        ),
        size: const Size(360, 800),
      );
      expect(t.takeException(), isNull);
      expect(find.text('₹10,00,00,00,000'), findsWidgets);
    },
  );

  testWidgets('home shows four holdings and a View all link for the rest', (
    t,
  ) async {
    final h = [for (var i = 0; i < 6; i++) sampleHolding('SAMPLE$i')];
    await _open(t, standardRoutes(portfolio: samplePortfolio(holdings: h)));
    expect(find.text('View all 6'), findsOneWidget);
    expect(find.text('SAMPLE4'), findsNothing);
    await t.tap(find.text('View all 6'));
    await t.pumpAndSettle();
    expect(find.text('Holdings (6)'), findsOneWidget);
    await t.scrollUntilVisible(
      find.text('SAMPLE5'),
      200,
      scrollable: find.byWidgetPredicate(
        (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
      ).first,
    );
    expect(find.text('SAMPLE5'), findsOneWidget);
  });

  testWidgets('holdings search combines with daily filters', (t) async {
    final h = [
      sampleHolding('UP', name: 'Green Ltd'),
      sampleHolding('DOWN')..['day_change_pct'] = -0.02,
      sampleHolding('UNKNOWN')..['day_change_pct'] = null,
      sampleHolding('FLAT')..['day_change_pct'] = 0,
      sampleHolding('OTHER'),
    ];
    await _open(t, standardRoutes(portfolio: samplePortfolio(holdings: h)));
    await t.tap(find.text('View all 5'));
    await t.pumpAndSettle();
    await t.tap(find.text('Losers'));
    await t.pumpAndSettle();
    expect(find.text('DOWN'), findsOneWidget);
    expect(find.text('UNKNOWN'), findsNothing);
    expect(find.text('FLAT'), findsNothing);
    await t.enterText(find.byType(TextField), 'green');
    await t.pumpAndSettle();
    expect(find.text('No matching holdings'), findsOneWidget);
    await t.tap(find.text('Gainers'));
    await t.pumpAndSettle();
    expect(find.text('UP'), findsOneWidget);
    expect(find.text('OTHER'), findsNothing);
    await t.tap(find.byTooltip('Clear search'));
    await t.pumpAndSettle();
    expect(find.text('OTHER'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('pull to refresh reloads every store on the screen', (t) async {
    final srv = FakeServer(standardRoutes());
    await _open(t, const {}, server: srv);
    final before = Map<String, int>.from(srv.hits);
    await t.drag(find.byType(ListView).first, const Offset(0, 400));
    await t.pumpAndSettle();
    for (final path in [
      '/v1/mode',
      '/v1/portfolio',
      '/v1/offers',
      '/v1/ideas',
    ]) {
      expect(srv.hits[path], greaterThan(before[path]!), reason: path);
    }
  });

  testWidgets('there is no Stop, buy or sell control on Home', (t) async {
    await _open(t, standardRoutes());
    for (final w in ['Stop', 'Sell', 'Place', 'Approve']) {
      expect(find.text(w), findsNothing, reason: w);
    }
  });
}
