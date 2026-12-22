import 'package:material_ui/material_ui.dart';

import '../theme/glass.dart';
import '../theme/tokens.dart';

class _Item {
  const _Item(this.label, this.icon);
  final String label;
  final IconData icon;
}

const dockItems = [
  _Item('Home', Icons.home_rounded),
  _Item('Ideas', Icons.lightbulb_outline_rounded),
  _Item('Practice', Icons.school_outlined),
  _Item('More', Icons.more_horiz_rounded),
];

/// The floating bar: Home, Ideas, Practice, More, each with its name under its icon (an icon alone is guesswork). The
/// active one sits on a rose pill. It spans the width it is given, in four equal slots.
class FloatingDock extends StatelessWidget {
  const FloatingDock({
    super.key,
    required this.index,
    required this.onSelect,
    this.ideasCount = 0,
  });
  final int index;
  final ValueChanged<int> onSelect;
  final int ideasCount;

  static const double _slotRadius = 22;

  @override
  Widget build(BuildContext context) => Glass(
    radius: 28,
    padding: const EdgeInsets.all(8),
    child: Row(
      children: [
        for (var i = 0; i < dockItems.length; i++) Expanded(child: _button(i)),
      ],
    ),
  );

  Widget _button(int i) {
    final item = dockItems[i], active = i == index;
    final count = (i == 1 && ideasCount > 0) ? ideasCount : 0;
    final label = count > 0 ? '${item.label}, $count waiting' : item.label;
    final ink = active ? Tokens.onAction : Tokens.muted;
    return Semantics(
      button: true,
      selected: active,
      label: label,
      child: ExcludeSemantics(
        // the Material is the pill itself, so the ripple is drawn on top of it
        child: Material(
          color: active ? Tokens.action : Colors.transparent,
          borderRadius: BorderRadius.circular(_slotRadius),
          child: InkWell(
            borderRadius: BorderRadius.circular(_slotRadius),
            onTap: () => onSelect(i),
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minHeight: 60,
                minWidth: Tokens.minTouch,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Badge(
                      isLabelVisible: count > 0,
                      label: Text('$count'),
                      child: Icon(item.icon, size: 24, color: ink),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      item.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                        color: ink,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
