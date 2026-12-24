import 'dart:convert';
import 'dart:io';

import 'package:app/more/app_update.dart';
import 'package:app/more/more_screen.dart';
import 'package:app/shell/top_bar.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'fakes.dart';
import 'helpers.dart';

const _files =
    'https://github.com/idarkdeveloper/share-trading/releases/download';

Map<String, dynamic> _release(
  String tag, {
  String? url,
  int size = 5,
  bool draft = false,
  bool pre = false,
}) => {
  'tag_name': tag,
  'draft': draft,
  'prerelease': pre,
  'body': 'What changed',
  'assets': [
    {
      'browser_download_url': url ?? '$_files/$tag/NafaNiti-arm64.apk',
      'size': size,
    },
  ],
};

class _Phone extends PhoneInstaller {
  _Phone({this.answer = 'ok', this.has = '1.1.0'});
  final String answer, has;
  List<int>? given;
  @override
  Future<String?> version() async => has;
  @override
  Future<String?> install(String path) async {
    given = File(path).readAsBytesSync();
    return answer;
  }
}

void main() {
  test('versions are compared as numbers, and nonsense is never newer', () {
    expect(newerVersion('1.10.0', '1.9.9'), isTrue);
    expect(newerVersion('1.1.0', '1.1.0'), isFalse);
    expect(newerVersion('1.0.9', '1.1.0'), isFalse);
    for (final bad in ['', '2', 'v2.0.0', '2.0.0-beta', '9' * 30]) {
      expect(newerVersion(bad, '1.0.0'), isFalse, reason: bad);
      expect(newerVersion('1.0.0', bad), isFalse, reason: bad);
    }
  });

  test('only this repo\'s own published files count, whatever their order', () {
    expect(
      newestRelease([
        _release('app-v1.2.0'),
        _release('app-v1.10.0'),
        _release('app-v1.3.0'),
        _release('app-v9.0.0', draft: true),
        _release('app-v9.0.0', pre: true),
        _release('server-v9.0.0'),
        _release('app-v9.0.0', url: 'https://evil.example/app.apk'),
        _release(
          'app-v9.0.0',
          url: 'https://github.com/someone/else/releases/download/x/a.apk',
        ),
        _release('app-v9.0.0', url: '$_files/app-v9.0.0/notes.txt'),
        _release('app-v9.0.0', size: 0),
        {'tag_name': 'app-v9.0.0'},
        'junk',
      ])?.version,
      '1.10.0',
    );
    expect(newestRelease({'message': 'Not Found'}), isNull);
  });

  group('checking and installing', () {
    late Directory folder;
    late List<http.BaseRequest> asked;
    setUp(() {
      folder = Directory.systemTemp.createTempSync('upd');
      asked = [];
    });
    tearDown(() => folder.deleteSync(recursive: true));

    AppUpdate make(
      _Phone phone, {
      List<int> file = const [1, 2, 3, 4, 5],
      int status = 200,
    }) => AppUpdate(
      phone: phone,
      folder: folder,
      client: MockClient((r) async {
        asked.add(r);
        return r.url.host == 'api.github.com'
            ? http.Response(jsonEncode([_release('app-v1.2.0')]), status)
            : http.Response.bytes(file, 200);
      }),
    );

    test('hands Android the whole file, and tells GitHub nothing', () async {
      final phone = _Phone();
      final u = make(phone);
      await u.check();
      expect(u.available, isTrue);
      expect(
        asked,
        hasLength(1),
      ); // nothing is downloaded until it is asked for
      await u.install();
      expect(phone.given, [1, 2, 3, 4, 5]);
      expect(u.problem, isNull);
      for (final r in asked) {
        expect(r.url.scheme, 'https');
        expect(
          r.headers.keys.map((k) => k.toLowerCase()),
          everyElement('accept'),
        );
      }
    });

    test('a file cut short or too long never reaches the installer', () async {
      for (final file in [
        [1, 2],
        [1, 2, 3, 4, 5, 6],
      ]) {
        final phone = _Phone();
        final u = make(phone, file: file);
        await u.check();
        await u.install();
        expect(phone.given, isNull);
        expect(u.problem, contains('Nothing was installed'));
        expect(u.progress, isNull); // and it can be tried again
      }
    });

    test('Android\'s refusal and your own "no" are said, not hidden', () async {
      final u = make(_Phone(answer: 'it is signed with a different key'));
      await u.check();
      await u.install();
      expect(u.problem, 'Not installed: it is signed with a different key.');
      final c = make(_Phone(answer: 'cancelled'));
      await c.check();
      await c.install();
      expect(c.problem, contains('cancelled'));
    });

    test('the same version or a failed check offers nothing', () async {
      final same = make(_Phone(has: '1.2.0'));
      await same.check();
      expect(same.available, isFalse);
      await same.install();
      expect(asked, hasLength(1));
      final failed = make(_Phone(), status: 403);
      await failed.check();
      expect(failed.available, isFalse);
      expect(failed.checked, isFalse); // never "you have the newest version"
      expect(failed.problem, contains('403'));
    });
  });

  testWidgets(
    'Settings shows the update, and its button, only when there is one',
    (t) async {
      final u = AppUpdate(
        phone: _Phone(),
        client: MockClient(
          (r) async => http.Response(
            jsonEncode([_release('app-v1.2.0', size: 26700000)]),
            200,
          ),
        ),
      );
      final sv = FakeServer(standardRoutes()).services(update: u);
      setScreen(t, const Size(390, 2400));
      await t.pumpWidget(
        wrap(
          MoreScreen(
            deviceName: 'pixel',
            serverHost: '100.101.102.103',
            onUnpair: () async {},
          ),
          services: sv,
          overlay: true,
          size: const Size(390, 2400),
        ),
      );
      await sv.loadAll();
      await t.pumpAndSettle();
      expect(find.text('Not checked yet.'), findsOneWidget);
      expect(find.text('Download and install'), findsNothing);
      await t.tap(find.text('Check for an update'));
      await t.pumpAndSettle();
      expect(find.text('App update ready'), findsOneWidget);
      expect(
        find.textContaining('Version 1.2.0 is ready (27 MB)'),
        findsOneWidget,
      );
      expect(find.text('What changed'), findsOneWidget);
      expect(find.text('Download and install'), findsOneWidget);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets('a dot on Settings, said aloud too', (t) async {
    await t.pumpWidget(
      wrap(BarActions(onSettings: () {}, updateReady: true), overlay: true),
    );
    expect(find.byTooltip('Settings, app update ready'), findsOneWidget);
  });
}
