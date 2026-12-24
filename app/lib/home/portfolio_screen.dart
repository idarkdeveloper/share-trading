import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../widgets/age_words.dart';
import '../widgets/empty_state.dart';
import '../widgets/store_view.dart';
import 'holdings_math.dart';
import 'holdings_page.dart';

/// The Portfolio tab: the Holdings page, drawn from the stores so it follows new figures while it is open.
class PortfolioScreen extends StatefulWidget {
  const PortfolioScreen({super.key, required this.onOpenStock});
  final void Function(String symbol) onOpenStock;

  @override
  State<PortfolioScreen> createState() => _PortfolioScreenState();
}

class _PortfolioScreenState extends State<PortfolioScreen> {
  HoldingSort? _sort;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_sort != null) return;
    final sv = ServicesScope.of(context);
    _sort = sv.nextHoldingSort;
    sv.nextHoldingSort = HoldingSort.value; // asked for once, by Home
  }

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return RefreshIndicator(
      onRefresh: sv.refreshHome,
      // the list sits inside the three-page view, one level down
      notificationPredicate: (n) =>
          n.depth == 1 && n.metrics.axis == Axis.vertical,
      child: ListenableBuilder(
        listenable: Listenable.merge([sv.portfolio, sv.ideas]),
        builder: (context, _) {
          final p = sv.portfolio.state, i = sv.ideas.state;
          if (p.data == null) {
            return EmptyState(
              emptyText(p),
              icon: Icons.pie_chart_outline_rounded,
              action: p.loading ? null : 'Try again',
              onAction: sv.refreshHome,
            );
          }
          return HoldingsPage(
            holdings: rowsAt(p.data, 'holdings'),
            prices: p,
            ideasProblem: readProblem(i, 'recommendations'),
            onOpenStock: widget.onOpenStock,
            recs: rowsAt(
              i.data,
              'recommendations',
            ).where((r) => r['dismissed'] != true).toList(),
            deals: [...rowsAt(i.data, 'deals'), ...rowsAt(i.data, 'insider')],
            brief: mapAt(i.data, 'brief'),
            insights: i.data,
            initialSort: _sort!,
          );
        },
      ),
    );
  }
}
