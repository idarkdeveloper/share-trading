import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import '../pairing/device_key.dart';

/// Invented figures for the "Try with sample data" mode. Nothing here is real, nothing leaves the phone:
/// the client below answers from this file and never opens a network connection.
const demoModeText = 'Sample data: nothing here is real';

/// Starts not stopped; a stop in sample mode only flips this flag, it stops nothing real.
MockClient demoClient({DateTime Function()? now}) {
  var stopped = false;
  var offerStatus = 'pending';
  Map<String, dynamic> asked = const {};
  return MockClient((r) async {
    final kindOf = {
      'ab' * 16: 'stop',
      'cd' * 16: 'review',
      'ef' * 16: 'approve',
      '12' * 16: 'reject',
      '34' * 16: 'lookup',
      '56' * 16: 'practice',
      '78' * 16: 'ask',
      '9a' * 16: 'research',
    };
    if (r.method == 'POST') {
      final kind = r.url.path.split('/').last;
      if (kind == 'practice' || kind == 'research') {
        asked = jsonDecode(r.body) as Map<String, dynamic>;
      }
      if (kind == 'stop') stopped = true;
      if (kind == 'approve') offerStatus = 'done';
      if (kind == 'reject') offerStatus = 'rejected';
      final id = kindOf.entries
          .firstWhere(
            (e) => e.value == kind,
            orElse: () => const MapEntry('', 'stop'),
          )
          .key;
      return http.Response(
        jsonEncode({'request': id.isEmpty ? 'ab' * 16 : id}),
        202,
      );
    }
    if (r.url.path.startsWith('/v1/requests/')) {
      final kind = kindOf[r.url.path.split('/').last] ?? 'stop';
      final n0 = (now ?? DateTime.now)();
      final Map<String, dynamic> res = switch (kind) {
        'review' => {
          'ok': true,
          'kind': 'review',
          'offer': _offerNow(n0, 'pending'),
          'price': 100.5,
          'cash': 25000,
          'budget': {'budget': 100000},
          'checks': [
            {
              'name': 'price',
              'ok': true,
              'text': 'Price within 1% of the offer (sample)',
            },
            {
              'name': 'budget',
              'ok': true,
              'text': 'Inside today\'s budget (sample)',
            },
            {'name': 'market', 'ok': true, 'text': 'Market is open (sample)'},
          ],
          'can_approve': true,
          'sign': {'mode': 'dry', 'side': 'buy', 'symbol': 'SAMPLEA', 'qty': 2},
          'code': 'demo1',
          'code_expires_in': 120,
        },
        'approve' => {
          'ok': true,
          'kind': 'approve',
          'offer': _offerNow(n0, 'done'),
        },
        'lookup' => {'ok': true, 'kind': 'lookup'},
        'practice' => {
          'ok': true,
          'kind': 'practice',
          'side': asked['side'],
          'symbol': asked['symbol'],
          'qty': asked['qty'],
          'price': 105.5,
          'charges': 16.4,
        },
        'ask' => {
          'ok': true,
          'kind': 'ask',
          'answer': 'Sample answer. In the sample nothing is sent to Claude. With your server paired, this is where the real answer appears.',
          'model': 'no model (sample)',
        },
        'research' => _research(asked),
        'reject' => {
          'ok': true,
          'kind': 'reject',
          'offer': _offerNow(n0, 'rejected'),
        },
        _ => {
          'ok': true,
          'kind': 'stop',
          'summary': 'Sample mode: nothing real was stopped.',
        },
      };
      return http.Response(
        jsonEncode(res),
        200,
        headers: const {'content-type': 'application/json; charset=utf-8'},
      );
    }
    final n = (now ?? DateTime.now)();
    final stamp =
        '${n.toUtc().add(const Duration(hours: 5, minutes: 30)).toIso8601String().split('.').first}+05:30';
    Object? body;
    var code = 200;
    switch (r.url.path) {
      case '/v1/mode':
        body = {
          'as_of': stamp,
          'age_s': 0,
          'badge': stopped ? 'stopped' : 'dry',
          'text': stopped
              ? 'All trading is stopped. (Sample mode: nothing real was stopped.)'
              : demoModeText,
          'halted': null,
          'can_approve': false,
          'dry_run': true,
        };
      case '/v1/portfolio':
        body = {
          'as_of': stamp,
          'age_s': 0,
          'stale': false,
          'market_closed': false,
          'source': 'groww',
          'cash': 25000,
          'value': 1248300,
          'invested': 1000000,
          'pl': 248300,
          'pl_pct': 0.2483,
          'day_change': 8420,
          'day_change_pct': 0.0068,
          'holdings': [for (final h in _holdings) _holding(h)],
          'unpriced': [],
          'error': null,
        };
      case '/v1/offers':
        body = {
          'as_of': stamp,
          'age_s': 0,
          'on': true,
          'mode': 'dry',
          'open': offerStatus == 'pending' ? [_offerNow(n, 'pending')] : [],
          'recent': offerStatus == 'pending' ? [] : [_offerNow(n, offerStatus)],
          'remaining': 99800,
        };
      case '/v1/ideas':
        body = {
          'as_of': stamp,
          'age_s': 0,
          'returns': _returns,
          'news': {
            'read_at': stamp,
            'items': [
              {
                'symbol': 'SAMPLEA',
                'title': 'Sample A opens a new plant (invented)',
                'sentiment': 'positive',
                'source': 'Sample Wire',
              },
            ],
          },
          'track_record': {
            'recommendations': 12,
            'pending': 4,
            'by_action': {
              'buy': {
                '20': {'n': 8, 'mean_excess': 0.012},
              },
            },
          },
          'recommendations': [
            _rec(
              'SAMPLEA',
              'buy',
              'Steady results and a fair price (sample reason)',
              [
                {'name': 'Liquidity', 'ok': true, 'text': 'Enough volume'},
                {'name': 'Price', 'ok': true, 'text': 'Near the plan'},
              ],
              'open',
            ),
            _rec('SAMPLEC', 'sell', 'Slowing growth (sample reason)', [
              {'name': 'Liquidity', 'ok': false, 'text': 'Too thin to trade'},
            ], null),
          ],
          'deals': [_deal('SAMPLEB', 'institution'), _deal('SAMPLED', 'other')],
          'insider': [_deal('SAMPLEE', 'insider')],
          'funds': [_deal('SAMPLEB', 'institution')],
        };
      case '/v1/practice':
        body = {
          'as_of': stamp,
          'age_s': 0,
          'started': true,
          'since': '2026-11-01',
          'cash': 50000,
          'starting_cash': 100000,
          'value': 104500,
          'pl': 4500,
          'pl_pct': 0.045,
          'positions': [
            {
              'symbol': 'SAMPLEA',
              'qty': 10,
              'avg_price': 90,
              'price': 100,
              'value': 1000,
              'pl': 100,
              'pl_pct': 0.11,
              'stop': null,
            },
          ],
          'orders': [],
          'accounts': {
            'universe': 'SAMPLEIDX',
            'accounts': [
              {
                'key': 'fwd',
                'title': 'Forward test (sample)',
                'about': 'A made-up practice strategy',
                'started': true,
                'since': '2026-10-01',
                'benchmark': 'SAMPLEIDX',
                'value': 105000,
                'strategy_return': 0.05,
                'benchmark_return': 0.03,
                'gap': 0.02,
              },
              {
                'key': 'top10',
                'title': 'Top ten (sample)',
                'about': 'Another made-up strategy',
                'started': false,
              },
            ],
          },
        };
      case '/v1/system':
        body = {
          'as_of': stamp,
          'age_s': 0,
          'health': {
            'sources': [
              {
                'id': 'a',
                'name': 'Sample source that works',
                'status': 'ok',
                'status_text': 'OK',
                'error': null,
              },
              {
                'id': 'b',
                'name': 'Sample source that fails',
                'status': 'failing',
                'status_text': 'Failing',
                'error': 'Pretend refusal (sample)',
              },
            ],
            'groww': {
              'configured': true,
              'logins': {'sent': 2, 'limit': 10},
            },
            'halt': null,
          },
          'orders': [
            {
              'symbol': 'SAMPLEA',
              'side': 'buy',
              'qty': 2,
              'status': 'filled',
              'live': false,
            },
          ],
        };
      case '/v1/stock':
        final s = (r.url.queryParameters['symbol'] ?? '').toUpperCase();
        if (!_holdings.contains(s) &&
            s != 'SAMPLEC' &&
            s != 'SAMPLED' &&
            s != 'SAMPLEE') {
          code = 404;
          body = {'error': 'not stored', 'lookup': true};
        } else {
          body = {
            'as_of': stamp,
            'age_s': 0,
            'symbol': s,
            'name': '$s Sample Ltd',
            'price': 105.5,
            'price_at': stamp,
            'market_closed': false,
            'prev_close': 104,
            'candles': {
              '1w': _candles(5),
              '1m': _candles(22),
              '1y': <Object>[],
            },
            'holding': _holdings.contains(s)
                ? {'qty': 10, 'avg_price': 90, 'source': 'saved'}
                : null,
            'claude': {
              'action': 'buy',
              'summary': 'Sample reason',
              'confidence': null,
            },
            'deals': [_deal(s, 'institution')],
            // invented, like every figure here
            'dividends': [
              {'date': '2026-07-15', 'amount': 2.5},
              {'date': '2026-01-20', 'amount': 1.5},
              {'date': '2025-07-16', 'amount': 2},
            ],
            'offer': s == 'SAMPLEA' ? 'a1b2c3d4e5f6' : null,
          };
        }
      case '/v1/screener':
        final u = r.url.queryParameters['universe'] ?? '';
        final rows = [
          for (final (i, s) in _screened.indexed)
            if ((u != 'HOLDINGS' || _holdings.contains(s)) &&
                (u != 'DEALS' || _dealt.contains(s)))
              _screenRow(s, i),
        ];
        final foreign = _foreign[u];
        if (foreign != null) {
          for (final r in rows) {
            r['symbol'] = '${r['symbol']}${foreign.suffix}';
            r['held'] = r['deal'] = false;
            r['market_cap_cr'] = null;
          }
        }
        body = {
          'as_of': stamp,
          'age_s': 0,
          'universe': u,
          'total': rows.length,
          'pending': 0,
          'loading': false,
          'error': null,
          'rows': rows,
          'prices_as_of': stamp.substring(0, 10),
          'market': foreign == null
              ? null
              : {
                  'name': foreign.name,
                  'symbol': foreign.symbol,
                  'dec': foreign.dec,
                  'open': false,
                  'local': '18:00',
                },
        };
      case '/v1/outlook':
        Map<String, dynamic> row(String s, num r) => {
          'symbol': s,
          'name': '$s Sample Ltd',
          'price': 100,
          'ret_6m': r,
        };
        body = {
          'as_of': stamp,
          'age_s': 0,
          'prices_as_of': stamp.substring(0, 10),
          'fell_hard': false,
          'groups': {
            'Large': {
              'ranked': 100,
              'tested': {'better': null, 'worse': null},
              'better': <Object>[],
              'worse': <Object>[],
            },
            for (final g in ['Mid', 'Small', 'Smaller'])
              g: {
                'ranked': 150,
                'tested': {'better': 0.54, 'worse': 0.58},
                'better': [row('SAMPLEC', 0.3), row('SAMPLED', 0.2)],
                'worse': [row('SAMPLEE', -0.25)],
              },
          },
          'history': <Object>[],
        };
      case '/v1/replays':
        body = {
          'as_of': stamp,
          'age_s': 0,
          'replays': [_replay],
        };
      case '/v1/search':
        final q = (r.url.queryParameters['q'] ?? '').toUpperCase();
        body = {
          'matches': [
            for (final s in [..._holdings, 'SAMPLEC', 'SAMPLED', 'SAMPLEE'])
              if (s.contains(q)) {'symbol': s, 'name': '$s Sample Ltd'},
          ],
        };
      default:
        code = 404;
        body = {'error': 'not found'};
    }
    // utf-8 said out loud: without it the reply is Latin-1 and a rupee sign in sample text cannot be sent
    return http.Response(
      jsonEncode(body),
      code,
      headers: const {'content-type': 'application/json; charset=utf-8'},
    );
  });
}

