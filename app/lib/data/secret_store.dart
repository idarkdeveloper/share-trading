import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Where the device secret lives. Only Android's encrypted storage holds it; it is never logged or shown.
abstract class SecretStore {
  Future<String?> read();
  Future<void> write(String secret);
  Future<void> clear();
}

class AndroidSecretStore implements SecretStore {
  AndroidSecretStore([FlutterSecureStorage? s])
    : _s = s ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;
  static const _key = 'device_secret';
  @override
  Future<String?> read() => _s.read(key: _key);
  @override
  Future<void> write(String secret) => _s.write(key: _key, value: secret);
  @override
  Future<void> clear() => _s.delete(key: _key);
}

class MemorySecretStore implements SecretStore {
  MemorySecretStore([this._v]);
  String? _v;
  @override
  Future<String?> read() async => _v;
  @override
  Future<void> write(String secret) async => _v = secret;
  @override
  Future<void> clear() async => _v = null;
}
