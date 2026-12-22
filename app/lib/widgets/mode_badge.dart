import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import 'status_pill.dart';

/// The mode badge. The text is the server's, shown unchanged; the phone never works the mode out.
/// For `stopped` the label is the word STOPPED and the server's sentence sits beneath it.
class ModeBadge extends StatelessWidget {
  const ModeBadge({super.key, required this.badge, required this.text});
  final String badge;
  final String text;

  bool get stopped => badge == 'stopped';
  Color get color => colorFor(badge);

  /// The colour that goes with a server badge (also used by the Home header's status dot, which always has words beside it).
  static Color colorFor(String badge) =>
      (badge == 'auto' || badge == 'stopped') ? Tokens.loss : Tokens.warning;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    label: stopped ? 'STOPPED. $text' : text,
    child: ExcludeSemantics(
      // its own dark card: this sits at the very top, over the brightest part of the glow
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: Tokens.glassDense,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Padding(
          padding: const EdgeInsets.all(6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              StatusPill(stopped ? 'STOPPED' : text, color: color),
              if (stopped)
                Padding(
                  padding: const EdgeInsets.fromLTRB(6, 4, 6, 2),
                  child: Text(
                    text,
                    style: const TextStyle(fontSize: 12, color: Tokens.loss),
                  ),
                ),
            ],
          ),
        ),
      ),
    ),
  );
}
