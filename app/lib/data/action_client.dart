import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

import 'api_client.dart';
import 'net_rules.dart';

sealed class ActionResult {
  const ActionResult();
}

/// The bridge answered and it worked.
class Done extends ActionResult {
  const Done(this.body);
  final Map<String, dynamic> body;
}

/// The bridge answered and said no. The sentence is the server's, unchanged.
class RefusedByServer extends ActionResult {
  const RefusedByServer(this.sentence);
  final String sentence;
}

/// The bridge answered that it does not know whether the order went out. Neither a success nor a refusal.
class UnknownOutcome extends ActionResult {
  const UnknownOutcome(this.sentence);
  final String sentence;
}

/// The request may have been sent but no answer came in time. Never shown as failed or as done.
class NoAnswer extends ActionResult {
  const NoAnswer(this.requestId);
  final String requestId;
}

class Unpaired extends ActionResult {
  const Unpaired();
}

class ServerBusy extends ActionResult {
  const ServerBusy();
}

/// Nothing was sent (or the server said it cannot take requests): safe to say so and to try again.
class CannotReach extends ActionResult {
  const CannotReach(this.why);
  final String why;
}

const actionKinds = {
  'stop',
  'review',
  'approve',
  'reject',
  'pair',
  'lookup',
  'practice',
  'ask',
  'research',
};

/// Why a request did not work, in words. Empty for one that did.
String problemWords(ActionResult r) => switch (r) {
  Done() => '',
  RefusedByServer(:final sentence) ||
  UnknownOutcome(:final sentence) => sentence,
  ServerBusy() => 'The server is busy. Try again in a moment.',
  // a version from before this kind has no such address
  CannotReach(why: 'The server answered 404') => 'The server does not have this yet. It needs the update that adds it; then this works by itself.',
  CannotReach(:final why) => why,
  NoAnswer() => 'The server has not answered yet. Try again in a moment.',
  Unpaired() => 'This phone is no longer paired.',
};
final _idRe = RegExp(r'^[0-9a-f]{32}$');

/// Sends one of the [actionKinds] with ONE POST, then waits for its result. It never sends a request twice: a lost
/// response is reported as [NoAnswer], and the caller looks at the server's state instead of sending again.
class ActionClient {
  ActionClient({
    required this.actionsServer,
    required this.api,
    required this.secret,
    http.Client? client,
    this.pollEvery = const Duration(milliseconds: 500),
    this.giveUpAfter = const Duration(seconds: 15),
    this.answerWithin = const Duration(seconds: 10),
  }) : _c = client ?? http.Client();

  final Uri actionsServer;
  final ApiClient api;
  final Future<String?> Function() secret;
  final Duration pollEvery;
  final Duration giveUpAfter;

  /// The longest wait for the reply to the POST: once for its headers and once for its body.
  final Duration answerWithin;
  final http.Client _c;

  /// [waitFor] is for the kinds that take the server a while; it then asks for the result every two seconds.
  Future<ActionResult> send(
    String kind,
    Map<String, Object?> body, {
    Duration? waitFor,
  }) async {
    final patience = waitFor ?? giveUpAfter;
    if (!actionKinds.contains(kind)) {
      throw ArgumentError.value(kind, 'kind', 'not an action');
    }
    final uri = actionsServer.replace(path: '/v1/$kind');
    if (!requestAllowed(uri)) {
      return const CannotReach('Refused: address is not on the tailnet');
    }
    final token = await secret();
    if (token == null || token.isEmpty) return const Unpaired();

    final req = http.Request('POST', uri)
      ..followRedirects = false
      ..headers['Authorization'] = 'Bearer $token'
      ..headers['Content-Type'] = 'application/json'
      ..body = jsonEncode(body);
    final http.StreamedResponse head;
    try {
      head = await _c.send(req).timeout(answerWithin);
    } on SocketException {
      return const CannotReach('Cannot reach the server');
    } on Exception {
      return const NoAnswer(''); // sent, or maybe sent: the answer was lost
    }
    final http.Response res;
    try {
      // its own limit: a body that stalls after the headers would otherwise be waited for without end
      res = await http.Response.fromStream(head).timeout(answerWithin);
    } on Exception {
      return const NoAnswer(
        '',
      ); // the server had the request, whatever broke while it answered
    }

    final json = _object(res.body);
    final sentence = json?['error'] is String ? json!['error'] as String : null;
    switch (res.statusCode) {
      case 202:
        final id = json?['request'];
        if (id is! String || !_idRe.hasMatch(id)) return const NoAnswer('');
        // the polls count only the pauses between them, so reads that crawl are cut off here
        var over = false;
        return _wait(id, () => over, patience).timeout(
          patience + answerWithin,
          onTimeout: () {
            over = true;
            return NoAnswer(id);
          },
        );
      case 401:
        return const Unpaired();
      case 429:
        return const ServerBusy();
      case 400:
        return RefusedByServer(
          sentence ?? 'The server did not accept that request.',
        );
      case 503:
        return CannotReach(
          sentence ?? 'The server cannot take requests right now.',
        );
      default:
        return CannotReach('The server answered ${res.statusCode}');
    }
  }

  Future<ActionResult> _wait(
    String id,
    bool Function() over,
    Duration patience,
  ) async {
    final pause = patience > giveUpAfter ? pollEvery * 4 : pollEvery;
    var waited = Duration.zero;
    while (waited <= patience && !over()) {
      final r = await api.get('/v1/requests/$id');
      switch (r) {
        case Ok(:final value):
          // a refusal carries its sentence; a review with "ok": false and its checks is an answer, not a refusal
          final why = value['refused'];
          if (value['ok'] == false && why is String && why.isNotEmpty) {
            return RefusedByServer(why);
          }
          final unknown = value['unknown'];
          if (value['ok'] != true && unknown is String && unknown.isNotEmpty) {
            return UnknownOutcome(unknown);
          }
          return Done(value);
        case Unpaired():
          return const Unpaired();
        case Busy():
          break;
        default:
          break; // not ready yet, or a blip: keep waiting until the time is up
      }
      await Future<void>.delayed(pause);
      waited += pause;
    }
    return NoAnswer(id);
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
