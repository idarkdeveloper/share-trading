import 'dart:math' as math;

import '../data/json_read.dart';
import 'holdings_math.dart';

/// Everything here is worked out from the holdings the server sends (value, quantity, average price, profit and the last
/// 30 daily closes) and from the portfolio's end-of-day value history. Nothing is invented: when the data is too thin the
/// function returns null and the screen says so.

double _mean(List<double> x) => x.reduce((a, b) => a + b) / x.length;

/// Sample standard deviation; null for fewer than 2 numbers.
double? stdev(List<double> x) {
  if (x.length < 2) return null;
  final m = _mean(x);
  final s = x.fold<double>(0, (a, v) => a + (v - m) * (v - m));
  return math.sqrt(s / (x.length - 1));
}

double? _cov(List<double> a, List<double> b) {
  if (a.length != b.length || a.length < 2) return null;
  final ma = _mean(a), mb = _mean(b);
  var s = 0.0;
  for (var i = 0; i < a.length; i++) {
    s += (a[i] - ma) * (b[i] - mb);
  }
  return s / (a.length - 1);
}

/// Pearson correlation of two equal-length series; null when either does not move at all.
double? correlation(List<double> a, List<double> b) {
  final c = _cov(a, b), sa = stdev(a), sb = stdev(b);
  if (c == null || sa == null || sb == null || sa == 0 || sb == 0) return null;
  return (c / (sa * sb)).clamp(-1.0, 1.0);
}

/// Day-to-day changes of a price path, as fractions. A step from a zero or negative price counts as no change.
List<double> pathReturns(List<double> p) => [
  for (var i = 1; i < p.length; i++) p[i - 1] > 0 ? p[i] / p[i - 1] - 1 : 0.0,
];

/// The deepest fall from an earlier high, as a negative fraction (0 when it never fell), and how far below its high the
/// path is now.
({double deepest, double now}) drawdown(List<double> path) {
  var peak = double.negativeInfinity, deepest = 0.0, now = 0.0;
  for (final v in path) {
    if (v > peak) peak = v;
    now = peak > 0 ? v / peak - 1 : 0;
    if (now < deepest) deepest = now;
  }
  return (deepest: deepest, now: now);
}

/// The holdings that can be analysed together: they have a value and a trend line of the same length (the most common
/// one, at least 11 closes). Null unless they hold at least 60% of the total value.
class _Covered {
  _Covered(this.rows, this.weights, this.returns);
  final List<Json> rows;

  /// Each holding's share of the covered value, summing to 1.
  final List<double> weights;
  final List<List<double>> returns;

  /// The portfolio's daily returns with today's weights held fixed.
  List<double> get portfolio {
    final n = returns.first.length;
    return [
      for (var t = 0; t < n; t++)
        Iterable<int>.generate(rows.length)
            .fold<double>(0, (a, i) => a + weights[i] * returns[i][t]),
    ];
  }
}

_Covered? _covered(List<Json> holdings) {
  var total = 0.0;
  final lengths = <int, int>{};
  for (final h in holdings) {
    final v = numAt(h, 'value')?.toDouble();
    if (v == null || v <= 0) continue;
    total += v;
    final n = numsAt(h, 'trend').length;
    if (n >= 11) lengths[n] = (lengths[n] ?? 0) + 1;
  }
  if (total <= 0 || lengths.isEmpty) return null;
  final len = lengths.entries.reduce((a, b) => b.value > a.value ? b : a).key;
  final rows = [
    for (final h in holdings)
      if ((numAt(h, 'value') ?? 0) > 0 && numsAt(h, 'trend').length == len) h,
  ];
  final covered = rows.fold<double>(0, (a, h) => a + numAt(h, 'value')!);
  if (covered / total < 0.6) return null;
  return _Covered(
    rows,
    [for (final h in rows) numAt(h, 'value')! / covered],
    [for (final h in rows) pathReturns(numsAt(h, 'trend'))],
  );
}

class RiskStats {
  const RiskStats({
    required this.closes,
    required this.annualVolatility,
    required this.worstDay,
    required this.bestDay,
    required this.maxDrawdown,
    required this.drawdownNow,
  });

  /// How many daily closes it was worked out from.
  final int closes;
  final double annualVolatility;
  final double worstDay;
  final double bestDay;
  final double maxDrawdown;
  final double drawdownNow;
}

/// Volatility (daily spread times the square root of 252 trading days), best and worst day, and drawdown, for today's
/// holdings over the last closes. Null when too few holdings have a trend line.
RiskStats? riskStats(List<Json> holdings) {
  final c = _covered(holdings);
  if (c == null) return null;
  final r = c.portfolio;
  final sd = stdev(r);
  if (sd == null) return null;
  var level = 1.0;
  final path = [1.0, for (final x in r) level *= 1 + x];
  final dd = drawdown(path);
  return RiskStats(
    closes: r.length + 1,
    annualVolatility: sd * math.sqrt(252),
    worstDay: r.reduce(math.min),
    bestDay: r.reduce(math.max),
    maxDrawdown: dd.deepest,
    drawdownNow: dd.now,
  );
}

