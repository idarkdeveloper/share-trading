import 'package:flutter/services.dart' show HapticFeedback;
import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/allocation_bar.dart';
import '../widgets/figure_text.dart';
import '../widgets/on_card.dart';
import '../widgets/performance_chart.dart';
import 'analytics_math.dart';
import 'holding_row.dart' show hiddenAmount;
import 'holdings_math.dart';

const _monthNames = [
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

String _pct(double f, {int digits = 1}) =>
    '${(f * 100).toStringAsFixed(digits)}%';

enum _Section { performance, allocation, risk, returns }

const _sectionNames = {
  _Section.performance: 'Performance',
  _Section.allocation: 'Allocation',
  _Section.risk: 'Risk',
  _Section.returns: 'Returns',
};

/// Analytics: four views of the same holdings. Performance (value over time, month by month, who made the money),
/// Allocation (where the money sits), Risk (how much it swings, a what-if slider, what moves together) and Returns (Groww's own
/// reports: yearly return, realised profit, charges, dividends). It only
/// shows what the server's data can support; each view says what it cannot show yet.
class AnalyticsTab extends StatefulWidget {
  const AnalyticsTab({
    super.key,
    required this.holdings,
    required this.summary,
    required this.hide,
    this.insights,
  });
  final List<Json> holdings;
  final HoldingsSummary summary;
  final bool hide;

  /// The ideas feed, for the parts it carries when the server sends them: the sector and size split (`analysis`) and
  /// NIFTY 50's closes (`nifty`).
  final Json? insights;

  @override
  State<AnalyticsTab> createState() => _AnalyticsTabState();
}

class _AnalyticsTabState extends State<AnalyticsTab> {
  _Section _section = _Section.performance;

  @override
  Widget build(BuildContext context) {
    final h = widget.holdings, s = widget.summary;
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, dockClearance),
      children: [
        _ChipRow<_Section>(
          compact: true,
          values: _Section.values,
          value: _section,
          label: (v) => _sectionNames[v]!,
          onChanged: (v) => setState(() => _section = v),
        ),
        const SizedBox(height: 12),
        switch (_section) {
          _Section.performance => _PerformanceSection(
            holdings: h,
            hide: widget.hide,
            nifty: rowsAt(widget.insights, 'nifty'),
          ),
          _Section.allocation => _AllocationSection(
            holdings: h,
            summary: s,
            analysis: mapAt(widget.insights, 'analysis'),
          ),
          _Section.risk => _RiskSection(holdings: h, summary: s),
          _Section.returns => _ReturnsSection(
            insights: widget.insights,
            hide: widget.hide,
          ),
        },
      ],
    );
  }
}

/// A row of choices as pills that wraps onto a second line when it must, so every choice stays in reach. The chosen one is filled.
class _ChipRow<T> extends StatelessWidget {
  const _ChipRow({
    required this.values,
    required this.value,
    required this.label,
    required this.onChanged,
    this.compact = false,
  });

  /// Tighter pills, so four fit across a phone.
  final bool compact;
  final List<T> values;
  final T value;
  final String Function(T) label;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 8,
    runSpacing: 8,
    children: [for (final v in values) _pill(v)],
  );

  Widget _pill(T v) {
    final on = v == value;
    return Semantics(
      button: true,
      selected: on,
      label: label(v),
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
              if (!on) {
                HapticFeedback.selectionClick().catchError((_) {});
                onChanged(v);
              }
            },
            child: ConstrainedBox(
              constraints: BoxConstraints(
                minHeight: Tokens.minTouch,
                minWidth: compact ? 48 : 56,
              ),
              child: Padding(
                padding: EdgeInsets.symmetric(horizontal: compact ? 11 : 16),
                child: Center(
                  widthFactor:
                      1, // as wide as its words, so the pills sit side by side
                  child: Text(
                    label(v),
                    style: TextStyle(
                      fontSize: compact ? 13 : 15,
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

class _Card extends StatelessWidget {
  const _Card({
    required this.title,
    required this.children,
    this.subtitle,
    this.note,
    this.icon,
  });
  final String title;

  /// A small picture before the title.
  final IconData? icon;

  /// One muted line under the title saying what the card shows.
  final String? subtitle;
  final List<Widget> children;
  final String? note;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: Glass(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              if (icon != null) ...[
                Icon(icon, size: 20, color: Tokens.muted),
                const SizedBox(width: 10),
              ],
              Expanded(
                child: Text(
                  title,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
              ),
            ],
          ),
          if (subtitle != null)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(
                subtitle!,
                style: const TextStyle(fontSize: 13, color: Tokens.muted),
              ),
            ),
          const SizedBox(height: 10),
          ...children,
          if (note != null)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Text(
                note!,
                style: const TextStyle(fontSize: 12, color: Tokens.muted),
              ),
            ),
        ],
      ),
    ),
  );
}

