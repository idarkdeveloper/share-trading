import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/allocation_bar.dart';
import '../widgets/figure_text.dart' show toneColor;
import '../widgets/on_card.dart';

/// The research parts of the stock page: the day's range, fundamentals, results, the business, who owns it, momentum,
/// trend strength and exchange announcements. Every figure comes from the stock feed as the server read it; a figure the
/// server could not read says "Not available" and is never shown as 0.

String _pct(num? f, {int digits = 2}) =>
    f == null ? notAvailable : '${(f * 100).toStringAsFixed(digits)}%';
String _ratio(num? v, {int digits = 2}) =>
    v == null ? notAvailable : v.toStringAsFixed(digits);
String _crore(num? v) =>
    v == null ? notAvailable : '${formatInr(v.roundToDouble())} Cr';
String _count(num? v) => v == null
    ? notAvailable
    : formatInr(v.roundToDouble()).replaceFirst('₹', '');

const _title = TextStyle(
  fontSize: 18,
  fontWeight: FontWeight.w700,
  color: Tokens.text,
);
const _note = TextStyle(fontSize: 12, height: 1.3, color: Tokens.muted);

Widget _card(String title, List<Widget> children) => Padding(
  padding: const EdgeInsets.only(bottom: 12),
  child: Glass(
    padding: const EdgeInsets.all(16),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: _title),
        const SizedBox(height: 10),
        ...children,
      ],
    ),
  ),
);

/// Label over value, for a two-column grid.
Widget _cell(String label, String value, {Color color = Tokens.text}) => Column(
  crossAxisAlignment: CrossAxisAlignment.start,
  children: [
    Text(
      label.toUpperCase(),
      style: const TextStyle(
        fontSize: 11,
        letterSpacing: 0.6,
        color: Tokens.muted,
      ),
    ),
    const SizedBox(height: 2),
    FittedBox(
      fit: BoxFit.scaleDown,
      alignment: Alignment.centerLeft,
      child: Text(
        value,
        maxLines: 1,
        style: TextStyle(
          fontSize: 16,
          fontWeight: FontWeight.w700,
          color: color,
          fontFeatures: tabular,
        ),
      ),
    ),
  ],
);

Widget _grid(List<Widget> cells) => LayoutBuilder(
  builder: (context, c) {
    final w = (c.maxWidth - 16) / 2;
    return Wrap(
      spacing: 16,
      runSpacing: 14,
      children: [for (final x in cells) SizedBox(width: w, child: x)],
    );
  },
);

/// Label left, value flush right.
Widget _line(String label, String value, {Color color = Tokens.text}) =>
    Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: LayoutBuilder(
        builder: (context, c) => Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: c.maxWidth * 0.6),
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

/// Whether the feed carries the research at all (an older server sends none of it).
bool hasResearch(Json d) =>
    mapAt(d, 'fundamentals') != null ||
    mapAt(d, 'day') != null ||
    mapAt(d, 'financials') != null;

// ───────────────────────────── Performance ─────────────────────────────

/// A low-to-high track with a dot where the price is now.
class _RangeBar extends StatelessWidget {
  const _RangeBar({
    required this.lowLabel,
    required this.highLabel,
    required this.low,
    required this.high,
    required this.now,
  });
  final String lowLabel, highLabel;
  final num? low, high, now;

