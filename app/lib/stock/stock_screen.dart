import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../approve/approve_screen.dart';
import '../ideas/recommendation_card.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';
import '../widgets/freshness_line.dart';
import '../stop/stop_sheet.dart';
import '../widgets/watch_star.dart';
import 'price_chart.dart';

const _ranges = ['1D', '1W', '1M', '1Y', 'Max'];
const _candleKey = {
  '1W': '1w',
  '1M': '1m',
  '1Y': '1y',
}; // 1D and Max are not in the file: shown, disabled

/// One share. Look only: there is no buy or sell control here.
class StockScreen extends StatefulWidget {
  const StockScreen({super.key, required this.symbol, this.onOpenStock});
  final String symbol;
  final void Function(String symbol)? onOpenStock;

  @override
  State<StockScreen> createState() => _StockScreenState();
}

class _StockScreenState extends State<StockScreen> {
  String? _range;
  bool _candles = false;
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_started) {
      _started = true;
      ServicesScope.of(context).stock(widget.symbol).load();
    }
  }

  List<Map<String, dynamic>> _rows(Json? d, String range) {
    final key = _candleKey[range];
    return key == null ? const [] : rowsAt(mapAt(d, 'candles'), key);
  }

  List<double> _closes(Json? d, String range) {
    final key = _candleKey[range];
    if (key == null) return const [];
    return [
      for (final r in rowsAt(mapAt(d, 'candles'), key))
        if (numAt(r, 'c') != null) numAt(r, 'c')!.toDouble(),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    final store = sv.stock(widget.symbol);
    return Scaffold(
      backgroundColor: Tokens.ground,
      appBar: AppBar(
        backgroundColor: Tokens.solid,
        title: Text(
          widget.symbol,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [WatchStar(widget.symbol), const StopButton()],
      ),
      body: RefreshIndicator(
        onRefresh: store.refresh,
        child: ListenableBuilder(
          listenable: Listenable.merge([store, sv.offers]),
          builder: (context, _) {
            final s = store.state, d = s.data;
            final children = <Widget>[
              if (s.loading) const LinearProgressIndicator(minHeight: 2),
              if (s.notStored)
                const Glass(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Fetching this share…',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                          color: Tokens.text,
                        ),
                      ),
                      SizedBox(height: 6),
                      Text(
                        'Open it on the dashboard for now.',
                        style: TextStyle(fontSize: 14, color: Tokens.muted),
                      ),
                    ],
                  ),
                )
              else if (d == null)
                Glass(
                  child: Text(
                    s.why == null
                        ? 'Loading…'
                        : (s.unpaired
                              ? 'This phone is no longer paired.'
                              : s.why!),
                    style: const TextStyle(fontSize: 14, color: Tokens.muted),
                  ),
                )
              else
                ..._content(sv, d, s.freshness, s.asOf, s.why),
              const SizedBox(height: 32),
            ];
            return ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: children,
            );
          },
        ),
      ),
    );
  }

  List<Widget> _content(
    AppServices sv,
    Json d,
    Freshness f,
    DateTime? asOf,
    String? why,
  ) {
    final price = numAt(d, 'price'), prev = numAt(d, 'prev_close');
    final change = (price != null && prev != null && prev != 0)
        ? formatSigned(price / prev - 1, percent: true)
        : (text: notAvailable, tone: Tone.none);
    final range =
        _range ??
        _ranges.firstWhere(
          (r) => _closes(d, r).length >= 2,
          orElse: () => '1M',
        );
    final holding = mapAt(d, 'holding'), claude = mapAt(d, 'claude');
    final offerId = strAt(d, 'offer');
    final offers = rowsAt(sv.offers.state.data, 'open')
        .where(
          (o) =>
              strAt(o, 'symbol')?.toUpperCase() == widget.symbol.toUpperCase(),
        )
        .toList();
    return [
      Glass(
        dense: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (strAt(d, 'name') != null)
              Text(
                strAt(d, 'name')!,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 14, color: Tokens.muted),
              ),
            FreshnessLine(state: f, asOf: asOf, why: why),
            const SizedBox(height: 6),
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  flex: 3,
                  child: FigureText(
                    price == null ? null : formatInr(price),
                    size: 38,
                    bold: true,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  flex: 2,
                  child: FigureText(
                    change.text,
                    size: 16,
                    bold: true,
                    color: toneColor(change.tone),
                    align: Alignment.centerRight,
                  ),
                ),
              ],
            ),
            if (strAt(d, 'error') != null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  strAt(d, 'error')!,
                  style: const TextStyle(fontSize: 12, color: Tokens.warning),
                ),
              ),
          ],
        ),
      ),
      const SizedBox(height: 12),
      Glass(
        child: Column(
          children: [
            Row(
              children: [
                for (final r in _ranges)
                  Expanded(
                    child: Semantics(
                      button: true,
                      enabled:
                          _candleKey[r] != null && _closes(d, r).isNotEmpty,
                      selected: r == range,
                      label: _candleKey[r] == null || _closes(d, r).isEmpty
                          ? '$r, no data'
                          : r,
                      child: ExcludeSemantics(
                        child: InkWell(
                          borderRadius: BorderRadius.circular(999),
                          onTap:
                              (_candleKey[r] != null &&
                                  _closes(d, r).isNotEmpty)
                              ? () => setState(() => _range = r)
                              : null,
                          child: Container(
                            constraints: const BoxConstraints(
                              minHeight: Tokens.minTouch,
                            ),
                            alignment: Alignment.center,
                            decoration: r == range
                                ? BoxDecoration(
                                    color: Tokens.action,
                                    borderRadius: BorderRadius.circular(999),
                                  )
                                : null,
                            child: Text(
                              r,
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: r == range
                                    ? Tokens.onAction
                                    : ((_candleKey[r] != null &&
                                              _closes(d, r).isNotEmpty)
                                          ? Tokens.text
                                          : Tokens.muted.withAlpha(110)),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                for (final m in ['Line', 'Candles'])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: Semantics(
                      button: true,
                      selected: (m == 'Candles') == _candles,
                      label: '$m chart',
                      child: ExcludeSemantics(
                        child: InkWell(
                          borderRadius: BorderRadius.circular(999),
                          onTap: () =>
                              setState(() => _candles = m == 'Candles'),
                          child: Container(
                            constraints: const BoxConstraints(
                              minHeight: Tokens.minTouch,
                              minWidth: Tokens.minTouch,
                            ),
                            alignment: Alignment.center,
                            padding: const EdgeInsets.symmetric(horizontal: 14),
                            decoration: BoxDecoration(
                              border: Border.all(
                                color: (m == 'Candles') == _candles
                                    ? Tokens.accent
                                    : Tokens.edge,
                              ),
                              color: (m == 'Candles') == _candles
                                  ? Tokens.accent
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              m,
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: Tokens.text,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            _candles
                ? CandleChart(_rows(d, range))
                : PriceChart(_closes(d, range)),
            const SizedBox(height: 12),
            RangeStats(_rows(d, range)),
          ],
        ),
      ),
      const SizedBox(height: 12),
      _section(
        'You hold',
        holding == null
            ? 'You do not hold this share.'
            : '${numAt(holding, 'qty') ?? '?'} shares at an average of ${formatInr(numAt(holding, 'avg_price'))}${strAt(holding, 'source') == 'practice' ? ' (practice money)' : ''}',
      ),
      const SizedBox(height: 12),
      _section(
        'Claude says',
        claude == null
            ? 'Nothing recorded for this share.'
            : '${(strAt(claude, 'action') ?? 'No call').toUpperCase()}${strAt(claude, 'summary') == null ? '' : ' — ${strAt(claude, 'summary')}'}\nConfidence: ${strAt(claude, 'confidence') ?? notSupplied}',
      ),
      if (offerId != null || offers.isNotEmpty) ...[
        const SizedBox(height: 12),
        Material(
          color: Tokens.action,
          borderRadius: BorderRadius.circular(Tokens.radius),
          child: InkWell(
            borderRadius: BorderRadius.circular(Tokens.radius),
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => ApproveScreen(
                  offerId:
                      strAt(offers.isNotEmpty ? offers.first : null, 'id') ??
                      strAt(d, 'offer') ??
                      '',
                ),
              ),
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 52),
              child: const Padding(
                padding: EdgeInsets.symmetric(horizontal: 16),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    'An order for this share is waiting',
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: Tokens.onAction,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
      const SizedBox(height: 12),
      const Text(
        'Deals for this share',
        style: TextStyle(
          fontSize: 16,
          fontWeight: FontWeight.w600,
          color: Tokens.text,
        ),
      ),
      const SizedBox(height: 8),
      if (rowsAt(d, 'deals').isEmpty)
        const Text(
          'No disclosed deals for this share.',
          style: TextStyle(fontSize: 14, color: Tokens.muted),
        ),
      for (final x in rowsAt(d, 'deals'))
        Padding(padding: const EdgeInsets.only(bottom: 12), child: DealCard(x)),
    ];
  }

  Widget _section(String title, String body) => Glass(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: const TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w600,
            color: Tokens.text,
          ),
        ),
        const SizedBox(height: 6),
        Text(
          body,
          style: const TextStyle(fontSize: 14, color: Tokens.text, height: 1.4),
        ),
      ],
    ),
  );
}
