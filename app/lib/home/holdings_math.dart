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

/// What one holding made or lost today in rupees, or null when its value or its change is not known.
double? dayRupees(Json h) {
  final v = numAt(h, 'value')?.toDouble();
  final p = numAt(h, 'day_change_pct')?.toDouble();
  return v == null || p == null || p <= -1 ? null : v - v / (1 + p);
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

enum HoldingSort { value, today, name, loss, returns, invested }

/// The window a change is shown over. The server's trend is at most 30 daily closes, so there is no 1Y.
enum HoldingPeriod { today, week, month, overall }

// sessions back from the latest close: a week is 5 trading days, a month about 21
const _sessions = {HoldingPeriod.week: 5, HoldingPeriod.month: 21};

/// How many closes back [p] starts in a line of [n], or null when it does not reach. Some months have only 20 or 21
/// closes, holidays being what they are, and those are a month too.
int? _back(int n, HoldingPeriod p) {
  final want = _sessions[p]!;
  if (n > want) return want;
  return p == HoldingPeriod.month && n >= 20 ? n - 1 : null;
}

/// A holding's change over [p] as a fraction (0.01 = 1%), or null when the data does not reach back that far.
/// Today and Overall are the server's own figures; 1W and 1M come from the trend line's daily closes.
double? periodChange(Json h, HoldingPeriod p) {
  switch (p) {
    case HoldingPeriod.today:
      return numAt(h, 'day_change_pct')?.toDouble();
    case HoldingPeriod.overall:
      return numAt(h, 'pl_pct')?.toDouble();
    case HoldingPeriod.week:
    case HoldingPeriod.month:
      final t = numsAt(h, 'trend');
      final back = _back(t.length, p);
      if (back == null) return null;
      final then = t[t.length - 1 - back].toDouble();
      return then <= 0 ? null : t.last / then - 1;
  }
}

/// The part of the trend line that belongs to [p] (the whole line for Today and Overall).
List<double> periodTrend(Json h, HoldingPeriod p) {
  final t = numsAt(h, 'trend');
  final back = _sessions.containsKey(p) ? _back(t.length, p) : null;
  return back == null ? t : t.sublist(t.length - 1 - back);
}

/// What was put in and what it has made. Only holdings with a price count, on both sides: a share that is in "invested" but
/// not in the value would look like money lost. Null when none do.
({double? invested, double? pl}) returnsOf(List<Json> holdings) {
  double? invested, pl;
  for (final h in holdings) {
    if (numAt(h, 'value') == null) continue;
    final i = investedOf(h);
    if (i != null) invested = (invested ?? 0) + i;
    final g = numAt(h, 'pl')?.toDouble();
    if (g != null) pl = (pl ?? 0) + g;
  }
  return (invested: invested, pl: pl);
}

/// The holdings with no price now, named; and the sentence that says the totals leave them out. Null when there are none.
String? unpricedWords(List<Json> holdings) {
  final names = [
    for (final h in holdings)
      if (numAt(h, 'value') == null) strAt(h, 'symbol') ?? 'Unknown',
  ];
  if (names.isEmpty) return null;
  final n = names.length;
  final shown = names.take(3).join(', ');
  return 'Leaves out $n ${n == 1 ? 'holding' : 'holdings'} with no price now: $shown${n > 3 ? ' and ${n - 3} more' : ''}. ${n == 1 ? 'It is' : 'They are'} in neither the value nor the invested figure.';
}

/// Quantity times average price, or null when either is missing.
double? investedOf(Json h) {
  final q = numAt(h, 'qty'), a = numAt(h, 'avg_price');
  return q == null || a == null ? null : (q * a).toDouble();
}

/// Does the holding's symbol or name contain [query] (ignoring case)? An empty query matches everything.
bool matchesQuery(Json h, String query) {
  final q = query.trim().toLowerCase();
  if (q.isEmpty) return true;
  return (strAt(h, 'symbol') ?? '').toLowerCase().contains(q) ||
      (strAt(h, 'name') ?? '').toLowerCase().contains(q);
}

int _numDesc(num? a, num? b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // a missing figure always sorts last
  if (b == null) return -1;
  return b.compareTo(a);
}

int _numAsc(num? a, num? b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a.compareTo(b);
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
      // the biggest rupee fall today first
      HoldingSort.loss => _numAsc(
        numAt(x, 'day_change'),
        numAt(y, 'day_change'),
      ),
      HoldingSort.returns => _numDesc(numAt(x, 'pl_pct'), numAt(y, 'pl_pct')),
      HoldingSort.invested => _numDesc(investedOf(x), investedOf(y)),
    };
    return c != 0 ? c : a.compareTo(b);
  });
  return [for (final i in idx) holdings[i]];
}
