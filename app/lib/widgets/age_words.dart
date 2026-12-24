import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/view_store.dart';
import '../theme/format.dart';
import '../theme/tokens.dart';

/// "5 minutes ago", "3 days ago"; "just now" under a minute (and for a time a little ahead of this phone's clock).
String agoWords(Duration d) {
  String n(int v, String unit) => '$v $unit${v == 1 ? '' : 's'} ago';
  if (d.inDays > 0) return n(d.inDays, 'day');
  if (d.inHours > 0) return n(d.inHours, 'hour');
  if (d.inMinutes > 0) return n(d.inMinutes, 'minute');
  return 'just now';
}

/// "13:55 IST, 5 minutes ago", or null without a time.
String? whenWords(DateTime? at, DateTime now) => at == null
    ? null
    : '${formatIst(at, now)}, ${agoWords(now.difference(at))}';

DateTime? timeAt(Object? m, String k) => DateTime.tryParse(strAt(m, k) ?? '');

const _ist = Duration(hours: 5, minutes: 30);

/// Are the two moments on the same day in India?
bool sameIstDay(DateTime a, DateTime b) {
  final x = a.toUtc().add(_ist), y = b.toUtc().add(_ist);
  return x.year == y.year && x.month == y.month && x.day == y.day;
}

/// "14 Dec" in India's day, with the year when it is not this one. Null when the text is not a time.
String? dayWords(String? iso, DateTime now) {
  final t = DateTime.tryParse(iso ?? '');
  if (t == null) return null;
  final d = t.isUtc || iso!.contains('T') ? t.toUtc().add(_ist) : t;
  final day = formatIst(t, t.add(const Duration(days: 2))).split(',').first;
  return d.year == now.toUtc().add(_ist).year ? day : '$day ${d.year}';
}

/// Why this answer cannot be used, or null when it can: no answer, or a file in which the server says it failed. [key] is
/// what a good answer always has. An empty list means "none" only when this is null.
String? readProblem(ViewState s, String key) {
  if (s.data == null) {
    return s.loading && s.why == null ? null : (s.why ?? 'not read yet');
  }
  if (s.data!.containsKey(key)) return null;
  return strAt(s.data, 'error') ?? 'the server could not read it';
}

/// How old a page's prices are, in a sentence. [at] is a better time than the file's own when the server sends one.
String pricesFrom(ViewState s, DateTime now, {DateTime? at}) {
  if (s.data == null) {
    return s.why == null ? 'Loading…' : 'Prices not read: ${s.why}.';
  }
  final when = whenWords(at ?? s.asOf, now);
  final parts = [
    when == null
        ? 'The server did not say when these prices are from.'
        : 'Prices from $when.',
    if (s.data!['market_closed'] == true) 'The market is closed.',
    if (!s.fromServer)
      'Saved copy on this phone${s.why == null || s.why == 'Saved copy' || s.why == 'figures are old' ? '' : ': ${s.why}'}.',
  ];
  return parts.join(' ');
}

/// [pricesFrom] as a line: in the warning colour when the figures are old or saved.
class PricesLine extends StatelessWidget {
  const PricesLine(this.state, this.now, {super.key, this.at});
  final ViewState state;
  final DateTime now;
  final DateTime? at;

  @override
  Widget build(BuildContext context) {
    final from = at ?? state.asOf;
    final old =
        !state.fromServer ||
        from == null ||
        (state.data?['market_closed'] != true &&
            now.difference(from) > const Duration(minutes: 15));
    return Text(
      pricesFrom(state, now, at: at),
      style: TextStyle(
        fontSize: 12.5,
        height: 1.35,
        color: old ? Tokens.warning : Tokens.muted,
      ),
    );
  }
}

/// The change of a share since its previous close, and the words for which day that was. "today" only when the server says
/// the price traded today; an older server says no time, and then neither does this.
String moveDay(Object? doc, DateTime now) {
  final at = timeAt(doc, 'price_at');
  if (at == null) return 'since the previous close';
  return sameIstDay(at, now)
      ? 'today'
      : 'on ${dayWords(strAt(doc, 'price_at'), now)}';
}

/// When a share's price is from: its own trade time, or, from a server that sends none, when the page was read.
String sharePriceWords(ViewState s, DateTime now) {
  final d = s.data;
  final at = timeAt(d, 'price_at');
  final parts = [
    if (at != null)
      'Price from ${whenWords(at, now)}.'
    else if (s.asOf != null)
      'Read ${whenWords(s.asOf, now)}; the server did not say when the price traded.'
    else
      'The server did not say when this price is from.',
    if (d?['market_closed'] == true) 'The market is closed.',
    if (!s.fromServer)
      'Saved copy on this phone${s.why == null || s.why == 'Saved copy' || s.why == 'figures are old' ? '' : ': ${s.why}'}.',
  ];
  return parts.join(' ');
}

/// "Made on 14 Dec": a call with no date must not look like today's.
String callMade(String? at, DateTime now) {
  final d = dayWords(at, now);
  return d == null ? 'Date not known' : 'Made on $d';
}
