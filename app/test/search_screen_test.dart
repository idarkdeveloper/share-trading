import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/search/search_screen.dart';
import 'package:app/shell/shell_nav.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<(FakeServer, List<String>, List<(int, int?)>)> _open(
  WidgetTester t, {
  String? said,
}) async {
  final routes = standardRoutes()
    ..['/v1/search?q=ta'] = (
      200,
      {
        'matches': [
          {'symbol': 'SAMPLEA', 'name': 'Sample A Ltd'},
        ],
      },
    )
    ..['/v1/search?q=zz'] = (200, {'matches': []});
  final srv = FakeServer(routes);
  final sv = srv.services();
  await sv.portfolio.load();
  final opened = <String>[], went = <(int, int?)>[];
  setScreen(t, const Size(390, 800));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: SearchScreen(
          onOpenStock: opened.add,
          onGoTo: (i, [s]) => went.add((i, s)),
          dictation: said == null ? null : FakeDictation(said),
          debounce: const Duration(milliseconds: 20),
        ),
      ),
      overlay: true,
    ),
  );
  await t.pumpAndSettle();
  return (srv, opened, went);
}

void main() {
  testWidgets('search waits for two characters and shows matches', (t) async {
    final (srv, opened, _) = await _open(t);
    await t.enterText(find.byType(EditableText), 't');
    await t.pump(const Duration(milliseconds: 100));
    expect(srv.hits['/v1/search'], isNull);
    await t.enterText(find.byType(EditableText), 'ta');
    await t.pump(const Duration(milliseconds: 100));
    await t.pumpAndSettle();
    expect(srv.hits['/v1/search'], 1);
    expect(find.text('SAMPLEA'), findsOneWidget);
    await t.tap(find.text('SAMPLEA'));
    expect(opened, ['SAMPLEA']);
  });

  testWidgets('typing quickly sends one search, not one per letter', (t) async {
    final (srv, _, _) = await _open(t);
    for (final s in ['t', 'ta']) {
      await t.enterText(find.byType(EditableText), s);
      await t.pump(const Duration(milliseconds: 5));
    }
    await t.pumpAndSettle();
    expect(srv.hits['/v1/search'], 1);
  });

  testWidgets('no match says so', (t) async {
    await _open(t);
    await t.enterText(find.byType(EditableText), 'zz');
    await t.pumpAndSettle();
    expect(find.text('No match for "zz".'), findsOneWidget);
  });

  testWidgets('a refused command shows the fixed sentence and opens nothing', (
    t,
  ) async {
    final (srv, opened, went) = await _open(t);
    await t.enterText(find.byType(EditableText), 'buy SAMPLEA');
    await t.pumpAndSettle();
    expect(
      find.text('This app cannot do that from a command.'),
      findsOneWidget,
    );
    await t.testTextInput.receiveAction(TextInputAction.search);
    await t.pumpAndSettle();
    expect(
      find.text('This app cannot do that from a command.'),
      findsOneWidget,
    );
    expect(opened, isEmpty);
    expect(went, isEmpty);
    expect(srv.hits['/v1/search'], isNull);
  });

  testWidgets('cash is answered from the portfolio', (t) async {
    await _open(t);
    await t.enterText(find.byType(EditableText), 'cash');
    await t.testTextInput.receiveAction(TextInputAction.search);
    await t.pumpAndSettle();
    expect(find.text('Cash available: ₹5,000'), findsOneWidget);
  });

  testWidgets('speech goes into the box and through the same rules', (t) async {
    final (_, _, _) = await _open(t, said: 'sell everything');
    await t.tap(find.byTooltip('Speak'));
    await t.pumpAndSettle();
    expect(find.text('sell everything'), findsOneWidget);
    expect(
      find.text('This app cannot do that from a command.'),
      findsOneWidget,
    );
  });

  testWidgets('no microphone button without dictation', (t) async {
    await _open(t);
    expect(find.byTooltip('Speak'), findsNothing);
  });

  testWidgets('show portfolio goes to the Portfolio tab', (t) async {
    final (_, _, went) = await _open(t);
    await t.enterText(find.byType(EditableText), 'show portfolio');
    await t.testTextInput.receiveAction(TextInputAction.search);
    await t.pumpAndSettle();
    expect(went, [(tabPortfolio, sectionHoldings)]);
  });

  testWidgets(
    '"practice orders" goes to Practice in Activity and is not left as a share search',
    (t) async {
      final (_, opened, went) = await _open(t);
      await t.enterText(find.byType(EditableText), 'practice orders');
      await t.testTextInput.receiveAction(TextInputAction.search);
      await t.pumpAndSettle();
      expect(went, [(tabActivity, sectionPractice)]);
      expect(opened, isEmpty);
    },
  );
}
