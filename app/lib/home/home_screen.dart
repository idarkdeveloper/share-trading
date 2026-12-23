import 'package:material_ui/material_ui.dart';

import '../approve/approve_screen.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../shell/app_shell.dart';
import '../shell/shell_nav.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../watchlist/watchlist_screen.dart';
import '../widgets/age_words.dart';
import '../widgets/empty_state.dart';
import '../widgets/store_view.dart';
import 'agent_status.dart';
import 'day_summary.dart';
import 'holding_tile.dart';
import 'holdings_math.dart';
import 'holdings_page.dart';
import 'idea_row.dart';
import 'market_strip.dart';
import 'portfolio_card.dart';

const _shown = 4;

/// Home, top to bottom: the portfolio card, what is waiting for you, quick ways to the other pages, today at a glance,
/// Claude's latest recommendation, what the trading agent is doing, and your biggest holdings. The watchlist has its own
/// tab. Look only: nothing here places an order.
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
          final allRecs = rowsAt(
            sv.ideas.state.data,
            'recommendations',
          ).where((r) => r['dismissed'] != true).toList();
          final recs = allRecs.take(5).toList();
          // the app's services sit below the Navigator, so a pushed page must be handed them (Stop needs them)
          void openHoldings({
            int tab = 0,
            HoldingSort sort = HoldingSort.value,
          }) => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => ServicesScope(
                services: sv,
                // drawn from the stores, not from what they held when the page opened: it must not grow old while open
                child: ListenableBuilder(
                  listenable: Listenable.merge([sv.portfolio, sv.ideas]),
                  builder: (context, _) {
                    final p = sv.portfolio.state, i = sv.ideas.state;
                    return HoldingsPage(
                      holdings: rowsAt(p.data, 'holdings'),
                      prices: p,
                      ideasProblem: readProblem(i, 'recommendations'),
                      onOpenStock: onOpenStock,
                      recs: rowsAt(
                        i.data,
                        'recommendations',
                      ).where((r) => r['dismissed'] != true).toList(),
                      deals: [
                        ...rowsAt(i.data, 'deals'),
                        ...rowsAt(i.data, 'insider'),
                      ],
                      brief: mapAt(i.data, 'brief'),
                      insights: i.data,
                      initialSort: sort,
                      initialTab: tab,
                    );
                  },
                ),
              ),
            ),
          );
          final children = <Widget>[
            if (sv.portfolio.state.loading)
              const LinearProgressIndicator(minHeight: 2),
            if (p.data == null)
              Padding(
                padding: const EdgeInsets.only(top: 48),
                child: EmptyState(emptyText(p), icon: Icons.insights_outlined),
              )
            else ...[
              PortfolioCard(
                state: p,
                holdings: holdings,
                onAnalyse: () => openHoldings(tab: 1),
              ),
              MarketStrip(rowsAt(p.data, 'indices')),
              _IdeasRow(count: recs.length),
              _Banner(offers: rowsAt(sv.offers.state.data, 'open')),
              _QuickActions(
                onHoldings: openHoldings,
                onAnalytics: () => openHoldings(tab: 1),
                onOpenStock: onOpenStock,
              ),
              DaySummaryCard(
                holdings: holdings,
                onTap: () => openHoldings(sort: HoldingSort.today),
              ),
              _Ideas(
                recs: recs,
                holdings: holdings,
                onOpenStock: onOpenStock,
                state: sv.ideas.state,
              ),
              const AgentStatusCard(),
              _Holdings(
                holdings: holdings,
                problem: strAt(p.data, 'error'),
                onViewAll: openHoldings,
                onOpenStock: onOpenStock,
              ),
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

/// "2 ideas to review": a nudge that jumps to the Ideas tab. Drawn only when there is something to review.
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
                onTap: nav == null ? null : () => nav.select(tabIdeas),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 64),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 10,
                    ),
                    child: Row(
                      children: [
                        const Icon(
                          Icons.fact_check_outlined,
                          size: 26,
                          color: Tokens.accentText,
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                '$count ${count == 1 ? 'idea' : 'ideas'} to review',
                                style: const TextStyle(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w600,
                                  color: Tokens.text,
                                ),
                              ),
                              const Text(
                                'Claude\'s recommendations, for you to read',
                                style: TextStyle(
                                  fontSize: 13,
                                  color: Tokens.muted,
                                ),
                              ),
                            ],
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

/// Shortcuts to the pages people go to most. Each only opens a page; none of them places an order. The ones that switch
/// tab are left out when Home is shown outside the shell.
class _QuickActions extends StatelessWidget {
  const _QuickActions({
    required this.onHoldings,
    required this.onAnalytics,
    required this.onOpenStock,
  });
  final VoidCallback onHoldings, onAnalytics;
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final nav = ShellNavScope.maybeOf(context);
    Widget chip(String label, VoidCallback onTap) => Semantics(
      button: true,
      label: label,
      child: ExcludeSemantics(
        child: Material(
          color: Colors.transparent,
          shape: const StadiumBorder(side: BorderSide(color: Tokens.edge)),
          child: InkWell(
            customBorder: const StadiumBorder(),
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: Tokens.minTouch),
              child: Center(
                widthFactor: 1,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  child: Text(
                    label,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w500,
                      color: Tokens.text,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 18, bottom: 8),
          child: Text(
            'Quick actions',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
        ),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            chip('View holdings', onHoldings),
            chip('Analytics', onAnalytics),
            if (nav != null) ...[
              chip(
                'Watchlist',
                () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => WatchlistScreen(onOpenStock: onOpenStock),
                  ),
                ),
              ),
              chip('Practice orders', () => nav.select(tabPractice)),
            ],
          ],
        ),
      ],
    );
  }
}

