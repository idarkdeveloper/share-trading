import 'package:flutter_test/flutter_test.dart';
import 'package:app/stock/stock_math.dart';

void main() {
  group('position', () {
    // the numbers from the owner's COALINDIA screenshot
    const p = Position(qty: 50, avg: 444, price: 388.35);

    test('invested, value, profit and the rise needed to break even', () {
      expect(p.invested, 22200);
      expect(p.value, closeTo(19417.5, 1e-9));
      expect(p.pl, closeTo(-2782.5, 1e-9));
      expect(p.plPct, closeTo(-0.12534, 1e-4));
      expect(p.breakEvenRise, closeTo(0.14329, 1e-4));
    });

    test('above the average there is no break-even rise', () {
      expect(
        const Position(qty: 1, avg: 100, price: 120).breakEvenRise,
        isNull,
      );
      expect(
        const Position(qty: 1, avg: 100, price: 100).breakEvenRise,
        isNull,
      );
    });

    test('adding shares at today\'s price', () {
      final a = addShares(50, 444, 388.35, 25);
      expect(a.cost, closeTo(9708.75, 1e-9));
      expect(a.shares, 75);
      expect(a.average, closeTo(425.45, 1e-2));
      // none held: the average is just the price
      expect(addShares(0, 0, 200, 10).average, 200);
      expect(addShares(5, 100, 100, 0).average, 100);
    });

    test('profit or loss if the price moves from today', () {
      expect(pnlAfterMove(p, 0.1), closeTo(50 * (388.35 * 1.1 - 444), 1e-9));
      expect(pnlAfterMove(p, 0), closeTo(p.pl, 1e-9));
    });

    test('positionOf needs a quantity, an average and a price', () {
      expect(positionOf({'qty': 3, 'avg_price': 90}, 105.5)!.invested, 270);
      expect(positionOf(null, 105.5), isNull);
      expect(positionOf({'qty': 3, 'avg_price': 90}, null), isNull);
      expect(positionOf({'qty': 0, 'avg_price': 90}, 100), isNull);
      expect(positionOf({'qty': 3}, 100), isNull);
    });
  });

  group('indicators', () {
    test('sma and ema', () {
      expect(sma([1, 2, 3, 4, 5], 3), 4);
      expect(sma([1, 2], 3), isNull);
      expect(ema([1, 2, 3, 4, 5], 3), [2, 3, 4]);
      expect(ema([1, 2], 3), isEmpty);
    });

    test('rsi: all gains is 100, all losses is 0, even swings is 50', () {
      expect(rsi([for (var i = 0; i < 20; i++) 100.0 + i]), 100);
      expect(rsi([for (var i = 0; i < 20; i++) 100.0 - i]), 0);
      expect(
        rsi([for (var i = 0; i < 15; i++) i.isEven ? 10.0 : 11.0]),
        closeTo(50, 1e-9),
      );
      expect(rsi([1, 2, 3]), isNull);
      expect(rsi([for (var i = 0; i < 20; i++) 5.0]), 50);
    });

    test('macd is zero on a flat line and positive on a steady rise', () {
      final flat = macd([for (var i = 0; i < 40; i++) 50.0])!;
      expect(flat.macd, closeTo(0, 1e-9));
      expect(flat.histogram, closeTo(0, 1e-9));
      expect(
        macd([for (var i = 0; i < 60; i++) 100.0 + i])!.macd,
        greaterThan(0),
      );
      expect(macd([for (var i = 0; i < 34; i++) 1.0 + i]), isNull);
    });

    test('bollinger bands', () {
      final b = bollinger([for (var i = 1; i <= 20; i++) i.toDouble()])!;
      expect(b.middle, 10.5);
      expect(b.upper, closeTo(10.5 + 2 * 5.7663, 1e-3));
      expect(b.lower, closeTo(10.5 - 2 * 5.7663, 1e-3));
      final flat = bollinger([for (var i = 0; i < 20; i++) 7.0])!;
      expect(flat.upper, flat.lower);
      expect(bollinger([1, 2, 3]), isNull);
    });

    test('atr is the typical day\'s range', () {
      final c = [for (var i = 0; i < 20; i++) 100.0];
      expect(
        atr([for (final x in c) x + 1], [for (final x in c) x - 1], c),
        closeTo(2, 1e-9),
      );
      expect(atr([1, 2], [1, 2], [1, 2]), isNull);
      expect(atr([1], [1, 2], [1, 2]), isNull); // different lengths
    });

    test('year range uses the last 250 candles', () {
      final r = yearRange([5, 9, 7], [1, 2, 3])!;
      expect((r.high, r.low, r.days), (9.0, 1.0, 3));
      final r2 = yearRange([5, 9, 7], [1, 2, 3], 2)!;
      expect((r2.high, r2.low, r2.days), (9.0, 2.0, 2));
      expect(yearRange(const [], const []), isNull);
    });

    test('volatility and volume ratio', () {
      expect(annualVolatility([for (var i = 0; i < 20; i++) 50.0]), 0);
      expect(
        annualVolatility([
          for (var i = 0; i < 20; i++) i.isEven ? 100.0 : 101.0,
        ])!,
        greaterThan(0),
      );
      expect(annualVolatility([1, 2, 3]), isNull);
      expect(volumeRatio([...List.filled(20, 10.0), 30.0]), 3);
      expect(volumeRatio([1, 2, 3]), isNull);
      expect(
        volumeRatio([...List.filled(20, 0.0), 5.0]),
        isNull,
      ); // nothing to compare with
    });

    test('candleColumn skips rows without a usable number', () {
      expect(
        candleColumn([
          {'c': 1},
          {'c': null},
          {'c': 3.5},
          {},
        ], 'c'),
        [1.0, 3.5],
      );
    });
  });
}
