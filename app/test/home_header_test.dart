import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/data/view_store.dart';
import 'package:app/shell/home_header.dart';
import 'package:app/widgets/freshness_line.dart';

import 'helpers.dart';

// 04:45 UTC is 10:15 in India
final _asOf = DateTime.utc(2026, 12, 22, 4, 45);
final _now = DateTime.utc(2026, 12, 22, 5, 0);

ViewState _fresh() => ViewState(freshness: Freshness.fresh, asOf: _asOf);

void main() {
  test('the greeting follows the time of day', () {
    expect(greetingFor(DateTime(2026, 12, 22, 6)), 'Good morning');
    expect(greetingFor(DateTime(2026, 12, 22, 11, 59)), 'Good morning');
    expect(greetingFor(DateTime(2026, 12, 22, 12)), 'Good afternoon');
    expect(greetingFor(DateTime(2026, 12, 22, 16, 59)), 'Good afternoon');
    expect(greetingFor(DateTime(2026, 12, 22, 17)), 'Good evening');
    expect(greetingFor(DateTime(2026, 12, 22, 23)), 'Good evening');
  });

  testWidgets(
    'when the market is closed the status line says so, with when the data is from',
    (t) async {
      await t.pumpWidget(
        wrap(
          HomeHeader(
            badge: 'approve',
            modeText: 'Dry run: approvals go to practice',
            portfolio: ViewState(
              freshness: Freshness.fresh,
              asOf: _asOf,
              data: const {'market_closed': true},
            ),
            now: DateTime(2026, 12, 22, 10, 15),
          ),
        ),
      );
      expect(find.text('Market closed · Data as of 10:15 IST'), findsOneWidget);
      expect(find.textContaining('Updated'), findsNothing);
    },
  );

  testWidgets(
    'shows the greeting, the mode text exactly as the server wrote it, and when the figures are from',
    (t) async {
      await t.pumpWidget(
        wrap(
          HomeHeader(
            badge: 'approve',
            modeText: 'Dry run: approvals go to practice',
            portfolio: _fresh(),
            now: DateTime(2026, 12, 22, 10, 15),
          ),
        ),
      );
      expect(find.text('Good morning'), findsOneWidget);
      expect(find.text('Dry run: approvals go to practice'), findsOneWidget);
      expect(find.text('Updated 10:15 IST'), findsOneWidget);
    },
  );

  testWidgets('old figures say so in words instead of "Updated"', (t) async {
    await t.pumpWidget(
      wrap(
        HomeHeader(
          badge: 'recommend',
          modeText: 'Recommendations only: no orders',
          portfolio: ViewState(
            freshness: Freshness.stale,
            asOf: _asOf,
            why: 'figures are old',
          ),
          now: _now,
        ),
      ),
    );
    expect(find.textContaining('Updated'), findsNothing);
    expect(
      find.text('Stale · from 10:15 IST · figures are old'),
      findsOneWidget,
    );
  });

  testWidgets('stopped shows the word STOPPED and the server sentence', (
    t,
  ) async {
    const sentence = 'All trading is stopped. Only the server can undo this.';
    await t.pumpWidget(
      wrap(
        HomeHeader(
          badge: 'stopped',
          modeText: sentence,
          portfolio: _fresh(),
          now: _now,
        ),
      ),
    );
    expect(find.text('STOPPED'), findsOneWidget);
    expect(find.text(sentence), findsOneWidget);
  });

  testWidgets('Search and Stop appear only when they are wired', (t) async {
    await t.pumpWidget(
      wrap(
        HomeHeader(
          badge: 'recommend',
          modeText: 'x',
          portfolio: _fresh(),
          now: _now,
        ),
      ),
    );
    expect(find.byTooltip('Search'), findsNothing);
    expect(find.bySemanticsLabel('Stop all trading'), findsNothing);

    var searched = 0, stopped = 0;
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(
      wrap(
        HomeHeader(
          badge: 'recommend',
          modeText: 'x',
          portfolio: _fresh(),
          now: _now,
          onSearch: () => searched++,
          onStop: () => stopped++,
        ),
        overlay:
            true, // the Search button's tooltip needs an overlay to open in
      ),
    );
    await t.tap(find.byTooltip('Search'));
    await t.tap(find.bySemanticsLabel('Stop all trading'));
    expect((searched, stopped), (1, 1));
  });
}
