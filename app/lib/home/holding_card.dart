import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';
import '../widgets/sparkline.dart';

/// One holding: symbol, name, value, change in words, trend. Missing values say "Not available".
class HoldingCard extends StatelessWidget {
  const HoldingCard(this.h, {super.key, this.onTap});
  final Json h;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final symbol = strAt(h, 'symbol') ?? 'Unknown';
    final day = formatSigned(numAt(h, 'day_change_pct'), percent: true);
    final value = numAt(h, 'value');
    final trend = numsAt(h, 'trend');
    final color = toneColor(day.tone);
    final name = strAt(h, 'name');
    return Semantics(
      button: onTap != null,
      onTap: onTap,
      label:
          '$symbol, ${name ?? ''}, value ${formatInr(value)}, today ${day.text}',
      child: ExcludeSemantics(
        child: InkWell(
          borderRadius: BorderRadius.circular(Tokens.radius),
          onTap: onTap,
          child: Glass(
            padding: const EdgeInsets.all(14),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: Tokens.minTouch),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          symbol,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                            color: Tokens.text,
                          ),
                        ),
                      ),
                      if (onTap != null)
                        const Icon(Icons.chevron_right_rounded,
                            size: 18, color: Tokens.accentText),
                    ],
                  ),
                  if (name != null)
                    Text(
                      name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12, color: Tokens.muted),
                    ),
                  const SizedBox(height: 12),
                  FigureText(formatInr(value), size: 19, bold: true),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      const Text(
                        'Today',
                        style: TextStyle(fontSize: 12, color: Tokens.muted),
                      ),
                      DecoratedBox(
                        decoration: BoxDecoration(
                          color: Tokens.glassDense,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 3,
                          ),
                          child: FigureText(day.text, size: 12, color: color),
                        ),
                      ),
                    ],
                  ),
                  if (trend.length >= 2) ...[
                    const SizedBox(height: 12),
                    Sparkline(trend, color: color),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
