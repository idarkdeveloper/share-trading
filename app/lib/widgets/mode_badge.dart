import 'package:material_ui/material_ui.dart';

import '../data/view_store.dart';
import '../theme/format.dart';
import '../theme/tokens.dart';
import 'status_pill.dart';

/// Why the shown mode may not be the mode now, or null when the server said it just now. An old or saved mode must never
/// look like a current one: it is what says whether real orders can be placed.
String? modeDoubt(ViewState s, DateTime now) {
  if (s.data == null || s.confirmedAt(now)) return null;
  final from = formatIst(s.asOf, now);
  return s.fromServer ? 'Old: from $from' : 'Not confirmed: last known $from';
}

/// The mode badge. The text is the server's, shown unchanged; the phone never works the mode out.
/// For `stopped` the label is the word STOPPED and the server's sentence sits beneath it.
class ModeBadge extends StatelessWidget {
  const ModeBadge({
    super.key,
    required this.badge,
    required this.text,
    this.doubt,
  });
  final String badge;
  final String text;

  /// From [modeDoubt].
  final String? doubt;

  bool get stopped => badge == 'stopped';
  Color get color => colorFor(badge);

  /// The colour that goes with a server badge (also used by the Home header's status dot, which always has words beside it).
  static Color colorFor(String badge) =>
      (badge == 'auto' || badge == 'stopped') ? Tokens.loss : Tokens.warning;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    label:
        '${stopped ? 'STOPPED. $text' : text}${doubt == null ? '' : '. $doubt'}',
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
              if (doubt != null) ModeDoubtLine(doubt!),
            ],
          ),
        ),
      ),
    ),
  );
}

/// The doubt in words, with a sign: never told by colour alone.
class ModeDoubtLine extends StatelessWidget {
  const ModeDoubtLine(this.doubt, {super.key});
  final String doubt;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(6, 4, 6, 2),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.help_outline_rounded, size: 14, color: Tokens.warning),
        const SizedBox(width: 4),
        Flexible(
          child: Text(
            doubt,
            style: const TextStyle(fontSize: 12, color: Tokens.warning),
          ),
        ),
      ],
    ),
  );
}