Widget _line(String label, String value, {Color color = Tokens.text}) =>
    Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: LayoutBuilder(
        // the label takes the room it needs (up to 55%); the value gets all the rest, flush right
        builder: (context, c) => Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: c.maxWidth * 0.55),
              child: Text(
                label,
                style: const TextStyle(fontSize: 14, color: Tokens.muted),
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
                    value,
                    maxLines: 1,
                    style: TextStyle(
                      fontSize: 14,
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
      ),
    );

Widget _bar(String label, double w, {double? shown}) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 6),
  child: Row(
    children: [
      SizedBox(
        width: 104,
        child: Text(
          label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w600,
            color: Tokens.text,
          ),
        ),
      ),
      Expanded(child: AllocationBar(w, height: 8)),
      SizedBox(
        width: 56,
        child: Text(
          _pct(shown ?? w),
          textAlign: TextAlign.right,
          style: const TextStyle(
            fontSize: 13,
            color: Tokens.muted,
            fontFeatures: tabular,
          ),
        ),
      ),
    ],
  ),
);

/// "19.3% → 20.9% ▲": the share of the money put in, the share now, and which way it went (to one decimal).
String _putInVersusNow(double before, double now) {
  final a = _pct(before), b = _pct(now);
  return '$a → $b${a == b ? '' : (now > before ? ' ▲' : ' ▼')}';
}

OnCard _none(String text) => OnCard(
  child: Text(text, style: const TextStyle(fontSize: 14, color: Tokens.muted)),
);

// ───────────────────────────── Performance ─────────────────────────────

const _ranges = ['1M', '3M', '1Y', 'All'];
const _serverRange = {'1M': '1m', '3M': '3m', '1Y': '1y', 'All': 'all'};

List<(DateTime, double)> _historyPoints(ViewStore? s) {
  final out = <(DateTime, double)>[];
  for (final r in rowsAt(s?.state.data, 'points')) {
    final at = DateTime.tryParse(strAt(r, 'date') ?? '');
    final v = numAt(r, 'value')?.toDouble();
    if (at != null && v != null) out.add((at, v));
  }
  return out;
}

/// NIFTY 50 beside the portfolio: for each portfolio day, the index's close on that day (or the latest one before it),
/// scaled so both lines start at the portfolio's first value. Null when the index covers fewer than two of the days.
List<double?>? _indexBeside(List<(DateTime, double)> pts, List<Json> nifty) {
  if (pts.length < 2 || nifty.isEmpty) return null;
  final closes = <(DateTime, double)>[];
  for (final r in nifty) {
    final d = DateTime.tryParse(strAt(r, 'date') ?? '');
    final c = numAt(r, 'close')?.toDouble();
    if (d != null && c != null && c > 0) closes.add((d, c));
  }
  closes.sort((a, b) => a.$1.compareTo(b.$1));
  var k = 0;
  double? latest;
  final raw = <double?>[];
  for (final p in pts) {
    while (k < closes.length && !closes[k].$1.isAfter(p.$1)) {
      latest = closes[k].$2;
      k++;
    }
    raw.add(latest);
  }
  final base = raw.firstWhere((v) => v != null, orElse: () => null);
  if (base == null || raw.whereType<double>().length < 2 || raw.last == null) {
    return null;
  }
  final start = pts[raw.indexOf(base)].$2;
  return [for (final v in raw) v == null ? null : start * v / base];
}

class _PerformanceSection extends StatefulWidget {
  const _PerformanceSection({
    required this.holdings,
    required this.hide,
    this.nifty = const [],
  });
  final List<Json> holdings;
  final bool hide;

  /// NIFTY 50's daily closes (`date`, `close`), or empty when the server sends none.
  final List<Json> nifty;

  @override
  State<_PerformanceSection> createState() => _PerformanceSectionState();
}

class _PerformanceSectionState extends State<_PerformanceSection> {
  String _range = '1M';

