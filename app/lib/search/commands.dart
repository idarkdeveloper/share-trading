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
bool _has(String t, List<String> words) =>
    RegExp('\\b(${words.join('|')})\\b').hasMatch(t);

/// Reads only. Anything that could change something is refused first, whatever else the text says.
Command parseCommand(String text) {
  final t = text.trim().toLowerCase();
  if (t.isEmpty) return const Unknown();
  if (_change.hasMatch(t)) return const Refused(refusal);
  if (_has(t, ['portfolio', 'holdings'])) return const ShowPortfolio();
  if (_has(t, ['cash', 'balance'])) return const ShowCash();
  if (_has(t, ['news'])) return const ShowNews();
  if (_has(t, ['practice', 'paper'])) return const ShowPractice();
  final m = RegExp(r'^(show|open)\s+(.+)$').firstMatch(text.trim());
  return ShowShare((m != null ? m.group(2)! : text).trim());
}
