import 'package:flutter/services.dart' show HapticFeedback;
import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../shell/app_shell.dart';
import '../shell/shell_nav.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/breadth_bar.dart';
import '../widgets/entrance.dart';
import '../widgets/figure_text.dart';
import '../widgets/age_words.dart';
import '../widgets/on_card.dart';
import '../widgets/sparkline.dart';
import 'ai_tab.dart';
import 'analytics_tab.dart';
import 'holding_row.dart';
import 'holdings_math.dart';

const double _radius = Tokens.radius;

/// Every holding, in three tabs. Holdings: a summary (value, invested, today, total return, how many are up and down), a
/// search, a sort, a list or grid, a period for the change, then one row each that opens out in place. Analytics: where
/// the money sits. AI Insights: what Claude recommends about the shares you hold. Amounts can be hidden with the eye.
class HoldingsPage extends StatefulWidget {
  const HoldingsPage({
    super.key,
    required this.holdings,
    required this.onOpenStock,
    this.recs = const [],
    this.deals = const [],
    this.brief,
    this.insights,
    this.prices,
    this.ideasProblem,
    this.initialSort = HoldingSort.value,
  });
  final List<Json> holdings;

  /// Claude's open recommendations, handed in by Home. This page is pushed above the app's services, so it cannot look
  /// them up itself.
  final List<Json> recs;

  /// Disclosed bulk, block and insider deals from the ideas feed, handed in by Home for the same reason.
  final List<Json> deals;

  /// The written summary of the last daily email (from the ideas feed), or null.
  final Json? brief;

  /// The whole ideas feed, for the read-only parts the server adds to it (sector split, index closes, stops, track record).
  final Json? insights;

  /// The portfolio answer these holdings came from, for how old their prices are.
  final ViewState? prices;

  /// Why the ideas could not be read, or null when they were.
  final String? ideasProblem;
  final void Function(String symbol) onOpenStock;
  final HoldingSort initialSort;

  @override
  State<HoldingsPage> createState() => _HoldingsPageState();
}

