import 'package:app/stock/lw_chart.dart' show useNativeStockChart;
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/theme/glass.dart';
import 'package:app/theme/tokens.dart';

Widget wrap(
  Widget child, {
  bool reduceEffects = false,
  bool highContrast = false,
  bool overlay = false,
  AppServices? services,
  Size? size,
}) {
  useNativeStockChart(); // a web view cannot run in a widget test
  final body = overlay
      ? Navigator(
          onGenerateRoute: (_) =>
              MaterialPageRoute<void>(builder: (_) => child),
        )
      : child;
  final page = MediaQuery(
    data: MediaQueryData(
      highContrast: highContrast,
      size: size ?? const Size(800, 600),
    ),
    child: Directionality(
      textDirection: TextDirection.ltr,
      child: Localizations(
        locale: const Locale('en'),
        delegates: const [
          DefaultMaterialLocalizations.delegate,
          DefaultWidgetsLocalizations.delegate,
        ],
        child: EffectsScope(
          reduce: reduceEffects,
          child: Theme(
            data: buildTheme(),
            child: Material(color: Colors.transparent, child: body),
          ),
        ),
      ),
    ),
  );
  // the shared services sit above the navigator, as in the app, so pushed screens find them
  return services == null
      ? page
      : ServicesScope(services: services, child: page);
}

/// Makes the test window a real phone size, so a 360-wide test lays out at 360. Call before pumpWidget.
void setScreen(WidgetTester t, Size s) {
  t.view.physicalSize = s;
  t.view.devicePixelRatio = 1.0;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
}
