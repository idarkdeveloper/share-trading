import 'package:flutter/services.dart';

/// Reads text aloud with the phone's own voice (Android's text-to-speech; Indian English when the phone has it).
/// Nothing leaves the phone.
abstract class Speaker {
  /// False when the phone has no voice to read with.
  Future<bool> speak(String text);
  Future<void> stop();

  /// Called when the reading ends or is stopped.
  set onDone(void Function()? f);
}

class PhoneSpeaker implements Speaker {
  PhoneSpeaker() {
    _ch.setMethodCallHandler((c) async {
      if (c.method == 'done') _done?.call();
    });
  }
  static const _ch = MethodChannel('nafaniti/voice');
  void Function()? _done;

  @override
  set onDone(void Function()? f) => _done = f;

  @override
  Future<bool> speak(String text) async {
    try {
      return await _ch.invokeMethod<bool>('speak', text) ?? false;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  @override
  Future<void> stop() async {
    try {
      await _ch.invokeMethod<void>('stop');
    } on PlatformException {
      // nothing was being read
    } on MissingPluginException {
      // not on a phone
    }
  }
}
