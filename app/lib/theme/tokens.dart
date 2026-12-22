import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

/// The look, as named values. Same numbers as trading_agent/ui/next/styles/tokens.css.
class Tokens {
  Tokens._();
  // The phone's look (owner's choice, 2026-12-15): near-black ground, a static rose glow from the top, frosted cards,
  // a rose accent. The glow is strong (0.60, as in the owner's reference pictures) because only the main text
  // colour sits on it; muted, coloured and status text sit on cards. theme_test.dart keeps all of it at 4.5:1 or better.
  static const Color ground = Color(0xFF0B0A0D);
  static const Color glowTop = Color.fromRGBO(214, 128, 140, 0.60);
  static const Color glowMid = Color.fromRGBO(122, 62, 92, 0.40);

  /// The deep plum the glow settles into over the lower half of the screen (the owner's mockup, 2026-12-22). It is fainter
  /// than [glowMid], so it can only be darker than the lightest ground theme_test.dart already checks text against.
  static const Color wash = Color.fromRGBO(98, 38, 70, 0.30);
  static const Color glass = Color.fromRGBO(38, 30, 38, 0.62);
  static const Color glassDense = Color.fromRGBO(20, 16, 20, 0.86);
  static const Color edge = Color.fromRGBO(255, 225, 232, 0.18);
  static const Color solid = Color(0xFF1B161B);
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
