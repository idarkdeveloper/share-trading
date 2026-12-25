import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/ask/assistant.dart';
import 'package:app/ask/voice.dart';
import 'package:app/search/dictation.dart';
import 'package:app/shell/shell_nav.dart';

import 'fakes.dart';
import 'helpers.dart';

class _Ears extends Dictation {
  _Ears(this.words);
  final String? words;
  static int stops = 0;
  @override
  Future<String?> listen() async => words;
  @override
  Future<void> stop() async => stops++;
}

class _Voice extends Speaker {
  final said = <String>[];
  String? chosen;
  double speed = defaultSpeechRate;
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
  @override
  Future<({String? chosen, List<VoiceOption> voices})> voices() async => (
    chosen: chosen,
    voices: const [(id: 'en-in-a', label: 'English (India)')],
  );
  @override
  Future<void> choose(String? id) async => chosen = id;
  @override
  Future<double> rate() async => speed;
  @override
  Future<void> setRate(double rate) async => speed = rate;
}

const _mic = 'Speak to the assistant';

Future<
  ({FakeServer srv, _Voice voice, List<(int, int?)> went, List<String> opened})
>
_open(WidgetTester t, String? heard) async {
  final voice = _Voice();
  final went = <(int, int?)>[];
  final opened = <String>[];
  final srv = FakeServer(standardRoutes());
  setScreen(t, const Size(390, 800));
  await t.pumpWidget(
    wrap(
      ShellNavScope(
        select: (tab, [section]) => went.add((tab, section)),
        child: Align(
          alignment: Alignment.bottomRight,
          child: AssistantMic(
            onOpenStock: opened.add,
            dictation: _Ears(heard),
            speaker: voice,
          ),
        ),
      ),
      services: srv.services(),
      overlay: true,
      size: const Size(390, 800),
    ),
  );
  return (srv: srv, voice: voice, went: went, opened: opened);
}

