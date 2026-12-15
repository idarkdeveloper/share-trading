import 'dart:convert';

import 'package:http/http.dart' as http;

import 'net_rules.dart';

sealed class ApiResult<T> {
  const ApiResult();
}

class Ok<T> extends ApiResult<T> {
  const Ok(this.value);
  final T value;
}

/// The stock 404 with `lookup: true`: the server has no stored page for this share.
class NotStored<T> extends ApiResult<T> {
  const NotStored();
}

/// 503: the server has not written this view yet.
class NoDataYet<T> extends ApiResult<T> {
  const NoDataYet();
}

/// 401: the secret is missing or was revoked.
class Unpaired<T> extends ApiResult<T> {
  const Unpaired();
}

/// 429: the server asked us to slow down.
class Busy<T> extends ApiResult<T> {
  const Busy();
}

/// 404 "not ready": a request the server has not answered yet.
class NotReady<T> extends ApiResult<T> {
  const NotReady();
}

class Unreachable<T> extends ApiResult<T> {
  const Unreachable(this.why);
  final String why;
}

const cannotReach = 'Cannot reach the server';

/// Talks to the two services on the pairing link. GET goes to the read address, POST to the actions address.
/// No other address, no redirects, and the secret goes only in the Authorization header.
class ApiClient {
  ApiClient({
    required this.api,
    required this.actions,
    required this.secret,
    http.Client? client,
    this.timeout = const Duration(seconds: 10),
  }) : _c = client ?? http.Client();

  final Uri api;
  final Uri actions;
  final Future<String?> Function() secret;
  final Duration timeout;
  final http.Client _c;

  static bool _safePath(String p) =>
      p.startsWith('/v1/') &&
      !p.contains('..') &&
      !p.contains('\\') &&
      !p.contains('://') &&
      !p.contains('?') &&
      !p.contains('#') &&
      !p.contains('//');

  Future<ApiResult<Map<String, dynamic>>> get(
    String path, {
    Map<String, String>? query,
  }) async {
    if (!_safePath(path)) return const Unreachable('Refused: not a /v1 path');
    final uri = api.replace(
      path: path,
      queryParameters: (query == null || query.isEmpty) ? null : query,
    );
    return _send('GET', uri, null);
  }

  Future<ApiResult<Map<String, dynamic>>> pair(String pubkeyB64) => _send(
    'POST',
    actions.replace(path: '/v1/pair'),
    jsonEncode({'pubkey': pubkeyB64}),
  );

  Future<ApiResult<Map<String, dynamic>>> _send(
    String method,
    Uri uri,
    String? body,
  ) async {
    if (!requestAllowed(uri)) {
      return const Unreachable('Refused: address is not on the tailnet');
    }
    final token = await secret();
    if (token == null || token.isEmpty) return const Unpaired();
    final req = http.Request(method, uri)
      ..followRedirects = false
      ..headers['Authorization'] = 'Bearer $token'
      ..headers['Accept'] = 'application/json';
    if (body != null) {
      req.headers['Content-Type'] = 'application/json';
      req.body = body;
    }
    try {
      final res = await http.Response.fromStream(
        await _c.send(req).timeout(timeout),
      ).timeout(timeout);
      return _map(res);
    } on Exception {
      return const Unreachable(cannotReach);
    }
  }

  ApiResult<Map<String, dynamic>> _map(http.Response r) {
    final code = r.statusCode;
    if (code == 401) return const Unpaired();
    if (code == 429) return const Busy();
    if (code == 503) return const NoDataYet();
    final json = _object(r.body);
    if (code == 404 && json?['lookup'] == true) return const NotStored();
    if (code == 404 && json?['error'] == 'not ready') return const NotReady();
    if ((code == 200 || code == 202) && json != null) return Ok(json);
    if (code >= 300 && code < 400) {
      return const Unreachable('The server redirected; refused');
    }
    return Unreachable('The server answered $code');
  }

  Map<String, dynamic>? _object(String s) {
    try {
      final v = jsonDecode(s);
      return v is Map<String, dynamic> ? v : null;
    } on FormatException {
      return null;
    }
  }
}
