import 'package:material_ui/material_ui.dart';

import '../approve/approve_screen.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../shell/app_shell.dart';
import '../shell/shell_nav.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/empty_state.dart';
import '../widgets/on_card.dart';
import '../widgets/store_view.dart';
import 'agent_status.dart';
import 'day_summary.dart';
import 'holding_tile.dart';
import 'holdings_math.dart';
import 'holdings_page.dart';
import 'idea_row.dart';
import 'market_strip.dart';
import 'portfolio_card.dart';
import 'watch_row.dart';

const _shown = 4;

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key, required this.onOpenStock});
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return RefreshIndicator(
      onRefresh: sv.refreshHome,
      child: ListenableBuilder(
        listenable: Listenable.merge([
          sv.portfolio,
          sv.offers,
          sv.ideas,
          sv.watchlist,
        ]),
        builder: (context, _) {
          final p = sv.portfolio.state;
          final holdings = rowsAt(p.data, 'holdings');
          final recs = rowsAt(
            sv.ideas.state.data,
            'recommendations',
          ).where((r) => r['dismissed'] != true).take(5).toList();
          final children = <Widget>[
            if (sv.portfolio.state.loading)
              const LinearProgressIndicator(minHeight: 2),
            if (p.data == null)
              Padding(
                padding: const EdgeInsets.only(top: 48),
                child: EmptyState(emptyText(p), icon: Icons.insights_outlined),
              )
            else ...[
              PortfolioCard(state: p, holdings: holdings),
              MarketStrip(rowsAt(p.data, 'indices')),
              _IdeasRow(count: recs.length),
              _Banner(offers: rowsAt(sv.offers.state.data, 'open')),
              DaySummaryCard(
                holdings: holdings,
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => HoldingsPage(
                      holdings: holdings,
                      onOpenStock: onOpenStock,
                      initialSort: HoldingSort.today,
                    ),
                  ),
                ),
              ),
              _WatchlistSection(
                symbols: sv.watchlist.symbols,
                onOpenStock: onOpenStock,
              ),
              _Holdings(holdings: holdings, onOpenStock: onOpenStock),
              _Ideas(recs: recs, holdings: holdings, onOpenStock: onOpenStock),
              const AgentStatusCard(),
            ],
            const SizedBox(height: dockClearance),
          ];
          // One short page of a dozen cards: build all of it at once rather than lazily as you scroll
          return SingleChildScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: children,
            ),
          );
        },
      ),
    );
  }
}

/// "2 ideas to review": a one-line nudge that jumps to the Ideas tab. Drawn only when there is something to review.
class _IdeasRow extends StatelessWidget {
  const _IdeasRow({required this.count});
  final int count;

  @override
  Widget build(BuildContext context) {
    if (count == 0) return const SizedBox.shrink();
    final nav = ShellNavScope.maybeOf(context);
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Semantics(
        container: true,
        button: nav != null,
        label: '$count ${count == 1 ? 'idea' : 'ideas'} to review',
        child: ExcludeSemantics(
          child: Glass(
            padding: EdgeInsets.zero,
            child: Material(
              type: MaterialType.transparency,
              child: InkWell(
                borderRadius: BorderRadius.circular(Tokens.radius),
                onTap: nav == null ? null : () => nav.select(1),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 56),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: Row(
                      children: [
                        const Icon(
                          Icons.fact_check_outlined,
                          size: 26,
                          color: Tokens.accentText,
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Text(
                            '$count ${count == 1 ? 'idea' : 'ideas'} to review',
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                              color: Tokens.text,
                            ),
                          ),
                        ),
                        if (nav != null)
                          const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                'Review',
                                style: TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w600,
                                  color: Tokens.accentText,
                                ),
                              ),
                              Icon(
                                Icons.chevron_right_rounded,
                                color: Tokens.accentText,
                              ),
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

class _Banner extends StatelessWidget {
  const _Banner({required this.offers});
  final List<Json> offers;

  @override
  Widget build(BuildContext context) {
    if (offers.isEmpty) return const SizedBox.shrink();
    final n = offers.length;
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Material(
        color: Tokens.action,
        borderRadius: BorderRadius.circular(Tokens.radius),
        child: InkWell(
          borderRadius: BorderRadius.circular(Tokens.radius),
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) =>
                  ApproveScreen(offerId: strAt(offers.first, 'id') ?? ''),
            ),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 52),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      n == 1
                          ? '1 order is waiting for you'
                          : '$n orders are waiting for you',
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: Tokens.onAction,
                      ),
                    ),
                  ),
                  const Icon(
                    Icons.chevron_right_rounded,
                    color: Tokens.onAction,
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

class _Holdings extends StatelessWidget {
  const _Holdings({required this.holdings, required this.onOpenStock});
  final List<Json> holdings;
  final void Function(String) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final shown = holdings.take(_shown).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 20, bottom: 10),
          child: Row(
            children: [
              const Expanded(
                child: Text(
                  'Holdings',
                  style: TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
              ),
              if (holdings.length > _shown)
                TextButton(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => HoldingsPage(
                        holdings: holdings,
                        onOpenStock: onOpenStock,
                      ),
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        'View all ${holdings.length}',
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                          color: Tokens.accentText,
                        ),
                      ),
                      const Icon(
                        Icons.chevron_right_rounded,
                        size: 22,
                        color: Tokens.accentText,
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        if (holdings.isEmpty)
          const OnCard(
            child: Text(
              'No holdings to show.',
              style: TextStyle(fontSize: 14, color: Tokens.muted),
            ),
          )
        else
          for (var i = 0; i < shown.length; i++) ...[
            if (i > 0) const SizedBox(height: 10),
            HoldingTile(
              shown[i],
              onOpen: strAt(shown[i], 'symbol') == null
                  ? null
                  : () => onOpenStock(strAt(shown[i], 'symbol')!),
            ),
          ],
      ],
    );
  }
}

class _Ideas extends StatelessWidget {
  const _Ideas({
    required this.recs,
    required this.holdings,
    required this.onOpenStock,
  });
  final List<Json> recs;
  final List<Json> holdings;
  final void Function(String) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final live = recs.take(3).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 20, bottom: 8),
          child: Text(
            'Claude recommends',
            style: TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
        ),
        if (live.isEmpty)
          const OnCard(
            child: Text(
              'No recommendations right now.',
              style: TextStyle(fontSize: 14, color: Tokens.muted),
            ),
          )
        else
          for (final r in live)
            IdeaRow(
              r,
              trend: numsAt(
                holdings.firstWhere(
                  (h) => strAt(h, 'symbol') == strAt(r, 'symbol'),
                  orElse: () => const {},
                ),
                'trend',
              ),
              onTap: strAt(r, 'symbol') == null
                  ? null
                  : () => onOpenStock(strAt(r, 'symbol')!),
            ),
      ],
    );
  }
}

class _WatchlistSection extends StatelessWidget {
  const _WatchlistSection({required this.symbols, required this.onOpenStock});
  final List<String> symbols;
  final void Function(String) onOpenStock;

  @override
  Widget build(BuildContext context) {
    if (symbols.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 16, bottom: 8),
          child: Text(
            'Watchlist',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
              color: Tokens.text,
            ),
          ),
        ),
        for (final s in symbols.take(10))
          WatchRow(s, onTap: () => onOpenStock(s)),
      ],
    );
  }
}
