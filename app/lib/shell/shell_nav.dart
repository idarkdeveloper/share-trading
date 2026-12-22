import 'package:material_ui/material_ui.dart';

/// Lets a screen inside the shell switch the dock to another destination (0 Home, 1 Ideas, 2 Practice, 3 More) without
/// knowing about the shell. Outside the shell (in a test, say) [maybeOf] is null and the control is simply not shown.
class ShellNavScope extends InheritedWidget {
  const ShellNavScope({super.key, required this.select, required super.child});
  final ValueChanged<int> select;

  static ShellNavScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ShellNavScope>();

  @override
  bool updateShouldNotify(ShellNavScope old) => false;
}
