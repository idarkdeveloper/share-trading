import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// A thin bar split into how many holdings are up, down and unchanged. It is only a glance: the counts beside it, with
/// their arrows and words, carry the meaning.
class BreadthBar extends StatelessWidget {
  const BreadthBar({
    super.key,
    required this.up,
    required this.down,
    required this.flat,
  });
  final int up;
  final int down;
  final int flat;

  @override
  Widget build(BuildContext context) {
    final seg = <(int, Color)>[
      (up, Tokens.profit),
      (down, Tokens.loss),
      (flat, Tokens.muted),
    ].where((e) => e.$1 > 0).toList();
    return ExcludeSemantics(
      child: ClipRRect(
        borderRadius: BorderRadius.circular(Tokens.radius),
        child: SizedBox(
          height: 6,
          child: Row(
            // stretch, or the segments get no height and nothing is drawn
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var i = 0; i < seg.length; i++) ...[
                if (i > 0) const SizedBox(width: 2),
                Expanded(
                  flex: seg[i].$1,
                  child: ColoredBox(color: seg[i].$2),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
