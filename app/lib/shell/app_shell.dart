import 'package:material_ui/material_ui.dart';

import '../data/services.dart';
import '../data/json_read.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import '../widgets/empty_state.dart';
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
  });
  final List<Widget> pages; // Home, Ideas, Practice, More
  final VoidCallback onPairAgain;
  final VoidCallback? onSearch;
  final int initialIndex;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  late int _i = widget.initialIndex;
  bool _started = false;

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
                          onSearch: widget.onSearch,
                          onStop: () => showStopSheet(context),
                        )
                      else
                        TopBar(
                          badge: strAt(m, 'badge') ?? 'unknown',
                          modeText: strAt(m, 'text') ?? 'Mode not known',
                          onSearch: widget.onSearch,
                          onStop: () => showStopSheet(context),
                        ),
                      Expanded(
                        child: ShellNavScope(
                          select: (i) => setState(() => _i = i),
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
                  bottom: 12,
                  child: SafeArea(
                    top: false,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: FloatingDock(
                        index: _i,
                        onSelect: (i) => setState(() => _i = i),
                        ideasCount: sv.openOffers,
                      ),
                    ),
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
const dockClearance = 116.0;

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
