import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../data/services.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/figure_text.dart';

/// Read-only cards for parts of the ideas feed the server made by its own rules: the morning email's market mood, screen
/// and holdings to watch, the evening email's news, the stops recorded at Groww and Claude's track record. Each shows
/// what the server sent and nothing else; none of them places, changes or cancels an order.

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/// "12 Dec" for an ISO day, or null.
String? _day(String? iso) {
  final d = DateTime.tryParse(iso ?? '');
  return d == null ? null : '${d.day} ${_months[d.month - 1]}';
}

String _from(String what, String? day) => day == null ? what : '$what · $day';

class _FeedCard extends StatelessWidget {
  const _FeedCard({
    required this.title,
    required this.icon,
    required this.children,
    this.note,
  });
  final String title;
  final IconData icon;
  final List<Widget> children;
  final String? note;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 20, color: Tokens.accentText),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  title,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          ...children,
          if (note != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                note!,
                style: const TextStyle(
                  fontSize: 12.5,
                  height: 1.4,
                  color: Tokens.muted,
                ),
              ),
            ),
        ],
      ),
    ),
  );
}

/// A label on the left and its value flush right; the label wraps, the value shrinks to fit.
Widget _line(
  String label,
  String value, {
  Color color = Tokens.text,
  String? sub,
}) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 5),
  child: LayoutBuilder(
    builder: (context, c) => Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ConstrainedBox(
          constraints: BoxConstraints(maxWidth: c.maxWidth * 0.55),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                  color: Tokens.text,
                ),
              ),
              if (sub != null)
                Text(
                  sub,
                  style: const TextStyle(
                    fontSize: 12.5,
                    height: 1.35,
                    color: Tokens.muted,
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Align(
            alignment: Alignment.centerRight,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                value,
                style: TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                  color: color,
                ),
              ),
            ),
          ),
        ),
      ],
    ),
  ),
);

Widget _body(String text) => Text(
  text,
  style: const TextStyle(fontSize: 14, height: 1.45, color: Tokens.text),
);

/// When the server really read something it keeps between reads. A read that fails keeps the last answer, which can be days
/// old, so how often it tries says nothing: only the time of this answer does.
String _readWords(BuildContext context, DateTime? at, Duration old) {
  final now = ServicesScope.maybeOf(context)?.now() ?? DateTime.now();
  if (at == null) {
    return 'The server did not say when it read this, so it may be old.';
  }
  final when = whenWords(at, now)!;
  return now.difference(at) > old ? 'Old: read $when.' : 'Read $when.';
}

/// The morning email's market mood: the regime in words, the server's own summary, and whether its rules pause new buys.
class MarketMoodCard extends StatelessWidget {
  const MarketMoodCard(this.morning, {super.key, this.live});
  final Json? morning;

  /// The mood the server reads from index prices through the day (the feed's `mood`); used in place of the email's.
  final Json? live;

