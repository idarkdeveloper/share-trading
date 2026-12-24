import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// Fills while held. Letting go early cancels. Fires once per press, however long it is held.
class HoldButton extends StatefulWidget {
  const HoldButton({
    super.key,
    required this.hold,
    required this.onHeld,
    required this.label,
    this.enabled = true,
  });
  final Duration hold;
  final VoidCallback onHeld;
  final String label;
  final bool enabled;

  @override
  State<HoldButton> createState() => _HoldButtonState();
}

class _HoldButtonState extends State<HoldButton>
    with SingleTickerProviderStateMixin {
  // the filling bar only: with animations off Android runs it 20 times faster, so it must never decide when to fire
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: widget.hold,
    animationBehavior: AnimationBehavior.preserve,
  );
  Timer? _timer; // decides: real time, whatever the animation settings
  bool _fired = false;

  @override
  void dispose() {
    _timer?.cancel();
    _c.dispose();
    super.dispose();
  }

  void _down() {
    if (!widget.enabled) return;
    _fired = false;
    _c.forward(from: 0);
    _timer?.cancel();
    _timer = Timer(widget.hold, () {
      if (_fired || !mounted || !widget.enabled) return;
      _fired = true;
      widget.onHeld();
    });
  }

  void _up() {
    _timer?.cancel();
    if (!_fired) _c.reset();
  }

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    enabled: widget.enabled,
    label: widget.label,
    // a screen-reader user cannot hold a finger down: a long press on the control does the same thing
    onLongPress: widget.enabled
        ? () {
            if (!_fired) {
              _fired = true;
              widget.onHeld();
            }
          }
        : null,
    child: ExcludeSemantics(
      // raw pointer events: no gesture recogniser may take the touch over halfway through the hold
      child: Listener(
        behavior: HitTestBehavior.opaque,
        onPointerDown: (_) => _down(),
        onPointerUp: (_) => _up(),
        onPointerCancel: (_) => _up(),
        child: Container(
          constraints: const BoxConstraints(minHeight: 56),
          decoration: BoxDecoration(
            color: Tokens.glassDense,
            border: Border.all(
              color: widget.enabled ? Tokens.loss : Tokens.edge,
              width: 2,
            ),
            borderRadius: BorderRadius.circular(Tokens.radius),
          ),
          clipBehavior: Clip.antiAlias,
          child: Stack(
            alignment: Alignment.center,
            children: [
              Positioned.fill(
                child: AnimatedBuilder(
                  animation: _c,
                  builder: (_, _) => Align(
                    alignment: Alignment.centerLeft,
                    child: FractionallySizedBox(
                      widthFactor: _c.value,
                      child: Container(color: Tokens.loss.withAlpha(90)),
                    ),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
                child: Text(
                  widget.label,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: widget.enabled ? Tokens.loss : Tokens.muted,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}
