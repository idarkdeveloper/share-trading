import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:app/data/services.dart';
import 'package:app/demo/demo_data.dart';
import 'package:app/home/day_summary.dart';
import 'package:app/home/feed_cards.dart';
import 'package:app/home/home_screen.dart';
import 'package:app/ideas/ideas_screen.dart';
import 'package:app/practice/practice_screen.dart';
import 'package:app/replay/replay_screen.dart';
import 'package:app/search/commands.dart';
import 'package:app/search/search_screen.dart';
import 'package:app/stock/stock_math.dart';
import 'package:app/stock/stock_research.dart';
import 'package:app/stock/stock_screen.dart';
import 'package:app/watchlist/watchlist_screen.dart';
import 'package:app/widgets/age_words.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/data/api_client.dart';
import 'package:app/data/cache.dart';
import 'package:app/data/secret_store.dart';

import 'fakes.dart';
import 'helpers.dart';

const _friday =
    '2026-12-11T15:30:00+05:30'; // sampleNow is Monday the 14th, 14:00 in India

Future<void> _show(
  WidgetTester t,
  Widget page,
  AppServices sv, {
  Size size = const Size(390, 3200),
  bool load = true,
}) async {
  setScreen(t, size);
  await t.pumpWidget(
    const SizedBox(),
  ); // a navigator keeps its first page: start each one afresh
  await t.pumpWidget(wrap(page, services: sv, overlay: true, size: size));
  if (load) await sv.loadAll();
  await t.pumpAndSettle();
}

(int, Object) _stock(Map<String, dynamic> extra) =>
    (200, {...sampleStock(), ...extra});

