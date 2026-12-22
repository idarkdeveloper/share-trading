import 'package:material_ui/material_ui.dart';

import '../data/view_store.dart';
import '../stop/stop_sheet.dart';
import '../theme/format.dart';
import '../theme/tokens.dart';
import '../widgets/freshness_line.dart';
import '../widgets/mode_badge.dart';

String greetingFor(DateTime now) => now.hour < 12
    ? 'Good morning'
    : (now.hour < 17 ? 'Good afternoon' : 'Good evening');

/// What sits at the top of Home in place of the plain top bar: a greeting, the trading mode in the server's own words (a
/// dot beside them, never the dot alone) and when the figures are from, then Search and Stop.
class HomeHeader extends StatelessWidget {
  const HomeHeader({
    super.key,
    required this.badge,
    required this.modeText,
    required this.portfolio,
    this.onSearch,
    this.onStop,
    this.now,
  });
  final String badge;
  final String modeText;
  final ViewState portfolio;
  final VoidCallback? onSearch;
  final VoidCallback? onStop;
  final DateTime? now;

  @override
  Widget build(BuildContext context) {
    final clock = now ?? DateTime.now();
    final stopped = badge == 'stopped';
    final fresh = portfolio.freshness == Freshness.fresh;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 10, 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    greetingFor(clock),
                    maxLines: 1,
                    style: const TextStyle(
                      fontSize: 28,
                      fontWeight: FontWeight.w700,
                      color: Tokens.text,
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                // the words are the server's, shown unchanged; the phone never works the mode out
                Semantics(
                  container: true,
                  label: stopped ? 'STOPPED. $modeText' : modeText,
                  child: ExcludeSemantics(
                    child: Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 10,
                      runSpacing: 4,
                      children: [
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            DecoratedBox(
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: ModeBadge.colorFor(badge),
                              ),
                              child: const SizedBox(width: 9, height: 9),
                            ),
                            const SizedBox(width: 8),
                            Flexible(
                              child: Text(
                                stopped ? 'STOPPED' : modeText,
                                style: const TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w500,
                                  color: Tokens.text,
                                ),
                              ),
                            ),
                          ],
                        ),
                        if (fresh)
                          Text(
                            'Updated ${formatIst(portfolio.asOf, clock)}',
                            style: const TextStyle(
                              fontSize: 13,
                              color: Tokens.muted,
                            ),
                          )
                        else
                          FreshnessLine(
                            state: portfolio.freshness,
                            asOf: portfolio.asOf,
                            why: portfolio.why,
                            now: clock,
                          ),
                      ],
                    ),
                  ),
                ),
                if (stopped)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      modeText,
                      style: const TextStyle(fontSize: 12, color: Tokens.loss),
                    ),
                  ),
              ],
            ),
          ),
          if (onSearch != null)
            Padding(
              padding: const EdgeInsets.only(right: 6, top: 2),
              child: IconButton(
                tooltip: 'Search',
                style: IconButton.styleFrom(
                  backgroundColor: Tokens.glassDense,
                  fixedSize: const Size(Tokens.minTouch, Tokens.minTouch),
                  side: BorderSide(
                    color: Tokens.accent.withValues(alpha: 0.55),
                  ),
                ),
                onPressed: onSearch,
                icon: const Icon(Icons.search_rounded, color: Tokens.text),
              ),
            ),
          if (onStop != null)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: StopChip(onTap: onStop!),
            ),
        ],
      ),
    );
  }
}
