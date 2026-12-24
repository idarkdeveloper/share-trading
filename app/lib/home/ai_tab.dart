import 'feed_cards.dart';

import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/figure_text.dart';
import '../widgets/on_card.dart';
import '../widgets/sparkline.dart';
import '../widgets/status_pill.dart';
import 'analytics_math.dart';
import 'holding_row.dart' show spokenChange;
import 'holdings_math.dart';
import 'idea_row.dart';

String _pct(double f, {int digits = 1}) =>
    '${(f * 100).toStringAsFixed(digits)}%';

/// AI Insights: never an empty page. A short briefing worked out from the holdings (it says plainly that it is not
/// Claude's writing), Claude's calls on the shares you hold when there are any, the day's biggest gain and drop, every
/// holding as a row that opens out, and the disclosed deals that involve your shares. Read-only: nothing here can place
/// or change an order.
class AiTab extends StatelessWidget {
  const AiTab({
    super.key,
    required this.holdings,
    required this.summary,
    required this.recs,
    required this.deals,
    required this.onOpenStock,
    this.brief,
    this.insights,
    this.ideasProblem,
  });

  /// Why Claude's calls, news and deals could not be read, or null when they were.
  final String? ideasProblem;
  final List<Json> holdings;
  final HoldingsSummary summary;

  /// The written summary of the last daily email, as the server kept it (kind, day, writer, summary), or null.
  final Json? brief;

  /// The whole ideas feed, for the read-only cards in feed_cards.dart.
  final Json? insights;

  /// Claude's open recommendations (any share); the ones on your holdings are picked out here.
  final List<Json> recs;

