import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// Invented figures for the "Try with sample data" mode. Nothing here is real, nothing leaves the phone:
/// the client below answers from this file and never opens a network connection.
const demoModeText = 'Sample data: nothing here is real';

/// Starts not stopped; a stop in sample mode only flips this flag, it stops nothing real.
MockClient demoClient({DateTime Function()? now}) {
  var stopped = false;
  return MockClient((r) async {
    if (r.method == 'POST') {
      if (r.url.path == '/v1/stop') stopped = true;
      return http.Response(jsonEncode({'request': 'ab' * 16}), 202);
    }
    if (r.url.path == '/v1/requests/${'ab' * 16}') {
      return http.Response(
        jsonEncode({
          'ok': true,
          'kind': 'stop',
          'summary': 'Sample mode: nothing real was stopped.',
        }),
        200,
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
          'badge': stopped ? 'stopped' : 'recommend',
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
          'open': [_offer],
          'recent': [],
        };
      case '/v1/ideas':
        body = {
          'as_of': stamp,
          'age_s': 0,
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
            'offer': s == 'SAMPLEA' ? 'a1b2c3d4e5f6' : null,
          };
        }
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
    return http.Response(jsonEncode(body), code);
  });
}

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
  'day_change_pct': 0.012,
  'trend': [1, 2, 3, 2, 4, 3, 5],
};

const _offer = {
  'id': 'a1b2c3d4e5f6',
  'code': 'A1B2',
  'side': 'buy',
  'symbol': 'SAMPLEA',
  'qty': 2,
  'est_value': 200,
  'status': 'open',
  'mode': 'dry',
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
