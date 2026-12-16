import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../stop/stop_sheet.dart';
import '../theme/tokens.dart';
import 'holding_card.dart';

class HoldingsPage extends StatelessWidget {
  const HoldingsPage({
    super.key,
    required this.holdings,
    required this.onOpenStock,
  });
  final List<Json> holdings;
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Tokens.ground,
    appBar: AppBar(
      backgroundColor: Tokens.solid,
      title: Text('Holdings (${holdings.length})'),
      actions: const [StopButton()],
    ),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        for (final h in holdings)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: HoldingCard(
              h,
              onTap: strAt(h, 'symbol') == null
                  ? null
                  : () => onOpenStock(strAt(h, 'symbol')!),
            ),
          ),
      ],
    ),
  );
}
