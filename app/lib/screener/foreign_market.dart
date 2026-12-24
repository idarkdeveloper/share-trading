import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';

/// The lists of other countries. The rest of the app is in rupees and about Indian shares, so a share from one of these
/// never opens the Stock page: it opens a sheet of its own, in its own money.
const foreignUniverses = {'SP500_US', 'FTSE100_UK', 'TOPIX100_JP'};

/// The market a screen says it is from, or null for an Indian one.
class ForeignMarket {
  const ForeignMarket(this.doc);
  final Json doc;

  static ForeignMarket? of(Json? screen) {
    final m = mapAt(screen, 'market');
    return m == null ? null : ForeignMarket(m);
  }

  String get name => strAt(doc, 'name') ?? 'Foreign market';

  /// Null when the server did not say: then a price is shown with no sign rather than a wrong one.
  String money(num? v) => formatForeign(
    v,
    strAt(doc, 'symbol') ?? '',
    decimals: (numAt(doc, 'dec') ?? 2).toInt().clamp(0, 4),
  );

  /// "United States · market closed, 19:50 there · view only".
  String get words {
    final local = strAt(doc, 'local');
    final open = switch (doc['open']) {
      true => 'market open',
      false => 'market closed',
      _ => 'hours not known',
    };
    return '$name · $open${local == null ? '' : ', $local there'} · view only';
  }
}

/// "AAPL" for AAPL.US, "7203" for 7203.T: the list already says which market it is.
String shortCode(String code) => code.replaceFirst(RegExp(r'\.(US|L|T)$'), '');

/// One foreign share's figures, all from the list itself.
Future<void> showForeignShare(
  BuildContext context,
  Json row,
  ForeignMarket market, {
  String? pricesFrom,
}) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  backgroundColor: Colors.transparent,
  builder: (_) => _ForeignSheet(row, market, pricesFrom),
);

class _ForeignSheet extends StatelessWidget {
  const _ForeignSheet(this.row, this.market, this.pricesFrom);
  final Json row;
  final ForeignMarket market;
  final String? pricesFrom;

  @override
  Widget build(BuildContext context) {
    final code = strAt(row, 'symbol') ?? 'Unknown';
    Widget line(String label, String value, {Color color = Tokens.text}) =>
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  style: const TextStyle(fontSize: 14.5, color: Tokens.muted),
                ),
              ),
              const SizedBox(width: 12),
              Flexible(
                child: Text(
                  value,
                  textAlign: TextAlign.end,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: color,
                    fontFeatures: tabular,
                  ),
                ),
              ),
            ],
          ),
        );
    // the screener's returns are already in percent
    Widget move(String label, String field) {
      final v = numAt(row, field);
      final f = formatSigned(v == null ? null : v / 100, percent: true);
      return line(label, f.text, color: toneColor(f.tone));
    }

    String plain(String field, [int digits = 1]) =>
        numAt(row, field)?.toStringAsFixed(digits) ?? notAvailable;
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.9,
      ),
      child: Glass(
        dense: true,
        padding: const EdgeInsets.fromLTRB(20, 18, 20, 12),
        child: SafeArea(
          top: false,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  shortCode(code),
                  style: const TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                    color: Tokens.text,
                  ),
                ),
                if (strAt(row, 'name') != null)
                  Text(
                    strAt(row, 'name')!,
                    style: const TextStyle(fontSize: 14, color: Tokens.muted),
                  ),
                const SizedBox(height: 8),
                FigureText(
                  market.money(numAt(row, 'price')),
                  size: 32,
                  bold: true,
                ),
                const SizedBox(height: 4),
                Text(
                  '${market.words}${pricesFrom == null ? '' : ' · prices from $pricesFrom'}',
                  style: const TextStyle(
                    fontSize: 13,
                    height: 1.4,
                    color: Tokens.muted,
                  ),
                ),
                const Divider(height: 24, color: Tokens.edge),
                move('Last day', 'chg_1d'),
                move('1 week', 'ret_1w'),
                move('1 month', 'ret_1m'),
                move('6 months', 'ret_6m'),
                move('1 year', 'ret_1y'),
                move('From its 52-week high', 'pct_from_high'),
                line('Above its 200-day average', switch (row['above_200']) {
                  true => 'Yes',
                  false => 'No',
                  _ => notAvailable,
                }),
                line('RSI', plain('rsi')),
                line('P/E', plain('pe')),
                line(
                  'Dividend yield',
                  numAt(row, 'div_yield') == null
                      ? notAvailable
                      : '${plain('div_yield', 2)}%',
                ),
                if (strAt(row, 'industry') != null)
                  line('Industry', strAt(row, 'industry')!),
                const SizedBox(height: 8),
                const Text(
                  'For viewing only: this app and its server place no orders, practice or real, in foreign shares.',
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.4,
                    color: Tokens.muted,
                  ),
                ),
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: const Text('Close'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
