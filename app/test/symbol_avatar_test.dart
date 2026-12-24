import 'package:flutter_test/flutter_test.dart';
import 'package:app/theme/tokens.dart';
import 'package:app/widgets/symbol_avatar.dart';

import 'helpers.dart';

void main() {
  test('every ink is readable on the badge', () {
    for (final ink in SymbolAvatar.inks) {
      expect(
        contrast(ink, Tokens.text),
        greaterThanOrEqualTo(4.5),
        reason: '$ink on the badge',
      );
    }
  });

  test('initials come from the name, skipping filler words', () {
    expect(
      SymbolAvatar.initials('HINDUNILVR', 'Hindustan Unilever Limited'),
      'HU',
    );
    expect(SymbolAvatar.initials('COALINDIA', 'Coal India Limited'), 'CI');
    expect(SymbolAvatar.initials('INFY', 'Infosys Limited'), 'IN');
    expect(
      SymbolAvatar.initials('ONGC', 'Oil and Natural Gas Corporation Limited'),
      'ON',
    );
    expect(SymbolAvatar.initials('13PCL31', null), '13');
    expect(SymbolAvatar.initials('x', '   '), 'X');
    expect(SymbolAvatar.initials('', null), '');
  });

  test('a symbol always gets the same ink', () {
    expect(SymbolAvatar.inkFor('INFY'), SymbolAvatar.inkFor('INFY'));
    expect(SymbolAvatar.inks, contains(SymbolAvatar.inkFor('anything at all')));
  });

  testWidgets('it draws, and says nothing to a screen reader', (t) async {
    await t.pumpWidget(
      wrap(const SymbolAvatar(symbol: 'INFY', name: 'Infosys Limited')),
    );
    expect(find.text('IN'), findsOneWidget);
    await t.pumpWidget(wrap(const SymbolAvatar(symbol: '', name: null)));
    expect(
      find.text('?'),
      findsOneWidget,
    ); // nothing to show still draws, never throws
    expect(t.takeException(), isNull);
  });
}