class _HoldingsPageState extends State<HoldingsPage>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 3, vsync: this)
    ..addListener(_tabMoved);
  ShellNavScope? _nav;
  // the server already sends them by value, largest first, so this keeps the order people saw before
  late HoldingSort _sort = widget.initialSort;
  HoldingPeriod _period = HoldingPeriod.today;
  String _query = '';
  bool _grid = false;
  bool _hide = false;
  bool _summaryOpen = true;

  /// The shell remembers which of the three is open, so Home and Search can ask for one and coming back finds it.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _nav = ShellNavScope.maybeOf(context);
    final at = _nav?.sections[tabPortfolio];
    if (at != null && at != _tabs.index) _tabs.index = at;
  }

  void _tabMoved() {
    final nav = _nav;
    if (nav == null || _tabs.indexIsChanging) return;
    if (nav.sections[tabPortfolio] != _tabs.index) {
      nav.select(tabPortfolio, _tabs.index);
    }
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  void _tick() => HapticFeedback.selectionClick().catchError((_) {});

  @override
  Widget build(BuildContext context) {
    final summary = summarize(widget.holdings);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: TabBar(
                controller: _tabs,
                labelColor: Tokens.text,
                unselectedLabelColor: Tokens.muted,
                indicatorColor: Tokens.accentText,
                dividerColor: Tokens.edge,
                labelPadding: const EdgeInsets.symmetric(horizontal: 4),
                labelStyle: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                ),
                unselectedLabelStyle: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w500,
                ),
                tabs: [
                  _tab('Holdings (${widget.holdings.length})'),
                  _tab('Analytics'),
                  _tab('AI Insights'),
                ],
              ),
            ),
            IconButton(
              tooltip: _hide ? 'Show amounts' : 'Hide amounts',
              onPressed: () => setState(() => _hide = !_hide),
              icon: Icon(
                _hide
                    ? Icons.visibility_off_outlined
                    : Icons.visibility_outlined,
                color: Tokens.text,
              ),
            ),
          ],
        ),
        // above the tabs, so it is there on Holdings, Analytics and AI Insights alike
        if (widget.prices != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
            child: PricesLine(widget.prices!, ServicesScope.of(context).now()),
          ),
        Expanded(
          child: TabBarView(
            controller: _tabs,
            children: [
              _holdingsTab(summary),
              AnalyticsTab(
                holdings: widget.holdings,
                summary: summary,
                hide: _hide,
                insights: widget.insights,
              ),
              AiTab(
                holdings: widget.holdings,
                summary: summary,
                recs: widget.recs,
                ideasProblem: widget.ideasProblem,
                insights: widget.insights,
                deals: widget.deals,
                brief: widget.brief,
                onOpenStock: widget.onOpenStock,
              ),
            ],
          ),
        ),
      ],
    );
  }

  static Widget _tab(String s) => Tab(
    child: FittedBox(fit: BoxFit.scaleDown, child: Text(s)),
  );

  Widget _holdingsTab(HoldingsSummary summary) {
    final shown = sortHoldings(
      widget.holdings.where((h) => matchesQuery(h, _query)).toList(),
      _sort,
    );
    // two rows with the same symbol (odd data) must not share a key
    final seen = <String>{}, twice = <String>{};
    for (final h in shown) {
      final s = strAt(h, 'symbol');
      if (s != null && !seen.add(s)) twice.add(s);
    }
    final empty = widget.holdings.isEmpty
        ? (strAt(widget.prices?.data, 'error') == null
              ? 'No holdings to show.'
              : 'The holdings could not be read: ${strAt(widget.prices!.data, 'error')}')
        : shown.isEmpty
        ? 'No holding matches "${_query.trim()}".'
        : null;
    void Function()? opener(Json h) {
      final s = strAt(h, 'symbol');
      return s == null ? null : () => widget.onOpenStock(s);
    }

    return CustomScrollView(
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          sliver: SliverToBoxAdapter(
            child: _SummaryCard(
              holdings: widget.holdings,
              summary: summary,
              hide: _hide,
              open: _summaryOpen,
              onToggle: () => setState(() => _summaryOpen = !_summaryOpen),
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
          sliver: SliverToBoxAdapter(
            child: _Controls(
              sort: _sort,
              grid: _grid,
              onQuery: (q) => setState(() => _query = q),
              onSort: (s) {
                _tick();
                setState(() => _sort = s);
              },
              onGrid: () => setState(() => _grid = !_grid),
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
          sliver: SliverToBoxAdapter(
            child: _PeriodChips(
              value: _period,
              onChanged: (p) {
                _tick();
                setState(() => _period = p);
              },
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, dockClearance),
          sliver: SliverToBoxAdapter(
            child: empty != null
                ? OnCard(
                    child: Text(
                      empty,
                      style: const TextStyle(fontSize: 14, color: Tokens.muted),
                    ),
                  )
                : _grid
                ? _GridView(
                    rows: shown,
                    period: _period,
                    hide: _hide,
                    onOpen: opener,
                  )
                : Glass(
                    radius: _radius,
                    padding: EdgeInsets.zero,
                    // the ripple must be drawn above the glass, so the Material sits inside it
                    child: Material(
                      type: MaterialType.transparency,
                      child: Column(
                        children: [
                          _TableHeader(_period),
                          for (var i = 0; i < shown.length; i++) ...[
                            const Divider(
                              height: 1,
                              thickness: 1,
                              color: Tokens.edge,
                            ),
                            Entrance(
                              key: ValueKey(
                                strAt(shown[i], 'symbol') != null &&
                                        !twice.contains(
                                          strAt(shown[i], 'symbol'),
                                        )
                                    ? strAt(shown[i], 'symbol')
                                    : 'row-$i',
                              ),
                              index: i,
                              child: HoldingTableRow(
                                shown[i],
                                weight: weightOf(shown[i], summary),
                                period: _period,
                                hide: _hide,
                                onOpen: opener(shown[i]),
                                onAi: () => _tabs.animateTo(2),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
          ),
        ),
      ],
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({
    required this.holdings,
    required this.summary,
    required this.hide,
    required this.open,
    required this.onToggle,
  });
  final List<Json> holdings;
  final HoldingsSummary summary;
  final bool hide, open;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    final s = summary;
    final r = returnsOf(holdings);
    final trend = portfolioTrend(holdings);
    final dayAmount = formatSigned(s.dayChange?.roundToDouble());
    final dayPct = formatSigned(s.dayPct, percent: true);
    final retAmount = formatSigned(r.pl?.roundToDouble());
    final inv = r.invested;
    final retPct = formatSigned(
      inv != null && inv > 0 && r.pl != null ? r.pl! / inv : null,
      percent: true,
    );
    final left = unpricedWords(holdings);
    // on a day with no trading the change is the last traded day's: it is headed with that day, not "Today"
    final sv = ServicesScope.maybeOf(context), from = sv?.portfolio.state;
    final dayLabel =
        sv == null || from?.asOf == null || sameIstDay(from!.asOf!, sv.now())
        ? 'Today'
        : (dayWords(strAt(from.data, 'as_of'), sv.now()) ?? 'Last day');
    Tone calm(Tone t) => t == Tone.none ? Tone.flat : t;
    String money(num? v) => hide ? hiddenAmount : formatInr(v);
    // with amounts hidden the percentage stands in, so the card still says whether it is up or down
    final day = hide ? dayPct : dayAmount;
    final ret = hide ? retPct : retAmount;
    final spoken =
        'Portfolio value ${hide ? 'hidden' : formatInr(s.total)}.'
        '${open ? ' Invested ${hide ? 'hidden' : formatInr(inv)}. Today ${spokenChange(day)}. Total return ${spokenChange(ret)}. ${s.up} gainers, ${s.down} losers.' : ''}';

    Widget stat(String label, Widget value) => Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 12, color: Tokens.muted),
            ),
            const SizedBox(height: 4),
            value,
          ],
        ),
      ),
    );
    const divider = VerticalDivider(width: 1, thickness: 1, color: Tokens.edge);

    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 8, 8, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: ExcludeSemantics(
                  child: Text(
                    'Portfolio value',
                    style: TextStyle(fontSize: 14, color: Tokens.muted),
                  ),
                ),
              ),
              IconButton(
                tooltip: open ? 'Collapse summary' : 'Expand summary',
                onPressed: onToggle,
                icon: Icon(
                  open ? Icons.expand_less_rounded : Icons.expand_more_rounded,
                  color: Tokens.muted,
                ),
              ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: Semantics(
              container: true,
              label: spoken,
              child: ExcludeSemantics(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Flexible(
                          child: FigureText(
                            s.total == null ? null : money(s.total),
                            size: 34,
                            bold: true,
                          ),
                        ),
                        if (trend != null) ...[
                          const SizedBox(width: 16),
                          Expanded(
                            child: Sparkline(
                              trend,
                              color: toneColor(calm(dayPct.tone)),
                              height: 44,
                            ),
                          ),
                        ],
                      ],
                    ),
                    if (left != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(
                          left,
                          style: const TextStyle(
                            fontSize: 12,
                            color: Tokens.muted,
                          ),
                        ),
                      ),
                    if (open) ...[
                      const SizedBox(height: 16),
                      IntrinsicHeight(
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            stat(
                              'Invested',
                              FigureText(
                                inv == null ? null : money(inv.roundToDouble()),
                                size: 17,
                                bold: true,
                              ),
                            ),
                            divider,
                            stat(
                              dayLabel,
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  FigureText(
                                    day.text,
                                    size: 17,
                                    bold: true,
                                    color: toneColor(day.tone),
                                  ),
                                  if (!hide && dayPct.tone != Tone.none)
                                    FigureText(
                                      '(${dayPct.text.replaceFirst(RegExp(r'^[▲▼] '), '')})',
                                      size: 12,
                                      color: toneColor(dayPct.tone),
                                    ),
                                ],
                              ),
                            ),
                            divider,
                            stat(
                              'Total return',
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  FigureText(
                                    ret.text,
                                    size: 17,
                                    bold: true,
                                    color: toneColor(ret.tone),
                                  ),
                                  if (!hide && retPct.tone != Tone.none)
                                    FigureText(
                                      '(${retPct.text.replaceFirst(RegExp(r'^[▲▼] '), '')})',
                                      size: 12,
                                      color: toneColor(retPct.tone),
                                    ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (s.withChange > 0) ...[
                        const SizedBox(height: 16),
                        _Breadth(s),
                      ],
                    ],
                  ],
                ),
              ),
            ),
          ),
        ],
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
            style: TextStyle(color: c == Tokens.muted ? Tokens.text : c),
          ),
        ],
      ),
      style: const TextStyle(
        fontSize: 13,
        fontWeight: FontWeight.w600,
        fontFeatures: tabular,
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        BreadthBar(up: s.up, down: s.down, flat: s.flat),
        const SizedBox(height: 8),
        Wrap(
          alignment: WrapAlignment.start,
          runSpacing: 4,
          spacing: 16,
          children: [
            count('▲', s.up, s.up == 1 ? 'gainer' : 'gainers', Tokens.profit),
            if (s.flat > 0) count('–', s.flat, 'unchanged', Tokens.muted),
            count('▼', s.down, s.down == 1 ? 'loser' : 'losers', Tokens.loss),
          ],
        ),
      ],
    );
  }
}