/// How closely the biggest holdings move together, day to day: symbols and a square matrix of correlations (null where a
/// holding did not move). Null when fewer than 3 holdings can be compared.
({List<String> symbols, List<List<double?>> matrix})? correlationMatrix(
  List<Json> holdings, {
  int top = 5,
}) {
  final c = _covered(holdings);
  if (c == null) return null;
  final order = List<int>.generate(c.rows.length, (i) => i)
    ..sort((a, b) => c.weights[b].compareTo(c.weights[a]));
  final pick = order
      .where((i) => strAt(c.rows[i], 'symbol') != null)
      .take(top)
      .toList();
  if (pick.length < 3) return null;
  return (
    symbols: [for (final i in pick) strAt(c.rows[i], 'symbol')!],
    matrix: [
      for (final a in pick)
        [
          for (final b in pick)
            a == b ? 1.0 : correlation(c.returns[a], c.returns[b]),
        ],
    ],
  );
}

/// Each holding's share of the portfolio's day-to-day swings (its weight times how it moves with the whole), biggest
/// first. The shares add up to 1. Null when the portfolio never moves or too few holdings have a trend line.
List<({String symbol, double weight, double share})>? riskContributions(
  List<Json> holdings,
) {
  final c = _covered(holdings);
  if (c == null) return null;
  final rp = c.portfolio;
  final v = stdev(rp);
  if (v == null || v == 0) return null;
  final out = <({String symbol, double weight, double share})>[];
  for (var i = 0; i < c.rows.length; i++) {
    final s = strAt(c.rows[i], 'symbol');
    final cv = _cov(c.returns[i], rp);
    if (s == null || cv == null) continue;
    out.add((
      symbol: s,
      weight: c.weights[i],
      share: c.weights[i] * cv / (v * v),
    ));
  }
  out.sort((a, b) => b.share.compareTo(a.share));
  return out;
}

enum StressGroup { all, largest, top3 }

/// The portfolio's change if the [group] of holdings moves by [shock] (0.1 = up 10%) and every other holding stays flat.
/// It is arithmetic on today's weights, not a forecast. Null when no holding has a value.
double? stressImpact(
  List<Json> holdings,
  HoldingsSummary s,
  StressGroup group,
  double shock,
) {
  final w = [
    for (final h in holdings)
      if (weightOf(h, s) != null) weightOf(h, s)!,
  ]..sort((a, b) => b.compareTo(a));
  if (w.isEmpty) return null;
  final hit = switch (group) {
    StressGroup.all => w.fold<double>(0, (a, b) => a + b),
    StressGroup.largest => w.first,
    StressGroup.top3 => w.take(3).fold<double>(0, (a, b) => a + b),
  };
  return hit * shock;
}

/// 1 divided by the sum of squared shares: how many equal-sized holdings the portfolio behaves like. 11 equal holdings
/// give 11; one holding holding almost everything gives close to 1. Null when no holding has a value.
double? effectiveHoldings(List<Json> holdings, HoldingsSummary s) {
  final w = [
    for (final h in holdings)
      if (weightOf(h, s) != null) weightOf(h, s)!,
  ];
  final total = w.fold<double>(0, (a, b) => a + b);
  if (w.isEmpty || total <= 0) return null;
  final hhi = w.fold<double>(0, (a, b) => a + (b / total) * (b / total));
  return hhi == 0 ? null : 1 / hhi;
}

/// Profit or loss in rupees by holding, biggest gain first. Holdings with no profit figure are left out.
List<({String symbol, double pl})> contributions(List<Json> holdings) {
  final out = [
    for (final h in holdings)
      if (strAt(h, 'symbol') != null && numAt(h, 'pl') != null)
        (symbol: strAt(h, 'symbol')!, pl: numAt(h, 'pl')!.toDouble()),
  ]..sort((a, b) => b.pl.compareTo(a.pl));
  return out;
}

/// The change in the portfolio's value from one month's last recorded day to the next, oldest first. It includes any
/// money added or taken out, because the history holds values only. A month needs a month before it to be compared with.
List<({int year, int month, double change})> monthlyChanges(
  List<(DateTime, double)> points,
) {
  final sorted = [...points]..sort((a, b) => a.$1.compareTo(b.$1));
  final ends = <(int, int), double>{};
  for (final p in sorted) {
    ends[(p.$1.year, p.$1.month)] =
        p.$2; // later days overwrite earlier ones: the month's last value
  }
  final keys = ends.keys.toList();
  return [
    for (var i = 1; i < keys.length; i++)
      if (ends[keys[i - 1]]! > 0)
        (
          year: keys[i].$1,
          month: keys[i].$2,
          change: ends[keys[i]]! / ends[keys[i - 1]]! - 1,
        ),
  ];
}
