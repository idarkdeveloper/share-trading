import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../home/watch_row.dart';
import '../shell/app_shell.dart';
import '../widgets/age_words.dart';
import '../widgets/empty_state.dart';

/// The shares you starred, each with its price and today's move. The list is kept on this phone only. Every row's
/// figures come in one request; a server from before that request answers each row by itself, as before.
class WatchlistScreen extends StatefulWidget {
  const WatchlistScreen({super.key, required this.onOpenStock});
  final void Function(String symbol) onOpenStock;

  @override
  State<WatchlistScreen> createState() => _WatchlistScreenState();
}

class _WatchlistScreenState extends State<WatchlistScreen> {
  String? _asked;

  ViewStore? _quotes(AppServices sv) {
    final symbols = sv.watchlist.symbols;
    if (symbols.isEmpty) return null;
    final store = sv.quotes(symbols);
    final key = symbols.join(',');
    if (_asked != key) {
      _asked = key; // a share starred or dropped: one new read for the new list
      store.load();
    }
    return store;
  }

  /// One row's state out of the list's: its own figures, and "not stored" when the server holds no page for it.
  ViewState? _row(ViewState s, String symbol) {
    final all = mapAt(s.data, 'quotes');
    if (all == null) {
      // still being read: wait. Read and no list came (an older server, or it failed): the row reads its own page
      return s.loading || s.why == null ? s : null;
    }
    final q = mapAt(all, symbol);
    return ViewState(
      data: q,
      freshness: s.freshness,
      asOf: timeAt(q, 'as_of') ?? s.asOf,
      why: q == null ? 'Not stored on the server' : s.why,
      notStored: q == null,
      fromServer: s.fromServer,
      readAt: s.readAt,
      skew: s.skew,
    );
  }

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    final w = sv.watchlist;
    return ListenableBuilder(
      listenable: w,
      builder: (context, _) {
        final store = _quotes(sv);
        return RefreshIndicator(
          onRefresh: () async => store?.refresh(),
          child: ListenableBuilder(
            listenable: store ?? w,
            builder: (context, _) => ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 4, 16, dockClearance),
              children: [
                if (store != null && store.state.loading)
                  const LinearProgressIndicator(minHeight: 2),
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
                    WatchRow(
                      s,
                      // a new row when the list's answer arrives, so one that waited for it starts over
                      key: ValueKey('$s ${_row(store!.state, s) == null}'),
                      onTap: () => widget.onOpenStock(s),
                      state: _row(store.state, s),
                    ),
              ],
            ),
          ),
        );
      },
    );
  }
}
