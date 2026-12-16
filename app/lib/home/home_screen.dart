import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/empty_state.dart';
import '../widgets/on_card.dart';
import '../widgets/figure_text.dart';
import '../widgets/store_view.dart';
import 'holding_card.dart';
import 'holdings_page.dart';
import 'idea_row.dart';
import 'watch_row.dart';
import '../approve/approve_screen.dart';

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
          final children = <Widget>[
            if (sv.portfolio.state.loading)
              const LinearProgressIndicator(minHeight: 2),
            if (p.data == null)
              Padding(
                padding: const EdgeInsets.only(top: 48),
                child: EmptyState(emptyText(p), icon: Icons.insights_outlined),
              )
            else ...[
              _Total(state: p),
              _Banner(offers: rowsAt(sv.offers.state.data, 'open')),
              _WatchlistSection(
                symbols: sv.watchlist.symbols,
                onOpenStock: onOpenStock,
              ),
              _Holdings(
                holdings: rowsAt(p.data, 'holdings'),
                onOpenStock: onOpenStock,
              ),
              _Ideas(
                recs: rowsAt(sv.ideas.state.data, 'recommendations'),
                holdings: rowsAt(p.data, 'holdings'),
                onOpenStock: onOpenStock,
              ),
            ],
            const SizedBox(height: dockClearance),
          ];
          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
            children: children,
          );
        },
      ),
    );
  }
}

class _Total extends StatelessWidget {
  const _Total({required this.state});
  final dynamic state;

  @override
  Widget build(BuildContext context) {
    final d = state.data as Json;
    final day = formatSigned(numAt(d, 'day_change'));
    final dayPct = formatSigned(numAt(d, 'day_change_pct'), percent: true);
    final pl = formatSigned(numAt(d, 'pl'));
    final plPct = formatSigned(numAt(d, 'pl_pct'), percent: true);
    final err = strAt(d, 'error');
    return Glass(
      dense: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Total value · Groww',
            style: TextStyle(fontSize: 12, color: Tokens.muted),
          ),
          freshnessOf(state),
          const SizedBox(height: 8),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                flex: 3,
                child: FigureText(
                  numAt(d, 'value') == null
                      ? null
                      : formatInr(numAt(d, 'value')),
                  size: 38,
                  bold: true,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 2,
                child: FigureText(
                  day.text,
                  size: 16,
                  bold: true,
                  color: toneColor(day.tone),
                  align: Alignment.centerRight,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          _line('Returns', '${pl.text}  (${plPct.text})', toneColor(pl.tone)),
          _line('Today', '${day.text}  (${dayPct.text})', toneColor(day.tone)),
          if (err != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                err,
                style: const TextStyle(fontSize: 12, color: Tokens.warning),
              ),
            ),
        ],
      ),
    );
  }

  Widget _line(String label, String value, Color c) => Padding(
    padding: const EdgeInsets.only(top: 2),
    child: Row(
      children: [
        SizedBox(
          width: 64,
          child: Text(
            label,
            style: const TextStyle(fontSize: 12, color: Tokens.muted),
          ),
        ),
        Expanded(child: FigureText(value, size: 14, color: c)),
      ],
    ),
  );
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
          padding: const EdgeInsets.only(top: 16, bottom: 8),
          child: Row(
            children: [
              const Expanded(
                child: Text(
                  'Holdings',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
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
                  child: Text(
                    'View all ${holdings.length}',
                    style: const TextStyle(color: Tokens.text),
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
          LayoutBuilder(
            builder: (context, c) {
              final w = (c.maxWidth - 12) / 2;
              return Wrap(
                spacing: 12,
                runSpacing: 12,
                children: [
                  for (final h in shown)
                    SizedBox(
                      width: w,
                      child: HoldingCard(
                        h,
                        onTap: strAt(h, 'symbol') == null
                            ? null
                            : () => onOpenStock(strAt(h, 'symbol')!),
                      ),
                    ),
                ],
              );
            },
          ),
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
    final live = recs.where((r) => r['dismissed'] != true).take(5).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 20, bottom: 4),
          child: Text(
            'Claude recommends',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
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
