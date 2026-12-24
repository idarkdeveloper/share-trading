import 'package:material_ui/material_ui.dart';

import '../data/services.dart';
import '../home/watch_row.dart';
import '../stop/stop_sheet.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/empty_state.dart';

/// The shares you starred, each with its price and today's move. The list is kept on this phone only.
class WatchlistScreen extends StatelessWidget {
  const WatchlistScreen({super.key, required this.onOpenStock});
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final w = ServicesScope.of(context).watchlist;
    return AppGround(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          surfaceTintColor: Colors.transparent,
          scrolledUnderElevation: 0,
          title: const Text(
            'Watchlist',
            style: TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
          actions: const [StopButton(), SizedBox(width: 8)],
        ),
        body: ListenableBuilder(
          listenable: w,
          builder: (context, _) => ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: EdgeInsets.fromLTRB(
              16,
              4,
              16,
              24 + MediaQuery.paddingOf(context).bottom,
            ),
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
                for (final s in w.symbols)
                  WatchRow(s, onTap: () => onOpenStock(s)),
            ],
          ),
        ),
      ),
    );
  }
}
