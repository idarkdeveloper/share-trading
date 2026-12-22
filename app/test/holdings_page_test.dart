import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/home/holdings_page.dart';
import 'package:app/stop/stop_sheet.dart';
import 'package:app/widgets/entrance.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<List<String>> _open(
  WidgetTester t,
  List<Map<String, dynamic>> holdings, {
  Size size = const Size(390, 900),
  bool reduceEffects = false,
  bool settle = true,
}) async {
  final opened = <String>[];
  final sv = FakeServer(standardRoutes()).services();
  setScreen(t, size);
  await t.pumpWidget(
    wrap(
      HoldingsPage(holdings: holdings, onOpenStock: opened.add),
      services: sv,
      overlay: true,
      size: size,
      reduceEffects: reduceEffects,
    ),
  );
  if (settle) await t.pumpAndSettle();
  return opened;
}

Map<String, dynamic> _h(String s, {num? value, num? pct, List<num>? trend}) =>
    sampleHolding(s, value: value, trend: trend)..['day_change_pct'] = pct;

double _y(WidgetTester t, String text) => t.getTopLeft(find.text(text)).dy;

void main() {
  testWidgets('shows the title, the summary and a row for every holding', (
    t,
  ) async {
    await _open(t, [
      _h('AAA', value: 3000, pct: 0.02),
      _h('BBB', value: 1000, pct: -0.01),
      _h('CCC', value: null, pct: null),
    ]);
    expect(find.text('Holdings (3)'), findsOneWidget);
    expect(find.text('Value of holdings'), findsOneWidget);
    expect(
      find.text('₹4,000'),
      findsOneWidget,
    ); // CCC has no value: left out, not counted as 0
    expect(
      find.text('Adds up 2 of 3 holdings; the rest have no value yet.'),
      findsOneWidget,
    );
    for (final s in ['AAA', 'BBB', 'CCC']) {
      expect(find.text(s), findsOneWidget);
    }
    // one up (AAA), one down (BBB); CCC has no change figure so it is in neither count
    Finder text(String s) => find.byWidgetPredicate(
      (w) => w is Text && (w.data ?? w.textSpan?.toPlainText() ?? '') == s,
    );
    expect(text('▲ 1 up'), findsOneWidget);
    expect(text('▼ 1 down'), findsOneWidget);
    expect(find.text('75.0%'), findsOneWidget); // AAA: 3000 of 4000
    expect(t.takeException(), isNull);
  });

  testWidgets('the Stop control is still on the page', (t) async {
    await _open(t, [_h('AAA', value: 1, pct: 0.01)]);
    expect(find.byType(StopButton), findsOneWidget);
  });

  testWidgets('the sort chips reorder the rows and say which is chosen', (
    t,
  ) async {
    await _open(t, [
      _h('AAA', value: 3000, pct: -0.01),
      _h('BBB', value: 2000, pct: 0.05),
      _h('CCC', value: 1000, pct: 0.02),
    ]);
    // starts by value, largest first
    expect(_y(t, 'AAA'), lessThan(_y(t, 'BBB')));
    expect(_y(t, 'BBB'), lessThan(_y(t, 'CCC')));

    await t.tap(find.text('Today'));
    await t.pumpAndSettle();
    expect(_y(t, 'BBB'), lessThan(_y(t, 'CCC')));
    expect(_y(t, 'CCC'), lessThan(_y(t, 'AAA')));

    await t.tap(find.text('A–Z'));
    await t.pumpAndSettle();
    expect(_y(t, 'AAA'), lessThan(_y(t, 'BBB')));
    expect(_y(t, 'BBB'), lessThan(_y(t, 'CCC')));

    // the chosen chip carries a tick as well as its colour
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
  });

  testWidgets('tapping a row opens that share', (t) async {
    final opened = await _open(t, [
      _h('AAA', value: 3000, pct: 0.01),
      _h('BBB', value: 2000, pct: 0.02),
    ]);
    await t.tap(find.text('BBB'));
    await t.pumpAndSettle();
    expect(opened, ['BBB']);
  });

  testWidgets('a holding with nothing known still draws, and says so', (
    t,
  ) async {
    await _open(t, [
      {'symbol': 'ZZZ'},
      {'name': 'no symbol at all'},
    ]);
    expect(find.text('ZZZ'), findsOneWidget);
    expect(find.text('Not available'), findsWidgets);
    expect(find.text('₹0'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('no holdings says so instead of showing an empty page', (
    t,
  ) async {
    await _open(t, const []);
    expect(find.text('Holdings (0)'), findsOneWidget);
    expect(find.text('No holdings to show.'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets(
    'a 20-letter symbol, a 40-letter name and a ₹10,00,00,00,000 value fit at 360 wide',
    (t) async {
      await _open(t, [
        sampleHolding(
          'A' * 20,
          name: 'N' * 40,
          value: 10000000000,
          price: 10000000000,
        ),
      ], size: const Size(360, 800));
      expect(t.takeException(), isNull);
      expect(find.text('₹10,00,00,00,000'), findsWidgets);
    },
  );

  testWidgets(
    'with the phone\'s text size turned right up it still fits at 360 wide',
    (t) async {
      final opened = <String>[];
      final sv = FakeServer(standardRoutes()).services();
      setScreen(t, const Size(360, 800));
      await t.pumpWidget(
        wrap(
          MediaQuery(
            data: const MediaQueryData(
              size: Size(360, 800),
              textScaler: TextScaler.linear(1.8),
            ),
            child: HoldingsPage(
              holdings: [
                _h('AAA', value: 3000, pct: -0.0105),
                sampleHolding('B' * 14, name: 'N' * 30, value: 10000000000),
                {'symbol': 'ZZZ'}, // nothing known: "Not available" at 1.8x
              ],
              onOpenStock: opened.add,
            ),
          ),
          services: sv,
          overlay: true,
          size: const Size(360, 800),
        ),
      );
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
      // the summary is taller at this size, so the last row is below the fold: scroll to it
      await t.scrollUntilVisible(
        find.text('ZZZ'),
        200,
        scrollable: find.byType(Scrollable).last,
      );
      expect(find.text('ZZZ'), findsOneWidget);
      expect(find.text('Not available'), findsWidgets);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets(
    'rows ease in one by one, and appear at once with reduced effects',
    (t) async {
      final rows = [
        _h('AAA', value: 3000, pct: 0.01),
        _h('BBB', value: 2000, pct: 0.02),
      ];
      double opacityOf(int i) => t
          .widget<FadeTransition>(
            find
                .descendant(
                  of: find.byType(Entrance).at(i),
                  matching: find.byType(FadeTransition),
                )
                .first,
          )
          .opacity
          .value;

      await _open(t, rows, settle: false);
      expect(opacityOf(1), lessThan(1)); // the second row has not arrived yet
      await t.pumpAndSettle();
      expect(opacityOf(0), 1);
      expect(opacityOf(1), 1);

      await t.pumpWidget(const SizedBox());
      await _open(t, rows, reduceEffects: true, settle: false);
      expect(opacityOf(0), 1);
      expect(opacityOf(1), 1);
    },
  );
}
