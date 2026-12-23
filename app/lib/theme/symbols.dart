import 'package:material_ui/material_ui.dart';

/// Icons from Google's Material Symbols (Rounded) that the bundled Material Icons do not have in this style. The font file
/// is in the app and holds only these: an icon added here needs the file downloaded again from Google Fonts with its name.
abstract final class Symbols {
  static const _font = 'MaterialSymbolsRounded';
  static const description = IconData(0xe873, fontFamily: _font);
  static const gavel = IconData(0xe90e, fontFamily: _font);
  static const monitoring = IconData(0xf190, fontFamily: _font);
  static const newspaper = IconData(0xeb81, fontFamily: _font);
}
