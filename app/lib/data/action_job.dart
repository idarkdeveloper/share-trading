import 'dart:async';

import 'package:flutter/foundation.dart';

import 'action_client.dart';

/// A request that outlives the page it was sent from: a question is paid for and a practice order may be filled, so the
/// answer waits here until the page is open again. One at a time; a second send while one waits does nothing.
class ActionJob extends ChangeNotifier {
  bool waiting = false;

  /// What was sent last, and what came back (null while waiting, and before anything was sent).
  Map<String, Object?>? sent;
  ActionResult? result;
  int _run = 0;

  Future<void> send(
    ActionClient client,
    String kind,
    Map<String, Object?> body, {
    required Duration waitFor,
    Future<void> Function()? then,
  }) async {
    if (waiting) return;
    final run = ++_run;
    waiting = true;
    sent = body;
    result = null;
    notifyListeners();
    ActionResult r;
    try {
      r = await client.send(kind, body, waitFor: waitFor);
    } catch (_) {
      r = const NoAnswer(''); // it may have gone out
    }
    if (run != _run) return; // cleared meanwhile: the phone was unpaired
    waiting = false;
    result = r;
    notifyListeners();
    if (then != null) unawaited(then());
  }

  /// The answer has been read and something new is being typed.
  void forget() {
    if (waiting || result == null) return;
    result = null;
    notifyListeners();
  }

  /// Drops everything, also an answer still on its way.
  void clear() {
    _run++;
    waiting = false;
    sent = null;
    result = null;
    notifyListeners();
  }
}
