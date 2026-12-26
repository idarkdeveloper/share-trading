import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../search/dictation.dart';
import '../shell/shell_nav.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import 'voice.dart';

/// Where the server's page names are in this app: (tab, section).
const _pages = <String, (int, int)>{
  'live': (tabPortfolio, 0),
  'portfolio': (tabPortfolio, 0),
  'demo': (tabActivity, 1),
  'practice': (tabActivity, 1),
  'paper accounts': (tabActivity, 2),
  'replay': (tabActivity, 3),
  'screener': (tabMarkets, 0),
  'research': (tabIntelligence, 3),
  'tools': (tabIntelligence, 3),
  'deals': (tabIntelligence, 4),
};

/// The app's own pages by the names people say: (tab, section, the name it answers with). "Open analytics" or
/// "show my watchlist" is done on the phone at once, with nothing sent to the server.
const _own = <String, (int, int, String)>{
  'home': (tabHome, 0, 'Home'),
  'markets': (tabMarkets, 0, 'Markets'),
  'market': (tabMarkets, 0, 'Markets'),
  'market analysis': (tabMarkets, 0, 'Markets'),
  'screener': (tabMarkets, 0, 'the Screener'),
  'sectors': (tabMarkets, 0, 'the Screener'),
  'watchlist': (tabMarkets, 1, 'your watchlist'),
  'watch list': (tabMarkets, 1, 'your watchlist'),
  'news': (tabMarkets, 2, 'the news on your holdings'),
  'holdings news': (tabMarkets, 2, 'the news on your holdings'),
  'portfolio': (tabPortfolio, 0, 'your portfolio'),
  'holdings': (tabPortfolio, 0, 'your holdings'),
  'shares': (tabPortfolio, 0, 'your holdings'),
  'analytics': (tabPortfolio, 1, 'Analytics'),
  'analysis': (tabPortfolio, 1, 'Analytics'),
  'portfolio analysis': (tabPortfolio, 1, 'Analytics'),
  'portfolio analytics': (tabPortfolio, 1, 'Analytics'),
  'allocation': (tabPortfolio, 1, 'Analytics'),
  'ai insights': (tabPortfolio, 2, 'AI Insights'),
  'insights': (tabPortfolio, 2, 'AI Insights'),
  'intelligence': (tabIntelligence, 0, 'Intelligence'),
  'claude': (tabIntelligence, 0, 'Claude\'s recommendations'),
  'recommendations': (tabIntelligence, 0, 'Claude\'s recommendations'),
  'outlook': (tabIntelligence, 1, 'the Outlook'),
  'forecast': (tabIntelligence, 1, 'the Outlook'),
  'ask': (tabIntelligence, 2, 'Ask Claude'),
  'ask claude': (tabIntelligence, 2, 'Ask Claude'),
  'research': (tabIntelligence, 3, 'Research'),
  'tools': (tabIntelligence, 3, 'Research'),
  'smart money': (tabIntelligence, 4, 'Smart money'),
  'deals': (tabIntelligence, 4, 'Smart money'),
  'track record': (tabIntelligence, 5, 'the track record'),
  'activity': (tabActivity, 0, 'Activity'),
  'orders': (tabActivity, 0, 'your orders'),
  'practice': (tabActivity, 1, 'the practice account'),
  'practice account': (tabActivity, 1, 'the practice account'),
  'paper accounts': (tabActivity, 2, 'the paper accounts'),
  'paper account': (tabActivity, 2, 'the paper accounts'),
  'replays': (tabActivity, 3, 'Replays'),
  'replay': (tabActivity, 3, 'Replays'),
};
final _verb = RegExp(
  r'^(please )?(open|show|go to|goto|take me to|view|display|see)( me)?( up)? ',
);
final _filler = RegExp(r'\b(my|the|a|page|tab|screen|section|please)\b');

