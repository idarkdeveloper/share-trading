import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/approve/approve_screen.dart';
import 'package:app/data/services.dart';

import 'fakes.dart';
import 'helpers.dart';

const _id = 'a1b2c3d4e5f6';

const _cost = 'Charges about ₹12 to buy and later sell. (sample)';

Map<String, dynamic> _offer({String mode = 'dry', Object? cost}) => {
  'id': _id,
  'code': 'A1B2',
  'side': 'buy',
  'symbol': 'SAMPLEA',
  'qty': 2,
  'ref_price': 100,
  'est_value': 200,
  'cost': ?cost,
  'status': 'pending',
  'mode': mode,
  'created_at': '2026-12-14T07:50:00+00:00',
  'expires_at': '2099-01-01T00:00:00+00:00',
  'headline': 'Sample reason',
  'filled': false,
};

Map<String, dynamic> _review({
  bool failing = false,
  String mode = 'dry',
  double? price = 100.5,
}) => {
  'ok': !failing,
  'kind': 'review',
  'offer': {..._offer(mode: mode)},
  'price': price,
  'cash': 5000,
  'budget': {'budget': 100000},
  'checks': [
    {'name': 'price', 'ok': true, 'text': 'Price within 1%'},
    {
      'name': 'budget',
      'ok': !failing,
      'text': failing ? 'Over the budget' : 'Inside the budget',
    },
  ],
  'can_approve': !failing,
  'sign': {'mode': mode, 'side': 'buy', 'symbol': 'SAMPLEA', 'qty': 2},
  if (!failing) 'code': 'code1',
  if (!failing) 'code_expires_in': 120,
};

Future<(FakeServer, AppServices)> _open(
  WidgetTester t, {
  bool failing = false,
  String mode = 'dry',
  Size size = const Size(390, 1800),
  double? price = 100.5,
  Object? cost,
}) async {
  final routes = standardRoutes(
    mode: sampleMode(badge: mode == 'dry' ? 'dry' : 'approve', text: 'x'),
    offers: {
      ...sampleOffers(
        open: [_offer(mode: mode, cost: cost)],
      ),
      'remaining': 99800,
    },
  );
  final srv = FakeServer(routes)
    ..results['review'] = _review(failing: failing, mode: mode, price: price);
  final sv = srv.services();
  await sv.offers.load();
  await sv.mode.load();
  setScreen(t, size);
  await t.pumpWidget(
    wrap(const ApproveScreen(offerId: _id), services: sv, overlay: true),
  );
  await t.pumpAndSettle();
  return (srv, sv);
}

