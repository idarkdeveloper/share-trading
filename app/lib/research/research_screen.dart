import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../data/action_client.dart';
import '../data/json_read.dart';
import '../data/services.dart';
import '../shell/app_shell.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/form_parts.dart';

/// The Research section: how many shares fit a risk, what a trade costs, and two tests on past prices.
class ResearchScreen extends StatelessWidget {
  const ResearchScreen({super.key});

  @override
  Widget build(BuildContext context) => ListView(
    padding: const EdgeInsets.fromLTRB(16, 4, 16, dockClearance),
    children: const [
      SizeCard(),
      SizedBox(height: 12),
      CostsCard(),
      SizedBox(height: 12),
      TestCard.factor(),
      SizedBox(height: 12),
      TestCard.deals(),
    ],
  );
}

final _money = [
  FilteringTextInputFormatter.digitsOnly,
  LengthLimitingTextInputFormatter(9),
];

/// What the two calculators share: one request, its answer or its problem.
mixin _OneAnswer<T extends StatefulWidget> on State<T> {
  bool busy = false;
  String? problem;
  Json? answer;

  void complain(String why) => setState(() {
    answer = null;
    problem = why;
  });

  Future<void> send(Map<String, Object?> body) async {
    FocusScope.of(context).unfocus();
    setState(() {
      busy = true;
      problem = answer = null;
    });
    final r = await ServicesScope.of(context).actions
        .send('research', body, waitFor: const Duration(seconds: 60));
    if (!mounted) return;
    setState(() {
      busy = false;
      if (r is Done) {
        answer = r.body;
      } else {
        problem = problemWords(r);
      }
    });
  }
}

class SizeCard extends StatefulWidget {
  const SizeCard({super.key});
  @override
  State<SizeCard> createState() => _SizeCardState();
}

class _SizeCardState extends State<SizeCard> with _OneAnswer {
  final _symbol = TextEditingController(), _amount = TextEditingController();
  double _risk = 1;

  @override
  void dispose() {
    _symbol.dispose();
    _amount.dispose();
    super.dispose();
  }

  void _work() {
    final code = _symbol.text.trim().toUpperCase();
    final amount = int.tryParse(_amount.text) ?? 0;
    if (code.isEmpty || amount < 1) {
      complain(
        code.isEmpty
            ? 'Type the NSE code of the share.'
            : 'Type the money in your account, in rupees.',
      );
      return;
    }
    send({'tool': 'size', 'symbol': code, 'amount': amount, 'risk': _risk});
  }

  @override
  Widget build(BuildContext context) {
    final a = answer;
    final qty = numAt(a, 'qty');
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const CardTitle('How many shares?'),
          const SizedBox(height: 4),
          const Hint(
            'Works out a size so that hitting the stop loses only the part of your money you choose. Never more than 10% of it in one share.',
          ),
          const SizedBox(height: 12),
          FormBox(
            label: 'Share code, such as TCS',
            controller: _symbol,
            capitals: true,
            formatters: [
              FilteringTextInputFormatter.allow(RegExp('[A-Za-z0-9&-]')),
              LengthLimitingTextInputFormatter(20),
            ],
          ),
          const SizedBox(height: 12),
          FormBox(
            label: 'Money in your account, ₹',
            controller: _amount,
            keyboard: TextInputType.number,
            formatters: _money,
          ),
          const SizedBox(height: 12),
          const Hint('Most you accept to lose on this trade'),
          const SizedBox(height: 6),
          PickRow<double>(
            options: {0.5: '0.5%', 1: '1%', 2: '2%'},
            value: _risk,
            onPick: busy ? null : (v) => setState(() => _risk = v),
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: busy ? null : _work,
            child: const Text('Work it out'),
          ),
          if (busy) const Busy(),
          if (problem != null) Problem(problem!),
          if (a != null) ...[
            const SizedBox(height: 12),
            Fact(
              strAt(a, 'name') ?? strAt(a, 'ticker') ?? 'Shares',
              qty == null ? notAvailable : '${qty.toInt()} shares',
            ),
            Fact('Price used', formatInr(numAt(a, 'price'))),
            Fact('Total', formatInr(numAt(a, 'notional'))),
            Fact('Stop price', formatInr(numAt(a, 'stop'))),
            Fact('Charges to buy and sell', formatInr(numAt(a, 'charges'))),
            if (strAt(a, 'reason') != null) Hint(strAt(a, 'reason')!),
          ],
        ],
      ),
    );
  }
}