  ViewStore? _store(String r) =>
      ServicesScope.maybeOf(context)?.history(_serverRange[r]!);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _load();
  }

  void _load() {
    for (final r in {_range, 'All'}) {
      final s = _store(r);
      if (s != null &&
          s.state.data == null &&
          !s.state.loading &&
          !s.state.notStored) {
        s.load();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final range = _store(_range), all = _store('All');
    return ListenableBuilder(
      listenable: Listenable.merge([?range, ?all]),
      builder: (context, _) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [_chart(range), _months(all), _contribution(), _extremes()],
      ),
    );
  }

  Widget _chart(ViewStore? store) {
    final pts = _historyPoints(store);
    final Widget body;
    if (pts.length < 2) {
      body = Text(
        store == null
            ? 'The value history is not available here.'
            : store.state.loading
            ? 'Loading the chart…'
            : 'Not enough history yet.',
        style: const TextStyle(fontSize: 14, color: Tokens.muted),
      );
    } else {
      final change = pts.last.$2 / pts.first.$2 - 1;
      final cmp = _indexBeside(pts, widget.nifty);
      final indexChange = cmp == null
          ? null
          : formatSigned(
              cmp.last! / cmp.firstWhere((v) => v != null)! - 1,
              percent: true,
            );
      final c = formatSigned(pts.first.$2 > 0 ? change : null, percent: true);
      final up = change >= 0;
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          FigureText(c.text, size: 26, bold: true, color: toneColor(c.tone)),
          if (indexChange != null)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(
                'NIFTY 50 over the same days: ${indexChange.text}',
                style: const TextStyle(fontSize: 13, color: Tokens.muted),
              ),
            ),
          const SizedBox(height: 10),
          Semantics(
            container: true,
            label: widget.hide
                ? 'Portfolio value chart, amounts hidden'
                : 'Portfolio value chart for $_range, ${up ? 'up' : 'down'} over the period. Drag along it to read values.',
            child: PerformanceChart(
              points: [
                for (final p in pts)
                  ChartPoint(
                    p.$2,
                    '${p.$1.day} ${_monthNames[p.$1.month - 1]}',
                  ),
              ],
              color: up ? Tokens.profit : Tokens.loss,
              format: formatInr,
              hideValues: widget.hide,
              compare: cmp,
            ),
          ),
        ],
      );
    }
    final hasIndex = pts.length >= 2 && _indexBeside(pts, widget.nifty) != null;
    return _Card(
      title: hasIndex ? 'Portfolio vs NIFTY 50' : 'Portfolio value',
      subtitle: 'Change in value over the period',
      note: hasIndex
          ? 'The dashed grey line is NIFTY 50 from the same starting value. Your line is the change in value, so it includes any money you added or took out; the index line does not.'
          : 'This is the change in value, so it includes any money you added or took out. There is no NIFTY 50 line: the server sends no index history yet.',
      children: [
        body,
        const SizedBox(height: 8),
        _ChipRow<String>(
          values: _ranges,
          value: _range,
          label: (v) => v,
          onChanged: (v) {
            setState(() => _range = v);
            _load();
          },
        ),
      ],
    );
  }

  Widget _months(ViewStore? store) {
    final ch = monthlyChanges(_historyPoints(store));
    final shown = ch.length > 12 ? ch.sublist(ch.length - 12) : ch;
    return _Card(
      title: 'Month by month',
      subtitle: 'Change in value from one month\'s last day to the next',
      children: [
        if (shown.isEmpty)
          const Text(
            'Not enough history yet: it needs at least two months.',
            style: TextStyle(fontSize: 14, color: Tokens.muted),
          )
        else
          LayoutBuilder(
            builder: (context, c) {
              final w = (c.maxWidth - 24) / 4;
              return Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final m in shown)
                    SizedBox(
                      width: w,
                      child: _MonthTile(m.year, m.month, m.change),
                    ),
                ],
              );
            },
          ),
      ],
    );
  }

  Widget _contribution() {
    final all = contributions(widget.holdings);
    final gain = all.where((e) => e.pl > 0).take(3).toList();
    final loss = all.where((e) => e.pl < 0).toList().reversed.take(3).toList();
    String money(double v) =>
        widget.hide ? hiddenAmount : formatSigned(v.roundToDouble()).text;
    Widget row(({String symbol, double pl}) e) =>
        _line(e.symbol, money(e.pl), color: toneColor(formatSigned(e.pl).tone));
    final rows = [...gain, ...loss];
    return _Card(
      title: 'Who made the money',
      subtitle: 'Open profit or loss in each holding, before tax and charges',
      children: [
        if (rows.isEmpty)
          const Text(
            'No holding has a profit figure yet.',
            style: TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        for (var i = 0; i < rows.length; i++) ...[
          if (i > 0) const Divider(height: 1, thickness: 1, color: Tokens.edge),
          row(rows[i]),
        ],
      ],
    );
  }

  Widget _extremes() {
    Widget pick(String label, String field, {required bool best}) {
      Json? hit;
      for (final h in widget.holdings) {
        final v = numAt(h, field);
        if (v == null || strAt(h, 'symbol') == null) continue;
        final p = hit == null ? null : numAt(hit, field);
        if (p == null || (best ? v > p : v < p)) hit = h;
      }
      if (hit == null) return _line(label, notAvailable);
      final c = formatSigned(numAt(hit, field), percent: true);
      final color = toneColor(c.tone == Tone.none ? Tone.flat : c.tone);
      return Semantics(
        container: true,
        label:
            '$label: ${strAt(hit, 'symbol')}, ${c.text.replaceFirst(RegExp(r'^[▲▼] '), '')}',
        child: ExcludeSemantics(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    label,
                    style: const TextStyle(fontSize: 14, color: Tokens.text),
                  ),
                ),
                const SizedBox(width: 8),
                Flexible(
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: color.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 2,
                      ),
                      child: Text(
                        strAt(hit, 'symbol')!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: color,
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                FigureText(
                  c.text,
                  size: 14,
                  bold: true,
                  color: toneColor(c.tone),
                  align: Alignment.centerRight,
                ),
              ],
            ),
          ),
        ),
      );
    }

    final rows = [
      pick('Best today', 'day_change_pct', best: true),
      pick('Weakest today', 'day_change_pct', best: false),
      pick('Best overall', 'pl_pct', best: true),
      pick('Weakest overall', 'pl_pct', best: false),
    ];
    return _Card(
      title: 'Best and weakest',
      children: [
        for (var i = 0; i < rows.length; i++) ...[
          if (i > 0) const Divider(height: 1, thickness: 1, color: Tokens.edge),
          rows[i],
        ],
      ],
    );
  }
}

