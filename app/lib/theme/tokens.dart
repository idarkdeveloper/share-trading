import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

/// The look, as named values. Same numbers as trading_agent/ui/next/styles/tokens.css.
class Tokens {
  Tokens._();
  static const Color ground = Color(0xFF0C1322);
  static const Color lightBlue = Color.fromRGBO(59, 130, 246, 0.40);
  static const Color lightTeal = Color.fromRGBO(73, 214, 160, 0.26);
  static const Color lightIndigo = Color.fromRGBO(99, 102, 241, 0.34);
  static const Color glass = Color.fromRGBO(40, 62, 104, 0.45);
  static const Color glassDense = Color.fromRGBO(13, 21, 38, 0.80);
  static const Color edge = Color.fromRGBO(190, 212, 245, 0.26);
  static const Color solid = Color(0xFF182438);
  static const Color text = Color(0xFFEDF3FB);
  static const Color muted = Color(0xFFB4C2D6);
  static const Color action = Color(0xFF2563EB);
  static const Color onAction = Color(0xFFFFFFFF);
  static const Color profit = Color(0xFF5FE0AC);
  static const Color loss = Color(0xFFFF9A9A);
  static const Color warning = Color(0xFFF8C257);
  static const double blur = 18;
  static const double radius = 20;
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
