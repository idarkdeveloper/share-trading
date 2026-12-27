import 'package:flutter_test/flutter_test.dart';
import 'package:app/stock/chart_html.dart';

Map<String, dynamic> row(
  String d,
  num c, {
  num? v = 1000,
  num? o,
  num? h,
  num? l,
}) => {
  'd': d,
  'o': o ?? c - 1,
  'h': h ?? c + 2,
  'l': l ?? c - 2,
  'c': c,
  'v': v,
};

void main() {
  group('chartBars', () {
    test('sorts oldest first and keeps one bar per day (the last wins)', () {
      final b = chartBars([
        row('2026-03-02', 12),
        row('2026-03-01', 10),
        row('2026-03-02', 13),
      ]);
      expect(b.map((e) => e.time), ['2026-03-01', '2026-03-02']);
      expect(b.last.close, 13);
    });

    test('drops rows with no real date or a missing or odd price', () {
      final b = chartBars([
        row('not a date', 5),
        row('2026-03-01', 10),
        {'d': '2026-03-02', 'o': 1, 'h': 2, 'l': 0, 'c': null},
        {'d': '2026-03-03', 'o': 1, 'h': double.nan, 'l': 0, 'c': 1},
        {'o': 1, 'h': 2, 'l': 0, 'c': 1},
      ]);
      expect(b.map((e) => e.time), ['2026-03-01']);
    });

    test('a missing or negative volume stays missing, never 0', () {
      final b = chartBars([
        row('2026-03-01', 10, v: null),
        row('2026-03-02', 10, v: -5),
        row('2026-03-03', 10, v: 7),
      ]);
      expect(b.map((e) => e.volume), [null, null, 7]);
    });

    test('nothing in, nothing out', () => expect(chartBars(const []), isEmpty));
  });

  group('buildChartHtml', () {
    final bars = chartBars([row('2026-03-01', 100), row('2026-03-02', 110)]);
    String page({bool candles = true, double? avg}) => buildChartHtml(
      bars: bars,
      candles: candles,
      libJs: '/*LIB*/var LightweightCharts;',
      average: avg,
    );

    test(
      'inlines the library and the data, and loads nothing from the network',
      () {
        final h = page();
        expect(h, contains('/*LIB*/'));
        expect(h, contains('"time":"2026-03-02"'));
        expect(h, contains('"close":110.0'));
        // outside the inlined library, the page references no address, script file or link
        expect(h, isNot(contains('http')));
        expect(h, isNot(contains('src=')));
        expect(h, isNot(contains('<a ')));
        expect(h, isNot(contains('fetch(')));
      },
    );

    test('candles or an area line', () {
      expect(page(candles: true), contains('addCandlestickSeries'));
      expect(page(candles: true), isNot(contains('addAreaSeries')));
      expect(page(candles: false), contains('addAreaSeries'));
      expect(page(candles: false), contains('"value":110.0'));
    });

    test('volume bars are always there, coloured by the day\'s direction', () {
      final h = page();
      expect(h, contains('addHistogramSeries'));
      expect(h, contains('"value":1000.0'));
    });

    test(
      'your average becomes a dashed price line, only when there is one',
      () {
        expect(page(avg: 444), contains('createPriceLine({ price: 444.0'));
        expect(page(avg: 444), contains('lineStyle: 2'));
        expect(page(), isNot(contains('createPriceLine')));
        expect(page(avg: double.nan), isNot(contains('createPriceLine')));
        expect(page(avg: -3), isNot(contains('createPriceLine')));
      },
    );

    test('a falling chart is drawn in the loss colour, a rising one in the profit colour', () {
      final down = chartBars([row('2026-03-01', 110), row('2026-03-02', 100)]);
      expect(
        buildChartHtml(bars: down, candles: false, libJs: '', average: null),
        contains("lineColor: '#FF9D7E'"),
      );
      expect(
        buildChartHtml(bars: bars, candles: false, libJs: '', average: null),
        contains("lineColor: '#4FE0B0'"),
      );
    });
  });

  test(
    'bars within a day are drawn by the clock, and no tag sits on the line',
    () {
      final bars = chartBars([
        row('2026-12-24T09:20', 12),
        row('2026-12-24T09:15', 10),
        row('2026-12-24 09:25', 13), // not a time the server sends
      ]);
      expect(bars.map((b) => b.time), ['2026-12-24T09:15', '2026-12-24T09:20']);
      // 09:15 read as UTC: the chart draws UTC, so its axis shows India's clock
      expect(
        bars.first.at,
        DateTime.utc(2026, 12, 24, 9, 15).millisecondsSinceEpoch ~/ 1000,
      );
      final html = buildChartHtml(
        bars: bars,
        candles: false,
        libJs: '',
        average: 11,
      );
      expect(html, contains('timeVisible: true'));
      expect(html, contains('"2026-12-24 09:20"'));
      expect(html, contains('price: 11.0'));
      expect(html, isNot(contains("title: 'You'")));
      final daily = buildChartHtml(
        bars: chartBars([row('2026-03-01', 10)]),
        candles: false,
        libJs: '',
      );
      expect(daily, contains('timeVisible: false'));
      expect(daily, contains('"time":"2026-03-01"'));
    },
  );

  test('a recorded stop is drawn as its own line, and none is made up', () {
    final bars = [const ChartBar('2026-03-01', 1, 2, 0.5, 1.5, 10)];
    final withStop = buildChartHtml(
      bars: bars,
      candles: true,
      libJs: '',
      stop: 92.5,
    );
    expect(withStop, contains("price: 92.5"));
    expect(withStop, contains("title: 'Stop'"));
    for (final none in [null, 0.0, -1.0, double.nan]) {
      expect(
        buildChartHtml(bars: bars, candles: true, libJs: '', stop: none),
        isNot(contains("title: 'Stop'")),
      );
    }
    expect(
      const ChartSpec(rows: [], candles: true, stop: 1) ==
          const ChartSpec(rows: [], candles: true, stop: 2),
      isFalse,
    );
  });

  test('ChartSpec compares by what it draws', () {
    final a = ChartSpec(
      rows: [row('2026-03-01', 1)],
      candles: true,
      average: 5,
    );
    final b = ChartSpec(
      rows: [row('2026-03-01', 1)],
      candles: true,
      average: 5,
    );
    expect(a, b);
    expect(
      a == ChartSpec(rows: [row('2026-03-01', 1)], candles: false, average: 5),
      isFalse,
    );
    expect(
      a == ChartSpec(rows: [row('2026-03-01', 1)], candles: true, average: 6),
      isFalse,
    );
  });
}
