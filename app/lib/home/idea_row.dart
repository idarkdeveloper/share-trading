import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/tokens.dart';
import '../data/services.dart';
import '../widgets/age_words.dart';
import '../widgets/on_card.dart';
import '../widgets/sparkline.dart';
import '../widgets/status_pill.dart';

/// One of Claude's recommendations on Home: share, the call in words, a short summary and a trend line when we have one.
class IdeaRow extends StatelessWidget {
  const IdeaRow(this.rec, {super.key, this.trend = const [], this.onTap});
  final Json rec;
  final List<double> trend;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final symbol = strAt(rec, 'symbol') ?? 'Unknown';
    final action = (strAt(rec, 'action') ?? 'no call').toUpperCase();
    final summary = strAt(rec, 'summary');
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        borderRadius: BorderRadius.circular(Tokens.radius),
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: Tokens.minTouch),
          child: OnCard(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              symbol,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: Tokens.text,
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          StatusPill(action),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        callMade(
                          strAt(rec, 'at'),
                          ServicesScope.maybeOf(context)?.now() ??
                              DateTime.now(),
                        ),
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: Tokens.muted,
                        ),
                      ),
                      Text(
                        summary ?? 'No summary',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 12,
                          color: Tokens.muted,
                        ),
                      ),
                    ],
                  ),
                ),
                if (trend.length >= 2)
                  SizedBox(
                    width: 64,
                    child: Sparkline(trend, color: Tokens.muted),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
