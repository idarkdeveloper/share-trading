import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart' as act;
import '../data/json_read.dart';
import '../data/view_store.dart';
import '../more/app_lock.dart' show approvalsUnderWay;
import '../pairing/device_key.dart';
import 'order_outcome.dart';
import 'pending_store.dart';

enum ApproveState {
  loading,
  ready,
  blocked,
  expired,
  signing,
  sending,
  placed,
  refused,
  unknown,
  rejected,
  cannotApprove,
}

const mismatchSentence =
    'The order does not match what the offers list showed. Nothing was signed.';
const notListedSentence =
    'This order is not in the server\'s offers list. Nothing was signed. Review it again in a moment.';

/// The server refuses a signature made more than 5 minutes from its own time; this stops a little before that.
const maxClockError = Duration(minutes: 4);

const noKeySentence = 'This phone cannot approve yet. Pair it on the server.';

String _isoZ(DateTime t) {
  final u = t.toUtc();
  String two(int n) => n.toString().padLeft(2, '0');
  return '${u.year.toString().padLeft(4, '0')}-${two(u.month)}-${two(u.day)}T${two(u.hour)}:${two(u.minute)}:${two(u.second)}Z';
}

/// Review, place and reject one offer. It decides nothing: it shows what the bridge reviewed, signs exactly what the
/// bridge said it would sign, and the engine re-checks everything. One approve per review code, never resent.
class ApproveController extends ChangeNotifier {
  ApproveController({
    required this.offerId,
    required this.actions,
    required this.key,
    required this.offers,
    required this.mode,
    required this.pending,
    DateTime Function()? now,
    this.checkEvery = const Duration(seconds: 5),
    this.checkFor = const Duration(minutes: 3),
  }) : _now = now ?? DateTime.now;

  final String offerId;
  final act.ActionClient actions;
  final DeviceKey key;
  final ViewStore offers;
  final ViewStore mode;
  final PendingStore pending;
  final DateTime Function() _now;
  final Duration checkEvery;
  final Duration checkFor;

  ApproveState state = ApproveState.loading;
  Json? review;
  String? message;

  /// A second line under [message]: what to check.
  String? hint;

  /// The order as last heard of: the approve's own answer, then the offers list once that is at least as far on.
  Json? order;
  String? _unknownSentence;
  Duration? timeLeft;
  DateTime? reviewedAt;
  String? _code;
  DateTime? _codeUntil;
  bool _approving = false;
  bool _rejecting = false;
  bool _disposed = false;
  Timer? _checkTimer;

  void _set(ApproveState s, [String? m]) {
    if (_disposed) return;
    state = s;
    message = m;
    hint = null;
    notifyListeners();
  }

  /// The offer as the offers list has it (open first, then recent).
  Json? get listed {
    for (final k in ['open', 'recent']) {
      for (final o in rowsAt(offers.state.data, k)) {
        if (strAt(o, 'id') == offerId) return o;
      }
    }
    return null;
  }

  /// 'dry' (the practice account), 'live' (real money), or null when nothing says.
  String? get orderMode =>
      strAt(order, 'mode') ??
      strAt(review?['sign'], 'mode') ??
      strAt(listed, 'mode');
  bool get dry => orderMode == 'dry';

  /// Refused, and the offer is still open on the server: looking again is safe, and needs a new review and fingerprint.
  bool get canReviewAgain =>
      state == ApproveState.blocked ||
      state == ApproveState.cannotApprove ||
      (state == ApproveState.refused &&
          offers.state.fromServer &&
          strAt(listed, 'status') == 'pending');

  /// What is wrong with this phone's clock, or null.
  String? get clockProblem {
    final off = offers.state.skew ?? mode.state.skew;
    if (off == null || off.abs() <= maxClockError) return null;
    final m = off.abs().inMinutes;
    final by = m >= 120 ? '${(m / 60).round()} hours' : '$m minutes';
    return 'This phone\'s clock is about $by ${off.isNegative ? 'behind' : 'ahead of'} the server\'s. Check the clock: turn on automatic date and time, then review again. Nothing was signed.';
  }

  bool get canPlace => state == ApproveState.ready && !_approving;

  DateTime? get expiresAt {
    final s =
        strAt(listed, 'expires_at') ??
        strAt(mapAt(review, 'offer'), 'expires_at');
    return s == null ? null : DateTime.tryParse(s);
  }

  /// Called every second by the screen. Reaching zero is final.
  void tick() {
    final e = expiresAt;
    if (e == null) return;
    final left = e.difference(_now());
    timeLeft = left.isNegative ? Duration.zero : left;
    if (left.isNegative &&
        (state == ApproveState.ready ||
            state == ApproveState.blocked ||
            state == ApproveState.cannotApprove)) {
      _code = null;
      _set(ApproveState.expired, clockProblem ?? 'This offer has expired');
    } else {
      notifyListeners();
    }
  }

  Future<void> load() async {
    if (_loading || _approving) return;
    _loading = true;
    try {
      await _load();
    } finally {
      _loading = false;
    }
  }

