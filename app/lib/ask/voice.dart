import 'package:flutter/services.dart';

typedef VoiceOption = ({String id, String label});

/// Reads text aloud with the phone's own voice (Android's text-to-speech; Indian English when the phone has it, or the
/// English voice you choose). Nothing leaves the phone.
abstract class Speaker {
  /// False when the phone has no voice to read with.
  Future<bool> speak(String text);
  Future<void> stop();

  /// Called when the reading ends or is stopped.
  set onDone(void Function()? f);

  /// The English voices on the phone, and the one chosen (null: the phone decides).
  Future<({String? chosen, List<VoiceOption> voices})> voices() async =>
      (chosen: null, voices: const <VoiceOption>[]);
  Future<void> choose(String? id) async {}

  /// How fast answers are read: 1.0 is the phone's own speed.
  Future<double> rate() async => defaultSpeechRate;
  Future<void> setRate(double rate) async {}
}

/// A little slower than the phone's own speed, which is quick for figures.
const defaultSpeechRate = 0.85;

class PhoneSpeaker extends Speaker {
  PhoneSpeaker() {
    // one voice on the phone, however many cards ask for it: the newest listener is told
    _ch.setMethodCallHandler((c) async {
      if (c.method == 'done') _done?.call();
    });
  }
  static const _ch = MethodChannel('nafaniti/voice');
  static void Function()? _done;

  @override
  set onDone(void Function()? f) => _done = f;

  Future<T?> _call<T>(String method, [Object? arg]) async {
    try {
      return await _ch.invokeMethod<T>(method, arg);
    } on PlatformException {
      return null;
    } on MissingPluginException {
      return null; // not on a phone
    }
  }

  @override
  Future<bool> speak(String text) async =>
      await _call<bool>('speak', text) ?? false;

  @override
  Future<void> stop() => _call<void>('stop');

  @override
  Future<({String? chosen, List<VoiceOption> voices})> voices() async {
    final got = await _call<Map<Object?, Object?>>('voices');
    final list = got?['voices'];
    return (
      chosen: got?['chosen'] as String?,
      voices: [
        if (list is List)
          for (final v in list)
            if (v is Map && v['id'] is String)
              (id: v['id'] as String, label: '${v['label'] ?? v['id']}'),
      ],
    );
  }

  @override
  Future<void> choose(String? id) => _call<void>('setVoice', id);

  @override
  Future<double> rate() async =>
      await _call<double>('rate') ?? defaultSpeechRate;

  @override
  Future<void> setRate(double rate) => _call<void>('setRate', rate);
}
