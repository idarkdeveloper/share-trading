import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../theme/format.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/figure_text.dart';
import '../widgets/performance_chart.dart';
import '../widgets/store_view.dart';
import 'holdings_math.dart';

// The server keeps end-of-day values only (1m, 3m, 1y, all). There is no 1D: the holdings' trend lines are daily closes
// too, so an intraday chart would be made up.
const _ranges = ['1W', '1M', '3M', '1Y', 'All'];
const _serverRange = {
  '1W': '1m',
  '1M': '1m',
  '3M': '3m',
  '1Y': '1y',
  'All': 'all',
};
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
String _day(DateTime d) => '${d.day} ${_months[d.month - 1]}';

/// The big total with its change today, a chart of the portfolio's value you can drag a finger along, range buttons, and
/// Invested, Total return and Cash. The eye hides every amount (for a screen someone else can see); it forgets when you
/// leave.
class PortfolioCard extends StatefulWidget {
  const PortfolioCard({
    super.key,
    required this.state,
    required this.holdings,
    this.onAnalyse,
    this.movers,
  });
  final ViewState state;
  final List<Json> holdings;

  /// What moved the total today, drawn under it; told when the eye hides the amounts.
  final Widget Function(bool hidden)? movers;

  /// Opens the portfolio analysis; the row is left out when null.
  final VoidCallback? onAnalyse;

  @override
  State<PortfolioCard> createState() => _PortfolioCardState();
}

class _PortfolioCardState extends State<PortfolioCard> {
  bool _hidden = false;
  String _range = '1M';
  static const _mask = '••••••';

