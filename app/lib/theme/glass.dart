import 'dart:ui';

import 'package:material_ui/material_ui.dart';

import 'tokens.dart';

/// The "Reduce effects" app setting, passed down the tree.
class EffectsScope extends InheritedWidget {
  const EffectsScope({super.key, required this.reduce, required super.child});
  final bool reduce;
  static bool of(BuildContext c) =>
      c.dependOnInheritedWidgetOfExactType<EffectsScope>()?.reduce ?? false;
  @override
  bool updateShouldNotify(EffectsScope old) => old.reduce != reduce;
}

/// A glass panel. Solid when the phone asks for high contrast or the app setting reduces effects.
class Glass extends StatelessWidget {
  const Glass({
    super.key,
    required this.child,
    this.dense = false,
    this.padding = const EdgeInsets.all(16),
    this.radius = Tokens.radius,
  });
  final Widget child;
  final bool dense;
  final EdgeInsets padding;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final solid =
        MediaQuery.maybeHighContrastOf(context) == true ||
        EffectsScope.of(context);
    final shape = BorderRadius.circular(radius);
    final box = DecoratedBox(
      decoration: BoxDecoration(
        color: solid
            ? Tokens.solid
            : (dense ? Tokens.glassDense : Tokens.glass),
        borderRadius: shape,
        border: Border.all(color: Tokens.edge),
      ),
      child: Padding(padding: padding, child: child),
    );
    if (solid) return box;
    return ClipRRect(
      borderRadius: shape,
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: Tokens.blur, sigmaY: Tokens.blur),
        child: box,
      ),
    );
  }
}

/// The page ground: one still picture, three soft lights. It does not animate.
class AppGround extends StatelessWidget {
  const AppGround({super.key, required this.child});
  final Widget child;

  static Widget _light(Alignment at, Color c, double radius) => Positioned.fill(
    child: DecoratedBox(
      decoration: BoxDecoration(
        gradient: RadialGradient(
          center: at,
          radius: radius,
          colors: [c, c.withAlpha(0)],
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => ColoredBox(
    color: Tokens.ground,
    child: Stack(
      children: [
        _light(const Alignment(-0.9, -0.95), Tokens.lightBlue, 1.0),
        _light(const Alignment(1.1, -0.1), Tokens.lightTeal, 0.9),
        _light(const Alignment(-1.0, 1.0), Tokens.lightIndigo, 1.0),
        Positioned.fill(child: child),
      ],
    ),
  );
}
