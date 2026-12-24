import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:app/approve/approve_controller.dart';
import 'package:app/approve/order_outcome.dart';
import 'package:app/approve/pending_store.dart';
import 'package:app/more/app_lock.dart' show approvalsUnderWay;
import 'package:app/data/services.dart';

import 'fakes.dart';

const _id = 'a1b2c3d4e5f6';
final _t0 = DateTime.utc(2026, 12, 14, 8, 0, 0);

Map<String, dynamic> _offer({
  String status = 'pending',
  String mode = 'dry',
  int qty = 2,
  String? expires,
}) => {
  'id': _id,
  'code': 'A1B2',
  'side': 'buy',
  'symbol': 'SAMPLEA',
  'qty': qty,
  'ref_price': 100,
  'est_value': 200,
  'status': status,
  'mode': mode,
  'created_at': '2026-12-14T07:50:00+00:00',
  'expires_at': expires ?? '2026-12-14T08:30:00+00:00',
  'headline': 'Sample reason',
  'filled': 0,
};

Map<String, dynamic> _review({
  bool ok = true,
  String? code = 'code1',
  Map<String, dynamic>? sign,
  String? cannot,
  bool checkFails = false,
}) => {
  'ok': ok,
  'kind': 'review',
  'offer': _offer(),
  'price': 100.5,
  'cash': 5000,
  'budget': {'budget': 100000},
  'checks': [
    {'name': 'price', 'ok': true, 'text': 'Price within 1%'},
    {
      'name': 'budget',
      'ok': !checkFails,
      'text': checkFails ? 'Over the budget' : 'Inside the budget',
    },
  ],
  'can_approve': code != null,
  'sign': sign ?? {'mode': 'dry', 'side': 'buy', 'symbol': 'SAMPLEA', 'qty': 2},
  'code': ?code,
  'code_expires_in': 120,
  'cannot_approve': ?cannot,
};

class Rig {
  Rig(this.srv, this.sv, this.pending, this.c);
  final FakeServer srv;
  final AppServices sv;
  final MemoryPendingStore pending;
  final ApproveController c;
  FakeDeviceKey get key => sv.key as FakeDeviceKey;
  int posts(String kind) => srv.posts.where((p) => p.$1 == '/v1/$kind').length;
}

Future<Rig> rig({
  Map<String, dynamic>? review,
  String badge = 'dry',
  List<Map<String, dynamic>>? open,
  Map<String, dynamic>? approveResult,
  bool silentApprove = false,
  DateTime Function()? now,
  MemoryPendingStore? pending,
}) async {
  final routes = standardRoutes(
    mode: sampleMode(badge: badge, text: 'Dry run: approvals go to practice'),
    offers: sampleOffers(open: open ?? [_offer()]),
  );
  final srv = FakeServer(routes)..results['review'] = review ?? _review();
  if (approveResult != null) srv.results['approve'] = approveResult;
  if (silentApprove) srv.silentKinds.add('approve');
  final sv = srv.services();
  await sv.offers.load();
  await sv.mode.load();
  final p = pending ?? MemoryPendingStore();
  final c = ApproveController(
    offerId: _id,
    actions: sv.actions,
    key: sv.key,
    offers: sv.offers,
    mode: sv.mode,
    pending: p,
    now: now ?? () => _t0,
    checkEvery: const Duration(milliseconds: 5),
    checkFor: const Duration(milliseconds: 40),
  );
  return Rig(srv, sv, p, c);
}

