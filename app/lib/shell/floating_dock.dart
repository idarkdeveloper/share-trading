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

/// The floating bar: Home, Ideas, Practice, More. The active item shows its name; the others are labelled icons.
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

  @override
  Widget build(BuildContext context) => Glass(
    radius: 999,
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [for (var i = 0; i < dockItems.length; i++) _button(i)],
    ),
  );

  Widget _button(int i) {
    final item = dockItems[i], active = i == index;
    final count = (i == 1 && ideasCount > 0) ? ideasCount : 0;
    final label = count > 0 ? '${item.label}, $count waiting' : item.label;
    return Semantics(
      button: true,
      selected: active,
      label: label,
      child: ExcludeSemantics(
        child: InkWell(
          borderRadius: BorderRadius.circular(999),
          onTap: () => onSelect(i),
          child: Container(
            constraints: const BoxConstraints(
              minWidth: Tokens.minTouch,
              minHeight: Tokens.minTouch,
            ),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            decoration: active
                ? BoxDecoration(
                    color: Tokens.action,
                    borderRadius: BorderRadius.circular(999),
                  )
                : null,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Badge(
                  isLabelVisible: count > 0,
                  label: Text('$count'),
                  child: Icon(
                    item.icon,
                    size: 22,
                    color: active ? Tokens.onAction : Tokens.muted,
                  ),
                ),
                if (active) ...[
                  const SizedBox(width: 6),
                  Text(
                    item.label,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: Tokens.onAction,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
