import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart';
import '../data/action_job.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../shell/app_shell.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/form_parts.dart';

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
  const AskClaudeCard({super.key, this.symbol});
  final String? symbol;

  @override
  State<AskClaudeCard> createState() => _AskClaudeCardState();
}

class _AskClaudeCardState extends State<AskClaudeCard> {
  final _text = TextEditingController();
  String? _problem;
  ActionJob? _job;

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
          FilledButton(
            onPressed: asking ? null : () => _ask(_text.text),
            child: Text(asking ? 'Claude is reading…' : 'Ask'),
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
            const SizedBox(height: 10),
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
