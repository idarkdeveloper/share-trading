import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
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
        final closed = p.data?['market_closed'] == true;
        // "Connected" is about the last read, and only when this phone has just been told how that went
        final (groww, growwColor) = switch (null) {
          _ when p.data == null => ('Not available', Tokens.warning),
          _ when !p.fromServer => (
            'Not known: the server was not reached',
            Tokens.warning,
          ),
          _ when strAt(p.data, 'error') != null => (
            'The last read failed',
            Tokens.warning,
          ),
          _ when src == 'groww' && p.data?['stale'] != true => (
            'Connected',
            Tokens.profit,
          ),
          _ when src == 'groww' => ('No recent read', Tokens.warning),
          _ when closed => ('Market closed, saved figures', Tokens.muted),
          _ => ('Using a saved copy', Tokens.warning),
        };
        final sources = rowsAt(
          mapAt(sv.system.state.data, 'health'),
          'sources',
        );
        final ok = sources.where((s) => s['status'] == 'ok').length;
        final waiting = sv.openOffers;
        final offersUnread = readProblem(sv.offers.state, 'open') != null;
        final offersOld = !sv.offers.state.fromServer;
        // one status: a dot and its name, then what it says underneath
        Widget row(String label, Color dot, String text) => Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                DecoratedBox(
                  decoration: BoxDecoration(shape: BoxShape.circle, color: dot),
                  child: const SizedBox(width: 8, height: 8),
                ),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    label,
                    style: const TextStyle(fontSize: 13, color: Tokens.muted),
                  ),
                ),
              ],
            ),
            Padding(
              padding: const EdgeInsets.only(left: 16, top: 2),
              child: Text(
                text,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: Tokens.text,
                ),
              ),
            ),
          ],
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
                const SizedBox(height: 10),
                LayoutBuilder(
                  builder: (context, c) {
                    final cells = <Widget>[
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
                        waiting > 0 || offersUnread || offersOld
                            ? Tokens.warning
                            : Tokens.muted,
                        offersUnread || (offersOld && waiting == 0)
                            ? 'Not known: could not be read'
                            : '${waiting == 0 ? 'Nothing' : (waiting == 1 ? '1 order' : '$waiting orders')}${offersOld ? ', when last read' : ''}',
                      ),
                    ];
                    final w = (c.maxWidth - 16) / 2;
                    return Wrap(
                      spacing: 16,
                      runSpacing: 12,
                      children: [
                        for (final x in cells) SizedBox(width: w, child: x),
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
