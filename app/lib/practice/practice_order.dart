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
  var _side = 'buy';
  String? _problem;

  // kept by the services: the order may be filled while another page is open
  ActionJob _job(BuildContext context) =>
      ServicesScope.of(context).job('practice');

  @override
  void dispose() {
    _symbol.dispose();
    _qty.dispose();
    super.dispose();
  }

  void _changed() {
    _job(context).forget();
    if (_problem != null) setState(() => _problem = null);
  }

  Future<void> _send() async {
    final code = _symbol.text.trim().toUpperCase();
    final qty = int.tryParse(_qty.text) ?? 0;
    if (code.isEmpty || qty < 1) {
      _job(context).forget();
      setState(
        () => _problem = code.isEmpty
            ? 'Type the NSE code of the share.'
            : 'Type how many shares, 1 or more.',
      );
      return;
    }
    setState(() => _problem = null);
    await _order({'side': _side, 'symbol': code, 'qty': qty, 'anyway': false});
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
