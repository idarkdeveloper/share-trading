import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../theme/glass.dart';

/// The first rows of a list rise a little and fade in one after another, 40 ms apart. Rows past the first screenful, and
/// everything when the phone asks for less motion or "Reduce effects" is on, simply appear. Only opacity and position move.
class Entrance extends StatefulWidget {
  const Entrance({super.key, required this.index, required this.child});
  final int index;
  final Widget child;

  /// Rows with an index at or past this one do not animate (they are off the first screen anyway).
  static const int animatedRows = 10;

  @override
  State<Entrance> createState() => _EntranceState();
}

class _EntranceState extends State<Entrance>
    with SingleTickerProviderStateMixin {
  static const _stepMs = 40, _durMs = 260, _maxStagger = 8;
  late final int _delayMs = math.min(widget.index, _maxStagger) * _stepMs;
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: Duration(milliseconds: _delayMs + _durMs),
  );
  late final Animation<double> _a = CurvedAnimation(
    parent: _c,
    curve: Interval(
      _delayMs / (_delayMs + _durMs),
      1,
      curve: Curves.easeOutCubic,
    ),
  );
  late final Animation<Offset> _slide = Tween<Offset>(
    begin: const Offset(0, 0.1),
    end: Offset.zero,
  ).animate(_a);
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    final calm =
        MediaQuery.maybeDisableAnimationsOf(context) == true ||
        EffectsScope.of(context) ||
        widget.index >= Entrance.animatedRows;
    if (calm) {
      _c.value = 1;
    } else {
      _c.forward();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FadeTransition(
    opacity: _a,
    child: SlideTransition(position: _slide, child: widget.child),
  );
}
