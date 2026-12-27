import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/stock/stock_screen.dart';
import 'package:app/stock/price_chart.dart';
import 'package:app/stock/stock_technicals.dart';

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
      StockScreen(symbol: symbol),
      services: sv,
      overlay: true,
      size: const Size(390, 1600),
    ),
  );
  await t.pumpAndSettle();
  return sv;
}

void main() {
  testWidgets(
    'a stored share shows its name, price, change and five tabs, with a chart and your position',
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
      expect(find.text('SAMPLEA'), findsOneWidget);
      expect(find.text('SAMPLEA Sample Ltd'), findsOneWidget);
      expect(find.text('₹105.50'), findsOneWidget);
      expect(
        find.text('since previous close'),
        findsOneWidget,
      ); // 105.5 against 104
      for (final tab in [
        'Overview',
        'Financials',
        'Technicals',
        'AI',
        'Events',
      ]) {
        expect(find.text(tab), findsOneWidget, reason: tab);
      }
      // this server sends no price time, so the page does not claim one
      expect(
        find.textContaining(
          'Read 13:58 IST, 2 minutes ago; the server did not say',
        ),
        findsOneWidget,
      );
      expect(find.byType(PriceChart), findsOneWidget);
      // the position: 3 shares at 90 = 270 in, worth 316.50
      expect(find.text('Your position'), findsOneWidget);
      expect(find.text('3 shares'), findsOneWidget);
      expect(find.text('₹270'), findsOneWidget);
      expect(find.text('₹316.50'), findsOneWidget);
      expect(find.textContaining('Unrealised P&L'), findsOneWidget);
      expect(
        find.text('Above your average'),
        findsOneWidget,
      ); // 105.5 is over 90
      // the average cost is marked on the chart, off its range here
      expect(find.textContaining('Your average ₹90'), findsOneWidget);
      expect(find.textContaining('below the chart'), findsOneWidget);
    },
  );

  testWidgets(
    'a share you do not hold says so, and the calculator still works',
    (t) async {
      await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, sampleStock())});
      expect(find.text('You do not hold this share.'), findsOneWidget);
      expect(find.text('Investment simulator'), findsOneWidget);
      expect(find.text('Average cost'), findsOneWidget);
      expect(
        find.textContaining('Your average'),
        findsNothing,
      ); // no line on the chart
    },
  );

  testWidgets(
    'the simulator: your COALINDIA numbers give the screenshot\'s answers',
    (t) async {
      await _open(t, {
        '/v1/stock?symbol=SAMPLEA': (
          200,
          sampleStock(holding: {'qty': 50, 'avg_price': 444, 'source': 'saved'})
            ..['price'] = 388.35,
        ),
      });
      // 25 extra shares to start (half of 50): cost 9,708.75, new average 425.45
      expect(find.text('25'), findsNWidgets(2)); // the stepper and the preset
      expect(find.text('₹9,708.75'), findsOneWidget);
      expect(find.text('₹425.45'), findsOneWidget);
      expect(find.text('75 shares · Excludes fees'), findsOneWidget);
      // the position card: invested 22,200, now 19,417.50, break-even +14.33%
      expect(find.text('₹22,200'), findsOneWidget);
      expect(find.text('₹19,417.50'), findsOneWidget);
      expect(find.text('+14.33%'), findsOneWidget);
      // a preset changes the answer: 10 more
      await t.tap(find.bySemanticsLabel('Add 10 shares'));
      await t.pumpAndSettle();
      expect(find.text('₹3,883.50'), findsOneWidget);
      expect(find.text('₹434.73'), findsOneWidget);
      // and the stepper moves by one
      await t.tap(find.bySemanticsLabel('More shares'));
      await t.pumpAndSettle();
      expect(find.text('11'), findsOneWidget);
      // the price scenarios are on the shares held now
      expect(find.text('+10% to ₹427.19'), findsOneWidget);
      expect(find.textContaining('leaves out brokerage'), findsOneWidget);
    },
  );

  testWidgets('the simulator never goes below one extra share', (t) async {
    await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, sampleStock())});
    await t.tap(find.bySemanticsLabel('Add 10 shares'));
    await t.pumpAndSettle();
    for (var i = 0; i < 12; i++) {
      await t.tap(find.bySemanticsLabel('Fewer shares'), warnIfMissed: false);
      await t.pumpAndSettle();
    }
    expect(find.text('1'), findsOneWidget);
    expect(find.text('₹105.50'), findsWidgets); // 1 share costs one price
  });

  testWidgets(
    'Technicals works out indicators from a year of candles and explains them',
    (t) async {
      final s = sampleStock();
      (s['candles'] as Map)['1y'] = sampleCandles(260);
      await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, s)});
      await t.tap(find.text('Technicals'));
      await t.pumpAndSettle();
      expect(find.text('Moving averages'), findsOneWidget);
      expect(find.text('RSI (14 days)'), findsOneWidget);
      expect(find.text('MACD'), findsOneWidget);
      expect(find.text('Bollinger bands (20 days)'), findsOneWidget);
      expect(find.textContaining('are not advice'), findsOneWidget);
      expect(
        find.textContaining('lag the price'),
        findsOneWidget,
      ); // each says where it misleads
      await t.scrollUntilVisible(
        find.text('52-week range'),
        300,
        scrollable: find
            .descendant(
              of: find.byType(TechnicalsTab),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      expect(find.text('52-week range'), findsOneWidget);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets('Technicals with too little history says how much it has', (
    t,
  ) async {
    final s = sampleStock();
    (s['candles'] as Map)['1y'] = sampleCandles(9);
    await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, s)});
    await t.tap(find.text('Technicals'));
    await t.pumpAndSettle();
    expect(find.textContaining('Only 9 days of price history'), findsOneWidget);
    expect(find.text('RSI (14 days)'), findsNothing);
  });

  testWidgets('Technicals with no history at all says so', (t) async {
    await _open(t, {
      '/v1/stock?symbol=SAMPLEA': (200, sampleStock(candles: false)),
    });
    await t.tap(find.text('Technicals'));
    await t.pumpAndSettle();
    expect(find.textContaining('no daily price history'), findsOneWidget);
  });

  testWidgets(
    'AI shows Claude\'s call and where you stand; Events shows deals; Financials says it is not sent',
    (t) async {
      await _open(t, {
        '/v1/stock?symbol=SAMPLEA': (
          200,
          sampleStock(
            holding: {'qty': 3, 'avg_price': 90, 'source': 'saved'},
            claude: {
              'action': 'buy',
              'summary': 'Sample reason',
              'confidence': 'high',
            },
          ),
        ),
      });
      await t.tap(find.text('AI'));
      await t.pumpAndSettle();
      expect(find.text('Claude\'s call'), findsOneWidget);
      expect(find.text('BUY'), findsOneWidget);
      expect(find.text('Sample reason'), findsOneWidget);
      expect(find.textContaining('Confidence: high'), findsOneWidget);
      expect(
        find.textContaining('above your average cost of ₹90'),
        findsOneWidget,
      );
      expect(
        find.textContaining('nothing is ordered from here'),
        findsOneWidget,
      );

      await t.tap(find.text('Events'));
      await t.pumpAndSettle();
      expect(find.text('Deals for this share'), findsOneWidget);
      expect(find.textContaining('Earnings dates, dividends'), findsOneWidget);

      await t.tap(find.text('Financials'));
      await t.pumpAndSettle();
      expect(find.textContaining('not sent by the server yet'), findsOneWidget);
    },
  );

  testWidgets('AI with no call says so', (t) async {
    await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, sampleStock())});
    await t.tap(find.text('AI'));
    await t.pumpAndSettle();
    expect(
      find.textContaining('Claude has no call on this share'),
      findsOneWidget,
    );
  });

  group('research from a newer server', () {
    Future<void> open(WidgetTester t, {Map<String, dynamic>? extra}) =>
        _open(t, {
          '/v1/stock?symbol=SAMPLEA': (
            200,
            sampleStock()
              ..addAll(sampleResearch())
              ..addAll(extra ?? const {}),
          ),
        });

    testWidgets(
      'Overview: the day and 52-week ranges, open, volume and the circuit note',
      (t) async {
        await open(t);
        expect(find.text('Performance'), findsOneWidget);
        expect(find.text("Today's low"), findsOneWidget);
        expect(find.text('₹159.27'), findsOneWidget);
        expect(find.text('52-week high'), findsOneWidget);
        expect(find.text('₹161.13'), findsOneWidget); // open
        expect(
          find.text('1,40,50,079'),
          findsOneWidget,
        ); // volume, Indian grouping, no rupee sign
        expect(find.text('No band'), findsNWidgets(2));
        expect(find.text('This share has no NSE price band.'), findsOneWidget);
        await t.scrollUntilVisible(
          find.textContaining('from Yahoo Finance, which can be delayed'),
          300,
          scrollable: find.byType(Scrollable).last,
        ); // the source line is at the foot of the page
        expect(
          find.textContaining('from Yahoo Finance, which can be delayed'),
          findsOneWidget,
        );
      },
    );

    testWidgets(
      'Financials: fundamentals, with a missing figure saying Not available',
      (t) async {
        await open(t);
        await t.tap(find.text('Financials'));
        await t.pumpAndSettle();
        expect(find.text('Fundamentals'), findsOneWidget);
        expect(find.text('₹1,99,051 Cr'), findsOneWidget);
        expect(find.text('11.18%'), findsOneWidget); // ROE
        expect(find.text('17.16'), findsOneWidget); // P/E
        expect(find.text('2.47%'), findsOneWidget); // dividend yield
        expect(find.text('₹29,751 Cr'), findsOneWidget); // operating cash
        expect(find.text('Not available'), findsWidgets); // free cash
        expect(
          find.textContaining('median over 18 same-industry peers'),
          findsOneWidget,
        );
        expect(find.text('₹0'), findsNothing);
      },
    );

    testWidgets('Financials: results by year and quarter, and growth', (
      t,
    ) async {
      await open(t);
      await t.tap(find.text('Financials'));
      await t.pumpAndSettle();
      await t.scrollUntilVisible(
        find.text('Financial performance'),
        300,
        scrollable: find.byType(Scrollable).last,
      );
      expect(
        find.text('₹2,32,140 Cr'),
        findsOneWidget,
      ); // the latest year, picked to start
      expect(find.text("▲ +75.20% vs Mar '25"), findsOneWidget);
      expect(find.text('Revenue growth, 1 year'), findsOneWidget);
      await t.tap(find.text('Quarterly'));
      await t.pumpAndSettle();
      expect(find.text('₹550 Cr'), findsOneWidget);
      // an earlier period shows its own figures, and a loss is said as a loss
      await t.tap(find.bySemanticsLabel(RegExp("Jun '26: revenue")));
      await t.pumpAndSettle();
      expect(find.text('₹500 Cr'), findsOneWidget);
      expect(find.text('−₹20 Cr'), findsOneWidget);
    });

    testWidgets('Financials: about the company and who owns it', (t) async {
      await open(t);
      await t.tap(find.text('Financials'));
      await t.pumpAndSettle();
      await t.scrollUntilVisible(
        find.text('Shareholding pattern'),
        300,
        scrollable: find.byType(Scrollable).last,
      );
      expect(find.text('Materials · Steel'), findsOneWidget);
      expect(find.text('32.94%'), findsOneWidget);
      expect(find.text('67.06%'), findsOneWidget);
      // the quarter chips sit below the fold: drag the page up
      await t.drag(find.text('Shareholding pattern'), const Offset(0, -500));
      await t.pumpAndSettle();
      await t.tap(find.bySemanticsLabel("Quarter Jun '26"));
      await t.pumpAndSettle();
      expect(find.text('6.50%'), findsOneWidget); // FIIs that quarter
    });

    testWidgets('Technicals: the agent\'s momentum verdict and ADX', (t) async {
      final s = sampleStock()..addAll(sampleResearch());
      (s['candles'] as Map)['1y'] = sampleCandles(260);
      await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, s)});
      await t.tap(find.text('Technicals'));
      await t.pumpAndSettle();
      expect(find.text('weak momentum'), findsOneWidget);
      expect(find.text('below 200-day average'), findsOneWidget);
      expect(find.text('▼ −19.80%'), findsOneWidget); // 6 months
      expect(
        find.text('▲ +5.10%'),
        findsOneWidget,
      ); // 12 months less the latest
      await t.scrollUntilVisible(
        find.text('Trend strength (ADX 14)'),
        300,
        scrollable: find
            .descendant(
              of: find.byType(TechnicalsTab),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      expect(find.text('26.7'), findsOneWidget);
      expect(find.text('16.1 / 28.5'), findsOneWidget);
      expect(find.textContaining('Downtrend, strong'), findsOneWidget);
    });

    testWidgets('Events: exchange announcements, with no link', (t) async {
      await open(t);
      await t.tap(find.text('Events'));
      await t.pumpAndSettle();
      expect(find.text('Exchange announcements'), findsOneWidget);
      expect(find.text('18 Dec 2026 · 17:52'), findsOneWidget);
      expect(find.text('Newspaper Publication'), findsOneWidget);
      expect(find.textContaining('newspaper advertisement'), findsOneWidget);
      expect(find.textContaining('http'), findsNothing);
    });

    testWidgets('Events: dividends per share by ex-date, as sent', (t) async {
      await open(t);
      await t.tap(find.text('Events'));
      await t.pumpAndSettle();
      expect(find.text('Dividends'), findsOneWidget);
      expect(find.text('15 Jul 2026'), findsOneWidget);
      expect(find.text('₹6.50'), findsOneWidget);
      expect(find.text('18 Jul 2025'), findsOneWidget);
      expect(
        find.text('Earnings dates and splits are not sent by the server yet.'),
        findsOneWidget,
      );
    });

    for (final (name, value, words) in <(String, Object?, String)>[
      ('none paid', <Object>[], 'No dividend in the last ten years.'),
      ('not read', null, 'The dividends could not be read just now.'),
    ]) {
      testWidgets('Events: dividends $name says so and shows no amount', (
        t,
      ) async {
        await open(t, extra: {'dividends': value});
        await t.tap(find.text('Events'));
        await t.pumpAndSettle();
        expect(find.text(words), findsOneWidget);
        expect(find.text('₹6.50'), findsNothing);
      });
    }

    testWidgets(
      'Events: an older server sends no dividends, and the page says so',
      (t) async {
        await _open(t, {
          '/v1/stock?symbol=SAMPLEA': (
            200,
            sampleStock()
              ..addAll(sampleResearch())
              ..remove('dividends'),
          ),
        });
        await t.tap(find.text('Events'));
        await t.pumpAndSettle();
        expect(find.text('Dividends'), findsNothing);
        expect(
          find.text(
            'Earnings dates, dividends and splits are not sent by the server yet.',
          ),
          findsOneWidget,
        );
      },
    );

    testWidgets('a shareholding filing that could not be read says so', (
      t,
    ) async {
      await open(
        t,
        extra: {
          'shareholding': {'state': 'unavailable', 'quarters': []},
        },
      );
      await t.tap(find.text('Financials'));
      await t.pumpAndSettle();
      await t.scrollUntilVisible(
        find.text('Shareholding pattern'),
        300,
        scrollable: find.byType(Scrollable).last,
      );
      expect(
        find.text('The shareholding filing could not be read right now.'),
        findsOneWidget,
      );
    });

    testWidgets('every new section still has no order words, on every tab', (
      t,
    ) async {
      await open(t);
      for (final tab in [
        'Overview',
        'Financials',
        'Technicals',
        'AI',
        'Events',
      ]) {
        await t.tap(find.text(tab));
        await t.pumpAndSettle();
        for (final w in ['Buy', 'Sell']) {
          expect(find.textContaining(w), findsNothing, reason: '$w on $tab');
        }
      }
    });
  });

  testWidgets(
    'an older server that sends no research still shows the plain page',
    (t) async {
      await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, sampleStock())});
      expect(find.text('Performance'), findsNothing);
      await t.tap(find.text('Financials'));
      await t.pumpAndSettle();
      expect(find.textContaining('not sent by the server yet'), findsOneWidget);
      await t.tap(find.text('Events'));
      await t.pumpAndSettle();
      expect(find.text('Exchange announcements'), findsNothing);
      expect(t.takeException(), isNull);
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

  testWidgets(
    'one session is measured from the close before it, not from its first bar',
    (t) async {
      Map<String, dynamic> bar(String d, num c) => {
        'd': d,
        'o': c,
        'h': c,
        'l': c,
        'c': c,
        'v': 1,
      };
      final s = sampleStock()..['prev_close'] = 200;
      (s['candles'] as Map)['1d'] = [
        bar('2026-12-24T09:15', 220),
        bar('2026-12-24T09:20', 230),
      ];
      await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, s)});
      await t.tap(find.text('1D'));
      await t.pumpAndSettle();
      expect(find.text('Last session'), findsOneWidget);
      // 230 against the 200 it closed at the day before, in the heading and under the chart; not against 220
      expect(find.textContaining('15.00%'), findsNWidgets(2));
      expect(find.textContaining('4.55%'), findsNothing);
    },
  );

  testWidgets('one session with no close before it shows no change', (t) async {
    final none = sampleStock()..['prev_close'] = null;
    (none['candles'] as Map)['1d'] = [
      for (final (m, c) in [('15', 220), ('20', 230)])
        {'d': '2026-12-24T09:$m', 'o': c, 'h': c, 'l': c, 'c': c, 'v': 1},
    ];
    await _open(t, {'/v1/stock?symbol=SAMPLEA': (200, none)});
    await t.tap(find.text('1D'));
    await t.pumpAndSettle();
    expect(find.text('Last session'), findsOneWidget);
    expect(find.textContaining('4.55%'), findsNothing);
    expect(find.textContaining('15.00%'), findsNothing);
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
    expect(find.text('This share could not be fetched'), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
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
    for (final tab in [
      'Overview',
      'Financials',
      'Technicals',
      'AI',
      'Events',
    ]) {
      await t.tap(find.text(tab));
      await t.pumpAndSettle();
      for (final w in ['Buy', 'Sell']) {
        expect(find.textContaining(w), findsNothing, reason: '$w on $tab');
      }
      // the one filled button on the page sends a question to Claude
      expect(
        find.byType(FilledButton),
        tab == 'AI' ? findsOneWidget : findsNothing,
      );
      if (tab == 'AI') {
        expect(find.widgetWithText(FilledButton, 'Ask'), findsOneWidget);
      }
    }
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
      expect(find.text('Order to approve'), findsWidgets);
    },
  );
}
