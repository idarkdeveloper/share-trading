import 'dart:math' as math;

import '../data/json_read.dart';

/// Arithmetic for the stock page. All of it is worked out on the phone from the stock feed (price, the daily candles and
/// the holding). Nothing is estimated beyond what the data says, and every function returns null when it lacks the days
/// or figures it needs.

// ───────────────────────────── Your position ─────────────────────────────

class Position {
  const Position({required this.qty, required this.avg, required this.price});
  final double qty, avg, price;

  double get invested => qty * avg;
  double get value => qty * price;
  double get pl => value - invested;

  /// Profit or loss as a fraction of what was put in; null when nothing was invested.
  double? get plPct => invested > 0 ? pl / invested : null;

  /// How much the price must rise, as a fraction, to get back to the average cost. Null when it is already there or above.
  double? get breakEvenRise =>
      price > 0 && avg > price ? avg / price - 1 : null;
}

/// The position from the feed's `holding` and `price`, or null when you do not hold it or a figure is missing.
Position? positionOf(Json? holding, num? price) {
  final q = numAt(holding, 'qty'), a = numAt(holding, 'avg_price');
  if (q == null ||
      a == null ||
      price == null ||
      q <= 0 ||
      a <= 0 ||
      price <= 0) {
    return null;
  }
  return Position(
    qty: q.toDouble(),
    avg: a.toDouble(),
    price: price.toDouble(),
  );
}

/// How many shares are held whatever the price: a holding with no price is still a holding. Null when none are.
double? heldShares(Json? holding) {
  final q = numAt(holding, 'qty');
  return q == null || q <= 0 ? null : q.toDouble();
}

/// The rows of one chart range. A week is 5 trading days and a month 21, counted as on the Holdings page: the change over
/// them starts at the close before the first, so a week needs 6 rows and a month 22 (fewer when there are no more).
List<Json> rangeRows(Json? candles, String range) {
  final sessions = const {'1W': 5, '1M': 21}[range];
  if (sessions == null) {
    return rowsAt(
      candles,
      const {'1D': '1d', '1Y': '1y', 'Max': 'max'}[range] ?? '-',
    );
  }
  for (final key in ['1y', '1m', '1w']) {
    final r = rowsAt(candles, key);
    if (r.isNotEmpty && (key != '1y' || r.length > sessions)) {
      return r.length <= sessions + 1 ? r : r.sublist(r.length - sessions - 1);
    }
  }
  return const [];
}

/// Adding [n] more shares at today's price: what it costs (before charges), the shares held afterwards and the new
/// average cost. With no position yet, the average is just the price.
({double cost, double shares, double average}) addShares(
  double qty,
  double avg,
  double price,
  int n,
) {
  final shares = qty + n;
  return (
    cost: n * price,
    shares: shares,
    average: shares > 0 ? (qty * avg + n * price) / shares : price,
  );
}

/// Profit or loss on the shares you hold if the price moved by [move] (0.1 = up 10%) from today.
double pnlAfterMove(Position p, double move) =>
    p.qty * (p.price * (1 + move) - p.avg);

// ───────────────────────────── Indicators ─────────────────────────────

double _mean(List<double> x) => x.reduce((a, b) => a + b) / x.length;

/// The average of the last [n] values, or null with fewer than [n].
double? sma(List<double> c, int n) =>
    c.length < n || n <= 0 ? null : _mean(c.sublist(c.length - n));

/// The exponential average, one value per input from the [n]th on (the first is the plain average of the first [n]).
List<double> ema(List<double> c, int n) {
  if (c.length < n || n <= 0) return const [];
  final k = 2 / (n + 1);
  var e = _mean(c.sublist(0, n));
  final out = [e];
  for (var i = n; i < c.length; i++) {
    e = c[i] * k + e * (1 - k);
    out.add(e);
  }
  return out;
}

