import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import '../stop/stop_sheet.dart';
import '../widgets/mode_badge.dart';

/// The tab's name with Search, Settings and Stop beside it, and the mode badge beneath. A control that is not wired is not
/// drawn.
class TopBar extends StatelessWidget {
  const TopBar({
    super.key,
    required this.title,
    required this.badge,
    required this.modeText,
    this.onSearch,
    this.onSettings,
    this.updateReady = false,
    this.onStop,
    this.doubt,
  });
  final String title;
  final String badge;
  final String modeText;
  final String? doubt;
  final VoidCallback? onSearch, onSettings, onStop;
  final bool updateReady;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 8, 8, 4),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(child: BarTitle(title)),
            BarActions(
              onSearch: onSearch,
              onSettings: onSettings,
              updateReady: updateReady,
              onStop: onStop,
            ),
          ],
        ),
        const SizedBox(height: 4),
        ModeBadge(badge: badge, text: modeText, doubt: doubt),
      ],
    ),
  );
}

/// The big words at the top of a tab: they shrink rather than push the buttons away.
class BarTitle extends StatelessWidget {
  const BarTitle(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => FittedBox(
    fit: BoxFit.scaleDown,
    alignment: Alignment.centerLeft,
    child: Text(
      text,
      maxLines: 1,
      style: const TextStyle(
        fontSize: 20,
        fontWeight: FontWeight.w700,
        color: Tokens.text,
      ),
    ),
  );
}

/// Search, Settings (with a dot when a new version of the app is waiting there) and Stop, the same on every tab.
class BarActions extends StatelessWidget {
  const BarActions({
    super.key,
    this.onSearch,
    this.onSettings,
    this.updateReady = false,
    this.onStop,
  });
  final VoidCallback? onSearch, onSettings, onStop;
  final bool updateReady;

  Widget _icon(String tip, VoidCallback onTap, Widget icon) => Padding(
    padding: const EdgeInsets.only(right: 6),
    child: IconButton(
      tooltip: tip,
      style: IconButton.styleFrom(
        backgroundColor: Tokens.glassDense,
        fixedSize: const Size(Tokens.minTouch, Tokens.minTouch),
        side: const BorderSide(color: Tokens.edge),
      ),
      onPressed: onTap,
      icon: icon,
    ),
  );

  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      const SizedBox(width: 8),
      if (onSearch != null)
        _icon(
          'Search',
          onSearch!,
          const Icon(Icons.search_rounded, color: Tokens.text),
        ),
      if (onSettings != null)
        _icon(
          updateReady ? 'Settings, app update ready' : 'Settings',
          onSettings!,
          Badge(
            isLabelVisible: updateReady,
            child: const Icon(Icons.settings_outlined, color: Tokens.text),
          ),
        ),
      if (onStop != null) StopChip(onTap: onStop!),
    ],
  );
}
