import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';

/// The market indices (NIFTY 50, SENSEX…) in one strip. The server does not send them yet, so this draws nothing until the
/// portfolio feed carries an `indices` list of {name, value, change_pct}; it never invents a figure.
class MarketStrip extends StatelessWidget {
  const MarketStrip(this.indices, {super.key});
  final List<Json> indices;

  @override
  Widget build(BuildContext context) {
    final rows = indices
        .where((r) => strAt(r, 'name') != null && numAt(r, 'value') != null)
        .take(4)
        .toList();
    if (rows.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Glass(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var i = 0; i < rows.length; i++) ...[
                if (i > 0)
                  const VerticalDivider(
                    width: 20,
                    thickness: 1,
                    color: Tokens.edge,
                  ),
                Expanded(child: _cell(rows[i])),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _cell(Json r) {
    final change = formatSigned(numAt(r, 'change_pct'), percent: true);
    final v = numAt(r, 'value')!.roundToDouble();
    return Semantics(
      container: true,
      label:
          '${strAt(r, 'name')}, ${formatInr(v).replaceFirst('₹', '')}, ${_spoken(change)}',
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(
                strAt(r, 'name')!.toUpperCase(),
                maxLines: 1,
                style: const TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: Tokens.muted,
                ),
              ),
            ),
            const SizedBox(height: 4),
            FigureText(
              formatInr(v).replaceFirst('₹', ''),
              size: 18,
              bold: true,
            ),
            const SizedBox(height: 2),
            FigureText(
              change.text,
              size: 13,
              bold: true,
              color: toneColor(change.tone),
            ),
          ],
        ),
      ),
    );
  }

  static String _spoken(({String text, Tone tone}) c) => switch (c.tone) {
    Tone.profit => 'up ${c.text.replaceFirst('▲ +', '')}',
    Tone.loss => 'down ${c.text.replaceFirst('▼ −', '')}',
    Tone.flat => 'unchanged',
    Tone.none => 'not available',
  };
}