  /// Disclosed bulk, block and insider deals from the ideas feed (any share).
  final List<Json> deals;
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final held = {for (final h in holdings) strAt(h, 'symbol')}..remove(null);
    final open = [
      for (final r in recs)
        if (r['dismissed'] != true) r,
    ];
    final mine = [
      for (final r in open)
        if (held.contains(strAt(r, 'symbol'))) r,
    ];
    final myDeals = [
      for (final d in deals)
        if (held.contains(strAt(d, 'ticker'))) d,
    ];
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, dockClearance),
      children: [
        if (ideasProblem != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: OnCard(
              child: Text(
                'Claude\'s calls, news and deals could not be read: $ideasProblem.',
                style: const TextStyle(fontSize: 14, color: Tokens.warning),
              ),
            ),
          ),
        if (strAt(brief, 'summary') != null) ...[
          _EmailBrief(brief!),
          const SizedBox(height: 12),
        ],
        MarketMoodCard(mapAt(brief, 'morning'), live: mapAt(insights, 'mood')),
        const SizedBox(height: 12),
        _Briefing(
          holdings: holdings,
          summary: summary,
          mineCount: mine.length,
          otherCount: open.length - mine.length,
        ),
        if (mine.isNotEmpty) ...[
          const _Heading('Claude\'s calls on your holdings'),
          for (final r in mine)
            IdeaRow(
              r,
              trend: numsAt(
                holdings.firstWhere(
                  (h) => strAt(h, 'symbol') == strAt(r, 'symbol'),
                  orElse: () => const {},
                ),
                'trend',
              ),
              onTap: () => onOpenStock(strAt(r, 'symbol')!),
            ),
        ],
        WatchCard(mapAt(brief, 'morning'), onOpenStock: onOpenStock),
        const SizedBox(height: 12),
        _Movers(
          holdings: holdings,
          dealCount: myDeals.length,
          onOpenStock: onOpenStock,
        ),
        const SizedBox(height: 12),
        _Insights(
          holdings: holdings,
          summary: summary,
          recs: mine,
          onOpenStock: onOpenStock,
        ),
        HoldingsNewsCard(
          mapAt(brief, 'evening'),
          live: mapAt(insights, 'news'),
        ),
        StopsCard(rowsAt(insights, 'stops')),
        ScreenCard(mapAt(brief, 'morning'), onOpenStock: onOpenStock),
        TrackRecordCard(mapAt(insights, 'track_record')),
        if (myDeals.isNotEmpty) ...[
          const _Heading('Smart money on your holdings'),
          for (final d in myDeals.take(8)) _DealLine(d),
          if (myDeals.length > 8)
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 0, 4, 0),
              child: Text(
                '${myDeals.length - 8} more are on the Ideas tab.',
                style: const TextStyle(fontSize: 13, color: Tokens.muted),
              ),
            ),
        ],
        const Padding(
          padding: EdgeInsets.only(top: 22),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(Icons.lock_outline_rounded, size: 18, color: Tokens.muted),
              SizedBox(width: 8),
              Flexible(
                child: Text(
                  'Read only · No orders placed here',
                  style: TextStyle(fontSize: 14, color: Tokens.muted),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/// The words that topped your last daily email, exactly as the server kept them, with who wrote them and when. They were
/// checked against the data when they were written; the figures in them are that day's, not necessarily today's.
class _EmailBrief extends StatelessWidget {
  const _EmailBrief(this.brief);
  final Json brief;

  @override
  Widget build(BuildContext context) {
    final kind = strAt(brief, 'kind');
    final writer = (strAt(brief, 'writer') ?? '').toLowerCase();
    final d = DateTime.tryParse(strAt(brief, 'day') ?? '');
    final day = d == null ? null : '${d.day} ${_months[d.month - 1]}';
    final by = writer.startsWith('claude')
        ? 'Written by Claude'
        : writer.startsWith('ollama')
        ? 'Written by a local model'
        : 'Written by the server\'s rules';
    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(
                    Icons.mail_outline_rounded,
                    size: 22,
                    color: Tokens.accentText,
                  ),
                  const SizedBox(width: 10),
                  Flexible(
                    child: Text(
                      kind == 'evening'
                          ? 'From your evening email'
                          : kind == 'morning'
                          ? 'From your morning email'
                          : 'From your daily email',
                      style: const TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w700,
                        color: Tokens.text,
                      ),
                    ),
                  ),
                ],
              ),
              DecoratedBox(
                decoration: BoxDecoration(
                  color: Tokens.glassDense,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: Tokens.edge),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  child: Text(
                    day == null ? by : '$by · $day',
                    style: const TextStyle(fontSize: 12, color: Tokens.muted),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            strAt(brief, 'summary')!,
            style: const TextStyle(
              fontSize: 15,
              height: 1.4,
              color: Tokens.text,
            ),
          ),
          const SizedBox(height: 10),
          const Text(
            'The same words as in the email, checked against the data on the server when they were written. The figures are from that email, not live.',
            style: TextStyle(fontSize: 12, height: 1.3, color: Tokens.muted),
          ),
        ],
      ),
    );
  }
}

class _Heading extends StatelessWidget {
  const _Heading(this.title);
  final String title;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 18, 4, 8),
    child: Text(
      title,
      style: const TextStyle(
        fontSize: 17,
        fontWeight: FontWeight.w700,
        color: Tokens.text,
      ),
    ),
  );
}

/// The briefing: one headline about concentration with a bar for the three biggest holdings, the largest holding, a line
/// each for today and for risk when their figures exist, and where Claude stands.
class _Briefing extends StatelessWidget {
  const _Briefing({
    required this.holdings,
    required this.summary,
    required this.mineCount,
    required this.otherCount,
  });
  final List<Json> holdings;
  final HoldingsSummary summary;
  final int mineCount, otherCount;

  void _sources(BuildContext context) => showModalBottomSheet<void>(
    context: context,
    backgroundColor: Colors.transparent,
    builder: (_) => const _SourcesSheet(),
  );

