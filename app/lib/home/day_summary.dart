import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/breadth_bar.dart';
import 'holdings_math.dart';

/// "Today at a glance": how many holdings are up, the best and weakest of the day, and a bar of gainers against losers. It
/// is worked out on the phone from the holdings list, in plain rules; it is not a written briefing and does not pretend to
/// be one. Draws nothing when no holding has a change figure.
class DaySummaryCard extends StatelessWidget {
  const DaySummaryCard({super.key, required this.holdings, this.onTap});
  final List<Json> holdings;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final s = summarize(holdings);
    if (s.withChange == 0) return const SizedBox.shrink();
    final moved = [
      for (final h in holdings)
        if (numAt(h, 'day_change_pct') != null && strAt(h, 'symbol') != null) h,
    ];
    moved.sort(
      (a, b) =>
          numAt(b, 'day_change_pct')!.compareTo(numAt(a, 'day_change_pct')!),
    );
    final best = moved.isEmpty ? null : moved.first;
    final worst = moved.length < 2 ? null : moved.last;
    String chip(Json h) {
      final c = formatSigned(numAt(h, 'day_change_pct'), percent: true);
      return '${strAt(h, 'symbol')} ${c.text}';
    }

    final sentence = s.up == 0
        ? 'No holding is up today.'
        : (s.up == s.withChange
              ? (s.withChange == 1
                    ? 'Your holding is up today.'
                    : 'All ${s.withChange} holdings are up today.')
              : '${s.up} of ${s.withChange} holdings are up today.');
    Widget count(int n, String word, Color c) => Text.rich(
      TextSpan(
        children: [
          TextSpan(
            text: '$n',
            style: TextStyle(color: c, fontWeight: FontWeight.w700),
          ),
          TextSpan(
            text: ' $word',
            style: const TextStyle(color: Tokens.muted),
          ),
        ],
      ),
      style: const TextStyle(fontSize: 14),
    );
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Semantics(
        container: true,
        button: onTap != null,
        label:
            'Today at a glance. $sentence ${s.up} gainers, ${s.down} losers.',
        child: ExcludeSemantics(
          child: Glass(
            padding: EdgeInsets.zero,
            child: Material(
              type: MaterialType.transparency,
              child: InkWell(
                borderRadius: BorderRadius.circular(Tokens.radius),
                onTap: onTap,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: Tokens.minTouch),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 14, 12, 14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            const Icon(
                              Icons.insights_rounded,
                              size: 24,
                              color: Tokens.accentText,
                            ),
                            const SizedBox(width: 10),
                            const Expanded(
                              child: Text(
                                'Today at a glance',
                                style: TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w700,
                                  color: Tokens.text,
                                ),
                              ),
                            ),
                            if (onTap != null)
                              const Icon(
                                Icons.chevron_right_rounded,
                                color: Tokens.text,
                              ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Text(
                          sentence,
                          style: const TextStyle(
                            fontSize: 16,
                            color: Tokens.text,
                          ),
                        ),
                        if (best != null && worst != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(
                              'Best ${chip(best)} · Weakest ${chip(worst)}',
                              style: const TextStyle(
                                fontSize: 13,
                                color: Tokens.muted,
                              ),
                            ),
                          ),
                        const SizedBox(height: 12),
                        BreadthBar(up: s.up, down: s.down, flat: s.flat),
                        const SizedBox(height: 8),
                        // wraps in large text instead of running off the card
                        Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          spacing: 12,
                          runSpacing: 4,
                          children: [
                            count(s.up, 'gainers', Tokens.profit),
                            if (s.flat > 0)
                              count(s.flat, 'unchanged', Tokens.muted),
                            count(s.down, 'losers', Tokens.loss),
                          ],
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
