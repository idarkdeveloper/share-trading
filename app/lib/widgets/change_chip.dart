import 'package:material_ui/material_ui.dart';

import '../theme/format.dart';
import '../theme/tokens.dart';
import 'figure_text.dart';

/// A change as a small tinted pill: the sign and arrow are in the text, so the colour is never the only signal.
/// The tint is faint on purpose; theme_test.dart keeps the text on it at 4.5:1 or better.
class ChangeChip extends StatelessWidget {
  const ChangeChip(this.text, this.tone, {super.key, this.outlined = false});
  final String text;
  final Tone tone;

  /// A thin outline in the same colour, for a pill that stands alone on a card (the big total's change).
  final bool outlined;

  static const double tintAlpha = 0.12;

  @override
  Widget build(BuildContext context) {
    final c = toneColor(tone);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: c.withValues(alpha: tintAlpha),
        borderRadius: BorderRadius.circular(Tokens.radius),
        border: outlined ? Border.all(color: c.withValues(alpha: 0.5)) : null,
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        // shrinks rather than being cut off when the phone's text size is turned up
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(
            text,
            maxLines: 1,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: c,
              fontFeatures: tabular,
            ),
          ),
        ),
      ),
    );
  }
}
