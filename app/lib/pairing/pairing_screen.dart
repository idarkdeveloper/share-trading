import 'package:material_ui/material_ui.dart';

import '../data/api_client.dart';
import '../data/secret_store.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import 'device_key.dart';
import 'pair_link.dart';
import 'pairing_controller.dart';
import 'qr_scan_page.dart';

/// First run: get the link (scan or paste), say plainly what will happen, pair, show the code to type on the server.
class PairingScreen extends StatefulWidget {
  const PairingScreen({
    super.key,
    required this.secrets,
    required this.key_,
    required this.apiFor,
    required this.onPaired,
    this.scan,
    this.onTryDemo,
    this.onCode,
  });

  /// Saves the connection and the code before the code is shown (see PairingController.onCode).
  final Future<void> Function(PairLink link, String fingerprint)? onCode;
  final SecretStore secrets;
  final DeviceKey key_;
  final ApiClient Function(PairLink link) apiFor;
  final void Function(PairLink link) onPaired;
  final Future<String?> Function(BuildContext)? scan;
  final VoidCallback?
  onTryDemo; // runs the app on invented data, with no server

  @override
  State<PairingScreen> createState() => _PairingScreenState();
}

class _PairingScreenState extends State<PairingScreen> {
  final _paste = TextEditingController();
  PairingController? _c;
  String? _error;

  @override
  void dispose() {
    _paste.dispose();
    _c?.dispose();
    super.dispose();
  }

  void _use(String text) {
    final link = parsePairLink(text);
    if (link == null) {
      setState(
        () => _error = 'That is not a valid pairing link. Run app-device add on the server (the name may use letters, digits, dot, dash and underscore) and scan its code.',
      );
      return;
    }
    _paste.clear(); // the pasted text holds the secret
    setState(() {
      _error = null;
      _c = PairingController(
        link: link,
        secrets: widget.secrets,
        key: widget.key_,
        api: widget.apiFor(link),
        onCode: widget.onCode,
      )..addListener(() => setState(() {}));
    });
  }

  Future<void> _scan() async {
    final text =
        await (widget.scan ??
            (c) => Navigator.of(c).push<String>(
              MaterialPageRoute(builder: (_) => const QrScanPage()),
            ))(context);
    if (text != null) _use(text);
  }

  Widget _title(String s) => Text(
    s,
    style: const TextStyle(
      fontSize: 16,
      fontWeight: FontWeight.w600,
      color: Tokens.text,
    ),
  );
  Widget _body(String s, {Color color = Tokens.muted}) =>
      Text(s, style: TextStyle(fontSize: 14, color: color, height: 1.4));
  Widget _button(String label, VoidCallback onTap) => SizedBox(
    width: double.infinity,
    height: Tokens.minTouch + 4,
    child: FilledButton(onPressed: onTap, child: Text(label)),
  );

