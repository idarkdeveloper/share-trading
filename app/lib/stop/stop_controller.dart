import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart' as act;
import '../data/view_store.dart';

enum StopState { idle, sending, stopped, unknown, failed }

const alreadyStoppedHint = 'Starting again is done on the server.';

/// A line of the server's stop report that names something left undone: an order or a stop-loss not cancelled, or a check
/// to make in the Groww app. The count line is written every time, so only "0." with nothing after it is clean.
bool stopLineIsTrouble(String line) {
  const count = 'Open orders that could not be cancelled:';
  if (line.startsWith(count)) {
    return line.substring(count.length).trim() != '0.';
  }
  return RegExp(
    'not cancelled|not confirmed|could not|check the groww|may not|may remain|not updated|were left',
    caseSensitive: false,
  ).hasMatch(line);
}

/// Stop all trading. One request per hold. It cannot release the stop: only the server can.
class StopController extends ChangeNotifier {
  StopController({
    required this.client,
    required this.mode,
    this.checkEvery = const Duration(seconds: 5),
    this.checkFor = const Duration(seconds: 60),
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final act.ActionClient client;
  final ViewStore mode;
  final Duration checkEvery;
  final Duration checkFor;
  final DateTime Function() _now;
  int _attempt = 0; // a check left over from an earlier attempt never speaks for a later one

  StopState state = StopState.idle;
  String? message;

  void _set(StopState s, [String? m]) {
    state = s;
    message = m;
    notifyListeners();
  }

  List<String> get lines => (message ?? '').split('\n');

  /// Trading is stopped, but the report says something was left undone.
  bool get leftUndone =>
      state == StopState.stopped && lines.any(stopLineIsTrouble);

  /// A read that starts now, answered by the server, not old, and saying stopped. The saved copy never counts.
  Future<bool> _serverSaysStopped() async =>
      await mode.readNow() &&
      mode.state.confirmedAt(_now()) &&
      mode.state.data?['badge'] == 'stopped';

  Future<void> stop({required bool cancelGtt}) async {
    if (state == StopState.sending) {
      return; // a double tap or a long hold sends one request
    }
    final attempt = ++_attempt;
    _set(StopState.sending);
    final r = await client.send('stop', {'cancel_gtt': cancelGtt});
    switch (r) {
      case act.Done(:final body) when body['ok'] == true:
        await mode.readNow();
        _set(StopState.stopped, _summary(body['summary']) ?? 'Stopped.');
      case act.RefusedByServer(:final sentence):
        await mode.readNow();
        // "Already stopped." is a good answer: trading is stopped
        _set(
          sentence == 'Already stopped.' ? StopState.stopped : StopState.failed,
          sentence,
        );
      case act.NoAnswer() || act.UnknownOutcome() || act.Done():
        _set(StopState.unknown, 'Unknown: checking');
        await _check(attempt);
      case act.Unpaired():
        _set(StopState.failed, 'This phone is no longer paired.');
      case act.ServerBusy():
        _set(
          StopState.failed,
          'The server is busy. Try again. If it keeps failing, send /halt in Telegram.',
        );
      case act.CannotReach(:final why):
        _set(StopState.failed, '$why. Send /halt in Telegram to stop trading.');
    }
  }

  /// No answer is not "failed": read the mode until it says stopped, or give up and say it is still unknown.
  Future<void> _check(int attempt) async {
    var waited = Duration.zero;
    while (waited < checkFor) {
      await Future<void>.delayed(checkEvery);
      waited += checkEvery;
      final stopped = await _serverSaysStopped();
      if (attempt != _attempt) return;
      if (stopped) {
        _set(
          StopState.stopped,
          'Stopped. The answer to your request was lost, so check the Groww app for open orders.',
        );
        return;
      }
    }
    _set(
      StopState.unknown,
      'Could not confirm. Check the Telegram bot or the server. Send /halt in Telegram to be sure.',
    );
  }

  String? _summary(Object? s) {
    if (s is String) return s;
    if (s is List) return s.whereType<String>().join('\n');
    if (s is Map) return s.values.whereType<String>().join('\n');
    return null;
  }

  void reset() {
    // while a lost answer is being checked the sheet goes on saying so; every end starts clean
    if (state == StopState.sending || message == 'Unknown: checking') return;
    _set(StopState.idle);
  }
}
