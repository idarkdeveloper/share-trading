import 'package:material_ui/material_ui.dart';

/// A small trend line. Fewer than two points draws nothing.
class Sparkline extends StatelessWidget {
  const Sparkline(
    this.points, {
    super.key,
    required this.color,
    this.height = 28,
  });
  final List<double> points;
  final Color color;
  final double height;

  @override
  Widget build(BuildContext context) {
    if (points.length < 2) return SizedBox(height: height);
    return ExcludeSemantics(
      child: SizedBox(
        height: height,
        width: double.infinity,
        child: CustomPaint(painter: _P(points, color)),
      ),
    );
  }
}

class _P extends CustomPainter {
  _P(this.p, this.c);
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
          y = s.height - (p[i] - lo) / span * (s.height - 4) - 2;
      i == 0 ? path.moveTo(x, y) : path.lineTo(x, y);
    }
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
  bool shouldRepaint(_P o) => o.p != p || o.c != c;
}
