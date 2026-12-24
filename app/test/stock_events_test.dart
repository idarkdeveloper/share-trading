import 'dart:io';
import 'dart:typed_data';

import 'package:app/stock/stock_events.dart';
import 'package:app/theme/symbols.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers.dart';

Map<String, dynamic> _f(String at, String category, String text) => {
  'at': at,
  'category': category,
  'text': text,
};

final _rows = [
  _f(
    '2026-12-23 15:16:38',
    'Copy of Newspaper Publication',
    'Newspaper Publication for Outcome of Postal Ballot',
  ),
  _f(
    '2026-12-17 19:00:18',
    'Shareholders meeting',
    'Outcome of Postal Ballot and Scrutinizer\'s Report',
  ),
  _f(
    '2026-12-04 17:06:30',
    'Analysts/Institutional Investor Meet/Con. Call Updates',
    'Schedule of Analyst/Investor Meet',
  ),
  _f(
    '2026-11-02 10:00:00',
    'Trading Window',
    'Closure of the trading window. ${'More words. ' * 30}The very end.',
  ),
];

Future<void> _show(
  WidgetTester t,
  List<Map<String, dynamic>> rows, {
  Size size = const Size(390, 1400),
  double scale = 1,
}) async {
  setScreen(t, size);
  await t.pumpWidget(
    wrap(
      MediaQuery(
        data: MediaQueryData(size: size, textScaler: TextScaler.linear(scale)),
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [Announcements(rows)],
        ),
      ),
      size: size,
    ),
  );
  await t.pumpAndSettle();
}

void main() {
  test(
    'each category lands in one kind, with a short tag where there is one',
    () {
      for (final (category, kind, tag) in [
        (
          'Copy of Newspaper Publication',
          FilingKind.press,
          'Newspaper Publication',
        ),
        ('Press Release / Media Release', FilingKind.press, 'Press Release'),
        ('Shareholders meeting', FilingKind.meetings, 'Shareholders Meeting'),
        ('Outcome of Board Meeting', FilingKind.meetings, 'Board Meeting'),
        (
          'Analysts/Institutional Investor Meet/Con. Call Updates',
          FilingKind.investors,
          'Analyst Meet',
        ),
        (
          'Investor Presentation',
          FilingKind.investors,
          'Investor Presentation',
        ),
        (
          'Statement of Investor Complaints',
          FilingKind.other,
          'Statement of Investor Complaints',
        ),
        ('Record Date', FilingKind.other, 'Record Date'),
      ]) {
        expect(filingKind(category), kind, reason: category);
        expect(filingTag(category), tag);
      }
      expect(filingKind(null), FilingKind.other);
    },
  );

  test(
    'the time is the exchange\'s own; one in another form is left as it came',
    () {
      expect(filingTime('2026-12-23 15:16:38'), '23 Dec 2026 · 15:16');
      expect(filingTime('23-Dec-2026'), '23-Dec-2026');
      expect(filingTime('2026-12-23'), '2026-12-23');
    },
  );

  testWidgets('the chips show one kind at a time, and only kinds there are', (
    t,
  ) async {
    await _show(t, _rows.take(3).toList());
    expect(
      find.text('Official filings with NSE, newest first'),
      findsOneWidget,
    );
    expect(find.text('Other'), findsNothing); // none of these is
    await t.tap(find.text('Meetings'));
    await t.pumpAndSettle();
    expect(find.textContaining('Scrutinizer'), findsOneWidget);
    expect(find.textContaining('Schedule of Analyst'), findsNothing);
    await t.tap(find.text('All'));
    await t.pumpAndSettle();
    expect(find.textContaining('Schedule of Analyst'), findsOneWidget);
  });

  testWidgets(
    'a card opens to the whole text and the exchange\'s category, and offers no file',
    (t) async {
      await _show(t, _rows);
      expect(find.textContaining('NSE category'), findsNothing);
      await t.tap(find.textContaining('Closure of the trading window'));
      await t.pumpAndSettle();
      expect(
        find.textContaining('NSE category: Trading Window'),
        findsOneWidget,
      );
      expect(
        t.widget<Text>(find.textContaining('The very end.')).maxLines,
        isNull,
      );
      expect(find.textContaining('http'), findsNothing);
      await t.tap(find.textContaining('Closure of the trading window'));
      await t.pumpAndSettle();
      expect(find.textContaining('NSE category'), findsNothing);
    },
  );

  testWidgets('no filings, one kind, odd rows and large text all draw', (
    t,
  ) async {
    await _show(t, const []);
    expect(
      find.text('No recent announcements were read for this share.'),
      findsOneWidget,
    );
    await _show(t, [_rows.first]);
    expect(find.text('All'), findsNothing); // nothing to choose between
    await _show(
      t,
      [
        {'at': null, 'category': null, 'text': null},
        _f(
          'x',
          'Certificate under SEBI (Depositories and Participants) Regulations, 2018',
          'T',
        ),
        ..._rows,
      ],
      size: const Size(360, 3000),
      scale: 1.5,
    );
    expect(find.text('Date not given'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  test('every Google symbol the app names is in the bundled font file, so none needs the internet', () {
    final f = File('assets/fonts/MaterialSymbolsRounded-subset.ttf')
        .readAsBytesSync();
    final d = ByteData.sublistView(f);
    // the font's character map: find the table, then its segment list (format 4)
    var cmap = 0;
    for (var i = 0; i < d.getUint16(4); i++) {
      if (String.fromCharCodes(f, 12 + i * 16, 16 + i * 16) == 'cmap') {
        cmap = d.getUint32(12 + i * 16 + 8);
      }
    }
    final codes = <int>{};
    for (var i = 0; i < d.getUint16(cmap + 2); i++) {
      final t = cmap + d.getUint32(cmap + 4 + i * 8 + 4);
      if (d.getUint16(t) != 4) continue;
      final n = d.getUint16(t + 6) ~/ 2;
      for (var s = 0; s < n; s++) {
        final end = d.getUint16(t + 14 + s * 2),
            start = d.getUint16(t + 16 + n * 2 + s * 2);
        for (var c = start; c <= end && c != 0xffff; c++) {
          codes.add(c);
        }
      }
    }
    for (final i in [
      Symbols.description,
      Symbols.gavel,
      Symbols.monitoring,
      Symbols.newspaper,
    ]) {
      expect(codes, contains(i.codePoint));
    }
    expect(
      File('assets/fonts/LICENSE-material-symbols.txt').readAsStringSync(),
      contains('Apache License'),
    );
  });
}