void main() {
  group('how old a price is', () {
    testWidgets(
      'Friday\'s price is not "today" or fresh when the market is shut',
      (t) async {
        final srv = FakeServer(
          standardRoutes()
            ..['/v1/stock?symbol=SAMPLEA'] = _stock({
              'price_at': _friday,
              'market_closed': true,
            }),
        );
        final sunday = DateTime.utc(2026, 12, 13, 8, 30);
        await _show(
          t,
          const StockScreen(symbol: 'SAMPLEA'),
          srv.services(now: sunday),
          load: false,
        );
        expect(find.text('▲ +1.44% on 11 Dec'), findsOneWidget);
        expect(find.textContaining('today'), findsNothing);
        expect(find.textContaining('Fresh'), findsNothing);
        expect(
          find.text(
            'Price from 11 Dec, 15:30 IST, 1 day ago. The market is closed.',
          ),
          findsOneWidget,
        );
      },
    );

    testWidgets('a price that traded today is today\'s', (t) async {
      final srv = FakeServer(
        standardRoutes()
          ..['/v1/stock?symbol=SAMPLEA'] = _stock({
            'price_at': istStamp(const Duration(minutes: 3)),
            'market_closed': false,
          }),
      );
      await _show(
        t,
        const StockScreen(symbol: 'SAMPLEA'),
        srv.services(),
        load: false,
      );
      expect(find.text('▲ +1.44% today'), findsOneWidget);
      expect(find.text('Price from 13:57 IST, 3 minutes ago.'), findsOneWidget);
    });

    testWidgets('Watchlist and Practice say when their prices are from', (
      t,
    ) async {
      final srv = FakeServer(
        standardRoutes()
          ..['/v1/stock?symbol=SAMPLEA'] = _stock({
            'price_at': _friday,
            'market_closed': true,
          })
          ..['/v1/practice'] = (
            200,
            {...samplePractice(), 'priced_at': _friday},
          ),
      );
      final sv = srv.services();
      await sv.watchlist.toggle('SAMPLEA');
      await _show(t, WatchlistScreen(onOpenStock: (_) {}), sv);
      expect(
        find.textContaining('Price from 11 Dec, 15:30 IST, 2 days ago'),
        findsOneWidget,
      );
      expect(find.text('▲ +1.44% on 11 Dec'), findsOneWidget);
      await _show(t, PracticeScreen(onOpenStock: (_) {}), sv);
      expect(
        find.textContaining('Prices from 11 Dec, 15:30 IST, 2 days ago'),
        findsOneWidget,
      );
    });

    testWidgets(
      'the Holdings page says it on all three tabs, and follows new figures while it is open',
      (t) async {
        final srv = FakeServer(standardRoutes());
        final sv = srv.services();
        await _show(t, HomeScreen(onOpenStock: (_) {}), sv);
        await t.tap(find.text('View holdings'));
        await t.pumpAndSettle();
        for (final tab in ['Analytics', 'AI Insights', 'Holdings']) {
          await t.tap(find.text(tab).last);
          await t.pumpAndSettle();
          expect(
            find.textContaining('Prices from 13:58 IST, 2 minutes ago.'),
            findsOneWidget,
            reason: tab,
          );
        }
        srv.routes['/v1/portfolio'] = (
          200,
          samplePortfolio(holdings: [sampleHolding('FRESHONE')]),
        );
        await sv.portfolio.refresh();
        await t.pumpAndSettle();
        expect(find.text('Holdings (1)'), findsOneWidget);
        srv.routes['/v1/portfolio'] = (503, {'error': 'no data yet'});
        await sv.portfolio.refresh();
        await t.pumpAndSettle();
        expect(find.textContaining('Saved copy on this phone'), findsOneWidget);
      },
    );

    testWidgets('mood and news say when they were really read', (t) async {
      final sv = FakeServer(standardRoutes()).services();
      Widget cards(String moodAt, String newsAt) => ListView(
        children: [
          MarketMoodCard(null, live: {'regime': 'risk_on', 'read_at': moodAt}),
          HoldingsNewsCard(
            null,
            live: {
              'read_at': newsAt,
              'items': [
                {'symbol': 'A', 'title': 'T', 'sentiment': 'neutral'},
              ],
            },
          ),
        ],
      );
      await _show(t, cards(_friday, _friday), sv);
      expect(
        find.textContaining('Old: read 11 Dec, 15:30 IST, 2 days ago.'),
        findsNWidgets(2),
      );
      expect(find.textContaining('every 15 minutes'), findsNothing);
      expect(find.textContaining('Today\'s headlines'), findsNothing);
      await t.pumpWidget(const SizedBox());
      final now = istStamp(const Duration(minutes: 5));
      await _show(t, cards(now, now), sv);
      expect(
        find.textContaining('Read 13:55 IST, 5 minutes ago.'),
        findsNWidgets(2),
      );
    });
  });

  group('the stock page', () {
    testWidgets('a held share with no price is still held', (t) async {
      final srv = FakeServer(
        standardRoutes()
          ..['/v1/stock?symbol=SAMPLEA'] = _stock({
            'price': null,
            'holding': {
              'qty': 10,
              'avg_price': 90,
              'source': 'saved',
              'saved_at': _friday,
            },
          }),
      );
      await _show(
        t,
        const StockScreen(symbol: 'SAMPLEA'),
        srv.services(),
        load: false,
      );
      expect(find.text('You do not hold this share.'), findsNothing);
      expect(
        find.textContaining(
          'You hold 10 shares, bought at ₹90 on average. There is no price',
        ),
        findsOneWidget,
      );
      expect(
        find.text(
          'Quantity from your Groww holdings as saved 11 Dec, 15:30 IST, 2 days ago.',
        ),
        findsOneWidget,
      );
      expect(heldShares({'qty': 0}), isNull);
      expect(heldShares(null), isNull);
    });

    testWidgets(
      'a share the server does not keep is asked for once, then shown',
      (t) async {
        final srv = FakeServer(
          standardRoutes()
            ..['/v1/stock?symbol=ZZZ'] = (
              404,
              {'error': 'not stored', 'lookup': true},
            ),
        );
        srv.notReady =
            1; // the look-up takes a moment, and by then the page is written
        final sv = srv.services();
        setScreen(t, const Size(390, 1600));
        await t.pumpWidget(
          wrap(
            const StockScreen(symbol: 'ZZZ'),
            services: sv,
            overlay: true,
            size: const Size(390, 1600),
          ),
        );
        for (var i = 0; i < 4 && srv.posts.isEmpty; i++) {
          await t.pump(const Duration(milliseconds: 1));
        }
        expect(srv.posts.single.$1, '/v1/lookup');
        expect(srv.posts.single.$2, {'symbol': 'ZZZ'});
        await t.pump(const Duration(milliseconds: 1)); // draw what changed
        expect(find.text('Fetching this share…'), findsOneWidget);
        srv.routes['/v1/stock?symbol=ZZZ'] = (200, sampleStock(symbol: 'ZZZ'));
        await t.pumpAndSettle();
        expect(find.text('ZZZ Sample Ltd'), findsOneWidget);
        expect(find.text('₹105.50'), findsWidgets);
        expect(srv.posts.length, 1);
      },
    );

    testWidgets('a refused look-up says why and can be tried again', (t) async {
      final srv =
          FakeServer(
              standardRoutes()
                ..['/v1/stock?symbol=ZZZ'] = (
                  404,
                  {'error': 'not stored', 'lookup': true},
                ),
            )
            ..results['lookup'] = {
              'ok': false,
              'refused': 'Too many look-ups. Try again in a few minutes.',
            };
      await _show(
        t,
        const StockScreen(symbol: 'ZZZ'),
        srv.services(),
        load: false,
      );
      expect(
        find.text('Too many look-ups. Try again in a few minutes.'),
        findsOneWidget,
      );
      await t.tap(find.text('Try again'));
      await t.pumpAndSettle();
      expect(srv.posts.length, 2);
    });

    testWidgets(
      'the AI tab dates Claude\'s call and says when the position is practice money',
      (t) async {
        final srv = FakeServer(
          standardRoutes()
            ..['/v1/stock?symbol=SAMPLEA'] = _stock({
              'claude': {'action': 'buy', 'summary': 'S', 'at': _friday},
              'holding': {
                'qty': 3,
                'avg_price': 90,
                'source': 'practice',
                'saved_at': null,
              },
            }),
        );
        await _show(
          t,
          const StockScreen(symbol: 'SAMPLEA'),
          srv.services(),
          load: false,
        );
        await t.tap(find.text('AI'));
        await t.pumpAndSettle();
        expect(find.textContaining('Made on 11 Dec'), findsOneWidget);
        expect(
          find.text('Practice money, not your Groww account'),
          findsOneWidget,
        );
      },
    );

    testWidgets('market cap has one rupee sign, whichever server wrote it', (
      t,
    ) async {
      final r = sampleResearch();
      for (final text in ['₹1,99,051 Cr', '1,99,051 Cr']) {
        await t.pumpWidget(
          wrap(
            ListView(
              children: [
                FundamentalsCard({
                  ...r,
                  'fundamentals': {
                    ...r['fundamentals'] as Map<String, dynamic>,
                    'market_cap_text': text,
                  },
                }),
              ],
            ),
          ),
        );
        expect(find.text('₹1,99,051 Cr'), findsOneWidget, reason: text);
      }
    });

    test('a week is 5 trading days here as on the Holdings page', () {
      final c = {
        '1y': sampleCandles(60),
        '1m': sampleCandles(22),
        '1w': sampleCandles(5),
      };
      expect(rangeRows(c, '1W'), hasLength(6)); // the close before, and 5 days
      expect(rangeRows(c, '1M'), hasLength(22));
      expect(rangeRows(c, '1Y'), hasLength(60));
      expect(rangeRows({'1w': sampleCandles(5)}, '1W'), hasLength(5));
      expect(rangeRows(null, '1W'), isEmpty);
    });
  });

  group('totals and failed reads', () {
    testWidgets(
      'one holding with no price: Home and Holdings agree, and both say what is left out',
      (t) async {
        final rows = [
          sampleHolding('AAA', value: 1000), // 10 at 90: 900 in
          {
            ...sampleHolding('NOPRICE', price: null, value: null),
            'qty': 100,
            'avg_price': 50,
            'pl': null,
            'pl_pct': null,
          },
        ];
        final srv = FakeServer(
          // the server's own invested counts all of it: 900 + 5000
          standardRoutes()
            ..['/v1/portfolio'] = (
              200,
              {
                ...samplePortfolio(holdings: rows, value: 1000),
                'invested': 5900,
                'pl': 100,
              },
            ),
        );
        await _show(t, HomeScreen(onOpenStock: (_) {}), srv.services());
        expect(find.text('₹900'), findsOneWidget);
        expect(find.text('₹5,900'), findsNothing);
        expect(
          find.textContaining(
            'Leaves out 1 holding with no price now: NOPRICE',
          ),
          findsOneWidget,
        );
        await t.tap(find.text('View holdings'));
        await t.pumpAndSettle();
        expect(find.text('₹900'), findsOneWidget);
        expect(
          find.textContaining(
            'Leaves out 1 holding with no price now: NOPRICE',
          ),
          findsOneWidget,
        );
      },
    );

    testWidgets('ideas that could not be read are not "no recommendations"', (
      t,
    ) async {
      for (final answer in [
        (503, {'error': 'x'}),
        (
          200,
          {
            'as_of': istStamp(const Duration(minutes: 1)),
            'age_s': 60,
            'error': 'OSError',
          },
        ), // the server's own error note
      ]) {
        final srv = FakeServer(standardRoutes()..['/v1/ideas'] = answer);
        await _show(t, HomeScreen(onOpenStock: (_) {}), srv.services());
        expect(find.text('No recommendations right now.'), findsNothing);
        expect(
          find.textContaining('The recommendations could not be read'),
          findsOneWidget,
        );
        await t.pumpWidget(const SizedBox());
        await _show(t, IdeasScreen(onOpenStock: (_) {}), srv.services());
        expect(find.text('Nothing here yet.'), findsNothing);
        await t.pumpWidget(const SizedBox());
      }
      final srv = FakeServer(standardRoutes(ideas: sampleIdeas(recs: [])));
      await _show(t, HomeScreen(onOpenStock: (_) {}), srv.services());
      expect(
        find.text('No recommendations right now.'),
        findsOneWidget,
      ); // read, and really none
    });

    testWidgets(
      'orders that could not be read are not "Nothing", and Groww is not "Connected" after a failed read',
      (t) async {
        Future<void> home(Map<String, (int, Object)> r) async {
          await t.pumpWidget(const SizedBox());
          await _show(
            t,
            HomeScreen(onOpenStock: (_) {}),
            FakeServer(standardRoutes()..addAll(r)).services(),
          );
        }

        await home({});
        expect(find.text('Connected'), findsOneWidget);
        expect(find.text('Nothing'), findsOneWidget);
        await home({
          '/v1/offers': (503, {'error': 'x'}),
        });
        expect(find.text('Nothing'), findsNothing);
        expect(find.text('Not known: could not be read'), findsOneWidget);
        await home({
          '/v1/portfolio': (
            200,
            samplePortfolio(error: 'read failed (Timeout)'),
          ),
        });
        expect(find.text('Connected'), findsNothing);
        expect(find.text('The last read failed'), findsOneWidget);
        await home({
          '/v1/portfolio': (200, {...samplePortfolio(), 'stale': true}),
        });
        expect(find.text('Connected'), findsNothing);
      },
    );

    testWidgets(
      'a practice account that could not be read is not "not started"',
      (t) async {
        final srv = FakeServer(
          standardRoutes()
            ..['/v1/practice'] = (
              200,
              {
                'as_of': istStamp(Duration.zero),
                'age_s': 0,
                'error': 'ValueError',
              },
            ),
        );
        await _show(t, PracticeScreen(onOpenStock: (_) {}), srv.services());
        expect(find.textContaining('Not started yet'), findsNothing);
        expect(find.textContaining('could not be read'), findsOneWidget);
      },
    );

    testWidgets('Claude\'s call on Home carries its date', (t) async {
      final srv = FakeServer(
        standardRoutes(
          ideas: sampleIdeas(
            recs: [
              {...sampleRec(), 'at': _friday},
            ],
          ),
        ),
      );
      await _show(t, HomeScreen(onOpenStock: (_) {}), srv.services());
      expect(find.text('Made on 11 Dec'), findsOneWidget);
      expect(callMade(null, sampleNow), 'Date not known');
      expect(
        callMade('2025-12-11T15:30:00+05:30', sampleNow),
        'Made on 11 Dec 2025',
      );
    });

    testWidgets('no checks is "Not checked", never a green "Allowed"', (
      t,
    ) async {
      final srv = FakeServer(
        standardRoutes(
          ideas: sampleIdeas(recs: [sampleRec(checks: [])]),
        ),
      );
      await _show(t, IdeasScreen(onOpenStock: (_) {}), srv.services());
      expect(find.text('Allowed'), findsNothing);
      expect(find.text('Not checked'), findsOneWidget);
    });
  });

  group('the rest', () {
    testWidgets(
      'Replays reads by itself, and has an invented one in sample mode',
      (t) async {
        final srv = FakeServer(
          standardRoutes()
            ..['/v1/replays'] = (
              200,
              {'as_of': istStamp(Duration.zero), 'age_s': 0, 'replays': []},
            ),
        );
        await _show(t, const ReplayScreen(), srv.services(), load: false);
        expect(srv.hits['/v1/replays'], 1);
        expect(find.textContaining('No replays yet'), findsOneWidget);
        final r = await demoClient().get(
          Uri.parse('http://100.64.0.1:8788/v1/replays'),
        );
        expect(r.statusCode, 200);
        final demo = FakeServer(
          standardRoutes()
            ..['/v1/replays'] = (
              200,
              jsonDecode(r.body) as Map<String, dynamic>,
            ),
        );
        await t.pumpWidget(const SizedBox());
        await _show(t, const ReplayScreen(), demo.services(), load: false);
        expect(find.text('Sample replay (invented)'), findsOneWidget);
        expect(t.takeException(), isNull);
      },
    );

    test('a share whose name holds a command word is the share', () {
      for (final s in [
        'sample paper mills',
        'Sample Holdings',
        'cash and carry ltd',
        'practice makes perfect ltd',
      ]) {
        expect(parseCommand(s), isA<ShowShare>(), reason: s);
      }
      expect(parseCommand('show my practice account'), isA<ShowPractice>());
      expect(parseCommand('paper portfolio'), isA<ShowPractice>());
      expect(parseCommand('how much cash do I have?'), isA<ShowCash>());
      expect(parseCommand('news about infy'), isA<ShowNews>());
      expect(parseCommand('sell sample paper mills'), isA<Refused>());
    });

    testWidgets('a late answer never replaces the newer one', (t) async {
      final late = Completer<void>();
      final client = MockClient((r) async {
        final q = r.url.queryParameters['q'];
        if (q == 'ta') await late.future;
        return http.Response(
          jsonEncode({
            'matches': [
              {'symbol': q == 'ta' ? 'OLDER' : 'NEWER', 'name': 'x'},
            ],
          }),
          200,
        );
      });
      final sv = AppServices(
        api: ApiClient(
          api: Uri.parse('http://100.101.102.103:8788'),
          actions: Uri.parse('http://100.101.102.103:8789'),
          secret: () async => 's',
          client: client,
        ),
        cache: MemoryCache(),
        secrets: MemorySecretStore('s'),
        key: FakeDeviceKey(),
      );
      setScreen(t, const Size(390, 800));
      await t.pumpWidget(
        wrap(
          SearchScreen(
            onOpenStock: (_) {},
            onGoTo: (_) {},
            debounce: const Duration(milliseconds: 20),
          ),
          services: sv,
          overlay: true,
        ),
      );
      await t.enterText(find.byType(EditableText), 'ta');
      await t.pump(const Duration(milliseconds: 30));
      await t.enterText(find.byType(EditableText), 'tat');
      await t.pump(const Duration(milliseconds: 30));
      await t.pump();
      expect(find.text('NEWER'), findsOneWidget);
      late.complete();
      await t.pumpAndSettle();
      expect(find.text('NEWER'), findsOneWidget);
      expect(find.text('OLDER'), findsNothing);
    });

    test(
      'Android keeps no backup of the app and no picture of it in recent apps',
      () {
        final m = File('android/app/src/main/AndroidManifest.xml')
            .readAsStringSync();
        expect(m, contains('android:allowBackup="false"'));
        expect(
          m,
          contains('android:dataExtractionRules="@xml/data_extraction_rules"'),
        );
        final rules = File(
          'android/app/src/main/res/xml/data_extraction_rules.xml',
        ).readAsStringSync();
        expect(
          '<exclude domain="sharedpref" />'.allMatches(rules),
          hasLength(2),
        ); // cloud, and a move to a new phone
        expect(rules, isNot(contains('<include')));
        final a = File(
          'android/app/src/main/kotlin/in/sharetrade/app/MainActivity.kt',
        ).readAsStringSync();
        expect(a, contains('setRecentsScreenshotEnabled(false)'));
        expect(a, contains('FLAG_SECURE'));
      },
    );

    testWidgets('Today at a glance fits at 360 wide with text at 1.5', (
      t,
    ) async {
      const size = Size(360, 900);
      setScreen(t, size);
      await t.pumpWidget(
        wrap(
          MediaQuery(
            data: const MediaQueryData(
              size: size,
              textScaler: TextScaler.linear(1.5),
            ),
            child: ListView(
              children: [
                DaySummaryCard(
                  holdings: [
                    for (var i = 0; i < 40; i++)
                      {
                        ...sampleHolding('S$i'),
                        'day_change_pct': (i % 3 - 1) / 100,
                      },
                  ],
                ),
              ],
            ),
          ),
          size: size,
        ),
      );
      expect(find.text('Today at a glance'), findsOneWidget);
      expect(t.takeException(), isNull);
    });
  });
}
