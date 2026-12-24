import 'package:flutter_test/flutter_test.dart';
import 'package:app/home/holdings_math.dart';

Map<String, dynamic> h(String symbol, {num? value, num? pct}) => {
  'symbol': symbol,
  'value': value,
  'day_change_pct': pct,
};

void main() {
  group('summarize', () {
    test('adds up what is known and never counts a missing figure as 0', () {
      final s = summarize([
        h('A', value: 1000, pct: 0.10),
        h('B', value: 2000, pct: -0.05),
        h(
          'C',
          value: null,
          pct: 0.02,
        ), // no value: out of the total and the rupee change
        h(
          'D',
          value: 500,
          pct: null,
        ), // no change: in the total, out of the change
      ]);
      expect(s.total, 3500);
      expect(s.counted, 3);
      expect(s.of, 4);
      expect(s.up, 2); // A and C
      expect(s.down, 1);
      expect(s.flat, 0);
      expect(s.withChange, 3);
      // yesterday: 1000/1.10 + 2000/0.95; today 3000
      const before = 1000 / 1.10 + 2000 / 0.95;
      expect(s.dayChange, closeTo(3000 - before, 1e-9));
      expect(s.dayPct, closeTo((3000 - before) / before, 1e-12));
    });

    test('nothing known gives nulls, not zeros', () {
      final s = summarize([h('A'), h('B')]);
      expect(s.total, isNull);
      expect(s.dayChange, isNull);
      expect(s.dayPct, isNull);
      expect(s.counted, 0);
      expect(summarize(const []).total, isNull);
    });

    test('a change of -100% cannot divide by zero and is left out of the rupee change', () {
      final s = summarize([
        h('A', value: 100, pct: -1),
        h('B', value: 100, pct: 0.1),
      ]);
      expect(s.down, 1);
      expect(s.up, 1);
      expect(s.dayChange!.isFinite, isTrue);
      expect(s.dayChange, closeTo(100 - 100 / 1.1, 1e-9)); // only B
    });

    test('unchanged holdings are counted as flat', () {
      final s = summarize([
        h('A', value: 10, pct: 0),
        h('B', value: 10, pct: 0.0),
      ]);
      expect(s.flat, 2);
      expect(s.dayChange, 0);
    });
  });

  group('weightOf', () {
    test(
      'is the share of the total, and null when it cannot be worked out',
      () {
        final rows = [h('A', value: 1000), h('B', value: 3000), h('C')];
        final s = summarize(rows);
        expect(weightOf(rows[0], s), closeTo(0.25, 1e-12));
        expect(weightOf(rows[1], s), closeTo(0.75, 1e-12));
        expect(weightOf(rows[2], s), isNull);
        expect(weightOf(rows[0], summarize([h('A')])), isNull);
      },
    );
  });

  group('sortHoldings', () {
    final rows = [
      h('b', value: 100, pct: 0.01),
      h('A', value: 300, pct: -0.02),
      h('c', value: null, pct: null),
      h('D', value: 300, pct: 0.05),
      h('e', value: 50, pct: 0.01),
    ];
    List<String?> names(HoldingSort s) => [
      for (final r in sortHoldings(rows, s)) r['symbol'] as String?,
    ];

    test('by value: largest first, ties keep their order, missing last', () {
      expect(names(HoldingSort.value), ['A', 'D', 'b', 'e', 'c']);
    });

    test('by today: best first, ties keep their order, missing last', () {
      expect(names(HoldingSort.today), ['D', 'b', 'e', 'A', 'c']);
    });

    test('by name: A to Z ignoring case', () {
      expect(names(HoldingSort.name), ['A', 'b', 'c', 'D', 'e']);
    });

    test('does not change the list it was given', () {
      final before = [for (final r in rows) r['symbol']];
      sortHoldings(rows, HoldingSort.name);
      expect([for (final r in rows) r['symbol']], before);
    });

    test('a holding with no symbol sorts last by name and does not throw', () {
      final odd = [
        {'value': 5},
        h('Z', value: 1),
      ];
      expect(
        [for (final r in sortHoldings(odd, HoldingSort.name)) r['symbol']],
        ['Z', null],
      );
    });
  });

  group('period change, returns and search', () {
    Map<String, dynamic> t(List<num> trend, {num? day, num? overall}) => {
      'symbol': 'T',
      'trend': trend,
      'day_change_pct': day,
      'pl_pct': overall,
    };

    test('Today and Overall are the server\'s own figures', () {
      final x = t([1, 2], day: 0.01, overall: 0.2);
      expect(periodChange(x, HoldingPeriod.today), 0.01);
      expect(periodChange(x, HoldingPeriod.overall), 0.2);
    });

    test('a week is 5 sessions back and a month 21, from the latest close', () {
      final trend = [for (var i = 0; i < 22; i++) 100 + i];
      expect(
        periodChange(t(trend), HoldingPeriod.week),
        closeTo(121 / 116 - 1, 1e-9),
      );
      expect(
        periodChange(t(trend), HoldingPeriod.month),
        closeTo(121 / 100 - 1, 1e-9),
      );
    });

    test('too short a trend, or a zero start, gives null and not 0%', () {
      expect(periodChange(t([1, 2, 3]), HoldingPeriod.week), isNull);
      expect(
        periodChange(t([for (var i = 0; i < 10; i++) 5]), HoldingPeriod.month),
        isNull,
      );
      expect(periodChange(t([0, 1, 1, 1, 1, 1]), HoldingPeriod.week), isNull);
      expect(periodChange(t([1, 2]), HoldingPeriod.today), isNull);
    });

    test('the trend is cut to the period, or left whole when it is short', () {
      final trend = [for (var i = 0; i < 30; i++) i];
      expect(periodTrend(t(trend), HoldingPeriod.week), [
        24,
        25,
        26,
        27,
        28,
        29,
      ]);
      expect(periodTrend(t(trend), HoldingPeriod.today).length, 30);
      expect(periodTrend(t([1, 2, 3]), HoldingPeriod.week), [1, 2, 3]);
    });

    test('a month reaches back over 21 closes, or 20, and not over fewer', () {
      double? month(int n) => periodChange(
        t([for (var i = 0; i < n; i++) 100 + i]),
        HoldingPeriod.month,
      );
      expect(month(22), closeTo(121 / 100 - 1, 1e-9));
      expect(month(21), closeTo(120 / 100 - 1, 1e-9)); // was blank
      expect(month(20), closeTo(119 / 100 - 1, 1e-9));
      expect(month(19), isNull);
    });

    test('invested and return add only the holdings that have the figures', () {
      final r = returnsOf([
        {'qty': 10, 'avg_price': 90, 'pl': 100, 'value': 1000},
        {'qty': 2, 'avg_price': 50, 'pl': -30, 'value': 70},
        {'qty': null, 'avg_price': 10, 'pl': null, 'value': 5},
        {'qty': 7, 'avg_price': 100}, // no price: in neither figure
      ]);
      expect(r.invested, 1000);
      expect(r.pl, 70);
      expect(
        returnsOf([
          {'symbol': 'X'},
        ]),
        (invested: null, pl: null),
      );
    });

    test(
      'search matches symbol or name, ignoring case and spaces at the ends',
      () {
        final x = {'symbol': 'HINDUNILVR', 'name': 'Hindustan Unilever'};
        expect(matchesQuery(x, ' unil '), isTrue);
        expect(matchesQuery(x, 'hindustan'), isTrue);
        expect(matchesQuery(x, 'tata'), isFalse);
        expect(matchesQuery(x, ''), isTrue);
        expect(matchesQuery({'name': null}, 'a'), isFalse);
      },
    );

    test('the new sorts: biggest fall, highest return, most invested, missing last', () {
      final rows = [
        {
          'symbol': 'A',
          'day_change': -5,
          'pl_pct': 0.1,
          'qty': 1,
          'avg_price': 100,
        },
        {
          'symbol': 'B',
          'day_change': -50,
          'pl_pct': 0.3,
          'qty': 1,
          'avg_price': 10,
        },
        {
          'symbol': 'C',
          'day_change': 20,
          'pl_pct': null,
          'qty': null,
          'avg_price': 5,
        },
      ];
      List<Object?> order(HoldingSort s) => [
        for (final r in sortHoldings(rows, s)) r['symbol'],
      ];
      expect(order(HoldingSort.loss), ['B', 'A', 'C']);
      expect(order(HoldingSort.returns), ['B', 'A', 'C']);
      expect(order(HoldingSort.invested), ['A', 'B', 'C']);
    });
  });
}
