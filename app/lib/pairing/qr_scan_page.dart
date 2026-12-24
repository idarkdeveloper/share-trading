import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../theme/tokens.dart';

/// Opens the camera and returns the first QR text it reads.
class QrScanPage extends StatefulWidget {
  const QrScanPage({super.key});
  @override
  State<QrScanPage> createState() => _QrScanPageState();
}

class _QrScanPageState extends State<QrScanPage> {
  bool _done = false;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Tokens.ground,
    appBar: AppBar(
      title: const Text('Scan the code'),
      backgroundColor: Tokens.solid,
    ),
    body: MobileScanner(
      onDetect: (capture) {
        final text = capture.barcodes
            .map((b) => b.rawValue)
            .whereType<String>()
            .firstOrNull;
        if (text == null || _done) return;
        _done = true;
        Navigator.of(context).pop(text);
      },
    ),
  );
}
