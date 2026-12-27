import 'package:material_ui/material_ui.dart';

import '../approve/approve_screen.dart';
import '../ask/ask_claude.dart';
import '../data/action_client.dart' as act;
import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../ideas/recommendation_card.dart';
import '../stop/stop_sheet.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/figure_text.dart';
import '../widgets/freshness_line.dart';
import '../widgets/status_pill.dart';
import '../widgets/watch_star.dart';
import 'chart_html.dart';
import 'lw_chart.dart';
import 'price_chart.dart';
import 'stock_events.dart';
import 'stock_math.dart';
import 'stock_position.dart';
import 'stock_research.dart';
import 'stock_technicals.dart';

const _ranges = ['1D', '1W', '1M', '1Y', 'Max'];
const _candleKey = {
  '1D': '1d',
  '1W': '1w',
  '1M': '1m',
  '1Y': '1y',
  'Max': 'max',
}; // a range an older server does not send is shown, disabled
const _rangeName = {
  '1D': 'Last session',
  '1W': '1 week',
  '1M': '1 month',
  '1Y': '1 year',
  'Max': 'All years',
};

/// One share, in five tabs. The name, price, change, watch star and Stop stay in view above them. Overview: the chart
/// with your average cost marked, your position and a what-if calculator. Technicals: indicators worked out from the
/// candles. AI: Claude's call. Events: disclosed deals. Financials: not sent by the server yet. Look only: there is no
/// order control here.
class StockScreen extends StatefulWidget {
  const StockScreen({super.key, required this.symbol, this.onOpenStock});
  final String symbol;
  final void Function(String symbol)? onOpenStock;

  @override
  State<StockScreen> createState() => _StockScreenState();
}

