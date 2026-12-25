import 'sector_map.dart';

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/figure_text.dart';
import '../widgets/freshness_line.dart';
import 'foreign_market.dart';

/// Every share in NSE's daily file: last closing prices and few columns, not the live figures the index lists have.
const allShares = 'ALL';

/// The server's fixed universe names and what to call them.
const screenUniverses = {
  allShares: 'All NSE shares',
  'NIFTY50': 'NIFTY 50',
  'NIFTY100': 'NIFTY 100',
  'NIFTY200': 'NIFTY 200',
  'NIFTY500': 'NIFTY 500',
  'NIFTYMIDCAP150': 'Midcap 150',
  'NIFTYSMALLCAP250': 'Smallcap 250',
  'HOLDINGS': 'My holdings',
  'DEALS': 'Deal buys',
  'SP500_US': 'USA · S&P 500',
  'FTSE100_UK': 'UK · FTSE 100',
  'TOPIX100_JP': 'Japan · TOPIX 100',
};

/// One way to order the list: the row field, its label, and whether it is a percentage and highest-first.
class ScreenSort {
  const ScreenSort(
    this.field,
    this.label, {
    this.percent = true,
    this.highFirst = true,
  });
  final String field, label;
  final bool percent, highFirst;
}

const screenSorts = [
  ScreenSort('mom_score', 'Momentum score', percent: false),
  ScreenSort('chg_1d', '1 day'),
  ScreenSort('ret_1w', '1 week'),
  ScreenSort('ret_1m', '1 month'),
  ScreenSort('ret_6m', '6 months'),
  ScreenSort('ret_1y', '1 year'),
  ScreenSort('pct_from_high', 'From 52-week high'),
  ScreenSort('rsi', 'RSI', percent: false),
  ScreenSort('pe', 'P/E, lowest first', percent: false, highFirst: false),
  ScreenSort('market_cap_cr', 'Market cap', percent: false),
  ScreenSort('turnover_cr', 'Turnover', percent: false),
];

/// The filters, each a name and a test on one row.
final Map<String, bool Function(Json)> screenFilters = {
  'Above 200-day average': (r) => r['above_200'] == true,
  'Passes momentum rules': (r) => r['mom_eligible'] == true,
  'RSI under 30': (r) => (numAt(r, 'rsi') ?? 100) < 30,
  'RSI over 70': (r) => (numAt(r, 'rsi') ?? 0) > 70,
  'I hold it': (r) => r['held'] == true,
  'Investor bought': (r) => r['deal'] == true,
};

/// What a foreign list has no figures for: holdings, disclosed deals and a market cap in crore are Indian only.
const _indianOnly = {'I hold it', 'Investor bought', 'market_cap_cr'};

/// The only columns the daily file gives.
const _allHas = {'chg_1d', 'ret_1w', 'ret_1m', 'turnover_cr', 'I hold it'};

/// Company size, by the NSE index a share is in. Only what the server says; a share in none of them is outside the 500.
const screenSizes = {
  'large': 'Large cap',
  'mid': 'Mid cap',
  'small': 'Small cap',
  '': 'Outside the top 500',
};

/// Whether a list has figures for this column or filter.
bool _has(String universe, String what) => universe == allShares
    ? _allHas.contains(what)
    : what != 'turnover_cr' &&
          !(foreignUniverses.contains(universe) && _indianOnly.contains(what));

List<ScreenSort> sortsFor(String universe) => [
  for (final s in screenSorts)
    if (_has(universe, s.field)) s,
];

List<String> filtersFor(String universe) => [
  for (final f in screenFilters.keys)
    if (_has(universe, f)) f,
];

/// The rows that pass every chosen filter and match the search, in the chosen order. A row with no value for the sort
/// field goes last either way.
List<Json> screenRows(
  List<Json> rows, {
  required ScreenSort sort,
  Set<String> filters = const {},
  String query = '',
  String? size,
}) {
  final q = query.trim().toLowerCase();
  final out = [
    for (final r in rows)
      if ((size == null || (strAt(r, 'cap') ?? '') == size) &&
          filters.every((f) => screenFilters[f]!(r)) &&
          (q.isEmpty ||
              (strAt(r, 'symbol') ?? '').toLowerCase().contains(q) ||
              (strAt(r, 'name') ?? '').toLowerCase().contains(q)))
        r,
  ];
  out.sort((a, b) {
    final x = numAt(a, sort.field), y = numAt(b, sort.field);
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    return sort.highFirst ? y.compareTo(x) : x.compareTo(y);
  });
  return out;
}

