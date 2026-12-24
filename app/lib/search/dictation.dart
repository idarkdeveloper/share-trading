import 'dart:async';

import 'package:speech_to_text/speech_to_text.dart';

/// Speech to text on the phone. The words go into the search box; nothing is sent anywhere but the typed text.
abstract class Dictation {
  Future<String?> listen();

  /// Stops listening now; [listen] then ends with what was heard so far.
  Future<void> stop() async {}
}

class PhoneDictation extends Dictation {
  final SpeechToText _s = SpeechToText();

  @override
  Future<void> stop() => _s.stop();

  @override
  Future<String?> listen() async {
    if (!await _s.initialize()) return null;
    final done = Completer<String?>();
    await _s.listen(
      listenOptions: SpeechListenOptions(
        listenFor: const Duration(seconds: 12),
        pauseFor: const Duration(seconds: 3),
      ),
      onResult: (r) {
        if (r.finalResult && !done.isCompleted) {
          done.complete(r.recognizedWords);
        }
      },
    );
    return done.future.timeout(
      const Duration(seconds: 15),
      onTimeout: () => null,
    );
  }
}
