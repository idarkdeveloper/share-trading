import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

/// The last answer of each view, kept on the phone so the app opens on something real.
abstract class Cache {
  Future<void> put(String key, Map<String, dynamic> json);
  Future<Map<String, dynamic>?> get(String key);
  Future<void> clearAll();
}

class PrefsCache implements Cache {
  static const _p = 'view:';
  @override
  Future<void> put(String key, Map<String, dynamic> json) async =>
      (await SharedPreferences.getInstance()).setString(
        '$_p$key',
        jsonEncode(json),
      );

  @override
  Future<Map<String, dynamic>?> get(String key) async {
    final s = (await SharedPreferences.getInstance()).getString('$_p$key');
    if (s == null) return null;
    try {
      final v = jsonDecode(s);
      return v is Map<String, dynamic> ? v : null;
    } on FormatException {
      return null;
    }
  }

  @override
  Future<void> clearAll() async {
    final sp = await SharedPreferences.getInstance();
    for (final k in sp.getKeys().where((k) => k.startsWith(_p)).toList()) {
      await sp.remove(k);
    }
  }
}

class MemoryCache implements Cache {
  final Map<String, Map<String, dynamic>> data = {};
  @override
  Future<void> put(String key, Map<String, dynamic> json) async =>
      data[key] = json;
  @override
  Future<Map<String, dynamic>?> get(String key) async => data[key];
  @override
  Future<void> clearAll() async => data.clear();
}
