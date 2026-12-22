import '../data/json_read.dart';

/// Totals worked out from the holdings list. A holding with no value, or no day change, is left out of the figure that
/// needs it; it is never counted as 0. [counted] says how many holdings the total covers, out of [of].
class HoldingsSummary {
  const HoldingsSummary({
    required this.total,
    required this.counted,
    required this.of,
    required this.dayChange,
    required this.dayPct,
    required this.up,
    required this.down,
    required this.flat,
  });

  /// Sum of the holdings' values, or null when none of them has a value.
  final double? total;
  final int counted;
  final int of;

  /// Today's change in rupees, from the holdings that have both a value and a day change. Null when there are none.
  final double? dayChange;

  /// The same change as a fraction of yesterday's value (0.0037 = 0.37%). Null when there is nothing to divide.
  final double? dayPct;
  final int up;
  final int down;
  final int flat;

  /// How many holdings have a day change at all.
  int get withChange => up + down + flat;
}

HoldingsSummary summarize(List<Json> holdings) {
  var total = 0.0, now = 0.0, before = 0.0;
  var counted = 0, withDay = 0, up = 0, down = 0, flat = 0;
  for (final h in holdings) {
    final v = numAt(h, 'value')?.toDouble();
    final p = numAt(h, 'day_change_pct')?.toDouble();
    if (v != null) {
      total += v;
      counted++;
    }
    if (p != null) {
      if (p > 0) {
        up++;
      } else if (p < 0) {
        down++;
      } else {
        flat++;
      }
    }
    // yesterday's value = value / (1 + change); a change of -100% or worse has no yesterday to divide by
    if (v != null && p != null && p > -1) {
      now += v;
      before += v / (1 + p);
      withDay++;
    }
  }
  return HoldingsSummary(
    total: counted == 0 ? null : total,
    counted: counted,
    of: holdings.length,
    dayChange: withDay == 0 ? null : now - before,
    dayPct: (withDay == 0 || before == 0) ? null : (now - before) / before,
    up: up,
    down: down,
    flat: flat,
  );
}

/// A holding's share of the total, as a fraction, or null when it has no value or the total is not known.
double? weightOf(Json h, HoldingsSummary s) {
  final v = numAt(h, 'value')?.toDouble();
  final t = s.total;
  if (v == null || t == null || t <= 0 || v < 0) return null;
  return v / t;
}

/// A rough path of the whole portfolio's value, built from the holdings' own trend lines: each holding's value, scaled by
/// its price path relative to its latest price. It only draws a faint shape behind the total, never a figure. Null unless
/// the holdings with a usable trend (two or more points, all the same length) make up at least 60% of the total value.
List<double>? portfolioTrend(List<Json> holdings) {
  var total = 0.0;
  final lengths = <int, int>{};
  for (final h in holdings) {
    final v = numAt(h, 'value')?.toDouble();
    if (v != null && v > 0) total += v;
    final n = numsAt(h, 'trend').length;
    if (n >= 2) lengths[n] = (lengths[n] ?? 0) + 1;
  }
  if (total <= 0 || lengths.isEmpty) return null;
  final len = lengths.entries.reduce((a, b) => b.value > a.value ? b : a).key;
  final out = List<double>.filled(len, 0);
  var covered = 0.0;
  for (final h in holdings) {
    final v = numAt(h, 'value')?.toDouble();
    final t = numsAt(h, 'trend');
    if (v == null || v <= 0 || t.length != len || t.last <= 0) continue;
    for (var i = 0; i < len; i++) {
      out[i] += v * t[i] / t.last;
    }
    covered += v;
  }
  return covered / total >= 0.6 ? out : null;
}

enum HoldingSort { value, today, name }

int _numDesc(num? a, num? b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // a missing figure always sorts last
  if (b == null) return -1;
  return b.compareTo(a);
}

int _text(String? a, String? b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a.toLowerCase().compareTo(b.toLowerCase());
}

/// The holdings in the chosen order. Equal ones keep the order they came in (Dart's own sort is not stable).
List<Json> sortHoldings(List<Json> holdings, HoldingSort sort) {
  final idx = List<int>.generate(holdings.length, (i) => i);
  idx.sort((a, b) {
    final x = holdings[a], y = holdings[b];
    final c = switch (sort) {
      HoldingSort.value => _numDesc(numAt(x, 'value'), numAt(y, 'value')),
      HoldingSort.today => _numDesc(
        numAt(x, 'day_change_pct'),
        numAt(y, 'day_change_pct'),
      ),
      HoldingSort.name => _text(strAt(x, 'symbol'), strAt(y, 'symbol')),
    };
    return c != 0 ? c : a.compareTo(b);
  });
  return [for (final i in idx) holdings[i]];
}