  @override
  Widget build(BuildContext context) {
    final ok = low != null && high != null && now != null && high! > low!;
    final at = ok ? ((now! - low!) / (high! - low!)).clamp(0.0, 1.0) : null;
    Widget end(String label, num? v, CrossAxisAlignment a) => Column(
      crossAxisAlignment: a,
      children: [
        Text(label, style: const TextStyle(fontSize: 12, color: Tokens.muted)),
        Text(
          formatInr(v),
          style: const TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w700,
            color: Tokens.text,
            fontFeatures: tabular,
          ),
        ),
      ],
    );
    return Semantics(
      container: true,
      label:
          '$lowLabel ${formatInr(low)}, $highLabel ${formatInr(high)}'
          '${at == null ? '' : ', the price is ${(at * 100).round()} percent of the way up'}',
      child: ExcludeSemantics(
        child: Column(
          children: [
            SizedBox(
              height: 14,
              child: LayoutBuilder(
                builder: (context, c) => Stack(
                  alignment: Alignment.centerLeft,
                  children: [
                    Container(
                      height: 4,
                      decoration: BoxDecoration(
                        color: const Color.fromRGBO(255, 225, 232, 0.16),
                        borderRadius: BorderRadius.circular(999),
                      ),
                    ),
                    if (at != null)
                      Positioned(
                        left: (c.maxWidth - 12) * at,
                        child: Container(
                          width: 12,
                          height: 12,
                          decoration: const BoxDecoration(
                            color: Tokens.text,
                            shape: BoxShape.circle,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 4),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                end(lowLabel, low, CrossAxisAlignment.start),
                end(highLabel, high, CrossAxisAlignment.end),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// Today's range, the 52-week range, open, previous close, volume and the circuit limits.
class PerformanceCard extends StatelessWidget {
  const PerformanceCard(this.d, {super.key});
  final Json d;

  @override
  Widget build(BuildContext context) {
    final day = mapAt(d, 'day'), week = mapAt(d, 'week52');
    final circuit = mapAt(d, 'circuit');
    final price = numAt(d, 'price');
    if (day == null && week == null) return const SizedBox.shrink();
    final state = strAt(circuit, 'state');
    String limit(String key) => state == 'band'
        ? formatInr(numAt(circuit, key))
        : state == 'none'
        ? 'No band'
        : notAvailable;
    return _card('Performance', [
      _RangeBar(
        lowLabel: "Today's low",
        highLabel: "Today's high",
        low: numAt(day, 'low'),
        high: numAt(day, 'high'),
        now: price,
      ),
      const SizedBox(height: 14),
      _RangeBar(
        lowLabel: '52-week low',
        highLabel: '52-week high',
        low: numAt(week, 'low'),
        high: numAt(week, 'high'),
        now: price,
      ),
      const SizedBox(height: 16),
      _grid([
        _cell('Open', formatInr(numAt(day, 'open'))),
        _cell('Prev. close', formatInr(numAt(d, 'prev_close'))),
        _cell('Volume', _count(numAt(day, 'volume'))),
        _cell('Lower circuit', limit('lower')),
        _cell('Upper circuit', limit('upper')),
      ]),
      if (state == 'none')
        const Padding(
          padding: EdgeInsets.only(top: 10),
          child: Text('This share has no NSE price band.', style: _note),
        ),
    ]);
  }
}

// ───────────────────────────── Fundamentals ─────────────────────────────

class FundamentalsCard extends StatelessWidget {
  const FundamentalsCard(this.d, {super.key});
  final Json d;

  @override
  Widget build(BuildContext context) {
    final f = mapAt(d, 'fundamentals');
    if (f == null || f.isEmpty) return const SizedBox.shrink();
    final peers = numAt(d, 'industry_pe_n');
    final source = strAt(d, 'source') ?? 'the price source';
    final cap = strAt(f, 'market_cap_text');
    return _card('Fundamentals', [
      _grid([
        _cell(
          'Mkt cap',
          // the server's text has its own rupee sign; an older one did not
          cap == null
              ? _crore(numAt(f, 'market_cap_cr'))
              : (cap.startsWith('₹') ? cap : '₹$cap'),
        ),
        _cell('ROE', _pct(numAt(f, 'roe'))),
        _cell('P/E (TTM)', _ratio(numAt(f, 'pe'))),
        _cell('EPS (TTM)', formatInr(numAt(f, 'eps'))),
        _cell('P/B', _ratio(numAt(f, 'pb'))),
        _cell('Div yield', _pct(numAt(f, 'dividend_yield'))),
        _cell('Industry P/E', _ratio(numAt(f, 'industry_pe'))),
        _cell('Book value', formatInr(numAt(f, 'book_value'))),
        _cell('Debt to equity', _ratio(numAt(f, 'debt_to_equity'))),
        _cell('Face value', formatInr(numAt(f, 'face_value'))),
        _cell('Operating cash (TTM)', _crore(numAt(f, 'operating_cash_cr'))),
        _cell('Free cash (TTM)', _crore(numAt(f, 'free_cash_cr'))),
        _cell(
          'Mkt cap ÷ op. cash',
          _ratio(numAt(f, 'price_to_cash'), digits: 1),
        ),
        _cell(
          'Mkt cap ÷ free cash',
          _ratio(numAt(f, 'price_to_free_cash'), digits: 1),
        ),
      ]),
      const SizedBox(height: 12),
      Text(
        'Figures from $source. '
        '${peers == null || peers <= 0 ? '' : 'Industry P/E is the median over ${peers.toInt()} same-industry peers. '}'
        'Cash flow is the trailing twelve months. The two cash ratios say what the market pays per rupee of cash, not whether the price is fair.'
        '${strAt(f, 'cash_note') == null ? '' : ' ${strAt(f, 'cash_note')}.'}',
        style: _note,
      ),
    ]);
  }
}

// ───────────────────────────── Financial performance ─────────────────────────────

/// Revenue and profit by quarter or year as bars, the figures of the period you tap, and the growth table.
class FinancialsCard extends StatefulWidget {
  const FinancialsCard(this.d, {super.key});
  final Json d;

  @override
  State<FinancialsCard> createState() => _FinancialsCardState();
}

class _FinancialsCardState extends State<FinancialsCard> {
  bool _yearly = true;
  int? _picked;

  Widget _pill(String label, bool on, VoidCallback onTap) => Padding(
    padding: const EdgeInsets.only(right: 8),
    child: Semantics(
      button: true,
      selected: on,
      label: label,
      child: ExcludeSemantics(
        child: Material(
          color: on ? Tokens.action : Colors.transparent,
          shape: StadiumBorder(
            side: BorderSide(color: on ? Colors.transparent : Tokens.edge),
          ),
          child: InkWell(
            customBorder: const StadiumBorder(),
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: Tokens.minTouch),
              child: Center(
                widthFactor: 1,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: Text(
                    label,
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
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final fin = mapAt(widget.d, 'financials');
    final q = rowsAt(fin, 'quarterly'), y = rowsAt(fin, 'yearly');
    if (q.isEmpty && y.isEmpty) return const SizedBox.shrink();
    final yearly = _yearly ? y.isNotEmpty : q.isEmpty;
    final rows = yearly ? y : q;
    final at = (_picked ?? rows.length - 1).clamp(0, rows.length - 1);
    final sel = rows[at];
    final top = [
      for (final r in rows) ...[
        (numAt(r, 'revenue_cr') ?? 0).abs(),
        (numAt(r, 'profit_cr') ?? 0).abs(),
      ],
    ].fold<num>(0, (a, b) => b > a ? b : a);
    final growth = mapAt(fin, 'growth');
    String change(num? f) =>
        f == null ? '' : formatSigned(f, percent: true).text;
    Color tone(num? f) =>
        f == null ? Tokens.muted : toneColor(formatSigned(f).tone);
    final prev = at > 0 ? strAt(rows[at - 1], 'label') : null;

    Widget bar(num? v, Color color, bool on) => Container(
      width: 14,
      height: top <= 0 || v == null
          ? 2
          : (v.abs() / top * 96).clamp(2, 96).toDouble(),
      decoration: BoxDecoration(
        color: color.withValues(alpha: on ? 1 : 0.45),
        borderRadius: BorderRadius.circular(3),
      ),
    );

    return _card('Financial performance', [
      Row(
        children: [
          if (q.isNotEmpty)
            _pill(
              'Quarterly',
              !yearly,
              () => setState(() {
                _yearly = false;
                _picked = null;
              }),
            ),
          if (y.isNotEmpty)
            _pill(
              'Yearly',
              yearly,
              () => setState(() {
                _yearly = true;
                _picked = null;
              }),
            ),
        ],
      ),
      const SizedBox(height: 12),
      SizedBox(
        height: 132,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            for (var i = 0; i < rows.length; i++)
              Expanded(
                child: Semantics(
                  button: true,
                  selected: i == at,
                  label:
                      '${strAt(rows[i], 'label') ?? 'Period'}: revenue ${_crore(numAt(rows[i], 'revenue_cr'))}, profit ${_crore(numAt(rows[i], 'profit_cr'))}',
                  child: ExcludeSemantics(
                    child: InkWell(
                      borderRadius: BorderRadius.circular(8),
                      onTap: () => setState(() => _picked = i),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              bar(
                                numAt(rows[i], 'revenue_cr'),
                                Tokens.text,
                                i == at,
                              ),
                              const SizedBox(width: 3),
                              bar(
                                numAt(rows[i], 'profit_cr'),
                                (numAt(rows[i], 'profit_cr') ?? 0) < 0
                                    ? Tokens.loss
                                    : Tokens.profit,
                                i == at,
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              strAt(rows[i], 'label') ?? '',
                              maxLines: 1,
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: i == at
                                    ? FontWeight.w700
                                    : FontWeight.w400,
                                color: i == at ? Tokens.text : Tokens.muted,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
      const SizedBox(height: 6),
      const Text(
        '■ Revenue   ■ Profit (red when it is a loss)   Tap a period for its figures',
        style: _note,
      ),
      const SizedBox(height: 12),
      Text(
        strAt(sel, 'label') ?? '',
        style: const TextStyle(fontSize: 14, color: Tokens.muted),
      ),
      const SizedBox(height: 6),
      _grid([
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _cell('Revenue', _crore(numAt(sel, 'revenue_cr'))),
            if (numAt(sel, 'revenue_change') != null && prev != null)
              Text(
                '${change(numAt(sel, 'revenue_change'))} vs $prev',
                style: TextStyle(
                  fontSize: 12,
                  color: tone(numAt(sel, 'revenue_change')),
                ),
              ),
          ],
        ),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _cell('Profit', _crore(numAt(sel, 'profit_cr'))),
            if (numAt(sel, 'profit_change') != null && prev != null)
              Text(
                '${change(numAt(sel, 'profit_change'))} vs $prev',
                style: TextStyle(
                  fontSize: 12,
                  color: tone(numAt(sel, 'profit_change')),
                ),
              ),
          ],
        ),
      ]),
      if (growth != null) ...[
        const Divider(height: 28, thickness: 1, color: Tokens.edge),
        for (final (key, name) in const [
          ('revenue', 'Revenue'),
          ('profit', 'Profit'),
        ]) ...[
          _line(
            '$name growth, 1 year',
            numAt(mapAt(growth, key), 'y1') == null
                ? notAvailable
                : change(numAt(mapAt(growth, key), 'y1')),
            color: tone(numAt(mapAt(growth, key), 'y1')),
          ),
          _line(
            '$name growth, 3 years a year',
            numAt(mapAt(growth, key), 'cagr3') == null
                ? notAvailable
                : change(numAt(mapAt(growth, key), 'cagr3')),
            color: tone(numAt(mapAt(growth, key), 'cagr3')),
          ),
        ],
      ],
    ]);
  }
}

// ───────────────────────────── About and shareholding ─────────────────────────────

class AboutCard extends StatefulWidget {
  const AboutCard(this.d, {super.key});
  final Json d;

  @override
  State<AboutCard> createState() => _AboutCardState();
}

class _AboutCardState extends State<AboutCard> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final a = mapAt(widget.d, 'about');
    final summary = strAt(a, 'summary');
    final where = [
      strAt(a, 'sector'),
      strAt(a, 'industry') ?? strAt(a, 'nse_industry'),
    ].whereType<String>().join(' · ');
    if (summary == null && where.isEmpty) return const SizedBox.shrink();
    return _card('About company', [
      if (where.isNotEmpty)
        Text(where, style: const TextStyle(fontSize: 14, color: Tokens.text)),
      if (summary != null) ...[
        const SizedBox(height: 8),
        Text(
          summary,
          maxLines: _open ? null : 3,
          overflow: _open ? TextOverflow.visible : TextOverflow.ellipsis,
          style: const TextStyle(
            fontSize: 14,
            height: 1.4,
            color: Tokens.muted,
          ),
        ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton(
            onPressed: () => setState(() => _open = !_open),
            style: TextButton.styleFrom(
              minimumSize: const Size(Tokens.minTouch, Tokens.minTouch),
              padding: EdgeInsets.zero,
              foregroundColor: Tokens.accentText,
            ),
            child: Text(_open ? 'Show less' : 'Read more'),
          ),
        ),
      ],
    ]);
  }
}

class ShareholdingCard extends StatefulWidget {
  const ShareholdingCard(this.d, {super.key});
  final Json d;

  @override
  State<ShareholdingCard> createState() => _ShareholdingCardState();
}

class _ShareholdingCardState extends State<ShareholdingCard> {
  int _q = 0;

  @override
  Widget build(BuildContext context) {
    final sh = mapAt(widget.d, 'shareholding');
    if (sh == null) return const SizedBox.shrink();
    final quarters = rowsAt(sh, 'quarters');
    if (strAt(sh, 'state') != 'ok' || quarters.isEmpty) {
      return _card('Shareholding pattern', const [
        Text(
          'The shareholding filing could not be read right now.',
          style: TextStyle(fontSize: 14, color: Tokens.muted),
        ),
      ]);
    }
    final q = quarters[_q.clamp(0, quarters.length - 1)];
    Widget row(String name, String key) {
      final v = numAt(q, key);
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Column(
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    name,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: Tokens.text,
                    ),
                  ),
                ),
                Text(
                  v == null ? notAvailable : '${v.toStringAsFixed(2)}%',
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: v == null ? Tokens.muted : Tokens.text,
                    fontFeatures: tabular,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            AllocationBar(v == null ? 0 : (v / 100).clamp(0.0, 1.0)),
          ],
        ),
      );
    }

    return _card('Shareholding pattern', [
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (var i = 0; i < quarters.length; i++)
            Semantics(
              button: true,
              selected: i == _q,
              label: 'Quarter ${strAt(quarters[i], 'label') ?? ''}',
              child: ExcludeSemantics(
                child: Material(
                  color: i == _q ? Tokens.action : Colors.transparent,
                  shape: StadiumBorder(
                    side: BorderSide(
                      color: i == _q ? Colors.transparent : Tokens.edge,
                    ),
                  ),
                  child: InkWell(
                    customBorder: const StadiumBorder(),
                    onTap: () => setState(() => _q = i),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(
                        minHeight: Tokens.minTouch,
                      ),
                      child: Center(
                        widthFactor: 1,
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          child: Text(
                            strAt(quarters[i], 'label') ?? '',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              color: i == _q ? Tokens.onAction : Tokens.text,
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
      const SizedBox(height: 8),
      row('Promoters', 'promoters'),
      row('Foreign institutions (FIIs)', 'fii'),
      row('Domestic institutions (DIIs)', 'dii'),
      row('Public', 'public'),
      const SizedBox(height: 6),
      Text(
        'From the exchange shareholding filing for the quarter ended ${strAt(q, 'date') ?? strAt(q, 'label') ?? ''}. A category the filing summary does not carry says Not available.',
        style: _note,
      ),
    ]);
  }
}

// ───────────────────────────── Momentum and trend ─────────────────────────────

/// The engine's own momentum check: the same figures and verdict Claude reads before a call.
class MomentumCard extends StatelessWidget {
  const MomentumCard(this.d, {super.key});
  final Json d;

  @override
  Widget build(BuildContext context) {
    final m = mapAt(d, 'momentum');
    if (m == null) return const SizedBox.shrink();
    final verdict = strAt(m, 'verdict') ?? 'unknown';
    final above = m['above_200dma'];
    Color tone(String v) => v == 'strong'
        ? Tokens.profit
        : v == 'weak'
        ? Tokens.loss
        : Tokens.muted;
    Widget pill(String text, Color c) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: c),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: c),
      ),
    );
    Widget ret(String label, String key) {
      final v = numAt(m, key);
      final s = formatSigned(v, percent: true);
      return _line(label, s.text, color: toneColor(s.tone));
    }

    return _card('Momentum', [
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          pill('$verdict momentum', tone(verdict)),
          if (above is bool)
            pill(
              above ? 'above 200-day average' : 'below 200-day average',
              above ? Tokens.profit : Tokens.loss,
            ),
        ],
      ),
      const SizedBox(height: 8),
      ret('1 month', 'ret_1m'),
      ret('3 months', 'ret_3m'),
      ret('6 months', 'ret_6m'),
      ret('12 months, less the latest month', 'ret_12_1'),
      ret('From the 52-week high', 'pct_from_52w_high'),
      _line('200-day average', formatInr(numAt(m, 'ma200'))),
      Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          'The trading agent\'s own check${strAt(m, 'as_of') == null ? '' : ', on daily bars up to ${strAt(m, 'as_of')}'}. Strong needs two of three positive (6 months, 12 months less the latest month, above the 200-day average) and none negative; two negative is weak.',
          style: _note,
        ),
      ),
    ]);
  }
}

/// ADX with +DI and −DI, as the server worked them out.
class TrendCard extends StatelessWidget {
  const TrendCard(this.d, {super.key});
  final Json d;

  @override
  Widget build(BuildContext context) {
    final t = mapAt(d, 'technicals');
    if (t == null || numAt(t, 'adx') == null) return const SizedBox.shrink();
    final reading = strAt(t, 'adx_reading');
    return _card('Trend strength (ADX 14)', [
      _line('ADX', _ratio(numAt(t, 'adx'), digits: 1)),
      _line(
        '+DI / −DI',
        '${_ratio(numAt(t, 'plus_di'), digits: 1)} / ${_ratio(numAt(t, 'minus_di'), digits: 1)}',
      ),
      if (reading != null)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text(
            reading[0].toUpperCase() + reading.substring(1),
            style: const TextStyle(
              fontSize: 14,
              height: 1.3,
              color: Tokens.text,
            ),
          ),
        ),
      const Padding(
        padding: EdgeInsets.only(top: 8),
        child: Text(
          'ADX says how strong a trend is, not which way; +DI above −DI points up, the reverse points down. It reacts slowly, so it confirms a trend after it has begun.',
          style: _note,
        ),
      ),
    ]);
  }
}

// ───────────────────────────── Announcements ─────────────────────────────

/// The share's latest exchange announcements: when, what kind, and the text. No file links.
List<Widget> announcementWidgets(Json d) {
  if (!d.containsKey('announcements')) return const [];
  final rows = rowsAt(d, 'announcements');
  return [
    const Padding(
      padding: EdgeInsets.fromLTRB(4, 0, 4, 8),
      child: Text('Exchange announcements', style: _title),
    ),
    if (rows.isEmpty)
      const Padding(
        padding: EdgeInsets.fromLTRB(4, 0, 4, 12),
        child: Text(
          'No recent announcements were read for this share.',
          style: TextStyle(fontSize: 14, color: Tokens.muted),
        ),
      ),
    for (final a in rows)
      Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: OnCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                [
                  strAt(a, 'at'),
                  strAt(a, 'category'),
                ].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
                style: const TextStyle(fontSize: 12, color: Tokens.muted),
              ),
              if ((strAt(a, 'text') ?? '').isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    strAt(a, 'text')!,
                    style: const TextStyle(
                      fontSize: 14,
                      height: 1.35,
                      color: Tokens.text,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    const SizedBox(height: 8),
  ];
}

/// Where the prices and company figures come from, when the feed says.
class SourceLine extends StatelessWidget {
  const SourceLine(this.d, {super.key});
  final Json d;

  @override
  Widget build(BuildContext context) {
    final s = strAt(d, 'source');
    if (s == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 12, 4, 0),
      child: Text(
        'Prices and company figures from $s, which can be delayed. Read-only: nothing here places an order.',
        style: _note,
      ),
    );
  }
}
