import 'package:material_ui/material_ui.dart';
import 'package:app/theme/glass.dart';
import 'package:app/theme/tokens.dart';

Widget wrap(Widget child, {bool reduceEffects = false, bool highContrast = false}) => MediaQuery(
      data: MediaQueryData(highContrast: highContrast),
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: EffectsScope(
          reduce: reduceEffects,
          child: Theme(data: buildTheme(), child: Material(color: Colors.transparent, child: child)),
        ),
      ),
    );
