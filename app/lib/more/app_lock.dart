import 'package:biometric_signature/biometric_signature.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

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

/// Remembers when the app was left, so a full restart cannot skip the lock.
abstract class LeftAtStore {
  Future<DateTime?> read();
  Future<void> write(DateTime? t);
}

class PrefsLeftAtStore implements LeftAtStore {
  static const _k = 'lock:leftAt';
  @override
  Future<DateTime?> read() async {
    final v = (await SharedPreferences.getInstance()).getString(_k);
    return v == null ? null : DateTime.tryParse(v);
  }

  @override
  Future<void> write(DateTime? t) async {
    final p = await SharedPreferences.getInstance();
    t == null
        ? await p.remove(_k)
        : await p.setString(_k, t.toUtc().toIso8601String());
  }
}

class MemoryLeftAtStore implements LeftAtStore {
  DateTime? value;
  @override
  Future<DateTime?> read() async => value;
  @override
  Future<void> write(DateTime? t) async => value = t;
}

/// Covers the app and asks for the fingerprint or screen lock when it is reopened after [lockMinutes] away.
/// Fails closed: it locks first and asks second, and any error leaves it locked. A phone with no screen lock at all
/// cannot be asked, so it is not locked.
class AppLockGate extends StatefulWidget {
  const AppLockGate({
    super.key,
    required this.child,
    required this.lockMinutes,
    required this.authenticator,
    this.now,
    this.store,
  });
  final Widget child;
  final int lockMinutes;
  final Authenticator authenticator;
  final DateTime Function()? now;
  final LeftAtStore? store;

  @override
  State<AppLockGate> createState() => _AppLockGateState();
}

class _AppLockGateState extends State<AppLockGate> with WidgetsBindingObserver {
  bool _locked = false;
  late final LeftAtStore _store = widget.store ?? PrefsLeftAtStore();

  DateTime _now() => (widget.now ?? DateTime.now)();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _checkAway(); // a cold start counts too: the time of the last pause was saved
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused) _store.write(_now());
    if (s == AppLifecycleState.resumed) _checkAway();
  }

  Future<void> _checkAway() async {
    final left = await _store.read();
    if (left == null) return;
    if (_now().difference(left) >= Duration(minutes: widget.lockMinutes)) {
      await _lock();
    }
  }

  Future<void> _lock() async {
    if (_locked || !mounted) return;
    setState(
      () => _locked = true,
    ); // closed first; opened only by a good answer
    bool canAsk;
    try {
      canAsk = await widget.authenticator.available();
    } on Object {
      canAsk = true; // could not tell: stay locked
    }
    if (!canAsk) {
      if (mounted) setState(() => _locked = false);
      return;
    }
    await _ask();
  }

  Future<void> _ask() async {
    bool ok;
    try {
      ok = await widget.authenticator.authenticate();
    } on Object {
      ok = false;
    }
    if (ok) {
      await _store.write(null);
      if (mounted) setState(() => _locked = false);
    }
  }

  @override
  Widget build(BuildContext context) => Stack(
    children: [
      // kept alive (so nothing is lost) but not drawn, not tappable and not readable while locked
      Offstage(
        offstage: _locked,
        child: ExcludeSemantics(excluding: _locked, child: widget.child),
      ),
      if (_locked)
        Positioned.fill(
          child: BlockSemantics(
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
        ),
    ],
  );
}
