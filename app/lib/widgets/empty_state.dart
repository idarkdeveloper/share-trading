import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import 'on_card.dart';

class EmptyState extends StatelessWidget {
  const EmptyState(
    this.message, {
    super.key,
    this.icon = Icons.inbox_outlined,
    this.action,
    this.onAction,
  });
  final String message;
  final IconData icon;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) => Center(
    child: OnCard(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 36, color: Tokens.muted, semanticLabel: message),
          const SizedBox(height: 12),
          Text(
            message,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 14, color: Tokens.muted),
          ),
          if (action != null) ...[
            const SizedBox(height: 16),
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: Tokens.minTouch),
              child: FilledButton(onPressed: onAction, child: Text(action!)),
            ),
          ],
        ],
      ),
    ),
  );
}
