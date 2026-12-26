import 'dart:convert';

import '../data/json_read.dart';

/// What the chart is asked to draw: the candle rows from the stock feed, line or candles, and your average cost.
class ChartSpec {
  const ChartSpec({
    required this.rows,
    required this.candles,
    this.average,
    this.stop,
  });
  final List<Json> rows;
  final bool candles;

  /// Your average cost, drawn as a dashed line, or null.
  final double? average;

  /// The stop-loss the server has recorded for this share, drawn as a dashed line, or null. Never one made up here.
  final double? stop;

  // rows are compared by their ends, not by identity: a refresh with the same candles must not reload the chart
  String get _signature => rows.isEmpty
      ? ''
      : '${rows.length}|${rows.first['d']}|${rows.first['c']}|${rows.last['d']}|${rows.last['c']}';

  @override
  bool operator ==(Object other) =>
      other is ChartSpec &&
      other.candles == candles &&
      other.average == average &&
      other.stop == stop &&
      other._signature == _signature;

  @override
  int get hashCode => Object.hash(candles, average, stop, _signature);
}

class ChartBar {
  const ChartBar(
    this.time,
    this.open,
    this.high,
    this.low,
    this.close,
    this.volume,
  );
  final String time;
  final double open, high, low, close;
  final double? volume;

  /// A bar within a day ("2026-12-24T09:15", India time), not a whole day.
  bool get minute => time.length > 10;

  /// What the chart library takes: the day as text, or for a minute bar its clock time read as UTC, in seconds (the
  /// library draws UTC, so the axis then shows India's clock).
  Object get at => minute
      ? DateTime.parse('$time:00Z').millisecondsSinceEpoch ~/ 1000
      : time;
}

final _isoDay = RegExp(r'^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$');

/// The rows the chart can draw: a real date, and finite open, high, low and close. Oldest first, one per day (the chart
/// refuses repeated or out-of-order days). A missing volume stays missing.
List<ChartBar> chartBars(List<Json> rows) {
  final byDay = <String, ChartBar>{};
  for (final r in rows) {
    final d = strAt(r, 'd');
    final o = numAt(r, 'o'),
        h = numAt(r, 'h'),
        l = numAt(r, 'l'),
        c = numAt(r, 'c');
    if (d == null || !_isoDay.hasMatch(d)) continue;
    if ([o, h, l, c].any((x) => x == null || !x.isFinite)) continue;
    final v = numAt(r, 'v');
    byDay[d] = ChartBar(
      d,
      o!.toDouble(),
      h!.toDouble(),
      l!.toDouble(),
      c!.toDouble(),
      v != null && v.isFinite && v >= 0 ? v.toDouble() : null,
    );
  }
  final days = byDay.keys.toList()..sort();
  return [for (final d in days) byDay[d]!];
}

// the app's colours, as the page needs them
const _up = '#4FE0B0',
    _down = '#FF9D7E',
    _muted = '#A5BDD4',
    _amber = '#F8C257';

/// The whole page the web view loads: Lightweight Charts (inlined, so nothing is fetched), your candles as data, a volume
/// histogram under the price, and your average cost as a dashed line. It has no links and loads nothing from the network.
String buildChartHtml({
  required List<ChartBar> bars,
  required bool candles,
  required String libJs,
  double? average,
  double? stop,
}) {
  final up = bars.isEmpty || bars.last.close >= bars.first.close;
  final price = jsonEncode([
    for (final b in bars)
      candles
          ? {
              'time': b.at,
              'open': b.open,
              'high': b.high,
              'low': b.low,
              'close': b.close,
            }
          : {'time': b.at, 'value': b.close},
  ]);
  final volume = jsonEncode([
    for (final b in bars)
      if (b.volume != null)
        {
          'time': b.at,
          'value': b.volume,
          'color': b.close >= b.open
              ? 'rgba(79,224,176,0.40)'
              : 'rgba(255,157,126,0.40)',
        },
  ]);
  final lineColor = up ? _up : _down;
  final rgb = up ? '79,224,176' : '255,157,126';
  final areaTop = 'rgba($rgb,0.35)', areaBottom = 'rgba($rgb,0.02)';
  return '''<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}#c{position:absolute;left:0;top:18px;right:0;bottom:0}#l{position:absolute;left:0;top:0;right:0;height:18px;font:12px sans-serif;color:$_muted;white-space:nowrap;overflow:hidden}</style>
<script>$libJs</script></head>
<body><div id="l"></div><div id="c"></div>
<script>
const chart = LightweightCharts.createChart(document.getElementById('c'), {
  autoSize: true,
  layout: { background: { type: 'solid', color: 'transparent' }, textColor: '$_muted', fontSize: 11 },
  grid: { vertLines: { color: 'rgba(29,60,92,0.7)' }, horzLines: { color: 'rgba(29,60,92,0.7)' } },
  rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.28 } },
  timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true, timeVisible: ${bars.isNotEmpty && bars.last.minute}, secondsVisible: false },
  crosshair: { mode: 1 },
  trackingMode: { exitMode: 0 },
  handleScroll: { vertTouchDrag: false },
  handleScale: { axisPressedMouseMove: false }
});
const series = ${candles ? "chart.addCandlestickSeries({ upColor: '$_up', downColor: '$_down', wickUpColor: '$_up', wickDownColor: '$_down', borderVisible: false })" : "chart.addAreaSeries({ lineColor: '$lineColor', topColor: '$areaTop', bottomColor: '$areaBottom', lineWidth: 2 })"};
series.setData($price);
const vol = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
vol.setData($volume);
${average == null || !average.isFinite || average <= 0 ? '' : "series.createPriceLine({ price: $average, color: '$_amber', lineWidth: 1, lineStyle: 2, axisLabelVisible: true });"}
${stop == null || !stop.isFinite || stop <= 0 ? '' : "series.createPriceLine({ price: $stop, color: '$_down', lineWidth: 1, lineStyle: 1, axisLabelVisible: true, title: 'Stop' });"}
const days = ${jsonEncode([
    for (final b in bars) [b.at, b.open, b.high, b.low, b.close, b.time.replaceFirst('T', ' ')],
  ])};
const say = (d) => { document.getElementById('l').textContent = d[5] + '   O ' + d[1].toFixed(2) + '   H ' + d[2].toFixed(2) + '   L ' + d[3].toFixed(2) + '   C ' + d[4].toFixed(2); };
const byDay = new Map(days.map((d) => [d[0], d]));
const key = (t) => typeof t !== 'object' ? t : [t.year, String(t.month).padStart(2, '0'), String(t.day).padStart(2, '0')].join('-');
if (days.length) say(days[days.length - 1]);
chart.subscribeCrosshairMove((p) => { const d = p.time && byDay.get(key(p.time)); if (days.length) say(d || days[days.length - 1]); });
chart.timeScale().fitContent();
</script></body></html>''';
}
