import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/theme/format.dart';
import 'package:app/theme/tokens.dart';

void main() {
  test('token values match the design', () {
    expect(Tokens.ground, const Color(0xFF0C2540));
    expect(Tokens.bar, const Color(0xFF081B30));
    expect(Tokens.edge, const Color(0xFF1D3C5C));
    expect(Tokens.text, const Color(0xFFEEF5FC));
    expect(Tokens.muted, const Color(0xFFA5BDD4));
    expect(Tokens.profit, const Color(0xFF4FE0B0));
    expect(Tokens.loss, const Color(0xFFFF9D7E));
    expect(Tokens.action, const Color(0xFF8FD0FF));
    expect(Tokens.radius, 6);
    expect(buildTheme().textTheme.bodyMedium!.fontFamily, 'Saira');
  });

  test('every ink is readable on every ground', () {
    for (final ground in [Tokens.ground, Tokens.glass, Tokens.bar]) {
      for (final ink in [
        Tokens.text,
        Tokens.muted,
        Tokens.accentText,
        Tokens.profit,
        Tokens.loss,
        Tokens.warning,
      ]) {
        expect(
          contrast(ink, ground),
          greaterThanOrEqualTo(4.5),
          reason: '$ink on $ground',
        );
      }
    }
    expect(contrast(Tokens.onAction, Tokens.action), greaterThanOrEqualTo(4.5));
  });

  testWidgets('a button that is only words is readable as it is drawn', (
    t,
  ) async {
    await t.pumpWidget(
      MaterialApp(
        theme: buildTheme(),
        home: Column(
          children: [
            TextButton(onPressed: () {}, child: const Text('Close')),
            OutlinedButton(onPressed: () {}, child: const Text('Keep')),
          ],
        ),
      ),
    );
    for (final word in ['Close', 'Keep']) {
      final ink = t
          .widget<RichText>(
            find.descendant(
              of: find.text(word),
              matching: find.byType(RichText),
            ),
          )
          .text
          .style!
          .color!;
      for (final under in [Tokens.ground, Tokens.glass]) {
        expect(contrast(ink, under), greaterThanOrEqualTo(4.5), reason: word);
      }
    }
  });

  test('formatInr', () {
    expect(formatInr(1248300), '₹12,48,300');
    expect(formatInr(421.1), '₹421.10');
    expect(formatInr(10000000000), '₹10,00,00,00,000');
    expect(formatInr(0), '₹0');
    expect(formatInr(999), '₹999');
    expect(formatInr(-1150), '−₹1,150');
    for (final v in [
      null,
      double.nan,
      double.infinity,
      double.negativeInfinity,
    ]) {
      expect(formatInr(v), 'Not available');
    }
  });

  test('formatSigned', () {
    expect(formatSigned(8420).text, '▲ +₹8,420');
    expect(formatSigned(-1150), (text: '▼ −₹1,150', tone: Tone.loss));
    expect(formatSigned(0.0068, percent: true).text, '▲ +0.68%');
    expect(formatSigned(-0.0068, percent: true).text, '▼ −0.68%');
    expect(formatSigned(0).tone, Tone.flat);
    expect(formatSigned(null), (text: 'Not available', tone: Tone.none));
    expect(formatSigned(double.nan).tone, Tone.none);
  });

  test('formatIst', () {
    final now = DateTime.utc(2026, 12, 14, 8, 30); // 14:00 IST
    expect(formatIst(DateTime.utc(2026, 12, 14, 8, 12), now), '13:42 IST');
    expect(
      formatIst(DateTime.utc(2026, 12, 12, 10, 5), now),
      '12 Dec, 15:35 IST',
    );
    expect(formatIst(null, now), 'time not known');
    // 19:00 UTC on the 13th is 00:30 IST on the 14th: same IST day as now
    expect(formatIst(DateTime.utc(2026, 12, 13, 19, 0), now), '00:30 IST');
  });
}