const _sortLabels = {
  HoldingSort.value: 'Value, largest first',
  HoldingSort.today: 'Today, best first',
  HoldingSort.loss: 'Biggest fall today',
  HoldingSort.returns: 'Highest returns',
  HoldingSort.invested: 'Most invested',
  HoldingSort.name: 'Name, A to Z',
};

/// Search, sort and the list or grid switch, side by side.
class _Controls extends StatelessWidget {
  const _Controls({
    required this.sort,
    required this.grid,
    required this.onQuery,
    required this.onSort,
    required this.onGrid,
  });
  final HoldingSort sort;
  final bool grid;
  final ValueChanged<String> onQuery;
  final ValueChanged<HoldingSort> onSort;
  final VoidCallback onGrid;

  @override
  Widget build(BuildContext context) {
    OutlineInputBorder border(Color c) => OutlineInputBorder(
      borderRadius: BorderRadius.circular(Tokens.radius),
      borderSide: BorderSide(color: c),
    );
    return LayoutBuilder(
      builder: (context, c) => Row(
        children: [
          Expanded(
            child: TextField(
              onChanged: onQuery,
              style: const TextStyle(fontSize: 15, color: Tokens.text),
              cursorColor: Tokens.accentText,
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                // on a narrow phone the full hint would be cut short
                hintText: c.maxWidth >= 350 ? 'Search holdings' : 'Search',
                hintStyle: const TextStyle(fontSize: 15, color: Tokens.muted),
                prefixIcon: const Icon(
                  Icons.search_rounded,
                  color: Tokens.text,
                ),
                filled: true,
                fillColor: Tokens.glassDense,
                contentPadding: const EdgeInsets.symmetric(vertical: 12),
                enabledBorder: border(Tokens.edge),
                focusedBorder: border(Tokens.accentText),
              ),
            ),
          ),
          const SizedBox(width: 8),
          PopupMenuButton<HoldingSort>(
            tooltip: 'Sort holdings',
            initialValue: sort,
            onSelected: onSort,
            color: Tokens.solid,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(Tokens.radius),
              side: const BorderSide(color: Tokens.edge),
            ),
            itemBuilder: (_) => [
              for (final e in _sortLabels.entries)
                PopupMenuItem(
                  value: e.key,
                  child: Row(
                    children: [
                      SizedBox(
                        width: 24,
                        child: e.key == sort
                            ? const Icon(
                                Icons.check_rounded,
                                size: 18,
                                color: Tokens.accentText,
                              )
                            : null,
                      ),
                      // may wrap at a large text size rather than run off the menu
                      Flexible(
                        child: Text(
                          e.value,
                          style: const TextStyle(
                            fontSize: 15,
                            color: Tokens.text,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 52),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: Tokens.glassDense,
                  borderRadius: BorderRadius.circular(Tokens.radius),
                  border: Border.all(color: Tokens.edge),
                ),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 12),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.sort_rounded, color: Tokens.text),
                      SizedBox(width: 6),
                      Text(
                        'Sort',
                        style: TextStyle(fontSize: 15, color: Tokens.text),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          IconButton(
            tooltip: grid ? 'List view' : 'Grid view',
            onPressed: onGrid,
            style: IconButton.styleFrom(
              minimumSize: const Size(52, 52),
              backgroundColor: Tokens.glassDense,
              side: const BorderSide(color: Tokens.edge),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(Tokens.radius),
              ),
            ),
            icon: Icon(
              grid ? Icons.view_list_rounded : Icons.grid_view_rounded,
              color: Tokens.text,
            ),
          ),
        ],
      ),
    );
  }
}

/// Today, 1W, 1M, Overall. There is no 1Y: the server's trend is at most 30 daily closes.
class _PeriodChips extends StatelessWidget {
  const _PeriodChips({required this.value, required this.onChanged});
  final HoldingPeriod value;
  final ValueChanged<HoldingPeriod> onChanged;

  static const _labels = {
    HoldingPeriod.today: 'Today',
    HoldingPeriod.week: '1W',
    HoldingPeriod.month: '1M',
    HoldingPeriod.overall: 'Overall',
  };
  static const _spoken = {
    HoldingPeriod.today: 'Show today\'s change',
    HoldingPeriod.week: 'Show the change over a week',
    HoldingPeriod.month: 'Show the change over a month',
    HoldingPeriod.overall: 'Show the overall return',
  };

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    child: Row(
      children: [
        for (final e in _labels.entries) ...[
          _chip(e.key, e.value),
          const SizedBox(width: 8),
        ],
      ],
    ),
  );

  Widget _chip(HoldingPeriod p, String label) {
    final on = p == value;
    return Semantics(
      button: true,
      selected: on,
      label: _spoken[p],
      child: ExcludeSemantics(
        child: Material(
          color: on ? Tokens.action : Colors.transparent,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.all(Radius.circular(Tokens.radius)),
            side: BorderSide(color: on ? Colors.transparent : Tokens.edge),
          ),
          child: InkWell(
            customBorder: const RoundedRectangleBorder(
              borderRadius: BorderRadius.all(Radius.circular(Tokens.radius)),
            ),
            onTap: () {
              if (!on) onChanged(p);
            },
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minHeight: Tokens.minTouch,
                minWidth: 64,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 18),
                child: Center(
                  child: Text(
                    label,
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: on ? Tokens.onAction : Tokens.text,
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

/// The column names above the rows. It mirrors the row's own layout so each name sits over its column.
class _TableHeader extends StatelessWidget {
  const _TableHeader(this.period);
  final HoldingPeriod period;

  @override
  Widget build(BuildContext context) {
    Widget label(String t, AlignmentGeometry a) => FittedBox(
      fit: BoxFit.scaleDown,
      alignment: a,
      child: Text(
        t,
        maxLines: 1,
        style: const TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: Tokens.muted,
        ),
      ),
    );
    final word = switch (period) {
      HoldingPeriod.today => 'Today',
      HoldingPeriod.week => '1W',
      HoldingPeriod.month => '1M',
      HoldingPeriod.overall => 'Overall',
    };
    return ExcludeSemantics(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 8, 10),
        child: LayoutBuilder(
          builder: (context, c) => Row(
            children: [
              Expanded(
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: label('Stock', Alignment.centerLeft),
                ),
              ),
              if (c.maxWidth >= rowTrendMinWidth) ...[
                const SizedBox(width: 8),
                SizedBox(width: 76, child: label('Trend', Alignment.center)),
              ],
              const SizedBox(width: 12),
              SizedBox(
                width: rowValueWidth,
                child: label('Value / $word', Alignment.centerRight),
              ),
              const SizedBox(width: 24),
            ],
          ),
        ),
      ),
    );
  }
}

/// The same holdings as small cards, two across: symbol, name, trend, value and the change over the chosen period.
class _GridView extends StatelessWidget {
  const _GridView({
    required this.rows,
    required this.period,
    required this.hide,
    required this.onOpen,
  });
  final List<Json> rows;
  final HoldingPeriod period;
  final bool hide;
  final void Function()? Function(Json) onOpen;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, c) {
      final w = (c.maxWidth - 12) / 2;
      return Wrap(
        spacing: 12,
        runSpacing: 12,
        children: [
          for (final h in rows)
            SizedBox(
              width: w,
              child: _GridCell(h, period: period, hide: hide, onTap: onOpen(h)),
            ),
        ],
      );
    },
  );
}

class _GridCell extends StatelessWidget {
  const _GridCell(
    this.h, {
    required this.period,
    required this.hide,
    this.onTap,
  });
  final Json h;
  final HoldingPeriod period;
  final bool hide;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final symbol = strAt(h, 'symbol') ?? 'Unknown';
    final name = strAt(h, 'name');
    final change = formatSigned(periodChange(h, period), percent: true);
    final tone = change.tone == Tone.none ? Tone.flat : change.tone;
    final trend = periodTrend(h, period);
    final value = hide ? hiddenAmount : formatInr(numAt(h, 'value'));
    return Semantics(
      container: true,
      button: onTap != null,
      label:
          '$symbol, ${name ?? ''}, value ${hide ? 'hidden' : value}, ${spokenChange(change)}',
      child: ExcludeSemantics(
        child: Glass(
          radius: _radius,
          padding: EdgeInsets.zero,
          child: Material(
            type: MaterialType.transparency,
            child: InkWell(
              borderRadius: BorderRadius.circular(_radius),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Text(
                        symbol,
                        maxLines: 1,
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          color: Tokens.text,
                        ),
                      ),
                    ),
                    Text(
                      name ?? '',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12, color: Tokens.muted),
                    ),
                    if (trend.length >= 2)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        child: Sparkline(
                          trend,
                          color: toneColor(tone),
                          height: 30,
                          fill: false,
                        ),
                      )
                    else
                      const SizedBox(height: 46),
                    FigureText(value, size: 17, bold: true),
                    const SizedBox(height: 2),
                    FigureText(
                      change.text,
                      size: 14,
                      bold: true,
                      color: toneColor(change.tone),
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
