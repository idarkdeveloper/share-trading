import 'package:flutter_test/flutter_test.dart';
import 'package:app/search/commands.dart';

void main() {
  test('commands that would change something are refused first', () {
    for (final s in [
      'buy ITC',
      'please sell infy',
      'place order',
      'approve it',
      'STOP everything',
      'set stop loss',
      'show me how to buy ITC',
      'show portfolio and sell',
      'cancel',
      'halt',
      'change my budget',
    ]) {
      final c = parseCommand(s);
      expect(c, isA<Refused>(), reason: s);
      expect((c as Refused).why, 'This app cannot do that from a command.');
    }
  });

  test('read commands', () {
    expect(parseCommand('show portfolio'), isA<ShowPortfolio>());
    expect(parseCommand('holdings'), isA<ShowPortfolio>());
    expect(parseCommand('cash'), isA<ShowCash>());
    expect(parseCommand('balance'), isA<ShowCash>());
    expect(parseCommand('latest news'), isA<ShowNews>());
    expect(parseCommand('practice accounts'), isA<ShowPractice>());
    expect(parseCommand('paper'), isA<ShowPractice>());
    expect((parseCommand('show tata steel') as ShowShare).query, 'tata steel');
    expect((parseCommand('open ITC') as ShowShare).query, 'ITC');
    expect((parseCommand('ITC') as ShowShare).query, 'ITC');
    expect(parseCommand('   '), isA<Unknown>());
    expect(parseCommand(''), isA<Unknown>());
  });

  test('a word that only contains a forbidden word is not refused', () {
    for (final s in [
      'Asset Reconstruction',
      'Settlement Corp',
      'Unsetting',
      'Ordering Ltd',
    ]) {
      expect(parseCommand(s), isA<ShowShare>(), reason: s);
    }
  });

  test('practice phrases open Practice, and shares with those words in their name do not', () {
    for (final s in [
      'practice orders', // the words on Home's own button
      'Practice trade',
      'my practice trades',
      'show practice stocks',
      'practice profit and loss'.replaceAll(' and ', ' '),
      'practice performance',
      'practice cash balance',
      'paper trading account',
    ]) {
      expect(parseCommand(s), isA<ShowPractice>(), reason: s);
    }
    for (final s in [
      'jk paper',
      'jk paper shares',
      'sample paper mills',
      'paper products',
      'orders ltd',
    ]) {
      expect(parseCommand(s), isA<ShowShare>(), reason: s);
    }
    // the safety rule still comes first
    for (final s in [
      'practice order',
      'buy practice shares',
      'cancel practice orders',
    ]) {
      expect(parseCommand(s), isA<Refused>(), reason: s);
    }
  });
}