/// The page a sentence asks to open, when it is only that: "open my portfolio page". A sentence with anything else in
/// it ("show Infosys", "open the news about Tata Steel") is not a page command and goes to the server.
(int, int, String)? ownPage(String sentence) {
  final t = sentence
      .toLowerCase()
      .replaceAll(RegExp(r"[^a-z ]"), ' ')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
  final m = _verb.firstMatch('$t ');
  if (m == null) return null;
  final rest = t
      .substring(m.end > t.length ? t.length : m.end)
      .replaceAll(_filler, ' ')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
  return _own[rest];
}

enum _Now { idle, listening, thinking, claude, speaking }

/// The reading speeds offered (1.0 is the phone's own).
const _speeds = [
  (0.7, 'Slower'),
  (0.85, 'Slow'),
  (1.0, 'Normal'),
  (1.2, 'Fast'),
];

const _label = {
  _Now.listening: 'LISTENING',
  _Now.thinking: 'THINKING',
  _Now.claude: 'ASKING CLAUDE',
  _Now.speaking: 'SPEAKING',
};

/// The assistant: a round microphone floating at the bottom right of every tab, which opens a voice panel. Say or type
/// "open practice" or "what is my profit today": the server turns the sentence into a page to open or a fixed sentence
/// over your saved figures (free, never Claude), and the phone reads it aloud. A question it has no answer for goes on
/// to Claude, which costs a few cents and counts towards the day's questions. Nothing here can place an order.
class AssistantMic extends StatefulWidget {
  const AssistantMic({
    super.key,
    required this.onOpenStock,
    this.dictation,
    this.speaker,
  });
  final void Function(String) onOpenStock;
  final Dictation? dictation;
  final Speaker? speaker;

  @override
  State<AssistantMic> createState() => _AssistantMicState();
}

