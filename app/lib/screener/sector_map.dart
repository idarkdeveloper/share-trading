import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';

/// One industry of a screener list: how many of its shares rose and fell today, and their average move.
typedef Sector = ({String name, int shares, int up, int down, double? move});

/// The list's shares grouped by industry, the strongest average move first. A share with no industry is left out; a
/// sector whose shares have no day change comes last with no figure. The average is a plain one over the shares
/// (percent, as the screener sends it), not weighted by company size.
List<Sector> sectorRows(List<Json> rows) {
  final by = <String, List<double?>>{};
  for (final r in rows) {
    final name = strAt(r, 'industry');
    if (name == null || name.trim().isEmpty) continue;
    by.putIfAbsent(name, () => []).add(numAt(r, 'chg_1d')?.toDouble());
  }
  final out = <Sector>[
    for (final e in by.entries)
      (
        name: e.key,
        shares: e.value.length,
        up: e.value.where((v) => v != null && v > 0).length,
        down: e.value.where((v) => v != null && v < 0).length,
        move: e.value.nonNulls.isEmpty
            ? null
            : e.value.nonNulls.reduce((a, b) => a + b) /
                  e.value.nonNulls.length,
      ),
  ];
  out.sort((a, b) {
    if (a.move == null || b.move == null) {
      return a.move == b.move
          ? a.name.compareTo(b.name)
          : (a.move == null ? 1 : -1);
    }
    final c = b.move!.compareTo(a.move!);
    return c != 0 ? c : a.name.compareTo(b.name);
  });
  return out;
}

/// One sector as a row: its name and counts, a bar for its average move against the biggest move on the page, and
/// the figure. Tapping it shows that sector's shares.
class SectorRow extends StatelessWidget {
  const SectorRow(
    this.s, {
    super.key,
    required this.widest,
    required this.onTap,
  });
  final Sector s;

  /// The largest average move of any sector shown, for the bar's scale (percent, above 0).
  final double widest;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final m = s.move;
    final color = m == null || m == 0
        ? Tokens.muted
        : (m > 0 ? Tokens.profit : Tokens.loss);
    final share = m == null || widest <= 0
        ? 0.0
        : (m.abs() / widest).clamp(0.0, 1.0);
    return Semantics(
      button: true,
      label:
          '${s.name}, ${s.shares} shares, ${s.up} up, ${s.down} down, average ${m == null ? 'not available' : '${m.toStringAsFixed(2)} percent'}',
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: Tokens.minTouch + 12),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          s.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: Tokens.text,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      FigureText(
                        m == null
                            ? notAvailable
                            : '${m > 0 ? '▲ +' : (m < 0 ? '▼ −' : '')}${m.abs().toStringAsFixed(2)}%',
                        size: 14,
                        bold: true,
                        color: color,
                        align: Alignment.centerRight,
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(3),
                    child: SizedBox(
                      height: 6,
                      child: Stack(
                        children: [
                          const Positioned.fill(
                            child: ColoredBox(color: Tokens.edge),
                          ),
                          FractionallySizedBox(
                            widthFactor: share,
                            child: ColoredBox(
                              color: color,
                              child: const SizedBox.expand(),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    '${s.shares} shares  ·  ${s.up} up, ${s.down} down',
                    style: const TextStyle(fontSize: 12, color: Tokens.muted),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
