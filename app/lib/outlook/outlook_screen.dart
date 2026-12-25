import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/empty_state.dart';
import '../widgets/figure_text.dart';
import '../widgets/on_card.dart';
import '../widgets/status_pill.dart';
import '../widgets/store_view.dart';

const _groups = ['Mid', 'Small', 'Smaller', 'Large'];
const _about = {
  'Large': 'the 100 most-traded shares',
  'Mid': 'the next 150 by trading',
  'Small': 'the next 250 by trading',
  'Smaller': 'below the top 500, trading at least ₹1 crore a day',
};
const _short = 12;

/// The 3-month outlook: in each size group, the shares the server's tested ranking puts in its top and bottom fifth,
/// each list with how often such calls were right in the test. A group whose test failed shows no list. View only:
/// nothing here places or suggests an order.
class OutlookScreen extends StatefulWidget {
  const OutlookScreen({super.key, required this.onOpenStock});
  final void Function(String) onOpenStock;

  @override
  State<OutlookScreen> createState() => _OutlookScreenState();
}

class _OutlookScreenState extends State<OutlookScreen> {
  bool _started = false;
  String _group = _groups.first;
  final _all = <String>{};

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_started) {
      _started = true;
      ServicesScope.of(context).outlook
          .load(); // not one of the views the app reads at start
    }
  }

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return RefreshIndicator(
      onRefresh: sv.outlook.refresh,
      child: ListenableBuilder(
        listenable: sv.outlook,
        builder: (context, _) {
          final s = sv.outlook.state;
          final d = s.data;
          final g = mapAt(mapAt(d, 'groups'), _group);
          final String? note = d == null
              ? emptyText(s)
              : boolAt(d, 'off')
              ? 'The outlook is not switched on on the server.'
              : boolAt(d, 'pending')
              ? 'The server is working the outlook out. The first time takes a while.'
              : readProblem(s, 'groups') != null
              ? 'The outlook could not be read: ${readProblem(s, 'groups')}.'
              : null;
          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 4, 16, dockClearance),
            children: [
              if (s.loading) const LinearProgressIndicator(minHeight: 2),
              freshnessChip(s),
              const SizedBox(height: 8),
              if (note != null)
                EmptyState(note, icon: Icons.insights_outlined)
              else ...[
                const Text(
                  'How each share is likely to do over the next 3 months, against similar shares. '
                  'This is a ranking on past prices, tested on 2007 to 2026. '
                  'About 45 of every 100 calls were wrong.',
                  style: TextStyle(
                    fontSize: 13.5,
                    height: 1.4,
                    color: Tokens.muted,
                  ),
                ),
                if (boolAt(d, 'fell_hard'))
                  const Padding(
                    padding: EdgeInsets.only(top: 10),
                    child: OnCard(
                      child: Text(
                        'The market has fallen hard in the last 3 months. After falls like this (2009, 2020) this ranking was wrong more often than right.',
                        style: TextStyle(fontSize: 13.5, color: Tokens.warning),
                      ),
                    ),
                  ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    for (final name in _groups)
                      Expanded(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 2),
                          child: Semantics(
                            button: true,
                            selected: name == _group,
                            child: Material(
                              color: name == _group
                                  ? Tokens.action
                                  : Colors.transparent,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(
                                  Tokens.radius,
                                ),
                                side: const BorderSide(color: Tokens.edge),
                              ),
                              child: InkWell(
                                onTap: () => setState(() => _group = name),
                                child: SizedBox(
                                  height: Tokens.minTouch,
                                  child: Center(
                                    child: Text(
                                      name,
                                      style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w600,
                                        color: name == _group
                                            ? Tokens.onAction
                                            : Tokens.text,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
                Padding(
                  padding: const EdgeInsets.only(top: 6, bottom: 4),
                  child: Text(
                    '$_group: ${_about[_group]}. ${numAt(g, 'ranked')?.toInt() ?? 0} shares ranked. '
                    'Groups are by how much a share trades, not company value.',
                    style: const TextStyle(fontSize: 12.5, color: Tokens.muted),
                  ),
                ),
                _list(g, 'better', 'Likely to do better', Tokens.profit),
                _list(g, 'worse', 'Likely to do worse', Tokens.loss),
                _History(rowsAt(d, 'history'), _group),
                Padding(
                  padding: const EdgeInsets.only(top: 14),
                  child: Text(
                    'Prices to ${strAt(d, 'prices_as_of') ?? 'an unknown day'}, from NSE\'s daily files. '
                    '"Better" means better than the middle share of its group, not that it will rise. '
                    'News is marked good or bad by the server\'s own small AI model, which can be wrong. '
                    'View only: not advice, and no order is ever placed from here.',
                    style: const TextStyle(
                      fontSize: 12.5,
                      height: 1.4,
                      color: Tokens.muted,
                    ),
                  ),
                ),
              ],
            ],
          );
        },
      ),
    );
  }

  /// The week's headlines on this share, as the server's own tagger labelled them; null when it sent none.
  String? _newsLine(Json r) {
    final n = mapAt(r, 'news');
    if (n == null) return null;
    final good = numAt(n, 'good')?.toInt() ?? 0,
        bad = numAt(n, 'bad')?.toInt() ?? 0;
    final count = good + bad == 0
        ? 'News this week, none marked good or bad'
        : 'News this week: $good good, $bad bad';
    return boolAt(r, 'news_against')
        ? '$count. That goes against this call: read it before trusting this. Latest: ${strAt(n, 'latest') ?? ''}'
        : '$count. Latest: ${strAt(n, 'latest') ?? ''}';
  }

  Widget _list(Json? g, String side, String title, Color color) {
    final rate = numAt(mapAt(g, 'tested'), side);
    final rows = rowsAt(g, side);
    final key = '$_group/$side';
    final shown = _all.contains(key) ? rows : rows.take(_short).toList();
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: OnCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title,
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: color,
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(top: 2, bottom: 4),
              child: Text(
                rate == null
                    ? 'No reliable forecast: the test failed for this group, so no list is shown.'
                    : rows.isEmpty
                    ? 'Too few shares to rank today.'
                    : 'In the test, calls like these were right about ${(rate * 100).round()} times in 100.',
                style: const TextStyle(fontSize: 12.5, color: Tokens.muted),
              ),
            ),
            for (final r in shown)
              InkWell(
                onTap: strAt(r, 'symbol') == null
                    ? null
                    : () => widget.onOpenStock(strAt(r, 'symbol')!),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: Tokens.minTouch),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Wrap(
                              spacing: 6,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text(
                                  strAt(r, 'symbol') ?? 'Unknown',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w600,
                                    color: Tokens.text,
                                  ),
                                ),
                                if (boolAt(r, 'held'))
                                  const StatusPill(
                                    'You hold',
                                    color: Tokens.accent,
                                  ),
                              ],
                            ),
                            Text(
                              boolAt(r, 'jump')
                                  ? 'Its price jumped in one day, like a split or demerger: check before trusting this.'
                                  : (strAt(r, 'name') ?? ''),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                color: boolAt(r, 'jump')
                                    ? Tokens.warning
                                    : Tokens.muted,
                              ),
                            ),
                            if (_newsLine(r) != null)
                              Text(
                                _newsLine(r)!,
                                maxLines: 3,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 12,
                                  height: 1.3,
                                  color: boolAt(r, 'news_against')
                                      ? Tokens.warning
                                      : Tokens.muted,
                                ),
                              ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          FigureText(
                            formatInr(numAt(r, 'price')),
                            align: Alignment.centerRight,
                          ),
                          Text(
                            '6 months ${formatSigned(numAt(r, 'ret_6m'), percent: true).text}',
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
            if (rows.length > _short)
              TextButton(
                onPressed: () => setState(
                  () => _all.contains(key) ? _all.remove(key) : _all.add(key),
                ),
                child: Text(
                  _all.contains(key) ? 'Show fewer' : 'Show all ${rows.length}',
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// How the calls saved at each month's start did, once their 63 trading days were over.
class _History extends StatelessWidget {
  const _History(this.months, this.group);
  final List<Json> months;
  final String group;

  @override
  Widget build(BuildContext context) {
    String line(Json m) {
      final s = mapAt(mapAt(m, 'score'), group);
      String part(String side) {
        final v = s?[side];
        return v is List && v.length == 2
            ? '$side ${v[0]} of ${v[1]} right'
            : '$side not scored';
      }

      return mapAt(m, 'score') == null
          ? '${strAt(m, 'month')}: saved, marked after 63 trading days'
          : s == null
          ? '${strAt(m, 'month')}: no calls for this group'
          : '${strAt(m, 'month')}: ${part('better')}, ${part('worse')}';
    }

    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: OnCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'How saved calls did',
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: Tokens.text,
              ),
            ),
            if (months.isEmpty)
              const Text(
                'No calls saved yet.',
                style: TextStyle(fontSize: 13, color: Tokens.muted),
              ),
            for (final m in months.take(12))
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  line(m),
                  style: const TextStyle(fontSize: 13, color: Tokens.muted),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
