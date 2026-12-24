import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/theme/tokens.dart';
import 'package:app/widgets/change_chip.dart';
import 'package:app/widgets/sparkline.dart';
import 'package:app/theme/format.dart';

import 'helpers.dart';

void main() {
  test('gain, loss and muted text stay at 4.5:1 on their own faint tint, on every card surface', () {
    for (final light in [Tokens.glowTop, Tokens.glowMid]) {
      final bare = Color.alphaBlend(light, Tokens.ground);
      for (final surface in [
        Color.alphaBlend(Tokens.glass, bare),
        Color.alphaBlend(Tokens.glassDense, bare),
        Tokens.solid,
      ]) {
        for (final ink in [Tokens.profit, Tokens.loss, Tokens.muted]) {
          final chip = Color.alphaBlend(
            ink.withValues(alpha: ChangeChip.tintAlpha),
            surface,
          );
          expect(
            contrast(ink, chip),
            greaterThanOrEqualTo(4.5),
            reason: '$ink on its tint over $surface',
          );
        }
      }
    }
  });

  testWidgets('the chip shows its text, arrow and sign included', (t) async {
    await t.pumpWidget(wrap(const ChangeChip('▲ +0.37%', Tone.profit)));
    expect(find.text('▲ +0.37%'), findsOneWidget);
  });

  testWidgets(
    'a sparkline draws a flat line, two points and many points without error',
    (t) async {
      Future<void> draw(List<double> p) => t.pumpWidget(
        wrap(SizedBox(width: 80, child: Sparkline(p, color: Tokens.profit))),
      );
      await draw([5, 5, 5]);
      await draw([1, 2]);
      await draw([for (var i = 0; i < 200; i++) (i % 7).toDouble()]);
      expect(
        find.descendant(
          of: find.byType(Sparkline),
          matching: find.byType(CustomPaint),
        ),
        findsOneWidget,
      );
      await draw([1]); // fewer than two points draws nothing
      expect(
        find.descendant(
          of: find.byType(Sparkline),
          matching: find.byType(CustomPaint),
        ),
        findsNothing,
      );
      expect(t.takeException(), isNull);
    },
  );
}
