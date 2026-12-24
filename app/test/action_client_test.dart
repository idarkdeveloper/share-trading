import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:app/data/action_client.dart' as ac;
import 'package:app/data/api_client.dart';

final _id = 'ab' * 16;
const _secret = 'sample-secret-sample-secret-sample-secret';

http.Response _j(int code, Object b) => http.Response(jsonEncode(b), code);

class Fake {
  Fake({
    this.postCode = 202,
    this.notReady = 0,
    this.result,
    this.postThrows,
    this.neverReady = false,
  });
  final int postCode;
  int notReady;
  final Map<String, dynamic>? result;
  final Object? postThrows;
  final bool neverReady;
  int posts = 0;
  final bodies = <String>[];

  MockClient get client => MockClient((r) async {
    if (r.method == 'POST') {
      posts++;
      bodies.add(r.body);
      if (postThrows != null) throw postThrows!;
      return postCode == 202
          ? _j(202, {'request': _id})
          : _j(postCode, {
              'error': 'The server cannot take requests right now.',
            });
    }
    if (neverReady || notReady > 0) {
      notReady--;
      return _j(404, {'error': 'not ready'});
    }
    return _j(200, result ?? {'ok': true, 'kind': 'stop'});
  });
}

ac.ActionClient _client(Fake f, {String? secret = _secret}) {
  final api = ApiClient(
    api: Uri.parse('http://100.101.102.103:8788'),
    actions: Uri.parse('http://100.101.102.103:8789'),
    secret: () async => secret,
    client: f.client,
  );
  return ac.ActionClient(
    actionsServer: Uri.parse('http://100.101.102.103:8789'),
    api: api,
    secret: () async => secret,
    client: f.client,
    pollEvery: const Duration(milliseconds: 5),
    giveUpAfter: const Duration(milliseconds: 60),
  );
}

void main() {
  test('posts once and returns the result body', () async {
    final f = Fake(
      notReady: 2,
      result: {'ok': true, 'kind': 'stop', 'summary': 'done'},
    );
    final r = await _client(f).send('stop', {'cancel_gtt': false});
    expect(r, isA<ac.Done>());
    expect((r as ac.Done).body['summary'], 'done');
    expect(f.posts, 1);
    expect(jsonDecode(f.bodies.single), {'cancel_gtt': false});
  });

  test('a refusal carries the server sentence unchanged', () async {
    final f = Fake(result: {'ok': false, 'refused': 'Already stopped.'});
    final r = await _client(f).send('stop', {'cancel_gtt': false});
    expect((r as ac.RefusedByServer).sentence, 'Already stopped.');
  });

  test('no result in time is NoAnswer with the request id, and the POST was sent exactly once', () async {
    final f = Fake(neverReady: true);
    final r = await _client(f).send('approve', {'offer': 'a1b2c3d4e5f6'});
    expect((r as ac.NoAnswer).requestId, _id);
    expect(f.posts, 1);
  });

  test('a lost response is NoAnswer, never retried', () async {
    final f = Fake(postThrows: http.ClientException('lost'));
    final r = await _client(f).send('approve', {'offer': 'a1b2c3d4e5f6'});
    expect(r, isA<ac.NoAnswer>());
    expect(f.posts, 1);
  });

  test('a connection that never opened is CannotReach', () async {
    final f = Fake(postThrows: const SocketException('refused'));
    expect(await _client(f).send('stop', {}), isA<ac.CannotReach>());
  });

  test('an unknown kind throws before any request', () {
    final f = Fake();
    for (final bad in [
      'release',
      'kill-switch',
      'Stop',
      '',
      '../v1/stop',
      'approve ',
    ]) {
      expect(() => _client(f).send(bad, {}), throwsArgumentError, reason: bad);
    }
    expect(f.posts, 0);
  });

  test('401 is Unpaired, 429 is ServerBusy, 503 is CannotReach with the server sentence', () async {
    expect(
      await _client(Fake(postCode: 401)).send('stop', {}),
      isA<ac.Unpaired>(),
    );
    expect(
      await _client(Fake(postCode: 429)).send('stop', {}),
      isA<ac.ServerBusy>(),
    );
    final r = await _client(Fake(postCode: 503)).send('stop', {});
    expect(
      (r as ac.CannotReach).why,
      'The server cannot take requests right now.',
    );
  });

  test('no secret means Unpaired and nothing is sent', () async {
    final f = Fake();
    expect(await _client(f, secret: null).send('stop', {}), isA<ac.Unpaired>());
    expect(f.posts, 0);
  });

  test('the actions address must be on the tailnet', () async {
    final f = Fake();
    final api = ApiClient(
      api: Uri.parse('http://100.101.102.103:8788'),
      actions: Uri.parse('http://8.8.8.8:8789'),
      secret: () async => _secret,
      client: f.client,
    );
    final c = ac.ActionClient(
      actionsServer: Uri.parse('http://8.8.8.8:8789'),
      api: api,
      secret: () async => _secret,
      client: f.client,
    );
    expect(await c.send('stop', {}), isA<ac.CannotReach>());
    expect(f.posts, 0);
  });

  group('a reply that does not come to an end', () {
    ac.ActionClient client(http.Client c) => ac.ActionClient(
      actionsServer: Uri.parse('http://100.101.102.103:8789'),
      api: ApiClient(
        api: Uri.parse('http://100.101.102.103:8788'),
        actions: Uri.parse('http://100.101.102.103:8789'),
        secret: () async => _secret,
        client: c,
      ),
      secret: () async => _secret,
      client: c,
      pollEvery: const Duration(milliseconds: 5),
      giveUpAfter: const Duration(milliseconds: 60),
      answerWithin: const Duration(milliseconds: 80),
    );

    test('a body that stalls after its headers is no answer, for Stop and Approve alike', () async {
      for (final kind in ['stop', 'approve']) {
        final body = StreamController<List<int>>()..add(utf8.encode('{"requ'));
        addTearDown(body.close);
        var posts = 0;
        final c = client(
          MockClient.streaming((r, _) async {
            posts++;
            return http.StreamedResponse(body.stream, 202);
          }),
        );
        final r = await c.send(kind, {}).timeout(const Duration(seconds: 5));
        expect(r, isA<ac.NoAnswer>(), reason: kind);
        expect(posts, 1); // never sent again
      }
    });

    test('a connection lost while the body comes in is no answer, not "cannot reach"', () async {
      final c = client(
        MockClient.streaming(
          (r, _) async => http.StreamedResponse(
            Stream<List<int>>.error(const SocketException('reset')),
            202,
          ),
        ),
      );
      expect(await c.send('approve', {}), isA<ac.NoAnswer>());
    });

    test(
      'reads for the result that stall are cut off, and the request id is kept',
      () async {
        final never = Completer<http.Response>();
        final c = client(
          MockClient(
            (r) async => r.method == 'POST'
                ? _j(202, {'request': _id})
                : await never.future,
          ),
        );
        final r = await c.send('stop', {}).timeout(const Duration(seconds: 5));
        expect((r as ac.NoAnswer).requestId, _id);
      },
    );
  });
}