  List<Widget> _content() {
    final c = _c;
    if (c == null) {
      return [
        _title('Pair this phone'),
        const SizedBox(height: 8),
        _body(
          'On the server run: app-device add <a name> --server http://<server address>:8789. It prints a code. Scan it here.',
        ),
        const SizedBox(height: 16),
        _button('Scan the code', _scan),
        const SizedBox(height: 16),
        TextField(
          controller: _paste,
          obscureText: true, // never show the secret
          style: const TextStyle(color: Tokens.text),
          decoration: const InputDecoration(
            labelText: 'Or paste the link',
            labelStyle: TextStyle(color: Tokens.muted),
          ),
          onSubmitted: _use,
        ),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: () => _use(_paste.text),
          child: const Text('Use this link'),
        ),
        if (widget.onTryDemo != null) ...[
          const SizedBox(height: 16),
          TextButton(
            style: TextButton.styleFrom(
              minimumSize: const Size(double.infinity, Tokens.minTouch),
            ),
            onPressed: widget.onTryDemo,
            child: const Text(
              'Try with sample data (nothing real)',
              style: TextStyle(color: Tokens.accentText),
            ),
          ),
        ],
        if (_error != null)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: _body(_error!, color: Tokens.loss),
          ),
      ];
    }
    switch (c.phase) {
      case PairPhase.ask:
        return [
          _title('Pair this phone?'),
          const SizedBox(height: 8),
          _body('Server: ${c.link.api.host}\nDevice name: ${c.link.name}'),
          const SizedBox(height: 8),
          _body(
            'This phone will be able to look, and to stop trading. It cannot approve an order until you confirm it on the server.',
          ),
          const SizedBox(height: 16),
          _button('Pair this phone', c.pair),
        ];
      case PairPhase.working:
        return [
          _title('Pairing'),
          const SizedBox(height: 12),
          const LinearProgressIndicator(),
          const SizedBox(height: 8),
          _body(
            'Making the key and asking the server. This takes a few seconds.',
          ),
        ];
      case PairPhase.showCode:
        return [
          PhoneCode(name: c.link.name, fingerprint: c.fingerprint!),
          const SizedBox(height: 16),
          _button('Continue', () => widget.onPaired(c.link)),
        ];
      case PairPhase.mismatch:
        return [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: const Color(0xFF3A1620),
              border: Border.all(color: Tokens.loss, width: 2),
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Text(
              mismatchWarning,
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: Tokens.loss,
              ),
            ),
          ),
          const SizedBox(height: 16),
          _button('Back', () => setState(() => _c = null)),
        ];
      case PairPhase.lookOnly:
        return [
          _title('Paired for looking'),
          const SizedBox(height: 8),
          _body(noFingerprintNote),
          const SizedBox(height: 16),
          _button('Continue', () => widget.onPaired(c.link)),
        ];
      case PairPhase.failed:
        return [
          _title('Pairing did not work'),
          const SizedBox(height: 8),
          _body(c.failure ?? 'Something went wrong.', color: Tokens.loss),
          const SizedBox(height: 16),
          _button('Start again', () => setState(() => _c = null)),
        ];
    }
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Glass(
        dense: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: _content(),
        ),
      ),
    ),
  );
}

/// This phone's code and the command to type on the server.
class PhoneCode extends StatelessWidget {
  const PhoneCode({super.key, required this.name, required this.fingerprint});
  final String name, fingerprint;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      const Text(
        'Type this code on the server',
        style: TextStyle(
          fontSize: 16,
          fontWeight: FontWeight.w600,
          color: Tokens.text,
        ),
      ),
      const SizedBox(height: 12),
      Semantics(
        label: 'Code $fingerprint',
        child: ExcludeSemantics(
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              fingerprint,
              style: const TextStyle(
                fontSize: 28,
                fontWeight: FontWeight.w700,
                color: Tokens.text,
                letterSpacing: 1.5,
              ),
            ),
          ),
        ),
      ),
      const SizedBox(height: 12),
      SelectableText(
        'app-device confirm $name $fingerprint',
        style: const TextStyle(fontSize: 14, color: Tokens.text),
      ),
      const SizedBox(height: 12),
      const Text(
        'Type the code shown HERE, never one copied from the server. Until you do, this phone can look and stop but cannot approve.',
        style: TextStyle(fontSize: 14, color: Tokens.muted, height: 1.4),
      ),
    ],
  );
}

/// The code again, after Android closed the app while it was showing.
class CodeAgainScreen extends StatelessWidget {
  const CodeAgainScreen({
    super.key,
    required this.name,
    required this.fingerprint,
    required this.onContinue,
  });
  final String name, fingerprint;
  final VoidCallback onContinue;

  @override
  Widget build(BuildContext context) => SafeArea(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Glass(
        dense: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            PhoneCode(name: name, fingerprint: fingerprint),
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              height: Tokens.minTouch + 4,
              child: FilledButton(
                onPressed: onContinue,
                child: const Text('Continue'),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}
