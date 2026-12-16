import 'package:material_ui/material_ui.dart';

import '../data/services.dart';
import '../theme/tokens.dart';

/// Star or unstar a share. Saved on the phone only.
class WatchStar extends StatelessWidget {
  const WatchStar(this.symbol, {super.key});
  final String symbol;

  @override
  Widget build(BuildContext context) {
    final w = ServicesScope.of(context).watchlist;
    return ListenableBuilder(
      listenable: w,
      builder: (context, _) {
        final on = w.has(symbol);
        return IconButton(
          tooltip: on
              ? 'Remove $symbol from watchlist'
              : 'Add $symbol to watchlist',
          constraints: const BoxConstraints(
            minWidth: Tokens.minTouch,
            minHeight: Tokens.minTouch,
          ),
          onPressed: () async {
            final ok = await w.toggle(symbol);
            if (!ok && context.mounted) {
              ScaffoldMessenger.maybeOf(context)?.showSnackBar(
                const SnackBar(
                  content: Text('The watchlist is full (30 shares).'),
                ),
              );
            }
          },
          icon: Icon(
            on ? Icons.star_rounded : Icons.star_outline_rounded,
            color: on ? Tokens.warning : Tokens.muted,
          ),
        );
      },
    );
  }
}
