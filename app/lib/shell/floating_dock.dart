import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

class _Item {
  const _Item(this.label, this.icon);
  final String label;
  final IconData icon;
}

const dockItems = [
  _Item('Home', Icons.home_rounded),
  _Item('Screener', Icons.filter_alt_outlined),
  _Item('Ideas', Icons.lightbulb_outline_rounded),
  _Item('Practice', Icons.school_outlined),
  _Item('More', Icons.more_horiz_rounded),
];

/// The floating bar: Home, Screener, Ideas, Practice, More, each with its name under its icon (an icon alone is guesswork). The
/// active one has a rose line above it and rose, bolder words. A flat bar across the bottom edge, in five equal slots.
class FloatingDock extends StatelessWidget {
  const FloatingDock({
    super.key,
    required this.index,
    required this.onSelect,
    this.ideasCount = 0,
    this.updateReady = false,
  });
  final int index;
  final ValueChanged<int> onSelect;
  final int ideasCount;

  /// A dot on More: a new version of the app is waiting there.
  final bool updateReady;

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
    final count = (item.label == 'Ideas' && ideasCount > 0) ? ideasCount : 0;
    final dot = item.label == 'More' && updateReady;
    final label = count > 0
        ? '${item.label}, $count waiting'
        : dot
        ? 'More, app update ready'
        : item.label;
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
                    isLabelVisible: count > 0 || dot,
                    label: count > 0 ? Text('$count') : null,
                    child: Icon(item.icon, size: 24, color: ink),
                  ),
                  const SizedBox(height: 4),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 2),
                    child: Text(
                      item.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                        color: ink,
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
