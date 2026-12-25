import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart';
import '../data/action_job.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../search/dictation.dart';
import '../shell/app_shell.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/form_parts.dart';
import 'voice.dart';

const _general = [
  'Which holding is my biggest risk, and why?',
  'What moved my portfolio today?',
  'Am I too concentrated in a few shares?',
];
const _aboutShare = [
  'What are the main risks here?',
  'What is the case for and against this share?',
  'What do the latest results and price say?',
];

/// The Ask Claude section of the Intelligence tab.
class AskScreen extends StatelessWidget {
  const AskScreen({super.key});

  @override
  Widget build(BuildContext context) => ListView(
    padding: const EdgeInsets.fromLTRB(16, 4, 16, dockClearance),
    children: const [AskClaudeCard()],
  );
}

/// One question to Claude, answered from the server's saved figures. The answer is words: nothing here can place or
/// change an order.
class AskClaudeCard extends StatefulWidget {
  const AskClaudeCard({super.key, this.symbol, this.dictation, this.speaker});
  final String? symbol;

  /// The phone's speech to text and its reading voice; given by a test, else the phone's own.
  final Dictation? dictation;
  final Speaker? speaker;

  @override
  State<AskClaudeCard> createState() => _AskClaudeCardState();
}

class _AskClaudeCardState extends State<AskClaudeCard>
    with WidgetsBindingObserver {
  final _text = TextEditingController();
  String? _problem;
  ActionJob? _job;
  late final Dictation _ears = widget.dictation ?? PhoneDictation();
  late final Speaker _voice = widget.speaker ?? PhoneSpeaker();
  bool _listening = false, _reading = false;

  Future<void> _dictate() async {
    setState(() {
      _listening = true;
      _problem = null;
    });
    final heard = await _ears.listen();
    if (!mounted) return;
    setState(() {
      _listening = false;
      // the words go into the box to be read before they are sent: a question costs money
      if (heard == null || heard.trim().isEmpty) {
        _problem = 'Nothing was heard. Check the microphone permission, or type the question.';
      } else {
        _text.text = heard;
      }
    });
  }

  Future<void> _read(String text) async {
    if (_reading) {
      await _voice.stop();
      if (mounted) setState(() => _reading = false);
      return;
    }
    _voice.onDone = () {
      if (mounted) setState(() => _reading = false);
    };
    setState(() => _reading = true);
    final ok = await _voice.speak(text);
    if (mounted && !ok) {
      setState(() {
        _reading = false;
        _problem = 'This phone has no voice to read with. Install one in Android\'s text-to-speech settings.';
      });
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  /// Off the screen (another app, the lock screen): the reading stops.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed || !_reading) return;
    _voice.stop();
    setState(() => _reading = false);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_job != null) return;
    // kept by the services: a question is paid for, so its answer waits while another page is open
    final job = _job = ServicesScope.of(context)
        .job('ask ${widget.symbol ?? ''}');
    // back on the page with no answer: the question is there to send again
    if (job.waiting || (job.result != null && _answerOf(job) == null)) {
      _text.text = job.sent?['question'] as String? ?? '';
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    if (_reading) _voice.stop();
    _voice.onDone = null;
    _text.dispose();
    super.dispose();
  }

  Json? _answerOf(ActionJob job) => switch (job.result) {
    Done(:final body) when strAt(body, 'answer') != null => body,
    _ => null,
  };

  Future<void> _ask(String raw) async {
    final job = _job!;
    // the server takes one line of text
    final q = raw.replaceAll(RegExp(r'\s+'), ' ').trim();
    if (q.isEmpty) {
      job.forget();
      setState(() => _problem = 'Type a question first.');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() => _problem = null);
    await job.send(ServicesScope.of(context).actions, 'ask', {
      'question': q,
      'symbol': widget.symbol,
    }, waitFor: const Duration(seconds: 120));
    if (mounted && _answerOf(job) != null) _text.clear();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _job!,
    builder: (context, _) => _card(_job!),
  );

  Widget _card(ActionJob job) {
    final a = _answerOf(job), r = job.result, asking = job.waiting;
    final problem =
        _problem ??
        (r == null || a != null
            ? null
            : r is Done
            ? 'No answer came back.'
            : problemWords(r));
    final cost = numAt(a, 'cost_usd'), left = numAt(a, 'left_today');
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CardTitle(
            widget.symbol == null
                ? 'Ask Claude'
                : 'Ask Claude about ${widget.symbol}',
          ),
          const SizedBox(height: 4),
          Hint(
            'Each question sends your holdings${widget.symbol == null ? '' : ' and this share\'s page'} to Claude and costs a few US cents on your account. It answers from the server\'s saved figures and cannot place orders.',
          ),
          const SizedBox(height: 12),
          FormBox(
            label: 'Your question',
            controller: _text,
            maxLines: 4,
            formatters: [LengthLimitingTextInputFormatter(480)],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: FilledButton(
                  onPressed: asking ? null : () => _ask(_text.text),
                  child: Text(asking ? 'Claude is reading…' : 'Ask'),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.outlined(
                tooltip: _listening ? 'Listening' : 'Speak your question',
                onPressed: asking || _listening ? null : _dictate,
                icon: Icon(
                  _listening ? Icons.hearing_rounded : Icons.mic_none_rounded,
                ),
              ),
            ],
          ),
          if (asking) const Busy(),
          if (problem != null) Problem(problem),
          if (a == null && !asking) ...[
            const SizedBox(height: 8),
            for (final s in widget.symbol == null ? _general : _aboutShare)
              TextButton(
                onPressed: () => _ask(s),
                style: TextButton.styleFrom(
                  alignment: Alignment.centerLeft,
                  padding: EdgeInsets.zero,
                  minimumSize: const Size(0, Tokens.minTouch),
                ),
                child: Text(s, textAlign: TextAlign.start),
              ),
          ],
          if (a != null) ...[
            const SizedBox(height: 16),
            Text(
              job.sent?['question'] as String? ?? '',
              style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: Tokens.muted,
              ),
            ),
            const SizedBox(height: 8),
            Semantics(
              liveRegion: true,
              child: SelectableText(
                strAt(a, 'answer')!,
                style: const TextStyle(
                  fontSize: 15.5,
                  height: 1.5,
                  color: Tokens.text,
                ),
              ),
            ),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: () => _read(strAt(a, 'answer')!),
                icon: Icon(
                  _reading ? Icons.stop_rounded : Icons.volume_up_rounded,
                ),
                label: Text(_reading ? 'Stop reading' : 'Read aloud'),
              ),
            ),
            const SizedBox(height: 4),
            Hint(
              [
                'Answered by ${strAt(a, 'model') ?? 'Claude'}',
                if (cost != null) 'cost \$${cost.toStringAsFixed(3)}',
                if (left != null) '${left.toInt()} questions left today',
              ].join(', '),
            ),
            const Hint('It can be wrong. Check a figure before you act on it.'),
          ],
        ],
      ),
    );
  }
}
