import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/empty_state.dart';
import '../widgets/on_card.dart';
import '../widgets/performance_chart.dart';
import '../widgets/figure_text.dart';
import '../widgets/status_pill.dart';
import '../widgets/store_view.dart';
import 'practice_order.dart';

const practiceMoney = 'Practice money';

/// The practice portfolio and the paper accounts. Orders here are practice money. Nothing here is ever added to a Groww figure.
class PracticeScreen extends StatelessWidget {
  const PracticeScreen({super.key, required this.onOpenStock});
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return RefreshIndicator(
      onRefresh: () => sv.practice.refresh(),
      child: ListenableBuilder(
        listenable: sv.practice,
        builder: (context, _) {
          final s = sv.practice.state, d = s.data;
          final accounts = rowsAt(mapAt(d, 'accounts'), 'accounts');
          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
            children: [
              if (s.loading) const LinearProgressIndicator(minHeight: 2),
              OnCard(
                child: PricesLine(s, sv.now(), at: timeAt(d, 'priced_at')),
              ),
              const SizedBox(height: 8),
              if (d == null)
                EmptyState(emptyText(s), icon: Icons.school_outlined)
              else if (readProblem(s, 'started') != null)
                EmptyState(
                  'The practice account could not be read: ${readProblem(s, 'started')}.',
                  icon: Icons.school_outlined,
                )
              else ...[
                _Portfolio(d: d, onOpenStock: onOpenStock),
                const SizedBox(height: 12),
                const PracticeOrderCard(),
                const SizedBox(height: 16),
                const Text(
                  'Paper accounts',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    color: Tokens.text,
                  ),
                ),
                const SizedBox(height: 8),
                if (accounts.isEmpty)
                  const OnCard(
                    child: Text(
                      'No paper accounts yet.',
                      style: TextStyle(fontSize: 14, color: Tokens.muted),
                    ),
                  ),
                for (final a in accounts)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _Account(a),
                  ),
              ],
              const SizedBox(height: dockClearance),
            ],
          );
        },
      ),
    );
  }
}

Widget _tag() => const StatusPill(practiceMoney, color: Tokens.warning);

