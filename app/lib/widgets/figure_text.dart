import 'package:material_ui/material_ui.dart';

import '../theme/format.dart';
import '../theme/tokens.dart';

/// A number that shrinks instead of being cut off. A missing value shows "Not available", never 0.
class FigureText extends StatelessWidget {
  const FigureText(
    this.text, {
    super.key,
    this.size = 14,
    this.color = Tokens.text,
    this.bold = false,
    this.align = Alignment.centerLeft,
  });
  final String? text;
  final double size;
  final Color color;
  final bool bold;
  final Alignment align;

  @override
  Widget build(BuildContext context) => FittedBox(
    fit: BoxFit.scaleDown,
    alignment: align,
    child: Text(
      text ?? notAvailable,
      maxLines: 1,
      style: TextStyle(
        fontSize: size,
        color: color,
        fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
        fontFeatures: tabular,
      ),
    ),
  );
}

Color toneColor(Tone t) => switch (t) {
  Tone.profit => Tokens.profit,
  Tone.loss => Tokens.loss,
  _ => Tokens.muted,
};
