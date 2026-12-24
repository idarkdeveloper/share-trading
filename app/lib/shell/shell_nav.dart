import 'package:material_ui/material_ui.dart';

/// The dock's destinations, in order.
const int tabHome = 0,
    tabScreener = 1,
    tabIdeas = 2,
    tabPractice = 3,
    tabMore = 4;

/// Lets a screen inside the shell switch the dock to another destination (the tab constants above) without
/// knowing about the shell. Outside the shell (in a test, say) [maybeOf] is null and the control is simply not shown.
class ShellNavScope extends InheritedWidget {
  const ShellNavScope({super.key, required this.select, required super.child});
  final ValueChanged<int> select;

  static ShellNavScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ShellNavScope>();

  @override
  bool updateShouldNotify(ShellNavScope old) => false;
}
