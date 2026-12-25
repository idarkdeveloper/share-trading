import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:material_ui/material_ui.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/tokens.dart';
import 'chart_html.dart';
import 'price_chart.dart';

/// Builds the stock page's chart. The app uses [LwChart]; tests swap in the plain Flutter charts, because a web view
/// cannot run in a widget test.
typedef StockChartBuilder = Widget Function(
  BuildContext context,
  ChartSpec spec,
);

Widget nativeStockChart(BuildContext context, ChartSpec spec) => spec.candles
    ? CandleChart(spec.rows, reference: spec.average)
    : PriceChart([
        for (final r in spec.rows)
          if (numAt(r, 'c') != null) numAt(r, 'c')!.toDouble(),
      ], reference: spec.average);

Widget _lightweight(BuildContext context, ChartSpec spec) =>
    LwChart(spec: spec);

StockChartBuilder stockChartBuilder = _lightweight;

@visibleForTesting
void useNativeStockChart() => stockChartBuilder = nativeStockChart;

Future<String>? _lib;
Future<String> _loadLib() =>
    _lib ??= rootBundle.loadString('assets/chart/lightweight-charts.js');

/// The price chart, drawn by TradingView's open-source Lightweight Charts in a web view. The page is built on the phone
/// from the server's candles and the script bundled in the app; it loads nothing from the network, and every link or
/// navigation inside it is refused. If the web view cannot start, it falls back to the plain Flutter chart.
class LwChart extends StatefulWidget {
  const LwChart({super.key, required this.spec, this.height = 280});
  final ChartSpec spec;
  final double height;

  @override
  State<LwChart> createState() => _LwChartState();
}

class _LwChartState extends State<LwChart> {
  late final WebViewController _web;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Colors.transparent)
      ..setNavigationDelegate(
        NavigationDelegate(
          // the page needs no network: anything that tries to leave it is refused
          onNavigationRequest: (r) => r.url.startsWith('http')
              ? NavigationDecision.prevent
              : NavigationDecision.navigate,
          onWebResourceError: (e) {
            if (e.isForMainFrame ?? true) setState(() => _failed = true);
          },
        ),
      );
    _load();
  }

  @override
  void didUpdateWidget(LwChart old) {
    super.didUpdateWidget(old);
    if (old.spec != widget.spec) _load();
  }

  Future<void> _load() async {
    try {
      final lib = await _loadLib();
      final html = buildChartHtml(
        bars: chartBars(widget.spec.rows),
        candles: widget.spec.candles,
        libJs: lib,
        average: widget.spec.average,
        stop: widget.spec.stop,
      );
      await _web.loadHtmlString(html);
    } on Object {
      if (mounted) {
        setState(() => _failed = true);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final bars = chartBars(widget.spec.rows);
    if (_failed || bars.length < 2) {
      return nativeStockChart(context, widget.spec);
    }
    final lo = bars.map((b) => b.low).reduce((a, b) => a < b ? a : b);
    final hi = bars.map((b) => b.high).reduce((a, b) => a > b ? a : b);
    final up = bars.last.close >= bars.first.close;
    return Semantics(
      container: true,
      label:
          'Price chart, ${bars.length} days. From ${formatInr(bars.first.close)} to ${formatInr(bars.last.close)}, ${up ? 'up' : 'down'}. Low ${formatInr(lo)}, high ${formatInr(hi)}.',
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (widget.spec.average != null)
              ReferenceLabel(widget.spec.average!, lo, hi),
            SizedBox(
              height: widget.height,
              width: double.infinity,
              child: WebViewWidget(
                controller: _web,
                // sideways drags and taps go to the chart; up and down still scroll the page
                gestureRecognizers: {
                  Factory<HorizontalDragGestureRecognizer>(
                    HorizontalDragGestureRecognizer.new,
                  ),
                  Factory<TapGestureRecognizer>(TapGestureRecognizer.new),
                  Factory<LongPressGestureRecognizer>(
                    LongPressGestureRecognizer.new,
                  ),
                },
              ),
            ),
            const Padding(
              padding: EdgeInsets.only(top: 4),
              child: Text(
                'Press and hold, then slide, to read a day. Chart: TradingView Lightweight Charts™',
                style: TextStyle(fontSize: 11, color: Tokens.muted),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
