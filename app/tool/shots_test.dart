// Renders the real screens with invented data to PNG files. Run: flutter test tool/shots_test.dart --update-goldens
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:app/data/services.dart';
import 'package:app/home/home_screen.dart';
import 'package:app/ideas/ideas_screen.dart';
import 'package:app/practice/practice_screen.dart';
import 'package:app/shell/app_shell.dart';
import 'package:app/theme/tokens.dart';

import '../test/fakes.dart';

Future<void> _fonts() async {
  final l = FontLoader('Inter');
  for (final f in ['Regular', 'SemiBold']) {
    l.addFont(
      Future.value(
        ByteData.sublistView(
          File('assets/fonts/Inter-$f.ttf').readAsBytesSync(),
        ),
      ),
    );
  }
  await l.load();
  final icons = File(
    'C:/src/flutter/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
  );
  if (icons.existsSync()) {
    final m = FontLoader('MaterialIcons')
      ..addFont(Future.value(ByteData.sublistView(icons.readAsBytesSync())));
    await m.load();
  }
}

void main() {
  for (final (name, idx) in [('home', 0), ('ideas', 1), ('practice', 2)]) {
    testWidgets('shot $name', (t) async {
      await _fonts();
      t.view.physicalSize = const Size(390 * 2, 844 * 2);
      t.view.devicePixelRatio = 2;
      addTearDown(t.view.reset);
      final routes = standardRoutes(
        offers: sampleOffers(open: [sampleOffer()]),
        ideas: {
          ...sampleIdeas(),
          'deals': [sampleDeal()],
          'insider': [],
          'funds': [],
        },
      )..['/v1/practice'] = (200, samplePractice());
      final sv = FakeServer(routes).services();
      void open(String s) {}
      await t.pumpWidget(
        ServicesScope(
          services: sv,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: buildTheme(),
            home: AppShell(
              pages: [
                HomeScreen(onOpenStock: open),
                IdeasScreen(onOpenStock: open),
                PracticeScreen(onOpenStock: open),
                const SizedBox(),
              ],
              onPairAgain: () {},
              onSearch: () {},
            ),
          ),
        ),
      );
      await t.pumpAndSettle();
      if (idx > 0) {
        await t.tap(
          find.bySemanticsLabel(idx == 1 ? RegExp('Ideas') : 'Practice'),
        );
        await t.pumpAndSettle();
      }
      await expectLater(
        find.byType(MaterialApp),
        matchesGoldenFile('shots/$name.png'),
      );
    });
  }
}
