import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/store_view.dart';
import 'approve_screen.dart';

/// The orders waiting for you, each opening its own review page, and under them the orders the server has recorded.
/// Nothing here places an order: that is only ever done on the review page.
class OrdersScreen extends StatelessWidget {
  const OrdersScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return RefreshIndicator(
      onRefresh: () => Future.wait([sv.offers.refresh(), sv.system.refresh()]),
      child: ListenableBuilder(
        listenable: Listenable.merge([sv.offers, sv.system]),
        builder: (context, _) => ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 4, 16, dockClearance),
          children: [
            _waiting(context, sv.offers.state),
            const SizedBox(height: 12),
            _history(sv.system.state, sv.now()),
          ],
        ),
      ),
    );
  }

  Widget _waiting(BuildContext context, ViewState s) {
    final open = rowsAt(s.data, 'open');
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const _Title('Waiting for you'),
          freshnessOf(s),
          const SizedBox(height: 8),
          if (open.isEmpty)
            _muted(
              s.data?['open'] is List
                  ? 'No order is waiting for you.'
                  : s.data == null
                  ? emptyText(s)
                  : 'The waiting orders could not be read.',
            )
          else ...[
            for (final o in open)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        _name(o),
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                          color: Tokens.text,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    FilledButton(
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) =>
                              ApproveScreen(offerId: strAt(o, 'id') ?? ''),
                        ),
                      ),
                      child: Text(
                        'Review',
                        semanticsLabel: 'Review ${_name(o)}',
                      ),
                    ),
                  ],
                ),
              ),
            _muted('Nothing is placed until you review it and approve.'),
          ],
        ],
      ),
    );
  }

  Widget _history(ViewState s, DateTime now) {
    final rows = rowsAt(s.data, 'orders');
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const _Title('Order history'),
          freshnessOf(s),
          const SizedBox(height: 8),
          if (rows.isEmpty)
            _muted(
              s.data?['orders'] is List
                  ? 'No orders yet.'
                  : s.data == null
                  ? emptyText(s)
                  : 'The orders could not be read.',
            ),
          for (final o in rows)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${_name(o)}${o['live'] == true ? '' : '  (practice)'}  ·  ${strAt(o, 'status') ?? 'status not known'}',
                    style: const TextStyle(fontSize: 14, color: Tokens.text),
                  ),
                  if (timeAt(o, 'at') != null)
                    Text(
                      formatIst(timeAt(o, 'at'), now),
                      style: const TextStyle(fontSize: 13, color: Tokens.muted),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  static String _name(Json o) =>
      '${(strAt(o, 'side') ?? '?').toUpperCase()} ${strAt(o, 'symbol') ?? 'Unknown'} ×${numAt(o, 'qty') ?? '?'}';

  static Widget _muted(String s) =>
      Text(s, style: const TextStyle(fontSize: 14, color: Tokens.muted));
}

class _Title extends StatelessWidget {
  const _Title(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 4),
    child: Text(
      text,
      style: const TextStyle(
        fontSize: 16,
        fontWeight: FontWeight.w600,
        color: Tokens.text,
      ),
    ),
  );
}
