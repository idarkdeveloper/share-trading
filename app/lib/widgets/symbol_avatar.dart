import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// A round badge with a company's initials, standing in for its logo (a logo needs a licensed image source). The ink is
/// picked from the symbol, so a share always looks the same. Every ink is at least 4.5:1 on the badge (see
/// symbol_avatar_test.dart).
class SymbolAvatar extends StatelessWidget {
  const SymbolAvatar({
    super.key,
    required this.symbol,
    this.name,
    this.size = 36,
  });
  final String symbol;
  final String? name;
  final double size;

  static const inks = [
    Color(0xFF1F4FBF),
    Color(0xFF096B4F),
    Color(0xFFB3261E),
    Color(0xFF6B3FA0),
    Color(0xFF8F5000),
    Color(0xFF0E6E8C),
  ];

  static const _filler = {
    'limited',
    'ltd',
    'ltd.',
    'corporation',
    'corp',
    'corp.',
    'inc',
    'inc.',
    'of',
    'the',
    'and',
    '&',
  };

  static String _first(String s, int n) =>
      String.fromCharCodes(s.runes.take(n)).toUpperCase();

  /// "Hindustan Unilever Limited" gives HU, "Infosys Limited" gives IN; with no name it is the symbol's first two letters.
  static String initials(String symbol, String? name) {
    final words = (name ?? '')
        .split(RegExp(r'\s+'))
        .where((w) => w.isNotEmpty && !_filler.contains(w.toLowerCase()))
        .toList();
    if (words.length >= 2) return _first(words[0], 1) + _first(words[1], 1);
    if (words.length == 1) return _first(words.first, 2);
    return _first(symbol, 2);
  }

  static Color inkFor(String symbol) {
    var h = 0;
    for (final c in symbol.codeUnits) {
      h = (h * 31 + c) & 0x7fffffff;
    }
    return inks[h % inks.length];
  }

  @override
  Widget build(BuildContext context) {
    final t = initials(symbol, name);
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        padding: EdgeInsets.all(size * 0.1),
        alignment: Alignment.center,
        decoration: const BoxDecoration(
          shape: BoxShape.circle,
          color: Tokens.text,
        ),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(
            t.isEmpty ? '?' : t,
            maxLines: 1,
            style: TextStyle(
              fontSize: size * 0.38,
              fontWeight: FontWeight.w700,
              color: inkFor(symbol),
              height: 1,
            ),
          ),
        ),
      ),
    );
  }
}