/// Invented Groww report totals, dated like the rest of the sample data.
const _returns = {
  'pnl': {
    'from': '2025-04-01',
    'to': '2026-12-11',
    'realised': 12000.0,
    'unrealised': 3500.0,
    'charges_total': 640.0,
    'charges': [
      {'name': 'STT', 'amount': 400.0},
      {'name': 'Brokerage', 'amount': 240.0},
    ],
    'split': [
      {'name': 'Over a year', 'pnl': 9000.0, 'lots': 2},
      {'name': 'Under a year', 'pnl': 3000.0, 'lots': 4},
    ],
    'gaps': <Object>[],
    'sales_missing_before': null,
  },
  'xirr': {
    'xirr': 0.112,
    'from': '2025-04-07',
    'to': '2026-12-11',
    'with_dividends': true,
    'benchmarks': [
      {'label': 'Nifty 50', 'xirr': 0.098},
    ],
  },
  'dividends': {
    'total': 900.0,
    'from': '2025-04-01',
    'to': '2026-12-11',
    'quarters': [
      {'year': 2026, 'label': 'Jul - Sep', 'amount': 900.0},
    ],
    'by_stock': [
      {'company': 'Sample A', 'amount': 900.0},
    ],
  },
  'skipped': <Object>[],
};

const _foreign = {
  'SP500_US': (name: 'United States', symbol: r'$', dec: 2, suffix: '.US'),
  'FTSE100_UK': (
    name: 'United Kingdom',
    symbol: '\u00a3',
    dec: 2,
    suffix: '.L',
  ),
  'TOPIX100_JP': (name: 'Japan', symbol: '\u00a5', dec: 0, suffix: '.T'),
};

