import 'package:flutter/foundation.dart' show listEquals;
import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// A small trend line: a 2 px line with a faint fade beneath it and a marker on the latest point. It shows direction, not
/// size, so always put the signed number beside it. Fewer than two points draws nothing.
class Sparkline extends StatelessWidget {
  const Sparkline(
    this.points, {
    super.key,
    required this.color,
    this.height = 28,
    this.fill = true,
    this.endDot = false,
  });
  final List<double> points;
  final Color color;
  final double height;
  final bool fill;
  final bool endDot;

  @override
  Widget build(BuildContext context) {
    if (points.length < 2) return SizedBox(height: height);
    return ExcludeSemantics(
      child: SizedBox(
        height: height,
        width: double.infinity,
        child: CustomPaint(painter: _P(points, color, fill, endDot)),
      ),
    );
  }
}

class _P extends CustomPainter {
  _P(this.p, this.c, this.fill, this.dot);
  final List<double> p;
  final Color c;
  final bool fill;
  final bool dot;

  static const double _dotR = 4; // an 8 px marker

  @override
  void paint(Canvas canvas, Size s) {
    final lo = p.reduce((a, b) => a < b ? a : b),
        hi = p.reduce((a, b) => a > b ? a : b);
    final span = hi - lo;
    final inset = dot ? _dotR : 2.0;
    final w = s.width - (dot ? _dotR : 0);
    double xAt(int i) => w * i / (p.length - 1);
    // a flat series sits on the middle line instead of the floor
    double yAt(double v) => span == 0
        ? s.height / 2
        : s.height - inset - (v - lo) / span * (s.height - 2 * inset);

    final line = Path();
    for (var i = 0; i < p.length; i++) {
      final x = xAt(i), y = yAt(p[i]);
      i == 0 ? line.moveTo(x, y) : line.lineTo(x, y);
    }

    if (fill) {
      final area = Path.from(line)
        ..lineTo(xAt(p.length - 1), s.height)
        ..lineTo(0, s.height)
        ..close();
      canvas.drawPath(
        area,
        Paint()
          ..shader = LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [c.withValues(alpha: 0.26), c.withValues(alpha: 0)],
          ).createShader(Rect.fromLTWH(0, 0, s.width, s.height)),
      );
    }

    canvas.drawPath(
      line,
      Paint()
        ..color = c
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );

    if (dot) {
      final at = Offset(xAt(p.length - 1), yAt(p.last));
      // a ring in the card's own dark keeps the marker clear of the line it sits on
      canvas.drawCircle(at, _dotR + 1.5, Paint()..color = Tokens.solid);
      canvas.drawCircle(at, _dotR, Paint()..color = c);
    }
  }

  @override
  bool shouldRepaint(_P o) =>
      !listEquals(o.p, p) || o.c != c || o.fill != fill || o.dot != dot;
}
