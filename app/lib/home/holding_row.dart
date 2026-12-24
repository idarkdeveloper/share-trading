import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';
import '../widgets/sparkline.dart';
import 'holdings_math.dart';

/// What an amount shows while amounts are hidden.
const hiddenAmount = '••••••';

/// Row layout the table header mirrors: the trend line shows from this width, the value column is this wide.
const double rowTrendMinWidth = 330;
const double rowValueWidth = 100;

/// A change read aloud: "up 0.37%" rather than a triangle glyph.
String spokenChange(({String text, Tone tone}) c) => switch (c.tone) {
  Tone.profit => 'up ${c.text.replaceFirst('▲ +', '')}',
  Tone.loss => 'down ${c.text.replaceFirst('▼ −', '')}',
  Tone.flat => 'unchanged',
  Tone.none => 'not available',
};

/// One holding as a row of the Holdings table: symbol and name, a trend line, the value and the change over the chosen
/// period. Tapping opens it out to quantity, prices, invested, profit or loss and weight, with ways on to the stock page
/// and to the AI view. Missing values say "Not available". With [hide] on, every amount shows dots; percentages stay.
class HoldingTableRow extends StatefulWidget {
  const HoldingTableRow(
    this.h, {
    super.key,
    this.weight,
    this.period = HoldingPeriod.today,
    this.hide = false,
    this.onOpen,
    this.onAi,
  });
  final Json h;

  /// Share of all holdings' value, 0 to 1.
  final double? weight;
  final HoldingPeriod period;
  final bool hide;
  final VoidCallback? onOpen;
  final VoidCallback? onAi;

  @override
  State<HoldingTableRow> createState() => _HoldingTableRowState();
}

class _HoldingTableRowState extends State<HoldingTableRow> {
  bool _open = false;

  String _money(num? v) => widget.hide ? hiddenAmount : formatInr(v);
  String _qty(num q) => q == q.roundToDouble() ? '${q.toInt()}' : '$q';

  Widget _kv(String label, String text, {Color color = Tokens.text}) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(label, style: const TextStyle(fontSize: 12, color: Tokens.muted)),
      const SizedBox(height: 2),
      FigureText(text, size: 15, bold: true, color: color),
    ],
  );

  Widget _action(String label, IconData icon, VoidCallback? onTap) => Expanded(
    child: TextButton.icon(
      onPressed: onTap,
      style: TextButton.styleFrom(
        minimumSize: const Size(0, Tokens.minTouch),
        foregroundColor: Tokens.accentText,
      ),
      icon: Icon(icon, size: 20),
      label: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: const TextStyle(fontWeight: FontWeight.w600),
      ),
    ),
  );

  Widget _details() {
    final h = widget.h;
    final qty = numAt(h, 'qty'), avg = numAt(h, 'avg_price');
    final inv = investedOf(h);
    final pl = formatSigned(numAt(h, 'pl'));
    final plPct = formatSigned(numAt(h, 'pl_pct'), percent: true);
    final w = widget.weight;
    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 4),
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: Tokens.glassDense,
          borderRadius: BorderRadius.circular(Tokens.radius),
          border: Border.all(color: Tokens.edge),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 4),
          child: Column(
            children: [
              LayoutBuilder(
                builder: (context, c) {
                  final cell = (c.maxWidth - 24) / 3;
                  Widget at(Widget child) =>
                      SizedBox(width: cell, child: child);
                  return Wrap(
                    spacing: 12,
                    runSpacing: 12,
                    children: [
                      at(
                        _kv(
                          'Quantity',
                          qty == null
                              ? notAvailable
                              : (widget.hide ? hiddenAmount : _qty(qty)),
                        ),
                      ),
                      at(
                        _kv(
                          'Avg. price',
                          avg == null ? notAvailable : _money(avg),
                        ),
                      ),
                      at(_kv('Last price', formatInr(numAt(h, 'price')))),
                      at(
                        _kv(
                          'Invested',
                          inv == null ? notAvailable : _money(inv),
                        ),
                      ),
                      at(
                        _kv(
                          'Total P&L',
                          pl.tone == Tone.none
                              ? notAvailable
                              : widget.hide
                              ? plPct.text
                              : pl.text,
                          color: toneColor(pl.tone),
                        ),
                      ),
                      at(
                        _kv(
                          'Weight',
                          w == null
                              ? notAvailable
                              : '${(w * 100).toStringAsFixed(2)}%',
                        ),
                      ),
                    ],
                  );
                },
              ),
              const SizedBox(height: 4),
              const Divider(height: 1, thickness: 1, color: Tokens.edge),
              Row(
                children: [
                  if (widget.onOpen != null)
                    _action(
                      'Open stock',
                      Icons.open_in_new_rounded,
                      widget.onOpen,
                    ),
                  if (widget.onAi != null)
                    _action(
                      'AI insights',
                      Icons.auto_awesome_outlined,
                      widget.onAi,
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final h = widget.h;
    final symbol = strAt(h, 'symbol') ?? 'Unknown';
    final name = strAt(h, 'name');
    final change = formatSigned(periodChange(h, widget.period), percent: true);
    final value = numAt(h, 'value');
    final trend = periodTrend(h, widget.period);
    final tone = change.tone == Tone.none ? Tone.flat : change.tone;
    final calm =
        MediaQuery.maybeDisableAnimationsOf(context) == true ||
        EffectsScope.of(context);
    return Column(
      children: [
        Semantics(
          container: true,
          button: true,
          expanded: _open,
          label:
              '$symbol, ${name ?? ''}, value ${widget.hide ? 'hidden' : formatInr(value)}, '
              '${_periodWord(widget.period)} ${spokenChange(change)}. '
              '${_open ? 'Collapse' : 'Show'} details',
          child: ExcludeSemantics(
            child: InkWell(
              onTap: () => setState(() => _open = !_open),
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  minHeight: Tokens.minTouch + 20,
                ),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 10, 8, 10),
                  child: LayoutBuilder(
                    builder: (context, c) => Row(
                      children: [
                        Expanded(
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
                              if (name != null)
                                Text(
                                  name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: Tokens.muted,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        if (c.maxWidth >= rowTrendMinWidth &&
                            trend.length >= 2) ...[
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 76,
                            child: Sparkline(
                              trend,
                              color: toneColor(tone),
                              height: 30,
                              fill: false,
                            ),
                          ),
                        ],
                        const SizedBox(width: 12),
                        SizedBox(
                          width: rowValueWidth,
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              FigureText(
                                _money(value),
                                size: 17,
                                bold: true,
                                align: Alignment.centerRight,
                              ),
                              const SizedBox(height: 2),
                              FigureText(
                                change.text,
                                size: 14,
                                bold: true,
                                color: toneColor(change.tone),
                                align: Alignment.centerRight,
                              ),
                            ],
                          ),
                        ),
                        AnimatedRotation(
                          turns: _open ? 0.5 : 0,
                          duration: Duration(milliseconds: calm ? 0 : 180),
                          child: const Icon(
                            Icons.expand_more_rounded,
                            color: Tokens.muted,
                          ),
                        ),
                      ],
                    ),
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
          child: _open ? _details() : const SizedBox(width: double.infinity),
        ),
      ],
    );
  }
}

String _periodWord(HoldingPeriod p) => switch (p) {
  HoldingPeriod.today => 'today',
  HoldingPeriod.week => 'over the week',
  HoldingPeriod.month => 'over the month',
  HoldingPeriod.overall => 'overall',
};