/// One invented replay that has ended.
const Map<String, dynamic> _replay = {
  'slug': 'sample-replay',
  'name': 'Sample replay (invented)',
  'start': '2020-01-01',
  'clock': '2020-12-31',
  'universe': 'SAMPLEIDX',
  'ended': '2020-12-31',
  'cash': 100000,
  'tiles': {
    'you': {'value': 118000, 'return': 0.18, 'worst_fall': -0.12},
    'agent': {'value': 109000, 'return': 0.09, 'worst_fall': -0.2},
    'nifty': {'value': 114000, 'return': 0.14, 'worst_fall': -0.35},
  },
  'race': {
    'dates': ['2020-01-01', '2020-04-01', '2020-08-01', '2020-12-31'],
    'you': [100000, 90000, 104000, 118000],
    'agent': [100000, 82000, 97000, 109000],
    'nifty': [100000, 68000, 95000, 114000],
  },
  'holdings': {
    'you': [
      {'symbol': 'SAMPLEA', 'qty': 100},
    ],
    'agent': [
      {'symbol': 'SAMPLEB', 'qty': 40},
    ],
  },
  'scorecard': {
    'you': {'cagr': 0.18, 'trades': 9, 'charges': 240, 'hit_rate': 0.6},
  },
};

/// Invented answers for the research tools.
Map<String, dynamic> _research(Map<String, dynamic> a) => switch (a['tool']) {
  'size' => {
    'ok': true,
    'name': 'Sample Ltd',
    'qty': 47,
    'price': 105.5,
    'notional': 4958.5,
    'stop': 94.9,
    'charges': 38.2,
  },
  'costs' => {
    'ok': true,
    'quote': {
      'buy': {'stt': 50, 'stamp_duty': 7.5, 'gst': 4.1, 'brokerage': 20},
      'sell': {'stt': 50, 'dp_charge': 20, 'gst': 7.7, 'brokerage': 20},
      'total': 179.3,
      'total_bps': 35.9,
    },
  },
  'factor' => {
    'ok': true,
    'state': 'done',
    'result': {
      'universe': 'SAMPLEIDX',
      'top': 20,
      'months': 36,
      'costs_paid': 4200,
      'index_fund_symbol': 'SAMPLEFUND',
      'stats': {
        'strategy': {
          'total_return': 0.42,
          'cagr': 0.124,
          'max_drawdown': -0.21,
        },
        'index_fund': {
          'total_return': 0.45,
          'cagr': 0.132,
          'max_drawdown': -0.16,
        },
      },
      'verdict': 'Sample verdict: the rules did not beat the fund.',
    },
  },
  _ => {
    'ok': true,
    'state': 'done',
    'result': {
      'days': 180,
      'summary': {
        'deals': 40,
        'priced': 38,
        'by_side': {
          'Purchase': {
            '5': {'n': 22, 'mean_excess': -0.004, 'hit_rate': 0.45},
            '20': {'n': 18, 'mean_excess': 0.012, 'hit_rate': 0.55},
          },
        },
      },
    },
  },
};

