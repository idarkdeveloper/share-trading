import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../stop/stop_sheet.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import 'approve_controller.dart';
import 'order_result_screen.dart';

/// The offer, the safety checks run again just now, and two buttons. It decides nothing: the engine re-checks everything.
class ApproveScreen extends StatefulWidget {
  const ApproveScreen({super.key, required this.offerId});
  final String offerId;
  @override
  State<ApproveScreen> createState() => _ApproveScreenState();
}

class _ApproveScreenState extends State<ApproveScreen> {
  ApproveController? _c;
  Timer? _timer;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_c == null) {
      final sv = ServicesScope.of(context);
      _c = ApproveController(
        offerId: widget.offerId,
        actions: sv.actions,
        key: sv.key,
        offers: sv.offers,
        mode: sv.mode,
        pending: sv.pending,
      );
      _c!.load();
      _timer = Timer.periodic(const Duration(seconds: 1), (_) => _c?.tick());
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _c?.dispose();
    super.dispose();
  }

  Future<void> _reject() async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        backgroundColor: Tokens.solid,
        title: const Text(
          'Reject this offer?',
          style: TextStyle(color: Tokens.text),
        ),
        content: const Text(
          'Nothing is ordered. The offer is closed.',
          style: TextStyle(color: Tokens.muted),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(d, false),
            child: const Text('Keep'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(d, true),
            child: const Text('Reject', style: TextStyle(color: Tokens.loss)),
          ),
        ],
      ),
    );
    if (yes == true) await _c!.reject();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c!;
    return Scaffold(
      backgroundColor: Tokens.ground,
      appBar: AppBar(
        backgroundColor: Tokens.solid,
        title: const Text('Order to approve'),
        actions: const [StopButton()],
      ),
      body: ListenableBuilder(
        listenable: c,
        builder: (context, _) {
          switch (c.state) {
            case ApproveState.loading:
              return const Center(child: CircularProgressIndicator());
            case ApproveState.placed:
            case ApproveState.refused:
            case ApproveState.unknown:
            case ApproveState.rejected:
              return OrderResultView(controller: c);
            default:
              return _Body(c: c, onReject: _reject);
          }
        },
      ),
    );
  }
}

/// The worst price an approval can lead to: the highest for a buy, the lowest for a sell. The server's own figure when the
/// review carries it (`limit_bound`); else worked out from its usual limits (the price may move 1% from the offer, and a
/// real order's limit is 0.5% beyond the price at that moment).
({double price, bool exact})? priceBound(
  Json? offer,
  Json? review, {
  required bool buy,
  required bool dry,
}) {
  final exact = numAt(review, 'limit_bound');
  if (exact != null && exact > 0) return (price: exact.toDouble(), exact: true);
  final ref = numAt(offer, 'ref_price');
  if (ref == null || ref <= 0) return null;
  final sign = buy ? 1 : -1;
  final p = ref * (1 + sign * 0.01) * (dry ? 1 : 1 + sign * 0.005);
  // to the paisa, away from the good side: a bound must never look better than it is
  final paise = p * 100;
  return (
    price: (buy ? (paise - 1e-6).ceil() : (paise + 1e-6).floor()) / 100,
    exact: false,
  );
}

class _Body extends StatelessWidget {
  const _Body({required this.c, required this.onReject});
  final ApproveController c;
  final VoidCallback onReject;

