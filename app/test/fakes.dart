import 'dart:convert';
import 'dart:typed_data';
import 'package:app/pairing/device_key.dart';

/// A fake key: a fixed public key, a recorded sign call, switches for each failure.
class FakeDeviceKey implements DeviceKey {
  FakeDeviceKey({this.fingerprintEnrolled = true, this.failCreate = false});
  bool fingerprintEnrolled;
  bool failCreate;
  bool has = false;
  int creates = 0;
  final List<List<int>> signed = [];

  /// Real DER SubjectPublicKeyInfo bytes (the vector from the plan), so the fingerprint is af59 77fa c67a f50a.
  static const pubB64 =
      'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPm2lzKnhg/uvIKZRylw1SXqxOXvYcKVZMEcLo8irPsEIgzBHML+UA4cfee5sqgmNzOUnUWzS5LX7rZdq7A0SVg==';
  static const fingerprint = 'af59 77fa c67a f50a';

  @override
  Future<bool> canUseFingerprint() async => fingerprintEnrolled;
  @override
  Future<String> createAndExportPublicKey() async {
    if (failCreate) throw DeviceKeyException('The key could not be created on this phone.');
    creates++;
    has = true;
    return pubB64;
  }

  @override
  Future<bool> exists() async => has;
  @override
  Future<String> sign(List<int> message) async {
    signed.add(message);
    return base64Encode(Uint8List.fromList([1, 2, 3]));
  }

  @override
  Future<void> delete() async => has = false;
}