const _screened = [
  'SAMPLEA',
  'SAMPLEB',
  'SAMPLEC',
  'SAMPLED',
  'SAMPLEE',
  'SAMPLEF',
  'SAMPLEG',
];
const _dealt = ['SAMPLEB', 'SAMPLED'];

/// One invented screener row: the figures fall from share to share, so ordering and every filter have something to show.
Map<String, dynamic> _screenRow(String s, int i) => {
  'symbol': s,
  'name': '$s Sample Ltd',
  'industry': 'Sample industry',
  'price': 105.5 + i * 40,
  'chg_1d': 1.4 - i * 0.5,
  'ret_1w': 2.5 - i,
  'ret_1m': 6.0 - i * 2,
  'ret_6m': 30.0 - i * 8,
  'ret_1y': 45.0 - i * 11,
  'market_cap_cr': 90000 - i * 12000,
  'pe': 12.0 + i * 5,
  'div_yield': 1.2,
  'pct_from_high': -2.0 - i * 5,
  'above_200': i < 4,
  'rsi': 75.0 - i * 8,
  'rel_volume': 1.1,
  'mom_score': 1.8 - i * 0.5,
  'mom_eligible': i < 3,
  'held': _holdings.contains(s),
  'deal': _dealt.contains(s),
  'cap': i < 2
      ? 'large'
      : i < 4
      ? 'mid'
      : i < 6
      ? 'small'
      : null,
  'turnover_cr': 90.0 - i * 12,
};

