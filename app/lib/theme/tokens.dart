import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

/// The look, as named values. Same numbers as trading_agent/ui/next/styles/tokens.css.
class Tokens {
  Tokens._();
  // The phone's look (owner's mockup, 2026-12-23): a near-black ground with only a faint rose tint at the very top, dark
  // neutral cards with a thin cool edge, and a rose accent. Text sits on a darker ground than before, so every contrast
  // theme_test.dart checks only improves.
  static const Color ground = Color(0xFF0B0A0D);
  static const Color glowTop = Color.fromRGBO(150, 50, 84, 0.20);
  static const Color glowMid = Color.fromRGBO(84, 32, 58, 0.08);

  /// What the faint tint settles into: almost nothing, so the lower screen is the plain ground.
  static const Color wash = Color.fromRGBO(60, 26, 44, 0.04);
  static const Color glass = Color.fromRGBO(24, 21, 28, 0.90);
  static const Color glassDense = Color.fromRGBO(16, 14, 19, 0.95);
  static const Color edge = Color.fromRGBO(255, 255, 255, 0.10);
  static const Color solid = Color(0xFF16141A);

  /// The bottom bar's own ground: a shade above the page so the bar reads as a separate strip.
  static const Color bar = Color(0xFF100E14);
  static const Color text = Color(0xFFF6EEF0);
  static const Color muted = Color(0xFFC9B8BF);
  static const Color accent = Color(0xFFC0436A);
  static const Color accentText = Color(
    0xFFF4A6BC,
  ); // violet used as text, on cards only
  static const Color onAccent = Color(0xFFFFFFFF);
  static const Color action = accent;
  static const Color onAction = onAccent;
  static const Color profit = Color(0xFF5FE0AC);
  static const Color loss = Color(0xFFFF9A9A);
  static const Color warning = Color(0xFFF8C257);
  static const double blur = 18;
  static const double radius = 22;
  static const double minTouch = 44;
}

/// WCAG contrast ratio of two opaque colours.
double contrast(Color a, Color b) {
  final hi = math.max(a.computeLuminance(), b.computeLuminance());
  final lo = math.min(a.computeLuminance(), b.computeLuminance());
  return (hi + 0.05) / (lo + 0.05);
}

const List<FontFeature> tabular = [FontFeature.tabularFigures()];

ThemeData buildTheme() {
  const scheme = ColorScheme.dark(
    surface: Tokens.ground,
    primary: Tokens.action,
    onPrimary: Tokens.onAction,
    onSurface: Tokens.text,
    error: Tokens.loss,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: Colors.transparent,
    fontFamily: 'Inter',
    // words on the page are the light rose; the accent itself is only for fills, and too dark to read as text
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(foregroundColor: Tokens.accentText),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(foregroundColor: Tokens.accentText),
    ),
    textTheme: const TextTheme(
      bodyMedium: TextStyle(
        fontSize: 14,
        color: Tokens.text,
        fontFeatures: tabular,
      ),
      bodySmall: TextStyle(
        fontSize: 12,
        color: Tokens.muted,
        fontFeatures: tabular,
      ),
      titleMedium: TextStyle(
        fontSize: 16,
        fontWeight: FontWeight.w600,
        color: Tokens.text,
      ),
      displaySmall: TextStyle(
        fontSize: 38,
        fontWeight: FontWeight.w700,
        color: Tokens.text,
        fontFeatures: tabular,
      ),
    ),
  );
}
