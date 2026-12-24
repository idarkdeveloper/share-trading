import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../home/feed_cards.dart';
import '../shell/app_shell.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/empty_state.dart';
import '../widgets/store_view.dart';
import 'recommendation_card.dart';

/// The parts of the ideas feed that are pages of their own.
enum FeedPart { claude, smartMoney, trackRecord, news }

/// One part of the ideas feed: Claude's recommendations, the disclosed deals (insider trades and fund moves with them),
/// how Claude's past calls did, or the news on your holdings.
class IdeasScreen extends StatelessWidget {
  const IdeasScreen({
    super.key,
    required this.onOpenStock,
    this.part = FeedPart.claude,
  });
  final FeedPart part;
  final void Function(String symbol) onOpenStock;

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    return RefreshIndicator(
      onRefresh: () => sv.ideas.refresh(),
      child: ListenableBuilder(
        listenable: sv.ideas,
        builder: (context, _) {
          final s = sv.ideas.state, d = s.data;
          final recs = rowsAt(
            d,
            'recommendations',
          ).where((r) => r['dismissed'] != true).toList();
          List<Widget> deals(String title, String key) => [
            for (final (i, x) in rowsAt(d, key).indexed) ...[
              if (i == 0) _heading(title),
              DealCard(
                x,
                onTap: strAt(x, 'ticker') == null
                    ? null
                    : () => onOpenStock(strAt(x, 'ticker')!),
              ),
            ],
          ];
          final news = mapAt(d, 'news'),
              evening = mapAt(mapAt(d, 'brief'), 'evening');
          final cards = switch (part) {
            FeedPart.claude => [
              for (final r in recs)
                RecommendationCard(
                  r,
                  now: sv.now(),
                  onTap: strAt(r, 'symbol') == null
                      ? null
                      : () => onOpenStock(strAt(r, 'symbol')!),
                ),
            ],
            FeedPart.smartMoney => [
              ...deals('Bulk and block deals', 'deals'),
              ...deals('Insider trades', 'insider'),
              ...deals('Fund moves', 'funds'),
            ],
            FeedPart.trackRecord => [
              if (numAt(mapAt(d, 'track_record'), 'recommendations') != null)
                TrackRecordCard(mapAt(d, 'track_record')),
            ],
            FeedPart.news => [
              if ([
                ...rowsAt(news, 'items'),
                ...rowsAt(evening, 'news'),
              ].any((r) => strAt(r, 'title') != null))
                HoldingsNewsCard(evening, live: news),
            ],
          };
          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
            children: [
              if (s.loading) const LinearProgressIndicator(minHeight: 2),
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: freshnessChip(s),
              ),
              const SizedBox(height: 8),
              if (d == null)
                EmptyState(emptyText(s), icon: Icons.auto_awesome_outlined)
              else if (cards.isEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 32),
                  child: EmptyState(
                    _problem(s) == null
                        ? _none
                        : 'This could not be read: ${_problem(s)}.',
                    icon: Icons.auto_awesome_outlined,
                  ),
                )
              else
                for (final c in cards)
                  Padding(padding: const EdgeInsets.only(bottom: 12), child: c),
              const SizedBox(height: dockClearance),
            ],
          );
        },
      ),
    );
  }

  /// Why this part is missing, or null. A server from before the track record or the news leaves them out: not a failed read.
  String? _problem(ViewState s) =>
      (part == FeedPart.trackRecord || part == FeedPart.news) &&
          strAt(s.data, 'error') == null
      ? null
      : readProblem(s, _key);

  /// Where this part sits in the feed, for the server's own note of what it could not read.
  String get _key => switch (part) {
    FeedPart.claude => 'recommendations',
    FeedPart.smartMoney => 'deals',
    FeedPart.trackRecord => 'track_record',
    FeedPart.news => 'news',
  };

  String get _none => switch (part) {
    FeedPart.claude => 'No recommendations right now.',
    FeedPart.smartMoney => 'No disclosed deals to show.',
    FeedPart.trackRecord => 'The server has not sent a track record yet.',
    FeedPart.news => 'No news on your holdings to show.',
  };
}

Widget _heading(String s) => Padding(
  padding: const EdgeInsets.only(top: 8),
  child: Text(
    s,
    style: const TextStyle(
      fontSize: 16,
      fontWeight: FontWeight.w600,
      color: Tokens.text,
    ),
  ),
);