  String _mmss(Duration d) =>
      '${d.inMinutes.toString().padLeft(2, '0')}:${(d.inSeconds % 60).toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    final l = c.listed, r = c.review, sign = mapAt(r, 'sign');
    final side = (strAt(sign, 'side') ?? strAt(l, 'side') ?? '?'),
        symbol = strAt(sign, 'symbol') ?? strAt(l, 'symbol') ?? 'Unknown';
    final qty = numAt(sign, 'qty') ?? numAt(l, 'qty');
    final est = numAt(l, 'est_value');
    final cash = numAt(r, 'cash'),
        remaining = numAt(sv.offers.state.data, 'remaining');
    final buy = side.toLowerCase() == 'buy';
    final cashAfter = (cash != null && est != null)
        ? (buy ? cash - est : cash + est)
        : null;
    final budgetAfter = (remaining != null && est != null)
        ? (buy ? remaining - est : remaining)
        : null;
    final expired = c.state == ApproveState.expired;
    final checks = rowsAt(r, 'checks');
    final dry = c.dry;
    final bound = priceBound(l, r, buy: buy, dry: dry);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Glass(
          dense: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Order to approve',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: Tokens.text,
                      ),
                    ),
                  ),
                  Text(
                    '#${strAt(l, 'code') ?? '----'}',
                    style: const TextStyle(fontSize: 16, color: Tokens.muted),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                dry
                    ? 'Dry run: this goes to the practice account.'
                    : 'Real money',
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: dry ? Tokens.warning : Tokens.loss,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                expired
                    ? 'This offer has expired'
                    : (c.timeLeft == null
                          ? 'Expiry not known'
                          : 'Expires in ${_mmss(c.timeLeft!)}'),
                style: TextStyle(
                  fontSize: 12,
                  color: expired ? Tokens.loss : Tokens.muted,
                ),
              ),
              const Divider(color: Tokens.edge, height: 24),
              _row('Side', side.toUpperCase()),
              _row('Share', symbol),
              _row('Quantity', qty == null ? notAvailable : '${qty.round()}'),
              _row('Price in the offer', formatInr(numAt(l, 'ref_price'))),
              _row(
                'Price now',
                '${formatInr(numAt(r, 'price'))}  (${formatIst(c.reviewedAt, DateTime.now())})',
              ),
              if (bound != null)
                _row(
                  buy ? 'Highest possible price' : 'Lowest possible price',
                  bound.exact
                      ? formatInr(bound.price)
                      : 'about ${formatInr(bound.price)}',
                ),
              _row('Order value', formatInr(est)),
              // the server's own sentence, shown as sent: no cost is worked out here
              if ((strAt(l, 'cost') ?? '').trim().isNotEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Text(
                    strAt(l, 'cost')!.trim(),
                    style: const TextStyle(
                      fontSize: 12,
                      color: Tokens.muted,
                      height: 1.4,
                    ),
                  ),
                ),
              _row('Cash after', formatInr(cashAfter)),
              _row('Budget left after', formatInr(budgetAfter)),
              const SizedBox(height: 6),
              Text(
                dry
                    ? 'The offer\'s price is not a limit. A practice order fills at the price when you approve, which must be within 1% of the offer.'
                    : 'The offer\'s price is not the limit sent. The server sets the limit when you approve: a little ${buy ? 'above' : 'below'} the price at that moment, which must be within 1% of the offer.${bound == null || bound.exact ? '' : ' The figure above uses the usual 0.5% margin; the server\'s own setting decides.'}',
                style: const TextStyle(
                  fontSize: 12,
                  color: Tokens.muted,
                  height: 1.4,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Glass(
          dense: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Safety checks, run again just now',
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                  color: Tokens.text,
                ),
              ),
              const SizedBox(height: 8),
              if (checks.isEmpty)
                const Text(
                  'No checks were returned.',
                  style: TextStyle(fontSize: 14, color: Tokens.warning),
                ),
              for (final k in checks)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Semantics(
                        container: true,
                        label: k['ok'] == true ? 'Passed' : 'Failed',
                        child: Icon(
                          k['ok'] == true
                              ? Icons.check_circle_rounded
                              : Icons.cancel_rounded,
                          size: 20,
                          color: k['ok'] == true ? Tokens.profit : Tokens.loss,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          strAt(k, 'text') ?? strAt(k, 'name') ?? 'Check',
                          style: const TextStyle(
                            fontSize: 14,
                            color: Tokens.text,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Glass(
          dense: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Why Claude suggests it',
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                  color: Tokens.text,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                strAt(l, 'headline') ?? 'Not supplied',
                style: const TextStyle(
                  fontSize: 14,
                  color: Tokens.text,
                  height: 1.4,
                ),
              ),
              const SizedBox(height: 6),
              const Text(
                'A suggestion is not permission: the checks above decide.',
                style: TextStyle(fontSize: 12, color: Tokens.muted),
              ),
            ],
          ),
        ),
        if (c.message != null)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Text(
              c.message!,
              style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: Tokens.warning,
              ),
            ),
          ),
        if (c.canReviewAgain)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: SizedBox(
              height: Tokens.minTouch + 4,
              width: double.infinity,
              child: OutlinedButton(
                onPressed: c.load,
                child: const Text('Review again'),
              ),
            ),
          ),
        const SizedBox(height: 16),
        Row(
          children: [
            Expanded(
              child: SizedBox(
                height: Tokens.minTouch + 8,
                child: OutlinedButton(
                  onPressed: onReject,
                  child: const Text('Reject'),
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              flex: 2,
              child: SizedBox(
                height: Tokens.minTouch + 8,
                child: FilledButton(
                  onPressed: c.canPlace ? c.approve : null,
                  child: Text(
                    dry ? 'Place practice order' : 'Place real order',
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Text(
          dry
              ? 'Asks for your fingerprint. Goes to the practice account.'
              : buy
              ? 'Asks for your fingerprint. Sent to Groww as a day limit order, cancelled if unfilled after 2 minutes.'
              : 'Asks for your fingerprint. Sent to Groww as a day limit order. An unfilled sell is not cancelled: it stays open until the market closes.',
          style: const TextStyle(fontSize: 12, color: Tokens.muted),
        ),
        const SizedBox(height: 32),
      ],
    );
  }

  Widget _row(String label, String value) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 3),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 130,
          child: Text(
            label,
            style: const TextStyle(fontSize: 12, color: Tokens.muted),
          ),
        ),
        Expanded(
          child: Text(
            value,
            style: const TextStyle(fontSize: 14, color: Tokens.text),
          ),
        ),
      ],
    ),
  );
}
