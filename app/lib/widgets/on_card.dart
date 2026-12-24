import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// A small dark card for a line of text that would otherwise sit on the bare glow. Only the main text colour may sit
/// directly on the glow; muted, coloured and status text goes on a card.
class OnCard extends StatelessWidget {
  const OnCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
  });
  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: Tokens.glassDense,
      borderRadius: BorderRadius.circular(Tokens.radius),
    ),
    child: Padding(padding: padding, child: child),
  );
}
