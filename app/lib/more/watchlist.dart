import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

final _symbolRe = RegExp(r'^[A-Z0-9&._-]{1,20}$');
const maxWatched = 30;

/// The shares the owner starred. Kept on the phone only; it never goes to the server.
class Watchlist extends ChangeNotifier {
  static const _k = 'watchlist';
  List<String> symbols = [];

  bool has(String s) => symbols.contains(s.toUpperCase());

  Future<void> load() async {
    final saved =
        (await SharedPreferences.getInstance()).getStringList(_k) ?? const [];
    symbols = [
      for (final s in saved)
        if (_symbolRe.hasMatch(s)) s,
    ].take(maxWatched).toList();
    notifyListeners();
  }

  /// Adds or removes. Returns false when the list is full or the code is not a share code.
  Future<bool> toggle(String symbol) async {
    final s = symbol.toUpperCase();
    if (!_symbolRe.hasMatch(s)) return false;
    if (symbols.contains(s)) {
      symbols = [...symbols]..remove(s);
    } else {
      if (symbols.length >= maxWatched) return false;
      symbols = [...symbols, s];
    }
    notifyListeners();
    await (await SharedPreferences.getInstance()).setStringList(_k, symbols);
    return true;
  }
}
