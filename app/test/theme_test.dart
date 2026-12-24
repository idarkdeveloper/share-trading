import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/theme/format.dart';
import 'package:app/theme/tokens.dart';

void main() {
  test('token values match the design', () {
    expect(Tokens.ground, const Color(0xFF0B0A0D));
    expect(Tokens.action, const Color(0xFFC0436A));
    expect(Tokens.accentText, const Color(0xFFF4A6BC));
    expect(Tokens.loss, const Color(0xFFFF9A9A));
    expect(Tokens.profit, const Color(0xFF5FE0AC));
    expect(Tokens.warning, const Color(0xFFF8C257));
    expect(Tokens.text, const Color(0xFFF6EEF0));
    expect(Tokens.muted, const Color(0xFFC9B8BF));
    // the darker, more neutral cards of the owner's 2026-12-23 mockup
    expect(Tokens.solid, const Color(0xFF16141A));
    expect(Tokens.glass, const Color.fromRGBO(24, 21, 28, 0.90));
    expect(Tokens.glassDense, const Color.fromRGBO(16, 14, 19, 0.95));
    expect(Tokens.edge, const Color.fromRGBO(255, 255, 255, 0.10));
    expect(Tokens.bar, const Color(0xFF100E14));
    expect(Tokens.blur, 18);
    expect(Tokens.radius, 22);
  });

  test(
    'the bottom bar\'s words and the rose-tinted portfolio card stay readable',
    () {
      // the active and the idle tab, on the bar's own ground
      for (final ink in [Tokens.accentText, Tokens.muted]) {
        expect(
          contrast(ink, Tokens.bar),
          greaterThanOrEqualTo(4.5),
          reason: '$ink on the bar',
        );
      }
      // the portfolio card's wash at its strongest (the top), over a card on the brightest ground
      final card = Color.alphaBlend(
        Tokens.glass,
        Color.alphaBlend(Tokens.glowTop, Tokens.ground),
      );
      final washed = Color.alphaBlend(
        const Color.fromRGBO(150, 46, 78, 0.30),
        card,
      );
      for (final ink in [
        Tokens.text,
        Tokens.muted,
        Tokens.profit,
        Tokens.loss,
        Tokens.warning,
      ]) {
        expect(
          contrast(ink, washed),
          greaterThanOrEqualTo(4.5),
          reason: '$ink on the washed card',
        );
      }
    },
  );

  test('text is readable on the cards over the brightest part of the glow, and on the white-on-violet action', () {
    const inks = [
      Tokens.text,
      Tokens.muted,
      Tokens.accentText,
      Tokens.profit,
      Tokens.loss,
      Tokens.warning,
    ];
    for (final light in [Tokens.glowTop, Tokens.glowMid]) {
      final bare = Color.alphaBlend(light, Tokens.ground);
      // the large primary figure is the one thing that may sit on the bare glow, in the text colour
      expect(contrast(Tokens.text, bare), greaterThanOrEqualTo(4.5));
      // everything else sits on a card, accent-coloured text included
      for (final surface in [
        Color.alphaBlend(Tokens.glass, bare),
        Color.alphaBlend(Tokens.glassDense, bare),
      ]) {
        for (final ink in inks) {
          expect(
            contrast(ink, surface),
            greaterThanOrEqualTo(4.5),
            reason: '$ink on $surface',
          );
        }
      }
    }
    expect(contrast(Tokens.onAccent, Tokens.accent), greaterThanOrEqualTo(4.5));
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
    final card = Color.alphaBlend(
      Tokens.glass,
      Color.alphaBlend(Tokens.glowTop, Tokens.ground),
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
      for (final under in [card, Tokens.solid]) {
        expect(contrast(ink, under), greaterThanOrEqualTo(4.5), reason: word);
      }
    }
  });

  test('action and the solid fallback are readable', () {
    expect(contrast(Tokens.onAction, Tokens.action), greaterThanOrEqualTo(4.5));
    for (final ink in [
      Tokens.text,
      Tokens.muted,
      Tokens.profit,
      Tokens.loss,
      Tokens.warning,
    ]) {
      expect(contrast(ink, Tokens.solid), greaterThanOrEqualTo(4.5));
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