class _MonthTile extends StatelessWidget {
  const _MonthTile(this.year, this.month, this.change);
  final int year, month;
  final double change;

  @override
  Widget build(BuildContext context) {
    final c = formatSigned(change, percent: true);
    final color = toneColor(c.tone == Tone.none ? Tone.flat : c.tone);
    return Semantics(
      container: true,
      label:
          '${_monthNames[month - 1]} $year, ${c.tone == Tone.loss ? 'down' : 'up'} ${c.text.replaceFirst(RegExp(r'^[▲▼] [+−]'), '')}',
      child: ExcludeSemantics(
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: color.withValues(alpha: 0.14),
            borderRadius: BorderRadius.circular(Tokens.radius),
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
            child: Column(
              children: [
                Text(
                  '${_monthNames[month - 1]} ${'$year'.substring(2)}',
                  style: const TextStyle(fontSize: 12, color: Tokens.muted),
                ),
                const SizedBox(height: 2),
                FigureText(
                  c.text,
                  size: 13,
                  bold: true,
                  color: color,
                  align: Alignment.center,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// ───────────────────────────── Allocation ─────────────────────────────

class _AllocationSection extends StatelessWidget {
  const _AllocationSection({
    required this.holdings,
    required this.summary,
    this.analysis,
  });
  final List<Json> holdings;
  final HoldingsSummary summary;

  /// The server's split by sector and by size (`sector`, `cap`: name, count, share_current), or null.
  final Json? analysis;

  @override
  Widget build(BuildContext context) {
    final byWeight = [
      for (final h in holdings)
        if (weightOf(h, summary) != null) h,
    ]..sort((a, b) => weightOf(b, summary)!.compareTo(weightOf(a, summary)!));
    if (byWeight.isEmpty) {
      return _none(
        'No holding has a value yet, so there is nothing to break down.',
      );
    }
    final top = byWeight.take(6).toList();
    final restW = byWeight
        .skip(6)
        .fold<double>(0, (a, h) => a + weightOf(h, summary)!);
    final top3 = byWeight
        .take(3)
        .fold<double>(0, (a, h) => a + weightOf(h, summary)!);
    // the longest bar is the biggest holding; each bar's figure is still its true share of the whole
    final biggest = weightOf(byWeight.first, summary)!;
    final effective = effectiveHoldings(holdings, summary);
    // both shares are of the same holdings, those with a price and a cost, or they could not be compared
    var investedTotal = 0.0, nowTotal = 0.0;
    for (final h in holdings) {
      final v = numAt(h, 'value'), i = investedOf(h);
      if (v == null || i == null) continue;
      investedTotal += i;
      nowTotal += v;
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Card(
          title: 'Allocation',
          icon: Icons.pie_chart_outline_rounded,
          children: [
            for (final h in top)
              _bar(
                strAt(h, 'symbol') ?? 'Unknown',
                weightOf(h, summary)! / biggest,
                shown: weightOf(h, summary)!,
              ),
            if (byWeight.length > 6)
              _bar(
                'Other ${byWeight.length - 6}',
                (restW / biggest).clamp(0.0, 1.0),
                shown: restW,
              ),
          ],
        ),
        if (investedTotal > 0 && nowTotal > 0)
          _Card(
            title: 'Put in versus now',
            icon: Icons.swap_horiz_rounded,
            note:
                'Each holding\'s share of what you invested, then its share of today\'s value. A rise means it has grown faster than the rest.${unpricedWords(holdings) == null ? '' : ' Holdings with no price now are in neither.'}',
            children: [
              for (final h in top.take(5))
                _line(
                  strAt(h, 'symbol') ?? 'Unknown',
                  investedOf(h) == null
                      ? 'Not available'
                      : _putInVersusNow(
                          investedOf(h)! / investedTotal,
                          numAt(h, 'value')! / nowTotal,
                        ),
                ),
            ],
          ),
        for (final (key, title, icon) in const [
          ('sector', 'By sector', Icons.category_outlined),
          ('cap', 'By company size', Icons.stacked_bar_chart_rounded),
        ])
          if (rowsAt(analysis, key).isNotEmpty)
            _Card(
              title: title,
              icon: icon,
              note: key == 'sector'
                  ? 'Sectors are NSE\'s industry for each share; one NSE does not list is under Other.'
                  : 'Large, mid and small are NSE\'s NIFTY 100, Midcap 150 and Smallcap 250 lists.',
              children: [
                for (final r in rowsAt(analysis, key))
                  if ((numAt(r, 'count') ?? 0) > 0)
                    _bar(
                      '${strAt(r, 'name') ?? 'Other'} (${numAt(r, 'count')!.toInt()})',
                      (numAt(r, 'share_current') ?? 0).toDouble().clamp(
                        0.0,
                        1.0,
                      ),
                    ),
              ],
            ),
        _Card(
          title: 'Concentration',
          icon: Icons.balance_rounded,
          note: rowsAt(analysis, 'sector').isNotEmpty ? null : 'Sector and company-size splits need data the server does not send yet.',
          children: [
            _line(
              'Largest holding',
              '${strAt(byWeight.first, 'symbol') ?? 'Unknown'} · ${_pct(weightOf(byWeight.first, summary)!)}',
            ),
            _line('Top 3 holdings', _pct(top3)),
            if (effective != null)
              _line(
                'Behaves like',
                '${effective.toStringAsFixed(1)} equal holdings',
              ),
            _line(
              'Holdings with a value',
              '${byWeight.length} of ${holdings.length}',
            ),
          ],
        ),
      ],
    );
  }
}

// ───────────────────────────── Risk ─────────────────────────────

class _RiskSection extends StatefulWidget {
  const _RiskSection({required this.holdings, required this.summary});
  final List<Json> holdings;
  final HoldingsSummary summary;

  @override
  State<_RiskSection> createState() => _RiskSectionState();
}

class _RiskSectionState extends State<_RiskSection> {
  StressGroup _group = StressGroup.top3;
  double _shock = -10;

  static const _groupNames = {
    StressGroup.top3: 'Top 3',
    StressGroup.largest: 'Largest',
    StressGroup.all: 'All holdings',
  };

  @override
  Widget build(BuildContext context) {
    final h = widget.holdings, s = widget.summary;
    final stats = riskStats(h);
    final corr = correlationMatrix(h);
    final contrib = riskContributions(h);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Card(
          title: 'How much it swings',
          note: stats == null
              ? null
              : 'Estimated from the last ${stats.closes} daily closes of today\'s holdings, with today\'s weights held fixed. A guide to how rough the ride has been, not a forecast. Beta, Sharpe and Sortino need an index and a risk-free rate the server does not send.',
          children: [
            if (stats == null)
              const Text(
                'Not enough price history to estimate this yet.',
                style: TextStyle(fontSize: 14, color: Tokens.muted),
              )
            else ...[
              _line('Volatility (a year)', _pct(stats.annualVolatility)),
              _line(
                'Worst day',
                formatSigned(stats.worstDay, percent: true).text,
                color: toneColor(formatSigned(stats.worstDay).tone),
              ),
              _line(
                'Best day',
                formatSigned(stats.bestDay, percent: true).text,
                color: toneColor(formatSigned(stats.bestDay).tone),
              ),
              _line('Biggest fall from a high', _pct(-stats.maxDrawdown)),
              _line('Now below that high by', _pct(-stats.drawdownNow)),
            ],
          ],
        ),
        _stress(h, s),
        _Card(
          title: 'What moves together',
          note: 'Day-to-day correlation of the biggest holdings over the same closes: 1 moves in step, 0 unrelated, below 0 opposite.',
          children: [
            if (corr == null)
              const Text(
                'Not enough price history to compare holdings yet.',
                style: TextStyle(fontSize: 14, color: Tokens.muted),
              )
            else
              _Matrix(corr.symbols, corr.matrix),
          ],
        ),
        _Card(
          title: 'Where the swings come from',
          note: 'Each holding\'s share of the portfolio\'s day-to-day swings. It can differ from its share of the money.',
          children: [
            if (contrib == null)
              const Text(
                'Not enough price history to work this out yet.',
                style: TextStyle(fontSize: 14, color: Tokens.muted),
              )
            else
              for (final c in contrib.take(5))
                _bar(c.symbol, c.share.clamp(0.0, 1.0), shown: c.share),
          ],
        ),
      ],
    );
  }

  Widget _stress(List<Json> h, HoldingsSummary s) {
    final impact = stressImpact(h, s, _group, _shock / 100);
    final shown = impact == null ? null : formatSigned(impact, percent: true);
    Widget preset(String label, StressGroup g, double shock) {
      final v = stressImpact(h, s, g, shock);
      return _line(
        label,
        v == null ? notAvailable : formatSigned(v, percent: true).text,
        color: v == null ? Tokens.muted : toneColor(formatSigned(v).tone),
      );
    }

    return _Card(
      title: 'What if',
      note: 'Plain arithmetic on today\'s weights: the chosen holdings move by the amount you pick and every other holding stays flat. It is not a forecast, and it ignores how holdings influence each other.',
      children: [
        _ChipRow<StressGroup>(
          values: StressGroup.values.reversed.toList(),
          value: _group,
          label: (g) => _groupNames[g]!,
          onChanged: (g) => setState(() => _group = g),
        ),
        const SizedBox(height: 8),
        _line(
          'Price change',
          '${_shock > 0
              ? '+'
              : _shock < 0
              ? '−'
              : ''}${_shock.abs().toStringAsFixed(0)}%',
        ),
        Slider(
          value: _shock,
          min: -30,
          max: 30,
          divisions: 60,
          label: '${_shock.toStringAsFixed(0)}%',
          activeColor: Tokens.accent,
          inactiveColor: Tokens.edge,
          semanticFormatterCallback: (v) =>
              '${v >= 0 ? 'up' : 'down'} ${v.abs().toStringAsFixed(0)} percent',
          onChanged: (v) => setState(() => _shock = v),
        ),
        Row(
          children: [
            const Expanded(
              child: Text(
                'Portfolio impact',
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: Tokens.text,
                ),
              ),
            ),
            Flexible(
              child: FigureText(
                shown?.text,
                size: 24,
                bold: true,
                color: shown == null ? Tokens.muted : toneColor(shown.tone),
                align: Alignment.centerRight,
              ),
            ),
          ],
        ),
        const Divider(height: 24, thickness: 1, color: Tokens.edge),
        preset('Largest holding falls 20%', StressGroup.largest, -0.2),
        preset('Top 3 holdings fall 10%', StressGroup.top3, -0.1),
        preset('All holdings fall 10%', StressGroup.all, -0.1),
        preset('All holdings rise 10%', StressGroup.all, 0.1),
      ],
    );
  }
}

/// The correlation grid. Every cell carries its number; the tint only helps the eye.
class _Matrix extends StatelessWidget {
  const _Matrix(this.symbols, this.m);
  final List<String> symbols;
  final List<List<double?>> m;

  @override
  Widget build(BuildContext context) {
    Widget label(String t) => Padding(
      padding: const EdgeInsets.all(2),
      child: FittedBox(
        fit: BoxFit.scaleDown,
        child: Text(
          t,
          maxLines: 1,
          style: const TextStyle(
            fontSize: 11,
            fontWeight: FontWeight.w600,
            color: Tokens.muted,
          ),
        ),
      ),
    );
    Widget cell(double? v) => Padding(
      padding: const EdgeInsets.all(2),
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: Tokens.accent.withValues(
            alpha: v == null ? 0 : (v.clamp(0.0, 1.0) * 0.55),
          ),
          border: Border.all(color: Tokens.edge),
          borderRadius: BorderRadius.circular(6),
        ),
        child: SizedBox(
          height: 36,
          child: Center(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                v == null ? '–' : v.toStringAsFixed(2),
                style: const TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: Tokens.text,
                  fontFeatures: tabular,
                ),
              ),
            ),
          ),
        ),
      ),
    );
    return Semantics(
      container: true,
      label:
          'Correlation between ${symbols.join(', ')}. '
          '${[for (var i = 0; i < symbols.length; i++)
            for (var j = i + 1; j < symbols.length; j++)
              if (m[i][j] != null) '${symbols[i]} and ${symbols[j]} ${m[i][j]!.toStringAsFixed(2)}'].join(', ')}',
      child: ExcludeSemantics(
        child: Table(
          columnWidths: const {0: FlexColumnWidth(1.25)},
          defaultVerticalAlignment: TableCellVerticalAlignment.middle,
          children: [
            TableRow(
              children: [const SizedBox(), for (final s in symbols) label(s)],
            ),
            for (var i = 0; i < symbols.length; i++)
              TableRow(
                children: [
                  label(symbols[i]),
                  for (var j = 0; j < symbols.length; j++) cell(m[i][j]),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

// ───────────────────────────── Returns ─────────────────────────────

/// "23 Dec 2026", or null for what is not a date.
String? _date(String? iso) {
  final d = DateTime.tryParse(iso ?? '');
  return d == null ? null : '${d.day} ${_monthNames[d.month - 1]} ${d.year}';
}

String _span(Json? j) =>
    '${_date(strAt(j, 'from')) ?? 'start not known'} to ${_date(strAt(j, 'to')) ?? 'end not known'}';

/// After this many days the report is called old, not only dated.
const _oldReportDays = 35;

/// What the Groww reports imported on the dashboard say. Every figure is the server's; the only sums made here are the
/// profit less the charges, and that plus what is still held.
class _ReturnsSection extends StatelessWidget {
  const _ReturnsSection({required this.insights, required this.hide});
  final Json? insights;
  final bool hide;

  String _money(num? v) => v != null && hide ? hiddenAmount : formatInr(v);

  Widget _signed(String label, num? v) {
    final f = formatSigned(v);
    final hidden = v != null && hide;
    return _line(
      label,
      hidden ? hiddenAmount : f.text,
      color: hidden ? Tokens.text : toneColor(f.tone),
    );
  }

  @override
  Widget build(BuildContext context) {
    final r = mapAt(insights, 'returns');
    if (r == null) {
      return _Card(
        title: 'Returns',
        children: [
          Text(
            insights == null
                ? 'The server has not answered for this yet. Pull down on Home to try again.'
                : !insights!.containsKey('returns')
                ? 'The server does not send this yet. It needs the update that adds it.'
                : 'No Groww report has been read yet. Download the Stocks P&L report (Excel) and the Dividend Report (PDF) '
                      'from Groww, and import them on the dashboard\'s portfolio page. They show here within about half an hour.',
            style: const TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        ],
      );
    }
    final pnl = mapAt(r, 'pnl'), xirr = mapAt(r, 'xirr');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (pnl != null) ...[
          _yearly(context, r, pnl, xirr),
          _profit(pnl),
        ] else
          const _Card(
            title: 'Return per year',
            children: [
              Text(
                'Import the Stocks P&L report (Excel) from Groww on the dashboard to see this and your realised profit.',
                style: TextStyle(fontSize: 14, color: Tokens.muted),
              ),
            ],
          ),
        _dividends(mapAt(r, 'dividends')),
      ],
    );
  }

  Widget _yearly(BuildContext context, Json r, Json pnl, Json? xirr) {
    final v = numAt(xirr, 'xirr');
    final f = formatSigned(v, percent: true);
    final to = DateTime.tryParse(strAt(pnl, 'to') ?? '');
    final now = ServicesScope.of(context).now();
    final age = to == null ? null : now.difference(to).inDays;
    final missing = _date(strAt(pnl, 'sales_missing_before'));
    final gaps = rowsAt(pnl, 'gaps');
    final skipped = [
      for (final s in r['skipped'] is List ? r['skipped'] as List : const [])
        if (s is String) s,
    ];
    return _Card(
      title: 'Return per year (XIRR)',
      subtitle: xirr == null
          ? null
          : '${_span(xirr)}, counting when each rupee went in',
      note:
          'Before the charges below. '
          '${xirr?['with_dividends'] == true ? 'Your dividends are counted' : 'Your dividends are not counted'}; '
          'the index funds\' are.'
          '${skipped.isEmpty ? '' : ' Not shown, no prices for the whole period: ${skipped.join(', ')}.'}',
      children: [
        if (v == null)
          const Text(
            'The report does not have enough dated trades to work this out.',
            style: TextStyle(fontSize: 14, color: Tokens.muted),
          )
        else ...[
          FigureText(f.text, size: 34, bold: true, color: toneColor(f.tone)),
          const SizedBox(height: 6),
          for (final b in rowsAt(xirr, 'benchmarks'))
            _line(
              '${strAt(b, 'label') ?? 'Index fund'}, same money and days',
              formatSigned(numAt(b, 'xirr'), percent: true).text,
            ),
        ],
        if (missing != null)
          _warn(
            'Not your full return: the reports start on $missing but you were buying before that. Anything sold earlier, at a '
            'profit or a loss, is not counted. Import the older P&L report too.',
          ),
        for (final g in gaps)
          _warn('No report covers ${_span(g)}: sales then are not counted.'),
        if (age != null && age > _oldReportDays)
          _warn(
            'These figures stop at the report\'s date, $age days ago. Import a new one to bring them up to date.',
          ),
      ],
    );
  }

  Widget _profit(Json pnl) {
    final realised = numAt(pnl, 'realised'),
        charges = numAt(pnl, 'charges_total'),
        held = numAt(pnl, 'unrealised');
    final after = realised == null || charges == null
        ? null
        : realised - charges;
    return _Card(
      title: 'Profit and loss',
      subtitle: _span(pnl),
      note:
          'From Groww\'s own report, at its prices on ${_date(strAt(pnl, 'to')) ?? 'its last day'}, so the shares you hold may '
          'differ from Home. How long shares were held is information, not tax advice.',
      children: [
        _signed('Profit on shares sold', realised),
        _line('Charges', _money(charges)),
        _signed('After charges', after),
        _signed('On shares still held', held),
        _signed(
          'Together',
          after == null || held == null ? null : after + held,
        ),
        const Divider(height: 20, color: Tokens.edge),
        for (final s in rowsAt(pnl, 'split'))
          if ((numAt(s, 'lots') ?? 0) > 0)
            _signed(
              '${switch (strAt(s, 'name')) {
                'Over a year' => 'Sold after over a year',
                'Under a year' => 'Sold within a year',
                'Intraday' => 'Sold the same day',
                final n => n ?? 'Other',
              }} (${numAt(s, 'lots')!.toInt()})',
              numAt(s, 'pnl'),
            ),
        if (rowsAt(pnl, 'charges').isNotEmpty)
          const Divider(height: 20, color: Tokens.edge),
        for (final c in rowsAt(pnl, 'charges'))
          _line(strAt(c, 'name') ?? 'Charge', _money(numAt(c, 'amount'))),
      ],
    );
  }

  Widget _dividends(Json? d) => _Card(
    title: 'Dividends',
    subtitle: d == null ? null : _span(d),
    children: [
      if (d == null)
        const Text(
          'Import Groww\'s Dividend Report (PDF) on the dashboard to see what you were paid.',
          style: TextStyle(fontSize: 14, color: Tokens.muted),
        )
      else ...[
        _line('Total paid', _money(numAt(d, 'total'))),
        for (final q in rowsAt(d, 'quarters').reversed.take(8))
          _line(
            '${strAt(q, 'label') ?? ''} ${numAt(q, 'year')?.toInt() ?? ''}',
            _money(numAt(q, 'amount')),
          ),
        if (rowsAt(d, 'by_stock').isNotEmpty)
          const Divider(height: 20, color: Tokens.edge),
        for (final s in rowsAt(d, 'by_stock'))
          _line(strAt(s, 'company') ?? 'Unknown', _money(numAt(s, 'amount'))),
      ],
    ],
  );

  static Widget _warn(String text) => Padding(
    padding: const EdgeInsets.only(top: 10),
    child: Text(
      text,
      style: const TextStyle(fontSize: 13, height: 1.4, color: Tokens.warning),
    ),
  );
}
