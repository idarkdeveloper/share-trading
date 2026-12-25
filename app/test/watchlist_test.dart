import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:app/data/services.dart';
import 'package:app/watchlist/watchlist_screen.dart';
import 'package:app/more/watchlist.dart';
import 'package:app/stock/price_chart.dart';
import 'package:app/stock/stock_screen.dart';

import 'fakes.dart';
import 'helpers.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test(
    'toggle adds, removes, remembers and refuses bad codes and a full list',
    () async {
      final w = Watchlist();
      expect(await w.toggle('itc'), isTrue);
      expect(w.symbols, ['ITC']);
      expect(await w.toggle('ITC'), isTrue);
      expect(w.symbols, isEmpty);
      for (final bad in ['', '../x', 'A B', 'X' * 21, r'$(id)']) {
        expect(await w.toggle(bad), isFalse, reason: bad);
      }
      for (var i = 0; i < maxWatched; i++) {
        expect(await w.toggle('S$i'), isTrue);
      }
      expect(await w.toggle('ONEMORE'), isFalse);
      final again = Watchlist();
      await again.load();
      expect(again.symbols.length, maxWatched);
    },
  );

  test('a damaged saved list is cleaned, not trusted', () async {
    SharedPreferences.setMockInitialValues({
      'watchlist': ['ITC', '../etc', 'a b', 'TCS'],
    });
    final w = Watchlist();
    await w.load();
    expect(w.symbols, ['ITC', 'TCS']);
  });

  testWidgets('the star on the Stock page adds and removes the share', (
    t,
  ) async {
    setScreen(t, const Size(390, 1600));
    final sv = FakeServer(
      standardRoutes()..['/v1/stock?symbol=SAMPLEA'] = (200, sampleStock()),
    ).services();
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
    await t.tap(find.byTooltip('Add SAMPLEA to watchlist'));
    await t.pumpAndSettle();
    expect(sv.watchlist.symbols, ['SAMPLEA']);
    await t.tap(find.byTooltip('Remove SAMPLEA from watchlist'));
    await t.pumpAndSettle();
    expect(sv.watchlist.symbols, isEmpty);
  });

  testWidgets(
    'starred shares appear on the Watchlist page with their price and move',
    (t) async {
      setScreen(t, const Size(390, 1200));
      final routes = standardRoutes()
        ..['/v1/stock?symbol=SAMPLEC'] = (200, sampleStock(symbol: 'SAMPLEC'));
      final sv = FakeServer(routes).services();
      await sv.watchlist.toggle('SAMPLEC');
      await t.pumpWidget(
        wrap(
          ServicesScope(
            services: sv,
            child: WatchlistScreen(onOpenStock: (_) {}),
          ),
          overlay: true,
        ),
      );
      await sv.loadAll();
      await t.pumpAndSettle();
      expect(find.text('SAMPLEC'), findsWidgets);
      expect(find.text('₹105.50'), findsOneWidget);
      expect(find.textContaining('+1.44%'), findsOneWidget);
    },
  );

  testWidgets('the watchlist reads every row in one request', (t) async {
    setScreen(t, const Size(390, 1200));
    final stamp = istStamp(const Duration(minutes: 2));
    final srv = FakeServer(
      standardRoutes()
        ..['/v1/quotes'] = (
          200,
          {
            'as_of': stamp,
            'quotes': {
              'SAMPLEA': {
                'as_of': stamp,
                'age_s': 120,
                'name': 'Sample A Ltd',
                'price': 105.5,
                'prev_close': 104,
                'price_at': stamp,
              },
              'SAMPLEC': {
                'as_of': stamp,
                'age_s': 120,
                'name': 'Sample C Ltd',
                'price': 50,
                'prev_close': 40,
                'price_at': stamp,
              },
              'ZZZ': null,
            },
          },
        ),
    );
    final sv = srv.services();
    for (final s in ['SAMPLEA', 'SAMPLEC', 'ZZZ']) {
      await sv.watchlist.toggle(s);
    }
    await t.pumpWidget(
      wrap(
        ServicesScope(
          services: sv,
          child: WatchlistScreen(onOpenStock: (_) {}),
        ),
        overlay: true,
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('₹105.50'), findsOneWidget);
    expect(find.text('Sample C Ltd'), findsOneWidget);
    expect(find.textContaining('+25.00%'), findsOneWidget);
    expect(find.text('Not stored yet'), findsOneWidget);
    expect(srv.hits['/v1/quotes'], 1);
    expect(srv.hits['/v1/stock'], isNull); // not one request for each share
  });

  testWidgets(
    'an empty watchlist says how to add one, and a share the server has not stored says so',
    (t) async {
      setScreen(t, const Size(390, 1200));
      final sv = FakeServer(
        standardRoutes()
          ..['/v1/stock?symbol=ZZZ'] = (
            404,
            {'error': 'not stored', 'lookup': true},
          ),
      ).services();
      await t.pumpWidget(
        wrap(
          ServicesScope(
            services: sv,
            child: WatchlistScreen(onOpenStock: (_) {}),
          ),
          overlay: true,
        ),
      );
      await sv.loadAll();
      await t.pumpAndSettle();
      expect(find.textContaining('No shares starred yet'), findsOneWidget);
      await sv.watchlist.toggle('ZZZ');
      await t.pumpAndSettle();
      expect(find.text('Not stored yet'), findsOneWidget);
    },
  );

  testWidgets('candles can be switched on, and the stats are read from them', (
    t,
  ) async {
    setScreen(t, const Size(390, 1800));
    final sv = FakeServer(
      standardRoutes()..['/v1/stock?symbol=SAMPLEA'] = (200, sampleStock()),
    ).services();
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
    expect(find.byType(PriceChart), findsOneWidget);
    await t.tap(find.text('Candles'));
    await t.pumpAndSettle();
    expect(find.byType(CandleChart), findsOneWidget);
    expect(find.byType(PriceChart), findsNothing);
    expect(find.text('High'), findsOneWidget);
    expect(find.text('Average volume'), findsOneWidget);
    expect(find.text('Change over range'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets(
    'candles with missing fields are skipped, and no candles says No price history',
    (t) async {
      await t.pumpWidget(
        wrap(
          CandleChart([
            {'o': 1, 'h': 2},
            {'o': null, 'h': 2, 'l': 1, 'c': 1},
          ]),
        ),
      );
      expect(find.text('No price history'), findsOneWidget);
      await t.pumpWidget(wrap(const RangeStats([])));
      expect(find.text('Not available'), findsNWidgets(4));
    },
  );
}
