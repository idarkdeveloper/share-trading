import 'package:material_ui/material_ui.dart';

import '../data/api_client.dart';
import 'on_card.dart';
import '../data/view_store.dart';
import 'freshness_line.dart';

/// Rebuilds when the store changes.
class StoreBuilder extends StatelessWidget {
  const StoreBuilder({super.key, required this.store, required this.builder});
  final ViewStore store;
  final Widget Function(BuildContext, ViewState) builder;
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (c, _) => builder(c, store.state),
  );
}

/// The freshness line on its own small card, for places where it would sit on the bare glow.
Widget freshnessChip(ViewState s) => Align(
  alignment: Alignment.centerLeft,
  child: OnCard(child: freshnessOf(s)),
);

FreshnessLine freshnessOf(ViewState s) =>
    FreshnessLine(state: s.freshness, asOf: s.asOf, why: s.why);

/// The sentence for a screen that has nothing to draw yet.
String emptyText(ViewState s) => s.why == cannotReach
    ? 'Cannot reach the server. Check that Tailscale is on.'
    : 'No figures yet. The server writes them in market hours.';
