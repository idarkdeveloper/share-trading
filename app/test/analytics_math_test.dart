import 'package:flutter_test/flutter_test.dart';
import 'package:app/home/analytics_math.dart';
import 'package:app/home/holdings_math.dart';

Map<String, dynamic> h(String s, num value, List<num> trend, {num? pl}) => {
  'symbol': s,
  'value': value,
  'trend': trend,
  'pl': pl,
};

List<num> path(num start, num step, {int n = 15, num wobble = 0}) => [
  for (var i = 0; i < n; i++)
    start + step * i + (i % 3 == 0 ? wobble : -wobble),
];

void main() {
  test('stdev, correlation and returns', () {
    expect(stdev([1, 2, 3, 4]), closeTo(1.2909944, 1e-6));
    expect(stdev([5]), isNull);
    expect(correlation([1, 2, 3], [2, 4, 6]), closeTo(1, 1e-9));
    expect(correlation([1, 2, 3], [3, 2, 1]), closeTo(-1, 1e-9));
    expect(
      correlation([1, 2, 3], [5, 5, 5]),
      isNull,
    ); // one does not move at all
    expect(pathReturns([100, 110, 99]), [
      closeTo(0.1, 1e-9),
      closeTo(-0.1, 1e-9),
    ]);
    expect(pathReturns([0, 5]), [
      0,
    ]); // no price to divide by: no change, not infinity
  });

  test(
    'drawdown is the fall from the latest high, and how far below it now',
    () {
      final d = drawdown([100, 120, 90, 110]);
      expect(d.deepest, closeTo(90 / 120 - 1, 1e-9));
      expect(d.now, closeTo(110 / 120 - 1, 1e-9));
      expect(drawdown([1, 2, 3]).deepest, 0);
    },
  );

  test('stress impact is weight times shock, with the rest held flat', () {
    final rows = [
      h('A', 40, const []),
      h('B', 30, const []),
      h('C', 10, const []),
      h('D', 10, const []),
      h('E', 10, const []),
    ];
    final s = summarize(rows);
    expect(stressImpact(rows, s, StressGroup.top3, -0.1), closeTo(-0.08, 1e-9));
    expect(
      stressImpact(rows, s, StressGroup.largest, -0.2),
      closeTo(-0.08, 1e-9),
    );
    expect(stressImpact(rows, s, StressGroup.all, 0.1), closeTo(0.1, 1e-9));
    expect(
      stressImpact(
        [
          {'symbol': 'X'},
        ],
        summarize([
          {'symbol': 'X'},
        ]),
        StressGroup.all,
        0.1,
      ),
      isNull,
    );
  });

  test('effective holdings: equal holdings count as themselves', () {
    final four = [for (final s in 'ABCD'.split('')) h(s, 25, const [])];
    expect(effectiveHoldings(four, summarize(four)), closeTo(4, 1e-9));
    final two = [h('A', 50, const []), h('B', 50, const [])];
    expect(effectiveHoldings(two, summarize(two)), closeTo(2, 1e-9));
    final lopsided = [h('A', 97, const []), h('B', 3, const [])];
    expect(effectiveHoldings(lopsided, summarize(lopsided))!, lessThan(1.1));
  });

  test(
    'monthly change compares each month\'s last day with the month before',
    () {
      final c = monthlyChanges([
        (DateTime(2026, 1, 31), 100),
        (DateTime(2026, 2, 10), 105),
        (DateTime(2026, 2, 28), 110),
        (DateTime(2026, 3, 31), 99),
      ]);
      expect(c.map((e) => e.month), [2, 3]);
      expect(c[0].change, closeTo(0.10, 1e-9));
      expect(c[1].change, closeTo(-0.10, 1e-9));
      expect(
        monthlyChanges([
          (DateTime(2026, 1, 5), 100),
          (DateTime(2026, 1, 20), 110),
        ]),
        isEmpty,
      );
      expect(monthlyChanges(const []), isEmpty);
    },
  );

  test(
    'contributions: biggest gain first, holdings without a profit left out',
    () {
      final c = contributions([
        h('A', 1, const [], pl: -50),
        h('B', 1, const [], pl: 200),
        h('C', 1, const []),
      ]);
      expect(c.map((e) => e.symbol), ['B', 'A']);
    },
  );

  group('risk from the trend lines', () {
    final rows = [
      h('A', 500, path(100, 1, wobble: 2)),
      h('B', 300, path(50, 2, wobble: 1)),
      h('C', 200, path(80, -1, wobble: 3)),
    ];

    test('a steadily rising holding never draws down', () {
      final r = riskStats([h('A', 100, path(100, 1))])!;
      expect(r.maxDrawdown, 0);
      expect(r.worstDay, greaterThan(0));
      expect(r.closes, 15);
    });

    test('volatility, best and worst day come out in order', () {
      final r = riskStats(rows)!;
      expect(r.annualVolatility, greaterThan(0));
      expect(r.worstDay, lessThan(r.bestDay));
      expect(r.maxDrawdown, lessThanOrEqualTo(0));
    });

    test('too few trend points or too little of the value covered gives null', () {
      expect(
        riskStats([
          h('A', 100, [1, 2, 3]),
        ]),
        isNull,
      );
      // the only holding with a trend is 20% of the value: under the 60% needed
      expect(
        riskStats([h('A', 100, path(100, 1)), h('B', 400, const [])]),
        isNull,
      );
      expect(riskStats(const []), isNull);
    });

    test('the correlation grid has 1 on the diagonal and is symmetric', () {
      final m = correlationMatrix(rows)!;
      expect(m.symbols, ['A', 'B', 'C']);
      for (var i = 0; i < 3; i++) {
        expect(m.matrix[i][i], 1);
        for (var j = 0; j < 3; j++) {
          expect(m.matrix[i][j], m.matrix[j][i]);
        }
      }
      expect(
        correlationMatrix(rows.take(2).toList()),
        isNull,
      ); // under 3 holdings
    });

    test('risk shares add up to 1, biggest first', () {
      final c = riskContributions(rows)!;
      expect(c.fold<double>(0, (a, e) => a + e.share), closeTo(1, 1e-9));
      for (var i = 1; i < c.length; i++) {
        expect(c[i - 1].share, greaterThanOrEqualTo(c[i].share));
      }
    });
  });
}
