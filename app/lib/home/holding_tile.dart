import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';
import '../widgets/sparkline.dart';
import 'holding_row.dart' show spokenChange;

/// One holding on Home as a compact row: symbol and name, a trend line, the value and today's change. Tapping opens it
/// out to quantity, average price, invested, profit or loss and today's rupee change, with a way on to the stock page.
class HoldingTile extends StatefulWidget {
  const HoldingTile(this.h, {super.key, this.onOpen});
  final Json h;
  final VoidCallback? onOpen;

  @override
  State<HoldingTile> createState() => _HoldingTileState();
}

class _HoldingTileState extends State<HoldingTile> {
  bool _open = false;
  static const double _radius = 18;

  String _qty(num q) => q == q.roundToDouble() ? '${q.toInt()}' : '$q';

  Widget _kv(String label, String text, {Color color = Tokens.text}) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(label, style: const TextStyle(fontSize: 12, color: Tokens.muted)),
      const SizedBox(height: 2),
      FigureText(text, size: 15, bold: true, color: color),
    ],
  );

  Widget _details() {
    final h = widget.h;
    final qty = numAt(h, 'qty'), avg = numAt(h, 'avg_price');
    final pl = formatSigned(numAt(h, 'pl'));
    final plPct = formatSigned(numAt(h, 'pl_pct'), percent: true);
    final today = formatSigned(numAt(h, 'day_change'));
    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Divider(height: 1, thickness: 1, color: Tokens.edge),
          const SizedBox(height: 12),
          LayoutBuilder(
            builder: (context, c) {
              final w = (c.maxWidth - 16) / 2;
              Widget cell(Widget child) => SizedBox(width: w, child: child);
              return Wrap(
                spacing: 16,
                runSpacing: 12,
                children: [
                  cell(_kv('Quantity', qty == null ? notAvailable : _qty(qty))),
                  cell(
                    _kv(
                      'Average price',
                      avg == null ? notAvailable : formatInr(avg),
                    ),
                  ),
                  cell(
                    _kv(
                      'Invested',
                      qty == null || avg == null
                          ? notAvailable
                          : formatInr(qty * avg),
                    ),
                  ),
                  cell(
                    _kv(
                      'Profit or loss',
                      pl.tone == Tone.none
                          ? notAvailable
                          : '${pl.text} (${plPct.text.replaceFirst(RegExp(r'^[▲▼] '), '')})',
                      color: toneColor(pl.tone),
                    ),
                  ),
                  cell(_kv('Today', today.text, color: toneColor(today.tone))),
                ],
              );
            },
          ),
          if (widget.onOpen != null)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: widget.onOpen,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      'Open ${strAt(h, 'symbol') ?? 'stock'}',
                      style: const TextStyle(color: Tokens.accentText),
                    ),
                    const Icon(
                      Icons.chevron_right_rounded,
                      size: 20,
                      color: Tokens.accentText,
                    ),
                  ],
                ),
              ),
            )
          else
            const SizedBox(height: 8),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final h = widget.h;
    final symbol = strAt(h, 'symbol') ?? 'Unknown';
    final name = strAt(h, 'name');
    final day = formatSigned(numAt(h, 'day_change_pct'), percent: true);
    final value = numAt(h, 'value');
    final trend = numsAt(h, 'trend');
    final tone = day.tone == Tone.none ? Tone.flat : day.tone;
    final calm =
        MediaQuery.maybeDisableAnimationsOf(context) == true ||
        EffectsScope.of(context);
    final shape = BorderRadius.circular(_radius);
    return Glass(
      radius: _radius,
      padding: EdgeInsets.zero,
      child: Material(
        type: MaterialType.transparency,
        child: Column(
          children: [
            Semantics(
              container: true,
              button: true,
              expanded: _open,
              label:
                  '$symbol, ${name ?? ''}, value ${formatInr(value)}, today ${spokenChange(day)}. '
                  '${_open ? 'Collapse' : 'Show'} details',
              child: ExcludeSemantics(
                child: InkWell(
                  borderRadius: shape,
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
                            if (c.maxWidth >= 300 && trend.length >= 2) ...[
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
                            ConstrainedBox(
                              constraints: const BoxConstraints(
                                minWidth: 76,
                                maxWidth: 120,
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  FigureText(
                                    formatInr(value),
                                    size: 17,
                                    bold: true,
                                    align: Alignment.centerRight,
                                  ),
                                  const SizedBox(height: 2),
                                  FigureText(
                                    day.text,
                                    size: 14,
                                    bold: true,
                                    color: toneColor(day.tone),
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
              child: _open
                  ? _details()
                  : const SizedBox(width: double.infinity),
            ),
          ],
        ),
      ),
    );
  }
}
