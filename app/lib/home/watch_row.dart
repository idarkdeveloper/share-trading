import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../data/services.dart';
import '../data/view_store.dart';
import '../theme/format.dart';
import '../theme/tokens.dart';
import '../widgets/age_words.dart';
import '../widgets/figure_text.dart';
import '../widgets/on_card.dart';

/// One starred share: its price and today's move, from the same stored page the Stock screen uses.
class WatchRow extends StatefulWidget {
  const WatchRow(this.symbol, {super.key, required this.onTap, this.state});
  final String symbol;

  /// This share's figures when the list read them for every row in one request; null: the row reads its own page.
  final ViewState? state;
  final VoidCallback onTap;
  @override
  State<WatchRow> createState() => _WatchRowState();
}

class _WatchRowState extends State<WatchRow> {
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_started && widget.state == null) {
      _started = true;
      ServicesScope.of(context).stock(widget.symbol).load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    final store = sv.stock(widget.symbol);
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final s = widget.state ?? store.state, d = s.data;
        final price = numAt(d, 'price'), prev = numAt(d, 'prev_close');
        final move = (price != null && prev != null && prev != 0)
            ? formatSigned(price / prev - 1, percent: true)
            : (
                text: s.notStored
                    ? 'Not stored yet'
                    : (d == null && s.why != null ? 'Not read' : notAvailable),
                tone: Tone.none,
              );
        return Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: InkWell(
            borderRadius: BorderRadius.circular(Tokens.radius),
            onTap: widget.onTap,
            child: OnCard(
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  minHeight: Tokens.minTouch - 16,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            widget.symbol,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              color: Tokens.text,
                            ),
                          ),
                          if (strAt(d, 'name') != null)
                            Text(
                              strAt(d, 'name')!,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 12,
                                color: Tokens.muted,
                              ),
                            ),
                          if (d != null || s.why != null && !s.notStored)
                            Text(
                              d == null
                                  ? 'Could not be read: ${s.why}.'
                                  : sharePriceWords(s, sv.now()),
                              style: TextStyle(
                                fontSize: 11.5,
                                height: 1.3,
                                color:
                                    s.fromServer &&
                                        timeAt(d, 'price_at') != null &&
                                        sameIstDay(
                                          timeAt(d, 'price_at')!,
                                          sv.now(),
                                        )
                                    ? Tokens.muted
                                    : Tokens.warning,
                              ),
                            ),
                        ],
                      ),
                    ),
                    SizedBox(
                      width: 120,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          FigureText(
                            price == null ? null : formatInr(price),
                            size: 14,
                            bold: true,
                            align: Alignment.centerRight,
                          ),
                          FigureText(
                            move.tone == Tone.none
                                ? move.text
                                : '${move.text} ${moveDay(d, sv.now())}',
                            size: 12,
                            color: toneColor(move.tone),
                            align: Alignment.centerRight,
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
      },
    );
  }
}