/// The value of [sort]'s field for one row, in words.
String screenValue(Json r, ScreenSort sort) {
  final v = numAt(r, sort.field);
  if (v == null) return notAvailable;
  if (sort.percent) return formatSigned(v / 100, percent: true).text;
  if (const {'market_cap_cr', 'turnover_cr'}.contains(sort.field)) {
    return '${formatInr(v)} cr';
  }
  return v.toStringAsFixed(v.abs() >= 100 ? 0 : 1);
}

/// The screener: pick a list of shares, filter and order it. The server builds a list only when a phone asks (through
/// the same rate-limited look-up request a share uses) and fills it in the background, so this page asks, shows what
/// has arrived, and asks again every [askEvery] until nothing is pending. Read only: a row opens the share's page.
class ScreenerScreen extends StatefulWidget {
  const ScreenerScreen({
    super.key,
    required this.onOpenStock,
    this.askEvery = const Duration(seconds: 40),
    this.maxAsks = 12,
  });
  final void Function(String symbol) onOpenStock;

  /// The look-up limit is 20 in 10 minutes for this phone, shares included, so asking is slow on purpose.
  final Duration askEvery;
  final int maxAsks;

  @override
  State<ScreenerScreen> createState() => _ScreenerScreenState();
}

class _ScreenerScreenState extends State<ScreenerScreen> {
  String _universe = 'NIFTY50';
  ScreenSort _sort = screenSorts.first;
  final Set<String> _filters = {};
  String _query = '';

  /// A key of [screenSizes], or null for every size.
  String? _size;

  /// The list as sectors, not shares; and the one sector whose shares are shown (null: every share).
  bool _bySector = false;
  String? _sector;
  String? _problem;
  bool _asking = false;
  bool _showFilters = false;

  /// A list chosen while a look-up for another one was running: asked for when that one ends.
  String? _queued;
  int _asks = 0;
  Timer? _again;
  AppServices? _sv;

