const String notAvailable = 'Not available';

enum Tone { profit, loss, flat, none }

bool _ok(num? v) => v != null && v.isFinite;

String _group(String digits) {
  if (digits.length <= 3) return digits;
  final last3 = digits.substring(digits.length - 3);
  var rest = digits.substring(0, digits.length - 3);
  final parts = <String>[];
  while (rest.length > 2) {
    parts.insert(0, rest.substring(rest.length - 2));
    rest = rest.substring(0, rest.length - 2);
  }
  if (rest.isNotEmpty) parts.insert(0, rest);
  return '${parts.join(',')},$last3';
}

/// Indian grouping: ₹12,48,300 and ₹421.10. Null or not finite: "Not available".
String formatInr(num? v) {
  if (!_ok(v)) return notAvailable;
  final neg = v! < 0;
  final fixed = v.abs().toStringAsFixed(2);
  final dot = fixed.indexOf('.');
  final whole = _group(fixed.substring(0, dot));
  final frac = fixed.substring(dot + 1);
  final out = frac == '00' ? '₹$whole' : '₹$whole.$frac';
  return neg ? '−$out' : out;
}

/// A foreign price: [symbol] and thousands in threes ($1,234.50, ¥3,576). Never the rupee sign or Indian grouping.
String formatForeign(num? v, String symbol, {int decimals = 2}) {
  if (!_ok(v)) return notAvailable;
  final parts = v!.abs().toStringAsFixed(decimals).split('.');
  final whole = parts.first.replaceAllMapped(
    RegExp(r'(\d)(?=(\d{3})+$)'),
    (m) => '${m[1]},',
  );
  return '${v < 0 ? '−' : ''}$symbol$whole${parts.length > 1 ? '.${parts[1]}' : ''}';
}

/// A change with a sign and an arrow, never colour alone. [percent] takes a fraction (0.0068 = 0.68%).
/// A number of shares without a needless ".0": 66.0 is "66", 1.5 stays "1.5".
String qtyText(num? q) =>
    q == null ? '?' : (q == q.roundToDouble() ? '${q.toInt()}' : '$q');

({String text, Tone tone}) formatSigned(num? v, {bool percent = false}) {
  if (!_ok(v)) return (text: notAvailable, tone: Tone.none);
  final body = percent
      ? '${(v!.abs() * 100).toStringAsFixed(2)}%'
      : formatInr(v!.abs());
  if (v == 0) return (text: body, tone: Tone.flat);
  return v > 0
      ? (text: '▲ +$body', tone: Tone.profit)
      : (text: '▼ −$body', tone: Tone.loss);
}

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

DateTime _ist(DateTime t) =>
    t.toUtc().add(const Duration(hours: 5, minutes: 30));
String _two(int n) => n.toString().padLeft(2, '0');

/// "13:42 IST" for today, "12 Dec, 15:35 IST" for another day, "time not known" for null.
String formatIst(DateTime? t, DateTime now) {
  if (t == null) return 'time not known';
  final a = _ist(t), b = _ist(now);
  final hm = '${_two(a.hour)}:${_two(a.minute)} IST';
  if (a.year == b.year && a.month == b.month && a.day == b.day) return hm;
  return '${a.day} ${_months[a.month - 1]}, $hm';
}
