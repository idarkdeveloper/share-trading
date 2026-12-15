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