/// Your biggest holdings as rows of one card; each opens out in place. "View all" goes to the Holdings page.
class _Holdings extends StatelessWidget {
  const _Holdings({
    required this.holdings,
    required this.onViewAll,
    required this.onOpenStock,
    this.problem,
  });

  /// The server's reason when it could not read the holdings: an empty list then does not mean "none".
  final String? problem;
  final List<Json> holdings;
  final VoidCallback onViewAll;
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
                  onPressed: onViewAll,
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
        Glass(
          padding: holdings.isEmpty
              ? const EdgeInsets.all(16)
              : EdgeInsets.zero,
          child: holdings.isEmpty
              ? Text(
                  problem == null
                      ? 'No holdings to show.'
                      : 'The holdings could not be read: $problem',
                  style: const TextStyle(fontSize: 14, color: Tokens.muted),
                )
              : Column(
                  children: [
                    for (var i = 0; i < shown.length; i++) ...[
                      if (i > 0)
                        const Divider(
                          height: 1,
                          thickness: 1,
                          color: Tokens.edge,
                        ),
                      HoldingTile(
                        shown[i],
                        flat: true,
                        onOpen: strAt(shown[i], 'symbol') == null
                            ? null
                            : () => onOpenStock(strAt(shown[i], 'symbol')!),
                      ),
                    ],
                  ],
                ),
        ),
      ],
    );
  }
}

/// Claude's latest recommendations in one card, with a way on to read them all and to star the first one's share.
class _Ideas extends StatelessWidget {
  const _Ideas({
    required this.recs,
    required this.holdings,
    required this.onOpenStock,
    required this.state,
  });
  final ViewState state;
  final List<Json> recs;
  final List<Json> holdings;
  final void Function(String) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final live = recs.take(3).toList();
    final nav = ShellNavScope.maybeOf(context);
    final w = ServicesScope.of(context).watchlist;
    final first = live.isEmpty ? null : strAt(live.first, 'symbol');
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Glass(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Row(
              children: [
                Icon(
                  Icons.auto_awesome_outlined,
                  size: 20,
                  color: Tokens.accentText,
                ),
                SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'Claude recommends',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      color: Tokens.text,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            if (live.isEmpty)
              Text(switch (readProblem(state, 'recommendations')) {
                null when state.data == null => 'Loading…',
                null => 'No recommendations right now.',
                final why => 'The recommendations could not be read: $why.',
              }, style: const TextStyle(fontSize: 14, color: Tokens.muted))
            else ...[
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
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  if (nav != null)
                    Material(
                      color: Tokens.action,
                      shape: const StadiumBorder(),
                      child: InkWell(
                        customBorder: const StadiumBorder(),
                        onTap: () => nav.select(tabIdeas),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(
                            minHeight: Tokens.minTouch,
                          ),
                          child: const Center(
                            widthFactor: 1,
                            child: Padding(
                              padding: EdgeInsets.symmetric(horizontal: 16),
                              child: Text(
                                'Review idea',
                                style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  color: Tokens.onAction,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  if (first != null)
                    ListenableBuilder(
                      listenable: w,
                      builder: (context, _) {
                        final on = w.has(first);
                        return Material(
                          color: Colors.transparent,
                          shape: const StadiumBorder(
                            side: BorderSide(color: Tokens.edge),
                          ),
                          child: InkWell(
                            customBorder: const StadiumBorder(),
                            onTap: () => w.toggle(first),
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(
                                minHeight: Tokens.minTouch,
                              ),
                              child: Center(
                                widthFactor: 1,
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 16,
                                  ),
                                  child: Text(
                                    on
                                        ? '$first is in your watchlist'
                                        : 'Add $first to watchlist',
                                    style: const TextStyle(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w600,
                                      color: Tokens.text,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
