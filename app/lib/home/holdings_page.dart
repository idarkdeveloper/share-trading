import 'package:flutter/services.dart' show HapticFeedback;
import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../stop/stop_sheet.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/breadth_bar.dart';
import '../widgets/change_chip.dart';
import '../widgets/entrance.dart';
import '../widgets/figure_text.dart';
import '../widgets/on_card.dart';
import 'holding_row.dart';
import 'holdings_math.dart';

/// Every holding: a summary on top (value, today's change, how many are up and down), a sort choice, then one row each.
class HoldingsPage extends StatefulWidget {
  const HoldingsPage({
    super.key,
    required this.holdings,
    required this.onOpenStock,
    this.initialSort = HoldingSort.value,
  });
  final List<Json> holdings;
  final void Function(String symbol) onOpenStock;
  final HoldingSort initialSort;

  @override
  State<HoldingsPage> createState() => _HoldingsPageState();
}

class _HoldingsPageState extends State<HoldingsPage> {
  // the server already sends them by value, largest first, so this keeps the order people saw before
  late HoldingSort _sort = widget.initialSort;

  @override
  Widget build(BuildContext context) {
    final summary = summarize(widget.holdings);
    final rows = sortHoldings(widget.holdings, _sort);
    // two rows with the same symbol (odd data) must not share a key
    final seen = <String>{}, twice = <String>{};
    for (final h in rows) {
      final s = strAt(h, 'symbol');
      if (s != null && !seen.add(s)) twice.add(s);
    }
    final bottom = MediaQuery.paddingOf(context).bottom;
    return AppGround(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          surfaceTintColor: Colors.transparent,
          scrolledUnderElevation: 0,
          title: Text(
            'Holdings (${widget.holdings.length})',
            style: const TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
          // a little room after the Stop pill so it does not touch the screen edge
          actions: const [StopButton(), SizedBox(width: 8)],
        ),
        body: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              sliver: SliverToBoxAdapter(child: _SummaryCard(summary)),
            ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
              sliver: SliverToBoxAdapter(
                child: _SortChips(
                  value: _sort,
                  onChanged: (s) => setState(() => _sort = s),
                ),
              ),
            ),
            if (rows.isEmpty)
              const SliverPadding(
                padding: EdgeInsets.fromLTRB(16, 0, 16, 24),
                sliver: SliverToBoxAdapter(
                  child: OnCard(
                    child: Text(
                      'No holdings to show.',
                      style: TextStyle(fontSize: 14, color: Tokens.muted),
                    ),
                  ),
                ),
              )
            else
              SliverPadding(
                padding: EdgeInsets.fromLTRB(16, 0, 16, 24 + bottom),
                sliver: SliverList.separated(
                  itemCount: rows.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 12),
                  itemBuilder: (context, i) {
                    final h = rows[i];
                    final symbol = strAt(h, 'symbol');
                    return Entrance(
                      key: ValueKey(
                        symbol != null && !twice.contains(symbol)
                            ? symbol
                            : 'row-$i',
                      ),
                      index: i,
                      child: HoldingRow(
                        h,
                        weight: weightOf(h, summary),
                        onTap: symbol == null
                            ? null
                            : () => widget.onOpenStock(symbol),
                      ),
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard(this.s);
  final HoldingsSummary s;

  @override
  Widget build(BuildContext context) {
    final amount = formatSigned(s.dayChange?.roundToDouble());
    final pct = formatSigned(s.dayPct, percent: true);
    final noChange = s.dayChange == null && s.dayPct == null;
    final partial = s.total != null && s.counted < s.of;
    Tone calm(Tone t) => t == Tone.none ? Tone.flat : t;
    return Semantics(
      container: true,
      label:
          'Value of holdings ${formatInr(s.total)}. '
          'Today ${noChange ? 'not available' : '${spokenChange(amount)} ${amount.tone == Tone.none ? '' : amount.text.replaceFirst(RegExp(r'^[▲▼] [+−]'), '')}, ${spokenChange(pct)}'}. '
          '${s.up} up, ${s.down} down'
          '${s.flat > 0 ? ', ${s.flat} unchanged' : ''}.',
      child: ExcludeSemantics(
        child: Glass(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Value of holdings',
                style: TextStyle(fontSize: 12, color: Tokens.muted),
              ),
              const SizedBox(height: 4),
              FigureText(
                s.total == null ? null : formatInr(s.total),
                size: 30,
                bold: true,
              ),
              if (partial)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(
                    'Adds up ${s.counted} of ${s.of} holdings; the rest have no value yet.',
                    style: const TextStyle(fontSize: 12, color: Tokens.muted),
                  ),
                ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  if (noChange)
                    const ChangeChip(notAvailable, Tone.flat)
                  else ...[
                    ChangeChip(amount.text, calm(amount.tone)),
                    ChangeChip(pct.text, calm(pct.tone)),
                  ],
                  const Text(
                    'today',
                    style: TextStyle(fontSize: 12, color: Tokens.muted),
                  ),
                ],
              ),
              if (s.withChange > 0) ...[
                const SizedBox(height: 14),
                _Breadth(s),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// How many holdings are up, down or unchanged today. The bar is only a glance: the counts beneath it carry the meaning,
/// each with its arrow and its word.
class _Breadth extends StatelessWidget {
  const _Breadth(this.s);
  final HoldingsSummary s;

  @override
  Widget build(BuildContext context) {
    Widget count(String mark, int n, String word, Color c) => Text.rich(
      TextSpan(
        children: [
          TextSpan(
            text: '$mark ',
            style: TextStyle(color: c),
          ),
          TextSpan(
            text: '$n $word',
            style: const TextStyle(color: Tokens.text),
          ),
        ],
      ),
      style: const TextStyle(
        fontSize: 13,
        fontWeight: FontWeight.w500,
        fontFeatures: tabular,
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        BreadthBar(up: s.up, down: s.down, flat: s.flat),
        const SizedBox(height: 8),
        Wrap(
          spacing: 16,
          runSpacing: 4,
          children: [
            count('▲', s.up, 'up', Tokens.profit),
            count('▼', s.down, 'down', Tokens.loss),
            if (s.flat > 0) count('–', s.flat, 'unchanged', Tokens.muted),
          ],
        ),
      ],
    );
  }
}

class _SortChips extends StatelessWidget {
  const _SortChips({required this.value, required this.onChanged});
  final HoldingSort value;
  final ValueChanged<HoldingSort> onChanged;

  static const _labels = {
    HoldingSort.value: 'Value',
    HoldingSort.today: 'Today',
    HoldingSort.name: 'A–Z',
  };
  static const _spoken = {
    HoldingSort.value: 'Sort by value, largest first',
    HoldingSort.today: 'Sort by today\'s change, best first',
    HoldingSort.name: 'Sort by name, A to Z',
  };

  @override
  Widget build(BuildContext context) => Row(
    children: [
      const Text('Sort', style: TextStyle(fontSize: 12, color: Tokens.muted)),
      const SizedBox(width: 10),
      Expanded(
        child: Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [for (final e in _labels.entries) _chip(e.key, e.value)],
        ),
      ),
    ],
  );

  Widget _chip(HoldingSort s, String label) {
    final on = s == value;
    return Semantics(
      button: true,
      selected: on,
      label: _spoken[s],
      child: ExcludeSemantics(
        child: Material(
          color: on ? Tokens.action : Tokens.glassDense,
          shape: StadiumBorder(
            side: BorderSide(color: on ? Colors.transparent : Tokens.edge),
          ),
          child: InkWell(
            customBorder: const StadiumBorder(),
            onTap: () {
              if (!on) {
                // a light tick for a choice made; never let a missing vibrator break the tap
                HapticFeedback.selectionClick().catchError((_) {});
                onChanged(s);
              }
            },
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minHeight: Tokens.minTouch,
                minWidth: Tokens.minTouch,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    if (on) ...[
                      const Icon(
                        Icons.check_rounded,
                        size: 16,
                        color: Tokens.onAction,
                      ),
                      const SizedBox(width: 4),
                    ],
                    Text(
                      label,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: on ? Tokens.onAction : Tokens.text,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