  @override
  Widget build(BuildContext context) {
    final s = summary;
    final byWeight = [
      for (final h in holdings)
        if (weightOf(h, s) != null && strAt(h, 'symbol') != null) h,
    ]..sort((a, b) => weightOf(b, s)!.compareTo(weightOf(a, s)!));
    final top = byWeight.take(3).toList();
    final topShare = top.fold<double>(0, (a, h) => a + weightOf(h, s)!);
    final headline = byWeight.isEmpty
        ? 'No holding has a value yet.'
        : byWeight.length >= 3
        ? 'Your top 3 holdings make up ${_pct(topShare)} of your portfolio.'
        : 'Your ${byWeight.length == 1 ? 'only valued holding is' : '${byWeight.length} holdings are'} the whole portfolio.';
    final extra = <String>[];
    if (s.withChange > 0) {
      final day = formatSigned(s.dayPct, percent: true);
      extra.add(
        'Today ${s.up} of ${s.withChange} holdings are up and ${s.down} are down'
        '${day.tone == Tone.none ? '' : ', together ${spokenChange(day)}'}.',
      );
    }
    final risk = riskStats(holdings);
    if (risk != null) {
      extra.add(
        'It has swung about ${_pct(risk.annualVolatility, digits: 0)} a year lately and sits ${_pct(-risk.drawdownNow)} below its recent high.',
      );
    }
    final claude = mineCount > 0
        ? '$mineCount recommendation${mineCount == 1 ? '' : 's'} on your holdings'
        : otherCount > 0
        ? 'None on your holdings · $otherCount on other shares'
        : 'No new recommendations';
    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // the title, then a chip saying plainly where the words come from; the chip drops below on a narrow phone
          Wrap(
            spacing: 10,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.auto_awesome_outlined,
                    size: 22,
                    color: Tokens.accentText,
                  ),
                  SizedBox(width: 10),
                  Flexible(
                    child: Text(
                      'Portfolio briefing',
                      style: TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w700,
                        color: Tokens.text,
                      ),
                    ),
                  ),
                ],
              ),
              DecoratedBox(
                decoration: BoxDecoration(
                  color: Tokens.glassDense,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: Tokens.edge),
                ),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  child: Text(
                    'Calculated on device · not Claude',
                    style: TextStyle(fontSize: 12, color: Tokens.muted),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Text(
            headline,
            style: const TextStyle(
              fontSize: 22,
              height: 1.2,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
          if (top.isNotEmpty) ...[
            const SizedBox(height: 14),
            _ShareBar([for (final h in byWeight) weightOf(h, s)!]),
            const SizedBox(height: 12),
            LayoutBuilder(
              // the label may take up to 55% and wrap; the value gets the rest, flush right
              builder: (context, c) => Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ConstrainedBox(
                    constraints: BoxConstraints(maxWidth: c.maxWidth * 0.55),
                    child: const Text(
                      'Largest holding',
                      style: TextStyle(fontSize: 15, color: Tokens.muted),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Align(
                      alignment: Alignment.centerRight,
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerRight,
                        child: Text(
                          '${strAt(top.first, 'symbol')} · ${_pct(weightOf(top.first, s)!)}',
                          maxLines: 1,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                            color: Tokens.text,
                            fontFeatures: tabular,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (extra.isNotEmpty) const SizedBox(height: 10),
          for (final l in extra)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Padding(
                    padding: EdgeInsets.only(left: 6, right: 10),
                    child: Text(
                      '•',
                      style: TextStyle(
                        fontSize: 14,
                        height: 1.3,
                        color: Tokens.muted,
                      ),
                    ),
                  ),
                  Expanded(
                    child: Text(
                      l,
                      style: const TextStyle(
                        fontSize: 14,
                        height: 1.3,
                        color: Tokens.text,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          const Divider(height: 20, thickness: 1, color: Tokens.edge),
          Row(
            children: [
              Icon(
                mineCount > 0
                    ? Icons.lightbulb_outline_rounded
                    : Icons.check_circle_outline_rounded,
                size: 22,
                color: mineCount > 0 ? Tokens.accentText : Tokens.muted,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  claude,
                  style: const TextStyle(fontSize: 15, color: Tokens.text),
                ),
              ),
              TextButton(
                onPressed: () => _sources(context),
                style: TextButton.styleFrom(
                  minimumSize: const Size(Tokens.minTouch, Tokens.minTouch),
                  foregroundColor: Tokens.accentText,
                ),
                child: const Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      'Sources',
                      style: TextStyle(fontWeight: FontWeight.w600),
                    ),
                    Icon(Icons.chevron_right_rounded, size: 20),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// A bar split into every holding's share, biggest first: the top three in shades of blue, the rest in greys, with a
/// hairline between neighbours.
class _ShareBar extends StatelessWidget {
  const _ShareBar(this.parts);
  final List<double> parts;

  static const _top = [1.0, 0.72, 0.5];
  static const _rest = [0.34, 0.24, 0.16];

  @override
  Widget build(BuildContext context) {
    final used = parts.fold<double>(0, (a, b) => a + b).clamp(0.0, 1.0);
    int flex(double f) => (f * 1000).round().clamp(1, 1000);
    Color shade(int i) => i < 3
        ? Tokens.accent.withValues(alpha: _top[i])
        : Color.fromRGBO(165, 189, 212, _rest[(i - 3) % 3]);
    return ExcludeSemantics(
      child: ClipRRect(
        borderRadius: BorderRadius.circular(Tokens.radius),
        child: SizedBox(
          height: 10,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var i = 0; i < parts.length; i++)
                Expanded(
                  flex: flex(parts[i]),
                  child: Padding(
                    padding: EdgeInsets.only(left: i == 0 ? 0 : 1),
                    child: ColoredBox(color: shade(i)),
                  ),
                ),
              if (used < 0.999)
                Expanded(
                  flex: flex(1 - used),
                  child: const ColoredBox(
                    color: Color.fromRGBO(165, 189, 212, 0.08),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SourcesSheet extends StatelessWidget {
  const _SourcesSheet();

  @override
  Widget build(BuildContext context) {
    Widget line(String head, String body) => Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            head,
            style: const TextStyle(
              fontSize: 15,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
          const SizedBox(height: 2),
          Text(body, style: const TextStyle(fontSize: 14, color: Tokens.muted)),
        ],
      ),
    );
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Glass(
          dense: true,
          padding: const EdgeInsets.all(18),
          // scrolls rather than overflowing when the text is large
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Where this comes from',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
                const SizedBox(height: 12),
                line(
                  'Holdings, prices and profit',
                  'Your Groww account, read through your server.',
                ),
                line(
                  'Claude\'s calls',
                  'The Ideas feed on your server. Claude only recommends; it cannot place an order from here.',
                ),
                line(
                  'Deals',
                  'Bulk, block and insider disclosures in the same feed.',
                ),
                line(
                  'The briefing, movers and risk figures',
                  'Worked out on this phone from the above and the last 30 daily closes. They are not written by Claude.',
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The day's biggest gain and biggest drop, each with its trend line, and how many disclosed deals involve your shares.
class _Movers extends StatelessWidget {
  const _Movers({
    required this.holdings,
    required this.dealCount,
    required this.onOpenStock,
  });
  final List<Json> holdings;
  final int dealCount;
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final withDay = [
      for (final h in holdings)
        if (numAt(h, 'day_change_pct') != null && strAt(h, 'symbol') != null) h,
    ];
    Json? best, worst;
    for (final h in withDay) {
      final p = numAt(h, 'day_change_pct')!;
      if (p > 0 && (best == null || p > numAt(best, 'day_change_pct')!)) {
        best = h;
      }
      if (p < 0 && (worst == null || p < numAt(worst, 'day_change_pct')!)) {
        worst = h;
      }
    }
    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 8, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Today\'s movers',
            style: TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
          const SizedBox(height: 4),
          if (best == null && worst == null)
            const Padding(
              padding: EdgeInsets.only(top: 6, bottom: 8, right: 8),
              child: Text(
                'No holding moved today, or today\'s figures are not in yet.',
                style: TextStyle(fontSize: 14, color: Tokens.muted),
              ),
            ),
          if (best != null)
            _MoverRow(
              best,
              'Biggest gain',
              () => onOpenStock(strAt(best!, 'symbol')!),
            ),
          if (best != null && worst != null)
            const Divider(height: 1, thickness: 1, color: Tokens.edge),
          if (worst != null)
            _MoverRow(
              worst,
              'Biggest drop',
              () => onOpenStock(strAt(worst!, 'symbol')!),
            ),
          Padding(
            padding: const EdgeInsets.only(top: 6, bottom: 6, right: 8),
            child: Text(
              dealCount == 0
                  ? 'No disclosed deals involve your shares.'
                  : '$dealCount disclosed deal${dealCount == 1 ? '' : 's'} involve${dealCount == 1 ? 's' : ''} your shares (below).',
              style: const TextStyle(fontSize: 13, color: Tokens.muted),
            ),
          ),
        ],
      ),
    );
  }
}

class _MoverRow extends StatelessWidget {
  const _MoverRow(this.h, this.label, this.onTap);
  final Json h;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final symbol = strAt(h, 'symbol')!;
    final c = formatSigned(numAt(h, 'day_change_pct'), percent: true);
    final trend = numsAt(h, 'trend');
    return Semantics(
      container: true,
      button: true,
      label: '$label: $symbol, ${spokenChange(c)}',
      child: ExcludeSemantics(
        child: InkWell(
          borderRadius: BorderRadius.circular(Tokens.radius),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 64),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: Text(
                          symbol,
                          maxLines: 1,
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w700,
                            color: Tokens.text,
                          ),
                        ),
                      ),
                      Text(
                        label,
                        style: const TextStyle(
                          fontSize: 13,
                          color: Tokens.muted,
                        ),
                      ),
                    ],
                  ),
                ),
                if (trend.length >= 2)
                  SizedBox(
                    width: 84,
                    child: Sparkline(
                      trend,
                      color: toneColor(c.tone),
                      height: 32,
                    ),
                  ),
                const SizedBox(width: 10),
                SizedBox(
                  width: 92,
                  child: FigureText(
                    c.text,
                    size: 17,
                    bold: true,
                    color: toneColor(c.tone),
                    align: Alignment.centerRight,
                  ),
                ),
                const Icon(Icons.chevron_right_rounded, color: Tokens.muted),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// "Holding insights": the biggest three holdings as rows that open out, and View all for the rest. Each shows its share
/// of the portfolio, Claude's call when there is one, and plain figures from the recent prices.
class _Insights extends StatefulWidget {
  const _Insights({
    required this.holdings,
    required this.summary,
    required this.recs,
    required this.onOpenStock,
  });
  final List<Json> holdings;
  final HoldingsSummary summary;
  final List<Json> recs;
  final void Function(String symbol) onOpenStock;

  @override
  State<_Insights> createState() => _InsightsState();
}

class _InsightsState extends State<_Insights> {
  bool _all = false;

  @override
  Widget build(BuildContext context) {
    final rows = sortHoldings(widget.holdings, HoldingSort.value);
    final shown = _all ? rows : rows.take(3).toList();
    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 8, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Holding insights',
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
              ),
              if (rows.length > 3)
                TextButton(
                  onPressed: () => setState(() => _all = !_all),
                  style: TextButton.styleFrom(
                    minimumSize: const Size(Tokens.minTouch, Tokens.minTouch),
                    foregroundColor: Tokens.accentText,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        _all ? 'Show fewer' : 'View all ${rows.length}',
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                      Icon(
                        _all
                            ? Icons.expand_less_rounded
                            : Icons.chevron_right_rounded,
                        size: 20,
                      ),
                    ],
                  ),
                ),
            ],
          ),
          if (rows.isEmpty)
            const Padding(
              padding: EdgeInsets.only(bottom: 8, right: 8),
              child: Text(
                'No holdings to show.',
                style: TextStyle(fontSize: 14, color: Tokens.muted),
              ),
            )
          else
            DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(Tokens.radius),
                border: Border.all(color: Tokens.edge),
              ),
              child: Material(
                type: MaterialType.transparency,
                child: Column(
                  children: [
                    for (var i = 0; i < shown.length; i++) ...[
                      if (i > 0)
                        const Divider(
                          height: 1,
                          thickness: 1,
                          color: Tokens.edge,
                        ),
                      _AiHoldingTile(
                        shown[i],
                        weight: weightOf(shown[i], widget.summary),
                        rec: widget.recs.cast<Json?>().firstWhere(
                          (r) =>
                              strAt(r!, 'symbol') == strAt(shown[i], 'symbol'),
                          orElse: () => null,
                        ),
                        onOpen: strAt(shown[i], 'symbol') == null
                            ? null
                            : () => widget.onOpenStock(
                                strAt(shown[i], 'symbol')!,
                              ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          const SizedBox(height: 8),
        ],
      ),
    );
  }
}

class _AiHoldingTile extends StatefulWidget {
  const _AiHoldingTile(this.h, {this.weight, this.rec, this.onOpen});
  final Json h;
  final double? weight;
  final Json? rec;
  final VoidCallback? onOpen;

  @override
  State<_AiHoldingTile> createState() => _AiHoldingTileState();
}

class _AiHoldingTileState extends State<_AiHoldingTile> {
  bool _open = false;

  Widget _kv(String label, String value, {Color color = Tokens.text}) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: const TextStyle(fontSize: 13, color: Tokens.muted),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Align(
                alignment: Alignment.centerRight,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerRight,
                  child: Text(
                    value,
                    maxLines: 1,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: color,
                      fontFeatures: tabular,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      );

  /// What Claude's checks said, in one line, or null when there were none.
  String? _checks(Json rec) {
    final c = rowsAt(rec, 'checks');
    if (c.isEmpty) return null;
    final failed = c.where((x) => x['ok'] != true).toList();
    if (failed.isEmpty) return 'All ${c.length} checks passed';
    return failed
        .map((x) => strAt(x, 'text') ?? strAt(x, 'name') ?? 'A check failed')
        .join('; ');
  }

  @override
  Widget build(BuildContext context) {
    final h = widget.h, rec = widget.rec;
    final symbol = strAt(h, 'symbol') ?? 'Unknown';
    final day = formatSigned(numAt(h, 'day_change_pct'), percent: true);
    final week = formatSigned(
      periodChange(h, HoldingPeriod.week),
      percent: true,
    );
    final trend = numsAt(h, 'trend');
    final high = trend.isEmpty ? null : trend.reduce((a, b) => a > b ? a : b);
    final below = high == null || high <= 0 ? null : 1 - trend.last / high;
    final action = rec == null ? null : (strAt(rec, 'action') ?? 'no call');
    final share = widget.weight == null ? null : _pct(widget.weight!);
    final calm =
        MediaQuery.maybeDisableAnimationsOf(context) == true ||
        EffectsScope.of(context);
    final checks = rec == null ? null : _checks(rec);
    return Column(
      children: [
        Semantics(
          container: true,
          button: true,
          expanded: _open,
          label:
              '$symbol, ${share ?? 'share not known'} of the portfolio, '
              '${action == null ? 'no call from Claude' : 'Claude says ${action.toLowerCase()}'}. '
              '${_open ? 'Collapse' : 'Show'} details',
          child: ExcludeSemantics(
            child: InkWell(
              onTap: () => setState(() => _open = !_open),
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  minHeight: Tokens.minTouch + 12,
                ),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 8, 8, 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Text(
                            symbol,
                            maxLines: 1,
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w700,
                              color: Tokens.text,
                            ),
                          ),
                        ),
                      ),
                      if (action != null) ...[
                        const SizedBox(width: 8),
                        StatusPill(action.toUpperCase()),
                      ],
                      const SizedBox(width: 10),
                      // shrinks before it can push the row wider than the screen
                      Flexible(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            share == null
                                ? notAvailable
                                : '$share of portfolio',
                            maxLines: 1,
                            style: const TextStyle(
                              fontSize: 14,
                              color: Tokens.muted,
                            ),
                          ),
                        ),
                      ),
                      AnimatedRotation(
                        turns: _open ? 0.5 : 0,
                        duration: Duration(milliseconds: calm ? 0 : 180),
                        child: const Icon(
                          Icons.expand_more_rounded,
                          color: Tokens.text,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
        AnimatedSize(
          duration: Duration(milliseconds: calm ? 0 : 200),
          curve: Curves.easeOut,
          alignment: Alignment.topCenter,
          child: !_open
              ? const SizedBox(width: double.infinity)
              : Padding(
                  padding: const EdgeInsets.fromLTRB(14, 0, 14, 10),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (rec != null) ...[
                        Text(
                          strAt(rec, 'summary') ?? 'Claude gave no summary.',
                          style: const TextStyle(
                            fontSize: 14,
                            height: 1.3,
                            color: Tokens.text,
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: Text(
                            callMade(
                              strAt(rec, 'at'),
                              ServicesScope.maybeOf(context)?.now() ??
                                  DateTime.now(),
                            ),
                            style: const TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: Tokens.muted,
                            ),
                          ),
                        ),
                        if (checks != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 6),
                            child: Text(
                              'Checks: $checks.',
                              style: const TextStyle(
                                fontSize: 12,
                                color: Tokens.muted,
                              ),
                            ),
                          ),
                        const SizedBox(height: 6),
                      ] else
                        const Padding(
                          padding: EdgeInsets.only(bottom: 6),
                          child: Text(
                            'Claude has no call on this share. The figures below come from its recent prices.',
                            style: TextStyle(fontSize: 13, color: Tokens.muted),
                          ),
                        ),
                      _kv('Today', day.text, color: toneColor(day.tone)),
                      _kv(
                        'Over 5 trading days',
                        week.text,
                        color: toneColor(week.tone),
                      ),
                      _kv(
                        'Below its recent high',
                        below == null ? notAvailable : _pct(below),
                      ),
                      if (widget.onOpen != null)
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton.icon(
                            onPressed: widget.onOpen,
                            style: TextButton.styleFrom(
                              minimumSize: const Size(0, Tokens.minTouch),
                              foregroundColor: Tokens.accentText,
                            ),
                            icon: const Icon(
                              Icons.open_in_new_rounded,
                              size: 20,
                            ),
                            label: const Text(
                              'Open stock',
                              style: TextStyle(fontWeight: FontWeight.w600),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
        ),
      ],
    );
  }
}

/// One disclosed deal on a share you hold: who, what, how much, when.
class _DealLine extends StatelessWidget {
  const _DealLine(this.d);
  final Json d;

  @override
  Widget build(BuildContext context) {
    final ticker = strAt(d, 'ticker') ?? 'Unknown';
    final what = [
      strAt(d, 'transaction'),
      strAt(d, 'size'),
    ].whereType<String>().join(' · ');
    final meta = [
      strAt(d, 'investor'),
      strAt(d, 'source'),
      strAt(d, 'transaction_date'),
    ].whereType<String>().join(' · ');
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: OnCard(
        child: Semantics(
          container: true,
          label: '$ticker, $what. $meta',
          child: ExcludeSemantics(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '$ticker${what.isEmpty ? '' : ' · $what'}',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: Tokens.text,
                  ),
                ),
                if (meta.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(
                      meta,
                      style: const TextStyle(fontSize: 12, color: Tokens.muted),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
