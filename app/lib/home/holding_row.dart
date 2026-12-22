import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/allocation_bar.dart';
import '../widgets/figure_text.dart';
import '../widgets/press_scale.dart';
import '../widgets/sparkline.dart';
import '../widgets/symbol_avatar.dart';

const double _radius = 18;

/// A change read aloud: "up 0.37%" rather than a triangle glyph.
String spokenChange(({String text, Tone tone}) c) => switch (c.tone) {
  Tone.profit => 'up ${c.text.replaceFirst('▲ +', '')}',
  Tone.loss => 'down ${c.text.replaceFirst('▼ −', '')}',
  Tone.flat => 'unchanged',
  Tone.none => 'not available',
};

/// One holding as a full-width row for the Holdings page: symbol and name on the left, a trend line in the middle, the
/// value and today's change on the right, and a thin bar for its share of the whole underneath. Missing values say
/// "Not available".
class HoldingRow extends StatelessWidget {
  const HoldingRow(this.h, {super.key, this.weight, this.onTap});
  final Json h;

  /// Share of all holdings' value, 0 to 1. Null draws no bar.
  final double? weight;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final symbol = strAt(h, 'symbol') ?? 'Unknown';
    final name = strAt(h, 'name');
    final day = formatSigned(numAt(h, 'day_change_pct'), percent: true);
    final value = numAt(h, 'value');
    final tone = day.tone == Tone.none ? Tone.flat : day.tone;
    final share = weight == null
        ? null
        : '${(weight! * 100).toStringAsFixed(1)}%';
    return Semantics(
      container: true,
      button: onTap != null,
      label:
          '$symbol, ${name ?? ''}, value ${formatInr(value)}, today ${spokenChange(day)}'
          '${share == null ? '' : ', $share of holdings'}',
      child: ExcludeSemantics(
        child: PressScale(
          child: Glass(
            radius: _radius,
            padding: EdgeInsets.zero,
            // the ripple must be drawn above the glass, so the Material sits inside it
            child: Material(
              type: MaterialType.transparency,
              child: InkWell(
                borderRadius: BorderRadius.circular(_radius),
                onTap: onTap,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      minHeight: Tokens.minTouch,
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        LayoutBuilder(
                          builder: (context, c) => Row(
                            children: [
                              SymbolAvatar(
                                symbol: symbol,
                                name: name,
                                size: 40,
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      symbol,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 16,
                                        fontWeight: FontWeight.w600,
                                        color: Tokens.text,
                                      ),
                                    ),
                                    if (name != null)
                                      Padding(
                                        padding: const EdgeInsets.only(top: 2),
                                        child: Text(
                                          name,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 12,
                                            color: Tokens.muted,
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                              // on a narrower phone the trend line gives way to the badge, words and numbers
                              if (c.maxWidth >= 330) ...[
                                const SizedBox(width: 12),
                                SizedBox(
                                  width: 64,
                                  child: Sparkline(
                                    numsAt(h, 'trend'),
                                    color: toneColor(tone),
                                    height: 36,
                                  ),
                                ),
                              ],
                              const SizedBox(width: 12),
                              ConstrainedBox(
                                constraints: const BoxConstraints(
                                  minWidth: 84,
                                  maxWidth: 124,
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.end,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    FigureText(
                                      formatInr(value),
                                      size: 17,
                                      bold: true,
                                      align: Alignment.centerRight,
                                    ),
                                    const SizedBox(height: 2),
                                    FigureText(
                                      day.text,
                                      size: 14,
                                      bold: true,
                                      color: toneColor(day.tone),
                                      align: Alignment.centerRight,
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                        if (share != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 10),
                            child: Row(
                              children: [
                                Expanded(child: AllocationBar(weight!)),
                                const SizedBox(width: 10),
                                SizedBox(
                                  width: 44,
                                  child: Text(
                                    share,
                                    maxLines: 1,
                                    textAlign: TextAlign.right,
                                    style: const TextStyle(
                                      fontSize: 12,
                                      color: Tokens.muted,
                                      fontFeatures: tabular,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