  ViewStore get _store => _sv!.screen(_universe);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_sv == null) {
      _sv = ServicesScope.of(context);
      _open(_universe);
    }
  }

  @override
  void dispose() {
    _again?.cancel();
    super.dispose();
  }

  /// The server has no screener route at all (a plain 404, not "not stored"): it runs a version from before this page.
  /// A 400 for a newer list is the same: a version that knows the screener but not that list.
  bool _tooOld(ViewState s) =>
      s.data == null &&
      (s.why == 'The server answered 404' ||
          ((foreignUniverses.contains(_universe) || _universe == allShares) &&
              s.why == 'The server answered 400'));

  bool _pending(ViewState s) =>
      s.data != null &&
      ((numAt(s.data, 'pending') ?? 0) > 0 || s.data!['loading'] == true);

  Future<void> _open(String universe, {bool ask = false}) async {
    _again?.cancel();
    setState(() {
      _universe = universe;
      _problem = null;
      _asks = 0;
      // nothing may go on filtering by something the new list does not have, or the list would look empty
      _filters.retainAll(filtersFor(universe));
      if (!sortsFor(universe).contains(_sort)) _sort = sortsFor(universe).first;
      _size = null;
      _sector = null;
    });
    final store = _store;
    await store.load();
    if (!mounted || _universe != universe) return;
    final s = store.state;
    if (_tooOld(s)) return; // asking would only be refused
    if (ask || s.notStored || _pending(s) || s.freshness != Freshness.fresh) {
      _ask();
    }
  }

  /// Asks the server to build (or refresh) this list, then reads what it wrote.
  Future<void> _ask() async {
    if (!mounted) return;
    if (_asking) {
      _queued = _universe;
      return;
    }
    final universe = _universe;
    setState(() => _asking = true);
    _asks++;
    final r = await _sv!.actions.send('lookup', {'screen': universe});
    if (!mounted) return;
    final problem = switch (r) {
      Done() => null,
      RefusedByServer(:final sentence) => sentence,
      ServerBusy() => 'The server is busy; try again in a moment.',
      CannotReach(:final why) => why,
      UnknownOutcome(:final sentence) => sentence,
      NoAnswer() => 'The server has not answered yet.',
      Unpaired() => 'This phone is no longer paired.',
    };
    await _sv!.screen(universe).refresh();
    if (!mounted) return;
    final queued = _queued;
    _queued = null;
    final s = _store.state;
    setState(() {
      _asking = false;
      if (universe != _universe) return;
      _problem = problem;
      if (problem == null &&
          (_pending(s) || s.notStored) &&
          _asks < widget.maxAsks) {
        _again = Timer(widget.askEvery, _ask);
      }
    });
    // only if that list is still the one on the page: it may have been left again meanwhile
    if (queued == _universe && queued != universe) _ask();
  }

  /// A look-up is running or one is set to run: only then may the page say it asks by itself.
  bool _busy(ViewState s) =>
      _asking || s.loading || (_again?.isActive ?? false);

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _store,
    builder: (context, _) {
      final s = _store.state;
      final all = rowsAt(s.data, 'rows');
      // an older server does not say, and then no size may be offered, nor one picked before still apply
      final sized = all.any((r) => strAt(r, 'cap') != null);
      final rows = screenRows(
        all,
        sort: _sort,
        filters: _filters,
        query: _query,
        size: sized ? _size : null,
      );
      final sectors = _bySector ? sectorRows(rows) : const <Sector>[];
      final widest = sectors.fold<double>(
        0,
        (m, e) => e.move != null && e.move!.abs() > m ? e.move!.abs() : m,
      );
      final shown = _sector == null
          ? rows
          : [
              for (final r in rows)
                if (strAt(r, 'industry') == _sector) r,
            ];
      final pending = (numAt(s.data, 'pending') ?? 0).toInt();
      final market = ForeignMarket.of(s.data);
      final pricesFrom = dayWords(strAt(s.data, 'prices_as_of'), _sv!.now());
      final head = <Widget>[
        if (s.loading || _asking) const LinearProgressIndicator(minHeight: 2),
        Row(
          children: [
            Expanded(
              child: Align(
                alignment: Alignment.centerLeft,
                child: _Menu<String>(
                  tooltip: 'Choose a list',
                  label: screenUniverses[_universe]!,
                  icon: Icons.list_alt_rounded,
                  value: _universe,
                  options: screenUniverses,
                  onSelected: _open,
                ),
              ),
            ),
            IconButton(
              tooltip: 'Ask the server for this list again',
              onPressed: _asking ? null : () => _open(_universe, ask: true),
              icon: const Icon(Icons.refresh_rounded, color: Tokens.text),
            ),
          ],
        ),
        // search, order and filters only once there is a list to use them on
        if (all.isNotEmpty) ...[
          const SizedBox(height: 4),
          TextField(
            onChanged: (v) => setState(() => _query = v),
            style: const TextStyle(fontSize: 15, color: Tokens.text),
            cursorColor: Tokens.accentText,
            textInputAction: TextInputAction.search,
            decoration: InputDecoration(
              hintText: 'Search',
              hintStyle: const TextStyle(fontSize: 15, color: Tokens.muted),
              prefixIcon: const Icon(Icons.search_rounded, color: Tokens.text),
              filled: true,
              fillColor: Tokens.glassDense,
              contentPadding: const EdgeInsets.symmetric(vertical: 12),
              enabledBorder: _border(Tokens.edge),
              focusedBorder: _border(Tokens.accentText),
            ),
          ),
          const SizedBox(height: 4),
          Row(
            children: [
              Expanded(
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: _Menu<ScreenSort>(
                    tooltip: 'Order by',
                    label: _sort.label,
                    icon: Icons.swap_vert_rounded,
                    value: _sort,
                    options: {for (final o in sortsFor(_universe)) o: o.label},
                    onSelected: (v) => setState(() => _sort = v),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Semantics(
                expanded: _showFilters,
                child: _Pill(
                  _filters.isEmpty ? 'Filters' : 'Filters (${_filters.length})',
                  on: _filters.isNotEmpty,
                  onTap: () => setState(() => _showFilters = !_showFilters),
                ),
              ),
            ],
          ),
          if (sized)
            Align(
              alignment: Alignment.centerLeft,
              child: _Menu<String>(
                tooltip: 'Company size',
                label: _size == null ? 'Any size' : screenSizes[_size]!,
                icon: Icons.business_rounded,
                value: _size ?? 'any',
                options: {'any': 'Any size', ...screenSizes},
                onSelected: (v) =>
                    setState(() => _size = v == 'any' ? null : v),
              ),
            ),
          if (all.any((r) => strAt(r, 'industry') != null))
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  _Pill(
                    'Sectors',
                    on: _bySector,
                    onTap: () => setState(() {
                      _bySector = !_bySector;
                      if (_bySector) _sector = null;
                    }),
                  ),
                  if (_sector != null)
                    _Pill(
                      '$_sector  ✕',
                      on: true,
                      onTap: () => setState(() => _sector = null),
                    ),
                ],
              ),
            ),
          if (_showFilters) const SizedBox(height: 8),
          if (_showFilters)
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final f in filtersFor(_universe))
                  _Pill(
                    f,
                    on: _filters.contains(f),
                    onTap: () => setState(
                      () => _filters.contains(f)
                          ? _filters.remove(f)
                          : _filters.add(f),
                    ),
                  ),
              ],
            ),
        ],
        const SizedBox(height: 8),
        if (market != null)
          Text(
            '${market.words}${pricesFrom == null ? '' : ' · prices from $pricesFrom'}',
            style: const TextStyle(
              fontSize: 13,
              height: 1.4,
              color: Tokens.text,
            ),
          ),
        if (_universe == allShares && all.isNotEmpty)
          Text(
            pricesFrom == null
                ? 'Closing prices from NSE\'s daily file, not live.'
                : 'Closing prices of $pricesFrom from NSE\'s daily file, not live. A change is left out when a split or bonus would spoil it.',
            style: const TextStyle(
              fontSize: 13,
              height: 1.4,
              color: Tokens.text,
            ),
          ),
        if (s.data != null)
          Text(
            _age(s),
            style: TextStyle(
              fontSize: 13,
              height: 1.4,
              color: s.freshness == Freshness.fresh
                  ? Tokens.muted
                  : Tokens.warning,
            ),
          ),
        Text(
          _bySector
              ? '${sectors.length} sectors of ${rows.length} shares. The figure is the plain average of each sector\'s shares today.'
              : _status(s, all.length, shown.length, pending),
          style: const TextStyle(
            fontSize: 13,
            height: 1.4,
            color: Tokens.muted,
          ),
        ),
        if (_problem != null || strAt(s.data, 'error') != null)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Icon(
                  Icons.error_outline_rounded,
                  size: 18,
                  color: Tokens.warning,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    _problem ?? strAt(s.data, 'error')!,
                    style: const TextStyle(
                      fontSize: 13.5,
                      height: 1.4,
                      color: Tokens.text,
                    ),
                  ),
                ),
              ],
            ),
          ),
        const SizedBox(height: 8),
      ];
      return ListView.builder(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, dockClearance),
        itemCount:
            head.length + (_bySector ? sectors.length : shown.length) + 1,
        itemBuilder: (context, i) {
          if (i < head.length) return head[i];
          if (i == head.length + (_bySector ? sectors.length : shown.length)) {
            return const Padding(
              padding: EdgeInsets.only(top: 14),
              child: Text(
                'Public market data, ordered by fixed rules. A list to read, not a recommendation. Nothing here places an order.',
                style: TextStyle(
                  fontSize: 12.5,
                  height: 1.4,
                  color: Tokens.muted,
                ),
              ),
            );
          }
          if (_bySector) {
            final sector = sectors[i - head.length];
            return SectorRow(
              sector,
              widest: widest,
              onTap: () => setState(() {
                _sector = sector.name;
                _bySector = false;
              }),
            );
          }
          return _ScreenRow(
            shown[i - head.length],
            sort: _sort,
            market: market,
            onTap: (symbol) => market == null
                ? widget.onOpenStock(symbol)
                : showForeignShare(
                    context,
                    shown[i - head.length],
                    market,
                    pricesFrom: pricesFrom,
                  ),
          );
        },
      );
    },
  );

  /// When the list is from and how long ago, and whether it is old or only this phone's saved copy.
  String _age(ViewState s) {
    final at = s.asOf;
    if (at == null) return 'The server did not say when this list is from.';
    final now = _sv!.now();
    final from = whenWords(at, now)!;
    if (s.freshness == Freshness.fresh) return 'As of $from.';
    // the store gives this reason for old figures; any other one means the server's answer did not come
    if (s.why == 'figures are old') return 'Old list: from $from.';
    return 'Saved copy on this phone: from $from.';
  }

  OutlineInputBorder _border(Color c) => OutlineInputBorder(
    borderRadius: BorderRadius.circular(Tokens.radius),
    borderSide: BorderSide(color: c),
  );

  String _status(ViewState s, int all, int shown, int pending) {
    if (s.data == null) {
      if (_tooOld(s)) {
        return s.why == 'The server answered 400'
            ? 'The server does not have this list yet. It needs the update that adds it; then this list works by itself.'
            : 'The server does not have the screener yet. It needs the update that adds it; then this page works by itself.';
      }
      if (_busy(s)) return 'Asking the server to build this list…';
      if (s.notStored) {
        return 'The server has not built this list. Press refresh to ask again.';
      }
      return s.why ?? 'No list yet.';
    }
    final total = (numAt(s.data, 'total') ?? all).toInt();
    final shares = shown == all
        ? '$all of $total shares'
        : '$shown of $all shares shown';
    if (!_pending(s)) return '$shares.';
    final what = pending > 0 ? '$pending' : 'the list';
    return _busy(s)
        ? '$shares · the server is still fetching $what; this page asks again by itself.'
        : '$shares · the server was still fetching $what when this page stopped asking. Press refresh to go on.';
  }
}

