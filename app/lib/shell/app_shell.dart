import '../ask/assistant.dart';

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../data/services.dart';
import '../data/json_read.dart';
import '../theme/glass.dart';
import '../widgets/empty_state.dart';
import '../widgets/mode_badge.dart';
import '../stop/stop_sheet.dart';
import 'floating_dock.dart';
import 'home_header.dart';
import 'shell_nav.dart';
import 'top_bar.dart';

/// Ground, mode badge, the five tabs and the bar beneath them.
class AppShell extends StatefulWidget {
  const AppShell({
    super.key,
    required this.pages,
    required this.onPairAgain,
    this.onSearch,
    this.onSettings,
    this.onOpenStock,
    this.initialIndex = 0,
    this.initialSection = 0,
    this.onTab,
    this.rereadEvery = const Duration(seconds: 30),
  });
  final List<Widget> pages; // Home, Markets, Portfolio, Intelligence, Activity
  final VoidCallback onPairAgain;
  final VoidCallback? onSearch, onSettings;

  /// Given by the app: the floating assistant microphone is shown, and opens a share through this.
  final void Function(String)? onOpenStock;
  final int initialIndex, initialSection;

  /// Told of every tab and section chosen here, so the owner's [initialIndex] never falls behind what is on the screen:
  /// asking for a place it believes is already open would change nothing.
  final void Function(int tab, int section)? onTab;

  /// How often the mode, the offers and the portfolio are read again while the app is open.
  final Duration rereadEvery;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> with WidgetsBindingObserver {
  late int _i = widget.initialIndex;

  /// Where each tab was left, so coming back to one finds it as it was.
  late List<int> _sections = [
    for (var i = 0; i < dockItems.length; i++)
      i == widget.initialIndex ? widget.initialSection : 0,
  ];
  bool _started = false;
  Timer? _reread;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _startReading();
  }

  @override
  void dispose() {
    _reread?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  /// The mode says whether orders can be placed and the offers what waits: neither may quietly grow old on the screen, and the
  /// prices should move while the market does.
  void _startReading() {
    _reread?.cancel();
    _reread = Timer.periodic(widget.rereadEvery, (_) {
      if (!mounted) return;
      final sv = ServicesScope.of(context);
      sv.mode.refresh();
      sv.offers.refresh();
      sv.portfolio.refresh();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused) _reread?.cancel();
    if (s == AppLifecycleState.resumed && mounted) {
      ServicesScope.of(context).refreshAll();
      _startReading();
    }
  }

  void _open(int i, int section) {
    _i = i;
    _sections = [..._sections]..[i] = section;
  }

  void _select(int i, [int? section]) {
    setState(() => _open(i, section ?? _sections[i]));
    widget.onTab?.call(i, _sections[i]);
  }

  @override
  void didUpdateWidget(AppShell old) {
    super.didUpdateWidget(old);
    if (old.initialIndex != widget.initialIndex ||
        old.initialSection != widget.initialSection) {
      _open(widget.initialIndex, widget.initialSection);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_started) {
      _started = true;
      ServicesScope.of(context).loadAll();
    }
  }

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    // the shell sits straight under MaterialApp, so it brings its own (transparent) Material for taps and ink
    return AppGround(
      child: Material(
        type: MaterialType.transparency,
        child: ListenableBuilder(
          listenable: sv.changes,
          builder: (context, _) {
            if (sv.unpaired) {
              return SafeArea(
                child: EmptyState(
                  'This phone is no longer paired.',
                  icon: Icons.link_off_rounded,
                  action: 'Pair again',
                  onAction: widget.onPairAgain,
                ),
              );
            }
            final m = sv.mode.state.data;
            final doubt = modeDoubt(sv.mode.state, sv.now());
            final updateReady = sv.update?.available ?? false;
            return Column(
              children: [
                Expanded(
                  child: SafeArea(
                    bottom: false,
                    child: Column(
                      children: [
                        // Home opens with a greeting and the mode in words; the other tabs keep the plain top bar
                        if (_i == 0)
                          HomeHeader(
                            badge: strAt(m, 'badge') ?? 'unknown',
                            modeText: strAt(m, 'text') ?? 'Mode not known',
                            portfolio: sv.portfolio.state,
                            doubt: doubt,
                            onSettings: widget.onSettings,
                            updateReady: updateReady,
                            onSearch: widget.onSearch,
                            onStop: () => showStopSheet(context),
                          )
                        else
                          TopBar(
                            title: dockItems[_i].label,
                            onSettings: widget.onSettings,
                            updateReady: updateReady,
                            doubt: doubt,
                            badge: strAt(m, 'badge') ?? 'unknown',
                            modeText: strAt(m, 'text') ?? 'Mode not known',
                            onSearch: widget.onSearch,
                            onStop: () => showStopSheet(context),
                          ),
                        Expanded(
                          child: ShellNavScope(
                            select: _select,
                            sections: _sections,
                            child: Stack(
                              children: [
                                KeyedSubtree(
                                  key: ValueKey(_i),
                                  child: widget.pages[_i],
                                ),
                                if (widget.onOpenStock != null)
                                  Positioned(
                                    left: 12,
                                    right: 12,
                                    bottom: 12,
                                    child: Align(
                                      alignment: Alignment.bottomRight,
                                      child: AssistantMic(
                                        onOpenStock: widget.onOpenStock!,
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                FloatingDock(
                  index: _i,
                  onSelect: _select,
                  waiting: sv.openOffers,
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// Space under the last row of a page.
// room under every page's last line, so it can be scrolled clear of the floating assistant microphone (56 tall, 12 up)
const dockClearance = 88.0;
