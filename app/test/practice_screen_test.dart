import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/practice/practice_screen.dart';
import 'package:app/widgets/performance_chart.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<void> _open(WidgetTester t, Map<String, (int, Object)> routes) async {
  final sv = FakeServer(routes).services();
  setScreen(t, const Size(390, 1400));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: PracticeScreen(onOpenStock: (_) {}),
      ),
      overlay: true,
      size: const Size(390, 1400),
    ),
  );
  await sv.loadAll();
  await t.pumpAndSettle();
}

Future<void> _openAccounts(WidgetTester t, Map<String, dynamic> d) async {
  final sv = FakeServer(standardRoutes()..['/v1/practice'] = (200, d))
      .services();
  setScreen(t, const Size(390, 2400));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: PaperAccountsScreen(onOpenStock: (_) {}),
      ),
      overlay: true,
      size: const Size(390, 2400),
    ),
  );
  await sv.loadAll();
  await t.pumpAndSettle();
}

void main() {
  testWidgets(
    'the practice page keeps the portfolio; the accounts have their own',
    (t) async {
      await _open(
        t,
        standardRoutes()..['/v1/practice'] = (200, samplePractice()),
      );
      expect(find.text('Practice money'), findsOneWidget);
      expect(find.text('Practice portfolio'), findsOneWidget);
      expect(find.text('Forward test'), findsNothing);
    },
  );

  testWidgets(
    'a paper account shows its return against its benchmark in words',
    (t) async {
      await _openAccounts(t, samplePractice());
      expect(find.text('Practice money'), findsNWidgets(2));
      expect(find.text('Forward test'), findsOneWidget);
      expect(find.text('Not started yet'), findsOneWidget);
      expect(find.textContaining('Strategy ▲ +5.00%'), findsOneWidget);
      expect(find.textContaining('SAMPLEIDX ▲ +3.00%'), findsOneWidget);
      expect(find.textContaining('Gap ▲ +2.00%'), findsOneWidget);
    },
  );

  testWidgets(
    'a paper account draws its graph and lists what it holds on a tap',
    (t) async {
      final d = samplePractice();
      final first = ((d['accounts'] as Map)['accounts'] as List).first as Map;
      // a new map: the sample's own is typed too narrowly to take lists
      d['accounts'] = {
        'universe': 'SAMPLEIDX',
        'accounts': [
          <String, dynamic>{
            ...first.cast<String, dynamic>(),
            'history': [
              {'date': '2026-10-01', 'equity': 100000, 'bench': 100000},
              {'date': '2026-10-02', 'equity': 103000, 'bench': 101000},
              {'date': '2026-10-05', 'equity': 105000, 'bench': 103000},
            ],
            'strategy_max_drawdown': -0.057,
            'benchmark_max_drawdown': -0.037,
            'charges_paid': 3008.83,
            'rebalances': 3,
            'last_rebalance': '2026-12',
            'refs': [
              {'label': 'Cash', 'return': 0.012},
            ],
            'holdings': [
              {'symbol': 'SAMPLEA', 'qty': 12.0, 'weight': 0.051, 'pl': 1500},
            ],
          },
        ],
      };
      await _openAccounts(t, d);
      final chart = t.widget<PerformanceChart>(find.byType(PerformanceChart));
      expect(chart.compare, [100000, 101000, 103000]);
      expect(find.textContaining('-5.7%  ·  SAMPLEIDX -3.7%'), findsOneWidget);
      expect(find.text('₹3,008.83'), findsOneWidget);
      expect(find.text('3, last 2026-12'), findsOneWidget);
      expect(find.text('Cash over the same days'), findsOneWidget);
      expect(find.textContaining('SAMPLEA'), findsNothing);
      await t.tap(find.text('Show what it holds (1)'));
      await t.pumpAndSettle();
      expect(find.text('SAMPLEA  ×12  ·  5.1%'), findsOneWidget);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets(
    'a waiting order and each stop-loss are shown; Cancel sends one cancel',
    (t) async {
      final d = samplePractice()
        ..['waiting'] = [
          {
            'id': '0123456789',
            'symbol': 'SAMPLEB',
            'side': 'buy',
            'qty': 2.0,
            'limit': 90.0,
            'stop': {'type': 'fixed', 'value': 80.0},
          },
        ];
      (d['positions'] as List).first['stop'] = {
        'type': 'percent',
        'value': 5.0,
      };
      final server = FakeServer(standardRoutes()..['/v1/practice'] = (200, d))
        ..results['practice'] = {'ok': true, 'cancelled': true};
      final sv = server.services();
      setScreen(t, const Size(390, 1800));
      await t.pumpWidget(
        wrap(
          ServicesScope(
            services: sv,
            child: PracticeScreen(onOpenStock: (_) {}),
          ),
          overlay: true,
          size: const Size(390, 1800),
        ),
      );
      await sv.loadAll();
      await t.pumpAndSettle();
      expect(find.text('Stop-loss 5% below your buy price'), findsOneWidget);
      expect(find.text('Waiting orders'), findsOneWidget);
      expect(find.text('at ₹90 or lower  ·  Stop-loss at ₹80'), findsOneWidget);
      await t.tap(find.text('Cancel'));
      await t.pumpAndSettle();
      expect(server.posts.single.$1, '/v1/practice');
      expect(server.posts.single.$2, {'cancel': '0123456789'});
    },
  );

  testWidgets('a share with no price says so, not a profit of 0', (t) async {
    final d = samplePractice();
    (d['positions'] as List).first
      ..['qty'] = 66.0
      ..['price'] = null
      ..['pl'] = 0;
    await _open(t, standardRoutes()..['/v1/practice'] = (200, d));
    expect(find.textContaining('×66'), findsOneWidget);
    expect(find.textContaining('66.0'), findsNothing);
    expect(find.text('no price'), findsOneWidget);
  });

  testWidgets('the practice card draws its value by day and fuller rows', (
    t,
  ) async {
    final d = samplePractice()
      ..['equity'] = [
        {'date': '2026-12-10', 'value': 100000},
        {'date': '2026-12-11', 'value': 103000},
        {'date': '2026-12-12', 'value': 104500},
      ];
    await _open(t, standardRoutes()..['/v1/practice'] = (200, d));
    expect(find.byType(PerformanceChart), findsOneWidget);
    expect(find.text('Since the day before: ▲ +₹1,500'), findsOneWidget);
    expect(find.textContaining('Bought at ₹90'), findsOneWidget);
    expect(find.textContaining('▲ +11.00%'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('no practice figure is shown next to a Groww label', (t) async {
    await _open(
      t,
      standardRoutes()..['/v1/practice'] = (200, samplePractice()),
    );
    expect(find.textContaining('Groww'), findsNothing);
  });

  testWidgets('a practice portfolio that has not started says so', (t) async {
    await _open(
      t,
      standardRoutes()
        ..['/v1/practice'] = (200, samplePractice(started: false)),
    );
    expect(
      find.textContaining('Not started yet. Practice trades appear here'),
      findsOneWidget,
    );
  });

  testWidgets('no figures yet still draws', (t) async {
    await _open(t, standardRoutes());
    expect(
      find.text('No figures yet. The server writes them in market hours.'),
      findsOneWidget,
    );
    expect(t.takeException(), isNull);
  });

  testWidgets('the only order control on the practice screen says practice', (
    t,
  ) async {
    await _open(
      t,
      standardRoutes()..['/v1/practice'] = (200, samplePractice()),
    );
    expect(find.byType(FilledButton), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Practice buy'), findsOneWidget);
    await t.tap(find.text('Sell'));
    await t.pump();
    expect(find.widgetWithText(FilledButton, 'Practice sell'), findsOneWidget);
    expect(find.textContaining('no real order is placed'), findsOneWidget);
    for (final w in ['Place', 'Stop', 'Approve']) {
      expect(find.text(w), findsNothing, reason: w);
    }
  });
}
