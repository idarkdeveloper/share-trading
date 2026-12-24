import 'dart:typed_data';

import 'package:biometric_signature/biometric_signature.dart';

class DeviceKeyException implements Exception {
  DeviceKeyException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// The phone's own key. The private half lives in secure hardware and signs only after a fingerprint.
abstract class DeviceKey {
  /// True when a strong fingerprint is enrolled, so a key that needs one can be made.
  Future<bool> canUseFingerprint();

  /// Makes a fresh EC P-256 key (replacing any old one) and returns the public half as base64 of DER SubjectPublicKeyInfo.
  Future<String> createAndExportPublicKey();
  Future<bool> exists();

  /// Base64 of a DER ECDSA SHA-256 signature, after a fingerprint.
  Future<String> sign(List<int> message);
  Future<void> delete();
}

class BiometricDeviceKey implements DeviceKey {
  BiometricDeviceKey([BiometricSignature? plugin])
    : _p = plugin ?? BiometricSignature();
  final BiometricSignature _p;
  static const alias = 'idev25-device-key';

  @override
  Future<bool> canUseFingerprint() async {
    final a = await _p.biometricAuthAvailable(
      biometricStrength: BiometricStrength.strong,
    );
    return a.canAuthenticate == true && a.hasEnrolledBiometrics == true;
  }

  @override
  Future<String> createAndExportPublicKey() async {
    await delete();
    final r = await _p.createKeys(
      keyAlias: alias,
      keyFormat: KeyFormat.base64,
      promptMessage: 'Create the key that approves orders',
      config: CreateKeysConfig(
        keyTypes: [KeyType.ecdsaP256],
        enforceBiometric: true,
        requireAuthentication: true,
        setInvalidatedByBiometricEnrollment: true,
        useDeviceCredentials: false,
        failIfExists: false,
      ),
    );
    final pub = r.publicKey;
    if (pub == null || pub.isEmpty || r.keyType != KeyType.ecdsaP256) {
      throw DeviceKeyException(
        r.error ?? 'The key could not be created on this phone.',
      );
    }
    return pub;
  }

  @override
  Future<bool> exists() =>
      _p.biometricKeyExists(keyAlias: alias, checkValidity: true);

  @override
  Future<String> sign(List<int> message) async {
    final r = await _p.createSignatureFromBytes(
      payload: Uint8List.fromList(message),
      keyAlias: alias,
      signatureFormat: SignatureFormat.base64,
      promptMessage: 'Confirm with your fingerprint',
      config: CreateSignatureConfig(allowDeviceCredentials: false),
    );
    final s = r.signature;
    if (s == null || s.isEmpty) {
      throw DeviceKeyException(r.error ?? 'The fingerprint was not accepted.');
    }
    return s;
  }

  @override
  Future<void> delete() async {
    await _p.deleteKeys(keyAlias: alias);
  }
}
