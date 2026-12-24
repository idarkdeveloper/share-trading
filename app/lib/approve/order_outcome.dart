import '../data/json_read.dart';
import '../theme/format.dart';

const orderUnknownSentence =
    'Not known whether the order reached Groww. Check the Groww app now. It will not be sent again.';

/// How an order that was placed stands: all of it, part of it or none of it filled, and whether it is still open.
enum Fill { full, part, none, open, partOpen, notSaid }

/// `filled` is a number of shares. Anything else (missing, or not a number) means the server did not say.
Fill fillOf(Json? o) {
  final qty = numAt(o, 'qty'), filled = numAt(o, 'filled');
  final open = strAt(o, 'status') == 'placed';
  if (filled == null || qty == null) return open ? Fill.open : Fill.notSaid;
  if (filled >= qty && qty > 0) return Fill.full;
  if (filled <= 0) return open ? Fill.open : Fill.none;
  return open ? Fill.partOpen : Fill.part;
}

String modeWords(String? mode) => switch (mode) {
  'dry' => 'Practice account, not real money',
  'live' => 'Real money, at Groww',
  _ => 'Real or practice: the server did not say',
};

/// The title and the sentence for an order the server says was placed.
({String title, String detail}) orderWordsFor(Json? o) {
  final kind = switch (strAt(o, 'mode')) {
    'dry' => 'Practice order',
    'live' => 'Real order',
    _ => 'Order',
  };
  String n(num? v) =>
      v == null ? '?' : (v == v.roundToDouble() ? '${v.round()}' : '$v');
  final qty = n(numAt(o, 'qty')), filled = n(numAt(o, 'filled'));
  final px = numAt(o, 'fill_price');
  final at = px == null ? '' : ' at ${formatInr(px)} on average';
  final remark = strAt(o, 'remark');
  final (title, detail) = switch (fillOf(o)) {
    Fill.full => ('filled', 'All $qty shares$at.'),
    Fill.part => (
      'part filled',
      '$filled of $qty shares$at. The rest did not fill, and the order is closed.',
    ),
    Fill.none => (
      'cancelled',
      'Nothing filled: 0 of $qty shares. The order is closed.',
    ),
    Fill.open => (
      'placed, not filled yet',
      'It is waiting at the broker for $qty shares.',
    ),
    Fill.partOpen => (
      'part filled so far',
      '$filled of $qty shares$at. The rest is still open.',
    ),
    Fill.notSaid => (
      'placed',
      'The server did not say how many shares filled. Check the order history.',
    ),
  };
  return (
    title: '$kind $title',
    detail: remark == null ? detail : '$detail\n$remark',
  );
}
