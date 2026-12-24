import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// A thin bar showing a holding's share of the whole. The number beside it says the same in words, so the bar is only a
/// glance. [fraction] is 0 to 1; a tiny share still gets a visible sliver.
class AllocationBar extends StatelessWidget {
  const AllocationBar(this.fraction, {super.key, this.height = 4});
  final double fraction;
  final double height;

  static const Color _track = Color.fromRGBO(165, 189, 212, 0.10);

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: ClipRRect(
      borderRadius: BorderRadius.circular(Tokens.radius),
      child: SizedBox(
        height: height,
        width: double.infinity,
        child: Stack(
          children: [
            const Positioned.fill(child: ColoredBox(color: _track)),
            Positioned.fill(
              child: FractionallySizedBox(
                alignment: Alignment.centerLeft,
                widthFactor: fraction.isFinite
                    ? fraction.clamp(0.02, 1.0)
                    : 0.02,
                child: const ColoredBox(color: Tokens.accent),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}
