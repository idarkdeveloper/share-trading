import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../stop/stop_sheet.dart';
import '../theme/tokens.dart';

/// Stage 3 only looks. The order itself is approved from Telegram until the next update.
class WaitingOrderPage extends StatelessWidget {
  const WaitingOrderPage({super.key, required this.offers});
  final List<Json> offers;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Tokens.ground,
    appBar: AppBar(
      backgroundColor: Tokens.solid,
      title: const Text('Waiting order'),
      actions: const [StopButton()],
    ),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Glass(
          dense: true,
          child: Text(
            'Approving from the phone arrives in the next update. Use Telegram for now.',
            style: TextStyle(fontSize: 14, color: Tokens.text, height: 1.4),
          ),
        ),
        const SizedBox(height: 12),
        for (final o in offers)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Glass(
              dense: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${(strAt(o, 'side') ?? '?').toUpperCase()} ${strAt(o, 'symbol') ?? 'Unknown'}  ·  #${strAt(o, 'code') ?? '----'}',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                      color: Tokens.text,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Quantity ${numAt(o, 'qty') ?? notAvailable}  ·  about ${formatInr(numAt(o, 'est_value'))}',
                    style: const TextStyle(fontSize: 14, color: Tokens.muted),
                  ),
                  if (strAt(o, 'mode') == 'dry')
                    const Text(
                      'Practice order: no real money.',
                      style: TextStyle(fontSize: 12, color: Tokens.warning),
                    ),
                ],
              ),
            ),
          ),
      ],
    ),
  );
}
