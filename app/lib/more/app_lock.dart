import 'package:biometric_signature/biometric_signature.dart';
import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

abstract class Authenticator {
  /// False when the phone has neither a fingerprint nor a screen lock: then there is nothing to ask for.
  Future<bool> available();
  Future<bool> authenticate();
}

class PhoneAuthenticator implements Authenticator {
  final BiometricSignature _p = BiometricSignature();
  @override
  Future<bool> available() async => await _p.isDeviceLockSet();
  @override
  Future<bool> authenticate() async {
    final r = await _p.simplePrompt(
      promptMessage: 'Unlock Share Trade',
      config: SimplePromptConfig(allowDeviceCredentials: true),
    );
    return r.success == true;
  }
}

/// Covers the app and asks for the fingerprint or screen lock when it is reopened after [lockMinutes] away.
class AppLockGate extends StatefulWidget {
  const AppLockGate({
    super.key,
    required this.child,
    required this.lockMinutes,
    required this.authenticator,
    this.now,
  });
  final Widget child;
  final int lockMinutes;
  final Authenticator authenticator;
  final DateTime Function()? now;

  @override
  State<AppLockGate> createState() => _AppLockGateState();
}

class _AppLockGateState extends State<AppLockGate> with WidgetsBindingObserver {
  DateTime? _leftAt;
  bool _locked = false;

  DateTime _now() => (widget.now ?? DateTime.now)();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused) _leftAt = _now();
    if (s == AppLifecycleState.resumed && _leftAt != null) {
      final away = _now().difference(_leftAt!);
      _leftAt = null;
      if (away >= Duration(minutes: widget.lockMinutes)) _lock();
    }
  }

  Future<void> _lock() async {
    if (!await widget.authenticator.available()) return;
    if (!mounted) return;
    setState(() => _locked = true);
    await _ask();
  }

  Future<void> _ask() async {
    final ok = await widget.authenticator.authenticate();
    if (ok && mounted) setState(() => _locked = false);
  }

  @override
  Widget build(BuildContext context) => Stack(
    children: [
      widget.child,
      if (_locked)
        Positioned.fill(
          child: Material(
            color: Tokens.ground,
            child: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(
                    Icons.lock_outline_rounded,
                    size: 40,
                    color: Tokens.muted,
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'Locked',
                    style: TextStyle(fontSize: 16, color: Tokens.text),
                  ),
                  const SizedBox(height: 16),
                  FilledButton(onPressed: _ask, child: const Text('Unlock')),
                ],
              ),
            ),
          ),
        ),
    ],
  );
}
