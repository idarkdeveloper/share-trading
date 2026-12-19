import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/stock/stock_screen.dart';
import 'package:app/stock/price_chart.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<AppServices> _open(
  WidgetTester t,
  Map<String, (int, Object)> extra, {
  String symbol = 'SAMPLEA',
  Map<String, dynamic>? offers,
}) async {
  final routes = standardRoutes(offers: offers)..addAll(extra);
  final sv = FakeServer(routes).services();
  await sv.offers.load();
  setScreen(t, const Size(390, 1600));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: StockScreen(symbol: symbol),
      ),
      overlay: true,
      size: const Size(390, 1600),
    ),
  );
  await t.pumpAndSettle();
  return sv;
}

void main() {
  testWidgets(
    'a stored share shows its price with its time, a chart and its parts',
    (t) async {
      await _open(t, {
        '/v1/stock?symbol=SAMPLEA': (
          200,
          sampleStock(
            holding: {'qty': 3, 'avg_price': 90, 'source': 'saved'},
            claude: {'action': 'buy', 'summary': 'Sample reason'},
          ),
        ),
      });
      expect(find.text('₹105.50'), findsOneWidget);
      expect(
        find.textContaining(RegExp(r'Fresh · as of .*13:58 IST')),
        findsOneWidget,
      );
      expect(find.byType(PriceChart), findsOneWidget);
      expect(find.text('You hold'), findsOneWidget);
      expect(
        find.textContaining('3 shares at an average of ₹90'),
        findsOneWidget,
      );
      expect(find.text('Claude says'), findsOneWidget);
      expect(find.textContaining('Confidence: Not supplied'), findsOneWidget);
      expect(find.text('Deals for this share'), findsOneWidget);
    },
  );

  testWidgets('a range with no candles is disabled, not hidden', (t) async {
    await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, sampleStock())});
    for (final r in ['1D', '1W', '1M', '1Y', 'Max']) {
      expect(find.text(r), findsOneWidget, reason: r);
    }
    // 1D and Max are not in the file and 1Y is empty here; tapping them changes nothing
    await t.tap(find.text('1Y'));
    await t.pumpAndSettle();
    expect(find.byType(PriceChart), findsOneWidget);
    expect(find.text('No price history'), findsNothing);
    expect(find.bySemanticsLabel('1D, no data'), findsOneWidget);
    expect(find.bySemanticsLabel('1Y, no data'), findsOneWidget);
    expect(find.bySemanticsLabel('Max, no data'), findsOneWidget);
  });

  testWidgets('a range can be chosen when it has data', (t) async {
    await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, sampleStock())});
    await t.tap(find.text('1W'));
    await t.pumpAndSettle();
    expect(find.byType(PriceChart), findsOneWidget);
  });

  testWidgets(
    'an empty candle list draws "No price history" and no chart line',
    (t) async {
      await _open(t, {
        '/v1/stock?symbol=SAMPLEA': (200, sampleStock(candles: false)),
      });
      expect(find.text('No price history'), findsOneWidget);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets('a share that is not stored says so and offers no order', (
    t,
  ) async {
    await _open(t, {
      '/v1/stock?symbol=ZZZ': (404, {'error': 'not stored', 'lookup': true}),
    }, symbol: 'ZZZ');
    expect(find.text('Fetching this share…'), findsOneWidget);
    expect(find.text('Open it on the dashboard for now.'), findsOneWidget);
    expect(find.textContaining('order'), findsNothing);
  });

  testWidgets('a missing price shows Not available, never 0', (t) async {
    final s = sampleStock()
      ..['price'] = null
      ..['prev_close'] = null;
    await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, s)});
    expect(find.text('Not available'), findsWidgets);
    expect(find.text('₹0'), findsNothing);
  });

  testWidgets('the stock page has no buy or sell control', (t) async {
    await _open(t, {
      '/v1/stock?symbol=SAMPLEA': (
        200,
        sampleStock(claude: {'action': 'buy', 'summary': 'Sample reason'}),
      ),
    });
    for (final w in ['Buy', 'Sell']) {
      expect(find.textContaining(w), findsNothing, reason: w);
    }
    expect(find.byType(FilledButton), findsNothing);
  });

  testWidgets(
    'the waiting-order button appears only when an offer for this share is open',
    (t) async {
      await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, sampleStock())});
      expect(find.text('An order for this share is waiting'), findsNothing);
      await t.pumpWidget(const SizedBox());
      await _open(t, {
        '/v1/stock?symbol=SAMPLEA': (200, sampleStock(offer: 'a1b2c3d4e5f6')),
      }, offers: sampleOffers(open: [sampleOffer()]));
      expect(find.text('An order for this share is waiting'), findsOneWidget);
      await t.tap(find.text('An order for this share is waiting'));
      await t.pumpAndSettle();
      expect(
        find.text(
          'Approving from the phone arrives in the next update. Use Telegram for now.',
        ),
        findsOneWidget,
      );
    },
  );
}