class CostsCard extends StatefulWidget {
  const CostsCard({super.key});
  @override
  State<CostsCard> createState() => _CostsCardState();
}

const _costNames = {
  'brokerage': 'Brokerage',
  'stt': 'STT',
  'exchange': 'Exchange charge',
  'sebi': 'SEBI fee',
  'stamp_duty': 'Stamp duty',
  'dp_charge': 'DP charge',
  'gst': 'GST',
  'slippage': 'Slippage (estimate)',
};

class _CostsCardState extends State<CostsCard> with _OneAnswer {
  final _amount = TextEditingController();

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  void _work() {
    final amount = int.tryParse(_amount.text) ?? 0;
    if (amount < 1) {
      complain('Type the size of the trade in rupees.');
      return;
    }
    send({'tool': 'costs', 'amount': amount});
  }

  @override
  Widget build(BuildContext context) {
    final q = mapAt(answer, 'quote');
    final buy = mapAt(q, 'buy'), sell = mapAt(q, 'sell');
    final bps = numAt(q, 'total_bps');
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const CardTitle('What does a trade cost?'),
          const SizedBox(height: 4),
          const Hint(
            'Every charge for buying an amount for delivery and selling it again at the same price.',
          ),
          const SizedBox(height: 12),
          FormBox(
            label: 'Size of the trade, ₹',
            controller: _amount,
            keyboard: TextInputType.number,
            formatters: _money,
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: busy ? null : _work,
            child: const Text('Show the charges'),
          ),
          if (busy) const Busy(),
          if (problem != null) Problem(problem!),
          if (q != null) ...[
            const SizedBox(height: 12),
            for (final c in _costNames.entries)
              if (((numAt(buy, c.key) ?? 0) + (numAt(sell, c.key) ?? 0)) > 0)
                Fact(
                  c.value,
                  formatInr(
                    (numAt(buy, c.key) ?? 0) + (numAt(sell, c.key) ?? 0),
                  ),
                ),
            const Divider(color: Tokens.edge),
            Fact('Total', formatInr(numAt(q, 'total'))),
            if (bps != null)
              Hint(
                'The price must rise ${(bps / 100).toStringAsFixed(2)}% before you make money.',
              ),
          ],
        ],
      ),
    );
  }
}

/// A test on past prices. The server runs it in the background, so this card starts it, asks again every [askEvery] and
/// shows the last result it has.
class TestCard extends StatefulWidget {
  const TestCard.factor({super.key, this.askEvery = _every}) : factor = true;
  const TestCard.deals({super.key, this.askEvery = _every}) : factor = false;
  static const _every = Duration(seconds: 10);
  final bool factor;
  final Duration askEvery;

  @override
  State<TestCard> createState() => _TestCardState();
}

class _TestCardState extends State<TestCard> {
  var _universe = 'NIFTY100', _years = 3, _days = 180;
  var _busy = false, _running = false;
  String? _problem, _message;
  Json? _result;
  Timer? _again;

  @override
  void dispose() {
    _again?.cancel();
    super.dispose();
  }

