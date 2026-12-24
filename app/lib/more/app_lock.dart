import 'package:biometric_signature/biometric_signature.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../stop/stop_sheet.dart';
import '../theme/tokens.dart';

/// How many approvals are being signed or sent right now. Android's own fingerprint window sends the app to the background
/// for a moment; without this the lock could close over an order that has just been signed.
final approvalsUnderWay = ValueNotifier<int>(0);

/// The longest absence an approval under way excuses. Longer than this locks whatever is going on.
const approvalGrace = Duration(minutes: 2);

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
      promptMessage: 'Unlock NafaNiti',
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
    if (v == null) return null;
    return DateTime.tryParse(v) ??
        DateTime.utc(1970); // unreadable: treat as long ago, so it locks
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
    this.stop,
  });

  /// The Stop panel for the locked screen, given what closes it; null when no server is paired.
  final Widget Function(VoidCallback close)? stop;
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
  bool _checking = true; // covered until the first check has decided
  bool _stopOpen = false; // the Stop panel on the locked screen
  bool _away = false; // in the background right now

  /// When it went there, for an absence no check has judged yet. The stored time alone is not enough: an absence that
  /// begins during a check is not in what that check read.
  DateTime? _leftAt;
  int _check = 0; // only the newest check may decide
  bool _covered = false; // covered while the app is in the background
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
    if (s == AppLifecycleState.inactive || s == AppLifecycleState.paused) {
      setState(
        () => _covered = true,
      ); // the app-switcher picture shows the cover, not the figures
    }
    if (s == AppLifecycleState.paused) {
      _away = true;
      if (!_locked) {
        _leftAt ??= _now(); // the earliest one not judged: never moved forward
      }
    }
    if (s == AppLifecycleState.paused && !_locked && !_checking) {
      _store.write(_now()); // never moved forward while locked: the time away only grows until a good unlock
    }
    if (s == AppLifecycleState.resumed) {
      _away = false;
      setState(() => _checking = true);
      _checkAway();
    }
  }

  Future<void> _checkAway() async {
    final mine = ++_check;
    DateTime? left;
    try {
      left = await _store.read();
    } on Object {
      await _lock(); // cannot tell how long: lock
      return;
    }
    if (!mounted || mine != _check) return; // a newer check decides
    // left again while this was read: that absence is still running, so it is stored (leaving during a check stores
    // nothing) and the return judges it
    if (_away) {
      if (left == null && !_locked) await _store.write(_leftAt);
      return;
    }
    if (_tooLong(left) || _tooLong(_leftAt)) {
      await _lock(since: left == null ? _leftAt : null);
      return;
    }
    setState(() {
      _checking = false;
      _covered = false;
    });
    // this absence is over: kept, its time would lock the app after any brief loss of focus much later. Never while
    // locked: only a good unlock may forget it, or a restart would open without asking
    if (_locked) return;
    _leftAt = null;
    if (left != null) await _store.write(null);
  }

  bool _tooLong(DateTime? left) {
    if (left == null) return false;
    final away = _now().difference(left);
    if (away.isNegative) return true; // the clock went back: cannot tell
    if (approvalsUnderWay.value > 0 && away < approvalGrace) return false;
    return away >= Duration(minutes: widget.lockMinutes);
  }

  /// Closes, then stores [since] when nothing is stored for this absence: a restart while locked must start locked.
  Future<void> _lock({DateTime? since}) async {
    if (!mounted) return;
    setState(
      () => _locked = true,
    ); // closed first; opened only by a good answer
    if (since != null) await _keep(since);
    bool canAsk;
    try {
      canAsk = await widget.authenticator.available();
    } on Object {
      canAsk = true; // could not tell: stay locked
    }
    canAsk ? await _ask() : await _open();
  }

  Future<void> _ask() async {
    bool ok;
    try {
      ok = await widget.authenticator.authenticate();
    } on Object {
      ok = false;
    }
    if (ok) await _open();
  }

  /// Opens. Everything changes in this one step, before the store is touched: leaving a moment later is then an ordinary
  /// absence, stored after this. Already in the background again is a new absence, and stays covered.
  Future<void> _open() async {
    if (!mounted) return;
    setState(() {
      _locked = false;
      _stopOpen = false;
      _checking = false;
      _covered = _away;
      _leftAt = _away ? _now() : null;
    });
    await _keep(_leftAt);
  }

  /// A store that fails changes nothing here: an old time left behind can only lock.
  Future<void> _keep(DateTime? t) async {
    try {
      await _store.write(t);
    } on Object {
      // see above
    }
  }

  bool get _hidden => _locked || _checking || _covered;

  @override
  Widget build(BuildContext context) => Stack(
    children: [
      // kept alive (so nothing is lost) but not drawn, not tappable and not readable while hidden
      Offstage(
        offstage: _hidden,
        child: ExcludeSemantics(excluding: _hidden, child: widget.child),
      ),
      if (_hidden)
        Positioned.fill(
          child: BlockSemantics(
            child: Material(
              color: Tokens.ground,
              child: Center(
                child: !_locked
                    ? const SizedBox.shrink()
                    : _stopOpen && widget.stop != null
                    ? SafeArea(
                        child: widget.stop!(
                          () => setState(() => _stopOpen = false),
                        ),
                      )
                    : Column(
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
                          FilledButton(
                            onPressed: _ask,
                            child: const Text('Unlock'),
                          ),
                          // stopping needs no fingerprint anywhere in the app, so the lock must not take it away
                          if (widget.stop != null) ...[
                            const SizedBox(height: 28),
                            StopChip(
                              onTap: () => setState(() => _stopOpen = true),
                            ),
                          ],
                        ],
                      ),
              ),
            ),
          ),
        ),
    ],
  );
}
