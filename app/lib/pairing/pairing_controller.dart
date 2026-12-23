import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../data/api_client.dart';
import '../data/secret_store.dart';
import 'device_key.dart';
import 'pair_link.dart';

enum PairPhase { ask, working, showCode, mismatch, lookOnly, failed }

const noFingerprintNote =
    'This phone can look and stop, but cannot approve orders until a fingerprint is set up.';
const mismatchWarning =
    'This server registered a different key. Do not confirm. Revoke this phone on the server.';

/// Pairing, step by step. The fingerprint shown is always the one computed here from the phone's own key.
class PairingController extends ChangeNotifier {
  PairingController({
    required this.link,
    required this.secrets,
    required this.key,
    required this.api,
    this.pollEvery = const Duration(seconds: 1),
    this.pollFor = const Duration(seconds: 15),
    Future<void> Function(Duration)? sleep,
    this.onCode,
  }) : _sleep = sleep ?? Future<void>.delayed;

  final PairLink link;
  final SecretStore secrets;
  final DeviceKey key;
  final ApiClient api;
  final Duration pollEvery;
  final Duration pollFor;
  final Future<void> Function(Duration) _sleep;

  /// Saves the connection and the code before the code is shown.
  final Future<void> Function(PairLink link, String fingerprint)? onCode;

  PairPhase phase = PairPhase.ask;
  String? fingerprint; // computed here, never taken from the server
  String? failure;

  /// What the owner types on the server. Built from the local fingerprint.
  String get confirmCommand => 'app-device confirm ${link.name} $fingerprint';

  void _go(PairPhase p, {String? why}) {
    phase = p;
    failure = why;
    notifyListeners();
  }

  Future<void> _undo(String why) async {
    await secrets.clear();
    try {
      await key.delete();
    } on Object {
      // nothing more can be done about a key that cannot be deleted
    }
    fingerprint = null;
    _go(PairPhase.failed, why: why);
  }

  Future<void> pair() async {
    if (phase == PairPhase.working) return;
    _go(PairPhase.working);
    await secrets.write(link.secret);

    if (!await key.canUseFingerprint()) {
      _go(PairPhase.lookOnly);
      return;
    }
    final String pub;
    try {
      pub = await key.createAndExportPublicKey();
      fingerprint = fingerprintOf(base64Decode(pub));
    } on Object catch (e) {
      await _undo(
        e is DeviceKeyException
            ? e.message
            : 'The key could not be created on this phone.',
      );
      return;
    }

    final sent = await api.pair(pub);
    final String id;
    switch (sent) {
      case Ok(:final value):
        final r = value['request'];
        if (r is! String || !RegExp(r'^[0-9a-f]{32}$').hasMatch(r)) {
          return _undo(
            'The server gave an answer this app does not understand.',
          );
        }
        id = r;
      case Unpaired():
        return _undo(
          'The server did not accept this pairing link. It may have expired or been used already. Run app-device add again on the server.',
        );
      case Busy():
        return _undo('The server is busy. Try again in a moment.');
      case Unreachable(:final why):
        return _undo(why);
      default:
        return _undo('The server could not pair this phone.');
    }

    var waited = Duration.zero;
    while (waited <= pollFor) {
      final r = await api.get('/v1/requests/$id');
      switch (r) {
        case Ok(:final value):
          if (value['ok'] != true) {
            final why = value['refused'];
            return _undo(
              why is String && why.isNotEmpty
                  ? why
                  : 'The server refused this pairing.',
            );
          }
          final theirs = value['fingerprint'];
          if (theirs is! String || !sameFingerprint(fingerprint!, theirs)) {
            // Never offer a code for a key we did not make.
            await secrets.clear();
            try {
              await key.delete();
            } on Object {
              // see _undo
            }
            fingerprint = null;
            return _go(PairPhase.mismatch, why: mismatchWarning);
          }
          await onCode?.call(link, fingerprint!);
          return _go(PairPhase.showCode);
        case NotReady():
          await _sleep(pollEvery);
          waited += pollEvery;
        case Unreachable(:final why):
          return _undo(why);
        default:
          return _undo('The server could not pair this phone.');
      }
    }
    await _undo(
      'The server did not answer in time. Run app-device add again and retry.',
    );
  }
}