class _StockScreenState extends State<StockScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 5, vsync: this);
  String? _range;
  bool _candles = false;
  bool _started = false;

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_started) {
      _started = true;
      _open();
    }
  }

  bool _asking = false;
  bool _asked = false;
  String? _askProblem;

  Future<void> _open() async {
    final store = ServicesScope.of(context).stock(widget.symbol);
    await store.load();
    if (mounted && store.state.notStored) await _lookUp();
  }

  /// The server keeps a page only for shares it follows. For any other it makes one when asked: one request, then a read.
  Future<void> _lookUp() async {
    if (_asking || !mounted) return;
    final sv = ServicesScope.of(context);
    setState(() {
      _asking = true;
      _askProblem = null;
    });
    final r = await sv.actions.send('lookup', {'symbol': widget.symbol});
    final problem = switch (r) {
      act.Done() => null,
      act.RefusedByServer(:final sentence) ||
      act.UnknownOutcome(:final sentence) => sentence,
      act.ServerBusy() => 'The server is busy. Try again in a moment.',
      act.CannotReach(:final why) => why,
      act.NoAnswer() => 'The server has not answered yet. It may still be fetching the share: try again in a moment.',
      act.Unpaired() => 'This phone is no longer paired.',
    };
    await sv.stock(widget.symbol).refresh();
    if (!mounted) return;
    setState(() {
      _asking = false;
      _asked = true;
      _askProblem = problem;
    });
  }

  Future<void> _refresh(ViewStore store) =>
      store.state.notStored ? _lookUp() : store.refresh();

  List<Map<String, dynamic>> _rows(Json? d, String range) {
    return _candleKey[range] == null
        ? const []
        : rangeRows(mapAt(d, 'candles'), range);
  }

  List<double> _closes(Json? d, String range) {
    return [
      for (final r in _rows(d, range))
        if (numAt(r, 'c') != null) numAt(r, 'c')!.toDouble(),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    final store = sv.stock(widget.symbol);
    return AppGround(
      child: ListenableBuilder(
        listenable: Listenable.merge([store, sv.offers]),
        builder: (context, _) {
          final s = store.state, d = s.data;
          final price = numAt(d, 'price'), prev = numAt(d, 'prev_close');
          final change = (price != null && prev != null && prev != 0)
              ? formatSigned(price / prev - 1, percent: true)
              : (text: notAvailable, tone: Tone.none);
          final name = strAt(d, 'name');
          return Scaffold(
            backgroundColor: Colors.transparent,
            appBar: AppBar(
              backgroundColor: Colors.transparent,
              surfaceTintColor: Colors.transparent,
              scrolledUnderElevation: 0,
              toolbarHeight: name == null ? 56 : 64,
              title: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    widget.symbol,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                      color: Tokens.text,
                    ),
                  ),
                  if (name != null)
                    Text(
                      name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w400,
                        color: Tokens.muted,
                      ),
                    ),
                ],
              ),
              actions: [
                WatchStar(widget.symbol),
                const StopButton(),
                const SizedBox(width: 8),
              ],
              bottom: PreferredSize(
                preferredSize: const Size.fromHeight(60 + 48),
                child: Column(
                  children: [
                    SizedBox(
                      height: 60,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            Expanded(
                              flex: 3,
                              child: FigureText(
                                price == null ? null : _priceText(price),
                                size: 34,
                                bold: true,
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              flex: 2,
                              child: Align(
                                alignment: Alignment.centerRight,
                                child: _changePill(
                                  change,
                                  moveDay(d, sv.now()),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    TabBar(
                      controller: _tabs,
                      // five tabs share the width, so every one is in reach; the words shrink before they are cut off
                      labelPadding: const EdgeInsets.symmetric(horizontal: 2),
                      labelColor: Tokens.text,
                      unselectedLabelColor: Tokens.muted,
                      indicatorColor: Tokens.accentText,
                      dividerColor: Tokens.edge,
                      labelStyle: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                      ),
                      unselectedLabelStyle: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                      ),
                      tabs: [
                        for (final t in const [
                          'Overview',
                          'Financials',
                          'Technicals',
                          'AI',
                          'Events',
                        ])
                          Tab(
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text(t, maxLines: 1),
                            ),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            body: TabBarView(
              controller: _tabs,
              children: [
                _scroll(store, _gate(s) ?? _overview(sv, d!, s, price)),
                _scroll(store, _gate(s) ?? _financials(d!)),
                d == null
                    ? _scroll(store, _gate(s) ?? const [])
                    : TechnicalsTab(
                        rows: rowsAt(mapAt(d, 'candles'), '1y'),
                        price: price?.toDouble(),
                        feed: d,
                      ),
                _scroll(store, _gate(s) ?? _ai(d!, price)),
                _scroll(store, _gate(s) ?? _events(d!)),
              ],
            ),
          );
        },
      ),
    );
  }

  /// The headline price always shows its paise, so it does not change width as it ticks.
  String _priceText(num price) {
    final t = formatInr(price);
    return t.contains('.') ? t : '$t.00';
  }

  /// The change and, beneath it, the day it is for. The arrow and the sign say which way; the tint only helps.
  Widget _changePill(({String text, Tone tone}) change, String day) {
    final c = toneColor(change.tone);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: c.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(Tokens.radius),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Flexible(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  change.text,
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: c,
                    fontFeatures: tabular,
                  ),
                ),
              ),
            ),
            if (change.tone != Tone.none)
              Flexible(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(day, style: TextStyle(fontSize: 12, color: c)),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _scroll(ViewStore store, List<Widget> children) => RefreshIndicator(
    onRefresh: () => _refresh(store),
    child: ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: EdgeInsets.fromLTRB(
        16,
        12,
        16,
        32 + MediaQuery.paddingOf(context).bottom,
      ),
      children: children,
    ),
  );

  /// What to show instead of a tab's content while there is no stock data: loading, not stored, or the reason it failed.
  /// Null when there is data.
  List<Widget>? _gate(ViewState s) {
    if (s.notStored) {
      final failed =
          _askProblem ??
          (_asked ? 'The server found nothing for this share.' : null);
      return [
        if (_asking) const LinearProgressIndicator(minHeight: 2),
        Glass(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _asking || failed == null
                    ? 'Fetching this share…'
                    : 'This share could not be fetched',
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                  color: Tokens.text,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                _asking || failed == null
                    ? 'The server does not keep this share, so it has been asked to look it up.'
                    : failed,
                style: const TextStyle(
                  fontSize: 14,
                  height: 1.4,
                  color: Tokens.muted,
                ),
              ),
              if (!_asking && failed != null) ...[
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: _lookUp,
                  child: const Text('Try again'),
                ),
              ],
            ],
          ),
        ),
      ];
    }
    if (s.data == null) {
      return [
        if (s.loading) const LinearProgressIndicator(minHeight: 2),
        Glass(
          child: Text(
            s.why == null
                ? 'Loading…'
                : (s.unpaired ? 'This phone is no longer paired.' : s.why!),
            style: const TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        ),
      ];
    }
    return null;
  }

  // ───────────────────────────── Overview ─────────────────────────────

  List<Widget> _overview(AppServices sv, Json d, ViewState s, num? price) {
    final holding = mapAt(d, 'holding');
    final position = positionOf(holding, price);
    final practice = strAt(holding, 'source') == 'practice';
    final offerId = strAt(d, 'offer');
    final offers = rowsAt(sv.offers.state.data, 'open')
        .where(
          (o) =>
              strAt(o, 'symbol')?.toUpperCase() == widget.symbol.toUpperCase(),
        )
        .toList();
    final range =
        _range ??
        const [
          '1W',
          '1M',
          '1Y',
          'Max',
          '1D',
        ].firstWhere((r) => _closes(d, r).length >= 2, orElse: () => '1M');
    return [
      if (s.loading) const LinearProgressIndicator(minHeight: 2),
      _priceLine(sv, s),
      if (strAt(d, 'error') != null)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text(
            strAt(d, 'error')!,
            style: const TextStyle(fontSize: 12, color: Tokens.warning),
          ),
        ),
      const SizedBox(height: 8),
      if (offerId != null || offers.isNotEmpty) ...[
        Material(
          color: Tokens.action,
          borderRadius: BorderRadius.circular(Tokens.radius),
          child: InkWell(
            borderRadius: BorderRadius.circular(Tokens.radius),
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => ApproveScreen(
                  offerId:
                      strAt(offers.isNotEmpty ? offers.first : null, 'id') ??
                      strAt(d, 'offer') ??
                      '',
                ),
              ),
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 52),
              child: const Padding(
                padding: EdgeInsets.symmetric(horizontal: 16),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    'An order for this share is waiting',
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
        const SizedBox(height: 12),
      ],
      _chartCard(d, range, position?.avg),
      const SizedBox(height: 12),
      PerformanceCard(d),
      if (position != null)
        PositionCard(position, practice: practice)
      else
        Glass(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Your position',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                  color: Tokens.text,
                ),
              ),
              if (heldShares(holding) != null && practice) const PracticeNote(),
              const SizedBox(height: 6),
              Text(
                _noPosition(holding),
                style: const TextStyle(
                  fontSize: 14,
                  height: 1.4,
                  color: Tokens.muted,
                ),
              ),
            ],
          ),
        ),
      if (heldShares(holding) != null)
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 6, 4, 0),
          child: Text(
            _holdingFrom(holding!, sv.now()),
            style: const TextStyle(fontSize: 12, color: Tokens.muted),
          ),
        ),
      if (price != null && price > 0) ...[
        const SizedBox(height: 12),
        SimulatorCard(price: price.toDouble(), position: position),
      ],
      SourceLine(d),
    ];
  }

  /// How old the price is. A price from another day, a shut market or a saved copy is never called fresh.
  Widget _priceLine(AppServices sv, ViewState s) {
    final now = sv.now();
    final at = timeAt(s.data, 'price_at');
    final current =
        s.fromServer &&
        s.freshness == Freshness.fresh &&
        at != null &&
        now.difference(at) <= const Duration(minutes: 30);
    return Text(
      sharePriceWords(s, now),
      style: TextStyle(
        fontSize: 12.5,
        height: 1.35,
        color: current ? Tokens.muted : Tokens.warning,
      ),
    );
  }

  String _noPosition(Json? holding) {
    final q = heldShares(holding);
    if (q == null) return 'You do not hold this share.';
    final n = q == q.roundToDouble() ? '${q.toInt()}' : '$q';
    final avg = numAt(holding, 'avg_price');
    return 'You hold $n share${q == 1 ? '' : 's'}${avg == null ? '' : ', bought at ${formatInr(avg)} on average'}. There is no price for it now, so its value and profit cannot be worked out.';
  }

  /// Where the quantity comes from and when it was saved: the price may be newer than the holding.
  String _holdingFrom(Json holding, DateTime now) {
    if (strAt(holding, 'source') == 'practice') {
      return 'Quantity from the practice account.';
    }
    final when = whenWords(timeAt(holding, 'saved_at'), now);
    return when == null
        ? 'Quantity from your saved Groww holdings; the server did not say when they were saved.'
        : 'Quantity from your Groww holdings as saved $when.';
  }

  Widget _rangeChip(Json d, String r, String range) {
    final usable = _candleKey[r] != null && _closes(d, r).isNotEmpty;
    return Expanded(
      child: Semantics(
        button: true,
        enabled: usable,
        selected: r == range,
        label: usable ? r : '$r, no data',
        child: ExcludeSemantics(
          child: InkWell(
            borderRadius: BorderRadius.circular(Tokens.radius),
            onTap: usable ? () => setState(() => _range = r) : null,
            child: Container(
              constraints: const BoxConstraints(minHeight: Tokens.minTouch),
              alignment: Alignment.center,
              decoration: r == range
                  ? BoxDecoration(
                      color: Tokens.action,
                      borderRadius: BorderRadius.circular(Tokens.radius),
                    )
                  : null,
              child: Text(
                r,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: r == range
                      ? Tokens.onAction
                      : (usable ? Tokens.text : Tokens.muted.withAlpha(110)),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _modeButton(String m) {
    final on = (m == 'Candles') == _candles;
    return Padding(
      padding: const EdgeInsets.only(left: 8),
      child: Semantics(
        button: true,
        selected: on,
        label: '$m chart',
        child: ExcludeSemantics(
          child: InkWell(
            borderRadius: BorderRadius.circular(Tokens.radius),
            onTap: () => setState(() => _candles = m == 'Candles'),
            child: Container(
              constraints: const BoxConstraints(
                minHeight: Tokens.minTouch,
                minWidth: Tokens.minTouch,
              ),
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              decoration: BoxDecoration(
                border: Border.all(color: on ? Tokens.accent : Tokens.edge),
                color: on ? Tokens.accent : Colors.transparent,
                borderRadius: BorderRadius.circular(Tokens.radius),
              ),
              child: Text(
                m,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: on ? Tokens.onAction : Tokens.text,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _chartCard(Json d, String range, double? avg) {
    // the stop-loss the server recorded at the broker for this share, if it has one: read only, never set from here
    final stop = [
      for (final r in rowsAt(
        ServicesScope.of(context).ideas.state.data,
        'stops',
      ))
        if (strAt(r, 'symbol') == widget.symbol) numAt(r, 'trigger'),
    ].nonNulls.firstOrNull?.toDouble();
    final closes = _closes(d, range);
    // one session is measured from the close before it, as the header is; the first 5-minute bar is not a start
    final from = range == '1D'
        ? numAt(d, 'prev_close')?.toDouble()
        : (closes.length >= 2 ? closes.first : null);
    final change = closes.isNotEmpty && from != null && from > 0
        ? (
            amount: formatSigned(closes.last - from),
            pct: formatSigned(closes.last / from - 1, percent: true),
          )
        : null;
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 10,
            children: [
              Text(
                _rangeName[range] ?? range,
                style: const TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                  color: Tokens.text,
                ),
              ),
              if (change != null)
                Text(
                  '${change.amount.text} (${change.pct.text.replaceFirst(RegExp(r'^[▲▼] '), '')})',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: toneColor(change.pct.tone),
                    fontFeatures: tabular,
                  ),
                ),
            ],
          ),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [_modeButton('Line'), _modeButton('Candles')],
          ),
          const SizedBox(height: 4),
          stockChartBuilder(
            context,
            ChartSpec(
              rows: _rows(d, range),
              candles: _candles,
              average: avg,
              stop: stop,
            ),
          ),
          const SizedBox(height: 8),
          Row(children: [for (final r in _ranges) _rangeChip(d, r, range)]),
          const SizedBox(height: 8),
          RangeStats(
            _rows(d, range),
            session: range == '1D',
            prevClose: numAt(d, 'prev_close')?.toDouble(),
          ),
        ],
      ),
    );
  }

  // ───────────────────────────── The other tabs ─────────────────────────────

  List<Widget> _financials(Json d) {
    if (hasResearch(d)) {
      return [
        FundamentalsCard(d),
        FinancialsCard(d),
        AboutCard(d),
        ShareholdingCard(d),
        SourceLine(d),
      ];
    }
    // an older server sends none of it
    return const [
      Glass(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Financials',
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: Tokens.text,
              ),
            ),
            SizedBox(height: 8),
            Text(
              'Valuation (market value, P/E, P/B), growth, margins and debt are not sent by the server yet, so there is nothing real to show here.',
              style: TextStyle(fontSize: 14, height: 1.35, color: Tokens.muted),
            ),
            SizedBox(height: 8),
            Text(
              'The Technicals tab has everything that can be worked out from the price history.',
              style: TextStyle(fontSize: 14, height: 1.35, color: Tokens.muted),
            ),
          ],
        ),
      ),
    ];
  }

  List<Widget> _ai(Json d, num? price) {
    final claude = mapAt(d, 'claude');
    final holding = mapAt(d, 'holding');
    final position = positionOf(holding, price);
    final action = strAt(claude, 'action');
    return [
      AskClaudeCard(symbol: widget.symbol),
      const SizedBox(height: 12),
      Glass(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Expanded(
                  child: Text(
                    'Claude\'s call',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      color: Tokens.text,
                    ),
                  ),
                ),
                if (claude != null)
                  StatusPill((action ?? 'No call').toUpperCase()),
              ],
            ),
            const SizedBox(height: 8),
            if (claude == null)
              const Text(
                'Claude has no call on this share. Nothing is recorded for it.',
                style: TextStyle(fontSize: 14, color: Tokens.muted),
              )
            else ...[
              Text(
                strAt(claude, 'summary') ?? 'Claude gave no summary.',
                style: const TextStyle(
                  fontSize: 15,
                  height: 1.35,
                  color: Tokens.text,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                'Confidence: ${strAt(claude, 'confidence') ?? notSupplied}'
                ' · ${callMade(strAt(claude, 'at'), ServicesScope.of(context).now())}',
                style: const TextStyle(fontSize: 13, color: Tokens.muted),
              ),
            ],
          ],
        ),
      ),
      if (position != null) ...[
        const SizedBox(height: 12),
        Glass(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Where you stand',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                  color: Tokens.text,
                ),
              ),
              if (strAt(holding, 'source') == 'practice') const PracticeNote(),
              const SizedBox(height: 8),
              Text(
                position.price >= position.avg
                    ? 'The price is ${((position.price / position.avg - 1) * 100).toStringAsFixed(1)}% above your average cost of ${formatInr(position.avg)}.'
                    : 'The price is ${((1 - position.price / position.avg) * 100).toStringAsFixed(1)}% below your average cost of ${formatInr(position.avg)}. It would need to rise ${((position.breakEvenRise ?? 0) * 100).toStringAsFixed(1)}% to get back to it.',
                style: const TextStyle(
                  fontSize: 15,
                  height: 1.35,
                  color: Tokens.text,
                ),
              ),
              const SizedBox(height: 6),
              const Text(
                'Worked out on your phone, not Claude\'s writing.',
                style: TextStyle(fontSize: 12, color: Tokens.muted),
              ),
            ],
          ),
        ),
      ],
      const Padding(
        padding: EdgeInsets.fromLTRB(4, 16, 4, 0),
        child: Text(
          'Recommendations only: nothing is ordered from here. A business summary, bull and bear scenarios, news summaries and asking Claude questions need the trading agent to supply them; they are not here yet.',
          style: TextStyle(fontSize: 12, color: Tokens.muted),
        ),
      ),
    ];
  }

  List<Widget> _events(Json d) {
    final deals = rowsAt(d, 'deals');
    return [
      if (d.containsKey('announcements')) ...[
        Announcements(rowsAt(d, 'announcements')),
        const SizedBox(height: 10),
      ],
      if (d.containsKey('dividends')) ...[
        Dividends(d['dividends'] is List ? rowsAt(d, 'dividends') : null),
        const SizedBox(height: 16),
      ],
      const Padding(
        padding: EdgeInsets.only(bottom: 8),
        child: Text(
          'Deals for this share',
          style: TextStyle(
            fontSize: 20,
            fontWeight: FontWeight.w700,
            color: Tokens.text,
          ),
        ),
      ),
      if (deals.isEmpty)
        const Padding(
          padding: EdgeInsets.fromLTRB(4, 0, 4, 12),
          child: Text(
            'No disclosed deals for this share.',
            style: TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        ),
      for (final x in deals)
        Padding(padding: const EdgeInsets.only(bottom: 12), child: DealCard(x)),
      Padding(
        padding: const EdgeInsets.fromLTRB(4, 4, 4, 0),
        child: Text(
          // what an older server leaves out is named; what this one sends is not
          '${['Earnings dates', if (!d.containsKey('dividends')) 'dividends', 'splits', if (!d.containsKey('announcements')) 'company announcements'].join(', ').replaceFirst(RegExp(r', (?=[^,]*$)'), ' and ')} are not sent by the server yet.',
          style: const TextStyle(fontSize: 12, color: Tokens.muted),
        ),
      ),
    ];
  }
}
