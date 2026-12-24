import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import 'shell_nav.dart';

class _Item {
  const _Item(this.label, this.icon);
  final String label;
  final IconData icon;
}

const dockItems = [
  _Item('Home', Icons.home_rounded),
  _Item('Markets', Icons.query_stats_rounded),
  _Item('Portfolio', Icons.pie_chart_outline_rounded),
  _Item('Intelligence', Icons.auto_awesome_outlined),
  _Item('Activity', Icons.receipt_long_outlined),
];

/// The floating bar: Home, Markets, Portfolio, Intelligence, Activity, each with its name under its icon (an icon alone is guesswork). The
/// active one has a rose line above it and rose, bolder words. A flat bar across the bottom edge, in five equal slots.
class FloatingDock extends StatelessWidget {
  const FloatingDock({
    super.key,
    required this.index,
    required this.onSelect,
    this.waiting = 0,
  });
  final int index;
  final ValueChanged<int> onSelect;

  /// How many orders wait for you, counted on Activity.
  final int waiting;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: const BoxDecoration(
      color: Tokens.bar,
      border: Border(top: BorderSide(color: Tokens.edge)),
    ),
    // the bar's colour runs under the phone's gesture area; the buttons stay above it
    child: SafeArea(
      top: false,
      child: Row(
        children: [
          for (var i = 0; i < dockItems.length; i++)
            Expanded(child: _button(i)),
        ],
      ),
    ),
  );

  Widget _button(int i) {
    final item = dockItems[i], active = i == index;
    final count = i == tabActivity ? waiting : 0;
    final label = count > 0 ? '${item.label}, $count waiting' : item.label;
    final ink = active ? Tokens.accentText : Tokens.muted;
    return Semantics(
      button: true,
      selected: active,
      label: label,
      child: ExcludeSemantics(
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: () => onSelect(i),
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minHeight: 60,
                minWidth: Tokens.minTouch,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  // the active tab is marked by this line and by bolder words, not by colour alone
                  Container(
                    height: 3,
                    width: 44,
                    decoration: BoxDecoration(
                      color: active ? Tokens.accent : Colors.transparent,
                      borderRadius: const BorderRadius.vertical(
                        bottom: Radius.circular(3),
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  Badge(
                    isLabelVisible: count > 0,
                    label: Text('$count'),
                    child: Icon(item.icon, size: 24, color: ink),
                  ),
                  const SizedBox(height: 4),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 2),
                    // a long name shrinks on a small phone or with large text, rather than being cut
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        item.label,
                        maxLines: 1,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: active
                              ? FontWeight.w700
                              : FontWeight.w500,
                          color: ink,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 6),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
