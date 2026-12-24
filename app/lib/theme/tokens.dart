import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

/// The look, as named values. Same numbers as trading_agent/ui/next/styles/tokens.css.
class Tokens {
  Tokens._();
  // Look 1, "Zero line" (owner's pick, 2026-12-24): one deep blue ground, flat panels with thin lines, square corners.
  // Gains are mint and losses coral; sky blue is only for what you can tap.
  static const Color ground = Color(0xFF0C2540);
  static const Color glass = Color(0xFF0F2B49);
  static const Color glassDense = bar;
  static const Color edge = Color(0xFF1D3C5C);
  static const Color solid = glass;

  /// The darker ground of the bottom bar and the charts.
  static const Color bar = Color(0xFF081B30);
  static const Color text = Color(0xFFEEF5FC);
  static const Color muted = Color(0xFFA5BDD4);
  static const Color accent = Color(0xFF8FD0FF);
  static const Color accentText = accent;
  static const Color onAccent = Color(0xFF071A2E);
  static const Color action = accent;
  static const Color onAction = onAccent;
  static const Color profit = Color(0xFF4FE0B0);
  static const Color loss = Color(0xFFFF9D7E);
  static const Color warning = Color(0xFFF8C257);
  static const double radius = 6;
  static const double minTouch = 44;
}

/// WCAG contrast ratio of two opaque colours.
double contrast(Color a, Color b) {
  final hi = math.max(a.computeLuminance(), b.computeLuminance());
  final lo = math.min(a.computeLuminance(), b.computeLuminance());
  return (hi + 0.05) / (lo + 0.05);
}

const List<FontFeature> tabular = [FontFeature.tabularFigures()];

const _square = RoundedRectangleBorder(
  borderRadius: BorderRadius.all(Radius.circular(Tokens.radius)),
);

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
    fontFamily: 'Saira',
    // Saira has no arrows or triangles; Inter draws those
    fontFamilyFallback: const ['Inter'],
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: Tokens.accentText,
        shape: _square,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: Tokens.accentText,
        shape: _square,
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(shape: _square),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(shape: _square),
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