  @override
  Widget build(BuildContext context) {
    final isLive = strAt(live, 'regime') != null;
    final mood = isLive ? live : mapAt(morning, 'mood');
    final regime = strAt(mood, 'regime');
    final summary = strAt(mood, 'summary');
    if (regime == null && summary == null) return const SizedBox.shrink();
    final paused = mood?['no_new_buys'] == true;
    final words = (regime ?? 'unknown').replaceAll('_', ' ');
    return _FeedCard(
      title: 'Market mood',
      icon: Icons.thermostat_rounded,
      note: isLive
          ? '${_readWords(context, timeAt(live, 'read_at'), const Duration(hours: 1))} From index prices, by the server\'s rules. Not written by a model.'
          : _from(
              'From the morning email, made by the server\'s rules, not written by a model',
              _day(strAt(morning, 'day')),
            ),
      children: [
        _line(
          'Regime',
          words[0].toUpperCase() + words.substring(1),
          color: paused ? Tokens.warning : Tokens.text,
        ),
        if (strAt(mood, 'trend') != null)
          _line('NIFTY trend', strAt(mood, 'trend')!),
        if (summary != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: _body(summary),
          ),
        if (paused)
          const Padding(
            padding: EdgeInsets.only(top: 8),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.pause_circle_outline_rounded,
                  size: 18,
                  color: Tokens.warning,
                ),
                SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'The server\'s rules pause new buys in this market.',
                    style: TextStyle(
                      fontSize: 13.5,
                      height: 1.4,
                      color: Tokens.text,
                    ),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

/// Holdings the morning email flagged, with the server's reasons.
class WatchCard extends StatelessWidget {
  const WatchCard(this.morning, {super.key, required this.onOpenStock});
  final Json? morning;
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final rows = [
      for (final r in rowsAt(morning, 'watch'))
        if (strAt(r, 'symbol') != null) r,
    ];
    if (rows.isEmpty) return const SizedBox.shrink();
    return _FeedCard(
      title: 'Holdings to watch',
      icon: Icons.visibility_outlined,
      note: _from('From the morning email', _day(strAt(morning, 'day'))),
      children: [
        for (final r in rows)
          InkWell(
            onTap: () => onOpenStock(strAt(r, 'symbol')!),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: _line(
                strAt(r, 'symbol')!,
                numAt(r, 'loss_pct') == null
                    ? ''
                    : formatSigned(
                        numAt(r, 'loss_pct')! / 100,
                        percent: true,
                      ).text,
                color: toneColor(formatSigned(numAt(r, 'loss_pct')).tone),
                sub: [
                  for (final x
                      in (r['reasons'] is List
                          ? r['reasons'] as List
                          : const []))
                    '$x',
                ].join(' · '),
              ),
            ),
          ),
      ],
    );
  }
}

/// The evening email's tagged headlines on your holdings. The tag is a word as well as a colour.
class HoldingsNewsCard extends StatelessWidget {
  const HoldingsNewsCard(this.evening, {super.key, this.live});
  final Json? evening;

  /// Today's headlines as the server last read them (the feed's `news`); used in place of the email's when it has any.
  final Json? live;

  @override
  Widget build(BuildContext context) {
    final fresh = [
      for (final r in rowsAt(live, 'items'))
        if (strAt(r, 'title') != null) r,
    ];
    final isLive = fresh.isNotEmpty;
    final rows = isLive
        ? fresh
        : [
            for (final r in rowsAt(evening, 'news'))
              if (strAt(r, 'title') != null) r,
          ];
    if (rows.isEmpty) return const SizedBox.shrink();
    return _FeedCard(
      title: 'News on your holdings',
      icon: Icons.newspaper_rounded,
      note: isLive
          ? '${_readWords(context, timeAt(live, 'read_at') ?? timeAt(live, 'as_of'), const Duration(hours: 2))} Tags are the server\'s reading of each headline.'
          : _from(
              'From the evening email. Tags are the server\'s reading of each headline',
              _day(strAt(evening, 'day')),
            ),
      children: [
        for (final r in rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        strAt(r, 'symbol') ?? '',
                        style: const TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w700,
                          color: Tokens.text,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    _Tag(strAt(r, 'sentiment')),
                  ],
                ),
                const SizedBox(height: 3),
                _body(strAt(r, 'title')!),
                if (strAt(r, 'source') != null)
                  Text(
                    [
                      strAt(r, 'source')!,
                      if ((strAt(r, 'when') ?? strAt(r, 'time_ist')) != null)
                        (strAt(r, 'when') ?? strAt(r, 'time_ist'))!,
                    ].join(' · '),
                    style: const TextStyle(fontSize: 12.5, color: Tokens.muted),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag(this.sentiment);
  final String? sentiment;

  @override
  Widget build(BuildContext context) {
    final (word, color) = switch (sentiment) {
      'positive' => ('Positive', Tokens.profit),
      'negative' => ('Negative', Tokens.loss),
      _ => ('Neutral', Tokens.muted),
    };
    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border.all(color: color.withValues(alpha: 0.6)),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1),
        child: Text(
          word,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: color,
          ),
        ),
      ),
    );
  }
}

/// The stop-losses the engine last recorded at Groww. Look only: there is nothing here to set, move or cancel one.
class StopsCard extends StatelessWidget {
  const StopsCard(this.stops, {super.key});
  final List<Json> stops;

