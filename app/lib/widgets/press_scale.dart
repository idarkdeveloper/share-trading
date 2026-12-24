import 'package:material_ui/material_ui.dart';

import '../theme/glass.dart';

/// A tiny press response for a tappable card: it sinks to 98% while a finger is down and springs back. Only a transform,
/// so nothing around it moves. Off when the phone asks for less motion or the app's "Reduce effects" is on.
class PressScale extends StatefulWidget {
  const PressScale({super.key, required this.child, this.scale = 0.98});
  final Widget child;
  final double scale;

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _down = false;

  void _set(bool v) {
    if (_down != v && mounted) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) {
    final calm =
        MediaQuery.maybeDisableAnimationsOf(context) == true ||
        EffectsScope.of(context);
    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: (_) => _set(true),
      onPointerUp: (_) => _set(false),
      onPointerCancel: (_) => _set(false),
      child: AnimatedScale(
        scale: _down && !calm ? widget.scale : 1,
        duration: Duration(milliseconds: _down ? 90 : 180),
        curve: Curves.easeOut,
        child: widget.child,
      ),
    );
  }
}