  bool _loading = false;

  Future<void> _load() async {
    _code = null;
    _set(ApproveState.loading);
    if (await pending.sentRequestFor(offerId) != null) {
      await checkStatus(); // an approval was already sent: look at what happened, never use the old code
      _autoCheck();
      return;
    }
    // the offer may be newer than the list this phone has, and the mode may have changed since
    await Future.wait([offers.readNow(), mode.readNow()]);
    final r = await actions.send('review', {'offer': offerId});
    switch (r) {
      case act.Done(:final body):
        _apply(body);
      case act.RefusedByServer(:final sentence):
        _set(ApproveState.cannotApprove, sentence);
      case act.Unpaired():
        _set(ApproveState.cannotApprove, 'This phone is no longer paired.');
      case act.ServerBusy():
        _set(
          ApproveState.cannotApprove,
          'The server is busy. Try again in a moment.',
        );
      case act.CannotReach(:final why):
        _set(ApproveState.cannotApprove, why);
      case act.UnknownOutcome(:final sentence):
        _set(ApproveState.cannotApprove, sentence);
      case act.NoAnswer():
        _set(
          ApproveState.cannotApprove,
          'The server did not answer the review. Nothing was sent. Try again.',
        );
    }
  }

  void _apply(Json body) {
    review = body;
    reviewedAt = _now();
    _code = null;
    tick();
    if (state == ApproveState.expired) return;
    if (clockProblem != null) {
      _set(ApproveState.cannotApprove, clockProblem);
      return;
    }
    final badge = mode.state.data?['badge'];
    final offer = mapAt(body, 'offer');
    if (offer != null &&
        strAt(offer, 'status') != null &&
        strAt(offer, 'status') != 'pending') {
      _set(
        ApproveState.cannotApprove,
        'This order cannot be approved right now.',
      );
      return;
    }
    if (body['ok'] != true) {
      _set(
        ApproveState.blocked,
        'A safety check failed. This order cannot be placed.',
      );
      return;
    }
    final code = strAt(body, 'code');
    if (code == null) {
      _set(
        ApproveState.cannotApprove,
        strAt(body, 'cannot_approve') ?? noKeySentence,
      );
      return;
    }
    if (badge != 'approve' && badge != 'dry') {
      _set(
        ApproveState.cannotApprove,
        'Approving is not available in this mode.',
      );
      return;
    }
    // What will be signed must equal what the offers list showed, or nothing is signed.
    final sign = mapAt(body, 'sign'), l = listed;
    if (l == null) {
      _set(ApproveState.cannotApprove, notListedSentence);
      return;
    }
    final same =
        sign != null &&
        strAt(sign, 'mode') == strAt(l, 'mode') &&
        strAt(sign, 'side')?.toLowerCase() == strAt(l, 'side')?.toLowerCase() &&
        strAt(sign, 'symbol') == strAt(l, 'symbol') &&
        numAt(sign, 'qty') != null &&
        numAt(sign, 'qty') == numAt(l, 'qty');
    if (!same) {
      _set(ApproveState.cannotApprove, mismatchSentence);
      return;
    }
    final ttl = numAt(body, 'code_expires_in');
    _code = code;
    _codeUntil = _now().add(Duration(seconds: (ttl ?? 120).round()));
    _set(ApproveState.ready);
  }

  /// Sign with the fingerprint, then send ONE approve. Callable any number of times: only the first does anything.
  Future<void> approve() async {
    if (_approving || state != ApproveState.ready) return;
    _approving = true; // closed before anything is awaited: a double tap cannot get past this line
    approvalsUnderWay.value++;
    try {
      final e = expiresAt;
      if (e != null && !_now().isBefore(e)) {
        _code = null;
        _set(ApproveState.expired, clockProblem ?? 'This offer has expired');
        return;
      }
      final code = _code, until = _codeUntil, sign = mapAt(review, 'sign');
      if (code == null ||
          sign == null ||
          until == null ||
          !_now().isBefore(until)) {
        _code = null;
        _set(
          ApproveState.cannotApprove,
          'The review has timed out. Review the order again.',
        );
        return;
      }
      final at = _isoZ(_now());
      final text =
          'idev25-approve|v2|$offerId|$code|$at|${strAt(sign, 'mode')}|${strAt(sign, 'side')}|${strAt(sign, 'symbol')}|${numAt(sign, 'qty')!.round()}';
      _set(ApproveState.signing);
      final String sig;
      try {
        sig = await key.sign(utf8.encode(text));
      } on Object {
        _set(
          ApproveState.ready,
          'Fingerprint not accepted. Nothing was sent.',
        ); // the code is still valid until it expires
        return;
      }
      _code = null; // one approve per review code, whatever happens next
      _set(ApproveState.sending);
      await pending.markSent(
        offerId,
        '',
      ); // recorded before it leaves, so a killed app never sends it again
      final r = await actions.send('approve', {
        'offer': offerId,
        'code': code,
        'at': at,
        'sig': sig,
      });
      switch (r) {
        case act.Done(:final body) when body['ok'] == true:
          order = mapAt(body, 'offer');
          await _show(order);
          await offers.readNow();
          _autoCheck();
        case act.Done(): // an answer that says neither yes nor no
          await _unknown(null);
        case act.UnknownOutcome(:final sentence):
          order = null;
          await _unknown(
            sentence,
          ); // the sent mark stays: it is never offered again
        case act.RefusedByServer(:final sentence):
          await pending.clear(offerId);
          await offers.readNow(); // so "Review again" shows only while the offer is still open
          _set(ApproveState.refused, sentence);
          if (sentence.contains('could not be verified')) {
            hint = 'If this happens again, check the clock: the phone\'s date and time should be set automatically.';
            if (!_disposed) notifyListeners();
          }
        case act.Unpaired():
          await pending.clear(offerId);
          _set(
            ApproveState.refused,
            'This phone is no longer paired. Nothing was placed.',
          );
        case act.ServerBusy():
          await pending.clear(offerId);
          _set(
            ApproveState.refused,
            'The server was busy and did not take the order. Nothing was placed. Review the order again.',
          );
        case act.NoAnswer(:final requestId):
          if (requestId.isNotEmpty) await pending.markSent(offerId, requestId);
          await _unknown(null);
        case act.CannotReach():
          await _unknown(
            null,
          ); // it may have left: never shown as failed, never sent again
      }
    } finally {
      approvalsUnderWay.value--;
      _approving = false;
    }
  }

