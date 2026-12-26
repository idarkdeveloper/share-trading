import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart';
import '../data/action_job.dart';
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
  final _limit = TextEditingController();
  final _stopValue = TextEditingController();
  var _side = 'buy';
  var _price = 'market'; // or 'custom': buy only at this price or lower
  var _stop = 'auto'; // auto (the server's trailing stop), percent, fixed, none
  String? _problem;

  // kept by the services: the order may be filled while another page is open
  ActionJob _job(BuildContext context) =>
      ServicesScope.of(context).job('practice');

  @override
  void dispose() {
    _symbol.dispose();
    _qty.dispose();
    _limit.dispose();
    _stopValue.dispose();
    super.dispose();
  }

  void _changed() {
    _job(context).forget();
    if (_problem != null) setState(() => _problem = null);
  }

  Future<void> _send() async {
    final code = _symbol.text.trim().toUpperCase();
    final qty = int.tryParse(_qty.text) ?? 0;
    final buy = _side == 'buy';
    final limit = double.tryParse(_limit.text),
        stop = double.tryParse(_stopValue.text);
    final wrong = code.isEmpty
        ? 'Type the NSE code of the share.'
        : qty < 1
        ? 'Type how many shares, 1 or more.'
        : buy && _price == 'custom' && (limit == null || limit <= 0)
        ? 'Type the price you want to buy at.'
        : buy && _stop == 'percent' && (stop == null || stop < 0.5 || stop > 50)
        ? 'Type a stop between 0.5 and 50 percent.'
        : buy && _stop == 'fixed' && (stop == null || stop <= 0)
        ? 'Type the stop price.'
        : null;
    if (wrong != null) {
      _job(context).forget();
      setState(() => _problem = wrong);
      return;
    }
    setState(() => _problem = null);
    await _order({
      'side': _side,
      'symbol': code,
      'qty': qty,
      'anyway': false,
      // only what differs from a plain market buy: a server from before these fields still takes that one
      if (buy && _price == 'custom') 'limit': limit,
      if (buy && _stop != 'auto') 'stop_type': _stop,
      if (buy && (_stop == 'percent' || _stop == 'fixed')) 'stop_value': stop,
    });
  }

  Future<void> _order(Map<String, Object?> body) async {
    FocusScope.of(context).unfocus();
    final sv = ServicesScope.of(context), job = _job(context);
    await job.send(
      sv.actions,
      'practice',
      body,
      waitFor: const Duration(seconds: 60),
      // whatever came back, the account is what the server says it is
      then: sv.practice.refresh,
    );
    final r = job.result;
    if (mounted && r is Done && r.body['ok'] == true) _qty.clear();
  }

  /// What the last order came to: a problem, a warning that can be passed, or what was done.
  ({String? problem, String? warning, String? done}) _outcome(ActionJob job) {
    final r = job.result, sent = job.sent;
    if (r == null || sent == null) {
      return (problem: null, warning: null, done: null);
    }
    final order = '${sent['qty']} ${sent['symbol']}';
    if (r is! Done) {
      return (
        problem: r is NoAnswer
            ? 'No answer yet about $order. Look at the practice portfolio before you send it again.'
            : problemWords(r),
        warning: null,
        done: null,
      );
    }
    final body = r.body;
    if (body['ok'] != true) {
      final warning = strAt(body, 'warning');
      return (
        problem: warning == null ? 'The server could not do that.' : null,
        warning: warning,
        done: null,
      );
    }
    final n = (numAt(body, 'qty') ?? sent['qty'] as int).toInt();
    if (body['pending'] == true) {
      return (
        problem: null,
        warning: null,
        done:
            'Waiting to buy $n ${sent['symbol']} at ${formatInr(numAt(body, 'limit'))} or lower with practice money. '
            'Nothing is bought until the price gets there. You can cancel it on the Practice page.',
      );
    }
    final price = numAt(body, 'price'), charges = numAt(body, 'charges');
    return (
      problem: null,
      warning: null,
      done:
          '${sent['side'] == 'buy' ? 'Bought' : 'Sold'} $n ${sent['symbol']}'
          '${price == null ? '' : ' at ${formatInr(price)}'} with practice money'
          '${charges == null ? '' : ', charges ${formatInr(charges)}'}.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final job = _job(context);
    return ListenableBuilder(
      listenable: job,
      builder: (context, _) => _card(job),
    );
  }

  static final _decimal = [
    FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
    LengthLimitingTextInputFormatter(10),
  ];

  /// The buying price (the market's, or one of your own to wait for) and the stop-loss the position starts with.
  List<Widget> _buyChoices(bool sending) => [
    const Hint('Buying price'),
    const SizedBox(height: 6),
    PickRow<String>(
      options: const {'market': 'Market', 'custom': 'Custom'},
      value: _price,
      onPick: sending
          ? null
          : (v) {
              _changed();
              setState(() => _price = v);
            },
    ),
    const SizedBox(height: 8),
    if (_price == 'custom') ...[
      FormBox(
        label: 'Price in rupees',
        controller: _limit,
        onChanged: (_) => _changed(),
        keyboard: const TextInputType.numberWithOptions(decimal: true),
        formatters: _decimal,
      ),
      const SizedBox(height: 4),
      const Hint(
        'Buys only at this price or lower. Above it, the order waits until you cancel it.',
      ),
    ] else
      const Hint('Buys now, at the latest price the server has.'),
    const SizedBox(height: 12),
    const Hint('Stop-loss'),
    const SizedBox(height: 6),
    PickRow<String>(
      options: const {
        'auto': 'Trailing',
        'percent': 'Percent',
        'fixed': 'Price',
        'none': 'None',
      },
      value: _stop,
      onPick: sending
          ? null
          : (v) {
              _changed();
              setState(() => _stop = v);
            },
    ),
    const SizedBox(height: 8),
    if (_stop == 'percent' || _stop == 'fixed') ...[
      FormBox(
        label: _stop == 'percent'
            ? 'Percent below your buy price'
            : 'Stop price in rupees',
        controller: _stopValue,
        onChanged: (_) => _changed(),
        keyboard: const TextInputType.numberWithOptions(decimal: true),
        formatters: _decimal,
      ),
      const SizedBox(height: 4),
    ],
    Hint(switch (_stop) {
      'percent' => 'Sells in practice when the price falls this far below your average buy price.',
      'fixed' => 'Sells in practice when the price falls to this.',
      'none' => 'No stop-loss: nothing sells this for you.',
      _ => 'A stop that follows the price up. A share you already hold keeps the stop it has.',
    }),
    const SizedBox(height: 12),
  ];

  Widget _card(ActionJob job) {
    final sending = job.waiting;
    final (:problem, :warning, :done) = _outcome(job);
    return Glass(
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
            onPick: sending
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
          if (_side == 'buy') ..._buyChoices(sending),
          FilledButton(
            onPressed: sending ? null : _send,
            child: Text(
              sending
                  ? 'Sending…'
                  : _side == 'buy'
                  ? 'Practice buy'
                  : 'Practice sell',
            ),
          ),
          if (sending) const Busy(),
          if ((_problem ?? problem) != null) Problem((_problem ?? problem)!),
          if (warning != null) ...[
            Problem(warning),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: sending
                  ? null
                  : // the very order the warning is about, not what has been typed since
                    () => _order({...job.sent!, 'anyway': true}),
              child: const Text('Buy anyway with practice money'),
            ),
          ],
          if (done != null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Semantics(
                liveRegion: true,
                child: Text(
                  done,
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
}
