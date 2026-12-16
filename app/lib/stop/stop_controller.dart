import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart' as act;
import '../data/view_store.dart';

enum StopState { idle, sending, stopped, unknown, failed }

const alreadyStoppedHint = 'Starting again is done on the server.';

/// Stop all trading. One request per hold. It cannot release the stop: only the server can.
class StopController extends ChangeNotifier {
  StopController({
    required this.client,
    required this.mode,
    this.checkEvery = const Duration(seconds: 5),
    this.checkFor = const Duration(seconds: 60),
  });

  final act.ActionClient client;
  final ViewStore mode;
  final Duration checkEvery;
  final Duration checkFor;

  StopState state = StopState.idle;
  String? message;

  void _set(StopState s, [String? m]) {
    state = s;
    message = m;
    notifyListeners();
  }

  bool get stoppedNow => mode.state.data?['badge'] == 'stopped';

  Future<void> stop({required bool cancelGtt}) async {
    if (state == StopState.sending) {
      return; // a double tap or a long hold sends one request
    }
    _set(StopState.sending);
    final r = await client.send('stop', {'cancel_gtt': cancelGtt});
    switch (r) {
      case act.Done(:final body):
        await mode.refresh();
        _set(StopState.stopped, _summary(body['summary']));
      case act.RefusedByServer(:final sentence):
        await mode.refresh();
        // "Already stopped." is a good answer: trading is stopped
        _set(
          sentence == 'Already stopped.' ? StopState.stopped : StopState.failed,
          sentence,
        );
      case act.NoAnswer():
        _set(StopState.unknown, 'Unknown: checking');
        await _check();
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
  Future<void> _check() async {
    var waited = Duration.zero;
    while (waited < checkFor) {
      await Future<void>.delayed(checkEvery);
      waited += checkEvery;
      await mode.refresh();
      if (stoppedNow) {
        _set(StopState.stopped, 'Stopped.');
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
    if (state != StopState.sending) _set(StopState.idle);
  }
}
