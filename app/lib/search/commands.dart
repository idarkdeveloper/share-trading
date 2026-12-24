sealed class Command {
  const Command();
}

class ShowShare extends Command {
  const ShowShare(this.query);
  final String query;
}

class ShowNews extends Command {
  const ShowNews();
}

class ShowPortfolio extends Command {
  const ShowPortfolio();
}

class ShowCash extends Command {
  const ShowCash();
}

class ShowPractice extends Command {
  const ShowPractice();
}

class Refused extends Command {
  const Refused(this.why);
  final String why;
}

class Unknown extends Command {
  const Unknown();
}

const refusal = 'This app cannot do that from a command.';
final _change = RegExp(
  r'\b(buy|sell|order|approve|place|stop|halt|cancel|change|set)\b',
  caseSensitive: false,
);

/// Words that may stand around a command without changing what it asks.
const _filler = {
  'and',
  'show',
  'open',
  'go',
  'to',
  'see',
  'me',
  'my',
  'the',
  'latest',
  'today',
  'todays',
  'please',
  'what',
  'is',
  'how',
  'much', 'do', 'i', 'have', 'all', 'a', 'of', //
};
const _portfolio = {'portfolio', 'holdings'};
const _cash = {'cash', 'balance', 'available'};
const _news = {'news', 'headlines'};

/// What may be said beside "practice" or "paper" and still mean the practice account.
const _practice = {
  'practice',
  'paper',
  'account',
  'accounts',
  'portfolio',
  'holdings',
  'positions',
  'orders',
  'trade',
  'trades',
  'trading',
  'stocks',
  'shares',
  'money',
  'cash',
  'balance',
  'value',
  'profit',
  'loss',
  'performance',
  'results',
  'history',
  'tab',
  'page', //
};

/// A command only when nothing else is said: a share's name may contain any of these words ("Sample Paper Mills",
/// "Sample Holdings"), and then it is the share that is meant.
bool _only(String t, Set<String> words, List<String> keys) {
  final said = [
    for (final w
        in t.replaceAll(RegExp(r"[^a-z0-9 ]"), '').split(RegExp(r'\s+')))
      if (w.isNotEmpty && !_filler.contains(w)) w,
  ];
  return said.any(keys.contains) && said.every(words.contains);
}

/// Reads only. Anything that could change something is refused first, whatever else the text says.
Command parseCommand(String text) {
  final t = text.trim().toLowerCase();
  if (t.isEmpty) return const Unknown();
  if (_change.hasMatch(t)) return const Refused(refusal);
  if (_only(t, _portfolio, ['portfolio', 'holdings'])) {
    return const ShowPortfolio();
  }
  if (_only(t, _practice, ['practice', 'paper'])) return const ShowPractice();
  if (_only(t, _cash, ['cash', 'balance'])) return const ShowCash();
  if (_only(t, _news, ['news', 'headlines']) ||
      RegExp(r'\bnews (on|about|for|of)\b').hasMatch(t)) {
    return const ShowNews();
  }
  final m = RegExp(r'^(show|open)\s+(.+)$').firstMatch(text.trim());
  return ShowShare((m != null ? m.group(2)! : text).trim());
}