void main() {
  testWidgets('the place button is disabled until every check passes', (
    t,
  ) async {
    await _open(t, failing: true);
    expect(t.widget<FilledButton>(find.byType(FilledButton)).onPressed, isNull);
    await t.pumpWidget(const SizedBox());
    await _open(t);
    expect(
      t.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNotNull,
    );
  });

  testWidgets('dry run changes the button and the warning words', (t) async {
    await _open(t);
    expect(find.text('Place practice order'), findsOneWidget);
    expect(
      find.text('Dry run: this goes to the practice account.'),
      findsOneWidget,
    );
    expect(
      find.text('Asks for your fingerprint. Goes to the practice account.'),
      findsOneWidget,
    );
    await t.pumpWidget(const SizedBox());
    await _open(t, mode: 'live');
    expect(find.text('Place real order'), findsOneWidget);
    expect(find.text('Real money'), findsOneWidget);
    expect(
      find.textContaining(
        'day limit order, cancelled if unfilled after 2 minutes',
      ),
      findsOneWidget,
    );
  });

  testWidgets(
    'every check shows its own text and a tick or a cross with a spoken label',
    (t) async {
      await _open(t, failing: true);
      expect(find.text('Price within 1%'), findsOneWidget);
      expect(find.text('Over the budget'), findsOneWidget);
      expect(find.bySemanticsLabel('Passed'), findsOneWidget);
      expect(find.bySemanticsLabel('Failed'), findsOneWidget);
      expect(find.text('Safety checks, run again just now'), findsOneWidget);
    },
  );

  testWidgets("the server's cost sentence is shown under the order value", (
    t,
  ) async {
    await _open(t, cost: _cost);
    expect(find.text(_cost), findsOneWidget);
    expect(
      t.getTopLeft(find.text(_cost)).dy,
      greaterThan(t.getTopLeft(find.text('Order value')).dy),
    );
    expect(
      t.getTopLeft(find.text(_cost)).dy,
      lessThan(t.getTopLeft(find.text('Cash after')).dy),
    );
  });

  for (final (name, cost) in <(String, Object?)>[
    ('missing', null),
    ('empty', ''),
    ('blank', '   '),
    ('not text', 12),
  ]) {
    testWidgets('no cost line when the field is $name', (t) async {
      await _open(t, cost: cost);
      expect(find.textContaining('Charges'), findsNothing);
      expect(
        find.text('₹200'),
        findsOneWidget,
      ); // the order value is still there
      expect(find.text('12'), findsNothing);
    });
  }

  testWidgets('the amounts use the rupee format and never show NaN', (t) async {
    await _open(t, price: null);
    expect(find.text('₹200'), findsOneWidget); // order value
    expect(find.text('₹4,800'), findsOneWidget); // cash after a buy
    expect(find.text('₹99,600'), findsOneWidget); // budget left after
    expect(find.textContaining('NaN'), findsNothing);
    expect(
      find.textContaining('Not available'),
      findsWidgets,
    ); // the missing price
  });

  testWidgets(
    'the code, the order and the reason are shown, and a suggestion is not permission',
    (t) async {
      await _open(t);
      expect(find.text('#A1B2'), findsOneWidget);
      expect(find.text('BUY'), findsOneWidget);
      expect(find.text('SAMPLEA'), findsOneWidget);
      expect(find.text('Sample reason'), findsOneWidget);
      expect(
        find.text('A suggestion is not permission: the checks above decide.'),
        findsOneWidget,
      );
      expect(
        find.textContaining(_id),
        findsNothing,
      ); // the full id is only sent, never shown
    },
  );

  testWidgets('placing sends one approve and shows the result', (t) async {
    final (srv, sv) = await _open(t);
    srv.results['approve'] = {
      'ok': true,
      'kind': 'approve',
      'offer': {
        ..._offer(),
        'status': 'done',
        'filled': 2,
        'fill_price': 100.5,
      },
    };
    await t.tap(find.text('Place practice order'));
    await t.pumpAndSettle();
    expect(srv.posts.where((p) => p.$1 == '/v1/approve').length, 1);
    expect(find.text('Practice order filled'), findsOneWidget);
    expect((sv.key as FakeDeviceKey).signed.length, 1);
  });

  testWidgets('a double tap on the place button sends one approve', (t) async {
    final (srv, _) = await _open(t);
    final b = find.text('Place practice order');
    await t.tap(b);
    await t.tap(b, warnIfMissed: false);
    await t.pumpAndSettle();
    expect(srv.posts.where((p) => p.$1 == '/v1/approve').length, 1);
  });

  testWidgets('unknown shows Check status and the will-not-resend line', (
    t,
  ) async {
    final (srv, _) = await _open(t);
    srv.silentKinds.add('approve');
    await t.tap(find.text('Place practice order'));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(find.text('Unknown: checking'), findsWidgets);
    expect(
      find.text('The app will not send this order again.'),
      findsOneWidget,
    );
    expect(find.text('Check status'), findsOneWidget);
    expect(srv.posts.where((p) => p.$1 == '/v1/approve').length, 1);
  });

  testWidgets('reject asks first, then sends one reject and says so', (
    t,
  ) async {
    final (srv, _) = await _open(t);
    await t.tap(find.text('Reject'));
    await t.pumpAndSettle();
    expect(srv.posts.where((p) => p.$1 == '/v1/reject'), isEmpty);
    await t.tap(find.text('Keep'));
    await t.pumpAndSettle();
    expect(srv.posts.where((p) => p.$1 == '/v1/reject'), isEmpty);
    await t.tap(find.text('Reject'));
    await t.pumpAndSettle();
    await t.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text('Reject'),
      ),
    );
    await t.pumpAndSettle();
    expect(srv.posts.where((p) => p.$1 == '/v1/reject').length, 1);
    expect(find.text('Offer rejected'), findsOneWidget);
  });

  testWidgets('the Stop control is on the Approve screen', (t) async {
    await _open(t);
    expect(find.bySemanticsLabel('Stop all trading'), findsOneWidget);
  });

  testWidgets('the screen draws without overflow at 360 wide', (t) async {
    await _open(t, size: const Size(360, 1800));
    expect(t.takeException(), isNull);
  });

  testWidgets(
    'the screen draws without overflow at 360 wide with the largest font',
    (t) async {
      final srv = FakeServer(
        standardRoutes(
          mode: sampleMode(badge: 'dry', text: 'x'),
          offers: sampleOffers(open: [_offer()]),
        ),
      )..results['review'] = _review();
      final sv = srv.services();
      await sv.offers.load();
      await sv.mode.load();
      setScreen(t, const Size(360, 2600));
      await t.pumpWidget(
        MediaQuery(
          data: const MediaQueryData(
            size: Size(360, 2600),
            textScaler: TextScaler.linear(2.0),
          ),
          child: wrap(
            const ApproveScreen(offerId: _id),
            services: sv,
            overlay: true,
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
    },
  );

  testWidgets(
    'the offer\'s price is not called the limit, and the highest possible price is shown',
    (t) async {
      await _open(t, mode: 'live');
      expect(find.text('Limit'), findsNothing);
      expect(find.text('Price in the offer'), findsOneWidget);
      expect(find.text('Highest possible price'), findsOneWidget);
      expect(
        find.text('about ₹101.51'),
        findsOneWidget,
      ); // 100 + 1%, then 0.5% above that
      expect(find.textContaining('is not the limit sent'), findsOneWidget);
      expect(
        priceBound(
          {'ref_price': 100},
          {'limit_bound': 104.2},
          buy: true,
          dry: false,
        ),
        (price: 104.2, exact: true),
      );
      expect(
        priceBound({'ref_price': 100}, null, buy: false, dry: false)!.price,
        98.5,
      );
    },
  );

  testWidgets('a sell does not say it is cancelled after 2 minutes', (t) async {
    final sell = {..._offer(mode: 'live'), 'side': 'sell'};
    final srv =
        FakeServer(
            standardRoutes(
              mode: sampleMode(badge: 'approve', text: 'x'),
              offers: sampleOffers(open: [sell]),
            ),
          )
          ..results['review'] = {
            ..._review(mode: 'live'),
            'offer': sell,
            'sign': {
              'mode': 'live',
              'side': 'sell',
              'symbol': 'SAMPLEA',
              'qty': 2,
            },
          };
    setScreen(t, const Size(390, 1800));
    await t.pumpWidget(
      wrap(
        const ApproveScreen(offerId: _id),
        services: srv.services(),
        overlay: true,
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('Place real order'), findsOneWidget);
    expect(find.textContaining('after 2 minutes'), findsNothing);
    expect(
      find.textContaining('stays open until the market closes'),
      findsOneWidget,
    );
    expect(find.text('Lowest possible price'), findsOneWidget);
  });

  testWidgets(
    'an unknown answer shows the server\'s sentence and real money, and no way to send again',
    (t) async {
      final (srv, _) = await _open(t, mode: 'live');
      srv.results['approve'] = {
        'ok': false,
        'unknown': 'Not known whether the order reached Groww. Check the Groww app now. It will not be sent again.',
        'offer': {..._offer(mode: 'live'), 'status': 'unknown'},
      };
      await t.tap(find.text('Place real order'));
      await t.pumpAndSettle(const Duration(milliseconds: 100));
      expect(
        find.textContaining('Not known whether the order reached Groww'),
        findsOneWidget,
      );
      expect(find.textContaining('filled'), findsNothing);
      expect(find.text('Real money, at Groww'), findsOneWidget);
      expect(find.text('Review again'), findsNothing);
      expect(find.text('Check status'), findsOneWidget);
    },
  );

  testWidgets('a refused review can be asked for again', (t) async {
    final (srv, _) = await _open(t, failing: true);
    srv.results['review'] = _review();
    await t.tap(find.text('Review again'));
    await t.pumpAndSettle();
    expect(
      t.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNotNull,
    );
  });
}
