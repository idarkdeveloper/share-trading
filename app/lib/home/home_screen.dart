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
import 'waiting_order_page.dart';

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
        listenable: Listenable.merge([sv.portfolio, sv.offers, sv.ideas]),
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
          const Row(
            children: [
              Icon(Icons.account_balance_wallet_outlined,
                  size: 18, color: Tokens.accentText),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Total value · Groww',
                  style: TextStyle(fontSize: 14, color: Tokens.text),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          FigureText(formatInr(numAt(d, 'value')), size: 38, bold: true),
          const SizedBox(height: 4),
          freshnessOf(state),
          const Divider(height: 28, color: Tokens.edge),
          LayoutBuilder(
            builder: (context, constraints) {
              final today = _metric('Today', day, dayPct);
              final returns = _metric('Returns', pl, plPct);
              if (constraints.maxWidth < 16 * MediaQuery.textScalerOf(context).scale(18)) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [today, const SizedBox(height: 12), returns],
                );
              }
              return Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(child: today),
                  const SizedBox(width: 16),
                  Expanded(child: returns),
                ],
              );
            },
          ),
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

  Widget _metric(
    String label,
    ({String text, Tone tone}) amount,
    ({String text, Tone tone}) percent,
  ) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(label, style: const TextStyle(fontSize: 13, color: Tokens.muted)),
      const SizedBox(height: 4),
      FigureText(amount.text, size: 18, bold: true, color: toneColor(amount.tone)),
      if (percent.tone != Tone.none)
        FigureText(percent.text, size: 13, color: toneColor(percent.tone)),
    ],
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
              builder: (_) => WaitingOrderPage(offers: offers),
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

class _Holdings extends StatefulWidget {
  const _Holdings({required this.holdings, required this.onOpenStock});
  final List<Json> holdings;
  final void Function(String) onOpenStock;

  @override
  State<_Holdings> createState() => _HoldingsState();
}

enum _Order {
  original('Default order', null),
  value('Highest value', 'value'),
  gain('Top gainers', 'day_change_pct'),
  loss('Top losers', 'day_change_pct');

  const _Order(this.label, this.field);
  final String label;
  final String? field;
}

class _HoldingsState extends State<_Holdings> {
  _Order order = _Order.original;

  List<Json> _ordered() {
    final field = order.field;
    if (field == null) return widget.holdings;
    // Sort a copy and keep missing figures last in either direction.
    final rows = widget.holdings.indexed.toList();
    rows.sort((a, b) {
      final x = numAt(a.$2, field);
      final y = numAt(b.$2, field);
      if (x == y) return a.$1.compareTo(b.$1);
      if (x == null) return 1;
      if (y == null) return -1;
      return order == _Order.loss ? x.compareTo(y) : y.compareTo(x);
    });
    return [for (final row in rows) row.$2];
  }

  @override
  Widget build(BuildContext context) {
    final holdings = _ordered();
    final onOpenStock = widget.onOpenStock;
    final shown = holdings.take(_shown).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 16, bottom: 8),
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 8,
            children: [
              const Text(
                'Holdings',
                style: TextStyle(
                  fontSize: 19,
                  fontWeight: FontWeight.w700,
                  color: Tokens.text,
                ),
              ),
              if (holdings.length > 1)
                PopupMenuButton<_Order>(
                  tooltip: 'Sort holdings',
                  initialValue: order,
                  color: Tokens.solid,
                  onSelected: (value) => setState(() => order = value),
                  itemBuilder: (_) => [
                    for (final option in _Order.values)
                      PopupMenuItem(value: option, child: Text(option.label)),
                  ],
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: Tokens.minTouch),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.sort_rounded, size: 18, color: Tokens.text),
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text(
                            order == _Order.original ? 'Sort' : order.label,
                            style: const TextStyle(color: Tokens.text),
                          ),
                        ),
                      ],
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
              final minWidth = 9.5 * MediaQuery.textScalerOf(context).scale(16);
              final columns = ((c.maxWidth + 12) / (minWidth + 12))
                  .floor()
                  .clamp(1, shown.length);
              final w = (c.maxWidth + 12) / columns - 12;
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
              fontSize: 19,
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