/// A one-line button that shows the current choice and opens the others as a menu.
class _Menu<T> extends StatelessWidget {
  const _Menu({
    required this.tooltip,
    required this.label,
    required this.icon,
    required this.value,
    required this.options,
    required this.onSelected,
  });
  final String tooltip, label;
  final IconData icon;
  final T value;
  final Map<T, String> options;
  final ValueChanged<T> onSelected;

  @override
  Widget build(BuildContext context) => PopupMenuButton<T>(
    tooltip: tooltip,
    onSelected: onSelected,
    itemBuilder: (_) => [
      for (final o in options.entries)
        CheckedPopupMenuItem(
          value: o.key,
          checked: o.key == value,
          child: Text(o.value),
        ),
    ],
    child: ConstrainedBox(
      constraints: const BoxConstraints(minHeight: Tokens.minTouch),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 20, color: Tokens.text),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: Tokens.text,
              ),
            ),
          ),
          const Icon(Icons.arrow_drop_down_rounded, color: Tokens.text),
        ],
      ),
    ),
  );
}

class _Pill extends StatelessWidget {
  const _Pill(this.label, {required this.on, required this.onTap});
  final String label;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    selected: on,
    label: label,
    child: ExcludeSemantics(
      child: Material(
        color: on ? Tokens.action : Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(Tokens.radius)),
          side: BorderSide(color: on ? Colors.transparent : Tokens.edge),
        ),
        child: InkWell(
          customBorder: const RoundedRectangleBorder(
            borderRadius: BorderRadius.all(Radius.circular(Tokens.radius)),
          ),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: Tokens.minTouch),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Center(
                widthFactor: 1,
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: on ? Tokens.onAction : Tokens.text,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

class _ScreenRow extends StatelessWidget {
  const _ScreenRow(
    this.row, {
    required this.sort,
    required this.onTap,
    this.market,
  });

  /// Set for a foreign list: whose money the price is in.
  final ForeignMarket? market;
  final Json row;
  final ScreenSort sort;
  final void Function(String symbol) onTap;

  @override
  Widget build(BuildContext context) {
    final symbol = strAt(row, 'symbol') ?? '';
    final v = numAt(row, sort.field);
    final tone = sort.percent ? formatSigned(v).tone : Tone.none;
    final sub = [
      if (strAt(row, 'name') != null) strAt(row, 'name')!,
      if (screenSizes[strAt(row, 'cap')] != null)
        screenSizes[strAt(row, 'cap')]!,
      if (row['held'] == true) 'held',
      if (row['deal'] == true) 'investor bought',
    ].join(' · ');
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Glass(
        padding: EdgeInsets.zero,
        child: InkWell(
          onTap: symbol.isEmpty ? null : () => onTap(symbol),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        market == null ? symbol : shortCode(symbol),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: Tokens.text,
                        ),
                      ),
                      if (sub.isNotEmpty)
                        Text(
                          sub,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 12.5,
                            color: Tokens.muted,
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                ConstrainedBox(
                  // the figures never take more than half the row; in a big font they shrink instead of pushing the name out
                  constraints: BoxConstraints(
                    maxWidth: MediaQuery.sizeOf(context).width * 0.45,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          numAt(row, 'price') == null
                              ? notAvailable
                              : market?.money(numAt(row, 'price')) ??
                                    formatInr(numAt(row, 'price')!),
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                            color: Tokens.text,
                          ),
                        ),
                      ),
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          '${sort.label.split(',').first}  ${screenValue(row, sort)}',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                            color: toneColor(tone),
                          ),
                        ),
                      ),
                    ],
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
