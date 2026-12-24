import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:app/data/services.dart';
import 'package:app/shell/app_shell.dart';
import 'package:app/shell/floating_dock.dart';
import 'package:app/shell/section_page.dart';
import 'package:app/shell/shell_nav.dart';
import 'package:app/shell/top_bar.dart';
import 'package:app/theme/tokens.dart';

import 'fakes.dart';
import 'helpers.dart';

Widget _shell(
  AppServices sv, {
  VoidCallback? onPairAgain,
  VoidCallback? onSearch,
  VoidCallback? onSettings,
  void Function(int, int)? onTab,
}) => wrap(
  ServicesScope(
    services: sv,
    child: AppShell(
      pages: const [
        Text('page-home'),
        SectionPage(
          tab: tabMarkets,
          sections: [
            ('One', Text('markets-one')),
            ('Two', Text('markets-two')),
          ],
        ),
        Text('page-portfolio'),
        Text('page-intelligence'),
        Text('page-activity'),
      ],
      onPairAgain: onPairAgain ?? () {},
      onSearch: onSearch,
      onSettings: onSettings,
      onTab: onTab,
    ),
  ),
  overlay: true,
  size: const Size(390, 800),
);

void main() {
  testWidgets(
    'dock has five destinations with spoken labels and no Approve item',
    (t) async {
      var picked = -1;
      await t.pumpWidget(
        wrap(
          Center(child: FloatingDock(index: 0, onSelect: (i) => picked = i)),
        ),
      );
      final labels = [
        'Home',
        'Markets',
        'Portfolio',
        'Intelligence',
        'Activity',
      ];
      for (final l in labels) {
        expect(find.bySemanticsLabel(l), findsWidgets, reason: l);
      }
      // every destination shows its name under its icon (an icon alone is guesswork)
      for (final l in labels) {
        expect(find.text(l), findsOneWidget, reason: l);
      }
      expect(find.textContaining('Approve'), findsNothing);
      expect(find.bySemanticsLabel(RegExp('Approve')), findsNothing);
      await t.tap(find.bySemanticsLabel('Intelligence'));
      expect(picked, 3);
      await t.tap(find.bySemanticsLabel('Markets'));
      expect(picked, 1);
    },
  );

  testWidgets('every dock button meets the touch size', (t) async {
    await t.pumpWidget(
      wrap(Center(child: FloatingDock(index: 1, onSelect: (_) {}))),
    );
    for (final box in t.widgetList<InkWell>(find.byType(InkWell))) {
      final size = t.getSize(find.byWidget(box));
      expect(size.height, greaterThanOrEqualTo(Tokens.minTouch));
      expect(size.width, greaterThanOrEqualTo(Tokens.minTouch));
    }
  });

  testWidgets('the Activity icon shows a count of waiting orders', (t) async {
    await t.pumpWidget(
      wrap(Center(child: FloatingDock(index: 0, onSelect: (_) {}, waiting: 2))),
    );
    expect(find.text('2'), findsOneWidget);
    expect(find.bySemanticsLabel('Activity, 2 waiting'), findsWidgets);
  });

  testWidgets('there is no Stop control in this stage', (t) async {
    await t.pumpWidget(
      wrap(
        const TopBar(
          title: 'Markets',
          badge: 'recommend',
          modeText: 'Recommendations only: no orders',
        ),
      ),
    );
    expect(find.text('Stop'), findsNothing);
    expect(find.bySemanticsLabel(RegExp('Stop')), findsNothing);
  });

  testWidgets(
    'the shell shows the server badge text unchanged and the first page',
    (t) async {
      final sv = FakeServer(
        standardRoutes(
          mode: sampleMode(
            badge: 'approve',
            text: 'Real orders: you approve each',
          ),
        ),
      ).services();
      await t.pumpWidget(_shell(sv));
      await t.pumpAndSettle();
      expect(find.text('Real orders: you approve each'), findsOneWidget);
      expect(find.text('page-home'), findsOneWidget);
      await t.tap(find.bySemanticsLabel('Activity'));
      await t.pumpAndSettle();
      expect(find.text('page-activity'), findsOneWidget);
    },
  );

  testWidgets('before the mode is known the badge says so', (t) async {
    final routes = standardRoutes()
      ..['/v1/mode'] = (503, {'error': 'no data yet'});
    await t.pumpWidget(_shell(FakeServer(routes).services()));
    await t.pumpAndSettle();
    expect(find.text('Mode not known'), findsOneWidget);
  });

  testWidgets('stopped shows the word STOPPED and the server sentence', (
    t,
  ) async {
    const sentence =
        'All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this.';
    final sv = FakeServer(
      standardRoutes(
        mode: sampleMode(badge: 'stopped', text: sentence),
      ),
    ).services();
    await t.pumpWidget(_shell(sv));
    await t.pumpAndSettle();
    expect(find.text('STOPPED'), findsOneWidget);
    expect(find.text(sentence), findsOneWidget);
  });

  testWidgets(
    'a revoked secret shows one screen with a way back and no figures',
    (t) async {
      final routes = {
        for (final k in standardRoutes().keys)
          k: (401, <String, Object>{'error': 'unauthorised'}),
      };
      var pair = 0;
      await t.pumpWidget(
        _shell(FakeServer(routes).services(), onPairAgain: () => pair++),
      );
      await t.pumpAndSettle();
      expect(find.text('This phone is no longer paired.'), findsOneWidget);
      expect(find.text('page-home'), findsNothing);
      await t.tap(find.text('Pair again'));
      expect(pair, 1);
    },
  );

  testWidgets('the search button appears only when it is wired', (t) async {
    final sv = FakeServer(standardRoutes()).services();
    await t.pumpWidget(_shell(sv));
    await t.pumpAndSettle();
    expect(find.byTooltip('Search'), findsNothing);
    var tapped = 0;
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(
      _shell(FakeServer(standardRoutes()).services(), onSearch: () => tapped++),
    );
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Search'));
    expect(tapped, 1);
  });

  testWidgets(
    'a mode the server has not just confirmed is marked, on Home and on the other tabs',
    (t) async {
      final server = FakeServer(
        standardRoutes(
          mode: sampleMode(
            badge: 'approve',
            text: 'Real orders: you approve each',
          ),
        ),
      );
      await t.pumpWidget(_shell(server.services()));
      await t.pumpAndSettle();
      expect(find.textContaining('Not confirmed'), findsNothing);
      server.routes['/v1/mode'] = (503, {'error': 'no data yet'});
      await t.pump(
        const Duration(minutes: 1),
      ); // read again by itself; this read fails
      await t.pumpAndSettle();
      expect(find.text('Real orders: you approve each'), findsOneWidget);
      expect(find.textContaining('Not confirmed: last known'), findsOneWidget);
      await t.tap(find.bySemanticsLabel('Activity'));
      await t.pumpAndSettle();
      expect(find.textContaining('Not confirmed: last known'), findsOneWidget);
      server.routes['/v1/mode'] = (
        200,
        {
          ...sampleMode(badge: 'approve', text: 'x'),
          'as_of': istStamp(const Duration(hours: 3)),
          'age_s': 10800,
        },
      );
      await t.pump(const Duration(minutes: 1));
      await t.pumpAndSettle();
      expect(find.textContaining('Old: from'), findsOneWidget);
    },
  );

  testWidgets(
    'mode, offers and portfolio are read every half minute while open, not while away, and everything on return',
    (t) async {
      final server = FakeServer(standardRoutes());
      await t.pumpWidget(_shell(server.services()));
      await t.pumpAndSettle();
      int hits(String p) => server.hits[p] ?? 0;
      final m = hits('/v1/mode'),
          o = hits('/v1/offers'),
          p = hits('/v1/portfolio');
      await t.pump(const Duration(seconds: 30));
      await t.pumpAndSettle();
      expect(
        (hits('/v1/mode'), hits('/v1/offers'), hits('/v1/portfolio')),
        (m + 1, o + 1, p + 1),
      );
      for (final s in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
      ]) {
        t.binding.handleAppLifecycleStateChanged(s);
      }
      await t.pump(const Duration(minutes: 5));
      expect(hits('/v1/mode'), m + 1);
      for (final s in [
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        t.binding.handleAppLifecycleStateChanged(s);
      }
      await t.pumpAndSettle();
      expect(
        (hits('/v1/mode'), hits('/v1/offers'), hits('/v1/portfolio')),
        (m + 2, o + 2, p + 2),
      );
    },
  );

  testWidgets(
    'a tab keeps the section it was left on, and the owner is told of both',
    (t) async {
      final told = <(int, int)>[];
      await t.pumpWidget(
        _shell(
          FakeServer(standardRoutes()).services(),
          onTab: (i, s) => told.add((i, s)),
        ),
      );
      await t.pumpAndSettle();
      await t.tap(find.bySemanticsLabel('Markets'));
      await t.pumpAndSettle();
      expect(find.text('markets-one'), findsOneWidget);
      await t.tap(find.bySemanticsLabel('Show Two'));
      await t.pumpAndSettle();
      expect(find.text('markets-two'), findsOneWidget);
      expect(find.text('markets-one'), findsNothing);
      await t.tap(find.bySemanticsLabel('Home'));
      await t.pumpAndSettle();
      await t.tap(find.bySemanticsLabel('Markets'));
      await t.pumpAndSettle();
      expect(find.text('markets-two'), findsOneWidget);
      expect(told, [(1, 0), (1, 1), (0, 0), (1, 1)]);
    },
  );

  testWidgets('Settings is on Home and on the other tabs', (t) async {
    var opened = 0;
    await t.pumpWidget(
      _shell(
        FakeServer(standardRoutes()).services(),
        onSettings: () => opened++,
      ),
    );
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Settings'));
    await t.tap(find.bySemanticsLabel('Portfolio'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Settings'));
    expect(opened, 2);
  });
}
