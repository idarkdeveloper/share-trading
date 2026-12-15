import 'package:material_ui/material_ui.dart';
import 'package:app/theme/glass.dart';
import 'package:app/theme/tokens.dart';

Widget wrap(Widget child, {bool reduceEffects = false, bool highContrast = false, bool overlay = false}) => MediaQuery(
      data: MediaQueryData(highContrast: highContrast),
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: Localizations(
          locale: const Locale('en'),
          delegates: const [DefaultMaterialLocalizations.delegate, DefaultWidgetsLocalizations.delegate],
          child: EffectsScope(
            reduce: reduceEffects,
            child: Theme(data: buildTheme(), child: Material(color: Colors.transparent, child: overlay ? Overlay(initialEntries: [OverlayEntry(builder: (_) => child)]) : child)),
          ),
        ),
      ),
    );