void main() {
  test('a clean review is ready and carries the code', () async {
    final r = await rig();
    await r.c.load();
    expect(r.c.state, ApproveState.ready);
    expect(r.c.canPlace, isTrue);
    expect(r.c.dry, isTrue);
  });

  test('a failed check is blocked and approve does nothing', () async {
    final r = await rig(
      review: _review(ok: false, checkFails: true, code: null),
    );
    await r.c.load();
    expect(r.c.state, ApproveState.blocked);
    await r.c.approve();
    expect(r.posts('approve'), 0);
    expect(r.key.signed, isEmpty);
  });

  test(
    'a review with no code is cannotApprove and shows the server sentence',
    () async {
      final r = await rig(
        review: _review(
          code: null,
          cannot: 'Confirm this phone on the server: app-device confirm pixel <the code on this screen>',
        ),
      );
      await r.c.load();
      expect(r.c.state, ApproveState.cannotApprove);
      expect(r.c.message, contains('app-device confirm pixel'));
      await r.c.approve();
      expect(r.posts('approve'), 0);
    },
  );

  test('no code and no sentence says to pair on the server', () async {
    final r = await rig(review: _review(code: null));
    await r.c.load();
    expect(r.c.message, noKeySentence);
  });

  test('a review whose sign block differs from the offers list is cannotApprove and nothing is signed', () async {
    for (final bad in [
      {'mode': 'live', 'side': 'buy', 'symbol': 'SAMPLEA', 'qty': 2},
      {'mode': 'dry', 'side': 'sell', 'symbol': 'SAMPLEA', 'qty': 2},
      {'mode': 'dry', 'side': 'buy', 'symbol': 'OTHER', 'qty': 2},
      {'mode': 'dry', 'side': 'buy', 'symbol': 'SAMPLEA', 'qty': 3},
    ]) {
      final r = await rig(review: _review(sign: bad));
      await r.c.load();
      expect(r.c.state, ApproveState.cannotApprove, reason: '$bad');
      expect(r.c.message, mismatchSentence);
      await r.c.approve();
      expect(r.key.signed, isEmpty);
      expect(r.posts('approve'), 0);
    }
  });

  test('approve signs exactly the agreed message', () async {
    final r = await rig();
    await r.c.load();
    await r.c.approve();
    expect(
      utf8.decode(r.key.signed.single),
      'idev25-approve|v2|$_id|code1|2026-12-14T08:00:00Z|dry|buy|SAMPLEA|2',
    );
    final sent = r.srv.posts.firstWhere((p) => p.$1 == '/v1/approve').$2;
    expect(sent['offer'], _id);
    expect(sent['code'], 'code1');
    expect(sent['at'], '2026-12-14T08:00:00Z');
    expect(sent['sig'], isNotEmpty);
  });

  test('a cancelled fingerprint returns to ready and sends nothing', () async {
    final r = await rig();
    await r.c.load();
    r.key.failSign = true;
    await r.c.approve();
    expect(r.c.state, ApproveState.ready);
    expect(r.posts('approve'), 0);
    expect(await r.pending.sentRequestFor(_id), isNull);
    // the same code is still usable
    r.key.failSign = false;
    await r.c.approve();
    expect(r.posts('approve'), 1);
  });

  test('approve is sent once however many times it is called', () async {
    final r = await rig();
    await r.c.load();
    final all = [r.c.approve(), r.c.approve(), r.c.approve()];
    await Future.wait(all);
    await r.c.approve();
    expect(r.posts('approve'), 1);
    expect(r.key.signed.length, 1);
  });

  test('done is placed, and a refusal shows the server sentence', () async {
    final ok = await rig(
      approveResult: {
        'ok': true,
        'kind': 'approve',
        'offer': _offer(status: 'done'),
      },
    );
    await ok.c.load();
    await ok.c.approve();
    expect(ok.c.state, ApproveState.placed);
    expect(await ok.pending.sentRequestFor(_id), isNull);
    final no = await rig(
      approveResult: {
        'ok': false,
        'kind': 'approve',
        'refused': 'The approval could not be verified.',
      },
    );
    await no.c.load();
    await no.c.approve();
    expect(no.c.state, ApproveState.refused);
    expect(no.c.message, 'The approval could not be verified.');
  });

  test(
    'no answer is unknown, and checkStatus reads offers and never posts again',
    () async {
      final r = await rig(silentApprove: true);
      await r.c.load();
      await r.c.approve();
      expect(r.c.state, ApproveState.unknown);
      expect(r.c.message, anyOf('Unknown: checking', 'Not confirmed yet'));
      await Future<void>.delayed(
        const Duration(milliseconds: 120),
      ); // the automatic checks run
      final offersReads = r.srv.hits['/v1/offers'] ?? 0;
      await r.c.checkStatus();
      expect((r.srv.hits['/v1/offers'] ?? 0), greaterThan(offersReads));
      expect(r.posts('approve'), 1);
      expect(r.c.state, ApproveState.unknown);
      // the offer turns out to have been placed
      r.srv.routes['/v1/offers'] = (
        200,
        sampleOffers(open: [_offer(status: 'done')]),
      );
      await r.c.checkStatus();
      expect(r.c.state, ApproveState.placed);
      expect(r.posts('approve'), 1);
    },
  );

  test('after a restart with a sent request, load goes to checkStatus and the old code is never used', () async {
    final p = MemoryPendingStore()..data[_id] = 'ef' * 16;
    final r = await rig(pending: p);
    await r.c.load();
    expect(r.posts('review'), 0);
    expect(r.posts('approve'), 0);
    expect(
      r.c.state,
      ApproveState.unknown,
    ); // the offer is still pending: not confirmed, and no new code is offered
    expect(r.c.canPlace, isFalse);
    await r.c.approve();
    expect(r.posts('approve'), 0);
  });

  test(
    'the countdown reaching zero is expired and approve does nothing',
    () async {
      var now = _t0;
      final r = await rig(now: () => now);
      await r.c.load();
      expect(r.c.state, ApproveState.ready);
      now = DateTime.utc(2026, 12, 14, 8, 31);
      r.c.tick();
      expect(r.c.state, ApproveState.expired);
      expect(r.c.message, 'This offer has expired');
      await r.c.approve();
      expect(r.posts('approve'), 0);
      expect(r.key.signed, isEmpty);
    },
  );

  test('a code that timed out is not signed', () async {
    var now = _t0;
    final r = await rig(now: () => now);
    await r.c.load();
    now = _t0.add(const Duration(seconds: 130)); // past the 120 second code
    await r.c.approve();
    expect(r.posts('approve'), 0);
    expect(r.c.state, ApproveState.cannotApprove);
  });

  test(
    'reject needs no key and sends one request, however many taps',
    () async {
      final r = await rig();
      await r.c.load();
      (r.sv.key as FakeDeviceKey).fingerprintEnrolled = false;
      await Future.wait([r.c.reject(), r.c.reject()]);
      expect(r.posts('reject'), 1);
      expect(r.c.state, ApproveState.rejected);
      expect(r.key.signed, isEmpty);
    },
  );

  test(
    'in stopped mode the engine refusal is shown and approve is impossible',
    () async {
      final r = await rig(badge: 'stopped');
      r.srv.results['review'] = {
        'ok': false,
        'kind': 'review',
        'refused': 'All trading is stopped.',
      };
      await r.c.load();
      expect(r.c.state, ApproveState.cannotApprove);
      expect(r.c.message, 'All trading is stopped.');
      await r.c.approve();
      expect(r.posts('approve'), 0);
    },
  );

  test(
    'a mode that does not allow approving blocks it, even with a code',
    () async {
      final r = await rig(badge: 'recommend');
      await r.c.load();
      expect(r.c.state, ApproveState.cannotApprove);
      expect(r.c.message, 'Approving is not available in this mode.');
    },
  );

  const serverUnknown =
      'Not known whether the order reached Groww. Check the Groww app now. It will not be sent again.';

  test('an answer that says "unknown" is never a success, keeps its sentence and the sent mark', () async {
    final r = await rig(
      approveResult: {
        'ok': false,
        'kind': 'approve',
        'unknown': serverUnknown,
        'offer': _offer(status: 'unknown', mode: 'live'),
      },
    );
    await r.c.load();
    await r.c.approve();
    expect(r.c.state, ApproveState.unknown);
    expect(r.c.message, serverUnknown);
    expect(await r.pending.sentRequestFor(_id), isNotNull);
    await Future<void>.delayed(
      const Duration(milliseconds: 60),
    ); // the automatic checks: the list still says pending
    expect(r.c.state, ApproveState.unknown);
    expect(r.c.message, serverUnknown);
    await r.c.approve();
    await r.c.load(); // opened again: it looks, and never reviews or sends
    expect(r.posts('approve'), 1);
    expect(r.posts('review'), 1);
    expect(await r.pending.sentRequestFor(_id), isNotNull);
  });

  test('an answer with neither yes nor no is unknown, not placed', () async {
    final r = await rig(approveResult: {'ok': false, 'kind': 'approve'});
    await r.c.load();
    await r.c.approve();
    expect(r.c.state, ApproveState.unknown);
    expect(await r.pending.sentRequestFor(_id), isNotNull);
  });

  test('filled, part filled, cancelled and still open are told apart, always with real or practice', () {
    Map<String, dynamic> o(
      String status,
      Object? filled, {
      String mode = 'live',
    }) => {
      ..._offer(status: status, mode: mode, qty: 10),
      'filled': filled,
      'fill_price': 101.5,
    };
    expect(orderWordsFor(o('done', 10)).title, 'Real order filled');
    expect(
      orderWordsFor(o('done', 10, mode: 'dry')).title,
      'Practice order filled',
    );
    expect(
      orderWordsFor(o('done', 10)).detail,
      contains('All 10 shares at ₹101.50'),
    );
    expect(orderWordsFor(o('done', 3)).title, 'Real order part filled');
    expect(orderWordsFor(o('done', 3)).detail, contains('3 of 10 shares'));
    expect(orderWordsFor(o('done', 0)).title, 'Real order cancelled');
    expect(orderWordsFor(o('done', 0)).detail, contains('Nothing filled'));
    expect(
      orderWordsFor(o('placed', 0)).title,
      'Real order placed, not filled yet',
    );
    expect(
      orderWordsFor(o('placed', 4)).title,
      'Real order part filled so far',
    );
    // not a number: the server did not say, and that is what it says
    for (final v in [true, null, 'x']) {
      expect(
        orderWordsFor(o('done', v)).detail,
        contains('did not say'),
        reason: '$v',
      );
    }
    expect(modeWords(null), contains('did not say'));
  });

  test('checkStatus reads placed and unknown, and an older list never takes back the answer', () async {
    final r = await rig(
      approveResult: {
        'ok': true,
        'kind': 'approve',
        'offer': {..._offer(status: 'placed', mode: 'live'), 'filled': 0},
      },
    );
    await r.c.load();
    await r.c.approve();
    expect(r.c.state, ApproveState.placed);
    expect(
      await r.pending.sentRequestFor(_id),
      isNotNull,
    ); // still open: opening it again must look, not review
    await r.c.checkStatus(); // the list still has the row from before: pending
    expect(r.c.state, ApproveState.placed);
    r.srv.routes['/v1/offers'] = (
      200,
      {
        ...sampleOffers(),
        'recent': [
          {..._offer(status: 'done', mode: 'live'), 'filled': 2},
        ],
      },
    );
    await r.c.checkStatus();
    expect(orderWordsFor(r.c.order).title, 'Real order filled');
    expect(await r.pending.sentRequestFor(_id), isNull);

    final u = await rig(
      pending: MemoryPendingStore()..data[_id] = 'sent',
      open: [_offer(status: 'unknown', mode: 'live')],
    );
    await u.c.load();
    expect(u.c.state, ApproveState.unknown);
    expect(u.c.message, contains('Check the Groww app now'));
  });

  test('an offer newer than the list this phone has is found by reading the list again first', () async {
    final r = await rig(open: []);
    r.srv.routes['/v1/offers'] = (200, sampleOffers(open: [_offer()]));
    await r.c.load();
    expect(r.c.state, ApproveState.ready);
  });

  test('not in the list: nothing is signed, it can be reviewed again, and the match is still demanded', () async {
    final r = await rig(open: []);
    await r.c.load();
    expect(r.c.state, ApproveState.cannotApprove);
    expect(r.c.message, notListedSentence);
    expect(r.c.canReviewAgain, isTrue);
    await r.c.approve();
    expect(r.key.signed, isEmpty);
    r.srv.routes['/v1/offers'] = (
      200,
      sampleOffers(open: [_offer(qty: 3)]),
    ); // listed now, but not what would be signed
    await r.c.load();
    expect(r.c.message, mismatchSentence);
    r.srv.routes['/v1/offers'] = (200, sampleOffers(open: [_offer()]));
    await r.c.load();
    expect(r.c.state, ApproveState.ready);
  });

  test(
    'a wrong phone clock says to check the clock and signs nothing',
    () async {
      for (final (off, word) in [(12, 'ahead of'), (-12, 'behind')]) {
        final r = await rig();
        r.srv.routes['/v1/offers'] = (
          200,
          {
            ...sampleOffers(open: [_offer()]),
            // the phone reads sampleNow; the server's own file time and age put the server [off] minutes away from it
            'as_of': istStamp(Duration(minutes: off + 1)),
            'age_s': 60,
          },
        );
        await r.c.load();
        expect(r.c.state, ApproveState.cannotApprove, reason: '$off');
        expect(r.c.message, contains('12 minutes $word'));
        expect(r.c.message, contains('Check the clock'));
        await r.c.approve();
        expect(r.key.signed, isEmpty);
        expect(r.posts('approve'), 0);
      }
    },
  );

  test('an approval the server could not verify adds the clock hint', () async {
    final r = await rig(
      approveResult: {
        'ok': false,
        'refused': 'The approval could not be verified.',
      },
    );
    await r.c.load();
    await r.c.approve();
    expect(r.c.state, ApproveState.refused);
    expect(r.c.hint, contains('check the clock'));
  });

  test('an approval under way is counted only while it runs', () async {
    final r = await rig();
    await r.c.load();
    final f = r.c.approve();
    expect(approvalsUnderWay.value, 1);
    await f;
    expect(approvalsUnderWay.value, 0);
  });
}
