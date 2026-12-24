import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';
import 'holdings_math.dart';

/// Today's movers about one white line: what each holding lost you runs left of it, what each made you runs right, every bar
/// on the same rupee scale. Tap a row for its page. A holding with no change today, or none known, is counted, not drawn.
class ZeroLine extends StatelessWidget {
  const ZeroLine({
    super.key,
    required this.holdings,
    required this.onOpenStock,
    this.onViewAll,
    this.problem,
    this.perSide = 5,
    this.hidden = false,
  });
  final List<Json> holdings;
  final void Function(String) onOpenStock;
  final VoidCallback? onViewAll;

  /// The server's reason when it could not read the holdings: an empty list then does not mean "none".
  final String? problem;

  /// The most rows drawn on each side; the rest are one tap away.
  final int perSide;

  /// The eye beside the total: no rupee figure is drawn or read out.
  final bool hidden;

  @override
  Widget build(BuildContext context) {
    final moved = [
      for (final h in holdings)
        if (strAt(h, 'symbol') != null && (dayRupees(h) ?? 0) != 0)
          (strAt(h, 'symbol')!, dayRupees(h)!),
    ]..sort((a, b) => b.$2.abs().compareTo(a.$2.abs()));
    final down = moved.where((m) => m.$2 < 0).take(perSide).toList();
    final up = moved.where((m) => m.$2 > 0).take(perSide).toList();
    final most = moved.isEmpty ? 1.0 : moved.first.$2.abs();
    final s = summarize(holdings);
    return Padding(
      padding: const EdgeInsets.only(top: 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (holdings.isEmpty)
            Text(
              problem == null
                  ? 'No holdings to show.'
                  : 'The holdings could not be read: $problem',
              style: const TextStyle(fontSize: 14, color: Tokens.muted),
            )
          else if (moved.isEmpty)
            Text(
              s.withChange == 0
                  ? 'Today\'s change is not known yet.'
                  : 'Nothing has moved today.',
              style: const TextStyle(fontSize: 14, color: Tokens.muted),
            )
          else
            CustomPaint(
              painter: const _Zero(),
              child: Column(
                children: [
                  if (down.isNotEmpty) const _Head('Pulling you down', false),
                  for (final m in down)
                    _Row(m.$1, m.$2, most, hidden, onOpenStock),
                  if (up.isNotEmpty) const _Head('Pushing you up', true),
                  for (final m in up)
                    _Row(m.$1, m.$2, most, hidden, onOpenStock),
                ],
              ),
            ),
          if (holdings.isNotEmpty)
            Row(
              children: [
                Expanded(
                  child: Text(
                    s.withChange == 0
                        ? ''
                        : '${s.up} up, ${s.down} down${s.flat > 0 ? ', ${s.flat} unchanged' : ''}',
                    style: const TextStyle(fontSize: 13, color: Tokens.muted),
                  ),
                ),
                if (onViewAll != null)
                  TextButton(
                    onPressed: onViewAll,
                    child: Text('View all ${holdings.length}'),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

class _Head extends StatelessWidget {
  const _Head(this.text, this.right);
  final String text;
  final bool right;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      if (right) const Spacer(),
      Expanded(
        child: Padding(
          padding: EdgeInsets.fromLTRB(right ? 8 : 0, 10, right ? 0 : 8, 4),
          child: Text(
            text,
            textAlign: right ? TextAlign.left : TextAlign.right,
            style: const TextStyle(fontSize: 13, color: Tokens.muted),
          ),
        ),
      ),
      if (!right) const Spacer(),
    ],
  );
}

class _Row extends StatelessWidget {
  const _Row(this.symbol, this.rupees, this.most, this.hidden, this.onOpen);
  final String symbol;
  final double rupees, most;
  final bool hidden;
  final void Function(String) onOpen;

  @override
  Widget build(BuildContext context) {
    final gain = rupees > 0;
    final c = formatSigned(rupees);
    final calm =
        MediaQuery.maybeDisableAnimationsOf(context) == true ||
        EffectsScope.of(context);
    final bar = Expanded(
      child: LayoutBuilder(
        builder: (context, box) => Align(
          alignment: gain ? Alignment.centerLeft : Alignment.centerRight,
          child: AnimatedContainer(
            duration: Duration(milliseconds: calm ? 0 : 250),
            height: 22,
            // the smallest move still shows as a sliver
            width: math.max(3, box.maxWidth * rupees.abs() / most),
            color: toneColor(c.tone),
          ),
        ),
      ),
    );
    final words = Expanded(
      child: Padding(
        padding: EdgeInsets.only(left: gain ? 0 : 10, right: gain ? 10 : 0),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          alignment: gain ? Alignment.centerRight : Alignment.centerLeft,
          child: Text.rich(
            TextSpan(
              children: [
                TextSpan(
                  text: symbol,
                  style: const TextStyle(
                    fontWeight: FontWeight.w600,
                    color: Tokens.text,
                  ),
                ),
                TextSpan(
                  // the side of the line already says up or down; the sign stays for whoever cannot see the colours
                  text: hidden
                      ? ''
                      : '  ${c.text.replaceFirst(RegExp(r'^[▲▼] '), '')}',
                  style: TextStyle(color: toneColor(c.tone)),
                ),
              ],
            ),
            maxLines: 1,
            style: const TextStyle(fontSize: 15),
          ),
        ),
      ),
    );
    return Semantics(
      button: true,
      label: hidden
          ? '$symbol, ${gain ? 'up' : 'down'} today'
          : '$symbol, ${gain ? 'made' : 'lost'} you ${formatInr(rupees.abs())} today',
      child: ExcludeSemantics(
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: () => onOpen(symbol),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: Tokens.minTouch),
              child: Row(children: gain ? [words, bar] : [bar, words]),
            ),
          ),
        ),
      ),
    );
  }
}

class _Zero extends CustomPainter {
  const _Zero();
  @override
  void paint(Canvas canvas, Size s) => canvas.drawRect(
    Rect.fromLTWH(s.width / 2 - 1, 0, 2, s.height),
    Paint()..color = Tokens.text,
  );
  @override
  bool shouldRepaint(_Zero old) => false;
}