  Future<void> _ask({required bool start}) async {
    _again?.cancel();
    if (_busy || !mounted) return;
    setState(() {
      _busy = true;
      _problem = null;
    });
    final r = await ServicesScope.of(context).actions.send('research', {
      'tool': widget.factor ? 'factor' : 'deals',
      'start': start,
      if (widget.factor) ...{
        'universe': _universe,
        'top': 20,
        'years': _years,
      } else
        'days': _days,
    }, waitFor: const Duration(seconds: 30));
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (r is! Done) {
        _problem = _running
            ? '${problemWords(r)} The test may still be running: press Check.'
            : problemWords(r);
        return;
      }
      final state = strAt(r.body, 'state');
      _message = strAt(r.body, 'message');
      _running = state == 'running';
      if (_running) {
        _again = Timer(widget.askEvery, () => _ask(start: false));
      } else if (state == 'done') {
        _result = mapAt(r.body, 'result');
      } else {
        _problem = state == 'failed'
            ? 'The test failed: ${_message ?? 'no reason given'}'
            : 'The server has no result yet. Press Run.';
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final locked = _busy || _running;
    return Glass(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CardTitle(
            widget.factor
                ? 'Test the momentum rules'
                : 'Test following big investors',
          ),
          const SizedBox(height: 4),
          Hint(
            widget.factor
                ? 'Buys the 20 strongest shares of a list each month, on past prices, with charges taken off.'
                : 'What if you had bought after each deal the investors you follow disclosed? Compared with the index, with costs taken off.',
          ),
          const SizedBox(height: 12),
          if (widget.factor) ...[
            PickRow<String>(
              options: const {
                'NIFTY50': 'NIFTY 50',
                'NIFTY100': 'NIFTY 100',
                'NIFTY200': 'NIFTY 200',
              },
              value: _universe,
              onPick: locked ? null : (v) => setState(() => _universe = v),
            ),
            const SizedBox(height: 8),
            PickRow<int>(
              options: const {2: '2 years', 3: '3 years', 5: '5 years'},
              value: _years,
              onPick: locked ? null : (v) => setState(() => _years = v),
            ),
          ] else
            PickRow<int>(
              options: const {90: '3 months', 180: '6 months', 365: '1 year'},
              value: _days,
              onPick: locked ? null : (v) => setState(() => _days = v),
            ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: FilledButton(
                  onPressed: locked ? null : () => _ask(start: true),
                  child: Text(_running ? 'Running…' : 'Run the test'),
                ),
              ),
              const SizedBox(width: 8),
              OutlinedButton(
                onPressed: _busy ? null : () => _ask(start: false),
                child: Text(_running ? 'Check' : 'Last result'),
              ),
            ],
          ),
          if (locked) const Busy(),
          if (_running)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Hint(
                '${_message ?? 'Working'}. It can take several minutes; the server carries on if you leave.',
              ),
            ),
          if (_problem != null) Problem(_problem!),
          if (_result != null) ...[
            const SizedBox(height: 16),
            if (widget.factor)
              ..._factorResult(_result!)
            else
              ..._dealResult(_result!),
          ],
        ],
      ),
    );
  }
}

String _pct(num? v) => formatSigned(v, percent: true).text;

List<Widget> _factorResult(Json r) {
  final stats = mapAt(r, 'stats');
  final mine = mapAt(stats, 'strategy');
  final fund = mapAt(stats, 'index_fund') ?? mapAt(stats, 'benchmark');
  final fundName =
      strAt(
        r,
        mapAt(stats, 'index_fund') != null
            ? 'index_fund_symbol'
            : 'benchmark_symbol',
      ) ??
      'Index';
  return [
    Hint(
      '${strAt(r, 'universe') ?? ''}, ${numAt(r, 'months')?.toInt() ?? '?'} months, top ${numAt(r, 'top')?.toInt() ?? '?'} shares',
    ),
    const SizedBox(height: 6),
    Fact('The rules, per year', _pct(numAt(mine, 'cagr'))),
    Fact('$fundName, per year', _pct(numAt(fund, 'cagr'))),
    Fact('The rules, in all', _pct(numAt(mine, 'total_return'))),
    Fact('$fundName, in all', _pct(numAt(fund, 'total_return'))),
    Fact('The rules, worst fall', _pct(numAt(mine, 'max_drawdown'))),
    Fact('$fundName, worst fall', _pct(numAt(fund, 'max_drawdown'))),
    Fact('Charges paid', formatInr(numAt(r, 'costs_paid'))),
    if (strAt(r, 'verdict') != null) ...[
      const SizedBox(height: 8),
      Text(
        strAt(r, 'verdict')!,
        style: const TextStyle(fontSize: 14, height: 1.45, color: Tokens.text),
      ),
    ],
    const SizedBox(height: 8),
    if (strAt(r, 'caveat') != null) Hint(strAt(r, 'caveat')!),
    const Hint('A test on the past. It does not say what happens next.'),
  ];
}

List<Widget> _dealResult(Json r) {
  final s = mapAt(r, 'summary');
  final bought = mapAt(mapAt(s, 'by_side'), 'Purchase');
  final rows = [
    for (final h in bought?.keys ?? const <String>[])
      if (mapAt(bought, h) != null) (h, mapAt(bought, h)!),
  ];
  return [
    Hint(
      '${numAt(s, 'priced')?.toInt() ?? 0} of ${numAt(s, 'deals')?.toInt() ?? 0} deals had prices, over ${numAt(r, 'days')?.toInt() ?? '?'} days',
    ),
    const SizedBox(height: 6),
    if (rows.isEmpty)
      const Hint('No purchase is old enough to measure. Try a longer period.'),
    for (final (h, d) in rows)
      Fact(
        '$h trading days later (${numAt(d, 'n')?.toInt() ?? 0} buys)',
        '${_pct(numAt(d, 'mean_excess'))} against the index, ${((numAt(d, 'hit_rate') ?? 0) * 100).round()}% beat it',
      ),
    const SizedBox(height: 8),
    const Hint('A test on the past. It does not say what happens next.'),
  ];
}
