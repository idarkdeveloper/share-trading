import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/ideas/ideas_screen.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<AppServices> _open(
  WidgetTester t,
  Map<String, dynamic> ideas, {
  FeedPart part = FeedPart.claude,
}) async {
  final sv = FakeServer(standardRoutes(ideas: ideas)).services();
  setScreen(t, const Size(390, 1200));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: IdeasScreen(onOpenStock: (_) {}, part: part),
      ),
      overlay: true,
      size: const Size(390, 1200),
    ),
  );
  await sv.loadAll();
  await t.pumpAndSettle();
  return sv;
}

Map<String, dynamic> _ideas({List<Map<String, dynamic>>? recs}) => {
  ...sampleIdeas(recs: recs ?? [sampleRec()]),
  'deals': [sampleDeal()],
  'insider': [
    sampleDeal(ticker: 'SAMPLEB', type: 'insider', source: 'insider'),
  ],
  'funds': [sampleDeal(ticker: 'SAMPLEC')],
};

void main() {
  testWidgets('recommendation card keeps the five ideas apart and in order', (
    t,
  ) async {
    await _open(t, _ideas());
    final labels = [
      "Claude's call",
      'Confidence',
      'Buy filters',
      'Permission',
      'Order',
    ];
    final ys = [for (final l in labels) t.getTopLeft(find.text(l)).dy];
    for (var i = 1; i < ys.length; i++) {
      expect(ys[i], greaterThan(ys[i - 1]), reason: labels[i]);
    }
    expect(find.text('All 2 passed'), findsOneWidget);
    expect(find.text('No order made'), findsOneWidget);
  });

  testWidgets('confidence is Not supplied unless the server sends one', (
    t,
  ) async {
    await _open(t, _ideas());
    expect(find.text('Not supplied'), findsWidgets);
    await t.pumpWidget(const SizedBox());
    await _open(t, _ideas(recs: [sampleRec(confidence: 'medium')]));
    expect(find.text('medium'), findsOneWidget);
  });

  testWidgets('a failed filter is named and the card says Blocked', (t) async {
    await _open(
      t,
      _ideas(
        recs: [
          sampleRec(
            checks: [
              {'name': 'Liquidity', 'ok': false, 'text': 'Too thin to trade'},
            ],
          ),
        ],
      ),
    );
    expect(find.text('Too thin to trade'), findsOneWidget);
    expect(find.text('Blocked'), findsOneWidget);
  });

  testWidgets(
    'each part shows its own cards: deals are inputs, apart from Claude\'s calls',
    (t) async {
      await _open(t, _ideas());
      expect(find.text("Claude's call"), findsOneWidget);
      expect(find.textContaining('an input, not a recommend'), findsNothing);
      await t.pumpWidget(const SizedBox());
      await _open(t, _ideas(), part: FeedPart.smartMoney);
      expect(find.text("Claude's call"), findsNothing);
      expect(
        find.text('Disclosed deal: an input, not a recommendation'),
        findsWidgets,
      );
      double y(String s) => t.getTopLeft(find.text(s)).dy;
      expect(y('Bulk and block deals'), lessThan(y('SAMPLEA')));
      expect(y('SAMPLEA'), lessThan(y('Insider trades')));
      expect(y('Insider trades'), lessThan(y('SAMPLEB')));
      expect(y('SAMPLEB'), lessThan(y('Fund moves')));
      expect(y('Fund moves'), lessThan(y('SAMPLEC')));
    },
  );

  testWidgets(
    'the track record and the news, and their words when there is none',
    (t) async {
      await _open(t, {
        ..._ideas(),
        'track_record': {'recommendations': 3, 'by_action': {}, 'pending': 3},
      }, part: FeedPart.trackRecord);
      expect(find.text('Claude\'s track record'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
      await _open(t, {
        ..._ideas(),
        'news': {
          'items': [
            {'symbol': 'SAMPLEA', 'title': 'Wins a large order'},
          ],
        },
      }, part: FeedPart.news);
      expect(find.text('Wins a large order'), findsOneWidget);
      for (final (part, words) in [
        (FeedPart.trackRecord, 'not sent a track record'),
        (FeedPart.news, 'No news on your holdings'),
      ]) {
        await t.pumpWidget(const SizedBox());
        await _open(t, _ideas(), part: part); // a server from before them
        expect(find.textContaining(words), findsOneWidget);
        await t.pumpWidget(const SizedBox());
        await _open(t, {..._ideas(), 'error': 'OSError'}, part: part);
        expect(find.textContaining('could not be read'), findsOneWidget);
      }
    },
  );

  testWidgets('a dismissed recommendation is not shown', (t) async {
    final r = sampleRec()..['dismissed'] = true;
    await _open(t, _ideas(recs: [r]));
    expect(find.text("Claude's call"), findsNothing);
  });

  testWidgets('an empty feed says so', (t) async {
    await _open(t, {
      ...sampleIdeas(recs: []),
      'deals': [],
      'insider': [],
      'funds': [],
    });
    expect(find.text('No recommendations right now.'), findsOneWidget);
  });
}
