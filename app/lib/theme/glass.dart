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
    this.tint,
  });
  final Widget child;

  /// A colour washed down from the top of the card over its usual fill (the portfolio card's rose). Null for none.
  final Color? tint;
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
        color: tint != null
            ? null
            : (solid
                  ? Tokens.solid
                  : (dense ? Tokens.glassDense : Tokens.glass)),
        gradient: tint == null
            ? null
            : LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [
                  Color.alphaBlend(tint!, solid ? Tokens.solid : Tokens.glass),
                  solid ? Tokens.solid : Tokens.glass,
                ],
                stops: const [0, 0.75],
              ),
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

/// The page ground: near-black with one static rose glow rising from the top. It does not animate.
class AppGround extends StatelessWidget {
  const AppGround({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => ColoredBox(
    color: Tokens.ground,
    child: Stack(
      children: [
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                // one static wash: brightest rose at the top, easing into deep plum that holds to the bottom edge
                colors: [
                  Tokens.glowTop,
                  Tokens.glowMid,
                  Tokens.wash,
                  Tokens.wash.withValues(alpha: 0.22),
                ],
                stops: const [0, 0.28, 0.6, 1],
              ),
            ),
          ),
        ),
        Positioned.fill(child: child),
      ],
    ),
  );
}
