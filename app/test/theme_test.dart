import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/theme/format.dart';
import 'package:app/theme/tokens.dart';

void main() {
  test('token values match the design', () {
    expect(Tokens.ground, const Color(0xFF0C1322));
    expect(Tokens.action, const Color(0xFF2563EB));
    expect(Tokens.loss, const Color(0xFFFF9A9A));
    expect(Tokens.profit, const Color(0xFF5FE0AC));
    expect(Tokens.warning, const Color(0xFFF8C257));
    expect(Tokens.text, const Color(0xFFEDF3FB));
    expect(Tokens.muted, const Color(0xFFB4C2D6));
    expect(Tokens.solid, const Color(0xFF182438));
    expect(Tokens.glass, const Color.fromRGBO(40, 62, 104, 0.45));
    expect(Tokens.glassDense, const Color.fromRGBO(13, 21, 38, 0.80));
    expect(Tokens.edge, const Color.fromRGBO(190, 212, 245, 0.26));
    expect(Tokens.blur, 18);
    expect(Tokens.radius, 20);
  });

  test('text is readable on glass over each light', () {
    const lights = [Tokens.lightBlue, Tokens.lightTeal, Tokens.lightIndigo];
    for (final light in lights) {
      final bare = Color.alphaBlend(light, Tokens.ground);
      for (final surface in [
        bare,
        Color.alphaBlend(Tokens.glass, bare),
        Color.alphaBlend(Tokens.glassDense, bare),
      ]) {
        for (final ink in [
          Tokens.text,
          Tokens.muted,
          Tokens.profit,
          Tokens.loss,
          Tokens.warning,
        ]) {
          expect(
            contrast(ink, surface),
            greaterThanOrEqualTo(4.5),
            reason: '$ink on $surface',
          );
        }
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
