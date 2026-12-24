import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/allocation_bar.dart';
import 'price_chart.dart';
import 'stock_math.dart';
import 'stock_research.dart';

String _pct(double f, {int digits = 1}) =>
    '${(f * 100).toStringAsFixed(digits)}%';

/// Technical indicators worked out from the share's daily candles (the server keeps about a year). Each card says what the
/// indicator is, what today's value suggests, and where it misleads. They describe the past; none of them is advice.
class TechnicalsTab extends StatelessWidget {
  const TechnicalsTab({
    super.key,
    required this.rows,
    required this.price,
    this.feed = const {},
  });

  /// The whole stock feed: the server's own momentum check and ADX are shown from it when it carries them.
  final Json feed;

  /// The one-year candle rows from the stock feed.
  final List<Json> rows;
  final double? price;

  @override
  Widget build(BuildContext context) {
    final c = CandleChart.usable(rows);
    final closes = candleColumn(c, 'c');
    final highs = candleColumn(c, 'h'), lows = candleColumn(c, 'l');
    final vols = candleColumn(rows, 'v');
    final last = closes.isEmpty ? null : closes.last;
    if (closes.length < 15) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        children: [
          _Card(
            title: 'Technicals',
            children: [
              Text(
                closes.isEmpty
                    ? 'The server has no daily price history for this share yet.'
                    : 'Only ${closes.length} days of price history so far; most indicators need at least 15.',
                style: const TextStyle(fontSize: 14, color: Tokens.muted),
              ),
            ],
          ),
        ],
      );
    }
    String vs(double ma) {
      final d = (last! - ma) / ma;
      return d >= 0 ? '${_pct(d)} above' : '${_pct(-d)} below';
    }

    final mas = [
      for (final n in const [20, 50, 200]) (n, sma(closes, n)),
    ];
    final r = rsi(closes);
    final m = macd(closes);
    final b = bollinger(closes);
    final a = atr(highs, lows, closes);
    final yr = yearRange(highs, lows);
    final vol = annualVolatility(closes);
    final vr = vols.length == c.length ? volumeRatio(vols) : null;
    final now = price ?? last!;

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: EdgeInsets.fromLTRB(
        16,
        12,
        16,
        32 + MediaQuery.paddingOf(context).bottom,
      ),
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
          child: Text(
            'Worked out on your phone from ${closes.length} daily candles. They describe the past and are not advice.',
            style: const TextStyle(fontSize: 13, color: Tokens.muted),
          ),
        ),
        MomentumCard(feed),
        _Card(
          title: 'Moving averages',
          children: [
            for (final (n, v) in mas)
              _line(
                '$n-day',
                v == null
                    ? 'Needs $n days (has ${closes.length})'
                    : '${formatInr(v)} · price ${vs(v)}',
              ),
            _note(
              'The average of the last N closes. They lag the price, and in a sideways market the price crosses them again and again.',
            ),
          ],
        ),
        _Card(
          title: 'RSI (14 days)',
          children: [
            _line('Value', r == null ? notAvailable : r.toStringAsFixed(1)),
            if (r != null)
              _reading(
                r > 70
                    ? 'Above 70: recent gains have outweighed losses by a lot. Often called overbought.'
                    : r < 30
                    ? 'Below 30: recent losses have outweighed gains by a lot. Often called oversold.'
                    : 'Between 30 and 70: no extreme either way.',
              ),
            _note(
              'A 0 to 100 gauge of how strong the last 14 days of moves were. In a strong trend it can stay above 70 or below 30 for a long time.',
            ),
          ],
        ),
        _Card(
          title: 'MACD',
          children: [
            if (m == null)
              _line('Value', 'Needs 35 days (has ${closes.length})')
            else ...[
              _line('MACD line', m.macd.toStringAsFixed(2)),
              _line('Signal line', m.signal.toStringAsFixed(2)),
              _line('Histogram', m.histogram.toStringAsFixed(2)),
              _reading(
                m.histogram >= 0
                    ? 'The MACD line is above its signal line: short-term momentum is stronger than its recent average.'
                    : 'The MACD line is below its signal line: short-term momentum is weaker than its recent average.',
              ),
            ],
            _note(
              'The gap between a 12-day and a 26-day average, against a 9-day average of itself. It lags, and gives many false turns when the price drifts sideways.',
            ),
          ],
        ),
        TrendCard(feed),
        _Card(
          title: 'Bollinger bands (20 days)',
          children: [
            if (b == null)
              _line('Bands', 'Needs 20 days')
            else ...[
              _line('Upper', formatInr(b.upper)),
              _line('Middle', formatInr(b.middle)),
              _line('Lower', formatInr(b.lower)),
              _reading(
                now > b.upper
                    ? 'The price is above the upper band: stretched upwards compared with its recent range.'
                    : now < b.lower
                    ? 'The price is below the lower band: stretched downwards compared with its recent range.'
                    : 'The price is inside the bands.',
              ),
            ],
            _note(
              'Two standard deviations either side of the 20-day average. The bands widen when prices swing more. Touching a band is not a signal on its own.',
            ),
          ],
        ),
        _Card(
          title: 'Average true range (14 days)',
          children: [
            _line(
              'Typical daily range',
              a == null
                  ? notAvailable
                  : '${formatInr(a)} (${_pct(a / now)} of the price)',
            ),
            _note(
              'How far the price usually travels in a day, including gaps. It says how big the swings are, not which way.',
            ),
          ],
        ),
        _Card(
          title: yr == null || yr.days >= 240
              ? '52-week range'
              : 'Range over ${yr.days} days',
          children: [
            if (yr == null)
              _line('Range', notAvailable)
            else ...[
              _line('Low', formatInr(yr.low)),
              _line('High', formatInr(yr.high)),
              if (yr.high > yr.low) ...[
                const SizedBox(height: 6),
                AllocationBar(
                  ((now - yr.low) / (yr.high - yr.low)).clamp(0.0, 1.0),
                ),
                const SizedBox(height: 4),
                _reading(
                  '${_pct(((now - yr.low) / (yr.high - yr.low)).clamp(0.0, 1.0), digits: 0)} of the way from the low to the high.',
                ),
              ],
            ],
            _note(
              yr != null && yr.days < 240
                  ? 'The server holds only ${yr.days} days for this share, so this is shorter than a full year.'
                  : 'Where the price sits between the lowest low and highest high of the past year.',
            ),
          ],
        ),
        _Card(
          title: 'Volatility and volume',
          children: [
            _line(
              'Volatility (a year)',
              vol == null ? notAvailable : _pct(vol),
            ),
            _line(
              'Latest volume',
              vr == null
                  ? notAvailable
                  : '${vr.toStringAsFixed(1)}× its 20-day average',
            ),
            _note(
              'Volatility is the usual size of daily moves scaled to a year. A volume far above average means more people traded that day, which can precede or follow news.',
            ),
          ],
        ),
      ],
    );
  }

  static Widget _line(String label, String value) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 5),
    child: LayoutBuilder(
      // the label takes what it needs (up to 55%); the value gets the rest, flush right
      builder: (context, c) => Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ConstrainedBox(
            constraints: BoxConstraints(maxWidth: c.maxWidth * 0.55),
            child: Text(
              label,
              style: const TextStyle(fontSize: 14, color: Tokens.muted),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Align(
              alignment: Alignment.centerRight,
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerRight,
                child: Text(
                  value,
                  maxLines: 1,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: Tokens.text,
                    fontFeatures: tabular,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    ),
  );

  static Widget _reading(String t) => Padding(
    padding: const EdgeInsets.only(top: 6),
    child: Text(
      t,
      style: const TextStyle(fontSize: 14, height: 1.3, color: Tokens.text),
    ),
  );

  static Widget _note(String t) => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Text(
      t,
      style: const TextStyle(fontSize: 12, height: 1.3, color: Tokens.muted),
    ),
  );
}

class _Card extends StatelessWidget {
  const _Card({required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: Glass(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w700,
              color: Tokens.text,
            ),
          ),
          const SizedBox(height: 6),
          ...children,
        ],
      ),
    ),
  );
}