  Future<void> reject() async {
    if (_rejecting) return;
    if (state != ApproveState.ready &&
        state != ApproveState.blocked &&
        state != ApproveState.cannotApprove) {
      return;
    }
    _rejecting = true;
    try {
      final r = await actions.send('reject', {'offer': offerId});
      switch (r) {
        case act.Done():
          await offers.refresh();
          _set(ApproveState.rejected);
        case act.RefusedByServer(:final sentence):
          _set(state, sentence);
        case act.CannotReach(:final why):
          _set(state, '$why. The offer was not rejected.');
        default:
          _set(state, 'The offer may not have been rejected. Check the list.');
      }
    } finally {
      _rejecting = false;
    }
  }

  Future<void> _unknown(String? sentence) async {
    _unknownSentence = sentence ?? _unknownSentence;
    _set(ApproveState.unknown, _unknownSentence ?? 'Unknown: checking');
    _autoCheck();
  }

  /// Shows what an offer has become. Only an ending the server states clears the sent mark.
  Future<void> _show(Json? o) async {
    switch (strAt(o, 'status')) {
      case 'done':
        await pending.clear(offerId);
        _set(ApproveState.placed);
      case 'placed': // at the broker and still open: the mark stays, so opening it again looks and never reviews
        _set(ApproveState.placed);
      case 'rejected':
        await pending.clear(offerId);
        _set(ApproveState.rejected);
      case 'failed':
        await pending.clear(offerId);
        _set(
          ApproveState.refused,
          strAt(o, 'error') ??
              (strAt(o, 'mode') == 'dry'
                  ? 'The practice order did not go through.'
                  : 'The order did not go through. Check the Groww app before doing anything else.'),
        );
      case 'expired':
        await pending.clear(offerId);
        _set(ApproveState.refused, 'The offer expired. Nothing was placed.');
      case 'unknown':
        _set(ApproveState.unknown, _unknownSentence ?? orderUnknownSentence);
      case 'executing':
        _set(
          ApproveState.unknown,
          _unknownSentence ??
              'The order is being placed now. Not confirmed yet.',
        );
      default:
        // still pending, or not in the list: an approval was sent, so it is NEVER offered again
        _set(ApproveState.unknown, _unknownSentence ?? 'Not confirmed yet');
    }
  }

  static bool _settled(Json? o) =>
      const {'done', 'placed', 'failed'}.contains(strAt(o, 'status'));

  /// Reads the offers list (GET only) and shows what the offer became. It never sends anything.
  Future<void> checkStatus() async {
    await offers.readNow();
    final o = listed;
    // the list is written a moment after the answer: an older row never takes back what the answer said
    if (o != null && (_settled(o) || !_settled(order))) order = o;
    await _show(order);
  }

  /// While the end is not known (or the order is still open): read the offers list every few seconds for a few minutes.
  /// Stops when the screen closes.
  bool get _waiting =>
      state == ApproveState.unknown ||
      (state == ApproveState.placed && strAt(order, 'status') == 'placed');

  void _autoCheck() => _scheduleCheck(Duration.zero);

  void _scheduleCheck(Duration waited) {
    if (_disposed || !_waiting || waited >= checkFor) {
      return;
    }
    _checkTimer?.cancel();
    _checkTimer = Timer(checkEvery, () async {
      if (_disposed) return;
      await checkStatus();
      _scheduleCheck(waited + checkEvery);
    });
  }

  @override
  void dispose() {
    _disposed = true;
    _checkTimer?.cancel();
    super.dispose();
  }
}
