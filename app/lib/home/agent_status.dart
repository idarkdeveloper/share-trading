import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/mode_badge.dart';

/// A compact look at what the server side is doing, from what it already tells the phone: the trading mode (in its own
/// words), whether the figures come straight from Groww, how many data sources are healthy, and what is waiting for you.
/// Every status is a dot plus words. A row with no data behind it is left out, not guessed.
class AgentStatusCard extends StatelessWidget {
  const AgentStatusCard({super.key});

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return ListenableBuilder(
      listenable: Listenable.merge([
        sv.mode,
        sv.portfolio,
        sv.offers,
        sv.system,
      ]),
      builder: (context, _) {
        final m = sv.mode.state.data;
        final badge = strAt(m, 'badge') ?? 'unknown';
        final modeText = strAt(m, 'text') ?? 'Mode not known';
        final p = sv.portfolio.state;
        final src = strAt(p.data, 'source');
        final (groww, growwColor) = p.data == null
            ? ('Not available', Tokens.warning)
            : (src == 'groww'
                  ? ('Connected', Tokens.profit)
                  : ('Using a saved copy', Tokens.warning));
        final sources = rowsAt(
          mapAt(sv.system.state.data, 'health'),
          'sources',
        );
        final ok = sources.where((s) => s['status'] == 'ok').length;
        final waiting = sv.openOffers;
        Widget row(String label, Color dot, String text) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // the label keeps its own width; the value takes the rest and may wrap
              Text(
                label,
                style: const TextStyle(fontSize: 14, color: Tokens.muted),
              ),
              const SizedBox(width: 12),
              Expanded(
                // the dot is part of the text, so it stays beside the words even when they wrap
                child: Text.rich(
                  TextSpan(
                    children: [
                      WidgetSpan(
                        alignment: PlaceholderAlignment.middle,
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: dot,
                          ),
                          child: const SizedBox(width: 8, height: 8),
                        ),
                      ),
                      TextSpan(text: '  $text'),
                    ],
                  ),
                  textAlign: TextAlign.right,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: Tokens.text,
                  ),
                ),
              ),
            ],
          ),
        );
        return Padding(
          padding: const EdgeInsets.only(top: 20),
          child: Glass(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Trading agent',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
                const SizedBox(height: 4),
                row(
                  'Trading mode',
                  ModeBadge.colorFor(badge),
                  badge == 'stopped' ? 'STOPPED' : modeText,
                ),
                row('Groww connection', growwColor, groww),
                if (sources.isNotEmpty)
                  row(
                    'Data sources',
                    ok == sources.length ? Tokens.profit : Tokens.warning,
                    '$ok of ${sources.length} healthy',
                  ),
                row(
                  'Waiting for you',
                  waiting > 0 ? Tokens.warning : Tokens.muted,
                  waiting == 0
                      ? 'Nothing'
                      : (waiting == 1 ? '1 order' : '$waiting orders'),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