  ViewStore _store() =>
      ServicesScope.of(context).history(_serverRange[_range]!);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _ensureLoaded();
  }

  void _ensureLoaded() {
    final s = _store().state;
    if (s.data == null && !s.loading && !s.notStored) _store().load();
  }

  /// The points to draw, and whether they are an estimate from today's holdings (when the server has too little history).
  /// [invested] is the money in the shares on each of those days, null on a day the server did not save it.
  ({List<ChartPoint> points, List<double?> invested, bool estimated}) _points(
    ViewStore s,
  ) {
    var rows = <(DateTime, double, double?)>[];
    for (final r in rowsAt(s.state.data, 'points')) {
      final at = DateTime.tryParse(strAt(r, 'date') ?? '');
      final v = numAt(r, 'value')?.toDouble();
      if (at != null && v != null) {
        rows.add((at, v, numAt(r, 'invested')?.toDouble()));
      }
    }
    // one value per trading day: a week is the change over the last 5 of them, as everywhere in the app
    if (_range == '1W' && rows.length > 6) {
      rows = rows.sublist(rows.length - 6);
    }
    if (rows.length >= 2) {
      return (
        points: [for (final e in rows) ChartPoint(e.$2, _day(e.$1))],
        invested: [for (final e in rows) e.$3],
        estimated: false,
      );
    }
    if (_range == '1M') {
      final t = portfolioTrend(widget.holdings);
      if (t != null) {
        return (
          points: [for (final v in t) ChartPoint(v, '')],
          invested: const [],
          estimated: true,
        );
      }
    }
    return (points: const [], invested: const [], estimated: false);
  }

  /// One figure in its own outlined tile. [sub] is a smaller second line (the return as a percentage).
  Widget _stat(String label, String text, Color color, {String? sub}) =>
      Expanded(
        child: DecoratedBox(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(Tokens.radius),
            border: Border.all(color: Tokens.edge),
          ),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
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
                FigureText(
                  _hidden ? _mask : text,
                  size: 15,
                  bold: true,
                  color: color,
                ),
                if (sub != null && !_hidden)
                  FigureText(sub, size: 12, color: color),
              ],
            ),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final d = widget.state.data ?? const <String, dynamic>{};
    final day = formatSigned(numAt(d, 'day_change'));
    final dayPct = formatSigned(numAt(d, 'day_change_pct'), percent: true);
    final pl = formatSigned(numAt(d, 'pl'));
    final plPct = formatSigned(numAt(d, 'pl_pct'), percent: true);
    final err = strAt(d, 'error');
    final value = numAt(d, 'value');
    // the server's own figure counts shares with no price, which its value cannot: then only priced ones, on both sides
    final left = unpricedWords(widget.holdings);
    final invested = left == null
        ? numAt(d, 'invested')
        : returnsOf(widget.holdings).invested;
    final cash = numAt(d, 'cash');
    final now = ServicesScope.of(context).now(), asOf = widget.state.asOf;
    final dayName = asOf == null || sameIstDay(asOf, now)
        ? 'today'
        : 'on ${dayWords(strAt(d, 'as_of'), now)}';
    final changeLine = day.tone == Tone.none
        ? notAvailable
        : '${day.text} (${dayPct.text.replaceFirst(RegExp(r'^[▲▼] '), '')}) $dayName';
    final store = _store();
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              // the title and the eye share whatever the source pill leaves; the title only shrinks when that is too little
              Expanded(
                child: Row(
                  children: [
                    const Flexible(
                      child: Text(
                        'Portfolio value',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 16, color: Tokens.muted),
                      ),
                    ),
                    Semantics(
                      container: true, // its own node, so a screen reader does not read it as part of the title
                      button: true,
                      label: _hidden ? 'Show amounts' : 'Hide amounts',
                      child: ExcludeSemantics(
                        child: InkResponse(
                          onTap: () => setState(() => _hidden = !_hidden),
                          radius: 24,
                          child: SizedBox(
                            width: Tokens.minTouch,
                            height: Tokens.minTouch,
                            child: Icon(
                              _hidden
                                  ? Icons.visibility_off_outlined
                                  : Icons.visibility_outlined,
                              size: 22,
                              color: Tokens.muted,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              DecoratedBox(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(Tokens.radius),
                  border: Border.all(color: Tokens.edge),
                ),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                  child: Text(
                    'Groww',
                    style: TextStyle(fontSize: 13, color: Tokens.muted),
                  ),
                ),
              ),
            ],
          ),
          FigureText(
            value == null ? null : (_hidden ? _mask : formatInr(value)),
            size: 44,
            bold: true,
          ),
          const SizedBox(height: 2),
          Align(
            alignment: Alignment.centerLeft,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: toneColor(day.tone).withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                child: FigureText(
                  _hidden ? _mask : changeLine,
                  size: 14,
                  bold: true,
                  color: toneColor(day.tone),
                ),
              ),
            ),
          ),
          if (widget.movers != null) widget.movers!(_hidden),
          const SizedBox(height: 12),
          ListenableBuilder(
            listenable: store,
            builder: (context, _) {
              final r = _points(store);
              if (r.points.length < 2) {
                return SizedBox(
                  height: 132,
                  child: Center(
                    child: Text(
                      store.state.loading
                          ? 'Loading the chart…'
                          : (readProblem(store.state, 'points') == null
                                ? 'Not enough history yet.'
                                : 'The chart could not be read: ${readProblem(store.state, 'points')}.'),
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 13, color: Tokens.muted),
                    ),
                  ),
                );
              }
              final up = r.points.last.value >= r.points.first.value;
              // a line needs two days
              final put = r.invested.nonNulls.length < 2 ? null : r.invested;
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Semantics(
                    label: _hidden
                        ? 'Portfolio value chart, amounts hidden'
                        : 'Portfolio value chart for $_range, '
                              '${up ? 'up' : 'down'} over the period. Drag along it to read values.',
                    child: PerformanceChart(
                      points: r.points,
                      color: up ? Tokens.profit : Tokens.loss,
                      format: formatInr,
                      hideValues: _hidden,
                      compare: put,
                      compareName: 'invested',
                    ),
                  ),
                  if (put != null)
                    const Padding(
                      padding: EdgeInsets.only(top: 4),
                      child: Text(
                        'Solid line: value. Dashed line: money invested.',
                        style: TextStyle(fontSize: 12, color: Tokens.muted),
                      ),
                    ),
                  if (r.estimated)
                    const Padding(
                      padding: EdgeInsets.only(top: 4),
                      child: Text(
                        'Estimated from your holdings\' recent prices.',
                        style: TextStyle(fontSize: 12, color: Tokens.muted),
                      ),
                    ),
                ],
              );
            },
          ),
          const SizedBox(height: 4),
          DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(Tokens.radius),
              border: Border.all(color: Tokens.edge),
            ),
            child: Row(
              children: [
                for (final r in _ranges)
                  Expanded(
                    child: Semantics(
                      button: true,
                      selected: r == _range,
                      label: 'Show $r',
                      child: ExcludeSemantics(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 2),
                          child: Material(
                            color: r == _range
                                ? Tokens.action
                                : Colors.transparent,
                            shape: const RoundedRectangleBorder(
                              borderRadius: BorderRadius.all(
                                Radius.circular(Tokens.radius),
                              ),
                            ),
                            child: InkWell(
                              customBorder: const RoundedRectangleBorder(
                                borderRadius: BorderRadius.all(
                                  Radius.circular(Tokens.radius),
                                ),
                              ),
                              onTap: () {
                                setState(() => _range = r);
                                _ensureLoaded();
                              },
                              child: SizedBox(
                                height: Tokens.minTouch,
                                child: Center(
                                  child: Text(
                                    r,
                                    style: TextStyle(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w600,
                                      color: r == _range
                                          ? Tokens.onAction
                                          : Tokens.muted,
                                    ),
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
          ),
          const SizedBox(height: 12),
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _stat(
                  'Invested',
                  invested == null ? notAvailable : formatInr(invested),
                  Tokens.text,
                ),
                const SizedBox(width: 8),
                _stat(
                  'Total return',
                  pl.text,
                  toneColor(pl.tone),
                  sub: plPct.tone == Tone.none
                      ? null
                      : '(${plPct.text.replaceFirst(RegExp(r'^[▲▼] '), '')})',
                ),
                const SizedBox(width: 8),
                _stat(
                  'Cash',
                  cash == null ? notAvailable : formatInr(cash),
                  Tokens.text,
                ),
              ],
            ),
          ),
          if (widget.onAnalyse != null) ...[
            const SizedBox(height: 8),
            Semantics(
              button: true,
              label: 'Portfolio analysis: analyse portfolio and allocation',
              child: ExcludeSemantics(
                child: Material(
                  color: Colors.transparent,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(Tokens.radius),
                    side: const BorderSide(color: Tokens.edge),
                  ),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(Tokens.radius),
                    onTap: widget.onAnalyse,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(
                        minHeight: Tokens.minTouch,
                      ),
                      child: const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 12),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                'Analyse portfolio and allocation',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  color: Tokens.text,
                                ),
                              ),
                            ),
                            SizedBox(width: 4),
                            Icon(
                              Icons.arrow_forward_rounded,
                              size: 18,
                              color: Tokens.text,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
          const SizedBox(height: 10),
          if (left != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(
                left,
                style: const TextStyle(
                  fontSize: 12,
                  height: 1.35,
                  color: Tokens.warning,
                ),
              ),
            ),
          freshnessOf(widget.state),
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
}
