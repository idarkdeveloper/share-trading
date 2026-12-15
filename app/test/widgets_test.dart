import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/theme/glass.dart';
import 'package:app/theme/tokens.dart';
import 'package:app/widgets/empty_state.dart';
import 'package:app/widgets/figure_text.dart';
import 'package:app/widgets/freshness_line.dart';
import 'package:app/widgets/mode_badge.dart';

import 'helpers.dart';

const _stoppedSentence =
    'All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this.';

Color? _pillColor(WidgetTester t, String label) =>
    t.widget<Text>(find.text(label)).style?.color;

void main() {
  testWidgets('freshness words', (t) async {
    await t.pumpWidget(
      wrap(
        const FreshnessLine(
          state: Freshness.unavailable,
          why: 'Cannot reach the server',
        ),
      ),
    );
    expect(find.text('Unavailable · Cannot reach the server'), findsOneWidget);
    await t.pumpWidget(wrap(const FreshnessLine(state: Freshness.unknown)));
    expect(find.text('Time not verified'), findsOneWidget);
    final now = DateTime.utc(2026, 12, 14, 8, 30);
    await t.pumpWidget(
      wrap(
        FreshnessLine(
          state: Freshness.fresh,
          asOf: DateTime.utc(2026, 12, 14, 8, 12),
          now: now,
        ),
      ),
    );
    expect(find.text('Fresh · as of 13:42 IST'), findsOneWidget);
    await t.pumpWidget(
      wrap(
        FreshnessLine(
          state: Freshness.stale,
          asOf: DateTime.utc(2026, 12, 12, 10, 5),
          why: 'figures are old',
          now: now,
        ),
      ),
    );
    expect(
      find.text('Stale · from 12 Dec, 15:35 IST · figures are old'),
      findsOneWidget,
    );
  });

  testWidgets('glass is blurred by default', (t) async {
    await t.pumpWidget(wrap(const Glass(child: Text('x'))));
    expect(find.byType(BackdropFilter), findsOneWidget);
  });

  testWidgets('glass turns solid when effects are reduced', (t) async {
    await t.pumpWidget(
      wrap(const Glass(child: Text('x')), reduceEffects: true),
    );
    expect(find.byType(BackdropFilter), findsNothing);
  });

  testWidgets('glass turns solid for the phone high-contrast setting', (
    t,
  ) async {
    await t.pumpWidget(wrap(const Glass(child: Text('x')), highContrast: true));
    expect(find.byType(BackdropFilter), findsNothing);
  });

  testWidgets('mode badge tones', (t) async {
    await t.pumpWidget(
      wrap(
        const ModeBadge(
          badge: 'auto',
          text: 'Real orders: the agent places them itself',
        ),
      ),
    );
    expect(
      _pillColor(t, 'Real orders: the agent places them itself'),
      Tokens.loss,
    );
    await t.pumpWidget(
      wrap(
        const ModeBadge(
          badge: 'approve',
          text: 'Real orders: you approve each',
        ),
      ),
    );
    expect(_pillColor(t, 'Real orders: you approve each'), Tokens.warning);
  });

  testWidgets(
    'an unknown mode is shown as the server said it, in the warning colour',
    (t) async {
      await t.pumpWidget(
        wrap(const ModeBadge(badge: 'unknown', text: 'Mode not known')),
      );
      expect(_pillColor(t, 'Mode not known'), Tokens.warning);
    },
  );

  testWidgets(
    'stopped shows the word STOPPED and the server sentence beneath it',
    (t) async {
      await t.pumpWidget(
        wrap(const ModeBadge(badge: 'stopped', text: _stoppedSentence)),
      );
      expect(find.text('STOPPED'), findsOneWidget);
      expect(find.text(_stoppedSentence), findsOneWidget);
      expect(_pillColor(t, 'STOPPED'), Tokens.loss);
    },
  );

  testWidgets('a missing figure says Not available, never 0', (t) async {
    await t.pumpWidget(wrap(const FigureText(null)));
    expect(find.text('Not available'), findsOneWidget);
    expect(find.text('0'), findsNothing);
  });

  testWidgets('a huge figure and a long name shrink instead of overflowing', (
    t,
  ) async {
    await t.pumpWidget(
      wrap(
        const SizedBox(
          width: 120,
          child: FigureText(
            '₹10,00,00,00,000 and a very long company name of forty chars',
            size: 38,
          ),
        ),
      ),
    );
    expect(t.takeException(), isNull);
  });

  testWidgets('empty state button meets the touch size', (t) async {
    await t.pumpWidget(
      wrap(EmptyState('Nothing yet', action: 'Try again', onAction: () {})),
    );
    expect(
      t.getSize(find.byType(FilledButton)).height,
      greaterThanOrEqualTo(Tokens.minTouch),
    );
  });
}
