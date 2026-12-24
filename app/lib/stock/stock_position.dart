import 'package:flutter/services.dart' show HapticFeedback;
import 'package:material_ui/material_ui.dart';

import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';
import 'stock_math.dart';

Widget _row(String label, String value, {Color color = Tokens.text}) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 8),
  child: LayoutBuilder(
    // the label takes what it needs (up to 55%); the value gets the rest, flush right
    builder: (context, c) => Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ConstrainedBox(
          constraints: BoxConstraints(maxWidth: c.maxWidth * 0.55),
          child: Text(
            label,
            style: const TextStyle(fontSize: 15, color: Tokens.muted),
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
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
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

/// Said wherever a figure is the practice account's.
class PracticeNote extends StatelessWidget {
  const PracticeNote({super.key});

  @override
  Widget build(BuildContext context) => const Padding(
    padding: EdgeInsets.only(top: 2),
    child: Text(
      'Practice money, not your Groww account',
      style: TextStyle(fontSize: 12, color: Tokens.warning),
    ),
  );
}

/// What you hold in this share: quantity, what you put in, what it is worth, the profit or loss, and how far the price
/// has to rise to get back to your average cost. All of it is plain arithmetic on the holding and today's price.
class PositionCard extends StatelessWidget {
  const PositionCard(this.p, {super.key, this.practice = false});
  final Position p;
  final bool practice;

  @override
  Widget build(BuildContext context) {
    final pl = formatSigned(p.pl);
    final pct = formatSigned(p.plPct, percent: true);
    final rise = p.breakEvenRise;
    final qty = p.qty == p.qty.roundToDouble()
        ? '${p.qty.toInt()}'
        : '${p.qty}';
    Widget stat(String label, String value) => Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: const TextStyle(fontSize: 14, color: Tokens.muted),
          ),
          const SizedBox(height: 2),
          FigureText(value, size: 22, bold: true),
        ],
      ),
    );
    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Your position',
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
              ),
              Text(
                '$qty share${p.qty == 1 ? '' : 's'}',
                style: const TextStyle(fontSize: 15, color: Tokens.text),
              ),
            ],
          ),
          if (practice) const PracticeNote(),
          const SizedBox(height: 12),
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                stat('Invested', formatInr(p.invested)),
                const VerticalDivider(
                  width: 24,
                  thickness: 1,
                  color: Tokens.edge,
                ),
                stat('Current value', formatInr(p.value)),
              ],
            ),
          ),
          const Divider(height: 24, thickness: 1, color: Tokens.edge),
          _row(
            'Unrealised P&L',
            pct.tone == Tone.none
                ? pl.text
                : '${pl.text} (${pct.text.replaceFirst(RegExp(r'^[▲▼] '), '')})',
            color: toneColor(pl.tone),
          ),
          const Divider(height: 1, thickness: 1, color: Tokens.edge),
          _row(
            'To break even',
            rise == null
                ? 'Above your average'
                : '+${(rise * 100).toStringAsFixed(2)}%',
          ),
        ],
      ),
    );
  }
}

/// "What if": add some shares at today's price and see the cost and the new average, and see the profit or loss on the
/// shares you hold if the price moved. It is arithmetic only; it leaves out charges and orders nothing.
class SimulatorCard extends StatefulWidget {
  const SimulatorCard({super.key, required this.price, this.position});
  final double price;

  /// What you hold now, or null when you hold none.
  final Position? position;

  @override
  State<SimulatorCard> createState() => _SimulatorCardState();
}

class _SimulatorCardState extends State<SimulatorCard> {
  late int _n = _start();

  int _start() {
    final q = widget.position?.qty;
    return q == null ? 10 : (q / 2).round().clamp(1, 100000);
  }

  void _set(int n) {
    HapticFeedback.selectionClick().catchError((_) {});
    setState(() => _n = n.clamp(1, 100000));
  }

