import 'package:flutter/widgets.dart';

import 'app.dart';
import 'more/app_update.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(ShareTradeApp(platform: Platform(update: AppUpdate())));
}
