import 'package:material_ui/material_ui.dart';

import '../data/services.dart';
import '../home/watch_row.dart';
import '../shell/app_shell.dart';
import '../widgets/empty_state.dart';

/// The shares you starred, each with its price and today's move. The list is kept on this phone only.
class WatchlistScreen extends StatelessWidget {
  const WatchlistScreen({super.key, required this.onOpenStock});
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final w = ServicesScope.of(context).watchlist;
    return ListenableBuilder(
      listenable: w,
      builder: (context, _) => ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 4, 16, dockClearance),
        children: [
          if (w.symbols.isEmpty)
            const Padding(
              padding: EdgeInsets.only(top: 32),
              child: EmptyState(
                'No shares starred yet. Open a share and tap the star to follow it here.',
                icon: Icons.bookmark_border_rounded,
              ),
            )
          else
            for (final s in w.symbols) WatchRow(s, onTap: () => onOpenStock(s)),
        ],
      ),
    );
  }
}
