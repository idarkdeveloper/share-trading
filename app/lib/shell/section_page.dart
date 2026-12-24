import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import 'shell_nav.dart';

/// A tab made of several pages: a row of buttons with their names, and the chosen page under it.
class SectionPage extends StatelessWidget {
  const SectionPage({super.key, required this.tab, required this.sections});
  final int tab;
  final List<(String, Widget)> sections;

  @override
  Widget build(BuildContext context) {
    final nav = ShellNavScope.maybeOf(context);
    final at = nav?.sections[tab] ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(16, 4, 8, 8),
          child: Row(
            children: [
              for (var i = 0; i < sections.length; i++)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: _button(i, i == at, () => nav?.select(tab, i)),
                ),
            ],
          ),
        ),
        Expanded(
          child: KeyedSubtree(key: ValueKey(at), child: sections[at].$2),
        ),
      ],
    );
  }

  Widget _button(int i, bool on, VoidCallback onTap) => Semantics(
    button: true,
    selected: on,
    label: 'Show ${sections[i].$1}',
    child: ExcludeSemantics(
      child: InkWell(
        borderRadius: BorderRadius.circular(Tokens.radius),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(
            minHeight: Tokens.minTouch,
            minWidth: Tokens.minTouch,
          ),
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          decoration: BoxDecoration(
            color: on ? Tokens.action : Colors.transparent,
            border: Border.all(color: on ? Tokens.action : Tokens.edge),
            borderRadius: BorderRadius.circular(Tokens.radius),
          ),
          child: Text(
            sections[i].$1,
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: on ? Tokens.onAction : Tokens.text,
            ),
          ),
        ),
      ),
    ),
  );
}