/// Relative strength index over [n] days, Wilder's smoothing, 0 to 100. Needs n + 1 closes.
double? rsi(List<double> c, [int n = 14]) {
  if (c.length < n + 1) return null;
  var gain = 0.0, loss = 0.0;
  for (var i = 1; i <= n; i++) {
    final d = c[i] - c[i - 1];
    if (d > 0) {
      gain += d;
    } else {
      loss -= d;
    }
  }
  gain /= n;
  loss /= n;
  for (var i = n + 1; i < c.length; i++) {
    final d = c[i] - c[i - 1];
    gain = (gain * (n - 1) + (d > 0 ? d : 0)) / n;
    loss = (loss * (n - 1) + (d < 0 ? -d : 0)) / n;
  }
  if (loss == 0) return gain == 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

/// MACD (12 and 26 day averages), its 9-day signal line and the gap between them. Needs 35 closes.
({double macd, double signal, double histogram})? macd(List<double> c) {
  if (c.length < 35) return null;
  final fast = ema(c, 12), slow = ema(c, 26);
  // fast starts at index 11 and slow at index 25: line them up on the days slow has
  final line = [for (var i = 0; i < slow.length; i++) fast[i + 14] - slow[i]];
  final sig = ema(line, 9);
  if (sig.isEmpty) return null;
  return (macd: line.last, signal: sig.last, histogram: line.last - sig.last);
}

/// Bollinger bands: the [n]-day average plus and minus [k] standard deviations.
({double middle, double upper, double lower})? bollinger(
  List<double> c, [
  int n = 20,
  double k = 2,
]) {
  if (c.length < n) return null;
  final w = c.sublist(c.length - n);
  final m = _mean(w);
  final sd = math.sqrt(w.fold<double>(0, (a, v) => a + (v - m) * (v - m)) / n);
  return (middle: m, upper: m + k * sd, lower: m - k * sd);
}

/// Average true range over [n] days (Wilder): the typical size of a day's move in rupees. Needs n + 1 days.
double? atr(List<double> h, List<double> l, List<double> c, [int n = 14]) {
  if (h.length != l.length || h.length != c.length || c.length < n + 1) {
    return null;
  }
  final tr = [
    for (var i = 1; i < c.length; i++)
      math.max(
        h[i] - l[i],
        math.max((h[i] - c[i - 1]).abs(), (l[i] - c[i - 1]).abs()),
      ),
  ];
  var a = _mean(tr.sublist(0, n));
  for (var i = n; i < tr.length; i++) {
    a = (a * (n - 1) + tr[i]) / n;
  }
  return a;
}

/// Highest high and lowest low over the last [days] candles (a trading year is about 250), and how many candles it used.
({double high, double low, int days})? yearRange(
  List<double> highs,
  List<double> lows, [
  int days = 250,
]) {
  if (highs.isEmpty || highs.length != lows.length) return null;
  final from = highs.length > days ? highs.length - days : 0;
  return (
    high: highs.sublist(from).reduce(math.max),
    low: lows.sublist(from).reduce(math.min),
    days: highs.length - from,
  );
}

/// How jumpy the closes have been: the spread of daily changes scaled to a year (times the square root of 252).
double? annualVolatility(List<double> c) {
  if (c.length < 11) return null;
  final r = [
    for (var i = 1; i < c.length; i++)
      if (c[i - 1] > 0) c[i] / c[i - 1] - 1,
  ];
  if (r.length < 10) return null;
  final m = _mean(r);
  final sd = math.sqrt(
    r.fold<double>(0, (a, v) => a + (v - m) * (v - m)) / (r.length - 1),
  );
  return sd * math.sqrt(252);
}

/// The latest day's volume as a multiple of the average of the [n] days before it. Null when it cannot be worked out.
double? volumeRatio(List<double> v, [int n = 20]) {
  if (v.length < n + 1) return null;
  final avg = _mean(v.sublist(v.length - 1 - n, v.length - 1));
  return avg > 0 ? v.last / avg : null;
}

/// A column of the candle rows (`c`, `h`, `l` or `v`) as numbers, skipping rows without a usable value.
List<double> candleColumn(List<Json> rows, String key) => [
  for (final r in rows)
    if (numAt(r, key) != null && numAt(r, key)!.isFinite)
      numAt(r, key)!.toDouble(),
];
