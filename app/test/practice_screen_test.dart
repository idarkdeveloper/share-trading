import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/practice/practice_screen.dart';
import 'package:app/widgets/performance_chart.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<void> _open(WidgetTester t, Map<String, (int, Object)> routes) async {
  final sv = FakeServer(routes).services();
  setScreen(t, const Size(390, 1400));
  await t.pumpWidget(
    wrap(
      ServicesScope(
        services: sv,
        child: PracticeScreen(onOpenStock: (_) {}),
      ),
      overlay: true,
      size: const Size(390, 1400),
    ),
  );
  await sv.loadAll();
  await t.pumpAndSettle();
}

void main() {
  testWidgets('practice blocks all say Practice money', (t) async {
    await _open(
      t,
      standardRoutes()..['/v1/practice'] = (200, samplePractice()),
    );
    // one for the portfolio and one for each of the two paper accounts
    expect(find.text('Practice money'), findsNWidgets(3));
    expect(find.text('Practice portfolio'), findsOneWidget);
    expect(find.text('Forward test'), findsOneWidget);
    expect(find.text('Not started yet'), findsOneWidget);
  });

  testWidgets(
    'a paper account shows its return against its benchmark in words',
    (t) async {
      await _open(
        t,
        standardRoutes()..['/v1/practice'] = (200, samplePractice()),
      );
      expect(find.textContaining('Strategy ▲ +5.00%'), findsOneWidget);
      expect(find.textContaining('SAMPLEIDX ▲ +3.00%'), findsOneWidget);
      expect(find.textContaining('Gap ▲ +2.00%'), findsOneWidget);
    },
  );

  testWidgets('a share with no price says so, not a profit of 0', (t) async {
    final d = samplePractice();
    (d['positions'] as List).first
      ..['qty'] = 66.0
      ..['price'] = null
      ..['pl'] = 0;
    await _open(t, standardRoutes()..['/v1/practice'] = (200, d));
    expect(find.textContaining('×66'), findsOneWidget);
    expect(find.textContaining('66.0'), findsNothing);
    expect(find.text('no price'), findsOneWidget);
  });

  testWidgets('the practice card draws its value by day and fuller rows', (
    t,
  ) async {
    final d = samplePractice()
      ..['equity'] = [
        {'date': '2026-12-10', 'value': 100000},
        {'date': '2026-12-11', 'value': 103000},
        {'date': '2026-12-12', 'value': 104500},
      ];
    await _open(t, standardRoutes()..['/v1/practice'] = (200, d));
    expect(find.byType(PerformanceChart), findsOneWidget);
    expect(find.text('Since the day before: ▲ +₹1,500'), findsOneWidget);
    expect(find.textContaining('Bought at ₹90'), findsOneWidget);
    expect(find.textContaining('▲ +11.00%'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('no practice figure is shown next to a Groww label', (t) async {
    await _open(
      t,
      standardRoutes()..['/v1/practice'] = (200, samplePractice()),
    );
    expect(find.textContaining('Groww'), findsNothing);
  });

  testWidgets('a practice portfolio that has not started says so', (t) async {
    await _open(
      t,
      standardRoutes()
        ..['/v1/practice'] = (200, samplePractice(started: false)),
    );
    expect(
      find.textContaining('Not started yet. Practice trades appear here'),
      findsOneWidget,
    );
  });

  testWidgets('no figures yet still draws', (t) async {
    await _open(t, standardRoutes());
    expect(
      find.text('No figures yet. The server writes them in market hours.'),
      findsOneWidget,
    );
    expect(t.takeException(), isNull);
  });

  testWidgets('the only order control on the practice screen says practice', (
    t,
  ) async {
    await _open(
      t,
      standardRoutes()..['/v1/practice'] = (200, samplePractice()),
    );
    expect(find.byType(FilledButton), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Practice buy'), findsOneWidget);
    await t.tap(find.text('Sell'));
    await t.pump();
    expect(find.widgetWithText(FilledButton, 'Practice sell'), findsOneWidget);
    expect(find.textContaining('no real order is placed'), findsOneWidget);
    for (final w in ['Place', 'Stop', 'Approve']) {
      expect(find.text(w), findsNothing, reason: w);
    }
  });
}
