import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../more/settings.dart';
import '../shell/app_shell.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/empty_state.dart';
import '../widgets/store_view.dart';
import 'recommendation_card.dart';

/// One feed: Claude's recommendations and the disclosed deals, insider trades and fund moves, with a filter row.
class IdeasScreen extends StatelessWidget {
  const IdeasScreen({super.key, required this.onOpenStock});
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return RefreshIndicator(
      onRefresh: () => sv.ideas.refresh(),
      child: ListenableBuilder(
        listenable: Listenable.merge([sv.ideas, sv.settings]),
        builder: (context, _) {
          final s = sv.ideas.state, d = s.data;
          final filter = sv.settings.ideasFilter;
          final recs = rowsAt(
            d,
            'recommendations',
          ).where((r) => r['dismissed'] != true).toList();
          final deals = rowsAt(d, 'deals'),
              insider = rowsAt(d, 'insider'),
              funds = rowsAt(d, 'funds');
          final cards = <Widget>[
            if (filter == 'All' || filter == 'Claude')
              for (final r in recs)
                RecommendationCard(
                  r,
                  now: sv.now(),
                  onTap: strAt(r, 'symbol') == null
                      ? null
                      : () => onOpenStock(strAt(r, 'symbol')!),
                ),
            if (filter == 'All' || filter == 'Deals')
              for (final x in deals)
                DealCard(
                  x,
                  onTap: strAt(x, 'ticker') == null
                      ? null
                      : () => onOpenStock(strAt(x, 'ticker')!),
                ),
            if (filter == 'All' || filter == 'Insiders')
              for (final x in insider)
                DealCard(
                  x,
                  onTap: strAt(x, 'ticker') == null
                      ? null
                      : () => onOpenStock(strAt(x, 'ticker')!),
                ),
            if (filter == 'Funds')
              for (final x in funds)
                DealCard(
                  x,
                  onTap: strAt(x, 'ticker') == null
                      ? null
                      : () => onOpenStock(strAt(x, 'ticker')!),
                ),
          ];
          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
            children: [
              if (s.loading) const LinearProgressIndicator(minHeight: 2),
              screenTitle('Ideas'),
              _Filters(selected: filter, onSelect: sv.settings.setIdeasFilter),
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: freshnessChip(s),
              ),
              const SizedBox(height: 8),
              if (d == null)
                EmptyState(emptyText(s), icon: Icons.lightbulb_outline_rounded)
              else if (cards.isEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 32),
                  child: EmptyState(
                    readProblem(s, 'recommendations') == null
                        ? 'Nothing here yet.'
                        : 'The ideas could not be read: ${readProblem(s, 'recommendations')}.',
                    icon: Icons.lightbulb_outline_rounded,
                  ),
                )
              else
                for (final c in cards)
                  Padding(padding: const EdgeInsets.only(bottom: 12), child: c),
              const SizedBox(height: dockClearance),
            ],
          );
        },
      ),
    );
  }
}

class _Filters extends StatelessWidget {
  const _Filters({required this.selected, required this.onSelect});
  final String selected;
  final ValueChanged<String> onSelect;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    child: Row(
      children: [
        for (final f in ideasFilters)
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: Semantics(
              button: true,
              selected: f == selected,
              label: 'Show $f',
              child: ExcludeSemantics(
                child: InkWell(
                  borderRadius: BorderRadius.circular(999),
                  onTap: () => onSelect(f),
                  child: Container(
                    constraints: const BoxConstraints(
                      minHeight: Tokens.minTouch,
                      minWidth: Tokens.minTouch,
                    ),
                    alignment: Alignment.center,
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    decoration: BoxDecoration(
                      color: f == selected ? Tokens.action : Colors.transparent,
                      border: Border.all(
                        color: f == selected ? Tokens.action : Tokens.edge,
                      ),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      f,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: f == selected ? Tokens.onAction : Tokens.text,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
      ],
    ),
  );
}
