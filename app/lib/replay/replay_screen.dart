import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../stop/stop_sheet.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/empty_state.dart';
import '../widgets/figure_text.dart';
import '../widgets/performance_chart.dart';
import '../widgets/store_view.dart';

const _who = {'you': 'You', 'agent': 'The agent', 'nifty': 'Index fund'};

/// The replays saved on the server, to look at: each one's dates, how you, the agent and the index fund did, the value
/// curve, what you and the agent hold, and the scorecard once it has ended. Starting a replay, stepping its clock and
/// trading in it are done on the dashboard; there is nothing on this page that changes one.
class ReplayScreen extends StatefulWidget {
  const ReplayScreen({super.key});

  @override
  State<ReplayScreen> createState() => _ReplayScreenState();
}

class _ReplayScreenState extends State<ReplayScreen> {
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_started) {
      _started = true;
      ServicesScope.of(context).replays
          .load(); // not one of the views the app reads at start
    }
  }

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return AppGround(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          surfaceTintColor: Colors.transparent,
          scrolledUnderElevation: 0,
          title: const Text(
            'Replays',
            style: TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
          actions: const [StopButton(), SizedBox(width: 8)],
        ),
        body: RefreshIndicator(
          onRefresh: sv.replays.refresh,
          child: ListenableBuilder(
            listenable: sv.replays,
            builder: (context, _) {
              final s = sv.replays.state;
              final rows = rowsAt(s.data, 'replays');
              return ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: EdgeInsets.fromLTRB(
                  16,
                  4,
                  16,
                  24 + MediaQuery.paddingOf(context).bottom,
                ),
                children: [
                  if (s.loading) const LinearProgressIndicator(minHeight: 2),
                  freshnessChip(s),
                  const SizedBox(height: 8),
                  if (s.data == null)
                    EmptyState(emptyText(s), icon: Icons.history_rounded)
                  else if (readProblem(s, 'replays') != null)
                    EmptyState(
                      'The replays could not be read: ${readProblem(s, 'replays')}.',
                      icon: Icons.history_rounded,
                    )
                  else if (rows.isEmpty)
                    const EmptyState(
                      'No replays yet. Start one on the dashboard.',
                      icon: Icons.history_rounded,
                    ),
                  for (final r in rows) _ReplayCard(r),
                  const Padding(
                    padding: EdgeInsets.only(top: 14),
                    child: Text(
                      'View only. A replay is practice on past prices: no real order is ever placed in one. Starting, stepping and trading a replay are done on the dashboard.',
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.4,
                        color: Tokens.muted,
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

class _ReplayCard extends StatelessWidget {
  const _ReplayCard(this.r);
  final Json r;

  @override
  Widget build(BuildContext context) {
    final race = mapAt(r, 'race');
    final dates = [
      for (final d
          in (race?['dates'] is List ? race!['dates'] as List : const []))
        '$d',
    ];
    List<double?> series(String w) => [
      for (final v in (race?[w] is List ? race![w] as List : const []))
        v is num ? v.toDouble() : null,
    ];
    final you = series('you'), index = series('nifty');
    final ok =
        dates.length >= 2 && you.length == dates.length && !you.contains(null);
    final ended = strAt(r, 'ended');
    final tiles = mapAt(r, 'tiles');
    final card = mapAt(r, 'scorecard');
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Glass(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    strAt(r, 'name') ?? 'Replay',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: Tokens.text,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  ended == null ? 'In progress' : 'Ended',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: ended == null ? Tokens.warning : Tokens.muted,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 2),
            Text(
              [
                if (strAt(r, 'universe') != null) strAt(r, 'universe')!,
                '${strAt(r, 'start') ?? '?'} to ${strAt(r, 'clock') ?? '?'}',
                if (numAt(r, 'cash') != null)
                  'started with ${formatInr(numAt(r, 'cash')!)}',
              ].join(' · '),
              style: const TextStyle(
                fontSize: 12.5,
                height: 1.4,
                color: Tokens.muted,
              ),
            ),
            const SizedBox(height: 10),
            for (final w in _who.keys)
              if (mapAt(tiles, w) != null) _result(_who[w]!, mapAt(tiles, w)!),
            if (ok) ...[
              const SizedBox(height: 10),
              PerformanceChart(
                points: [
                  for (var i = 0; i < dates.length; i++)
                    ChartPoint(you[i]!, dates[i]),
                ],
                compare: index.length == dates.length ? index : null,
                color: Tokens.accentText,
                format: formatInr,
                height: 120,
              ),
              const SizedBox(height: 4),
              const Text(
                'Solid line: you. Dashed grey line: the index fund. Drag along the chart to read a day.',
                style: TextStyle(
                  fontSize: 12.5,
                  height: 1.4,
                  color: Tokens.muted,
                ),
              ),
            ],
            for (final w in const ['you', 'agent'])
              if (rowsAt(mapAt(r, 'holdings'), w).isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: Text(
                    '${_who[w]} ${w == 'you' ? 'hold' : 'holds'}: ${[for (final h in rowsAt(mapAt(r, 'holdings'), w)) '${strAt(h, 'symbol')} × ${numAt(h, 'qty')?.toInt() ?? '?'}'].join(', ')}',
                    style: const TextStyle(
                      fontSize: 13.5,
                      height: 1.45,
                      color: Tokens.text,
                    ),
                  ),
                ),
            if (card != null) ...[
              const Padding(
                padding: EdgeInsets.only(top: 12, bottom: 2),
                child: Text(
                  'Scorecard',
                  style: TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
              ),
              for (final w in _who.keys)
                if (mapAt(card, w) != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 3),
                    child: Text(
                      '${_who[w]}: ${[if (numAt(mapAt(card, w), 'cagr') != null) '${formatSigned(numAt(mapAt(card, w), 'cagr'), percent: true).text} a year', if (numAt(mapAt(card, w), 'trades') != null) '${numAt(mapAt(card, w), 'trades')!.toInt()} trades', if (numAt(mapAt(card, w), 'charges') != null) 'charges ${formatInr(numAt(mapAt(card, w), 'charges')!)}', if (numAt(mapAt(card, w), 'hit_rate') != null) '${(numAt(mapAt(card, w), 'hit_rate')! * 100).round()}% of shares made money'].join(' · ')}',
                      style: const TextStyle(
                        fontSize: 13.5,
                        height: 1.45,
                        color: Tokens.text,
                      ),
                    ),
                  ),
            ],
          ],
        ),
      ),
    );
  }

  /// One portfolio's result: its name with the worst fall under it, and its return flush right.
  Widget _result(String name, Json t) {
    final ret = formatSigned(numAt(t, 'return'), percent: true);
    final fall = numAt(t, 'worst_fall');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  name,
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w600,
                    color: Tokens.text,
                  ),
                ),
                if (fall != null)
                  Text(
                    'worst fall ${(fall.abs() * 100).toStringAsFixed(1)}%',
                    style: const TextStyle(fontSize: 12.5, color: Tokens.muted),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                ret.text,
                style: TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w700,
                  color: toneColor(ret.tone),
                ),
              ),
              if (numAt(t, 'value') != null)
                Text(
                  formatInr(numAt(t, 'value')!),
                  style: const TextStyle(fontSize: 12.5, color: Tokens.muted),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