  Widget _step(IconData icon, String label, VoidCallback? onTap) => Semantics(
    button: true,
    enabled: onTap != null,
    label: label,
    child: ExcludeSemantics(
      child: SizedBox(
        width: Tokens.minTouch + 4,
        height: Tokens.minTouch + 4,
        child: InkResponse(
          onTap: onTap,
          radius: 28,
          child: Icon(
            icon,
            color: onTap == null ? Tokens.muted : Tokens.accentText,
          ),
        ),
      ),
    ),
  );

  Widget _pill(int n) {
    final on = n == _n;
    return Semantics(
      button: true,
      selected: on,
      label: 'Add $n shares',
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
            onTap: () => _set(n),
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minHeight: Tokens.minTouch,
                minWidth: 56,
              ),
              child: Center(
                widthFactor: 1,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  child: Text(
                    '$n',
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

  @override
  Widget build(BuildContext context) {
    final p = widget.position, price = widget.price;
    final add = addShares(p?.qty ?? 0, p?.avg ?? 0, price, _n);
    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.calculate_outlined, color: Tokens.accentText),
              SizedBox(width: 10),
              Expanded(
                child: Text(
                  'Investment simulator',
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Extra shares',
                      style: TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w700,
                        color: Tokens.text,
                      ),
                    ),
                    Text(
                      'At ${formatInr(price)} per share',
                      style: const TextStyle(fontSize: 14, color: Tokens.muted),
                    ),
                  ],
                ),
              ),
              DecoratedBox(
                decoration: BoxDecoration(
                  border: Border.all(color: Tokens.edge),
                  borderRadius: BorderRadius.circular(Tokens.radius),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    _step(
                      Icons.remove_rounded,
                      'Fewer shares',
                      _n > 1 ? () => _set(_n - 1) : null,
                    ),
                    Semantics(
                      liveRegion: true,
                      label: '$_n extra shares',
                      child: ExcludeSemantics(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minWidth: 52),
                          child: Text(
                            '$_n',
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              fontSize: 20,
                              fontWeight: FontWeight.w700,
                              color: Tokens.text,
                              fontFeatures: tabular,
                            ),
                          ),
                        ),
                      ),
                    ),
                    _step(Icons.add_rounded, 'More shares', () => _set(_n + 1)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final n in const [10, 25, 50, 100]) _pill(n),
            ],
          ),
          const Divider(height: 24, thickness: 1, color: Tokens.edge),
          _row('Extra cost', formatInr(add.cost)),
          _row(
            p == null ? 'Average cost' : 'New average',
            formatInr(add.average),
          ),
          if (p != null)
            _row('Average before', formatInr(p.avg), color: Tokens.muted),
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
              '${add.shares == add.shares.roundToDouble() ? add.shares.toInt() : add.shares} shares · Excludes fees',
              style: const TextStyle(fontSize: 13, color: Tokens.muted),
            ),
          ),
          if (p != null) ...[
            const Divider(height: 24, thickness: 1, color: Tokens.edge),
            const Text(
              'If the price moves',
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: Tokens.text,
              ),
            ),
            for (final m in const [-0.1, 0.1, 0.2]) _scenario(p, m),
            const Padding(
              padding: EdgeInsets.only(top: 2),
              child: Text(
                'Profit or loss on the shares you hold now, from today\'s price.',
                style: TextStyle(fontSize: 13, color: Tokens.muted),
              ),
            ),
          ],
          const SizedBox(height: 8),
          const Text(
            'Hypothetical arithmetic. It leaves out brokerage, taxes and other charges, and nothing is ordered from here.',
            style: TextStyle(fontSize: 12, color: Tokens.muted),
          ),
        ],
      ),
    );
  }

  Widget _scenario(Position p, double move) {
    final pl = formatSigned(pnlAfterMove(p, move));
    return _row(
      '${move > 0 ? '+' : '−'}${(move.abs() * 100).toStringAsFixed(0)}% to ${formatInr(p.price * (1 + move))}',
      pl.text,
      color: toneColor(pl.tone),
    );
  }
}
