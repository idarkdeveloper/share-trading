import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/status_pill.dart';

const notSupplied = 'Not supplied';

String orderWords(String? state) => switch (state) {
  null => 'No order made',
  'open' || 'pending' || 'waiting' => 'Waiting for you',
  'filled' => 'Filled',
  'approved' || 'placed' => 'Placed',
  'rejected' => 'Rejected',
  'expired' => 'Expired',
  'failed' || 'refused' => 'Did not go through',
  final other => '${other[0].toUpperCase()}${other.substring(1)}',
};

/// Claude's call kept apart from the checks and from what happened to the order: labelled lines, always in this order.
class RecommendationCard extends StatelessWidget {
  const RecommendationCard(this.rec, {super.key, this.onTap, this.now});
  final DateTime? now;
  final Json rec;
  final VoidCallback? onTap;

  List<Json> get _checks => rowsAt(rec, 'checks');

  String get _filters {
    final rows = _checks
        .where(
          (c) => !(strAt(c, 'name') ?? '').toLowerCase().contains('permission'),
        )
        .toList();
    if (rows.isEmpty) return notSupplied;
    final failed = rows.where((c) => c['ok'] != true).toList();
    if (failed.isEmpty) return 'All ${rows.length} passed';
    return failed
        .map((c) => strAt(c, 'text') ?? strAt(c, 'name') ?? 'A check failed')
        .join('; ');
  }

  String get _permission {
    final p = _checks
        .where(
          (c) => (strAt(c, 'name') ?? '').toLowerCase().contains('permission'),
        )
        .toList();
    return p.isEmpty
        ? notSupplied
        : (strAt(p.first, 'text') ??
              (p.first['ok'] == true ? 'Allowed' : 'Not allowed'));
  }

  @override
  Widget build(BuildContext context) {
    final symbol = strAt(rec, 'symbol') ?? 'Unknown';
    final action = (strAt(rec, 'action') ?? 'no call');
    final failed = _checks.any((c) => c['ok'] != true);
    return InkWell(
      borderRadius: BorderRadius.circular(Tokens.radius),
      onTap: onTap,
      child: Glass(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    symbol,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                      color: Tokens.text,
                    ),
                  ),
                ),
                // no checks is not a pass: green is only for checks that ran and all passed
                _checks.isEmpty
                    ? const StatusPill('Not checked', color: Tokens.muted)
                    : StatusPill(
                        failed ? 'Blocked' : 'Allowed',
                        color: failed ? Tokens.warning : Tokens.profit,
                      ),
              ],
            ),
            const SizedBox(height: 8),
            _row(
              "Claude's call",
              '${action.toUpperCase()}${strAt(rec, 'summary') == null ? '' : ' — ${strAt(rec, 'summary')}'}',
            ),
            _row('Date', callMade(strAt(rec, 'at'), now ?? DateTime.now())),
            _row('Confidence', strAt(rec, 'confidence') ?? notSupplied),
            _row('Buy filters', _filters),
            _row('Permission', _permission),
            _row('Order', orderWords(strAt(rec, 'order_state'))),
          ],
        ),
      ),
    );
  }

  Widget _row(String label, String value) => Padding(
    padding: const EdgeInsets.only(top: 6),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 92,
          child: Text(
            label,
            style: const TextStyle(fontSize: 12, color: Tokens.muted),
          ),
        ),
        Expanded(
          child: Text(
            value,
            style: const TextStyle(
              fontSize: 14,
              color: Tokens.text,
              height: 1.3,
            ),
          ),
        ),
      ],
    ),
  );
}

/// A disclosed deal, an insider trade or a fund move. Always labelled as an input, never as advice.
class DealCard extends StatelessWidget {
  const DealCard(this.deal, {super.key, this.onTap});
  final Json deal;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final who = (deal['who'] is List)
        ? (deal['who'] as List).whereType<String>().join(', ')
        : '';
    return InkWell(
      borderRadius: BorderRadius.circular(Tokens.radius),
      onTap: onTap,
      child: Glass(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Disclosed deal: an input, not a recommendation',
              style: TextStyle(fontSize: 12, color: Tokens.warning),
            ),
            const SizedBox(height: 6),
            Text(
              strAt(deal, 'ticker') ?? 'Unknown',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w600,
                color: Tokens.text,
              ),
            ),
            Text(
              '${strAt(deal, 'investor') ?? 'Unknown investor'} · ${strAt(deal, 'transaction') ?? 'trade'}',
              style: const TextStyle(fontSize: 14, color: Tokens.text),
            ),
            Text(
              '${strAt(deal, 'size') ?? notAvailable} · traded ${strAt(deal, 'transaction_date') ?? 'date not known'}, reported ${strAt(deal, 'report_date') ?? 'date not known'}',
              style: const TextStyle(fontSize: 12, color: Tokens.muted),
            ),
            if (who.isNotEmpty)
              Text(
                'You follow: $who',
                style: const TextStyle(fontSize: 12, color: Tokens.muted),
              ),
          ],
        ),
      ),
    );
  }
}