  @override
  Widget build(BuildContext context) {
    final rows = [
      for (final r in stops)
        if (strAt(r, 'symbol') != null && numAt(r, 'trigger') != null) r,
    ];
    if (rows.isEmpty) return const SizedBox.shrink();
    return _FeedCard(
      title: 'Stops at Groww',
      icon: Icons.shield_outlined,
      note: 'As the engine last recorded them. View only: stops are set and changed by the engine, not from this app.',
      children: [
        for (final r in rows)
          _line(
            strAt(r, 'symbol')!,
            'Trigger ${formatInr(numAt(r, 'trigger')!)}',
            sub: [
              if (numAt(r, 'qty') != null) '${numAt(r, 'qty')!.toInt()} shares',
              if (strAt(r, 'status') != null) strAt(r, 'status')!.toLowerCase(),
            ].join(' · '),
          ),
      ],
    );
  }
}

/// The morning email's momentum screen: the shares its rules ranked highest. A list to read, not a recommendation.
class ScreenCard extends StatelessWidget {
  const ScreenCard(this.morning, {super.key, required this.onOpenStock});
  final Json? morning;
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final screen = mapAt(morning, 'screen');
    final rows = [
      for (final r in rowsAt(screen, 'ideas'))
        if (strAt(r, 'symbol') != null) r,
    ];
    if (screen == null) return const SizedBox.shrink();
    final universe = strAt(screen, 'universe');
    return _FeedCard(
      title: 'Screener',
      icon: Icons.filter_alt_outlined,
      note: _from(
        'The morning screen${universe == null ? '' : ' of $universe'}, ranked by momentum. A list from fixed rules, not a recommendation, and nothing here places an order',
        _day(strAt(morning, 'day')),
      ),
      children: [
        if (screen['wait'] == true)
          const Padding(
            padding: EdgeInsets.only(bottom: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.pause_circle_outline_rounded,
                  size: 18,
                  color: Tokens.warning,
                ),
                SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'The server\'s rules say wait: the market is not in a state for new positions.',
                    style: TextStyle(
                      fontSize: 13.5,
                      height: 1.4,
                      color: Tokens.text,
                    ),
                  ),
                ),
              ],
            ),
          ),
        if (rows.isEmpty)
          _body('The screen found nothing that passed its filters.'),
        for (final r in rows)
          InkWell(
            onTap: () => onOpenStock(strAt(r, 'symbol')!),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: _line(
                '${numAt(r, 'rank') == null ? '' : '${numAt(r, 'rank')!.toInt()}. '}${strAt(r, 'symbol')!}',
                numAt(r, 'price') == null ? '' : formatInr(numAt(r, 'price')!),
                sub: [
                  if (numAt(r, 'ret_6m_pct') != null)
                    '6 months ${formatSigned(numAt(r, 'ret_6m_pct')! / 100, percent: true).text}',
                  if (numAt(r, 'stop') != null)
                    'rule stop ${formatInr(numAt(r, 'stop')!)}',
                ].join(' · '),
              ),
            ),
          ),
      ],
    );
  }
}

/// How Claude's past calls did against their index fund, from the server's scorecard: one line per kind of call and
/// number of trading days, with how many calls are behind each average.
class TrackRecordCard extends StatelessWidget {
  const TrackRecordCard(this.record, {super.key});
  final Json? record;

  @override
  Widget build(BuildContext context) {
    final total = numAt(record, 'recommendations')?.toInt();
    if (record == null || total == null) return const SizedBox.shrink();
    final by = mapAt(record, 'by_action') ?? const {};
    final lines = <Widget>[];
    for (final action in by.keys) {
      final hs = mapAt(by, action) ?? const {};
      for (final h in hs.keys) {
        final n = numAt(hs[h], 'n')?.toInt();
        final mean = numAt(hs[h], 'mean_excess');
        if (n == null || mean == null) continue;
        final f = formatSigned(mean, percent: true);
        lines.add(
          _line(
            '${action[0].toUpperCase()}${action.substring(1)} calls, $h days on',
            f.text,
            color: toneColor(f.tone),
            sub: 'average of $n ${n == 1 ? 'call' : 'calls'}',
          ),
        );
      }
    }
    final pending = numAt(record, 'pending')?.toInt() ?? 0;
    return _FeedCard(
      title: 'Claude\'s track record',
      icon: Icons.fact_check_outlined,
      note:
          'Each call\'s return minus ${strAt(record, 'benchmark') ?? 'the index'} over the same days. A sell call that fell after is a good call, so a minus there is in its favour. A few calls prove little.',
      children: [
        _line(
          'Calls scored',
          '$total',
          sub: pending > 0 ? '$pending too recent to score' : null,
        ),
        if (lines.isEmpty) _body('No call is old enough to score yet.'),
        ...lines,
      ],
    );
  }
}
