import 'package:material_ui/material_ui.dart';

import '../theme/format.dart';
import '../theme/tokens.dart';

enum Freshness { fresh, stale, unavailable, unknown }

/// One of four states, in words. Colour is never the only signal.
class FreshnessLine extends StatelessWidget {
  const FreshnessLine({
    super.key,
    required this.state,
    this.asOf,
    this.why,
    this.now,
  });
  final Freshness state;
  final DateTime? asOf;
  final String? why;
  final DateTime? now;

  String get words {
    final when = formatIst(asOf, now ?? DateTime.now());
    final tail = (why == null || why!.isEmpty) ? '' : ' · $why';
    switch (state) {
      case Freshness.fresh:
        return 'Fresh · as of $when';
      case Freshness.stale:
        return 'Stale · from $when$tail';
      case Freshness.unavailable:
        return 'Unavailable$tail';
      case Freshness.unknown:
        return 'Time not verified';
    }
  }

  @override
  Widget build(BuildContext context) {
    final color = state == Freshness.fresh ? Tokens.muted : Tokens.warning;
    return Text(words, style: TextStyle(fontSize: 12, color: color));
  }
}
