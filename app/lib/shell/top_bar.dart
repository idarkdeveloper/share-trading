import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import '../stop/stop_sheet.dart';
import '../widgets/mode_badge.dart';

/// The mode badge and, when wired, Search. The Stop control arrives in stage 4: with no [onStop] none is drawn.
class TopBar extends StatelessWidget {
  const TopBar({
    super.key,
    required this.badge,
    required this.modeText,
    this.onSearch,
    this.onStop,
    this.doubt,
  });
  final String badge;
  final String modeText;
  final String? doubt;
  final VoidCallback? onSearch;
  final VoidCallback? onStop;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 8, 8, 4),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Align(
            alignment: Alignment.centerLeft,
            child: ModeBadge(badge: badge, text: modeText, doubt: doubt),
          ),
        ),
        if (onSearch != null)
          Padding(
            padding: const EdgeInsets.only(right: 6),
            child: IconButton(
              tooltip: 'Search',
              style: IconButton.styleFrom(
                backgroundColor: Tokens.glassDense,
                fixedSize: const Size(Tokens.minTouch, Tokens.minTouch),
                side: BorderSide(color: Tokens.accent.withValues(alpha: 0.55)),
              ),
              onPressed: onSearch,
              icon: const Icon(Icons.search_rounded, color: Tokens.text),
            ),
          ),
        if (onStop != null) StopChip(onTap: onStop!),
      ],
    ),
  );
}
