import 'package:flutter_test/flutter_test.dart';
import 'package:app/home/holdings_math.dart';

Map<String, dynamic> h(num? value, List<num>? trend) => {
  'symbol': 'X',
  'value': value,
  'trend': trend,
};

void main() {
  test(
    'adds each holding\'s value, scaled by its price path to its latest price',
    () {
      final t = portfolioTrend([
        h(100, [50, 100]), // 50 -> 100
        h(300, [10, 20]), // 150 -> 300
      ]);
      expect(t, [200, 400]);
    },
  );

  test('the most common trend length wins, and a holding of another length is left out', () {
    final t = portfolioTrend([
      h(100, [1, 2, 4]),
      h(100, [2, 2, 4]),
      h(10, [1, 2]), // different length: ignored, and small enough not to matter for coverage
    ]);
    expect(t, hasLength(3));
    expect(t![2], closeTo(200, 1e-9));
  });

  test('is null when too little of the value has a usable trend', () {
    expect(
      portfolioTrend([
        h(100, [1, 2]),
        h(300, null),
      ]),
      isNull,
    ); // 25% covered
    expect(
      portfolioTrend([
        h(100, [1]),
      ]),
      isNull,
    ); // one point is no trend
    expect(portfolioTrend(const []), isNull);
  });

  test('a holding with no value, a zero last price, or no trend is skipped, not counted as 0', () {
    final t = portfolioTrend([
      h(100, [1, 2]),
      h(null, [5, 5]),
      h(100, [3, 0]), // last price 0: cannot scale
    ]);
    expect(t, isNull); // only half of the value is usable
    final ok = portfolioTrend([
      h(100, [1, 2]),
      h(null, [5, 5]),
    ]);
    expect(ok, [50, 100]);
  });
}
