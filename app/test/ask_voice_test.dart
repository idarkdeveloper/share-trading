import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/ask/ask_claude.dart';
import 'package:app/ask/voice.dart';
import 'package:app/search/dictation.dart';

import 'fakes.dart';
import 'helpers.dart';

class _Ears implements Dictation {
  _Ears(this.words);
  final String? words;
  @override
  Future<String?> listen() async => words;
}

class _Voice implements Speaker {
  final said = <String>[];
  int stops = 0;
  void Function()? done;
  @override
  set onDone(void Function()? f) => done = f;
  @override
  Future<bool> speak(String text) async {
    said.add(text);
    return true;
  }

  @override
  Future<void> stop() async => stops++;
}

Future<FakeServer> _open(WidgetTester t, Dictation ears, Speaker voice) async {
  final srv = FakeServer(standardRoutes());
  setScreen(t, const Size(390, 1600));
  await t.pumpWidget(
    wrap(
      ListView(
        children: [AskClaudeCard(dictation: ears, speaker: voice)],
      ),
      services: srv.services(),
      overlay: true,
      size: const Size(390, 1600),
    ),
  );
  await t.pumpAndSettle();
  return srv;
}

void main() {
  testWidgets('spoken words go into the box and are not sent by themselves', (
    t,
  ) async {
    final srv = await _open(t, _Ears('what moved today'), _Voice());
    await t.tap(find.byTooltip('Speak your question'));
    await t.pumpAndSettle();
    expect(find.text('what moved today'), findsOneWidget);
    expect(srv.hits.keys.where((k) => k.contains('request')), isEmpty);
  });

  testWidgets('hearing nothing says so', (t) async {
    await _open(t, _Ears(null), _Voice());
    await t.tap(find.byTooltip('Speak your question'));
    await t.pumpAndSettle();
    expect(find.textContaining('Nothing was heard'), findsOneWidget);
  });
}
