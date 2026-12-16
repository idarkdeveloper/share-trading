import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import 'approve_controller.dart';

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
        title = 'Order placed';
        color = Tokens.profit;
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
    final filled = c.listed?['filled'] == true;
    final detail = c.state == ApproveState.placed
        ? (c.message ?? (filled ? 'Filled' : 'Waiting to fill'))
        : c.message;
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
              if (c.state == ApproveState.unknown) ...[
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
