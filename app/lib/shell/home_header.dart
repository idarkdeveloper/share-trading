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
    this.doubt,
  });
  final String badge;
  final String modeText;

  /// Why the mode shown may not be the mode now (see modeDoubt).
  final String? doubt;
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
                      fontSize: 19,
                      fontWeight: FontWeight.w700,
                      color: Tokens.text,
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                // the words are the server's, shown unchanged; the phone never works the mode out
                Semantics(
                  container: true,
                  label:
                      '${stopped ? 'STOPPED. $modeText' : modeText}${doubt == null ? '' : '. $doubt'}',
                  child: ExcludeSemantics(
                    child: Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 10,
                      runSpacing: 4,
                      children: [
                        // the mode, in a pill tinted with its own colour: the dot and the words say it, the tint only helps
                        DecoratedBox(
                          decoration: BoxDecoration(
                            color: ModeBadge.colorFor(badge)
                                .withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(
                              color: ModeBadge.colorFor(badge)
                                  .withValues(alpha: 0.45),
                            ),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 4,
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                DecoratedBox(
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: ModeBadge.colorFor(badge),
                                  ),
                                  child: const SizedBox(width: 8, height: 8),
                                ),
                                const SizedBox(width: 8),
                                Flexible(
                                  child: Text(
                                    stopped ? 'STOPPED' : modeText,
                                    style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w500,
                                      color: Tokens.text,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                        if (fresh)
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(
                                Icons.schedule_rounded,
                                size: 15,
                                color: Tokens.muted,
                              ),
                              const SizedBox(width: 6),
                              Flexible(
                                child: Text(
                                  portfolio.data?['market_closed'] == true
                                      ? 'Market closed · Data as of ${formatIst(portfolio.asOf, clock)}'
                                      : 'Updated ${formatIst(portfolio.asOf, clock)}',
                                  style: const TextStyle(
                                    fontSize: 13,
                                    color: Tokens.muted,
                                  ),
                                ),
                              ),
                            ],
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
                if (doubt != null) ModeDoubtLine(doubt!),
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
                  fixedSize: const Size(Tokens.minTouch, Tokens.minTouch),
                ),
                onPressed: onSearch,
                icon: const Icon(Icons.search_rounded, color: Tokens.muted),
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
