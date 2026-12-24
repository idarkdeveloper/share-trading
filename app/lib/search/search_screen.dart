import '../shell/shell_nav.dart';

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../data/api_client.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../stop/stop_sheet.dart';
import '../widgets/watch_star.dart';
import 'commands.dart';
import 'dictation.dart';

/// Search and ask. Typed or spoken text goes through [parseCommand]; nothing here can change anything.
class SearchScreen extends StatefulWidget {
  const SearchScreen({
    super.key,
    required this.onOpenStock,
    required this.onGoTo,
    this.dictation,
    this.debounce = const Duration(milliseconds: 300),
  });
  final void Function(String symbol) onOpenStock;
  final GoTo onGoTo;
  final Dictation? dictation;
  final Duration debounce;

  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  final _text = TextEditingController();
  Timer? _timer;
  List<Json> _matches = const [];
  String? _note;
  bool _searching = false;
  Command? _answer;
  int _asked = 0; // only the answer to the latest search may be shown

  @override
  void dispose() {
    _timer?.cancel();
    _text.dispose();
    super.dispose();
  }

  void _changed(String s) {
    _timer?.cancel();
    _asked++; // the text has changed: an answer still on its way is for something else
    final cmd = parseCommand(s);
    setState(() {
      _searching = false;
      _answer = cmd is Refused ? cmd : null;
      if (cmd is Refused || s.trim().length < 2) _matches = const [];
      _note = null;
    });
    if (cmd is Refused || s.trim().length < 2) return;
    _timer = Timer(
      widget.debounce,
      () => _search(cmd is ShowShare ? cmd.query : s.trim()),
    );
  }

  Future<void> _search(String q) async {
    if (q.length < 2) return;
    final mine = ++_asked;
    setState(() => _searching = true);
    final r = await ServicesScope.of(context).api
        .get('/v1/search', query: {'q': q});
    if (!mounted || mine != _asked) return;
    setState(() {
      _searching = false;
      switch (r) {
        case Ok(:final value):
          _matches = rowsAt(value, 'matches');
          _note = _matches.isEmpty ? 'No match for "$q".' : null;
        case Unreachable(:final why):
          _matches = const [];
          _note = why;
        default:
          _matches = const [];
          _note = 'Search is not available right now.';
      }
    });
  }

  void _submit(String s) {
    final cmd = parseCommand(s);
    switch (cmd) {
      case ShowPortfolio():
        Navigator.of(context).pop();
        widget.onGoTo(tabPortfolio, sectionHoldings);
      case ShowPractice():
        Navigator.of(context).pop();
        widget.onGoTo(tabActivity, sectionPractice);
      case ShowShare(:final query):
        _timer?.cancel();
        _search(query);
      case Unknown():
        break;
      default:
        setState(() {
          _answer = cmd;
          _matches = const [];
        });
    }
  }

  Future<void> _speak() async {
    final d = widget.dictation;
    if (d == null) return;
    final said = await d.listen();
    if (!mounted) return;
    if (said == null || said.trim().isEmpty) {
      setState(() => _note = 'I did not catch that. Try again or type it.');
      return;
    }
    _text.text = said;
    _changed(said);
    _submit(said);
  }

  Widget _card(String s) => Glass(
    child: Text(
      s,
      style: const TextStyle(fontSize: 14, color: Tokens.text, height: 1.4),
    ),
  );

  Widget _answerCard(BuildContext context) {
    final sv = ServicesScope.of(context);
    return switch (_answer) {
      Refused(:final why) => _card(why),
      ShowCash() => _card(
        'Cash available: ${formatInr(numAt(sv.portfolio.state.data, 'cash'))}',
      ),
      ShowNews() => _card(
        'News is not in the app yet. Claude\'s ideas and the disclosed deals are on the Ideas screen.',
      ),
      _ => const SizedBox.shrink(),
    };
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Tokens.ground,
    appBar: AppBar(
      backgroundColor: Tokens.solid,
      title: TextField(
        controller: _text,
        autofocus: true,
        textInputAction: TextInputAction.search,
        style: const TextStyle(color: Tokens.text),
        decoration: const InputDecoration(
          hintText: 'Search a share, or ask',
          hintStyle: TextStyle(color: Tokens.muted),
          border: InputBorder.none,
        ),
        onChanged: _changed,
        onSubmitted: _submit,
      ),
      actions: [
        const StopButton(),
        if (widget.dictation != null)
          IconButton(
            tooltip: 'Speak',
            constraints: const BoxConstraints(
              minWidth: Tokens.minTouch,
              minHeight: Tokens.minTouch,
            ),
            onPressed: _speak,
            icon: const Icon(Icons.mic_none_rounded, color: Tokens.text),
          ),
      ],
    ),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (_searching) const LinearProgressIndicator(minHeight: 2),
        _answerCard(context),
        if (_note != null)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(
              _note!,
              style: const TextStyle(fontSize: 14, color: Tokens.muted),
            ),
          ),
        for (final m in _matches)
          Row(
            children: [
              Expanded(
                child: InkWell(
                  onTap: strAt(m, 'symbol') == null
                      ? null
                      : () => widget.onOpenStock(strAt(m, 'symbol')!),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      minHeight: Tokens.minTouch + 8,
                    ),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            strAt(m, 'symbol') ?? 'Unknown',
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                              color: Tokens.text,
                            ),
                          ),
                          if (strAt(m, 'name') != null)
                            Text(
                              strAt(m, 'name')!,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 12,
                                color: Tokens.muted,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              if (strAt(m, 'symbol') != null) WatchStar(strAt(m, 'symbol')!),
            ],
          ),
      ],
    ),
  );
}
