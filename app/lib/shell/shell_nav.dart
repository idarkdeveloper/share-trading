import 'package:material_ui/material_ui.dart';

/// The dock's destinations, in order.
const int tabHome = 0,
    tabMarkets = 1,
    tabPortfolio = 2,
    tabIntelligence = 3,
    tabActivity = 4;

/// The sections other screens jump to, by their place in their tab.
const int sectionHoldings = 0,
    sectionAnalytics = 1,
    sectionOrders = 0,
    sectionPractice = 1;

/// Opens a tab, at a section of it or (with none given) where it was left.
typedef GoTo = void Function(int tab, [int? section]);

/// Lets a screen inside the shell switch to another destination without knowing about the shell, and says which section
/// each tab is on. Outside the shell (in a test, say) [maybeOf] is null and the control does nothing.
class ShellNavScope extends InheritedWidget {
  const ShellNavScope({
    super.key,
    required this.select,
    this.sections = const [0, 0, 0, 0, 0],
    required super.child,
  });
  final GoTo select;

  /// The open section of each tab. Never changed in place: a new list is what tells the pages.
  final List<int> sections;

  static ShellNavScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ShellNavScope>();

  @override
  bool updateShouldNotify(ShellNavScope old) => old.sections != sections;
}
