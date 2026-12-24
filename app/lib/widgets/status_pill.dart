import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// A status with its word. Never colour alone.
class StatusPill extends StatelessWidget {
  const StatusPill(this.label, {super.key, this.color = Tokens.muted});
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(Tokens.radius),
      border: Border.all(color: color.withAlpha(140)),
    ),
    child: Text(
      label,
      style: TextStyle(fontSize: 12, color: color, fontWeight: FontWeight.w600),
    ),
  );
}
