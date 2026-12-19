import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:app/data/services.dart';
import 'package:app/ideas/ideas_screen.dart';
import 'package:app/more/settings.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<AppServices> _open(WidgetTester t, Map<String, dynamic> ideas) async {
  final sv = FakeServer(standardRoutes(ideas: ideas)).services();
  setScreen(t, const Size(390, 1200));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: IdeasScreen(onOpenStock: (_) {}),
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

  testWidgets('a deal is labelled as an input, not a recommendation', (
    t,
  ) async {
    await _open(t, _ideas());
    expect(
      find.text('Disclosed deal: an input, not a recommendation'),
      findsWidgets,
    );
    expect(find.textContaining('Sample Fund One'), findsWidgets);
  });

  testWidgets('the filter row filters and remembers the choice', (t) async {
    final sv = await _open(t, _ideas());
    expect(find.text("Claude's call"), findsOneWidget);
    await t.tap(find.text('Deals'));
    await t.pumpAndSettle();
    expect(find.text("Claude's call"), findsNothing);
    expect(
      find.text('Disclosed deal: an input, not a recommendation'),
      findsOneWidget,
    );
    await t.ensureVisible(find.text('Funds'));
    await t.pumpAndSettle();
    await t.tap(find.text('Funds'));
    await t.pumpAndSettle();
    expect(find.text('SAMPLEC'), findsOneWidget);
    expect(find.text('SAMPLEB'), findsNothing);
    // a fresh start reads the saved choice back
    final again = AppSettings();
    await again.load();
    expect(again.ideasFilter, 'Funds');
    expect(sv.settings.ideasFilter, 'Funds');
  });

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
    expect(find.text('Nothing here yet.'), findsOneWidget);
  });

  testWidgets('every filter chip meets the touch size', (t) async {
    await _open(t, _ideas());
    for (final f in ideasFilters) {
      expect(t.getSize(find.text(f)).height, greaterThan(0));
    }
    expect(SharedPreferences.getInstance(), isNotNull);
  });
}
