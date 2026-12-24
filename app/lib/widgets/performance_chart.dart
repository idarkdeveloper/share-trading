import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// One point of a performance chart: its value and the words for when it was ("14 Dec").
class ChartPoint {
  const ChartPoint(this.value, this.label);
  final double value;
  final String label;
}

/// An area chart with faint guide lines and a marker on the latest point. Dragging a finger along it reads off the value
/// and date at that spot; letting go returns to the latest. Fewer than two points draws nothing.
class PerformanceChart extends StatefulWidget {
  const PerformanceChart({
    super.key,
    required this.points,
    required this.color,
    required this.format,
    this.height = 132,
    this.hideValues = false,
    this.compare,
    this.compareName,
  });
  final List<ChartPoint> points;

  /// A second series on the same scale, one value per point (null where it has none), drawn as a dashed grey line.
  final List<double?>? compare;

  /// What [compare] is ("invested"): then the read-out gives its value too.
  final String? compareName;
  final Color color;

  /// Turns a value into words (the rupee format); kept out of here so the chart stays a drawing.
  final String Function(double) format;
  final double height;

  /// When amounts are hidden the shape still shows but the read-out does not.
  final bool hideValues;

  @override
  State<PerformanceChart> createState() => _PerformanceChartState();
}

class _PerformanceChartState extends State<PerformanceChart> {
  int? _at;

  void _scrub(double x, double w) {
    final n = widget.points.length;
    if (n < 2 || w <= 0) return;
    final i = (x / w * (n - 1)).round().clamp(0, n - 1);
    if (i != _at) setState(() => _at = i);
  }

  void _end() {
    if (_at != null) setState(() => _at = null);
  }

  @override
  Widget build(BuildContext context) {
    final pts = widget.points;
    if (pts.length < 2) return SizedBox(height: widget.height);
    final at = (_at ?? pts.length - 1).clamp(0, pts.length - 1);
    final other = widget.compareName == null
        ? null
        : widget.compare?.elementAtOrNull(at);
    final read = [
      widget.format(pts[at].value),
      if (other != null) '${widget.compareName} ${widget.format(other)}',
      if (pts[at].label.isNotEmpty) pts[at].label,
    ].join(' · ');
    return LayoutBuilder(
      builder: (context, box) => GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTapDown: (d) => _scrub(d.localPosition.dx, box.maxWidth),
        onTapUp: (_) => _end(),
        onHorizontalDragStart: (d) => _scrub(d.localPosition.dx, box.maxWidth),
        onHorizontalDragUpdate: (d) => _scrub(d.localPosition.dx, box.maxWidth),
        onHorizontalDragEnd: (_) => _end(),
        onHorizontalDragCancel: _end,
        child: SizedBox(
          height: widget.height,
          width: double.infinity,
          child: Stack(
            children: [
              Positioned.fill(
                child: ExcludeSemantics(
                  child: CustomPaint(
                    painter: _ChartPainter(
                      pts,
                      widget.color,
                      _at,
                      widget.compare,
                    ),
                  ),
                ),
              ),
              if (_at != null && !widget.hideValues)
                Positioned(
                  top: 0,
                  left: 0,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: Tokens.glassDense,
                      borderRadius: BorderRadius.circular(Tokens.radius),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 4,
                      ),
                      child: Text(
                        read,
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: Tokens.text,
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ChartPainter extends CustomPainter {
  _ChartPainter(this.p, this.c, this.at, this.cmp);
  final List<ChartPoint> p;
  final Color c;
  final int? at;
  final List<double?>? cmp;

  static const double _top = 16, _bottom = 6, _side = 5;

  @override
  void paint(Canvas canvas, Size s) {
    var lo = p.first.value, hi = p.first.value;
    for (final e in p) {
      if (e.value < lo) lo = e.value;
      if (e.value > hi) hi = e.value;
    }
    final other = cmp != null && cmp!.length == p.length ? cmp! : null;
    for (final v in other ?? const <double?>[]) {
      if (v == null) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    final span = hi - lo;
    final plotH = s.height - _top - _bottom;
    double xAt(int i) => _side + (s.width - 2 * _side) * i / (p.length - 1);
    double yAt(double v) =>
        span == 0 ? _top + plotH / 2 : _top + plotH - (v - lo) / span * plotH;

    // four faint guide lines, kept quiet so the line is what you read
    final grid = Paint()
      ..color = Tokens.edge.withValues(alpha: 0.45)
      ..strokeWidth = 1;
    for (var k = 0; k < 4; k++) {
      final y = _top + plotH * k / 3;
      canvas.drawLine(Offset(0, y), Offset(s.width, y), grid);
    }

    final line = Path();
    for (var i = 0; i < p.length; i++) {
      final x = xAt(i), y = yAt(p[i].value);
      i == 0 ? line.moveTo(x, y) : line.lineTo(x, y);
    }
    final area = Path.from(line)
      ..lineTo(xAt(p.length - 1), s.height)
      ..lineTo(xAt(0), s.height)
      ..close();
    canvas.drawPath(
      area,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [c.withValues(alpha: 0.32), c.withValues(alpha: 0)],
        ).createShader(Rect.fromLTWH(0, 0, s.width, s.height)),
    );
    canvas.drawPath(
      line,
      Paint()
        ..color = c
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );

    if (other != null) {
      // the comparison line: dashed and grey, so it is told apart by its shape as well as its colour
      final path = Path();
      var started = false;
      for (var k = 0; k < other.length; k++) {
        final v = other[k];
        if (v == null) continue;
        started ? path.lineTo(xAt(k), yAt(v)) : path.moveTo(xAt(k), yAt(v));
        started = true;
      }
      final pen = Paint()
        ..color = Tokens.muted
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.5;
      for (final m in path.computeMetrics()) {
        for (var d = 0.0; d < m.length; d += 9) {
          canvas.drawPath(m.extractPath(d, d + 5), pen);
        }
      }
    }

    final i = at ?? p.length - 1;
    final mark = Offset(xAt(i), yAt(p[i].value));
    if (at != null) {
      canvas.drawLine(
        Offset(mark.dx, _top),
        Offset(mark.dx, s.height),
        Paint()
          ..color = Tokens.text.withValues(alpha: 0.35)
          ..strokeWidth = 1,
      );
    }
    canvas.drawCircle(mark, 6, Paint()..color = Tokens.solid);
    canvas.drawCircle(mark, 4.5, Paint()..color = c);
  }

  @override
  bool shouldRepaint(_ChartPainter o) =>
      o.p != p || o.c != c || o.at != at || o.cmp != cmp;
}
