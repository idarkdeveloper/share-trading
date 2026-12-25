import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/outlook/outlook_screen.dart';

import 'fakes.dart';
import 'helpers.dart';

Map<String, dynamic> _row(String s, {bool held = false, bool jump = false}) => {
  'symbol': s,
  'name': '$s Ltd',
  'price': 120.5,
  'ret_6m': 0.25,
  'held': held ? true : null,
  'jump': jump ? true : null,
};

Map<String, dynamic> _doc() => {
  'as_of': istStamp(const Duration(minutes: 2)),
  'age_s': 120,
  'prices_as_of': '2026-12-24',
  'fell_hard': true,
  'groups': {
    'Large': {
      'ranked': 99,
      'tested': {'better': null, 'worse': null},
      'better': <Object>[],
      'worse': <Object>[],
    },
    'Mid': {
      'ranked': 145,
      'tested': {'better': 0.541, 'worse': 0.577},
      'better': [for (var i = 0; i < 20; i++) _row('UP$i', held: i == 0)],
      'worse': [
        _row('DOWN0', jump: true),
        _row('DOWN1')
          ..['news'] = {
            'good': 3,
            'bad': 0,
            'latest': 'Record profit',
            'latest_tone': 'positive',
          }
          ..['news_against'] = true,
      ],
    },
  },
  'history': [
    {'month': '2026-12', 'date': '2026-12-01', 'score': null},
    {
      'month': '2026-09',
      'date': '2026-09-01',
      'score': {
        'Mid': {
          'better': [16, 29],
          'worse': [17, 29],
        },
      },
    },
  ],
};

Future<List<String>> _open(WidgetTester t, (int, Object) answer) async {
  final sv = FakeServer(standardRoutes()..['/v1/outlook'] = answer).services();
  final opened = <String>[];
  setScreen(t, const Size(390, 3000));
  await t.pumpWidget(
    wrap(
      OutlookScreen(onOpenStock: opened.add),
      services: sv,
      overlay: true,
      size: const Size(390, 3000),
    ),
  );
  await t.pumpAndSettle();
  return opened;
}

void main() {
  testWidgets(
    'lists carry the tested hit rate, the holding mark and the warnings',
    (t) async {
      final opened = await _open(t, (200, _doc()));
      expect(
        find.textContaining('right about 54 times in 100'),
        findsOneWidget,
      );
      expect(
        find.textContaining('right about 58 times in 100'),
        findsOneWidget,
      );
      expect(find.textContaining('fallen hard'), findsOneWidget);
      expect(find.text('You hold'), findsOneWidget);
      expect(find.textContaining('jumped in one day'), findsOneWidget);
      expect(
        find.textContaining(
          'News this week: 3 good, 0 bad. That goes against this call',
        ),
        findsOneWidget,
      );
      expect(find.text('UP11'), findsOneWidget);
      expect(find.text('UP12'), findsNothing); // the first twelve, until asked
      await t.tap(find.text('Show all 20'));
      await t.pumpAndSettle();
      expect(find.text('UP19'), findsOneWidget);
      expect(
        find.text('2026-09: better 16 of 29 right, worse 17 of 29 right'),
        findsOneWidget,
      );
      expect(
        find.textContaining('2026-12: saved, marked after'),
        findsOneWidget,
      );
      await t.tap(find.text('UP3'));
      expect(opened, ['UP3']);
      expect(find.textContaining('Buy'), findsNothing);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets('a group whose test failed shows no list and says why', (
    t,
  ) async {
    await _open(t, (200, _doc()));
    await t.tap(find.text('Large'));
    await t.pumpAndSettle();
    expect(find.textContaining('No reliable forecast'), findsNWidgets(2));
    expect(find.text('UP0'), findsNothing);
  });

  testWidgets('says when the server has it switched off', (t) async {
    await _open(t, (200, {'as_of': istStamp(Duration.zero), 'off': true}));
    expect(find.textContaining('not switched on'), findsOneWidget);
  });

  testWidgets('says when the server is still working it out', (t) async {
    await _open(t, (200, {'as_of': istStamp(Duration.zero), 'pending': true}));
    expect(find.textContaining('working the outlook out'), findsOneWidget);
  });
}
