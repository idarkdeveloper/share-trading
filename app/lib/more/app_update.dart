import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';

const _repo = 'idarkdeveloper/share-trading';

/// A published version: a GitHub Release tagged app-v1.2.3 with an .apk attached.
typedef AppRelease = ({String version, Uri apk, int size, String notes});

/// True when version [a] ("1.10.0") is newer than [b]. Never true when either is not three numbers.
bool newerVersion(String a, String b) {
  List<int>? parts(String v) =>
      RegExp(r'^\d{1,6}\.\d{1,6}\.\d{1,6}$').hasMatch(v)
      ? [for (final p in v.split('.')) int.parse(p)]
      : null;
  final x = parts(a), y = parts(b);
  if (x == null || y == null) return false;
  for (var i = 0; i < 3; i++) {
    if (x[i] != y[i]) return x[i] > y[i];
  }
  return false;
}

/// The newest published version in GitHub's list of releases, or null. Drafts, trial versions, other tags and files from
/// anywhere but this repo's own releases are passed over.
AppRelease? newestRelease(Object? releases) {
  AppRelease? best;
  for (final r in releases is List ? releases : const []) {
    if (r is! Json || r['draft'] == true || r['prerelease'] == true) continue;
    final version = RegExp(r'^app-v(\d+\.\d+\.\d+)$')
        .firstMatch(strAt(r, 'tag_name') ?? '')
        ?.group(1);
    if (version == null || !newerVersion(version, best?.version ?? '0.0.0')) {
      continue;
    }
    for (final a in rowsAt(r, 'assets')) {
      final url = strAt(a, 'browser_download_url') ?? '';
      final size = numAt(a, 'size')?.toInt() ?? 0;
      if (url.startsWith('https://github.com/$_repo/releases/download/') &&
          url.endsWith('.apk') &&
          size > 0) {
        best = (
          version: version,
          apk: Uri.parse(url),
          size: size,
          notes: (strAt(r, 'body') ?? '').trim(),
        );
        break;
      }
    }
  }
  return best;
}

/// Android's side (MainActivity.kt): the installed version, and handing a file to Android's installer.
class PhoneInstaller {
  static const _channel = MethodChannel('nafaniti/update');
  Future<String?> version() => _channel.invokeMethod<String>('version');

  /// "ok", "cancelled", or Android's reason for refusing. It does not answer until you have.
  Future<String?> install(String path) =>
      _channel.invokeMethod<String>('install', path);
}

/// Looks for a newer version of this app on GitHub and installs it when asked. It has a connection of its own and sends
/// GitHub nothing about you: not the device secret, the server or a holding. Android asks before it installs, and refuses
/// a file that is not this app signed with the same key, wherever it came from.
class AppUpdate extends ChangeNotifier {
  AppUpdate({http.Client? client, PhoneInstaller? phone, Directory? folder})
    : _c = client ?? http.Client(),
      _phone = phone ?? PhoneInstaller(),
      _folder = folder ?? Directory.systemTemp;
  final http.Client _c;
  final PhoneInstaller _phone;
  final Directory _folder;

  String? installed;
  AppRelease? release;
  String? problem;
  bool checking = false, checked = false, asking = false;

  /// 0 to 1 while downloading, else null.
  double? progress;

  bool get available =>
      release != null &&
      installed != null &&
      newerVersion(release!.version, installed!);

  Future<void> check() async {
    if (checking || progress != null) return;
    checking = true;
    problem = null;
    notifyListeners();
    try {
      installed ??= await _phone.version();
      final r = await _c
          .get(
            Uri.https('api.github.com', '/repos/$_repo/releases', {
              'per_page': '30',
            }),
            headers: {'Accept': 'application/vnd.github+json'},
          )
          .timeout(const Duration(seconds: 20));
      if (r.statusCode != 200) {
        problem = 'GitHub answered ${r.statusCode}. Try again later.';
      } else {
        release = newestRelease(jsonDecode(utf8.decode(r.bodyBytes)));
        checked = true;
      }
    } catch (_) {
      problem = 'Could not look for an update. Check the internet connection.';
    }
    checking = false;
    notifyListeners();
  }