class _Portfolio extends StatelessWidget {
  const _Portfolio({required this.d, required this.onOpenStock});
  final Json d;
  final void Function(String) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final pl = formatSigned(numAt(d, 'pl'));
    final plPct = formatSigned(numAt(d, 'pl_pct'), percent: true);
    final positions = rowsAt(d, 'positions');
    final points = [
      for (final e in rowsAt(d, 'equity'))
        if (numAt(e, 'value') != null)
          ChartPoint(numAt(e, 'value')!.toDouble(), strAt(e, 'date') ?? ''),
    ];
    // the last saved day can be today: the change is from the saved day before it
    final day = points.length >= 2 && numAt(d, 'value') != null
        ? points.last.value - points[points.length - 2].value
        : null;
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Practice portfolio',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    color: Tokens.text,
                  ),
                ),
              ),
              _tag(),
            ],
          ),
          const SizedBox(height: 8),
          if (d['started'] != true)
            const Text(
              'Not started yet. Practice trades appear here once the first one is made below.',
              style: TextStyle(fontSize: 14, color: Tokens.muted),
            )
          else ...[
            FigureText(
              numAt(d, 'value') == null ? null : formatInr(numAt(d, 'value')),
              size: 28,
              bold: true,
            ),
            FigureText(
              '${pl.text}  (${plPct.text})',
              size: 14,
              color: toneColor(pl.tone),
            ),
            if (day != null)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text(
                  'Since the day before: ${formatSigned(day).text}',
                  style: TextStyle(
                    fontSize: 12.5,
                    color: toneColor(formatSigned(day).tone),
                  ),
                ),
              ),
            if (points.length >= 2)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Semantics(
                  label:
                      'Practice value by day, ${points.last.value >= points.first.value ? 'up' : 'down'} since ${points.first.label}. Drag along it to read values.',
                  child: PerformanceChart(
                    points: points,
                    color: points.last.value >= points.first.value
                        ? Tokens.profit
                        : Tokens.loss,
                    format: formatInr,
                  ),
                ),
              ),
            const SizedBox(height: 6),
            Text(
              'Cash ${formatInr(numAt(d, 'cash'))}  ·  started with ${formatInr(numAt(d, 'starting_cash'))}',
              style: const TextStyle(fontSize: 12, color: Tokens.muted),
            ),
            if (positions.isEmpty)
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text(
                  'No practice positions.',
                  style: TextStyle(fontSize: 14, color: Tokens.muted),
                ),
              ),
            for (final p in positions)
              InkWell(
                onTap: strAt(p, 'symbol') == null
                    ? null
                    : () => onOpenStock(strAt(p, 'symbol')!),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: Tokens.minTouch),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Text(
                              '${strAt(p, 'symbol') ?? 'Unknown'}  ×${qtyText(numAt(p, 'qty'))}',
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: Tokens.text,
                              ),
                            ),
                            Text(
                              'Bought at ${formatInr(numAt(p, 'avg_price'))}  ·  now ${numAt(p, 'price') == null ? 'no price' : formatInr(numAt(p, 'price'))}',
                              style: const TextStyle(
                                fontSize: 12,
                                color: Tokens.muted,
                              ),
                            ),
                          ],
                        ),
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          FigureText(
                            // an older server sends 0 for a share it has no price for: that is not "no change"
                            numAt(p, 'price') == null
                                ? 'no price'
                                : formatSigned(numAt(p, 'pl')).text,
                            size: 14,
                            align: Alignment.centerRight,
                            color: numAt(p, 'price') == null
                                ? Tokens.muted
                                : toneColor(formatSigned(numAt(p, 'pl')).tone),
                          ),
                          if (numAt(p, 'price') != null)
                            Text(
                              '${formatInr(numAt(p, 'value'))}  ·  ${formatSigned(numAt(p, 'pl_pct'), percent: true).text}',
                              style: const TextStyle(
                                fontSize: 12,
                                color: Tokens.muted,
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
          ],
        ],
      ),
    );
  }
}

class _Account extends StatelessWidget {
  const _Account(this.a);
  final Json a;

  @override
  Widget build(BuildContext context) {
    final started = boolAt(a, 'started');
    final ret = formatSigned(numAt(a, 'strategy_return'), percent: true);
    final bench = formatSigned(numAt(a, 'benchmark_return'), percent: true);
    final gap = formatSigned(numAt(a, 'gap'), percent: true);
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  strAt(a, 'title') ?? strAt(a, 'key') ?? 'Paper account',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: Tokens.text,
                  ),
                ),
              ),
              _tag(),
            ],
          ),
          if (strAt(a, 'about') != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                strAt(a, 'about')!,
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12, color: Tokens.muted),
              ),
            ),
          const SizedBox(height: 8),
          if (!started)
            const Text(
              'Not started yet',
              style: TextStyle(fontSize: 14, color: Tokens.muted),
            )
          else ...[
            Text(
              'Value ${formatInr(numAt(a, 'value'))}  ·  since ${strAt(a, 'since') ?? 'date not known'}',
              style: const TextStyle(fontSize: 14, color: Tokens.text),
            ),
            const SizedBox(height: 4),
            FigureText(
              'Strategy ${ret.text}   ${strAt(a, 'benchmark') ?? 'Benchmark'} ${bench.text}',
              size: 14,
              color: Tokens.text,
            ),
            FigureText('Gap ${gap.text}', size: 12, color: toneColor(gap.tone)),
          ],
          if (strAt(a, 'error') != null)
            const Padding(
              padding: EdgeInsets.only(top: 4),
              child: Text(
                'This account could not be read.',
                style: TextStyle(fontSize: 12, color: Tokens.warning),
              ),
            ),
        ],
      ),
    );
  }
}
