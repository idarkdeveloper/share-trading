import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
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
  const PortfolioCard({super.key, required this.state, required this.holdings});
  final ViewState state;
  final List<Json> holdings;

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
  ({List<ChartPoint> points, bool estimated}) _points(ViewStore s) {
    var rows = <(DateTime, double)>[];
    for (final r in rowsAt(s.state.data, 'points')) {
      final at = DateTime.tryParse(strAt(r, 'date') ?? '');
      final v = numAt(r, 'value')?.toDouble();
      if (at != null && v != null) rows.add((at, v));
    }
    if (_range == '1W' && rows.isNotEmpty) {
      final cut = rows.last.$1.subtract(const Duration(days: 7));
      rows = rows.where((e) => e.$1.isAfter(cut)).toList();
    }
    if (rows.length >= 2) {
      return (
        points: [for (final e in rows) ChartPoint(e.$2, _day(e.$1))],
        estimated: false,
      );
    }
    if (_range == '1M') {
      final t = portfolioTrend(widget.holdings);
      if (t != null) {
        return (
          points: [for (final v in t) ChartPoint(v, '')],
          estimated: true,
        );
      }
    }
    return (points: const [], estimated: false);
  }

  Widget _stat(String label, String text, Color color) => Expanded(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: const TextStyle(fontSize: 13, color: Tokens.muted)),
        const SizedBox(height: 4),
        FigureText(_hidden ? _mask : text, size: 18, bold: true, color: color),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final d = widget.state.data ?? const <String, dynamic>{};
    final day = formatSigned(numAt(d, 'day_change'));
    final dayPct = formatSigned(numAt(d, 'day_change_pct'), percent: true);
    final pl = formatSigned(numAt(d, 'pl'));
    final err = strAt(d, 'error');
    final value = numAt(d, 'value');
    final invested = numAt(d, 'invested');
    final cash = numAt(d, 'cash');
    final changeLine = day.tone == Tone.none
        ? notAvailable
        : '${day.text} (${dayPct.text.replaceFirst(RegExp(r'^[▲▼] '), '')}) today';
    final store = _store();
    return Glass(
      padding: const EdgeInsets.fromLTRB(18, 6, 18, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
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
              const Spacer(),
              const Text(
                'Groww',
                style: TextStyle(fontSize: 15, color: Tokens.muted),
              ),
            ],
          ),
          FigureText(
            value == null ? null : (_hidden ? _mask : formatInr(value)),
            size: 44,
            bold: true,
          ),
          const SizedBox(height: 2),
          FigureText(
            _hidden ? _mask : changeLine,
            size: 15,
            bold: true,
            color: toneColor(day.tone),
          ),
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
                          : 'Not enough history yet.',
                      style: const TextStyle(fontSize: 13, color: Tokens.muted),
                    ),
                  ),
                );
              }
              final up = r.points.last.value >= r.points.first.value;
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
          Row(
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
                          shape: const StadiumBorder(),
                          child: InkWell(
                            customBorder: const StadiumBorder(),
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
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: Divider(height: 1, thickness: 1, color: Tokens.edge),
          ),
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _stat(
                  'Invested',
                  invested == null ? notAvailable : formatInr(invested),
                  Tokens.text,
                ),
                const VerticalDivider(
                  width: 20,
                  thickness: 1,
                  color: Tokens.edge,
                ),
                _stat('Total return', pl.text, toneColor(pl.tone)),
                const VerticalDivider(
                  width: 20,
                  thickness: 1,
                  color: Tokens.edge,
                ),
                _stat(
                  'Cash',
                  cash == null ? notAvailable : formatInr(cash),
                  Tokens.text,
                ),
              ],
            ),
          ),
          const SizedBox(height: 10),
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
