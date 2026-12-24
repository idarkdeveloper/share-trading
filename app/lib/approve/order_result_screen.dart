import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import 'approve_controller.dart';
import 'order_outcome.dart';

/// What happened to the order, in plain words. An unknown outcome is never shown as failed or as placed.
class OrderResultView extends StatelessWidget {
  const OrderResultView({super.key, required this.controller});
  final ApproveController controller;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final code = strAt(c.listed, 'code');
    late final String title;
    late final Color color;
    switch (c.state) {
      case ApproveState.placed:
        title = orderWordsFor(c.order).title;
        color = switch (fillOf(c.order)) {
          Fill.full => Tokens.profit,
          Fill.open => Tokens.text,
          _ => Tokens.warning,
        };
      case ApproveState.refused:
        title = 'Not placed';
        color = Tokens.warning;
      case ApproveState.rejected:
        title = 'Offer rejected';
        color = Tokens.text;
      default:
        title = 'Unknown: checking';
        color = Tokens.warning;
    }
    final detail = c.state == ApproveState.placed
        ? orderWordsFor(c.order).detail
        : c.message;
    final waiting =
        c.state == ApproveState.unknown ||
        (c.state == ApproveState.placed &&
            strAt(c.order, 'status') == 'placed');
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Glass(
          dense: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: color,
                ),
              ),
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  modeWords(c.orderMode),
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: c.dry ? Tokens.warning : Tokens.loss,
                  ),
                ),
              ),
              if (code != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'Offer #$code',
                    style: const TextStyle(fontSize: 12, color: Tokens.muted),
                  ),
                ),
              if (detail != null && detail != title)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    detail,
                    style: const TextStyle(
                      fontSize: 14,
                      color: Tokens.text,
                      height: 1.4,
                    ),
                  ),
                ),
              if (c.hint != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    c.hint!,
                    style: const TextStyle(
                      fontSize: 14,
                      color: Tokens.muted,
                      height: 1.4,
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
              if (waiting) ...[
                const SizedBox(height: 12),
                const Text(
                  'The app will not send this order again.',
                  style: TextStyle(fontSize: 14, color: Tokens.text),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  height: Tokens.minTouch + 4,
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: c.checkStatus,
                    child: const Text('Check status'),
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
