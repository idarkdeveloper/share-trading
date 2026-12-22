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
}