class _AssistantMicState extends State<AssistantMic>
    with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  late final Dictation _ears = widget.dictation ?? PhoneDictation();
  late final Speaker _voice = widget.speaker ?? PhoneSpeaker();
  late final _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );
  final _text = TextEditingController();
  bool _open = false, _muted = false, _picking = false;
  _Now _now = _Now.idle;
  String? _heard, _answer;

  /// A question the assistant could not answer, waiting for your yes before it goes to Claude (which costs money).
  String? _forClaude;
  int _turn = 0;
  ({String? chosen, List<VoiceOption> voices})? _voices;
  double _rate = defaultSpeechRate;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  /// Off the screen (another app, the lock screen): nothing more is heard or read aloud, and an answer on its way is
  /// not read when it comes.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) return;
    _turn++;
    _ears.stop();
    _voice.stop();
    if (_now != _Now.idle) _set(_Now.idle);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _turn++;
    _ears.stop();
    _voice.stop();
    _voice.onDone = null;
    _pulse.dispose();
    _text.dispose();
    super.dispose();
  }

  void _set(_Now now) {
    if (!mounted) return;
    setState(() => _now = now);
    final still =
        now == _Now.idle ||
        EffectsScope.of(context) ||
        MediaQuery.disableAnimationsOf(context);
    still ? _pulse.stop() : _pulse.repeat(reverse: true);
  }

  Future<void> _close() async {
    _turn++;
    await _ears.stop();
    await _voice.stop();
    if (!mounted) return;
    setState(() => _open = _picking = false);
    _set(_Now.idle);
  }

  /// The round button: listen, stop listening, or stop the reading.
  Future<void> _mic() async {
    if (_now == _Now.listening) {
      return _ears.stop(); // listen() ends with the words so far
    }
    if (_now == _Now.speaking) {
      await _voice.stop();
      return _set(_Now.idle);
    }
    if (_now != _Now.idle) return;
    final turn = ++_turn;
    setState(() {
      _open = true;
      _picking = false;
      _heard = _answer = _forClaude = null;
    });
    _set(_Now.listening);
    final heard = await _ears.listen();
    if (!mounted || turn != _turn) return;
    if (heard == null || heard.trim().isEmpty) {
      setState(
        () => _answer =
            'Nothing was heard. Check the microphone permission, or type it.',
      );
      return _set(_Now.idle);
    }
    await _send(heard);
  }

  Future<void> _send(String raw) async {
    final q = raw.replaceAll(RegExp(r'\s+'), ' ').trim();
    if (q.isEmpty || _now == _Now.thinking || _now == _Now.claude) return;
    final turn = ++_turn;
    FocusScope.of(context).unfocus();
    // found before the wait: the page may have changed by the time the answer comes
    final go = ShellNavScope.maybeOf(context)?.select;
    final own = ownPage(q);
    if (own != null && go != null) {
      // one of this app's own pages: opened at once, nothing sent, and the panel gets out of the page's way
      await _ears.stop();
      await _voice.stop();
      if (!mounted || turn != _turn) return;
      setState(() {
        _heard = q;
        _answer = 'Opening ${own.$3}.';
        _forClaude = null;
        _picking = _open = false;
        _text.clear();
      });
      go(own.$1, own.$2);
      return _read('Opening ${own.$3}.', turn);
    }
    final actions = ServicesScope.of(context).actions;
    await _ears.stop(); // typed while it was listening: the microphone goes off
    await _voice.stop();
    if (!mounted || turn != _turn) return;
    setState(() {
      _heard = q.length > 300 ? q.substring(0, 300) : q;
      _answer = _forClaude = null;
      _picking = false; // the answer is shown where the voice list was
      _text.clear();
    });
    _set(_Now.thinking);
    final r = await actions.send('research', {
      'tool': 'say',
      'text': _heard,
    }, waitFor: const Duration(seconds: 30));
    if (!mounted || turn != _turn) return;
    final body = r is Done ? r.body : null;
    final said = strAt(body, 'say');
    if (boolAt(body, 'ask_claude')) {
      // a misheard sentence must not cost money: it is shown, and goes to Claude only on your yes
      setState(() => _forClaude = _heard);
      return _set(_Now.idle);
    }
    setState(
      () => _answer =
          said ??
          (r is Done
              ? 'No answer came back.'
              // an older server does not know the assistant's request
              : problemWords(r) == 'bad request'
              ? 'The server does not have the assistant yet. It works once the server is updated.'
              : problemWords(r)),
    );
    if (said == null) return _set(_Now.idle);
    final symbol = strAt(body, 'symbol'), page = _pages[strAt(body, 'tab')];
    if (symbol != null) {
      widget.onOpenStock(symbol);
    } else if (page != null && go != null) {
      go(page.$1, page.$2);
      setState(() => _open = false); // the page it opened is not left covered
    }
    await _read(said, turn);
  }

  Future<void> _read(String said, int turn) async {
    if (_muted) return _set(_Now.idle);
    _voice.onDone = () {
      if (turn == _turn) _set(_Now.idle);
    };
    _set(_Now.speaking);
    if (!await _voice.speak(said) && turn == _turn) _set(_Now.idle);
  }

  /// Your yes: the waiting question goes to Claude. It is paid for and counts towards the day's questions.
  Future<void> _askClaude() async {
    final q = _forClaude;
    if (q == null) return;
    final turn = ++_turn;
    final actions = ServicesScope.of(context).actions;
    setState(() => _forClaude = null);
    _set(_Now.claude);
    final c = await actions.send('ask', {
      'question': q,
      'symbol': null,
    }, waitFor: const Duration(seconds: 120));
    if (!mounted || turn != _turn) return;
    final answer = c is Done ? strAt(c.body, 'answer') : null;
    setState(
      () => _answer =
          answer ?? (c is Done ? 'Claude gave no answer.' : problemWords(c)),
    );
    if (answer == null) return _set(_Now.idle);
    await _read(answer, turn);
  }

  Future<void> _pick() async {
    setState(() => _picking = !_picking);
    if (_picking && _voices == null) {
      final got = await _voice.voices();
      final rate = await _voice.rate();
      if (mounted) {
        setState(() {
          _voices = got;
          _rate = rate;
        });
      }
    }
  }

  Color get _tone => switch (_now) {
    _Now.listening => Tokens.loss,
    _Now.thinking || _Now.claude => Tokens.warning,
    _Now.speaking => Tokens.accent,
    _Now.idle => Tokens.muted,
  };

  Widget _round({required double size, required VoidCallback? onTap}) {
    final stop = _now == _Now.listening || _now == _Now.speaking;
    final busy = _now == _Now.thinking || _now == _Now.claude;
    return Semantics(
      button: true,
      label: _now == _Now.listening
          ? 'Stop listening'
          : _now == _Now.speaking
          ? 'Stop reading'
          : 'Speak to the assistant',
      child: ExcludeSemantics(
        child: Material(
          color: stop ? Tokens.loss : Tokens.action,
          shape: const CircleBorder(),
          elevation: 6,
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: busy ? null : onTap,
            child: SizedBox(
              width: size,
              height: size,
              child: busy
                  ? Padding(
                      padding: EdgeInsets.all(size * 0.3),
                      child: const CircularProgressIndicator(
                        strokeWidth: 2.5,
                        color: Tokens.onAction,
                      ),
                    )
                  : Icon(
                      stop ? Icons.stop_rounded : Icons.mic_rounded,
                      size: size * 0.5,
                      color: Tokens.onAction,
                    ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (!_open) return _round(size: 56, onTap: _mic);
    // above the keyboard while typing (the tab bar under this is about 72 tall)
    final keys = MediaQuery.viewInsetsOf(context).bottom;
    return Padding(
      padding: EdgeInsets.only(bottom: keys > 72 ? keys - 72 : 0),
      child: Material(
        color: Tokens.bar,
        elevation: 12,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(22),
          side: const BorderSide(color: Tokens.edge),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 6, 8, 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Assistant · voice',
                      style: TextStyle(fontSize: 14, color: Tokens.muted),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Choose the voice',
                    onPressed: _pick,
                    icon: const Icon(Icons.tune_rounded),
                  ),
                  IconButton(
                    tooltip: _muted
                        ? 'Read answers aloud'
                        : 'Stop reading answers aloud',
                    onPressed: () {
                      setState(() => _muted = !_muted);
                      if (_muted && _now == _Now.speaking) {
                        _voice.stop();
                        _set(_Now.idle);
                      }
                    },
                    icon: Icon(
                      _muted
                          ? Icons.volume_off_rounded
                          : Icons.volume_up_rounded,
                    ),
                  ),
                  IconButton(
                    tooltip: 'Close',
                    onPressed: _close,
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ),
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: _picking ? _voicePicker() : _stage(),
              ),
              const Padding(
                padding: EdgeInsets.only(right: 8, top: 10, bottom: 10),
                child: Divider(height: 1, color: Tokens.edge),
              ),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _text,
                      textInputAction: TextInputAction.send,
                      onSubmitted: _send,
                      inputFormatters: [LengthLimitingTextInputFormatter(300)],
                      style: const TextStyle(fontSize: 15, color: Tokens.text),
                      decoration: InputDecoration(
                        hintText: 'Type a question',
                        hintStyle: const TextStyle(color: Tokens.muted),
                        filled: true,
                        fillColor: Tokens.glass,
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 18,
                          vertical: 12,
                        ),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(28),
                          borderSide: BorderSide.none,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: _round(size: 52, onTap: _mic),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// The glowing circle, what is happening in a word, and the words heard or answered.
  Widget _stage() => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      SizedBox(
        height: 124,
        child: Center(
          child: ExcludeSemantics(
            child: AnimatedBuilder(
              animation: _pulse,
              builder: (context, _) => Transform.scale(
                scale: _now == _Now.idle ? 0.8 : 0.9 + 0.18 * _pulse.value,
                child: Container(
                  width: 84,
                  height: 84,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: RadialGradient(
                      colors: [
                        Colors.white.withValues(alpha: 0.95),
                        _tone,
                        _tone.withValues(alpha: 0),
                      ],
                      stops: const [0, 0.55, 1],
                    ),
                    boxShadow: [
                      BoxShadow(
                        color: _tone.withValues(alpha: 0.55),
                        blurRadius: 36,
                        spreadRadius: 4,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      if (_label[_now] != null)
        Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Text(
            _label[_now]!,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              letterSpacing: 1.2,
              color: _tone,
            ),
          ),
        ),
      if (_heard != null)
        Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Text(
            _heard!,
            textAlign: TextAlign.center,
            style: const TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: Tokens.muted,
            ),
          ),
        ),
      if (_forClaude != null) ...[
        const Text(
          'The assistant has no answer for that. Send it to Claude? It costs a few US cents.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 14.5, height: 1.4, color: Tokens.text),
        ),
        const SizedBox(height: 8),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            OutlinedButton(
              onPressed: () => setState(() => _forClaude = null),
              child: const Text('No'),
            ),
            const SizedBox(width: 12),
            FilledButton(
              onPressed: _askClaude,
              child: const Text('Send to Claude'),
            ),
          ],
        ),
      ] else if (_answer != null)
        ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 220),
          child: SingleChildScrollView(
            child: Semantics(
              liveRegion: true,
              child: Text(
                _answer!,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 15.5,
                  height: 1.4,
                  color: Tokens.text,
                ),
              ),
            ),
          ),
        )
      else
        Text(
          switch (_now) {
            _Now.listening =>
              'Pause when you are done, or tap the mic to stop.',
            _Now.claude => 'Claude is reading…',
            _Now.thinking => 'Working it out…',
            _ => 'Ask about your portfolio, the news or any share. Tap the microphone or type.',
          },
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 13.5, color: Tokens.muted),
        ),
    ],
  );

  Widget _voicePicker() {
    final v = _voices;
    final known = v != null && v.voices.any((o) => o.id == v.chosen);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: Tokens.glass,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'Voice',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 13, color: Tokens.muted),
            ),
            const SizedBox(height: 6),
            if (v == null)
              const Center(child: CircularProgressIndicator())
            else if (v.voices.isEmpty)
              const Text(
                'This phone has no English voice installed. Add one in Android\'s text-to-speech settings.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13.5, color: Tokens.text),
              )
            else ...[
              DropdownButton<String>(
                isExpanded: true,
                value: known ? v.chosen : '',
                dropdownColor: Tokens.glass,
                style: const TextStyle(fontSize: 15, color: Tokens.text),
                items: [
                  const DropdownMenuItem(
                    value: '',
                    child: Text(
                      'Automatic (Indian English if the phone has it)',
                    ),
                  ),
                  for (final o in v.voices)
                    DropdownMenuItem(
                      value: o.id,
                      child: Text(o.label, overflow: TextOverflow.ellipsis),
                    ),
                ],
                onChanged: (id) async {
                  final chosen = id == null || id.isEmpty ? null : id;
                  await _voice.choose(chosen);
                  if (mounted) {
                    setState(
                      () => _voices = (chosen: chosen, voices: v.voices),
                    );
                  }
                },
              ),
              const SizedBox(height: 6),
              const Text(
                'Speed',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13, color: Tokens.muted),
              ),
              DropdownButton<double>(
                isExpanded: true,
                // the saved speed, or the nearest one offered
                value: _speeds
                    .map((e) => e.$1)
                    .reduce(
                      (a, b) => (a - _rate).abs() <= (b - _rate).abs() ? a : b,
                    ),
                dropdownColor: Tokens.glass,
                style: const TextStyle(fontSize: 15, color: Tokens.text),
                items: [
                  for (final e in _speeds)
                    DropdownMenuItem(value: e.$1, child: Text(e.$2)),
                ],
                onChanged: (v) async {
                  if (v == null) return;
                  await _voice.setRate(v);
                  if (mounted) setState(() => _rate = v);
                },
              ),
              const SizedBox(height: 6),
              OutlinedButton(
                onPressed: () => _voice.speak(
                  'This is the voice that will read your answers.',
                ),
                child: const Text('Test voice'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
