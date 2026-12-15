import 'package:material_ui/material_ui.dart';
import 'theme/glass.dart';
import 'theme/tokens.dart';

void main() => runApp(const ShareTradeApp());

/// Placeholder shell; the real dock and screens arrive in Task 4.
class ShareTradeApp extends StatelessWidget {
  const ShareTradeApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Share Trade',
        theme: buildTheme(),
        debugShowCheckedModeBanner: false,
        home: const AppGround(
          child: Center(child: Text('Share Trade', style: TextStyle(fontSize: 16, color: Tokens.text))),
        ),
      );
}
