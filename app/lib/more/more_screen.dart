import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../pairing/pairing_screen.dart' show PhoneCode;
import '../replay/replay_screen.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/empty_state.dart';
import '../widgets/mode_badge.dart';
import '../widgets/status_pill.dart';
import '../widgets/store_view.dart';
import '../watchlist/watchlist_screen.dart';
import 'app_update.dart';
import 'settings.dart';

/// Data health (failing first), the Groww login count, orders, the kill-switch state in words, and the app's settings.
/// There is no control here that can stop, release or change anything on the server.
class MoreScreen extends StatelessWidget {
  const MoreScreen({
    super.key,
    required this.deviceName,
    required this.serverHost,
    required this.onUnpair,
    this.onOpenStock,
    this.phoneCode,
  });

  /// This phone's own code, for `app-device confirm` on the server; null when it has no key.
  final String? phoneCode;

  /// Opens a share's page from the watchlist; null leaves its rows inert.
  final void Function(String symbol)? onOpenStock;
  final String deviceName;
  final String serverHost;
  final Future<void> Function() onUnpair;

  static const _order = {'failing': 0, 'late': 1, 'ok': 2, 'off': 3};

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return RefreshIndicator(
      onRefresh: () => Future.wait([
        sv.system.refresh(),
        sv.mode.refresh(),
        ?sv.update?.check(),
      ]),
      child: ListenableBuilder(
        listenable: Listenable.merge([
          sv.system,
          sv.settings,
          sv.mode,
          sv.update,
        ]),
        builder: (context, _) {
          final s = sv.system.state, d = s.data, health = mapAt(d, 'health');
          final sources = rowsAt(health, 'sources').toList()
            ..sort(
              (a, b) => (_order[strAt(a, 'status')] ?? 4).compareTo(
                _order[strAt(b, 'status')] ?? 4,
              ),
            );
          final logins = mapAt(mapAt(health, 'groww'), 'logins');
          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
            children: [
              if (s.loading) const LinearProgressIndicator(minHeight: 2),
              screenTitle('More'),
              freshnessChip(s),
              const SizedBox(height: 8),
              _killSwitch(sv),
              if (sv.update?.available ?? false) ...[
                const SizedBox(height: 12),
                UpdateCard(sv.update!),
              ],
              const SizedBox(height: 12),
              if (d == null)
                EmptyState(emptyText(s), icon: Icons.more_horiz_rounded)
              else ...[
                _card(
                  'Groww logins today',
                  logins == null
                      ? 'Not available'
                      : '${numAt(logins, 'sent') ?? notAvailable} of ${numAt(logins, 'limit') ?? notAvailable} token requests used',
                ),
                const SizedBox(height: 12),
                _sources(sources, unread: health == null),
                const SizedBox(height: 12),
                _orders(rowsAt(d, 'orders'), unread: d['orders'] is! List),
              ],
              const SizedBox(height: 12),
              _tools(context),
              if (phoneCode != null) ...[
                const SizedBox(height: 12),
                Glass(
                  child: PhoneCode(name: deviceName, fingerprint: phoneCode!),
                ),
              ],
              const SizedBox(height: 12),
              _settings(context, sv),
              if (sv.update != null && !sv.update!.available) ...[
                const SizedBox(height: 12),
                UpdateCard(sv.update!),
              ],
              const SizedBox(height: dockClearance),
            ],
          );
        },
      ),
    );
  }

  /// "Not stopped" is said only when the server said so just now, in the mode it decides orders by. Anything that says
  /// stopped wins, however old, and anything else is "not known".
  Widget _killSwitch(AppServices sv) {
    final m = sv.mode.state, badge = strAt(m.data, 'badge');
    final halt = mapAt(mapAt(sv.system.state.data, 'health'), 'halt');
    if (badge == 'stopped' || halt != null) {
      final doubt = modeDoubt(m, sv.now());
      return _card(
        'Kill switch',
        '${strAt(halt, 'text') ?? (badge == 'stopped' ? strAt(m.data, 'text') : null) ?? 'Trading is stopped. Only the server can undo this.'}${doubt == null ? '' : '\n$doubt.'}',
        pill: const StatusPill('STOPPED', color: Tokens.loss),
      );
    }
    final known = badge != null && badge != 'unknown';
    return known && m.confirmedAt(sv.now())
        ? _card('Kill switch', 'Trading is not stopped.')
        : _card(
            'Kill switch',
            'Not known: the server has not said just now whether trading is stopped. Pull down to ask again.',
            pill: const StatusPill('NOT KNOWN', color: Tokens.warning),
          );
  }

  /// The watchlist and the replays, each a page of its own.
  Widget _tools(BuildContext context) {
    Widget row(IconData icon, String title, String sub, Widget page) => InkWell(
      onTap: () =>
          Navigator.of(context)
              .push(MaterialPageRoute<void>(builder: (_) => page)),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Row(
          children: [
            Icon(icon, color: Tokens.accentText),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: Tokens.text,
                    ),
                  ),
                  Text(
                    sub,
                    style: const TextStyle(
                      fontSize: 13,
                      height: 1.35,
                      color: Tokens.muted,
                    ),
                  ),
                ],
              ),
            ),
            const Icon(Icons.chevron_right_rounded, color: Tokens.muted),
          ],
        ),
      ),
    );
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Tools',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
              color: Tokens.text,
            ),
          ),
          const SizedBox(height: 4),
          row(
            Icons.bookmark_border_rounded,
            'Watchlist',
            'The shares you starred, with today\'s move',
            WatchlistScreen(onOpenStock: onOpenStock ?? (_) {}),
          ),
          row(
            Icons.history_rounded,
            'Replays',
            'Look at the replays saved on the server',
            const ReplayScreen(),
          ),
        ],
      ),
    );
  }

  Widget _card(String title, String body, {Widget? pill}) => Glass(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                title,
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                  color: Tokens.text,
                ),
              ),
            ),
            ?pill,
          ],
        ),
        const SizedBox(height: 6),
        Text(
          body,
          style: const TextStyle(fontSize: 14, color: Tokens.text, height: 1.4),
        ),
      ],
    ),
  );

  Widget _sources(List<Json> rows, {bool unread = false}) => Glass(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Data health',
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w600,
            color: Tokens.text,
          ),
        ),
        const SizedBox(height: 6),
        if (rows.isEmpty)
          Text(
            unread
                ? 'The data health could not be read.'
                : 'No sources listed.',
            style: const TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        for (final r in rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        strAt(r, 'name') ?? 'Source',
                        style: const TextStyle(
                          fontSize: 14,
                          color: Tokens.text,
                        ),
                      ),
                      if (strAt(r, 'error') != null)
                        Text(
                          strAt(r, 'error')!,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 12,
                            color: Tokens.loss,
                          ),
                        ),
                    ],
                  ),
                ),
                StatusPill(
                  strAt(r, 'status_text') ?? strAt(r, 'status') ?? '?',
                  color: switch (strAt(r, 'status')) {
                    'failing' => Tokens.loss,
                    'late' => Tokens.warning,
                    'ok' => Tokens.profit,
                    _ => Tokens.muted,
                  },
                ),
              ],
            ),
          ),
      ],
    ),
  );

  Widget _orders(List<Json> rows, {bool unread = false}) => Glass(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Order history',
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w600,
            color: Tokens.text,
          ),
        ),
        const SizedBox(height: 6),
        if (rows.isEmpty)
          Text(
            unread ? 'The orders could not be read.' : 'No orders yet.',
            style: const TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        for (final o in rows.take(10))
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Text(
              '${(strAt(o, 'side') ?? '?').toUpperCase()} ${strAt(o, 'symbol') ?? 'Unknown'} ×${numAt(o, 'qty') ?? '?'}${o['live'] == true ? '' : '  (practice)'}  ·  ${strAt(o, 'status') ?? 'status not known'}',
              style: const TextStyle(fontSize: 14, color: Tokens.text),
            ),
          ),
      ],
    ),
  );

  Widget _settings(BuildContext context, AppServices sv) {
    final st = sv.settings;
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'This app',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
              color: Tokens.text,
            ),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              const Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Reduce effects',
                      style: TextStyle(fontSize: 14, color: Tokens.text),
                    ),
                    Text(
                      'Solid panels instead of glass',
                      style: TextStyle(fontSize: 12, color: Tokens.muted),
                    ),
                  ],
                ),
              ),
              Semantics(
                label: 'Reduce effects',
                child: Switch(
                  value: st.reduceEffects,
                  onChanged: st.setReduceEffects,
                ),
              ),
            ],
          ),
          const Text(
            'Lock after',
            style: TextStyle(fontSize: 14, color: Tokens.text),
          ),
          const SizedBox(height: 4),
          Wrap(
            spacing: 8,
            children: [
              for (final m in lockChoices)
                Semantics(
                  button: true,
                  selected: m == st.lockMinutes,
                  label: 'Lock after $m minutes',
                  child: ExcludeSemantics(
                    child: InkWell(
                      borderRadius: BorderRadius.circular(999),
                      onTap: () => st.setLockMinutes(m),
                      child: Container(
                        constraints: const BoxConstraints(
                          minHeight: Tokens.minTouch,
                          minWidth: Tokens.minTouch,
                        ),
                        alignment: Alignment.center,
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        decoration: BoxDecoration(
                          color: m == st.lockMinutes
                              ? Tokens.action
                              : Colors.transparent,
                          border: Border.all(
                            color: m == st.lockMinutes
                                ? Tokens.action
                                : Tokens.edge,
                          ),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          '$m min',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: m == st.lockMinutes
                                ? Tokens.onAction
                                : Tokens.text,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            'Paired with $serverHost as "$deviceName".',
            style: const TextStyle(fontSize: 12, color: Tokens.muted),
          ),
          const SizedBox(height: 4),
          TextButton(
            style: TextButton.styleFrom(
              minimumSize: const Size(Tokens.minTouch, Tokens.minTouch),
              alignment: Alignment.centerLeft,
            ),
            onPressed: () async {
              final yes = await showDialog<bool>(
                context: context,
                builder: (c) => AlertDialog(
                  backgroundColor: Tokens.solid,
                  title: const Text(
                    'Unpair this phone?',
                    style: TextStyle(color: Tokens.text),
                  ),
                  content: const Text(
                    'This phone forgets the server, its key and every saved figure. You will need a new pairing code.',
                    style: TextStyle(color: Tokens.muted),
                  ),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(c, false),
                      child: const Text('Keep'),
                    ),
                    TextButton(
                      onPressed: () => Navigator.pop(c, true),
                      child: const Text(
                        'Unpair',
                        style: TextStyle(color: Tokens.loss),
                      ),
                    ),
                  ],
                ),
              );
              if (yes == true) await onUnpair();
            },
            child: const Text(
              'Unpair this phone',
              style: TextStyle(color: Tokens.loss),
            ),
          ),
        ],
      ),
    );
  }
}
