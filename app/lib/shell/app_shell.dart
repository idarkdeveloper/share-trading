import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../data/services.dart';
import '../data/json_read.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/empty_state.dart';
import '../widgets/mode_badge.dart';
import '../stop/stop_sheet.dart';
import 'floating_dock.dart';
import 'home_header.dart';
import 'shell_nav.dart';
import 'top_bar.dart';

/// Ground, mode badge, the four screens and the floating dock. One blurred layer at most over another:
/// the dock floats over the ground and the screens, and the cards on the screens sit under it.
class AppShell extends StatefulWidget {
  const AppShell({
    super.key,
    required this.pages,
    required this.onPairAgain,
    this.onSearch,
    this.initialIndex = 0,
    this.onTab,
    this.rereadEvery = const Duration(minutes: 1),
  });
  final List<Widget> pages; // Home, Ideas, Practice, More
  final VoidCallback onPairAgain;
  final VoidCallback? onSearch;
  final int initialIndex;

  /// Told of every tab chosen here, so the owner's [initialIndex] never falls behind what is on the screen: asking for a
  /// tab it believes is already open would change nothing.
  final ValueChanged<int>? onTab;

  /// How often the mode and the offers are read again while the app is open.
  final Duration rereadEvery;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> with WidgetsBindingObserver {
  late int _i = widget.initialIndex;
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

  /// The mode says whether orders can be placed and the offers what waits: neither may quietly grow old on the screen.
  void _startReading() {
    _reread?.cancel();
    _reread = Timer.periodic(widget.rereadEvery, (_) {
      if (!mounted) return;
      final sv = ServicesScope.of(context);
      sv.mode.refresh();
      sv.offers.refresh();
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

  void _select(int i) {
    setState(() => _i = i);
    widget.onTab?.call(i);
  }

  @override
  void didUpdateWidget(AppShell old) {
    super.didUpdateWidget(old);
    if (old.initialIndex != widget.initialIndex) _i = widget.initialIndex;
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
            return Stack(
              children: [
                SafeArea(
                  child: Column(
                    children: [
                      // Home opens with a greeting and the mode in words; the other tabs keep the plain top bar
                      if (_i == 0)
                        HomeHeader(
                          badge: strAt(m, 'badge') ?? 'unknown',
                          modeText: strAt(m, 'text') ?? 'Mode not known',
                          portfolio: sv.portfolio.state,
                          doubt: doubt,
                          onSearch: widget.onSearch,
                          onStop: () => showStopSheet(context),
                        )
                      else
                        TopBar(
                          doubt: doubt,
                          badge: strAt(m, 'badge') ?? 'unknown',
                          modeText: strAt(m, 'text') ?? 'Mode not known',
                          onSearch: widget.onSearch,
                          onStop: () => showStopSheet(context),
                        ),
                      Expanded(
                        child: ShellNavScope(
                          select: _select,
                          child: KeyedSubtree(
                            key: ValueKey(_i),
                            child: widget.pages[_i],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                Positioned(
                  left: 0,
                  right: 0,
                  bottom: 0,
                  child: FloatingDock(
                    index: _i,
                    onSelect: _select,
                    ideasCount: sv.openOffers,
                    updateReady: sv.update?.available ?? false,
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// Space the last row needs so the dock never hides it.
const dockClearance = 96.0;

Widget screenTitle(String s) => Padding(
  padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
  child: Text(
    s,
    style: const TextStyle(
      fontSize: 16,
      fontWeight: FontWeight.w600,
      color: Tokens.text,
    ),
  ),
);
