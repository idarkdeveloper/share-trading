import 'package:flutter_test/flutter_test.dart';
import 'package:app/screener/sector_map.dart';

void main() {
  test('shares are grouped by industry, strongest average first', () {
    final got = sectorRows([
      {'symbol': 'A', 'industry': 'Metals', 'chg_1d': -2.0},
      {'symbol': 'B', 'industry': 'Metals', 'chg_1d': -1.0},
      {'symbol': 'C', 'industry': 'Banks', 'chg_1d': 1.5},
      {'symbol': 'D', 'industry': 'Banks', 'chg_1d': -0.5},
      {'symbol': 'E', 'industry': 'Banks', 'chg_1d': null},
      {'symbol': 'F', 'industry': 'Power', 'chg_1d': null},
      {'symbol': 'G', 'industry': null, 'chg_1d': 9.0},
      {'symbol': 'H', 'industry': ' ', 'chg_1d': 9.0},
    ]);
    expect(got.map((s) => s.name), ['Banks', 'Metals', 'Power']);
    expect(got[0], (name: 'Banks', shares: 3, up: 1, down: 1, move: 0.5));
    expect(got[1].move, -1.5);
    expect(got[2].move, isNull); // no day change known: no figure, and last
    expect(sectorRows(const []), isEmpty);
  });
}
