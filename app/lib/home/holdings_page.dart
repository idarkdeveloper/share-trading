import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/figure_text.dart';
import '../widgets/sparkline.dart';

enum HoldingOrder {
  original('Default order', null),
  value('Highest value', 'value'),
  gain('Top gainers', 'day_change_pct'),
  loss('Top losers', 'day_change_pct');

  const HoldingOrder(this.label, this.field);
  final String label;
  final String? field;
  List<Json> apply(List<Json> holdings) {
    final key = field;
    if (key == null) return holdings;
    // Sort a copy and keep missing figures last in either direction.
    final rows = holdings.indexed.toList();
    rows.sort((a, b) {
      final x = numAt(a.$2, key);
      final y = numAt(b.$2, key);
      if (x == y) return a.$1.compareTo(b.$1);
      if (x == null) return 1;
      if (y == null) return -1;
      return this == HoldingOrder.loss ? x.compareTo(y) : y.compareTo(x);
    });
    return [for (final row in rows) row.$2];
  }
}

enum _Filter {
  all('All'),
  gainers('Gainers'),
  losers('Losers');

  const _Filter(this.label);
  final String label;
}

class HoldingsPage extends StatefulWidget {
  const HoldingsPage({
    super.key,
    required this.holdings,
    required this.onOpenStock,
    this.initialOrder = HoldingOrder.original,
  });
  final List<Json> holdings;
  final void Function(String symbol) onOpenStock;
  final HoldingOrder initialOrder;

  @override
  State<HoldingsPage> createState() => _HoldingsPageState();
}

class _HoldingsPageState extends State<HoldingsPage> {
  final search = TextEditingController();
  late HoldingOrder order = widget.initialOrder;
  _Filter filter = _Filter.all;

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final query = search.text.trim().toLowerCase();
    final rows = order.apply(widget.holdings.where((h) {
      final day = numAt(h, 'day_change_pct');
      if (filter == _Filter.gainers && (day == null || day <= 0)) return false;
      if (filter == _Filter.losers && (day == null || day >= 0)) return false;
      return query.isEmpty ||
          ['symbol', 'name'].any(
            (key) => strAt(h, key)?.toLowerCase().contains(query) ?? false,
          );
    }).toList());
    return AppGround(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          foregroundColor: Tokens.text,
          title: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text('Holdings (${widget.holdings.length})'),
          ),
          actions: [
            PopupMenuButton<HoldingOrder>(
              tooltip: 'Sort holdings',
              color: Tokens.solid,
              initialValue: order,
              onSelected: (value) => setState(() => order = value),
              itemBuilder: (_) => [
                for (final option in HoldingOrder.values)
                  PopupMenuItem(value: option, child: Text(option.label)),
              ],
              child: const Padding(
                padding: EdgeInsets.all(14),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.sort_rounded),
                    SizedBox(width: 6),
                    Text('Sort', style: TextStyle(color: Tokens.text)),
                  ],
                ),
              ),
            ),
          ],
        ),
        body: SafeArea(
          top: false,
          child: ListView(
            padding: const EdgeInsets.all(16),
            keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
            children: [
              TextField(
                controller: search,
                onChanged: (_) => setState(() {}),
                style: const TextStyle(color: Tokens.text),
                decoration: InputDecoration(
                  filled: true,
                  fillColor: Tokens.glassDense,
                  hintText: 'Search holdings',
                  hintStyle: const TextStyle(color: Tokens.muted),
                  prefixIcon: const Icon(Icons.search_rounded, color: Tokens.muted),
                  suffixIcon: search.text.isEmpty
                      ? null
                      : IconButton(
                          tooltip: 'Clear search',
                          onPressed: () => setState(search.clear),
                          icon: const Icon(Icons.clear, color: Tokens.text),
                        ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(18),
                    borderSide: const BorderSide(color: Tokens.edge),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(18),
                    borderSide: const BorderSide(color: Tokens.accentText),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: [
                  for (final f in _Filter.values)
                    ChoiceChip(
                      label: Text(f.label),
                      labelStyle: TextStyle(
                        color: filter == f ? Tokens.onAction : Tokens.text,
                      ),
                      selected: filter == f,
                      showCheckmark: false,
                      backgroundColor: Tokens.solid,
                      selectedColor: Tokens.action,
                      shape: const StadiumBorder(),
                      side: const BorderSide(color: Tokens.edge),
                      onSelected: (_) => setState(() => filter = f),
                    ),
                ],
              ),
              const SizedBox(height: 12),
              if (rows.isEmpty)
                const Glass(child: Text('No matching holdings'))
              else
                LayoutBuilder(
                  builder: (context, box) {
                    final scale = MediaQuery.textScalerOf(context).scale(14);
                    final compact = box.maxWidth < 23 * scale;
                    return Glass(
                      padding: EdgeInsets.zero,
                      child: Column(
                        children: [
                          _Line(compact: compact),
                          for (final h in rows) ...[
                            const Divider(height: 1, color: Tokens.edge),
                            _Line(
                              compact: compact,
                              holding: h,
                              onOpen: widget.onOpenStock,
                            ),
                          ],
                        ],
                      ),
                    );
                  },
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line({required this.compact, this.holding, this.onOpen});
  final bool compact;
  final Json? holding;
  final ValueChanged<String>? onOpen;

  @override
  Widget build(BuildContext context) {
    final h = holding;
    final symbol = strAt(h, 'symbol');
    final name = strAt(h, 'name');
    final day = formatSigned(numAt(h, 'day_change_pct'), percent: true);
    final trend = numsAt(h, 'trend');
    final value = formatInr(numAt(h, 'value'));
    const muted = TextStyle(color: Tokens.muted, fontSize: 12);
    final line = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
      child: Row(
        children: [
          Expanded(
            flex: 4,
            child: h == null
                ? const Text('Stock', style: muted)
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      FigureText(symbol ?? 'Unknown', size: 15, bold: true),
                      if (name != null) ...[
                        const SizedBox(height: 3),
                        Text(name, maxLines: 2, overflow: TextOverflow.ellipsis,
                            style: muted),
                      ],
                    ],
                  ),
          ),
          const SizedBox(width: 8),
          if (!compact) ...[
            Expanded(
              flex: 3,
              child: h == null
                  ? const Center(child: Text('Trend', style: muted))
                  : trend.length < 2
                      ? const Center(child: Text('—', style: muted))
                      : Sparkline(trend, color: toneColor(day.tone), height: 22),
            ),
            const SizedBox(width: 8),
          ],
          Expanded(
            flex: 4,
            child: h == null
                ? const Text('Value / Today', textAlign: TextAlign.end, style: muted)
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      FigureText(value, size: 16, bold: true,
                          align: Alignment.centerRight),
                      const SizedBox(height: 4),
                      FigureText(day.text, size: 13, color: toneColor(day.tone),
                          align: Alignment.centerRight),
                    ],
                  ),
          ),
        ],
      ),
    );
    if (h == null) return line;
    final VoidCallback? tap = symbol == null ? null : () => onOpen?.call(symbol);
    return Semantics(
      button: tap != null,
      onTap: tap,
      label: '${symbol ?? 'Unknown'}, ${name ?? ''}, value $value, today ${day.text}',
      child: ExcludeSemantics(child: InkWell(onTap: tap, child: line)),
    );
  }
}
