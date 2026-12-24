import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/form_parts.dart';

/// Buys or sells with practice money. It sends the `practice` kind only, which the server carries out on an account that
/// has no way to reach Groww. A real order still needs the Approve page and a fingerprint.
class PracticeOrderCard extends StatefulWidget {
  const PracticeOrderCard({super.key, this.symbol});

  /// Set on a share's own page: then the code is fixed and the field is left out.
  final String? symbol;

  @override
  State<PracticeOrderCard> createState() => _PracticeOrderCardState();
}

class _PracticeOrderCardState extends State<PracticeOrderCard> {
  late final _symbol = TextEditingController(text: widget.symbol);
  final _qty = TextEditingController();
  var _side = 'buy';
  var _sending = false;
  String? _problem, _done, _warning;

  /// The order the warning is about: "Buy anyway" sends this one, not whatever has been typed since.
  (String, int)? _warned;

  @override
  void dispose() {
    _symbol.dispose();
    _qty.dispose();
    super.dispose();
  }

  void _changed() {
    if (_problem != null || _done != null || _warning != null) {
      setState(() => _problem = _done = _warning = null);
    }
  }

  Future<void> _send({bool anyway = false}) async {
    final code = anyway ? _warned!.$1 : _symbol.text.trim().toUpperCase();
    final qty = anyway ? _warned!.$2 : int.tryParse(_qty.text) ?? 0;
    if (code.isEmpty || qty < 1) {
      setState(() {
        _done = _warning = null;
        _problem = code.isEmpty
            ? 'Type the NSE code of the share.'
            : 'Type how many shares, 1 or more.';
      });
      return;
    }
    FocusScope.of(context).unfocus();
    final sv = ServicesScope.of(context);
    setState(() {
      _sending = true;
      _problem = _done = _warning = null;
    });
    final r = await sv.actions.send('practice', {
      'side': _side,
      'symbol': code,
      'qty': qty,
      'anyway': anyway,
    }, waitFor: const Duration(seconds: 60));
    // whatever came back, the account is what the server says it is
    await sv.practice.refresh();
    if (!mounted) return;
    final body = r is Done ? r.body : null;
    setState(() {
      _sending = false;
      if (body == null) {
        _problem = r is NoAnswer
            ? 'No answer yet. Look at the practice portfolio before you send it again.'
            : problemWords(r);
      } else if (body['ok'] == true) {
        final n = (numAt(body, 'qty') ?? qty).toInt();
        final price = numAt(body, 'price');
        _done =
            '${_side == 'buy' ? 'Bought' : 'Sold'} $n $code'
            '${price == null ? '' : ' at ${formatInr(price)}'} with practice money'
            '${numAt(body, 'charges') == null ? '' : ', charges ${formatInr(numAt(body, 'charges'))}'}.';
        _qty.clear();
      } else {
        _warning = strAt(body, 'warning');
        _warned = (code, qty);
        if (_warning == null) _problem = 'The server could not do that.';
      }
    });
  }

  @override
  Widget build(BuildContext context) => Glass(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const CardTitle('Practice trade'),
        const SizedBox(height: 4),
        const Hint(
          'Practice money only: no real order is placed. The price comes from a free source and can lag the market.',
        ),
        const SizedBox(height: 12),
        PickRow<String>(
          options: const {'buy': 'Buy', 'sell': 'Sell'},
          value: _side,
          onPick: _sending
              ? null
              : (v) {
                  _changed();
                  setState(() => _side = v);
                },
        ),
        const SizedBox(height: 12),
        if (widget.symbol == null) ...[
          FormBox(
            label: 'Share code, such as TCS',
            controller: _symbol,
            onChanged: (_) => _changed(),
            capitals: true,
            formatters: [
              FilteringTextInputFormatter.allow(RegExp('[A-Za-z0-9&-]')),
              LengthLimitingTextInputFormatter(20),
            ],
          ),
          const SizedBox(height: 12),
        ],
        FormBox(
          label: 'Number of shares',
          controller: _qty,
          onChanged: (_) => _changed(),
          keyboard: TextInputType.number,
          formatters: [
            FilteringTextInputFormatter.digitsOnly,
            LengthLimitingTextInputFormatter(6),
          ],
        ),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: _sending ? null : _send,
          child: Text(
            _sending
                ? 'Sending…'
                : _side == 'buy'
                ? 'Practice buy'
                : 'Practice sell',
          ),
        ),
        if (_sending) const Busy(),
        if (_problem != null) Problem(_problem!),
        if (_warning != null) ...[
          Problem(_warning!),
          const SizedBox(height: 8),
          OutlinedButton(
            onPressed: _sending ? null : () => _send(anyway: true),
            child: const Text('Buy anyway with practice money'),
          ),
        ],
        if (_done != null)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Semantics(
              liveRegion: true,
              child: Text(
                _done!,
                style: const TextStyle(
                  fontSize: 14,
                  height: 1.4,
                  color: Tokens.profit,
                ),
              ),
            ),
          ),
      ],
    ),
  );
}