  Future<void> install() async {
    final r = release;
    if (r == null || !available || progress != null) return;
    problem = null;
    asking = false;
    progress = 0;
    notifyListeners();
    final file = File('${_folder.path}/nafaniti-update.apk');
    try {
      await _download(r, file);
    } catch (_) {
      progress = null;
      problem = 'The download did not finish. Nothing was installed.';
      notifyListeners();
      return;
    }
    progress = null;
    asking = true;
    notifyListeners();
    String? answer;
    try {
      answer = await _phone.install(file.path);
    } catch (_) {
      answer = 'the installer could not be opened';
    }
    asking = false;
    problem = switch (answer) {
      'ok' => null,
      'cancelled' => 'Not installed: it was cancelled.',
      _ => 'Not installed: ${answer ?? 'Android gave no reason'}.',
    };
    notifyListeners();
  }

  Future<void> _download(AppRelease r, File file) async {
    final reply = await _c
        .send(http.Request('GET', r.apk))
        .timeout(const Duration(seconds: 30));
    if (reply.statusCode != 200) throw HttpException('${reply.statusCode}');
    final out = file.openWrite();
    var got = 0;
    try {
      await for (final part in reply.stream.timeout(
        const Duration(seconds: 30),
      )) {
        got += part.length;
        if (got > r.size) throw const HttpException('too long');
        out.add(part);
        final now = got / r.size;
        if (now - progress! >= 0.01) {
          progress = now;
          notifyListeners();
        }
      }
    } finally {
      await out.close();
    }
    if (got != r.size) throw const HttpException('cut short');
  }
}

/// The update, in words, with one button.
class UpdateCard extends StatelessWidget {
  const UpdateCard(this.update, {super.key});
  final AppUpdate update;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: update,
    builder: (context, _) {
      final u = update, r = u.release, p = u.progress;
      final said = u.checking
          ? 'Looking for an update…'
          : p != null
          ? 'Downloading: ${(p * 100).floor()}%'
          : u.asking
          ? 'Android is asking you to confirm. If it says this app may not install apps, allow it there and come back.'
          : u.available
          ? 'Version ${r!.version} is ready (${(r.size / 1e6).toStringAsFixed(0)} MB). You stay paired. The app closes while it '
                'installs, so finish any order first.'
          : u.checked && u.installed != null
          ? 'You have the newest version.'
          : 'Not checked yet.';
      return Glass(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              u.available ? 'App update ready' : 'App update',
              style: const TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w600,
                color: Tokens.text,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              said,
              style: const TextStyle(
                fontSize: 14,
                height: 1.4,
                color: Tokens.text,
              ),
            ),
            if (p != null) ...[
              const SizedBox(height: 8),
              LinearProgressIndicator(value: p, minHeight: 4),
            ],
            if (u.available && r!.notes.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(
                r.notes,
                maxLines: 12,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 13,
                  height: 1.4,
                  color: Tokens.muted,
                ),
              ),
            ],
            if (u.problem != null) ...[
              const SizedBox(height: 8),
              Text(
                u.problem!,
                style: const TextStyle(fontSize: 13, color: Tokens.warning),
              ),
            ],
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                if (u.available)
                  FilledButton(
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(Tokens.minTouch, Tokens.minTouch),
                    ),
                    onPressed: p != null ? null : u.install,
                    child: const Text('Download and install'),
                  )
                else
                  TextButton(
                    style: TextButton.styleFrom(
                      minimumSize: const Size(Tokens.minTouch, Tokens.minTouch),
                    ),
                    onPressed: u.checking ? null : u.check,
                    child: const Text('Check for an update'),
                  ),
                if (u.installed != null)
                  Text(
                    'Installed: ${u.installed}',
                    style: const TextStyle(fontSize: 12, color: Tokens.muted),
                  ),
              ],
            ),
          ],
        ),
      );
    },
  );
}