const _holdings = ['SAMPLEA', 'SAMPLEB', 'SAMPLEF', 'SAMPLEG'];

Map<String, dynamic> _holding(String s) => {
  'symbol': s,
  'name': '$s Sample Industries Ltd',
  'qty': 10,
  'avg_price': 90,
  'price': 100,
  'value': 1000,
  'pl': 100,
  'pl_pct': 0.11,
  'day_change': 12,
  'day_change_pct': const {
    'SAMPLEA': 0.012,
    'SAMPLEB': -0.021,
    'SAMPLEF': 0.004,
    'SAMPLEG': -0.007,
  }[s],
  'trend': [1, 2, 3, 2, 4, 3, 5],
};

Map<String, dynamic> _offerNow(DateTime n, String status) => {
  'id': 'a1b2c3d4e5f6',
  'code': 'A1B2',
  'side': 'buy',
  'symbol': 'SAMPLEA',
  'qty': 2,
  'ref_price': 100,
  'est_value': 200,
  'cost': 'Charges about ₹36 to buy and later sell. The price must rise 17.94% before you are ahead. Small order: charges take a large share of it. (sample)',
  'status': status,
  'mode': 'dry',
  'created_at': n.toUtc().toIso8601String(),
  'expires_at': n.toUtc().add(const Duration(minutes: 25)).toIso8601String(),
  'headline': 'Steady results and a fair price (sample reason)',
  'filled': status == 'done' ? 2 : 0,
  'fill_price': status == 'done' ? 100.5 : null,
};

Map<String, dynamic> _rec(
  String s,
  String a,
  String why,
  List<Map<String, dynamic>> checks,
  String? order,
) => {
  'index': 0,
  'symbol': s,
  'action': a,
  'summary': why,
  'at': null,
  'checks': checks,
  'order_state': order,
  'dismissed': false,
};

Map<String, dynamic> _deal(String t, String type) => {
  'source': type == 'insider' ? 'insider' : 'bulk',
  'investor': 'Sample Fund One',
  'ticker': t,
  'transaction': 'Purchase',
  'transaction_date': '2026-12-12',
  'report_date': '2026-12-13',
  'size': '100000 shares',
  'exchange': 'NSE',
  'key': 'k-$t',
  'status': 'new',
  'client_type': type,
  'who': <String>[],
};

List<Map<String, dynamic>> _candles(int n) => [
  for (var i = 0; i < n; i++)
    {
      'd': '2026-11-${(i % 28 + 1).toString().padLeft(2, '0')}',
      'o': 100 + i,
      'h': 102 + i,
      'l': 99 + i,
      'c': 101 + i + (i.isEven ? 1 : -1),
      'v': 1000,
    },
];

/// Sample mode has no real key: "signing" returns a placeholder and no fingerprint is asked.
class DemoDeviceKey implements DeviceKey {
  @override
  Future<bool> canUseFingerprint() async => true;
  @override
  Future<String> createAndExportPublicKey() async => 'ZGVtbw==';
  @override
  Future<bool> exists() async => true;
  @override
  Future<String> sign(List<int> message) async => 'ZGVtbw==';
  @override
  Future<void> delete() async {}
}