/// The panel's circle keeps moving while it speaks, so the tests step time themselves.
Future<void> _wait(WidgetTester t) async {
  for (var i = 0; i < 12; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  testWidgets(
    'the round microphone opens the panel, answers aloud and opens the page',
    (t) async {
      final r = await _open(t, 'what is my profit today');
      r.srv.results['research'] = {
        'ok': true,
        'intent': 'portfolio_summary',
        'say': 'Today you are up 120 rupees.',
        'ask_claude': false,
        'tab': null,
        'symbol': null,
      };
      expect(t.getSize(find.bySemanticsLabel(_mic)), const Size(56, 56));
      expect(find.text('Assistant · voice'), findsNothing);
      await t.tap(find.bySemanticsLabel(_mic));
      await _wait(t);
      expect(find.text('Assistant · voice'), findsOneWidget);
      expect(r.srv.posts.single.$1, '/v1/research');
      expect(r.srv.posts.single.$2, {
        'tool': 'say',
        'text': 'what is my profit today',
      });
      expect(find.text('Today you are up 120 rupees.'), findsOneWidget);
      expect(find.text('SPEAKING'), findsOneWidget);
      expect(r.voice.said, ['Today you are up 120 rupees.']);
      expect(r.went, isEmpty); // a question is answered where you are
      r.voice.done!();
      await _wait(t);
      expect(find.text('SPEAKING'), findsNothing);

      // typed, and a share this time
      r.srv.results['research'] = {
        'ok': true,
        'intent': 'open_stock',
        'say': 'Opening Tata Motors.',
        'ask_claude': false,
        'tab': null,
        'symbol': 'TATAMOTORS',
      };
      final before = _Ears.stops;
      await t.enterText(find.byType(TextField), 'tata motors');
      await t.testTextInput.receiveAction(TextInputAction.send);
      await _wait(t);
      expect(
        _Ears.stops,
        greaterThan(before),
      ); // typing turns the microphone off
      expect(r.opened, ['TATAMOTORS']);
      expect(r.voice.said.last, 'Opening Tata Motors.');

      await t.tap(find.byTooltip('Close'));
      await _wait(t);
      expect(find.text('Assistant · voice'), findsNothing);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets(
    'a question it cannot answer goes to Claude only after you say yes',
    (t) async {
      final r = await _open(t, 'why did metals fall this month');
      r.srv.results['research'] = {
        'ok': true,
        'intent': 'unknown',
        'say': 'I did not understand that.',
        'ask_claude': true,
        'tab': null,
        'symbol': null,
      };
      r.srv.results['ask'] = {
        'ok': true,
        'answer': 'Metals fell on weak demand.',
      };
      await t.tap(find.bySemanticsLabel(_mic));
      await _wait(t);
      // nothing is sent to Claude, and nothing is paid, until you say yes
      expect(r.srv.posts.map((p) => p.$1), ['/v1/research']);
      expect(find.textContaining('Send it to Claude?'), findsOneWidget);
      expect(r.voice.said, isEmpty);
      await t.tap(find.text('Send to Claude'));
      await _wait(t);
      expect(r.srv.posts.map((p) => p.$1), ['/v1/research', '/v1/ask']);
      expect(r.srv.posts.last.$2, {
        'question': 'why did metals fall this month',
        'symbol': null,
      });
      expect(find.text('Metals fell on weak demand.'), findsOneWidget);
      expect(r.voice.said, ['Metals fell on weak demand.']);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets(
    'leaving the app stops the reading, and a late answer is not read',
    (t) async {
      final r = await _open(t, 'what is my profit today');
      r.srv.results['research'] = {
        'ok': true,
        'say': 'Today you are up 120 rupees.',
      };
      await t.tap(find.bySemanticsLabel(_mic));
      await _wait(t);
      expect(find.text('SPEAKING'), findsOneWidget);
      t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await _wait(t);
      expect(r.voice.stops, greaterThan(0));
      expect(find.text('SPEAKING'), findsNothing);
      t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      expect(t.takeException(), isNull);
    },
  );

  test('a page command is only a page command when it names one of the app\'s pages and nothing else', () {
    expect(ownPage('open portfolio'), (tabPortfolio, 0, 'your portfolio'));
    expect(ownPage('Open my portfolio page.'), (
      tabPortfolio,
      0,
      'your portfolio',
    ));
    expect(ownPage('open market analysis')?.$1, tabMarkets);
    expect(ownPage('show me the analytics')?.$2, 1);
    expect(ownPage('go to practice account'), (
      tabActivity,
      1,
      'the practice account',
    ));
    expect(ownPage('open paper accounts')?.$2, 2);
    expect(ownPage('take me to the outlook tab')?.$1, tabIntelligence);
    for (final other in [
      'show Infosys',
      'open the news about Tata Steel',
      'what is my profit today',
      'portfolio',
      'open',
      'buy portfolio',
    ]) {
      expect(ownPage(other), isNull, reason: other);
    }
  });

  testWidgets(
    'a page command opens the page at once, sends nothing and closes the panel',
    (t) async {
      final r = await _open(t, 'open market analysis');
      await t.tap(find.bySemanticsLabel(_mic));
      await _wait(t);
      expect(r.went, [(tabMarkets, 0)]);
      expect(r.srv.posts, isEmpty);
      expect(r.voice.said, ['Opening Markets.']);
      expect(find.text('Assistant · voice'), findsNothing);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets(
    'a page the server names is opened and the panel gets out of its way',
    (t) async {
      final r = await _open(t, 'practice please');
      r.srv.results['research'] = {
        'ok': true,
        'say': 'Opening demo.',
        'tab': 'demo',
      };
      await t.tap(find.bySemanticsLabel(_mic));
      await _wait(t);
      expect(r.went, [(tabActivity, 1)]);
      expect(r.voice.said, ['Opening demo.']);
      expect(find.text('Assistant · voice'), findsNothing);
      expect(t.takeException(), isNull);
    },
  );

  testWidgets('saying No sends nothing to Claude', (t) async {
    final r = await _open(t, 'wy did mettle fall');
    r.srv.results['research'] = {
      'ok': true,
      'intent': 'unknown',
      'say': 'I did not understand that.',
      'ask_claude': true,
    };
    await t.tap(find.bySemanticsLabel(_mic));
    await _wait(t);
    await t.tap(find.text('No'));
    await _wait(t);
    expect(r.srv.posts.map((p) => p.$1), ['/v1/research']);
    expect(find.textContaining('Send it to Claude?'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets(
    'the voice can be chosen and tested, and answers can be silenced',
    (t) async {
      final r = await _open(t, null);
      await t.tap(find.bySemanticsLabel(_mic));
      await _wait(t);
      expect(find.textContaining('Nothing was heard'), findsOneWidget);
      await t.tap(find.byTooltip('Choose the voice'));
      await _wait(t);
      await t.tap(find.text('Test voice'));
      expect(r.voice.said, ['This is the voice that will read your answers.']);
      await t.tap(find.byType(DropdownButton<String>));
      await _wait(t);
      await t.tap(find.text('English (India)').last);
      await _wait(t);
      expect(r.voice.chosen, 'en-in-a');
      expect(
        find.text('Slow'),
        findsOneWidget,
      ); // a little slower than the phone's own speed, unless changed
      await t.tap(find.byType(DropdownButton<double>));
      await _wait(t);
      await t.tap(find.text('Slower').last);
      await _wait(t);
      expect(r.voice.speed, 0.7);

      await t.tap(find.byTooltip('Stop reading answers aloud'));
      r.srv.results['research'] = {
        'ok': true,
        'say': 'The NSE is closed today.',
        'tab': null,
      };
      await t.enterText(find.byType(TextField), 'is the market open');
      await t.testTextInput.receiveAction(TextInputAction.send);
      await _wait(t);
      expect(find.text('The NSE is closed today.'), findsOneWidget);
      expect(r.voice.said.length, 1); // silenced: shown, not read
      expect(t.takeException(), isNull);
    },
  );
}
