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

/// A flat panel: one fill and a thin line around it.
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
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: dense ? Tokens.glassDense : Tokens.glass,
      borderRadius: BorderRadius.circular(radius),
      border: Border.all(color: Tokens.edge),
    ),
    child: Padding(padding: padding, child: child),
  );
}

/// The page ground.
class AppGround extends StatelessWidget {
  const AppGround({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) =>
      ColoredBox(color: Tokens.ground, child: child);
}
