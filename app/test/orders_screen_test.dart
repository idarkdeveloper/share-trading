import 'package:app/approve/approve_screen.dart';
import 'package:app/approve/orders_screen.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'fakes.dart';
import 'helpers.dart';

Future<void> _open(WidgetTester t, Map<String, (int, Object)> routes) async {
  const size = Size(390, 1200);
  setScreen(t, size);
  final sv = FakeServer(
    standardRoutes()
      ..['/v1/system'] = (200, sampleSystem())
      ..addAll(routes),
  ).services();
  await t.pumpWidget(
    wrap(const OrdersScreen(), services: sv, overlay: true, size: size),
  );
  await sv.loadAll();
  await t.pumpAndSettle();
}

void main() {
  testWidgets('orders show practice and real apart', (t) async {
    await _open(t, {});
    expect(find.textContaining('BUY SAMPLEA ×2  ·  filled'), findsOneWidget);
    expect(find.textContaining('SELL SAMPLEB ×1  (practice)'), findsOneWidget);
    expect(find.text('No order is waiting for you.'), findsOneWidget);
    expect(find.byType(FilledButton), findsNothing);
  });

  testWidgets('every waiting order is listed and opens its own review', (
    t,
  ) async {
    await _open(t, {
      '/v1/offers': (
        200,
        sampleOffers(
          open: [
            sampleOffer(),
            {...sampleOffer(), 'id': 'second', 'symbol': 'SAMPLEB'},
          ],
        ),
      ),
    });
    expect(find.text('Review'), findsNWidgets(2));
    expect(find.text('Approve'), findsNothing); // only on the review page
    await t.tap(find.text('Review').last);
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    expect(
      t.widget<ApproveScreen>(find.byType(ApproveScreen)).offerId,
      'second',
    );
  });

  testWidgets('what could not be read is never "none"', (t) async {
    await _open(t, {
      '/v1/offers': (
        200,
        {'as_of': istStamp(Duration.zero), 'age_s': 0, 'error': 'OSError'},
      ),
      '/v1/system': (503, {'error': 'x'}),
    });
    expect(find.text('No order is waiting for you.'), findsNothing);
    expect(find.text('No orders yet.'), findsNothing);
    expect(find.text('The waiting orders could not be read.'), findsOneWidget);
  });
}
