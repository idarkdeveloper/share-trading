import 'package:material_ui/material_ui.dart';

import '../theme/format.dart';
import '../theme/tokens.dart';

/// A closing-price line. With fewer than two points it says "No price history" and draws no chart.
class PriceChart extends StatelessWidget {
  const PriceChart(this.closes, {super.key, this.height = 160});
  final List<double> closes;
  final double height;

  @override
  Widget build(BuildContext context) {
    if (closes.length < 2) {
      return SizedBox(
        height: height,
        child: const Center(
          child: Text(
            'No price history',
            style: TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        ),
      );
    }
    final up = closes.last >= closes.first;
    final color = up ? Tokens.profit : Tokens.loss;
    return Semantics(
      label:
          'Price chart. From ${formatInr(closes.first)} to ${formatInr(closes.last)}, ${up ? 'up' : 'down'}.',
      child: ExcludeSemantics(
        child: Column(
          children: [
            SizedBox(
              height: height,
              width: double.infinity,
              child: CustomPaint(painter: _Line(closes, color)),
            ),
            const SizedBox(height: 4),
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 12,
              runSpacing: 2,
              children: [
                Text(
                  '${up ? '▲' : '▼'} ${formatInr(closes.first)} → ${formatInr(closes.last)}',
                  style: TextStyle(fontSize: 12, color: color),
                ),
                Text(
                  'low ${formatInr(closes.reduce((a, b) => a < b ? a : b))}  high ${formatInr(closes.reduce((a, b) => a > b ? a : b))}',
                  style: const TextStyle(fontSize: 12, color: Tokens.muted),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _Line extends CustomPainter {
  _Line(this.p, this.c);
  final List<double> p;
  final Color c;

  @override
  void paint(Canvas canvas, Size s) {
    final lo = p.reduce((a, b) => a < b ? a : b),
        hi = p.reduce((a, b) => a > b ? a : b);
    final span = hi - lo == 0 ? 1 : hi - lo;
    final path = Path();
    for (var i = 0; i < p.length; i++) {
      final x = s.width * i / (p.length - 1),
          y = s.height - (p[i] - lo) / span * (s.height - 8) - 4;
      i == 0 ? path.moveTo(x, y) : path.lineTo(x, y);
    }
    final fill = Path.from(path)
      ..lineTo(s.width, s.height)
      ..lineTo(0, s.height)
      ..close();
    canvas.drawPath(fill, Paint()..color = c.withAlpha(36));
    canvas.drawPath(
      path,
      Paint()
        ..color = c
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(_Line o) => o.p != p || o.c != c;
}

/// Candlesticks (open, high, low, close). Fewer than two candles says "No price history" and draws nothing.
class CandleChart extends StatelessWidget {
  const CandleChart(this.rows, {super.key, this.height = 160});
  final List<Map<String, dynamic>> rows;
  final double height;

  static List<Map<String, dynamic>> usable(List<Map<String, dynamic>> r) => [
    for (final x in r)
      if ([
        'o',
        'h',
        'l',
        'c',
      ].every((k) => x[k] is num && (x[k] as num).isFinite))
        x,
  ];

  @override
  Widget build(BuildContext context) {
    final c = usable(rows);
    if (c.length < 2) {
      return SizedBox(
        height: height,
        child: const Center(
          child: Text(
            'No price history',
            style: TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        ),
      );
    }
    final up = (c.last['c'] as num) >= (c.first['c'] as num);
    return Semantics(
      label:
          'Candlestick chart of ${c.length} days. ${up ? 'Up' : 'Down'} overall.',
      child: ExcludeSemantics(
        child: SizedBox(
          height: height,
          width: double.infinity,
          child: CustomPaint(painter: _Candles(c)),
        ),
      ),
    );
  }
}

class _Candles extends CustomPainter {
  _Candles(this.c);
  final List<Map<String, dynamic>> c;

  @override
  void paint(Canvas canvas, Size s) {
    final hi = c
        .map((x) => (x['h'] as num).toDouble())
        .reduce((a, b) => a > b ? a : b);
    final lo = c
        .map((x) => (x['l'] as num).toDouble())
        .reduce((a, b) => a < b ? a : b);
    final span = hi - lo == 0 ? 1 : hi - lo;
    double y(num v) => s.height - (v - lo) / span * (s.height - 8) - 4;
    final slot = s.width / c.length, body = (slot * 0.6).clamp(2.0, 14.0);
    for (var i = 0; i < c.length; i++) {
      final o = c[i]['o'] as num, cl = c[i]['c'] as num;
      final color = cl >= o ? Tokens.profit : Tokens.loss;
      final x = slot * i + slot / 2;
      final p = Paint()
        ..color = color
        ..strokeWidth = 1.5;
      canvas.drawLine(
        Offset(x, y(c[i]['h'] as num)),
        Offset(x, y(c[i]['l'] as num)),
        p,
      );
      final top = y(o > cl ? o : cl), bottom = y(o > cl ? cl : o);
      canvas.drawRect(
        Rect.fromLTRB(
          x - body / 2,
          top,
          x + body / 2,
          bottom < top + 1 ? top + 1 : bottom,
        ),
        p..style = PaintingStyle.fill,
      );
    }
  }

  @override
  bool shouldRepaint(_Candles o) => o.c != c;
}

/// High, low, average volume and the change over the range, read from the candles. Missing values say "Not available".
class RangeStats extends StatelessWidget {
  const RangeStats(this.rows, {super.key});
  final List<Map<String, dynamic>> rows;

  @override
  Widget build(BuildContext context) {
    final c = CandleChart.usable(rows);
    String hi = notAvailable,
        lo = notAvailable,
        vol = notAvailable,
        chg = notAvailable;
    Color chgColor = Tokens.muted;
    if (c.isNotEmpty) {
      hi = formatInr(
        c
            .map((x) => (x['h'] as num).toDouble())
            .reduce((a, b) => a > b ? a : b),
      );
      lo = formatInr(
        c
            .map((x) => (x['l'] as num).toDouble())
            .reduce((a, b) => a < b ? a : b),
      );
      final v = [
        for (final x in c)
          if (x['v'] is num && (x['v'] as num).isFinite)
            (x['v'] as num).toDouble(),
      ];
      if (v.isNotEmpty) {
        vol = formatInr(v.reduce((a, b) => a + b) / v.length)
            .replaceFirst('₹', '');
      }
      final first = (c.first['c'] as num).toDouble(),
          last = (c.last['c'] as num).toDouble();
      if (first != 0) {
        final s = formatSigned(last / first - 1, percent: true);
        chg = s.text;
        chgColor = s.tone == Tone.profit
            ? Tokens.profit
            : (s.tone == Tone.loss ? Tokens.loss : Tokens.muted);
      }
    }
    Widget cell(String label, String value, [Color color = Tokens.text]) =>
        SizedBox(
          width: 140,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: const TextStyle(fontSize: 12, color: Tokens.muted),
              ),
              Text(
                value,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: color,
                ),
              ),
            ],
          ),
        );
    return Wrap(
      spacing: 12,
      runSpacing: 8,
      children: [
        cell('High', hi),
        cell('Low', lo),
        cell('Average volume', vol),
        cell('Change over range', chg, chgColor),
      ],
    );
  }
}
