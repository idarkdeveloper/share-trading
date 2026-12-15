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
    final price = numAt(h, 'price');
    final name = strAt(h, 'name');
    return Semantics(
      button: onTap != null,
      label:
          '$symbol, ${name ?? ''}, value ${formatInr(value)}, today ${day.text}',
      child: ExcludeSemantics(
        child: InkWell(
          borderRadius: BorderRadius.circular(Tokens.radius),
          onTap: onTap,
          child: Glass(
            padding: const EdgeInsets.all(12),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: Tokens.minTouch),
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
                    Text(
                      name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12, color: Tokens.muted),
                    ),
                  const SizedBox(height: 8),
                  FigureText(
                    price == null && value == null ? null : formatInr(value),
                    size: 16,
                    bold: true,
                  ),
                  FigureText(day.text, size: 12, color: toneColor(day.tone)),
                  const SizedBox(height: 6),
                  Sparkline(
                    numsAt(h, 'trend'),
                    color: toneColor(
                      day.tone == Tone.none ? Tone.flat : day.tone,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
