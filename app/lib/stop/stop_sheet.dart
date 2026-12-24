import 'package:material_ui/material_ui.dart';

import '../data/services.dart';
import '../theme/glass.dart';
import '../theme/tokens.dart';
import 'hold_button.dart';
import 'stop_controller.dart';

const stopLines = [
  'The agent stops watching and placing orders.',
  'Open orders the agent placed at Groww are cancelled.',
  'The saved Groww login is deleted.',
  'You get an alert.',
  'Starting again is done on the server.',
];

Future<void> showStopSheet(BuildContext context) async {
  final sv = ServicesScope.of(context);
  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (_) => ServicesScope(services: sv, child: const StopSheet()),
  );
  sv.stop.reset(); // closed any way at all (Close, a swipe, Back): the next time starts clean
}

class StopSheet extends StatefulWidget {
  const StopSheet({super.key, this.onClose, this.brief = false});

  /// What Close does; null closes the sheet it is in. The locked screen has no sheet to close.
  final VoidCallback? onClose;

  /// On the locked screen: say how it ended, but not which orders.
  final bool brief;
  @override
  State<StopSheet> createState() => _StopSheetState();
}

class _StopSheetState extends State<StopSheet> {
  bool _cancelGtt = false;

  @override
  Widget build(BuildContext context) {
    final sv = ServicesScope.of(context);
    final stop = sv.stop;
    return Padding(
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom,
      ),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.9,
        ),
        child: Glass(
          dense: true,
          padding: const EdgeInsets.all(20),
          // scrolls: a long report or large text must never push the button off the screen
          child: SingleChildScrollView(
            child: ListenableBuilder(
              listenable: stop,
              builder: (context, _) {
                final busy = stop.state == StopState.sending;
                final done = stop.state == StopState.stopped;
                return Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Stop all trading',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: Tokens.text,
                      ),
                    ),
                    const SizedBox(height: 10),
                    for (final l in stopLines)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Text(
                          l,
                          style: const TextStyle(
                            fontSize: 14,
                            color: Tokens.text,
                            height: 1.3,
                          ),
                        ),
                      ),
                    const SizedBox(height: 8),
                    // never on the locked screen: anyone holding the phone may stop trading, but not take away your stop-losses
                    if (!widget.brief)
                      Row(
                        children: [
                          const Expanded(
                            child: Text(
                              'Also cancel stop-loss orders at Groww',
                              style: TextStyle(
                                fontSize: 14,
                                color: Tokens.text,
                              ),
                            ),
                          ),
                          Semantics(
                            label: 'Also cancel stop-loss orders at Groww',
                            child: Switch(
                              value: _cancelGtt,
                              onChanged: busy
                                  ? null
                                  : (v) => setState(() => _cancelGtt = v),
                            ),
                          ),
                        ],
                      ),
                    const SizedBox(height: 12),
                    if (stop.message != null)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: _Outcome(stop, brief: widget.brief),
                      ),
                    if (done)
                      const Text(
                        alreadyStoppedHint,
                        style: TextStyle(fontSize: 12, color: Tokens.muted),
                      ),
                    // there after a stop too: a second one is harmless, and is what to do when something was left undone
                    HoldButton(
                      hold: const Duration(seconds: 2),
                      label: done
                          ? 'Hold for 2 seconds to stop again'
                          : 'Hold for 2 seconds to stop',
                      enabled: !busy,
                      onHeld: () =>
                          stop.stop(cancelGtt: !widget.brief && _cancelGtt),
                    ),
                    const SizedBox(height: 8),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () {
                          stop.reset();
                          widget.onClose == null
                              ? Navigator.of(context).pop()
                              : widget.onClose!();
                        },
                        child: const Text('Close'),
                      ),
                    ),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

/// How the stop ended. Green only when nothing was left undone; a line that names something not cancelled, or a check to
/// make, is in the warning colour with a sign beside it.
class _Outcome extends StatelessWidget {
  const _Outcome(this.stop, {required this.brief});
  final StopController stop;
  final bool brief;

  @override
  Widget build(BuildContext context) {
    final done = stop.state == StopState.stopped;
    final undone = stop.leftUndone;
    Widget line(String s, Color c, {bool warn = false}) => Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (warn)
            const Padding(
              padding: EdgeInsets.only(right: 6, top: 1),
              child: Icon(
                Icons.warning_amber_rounded,
                size: 18,
                color: Tokens.warning,
              ),
            ),
          Expanded(
            child: Text(
              s,
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: c,
              ),
            ),
          ),
        ],
      ),
    );
    if (!done) {
      return line(
        stop.message!,
        stop.state == StopState.failed ? Tokens.warning : Tokens.text,
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (undone)
          line(
            brief
                ? 'Trading is stopped, but something was left undone. Check the Groww app. Unlock to see what.'
                : 'Trading is stopped, but not everything is done. Check the Groww app.',
            Tokens.warning,
            warn: true,
          )
        else if (brief)
          line('Trading is stopped.', Tokens.profit),
        if (!brief)
          for (final (i, l) in stop.lines.indexed)
            stopLineIsTrouble(l)
                ? line(l, Tokens.warning, warn: true)
                : line(l, i == 0 && !undone ? Tokens.profit : Tokens.text),
      ],
    );
  }
}

/// The Stop control: on dense glass so its words pass the contrast rule on any page.
class StopButton extends StatelessWidget {
  const StopButton({super.key});
  @override
  Widget build(BuildContext context) =>
      // an app bar makes its actions as tall as itself: centred, the pill keeps its own height
      Center(
        widthFactor: 1,
        child: StopChip(onTap: () => showStopSheet(context)),
      );
}

class StopChip extends StatelessWidget {
  const StopChip({super.key, required this.onTap});
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: 'Stop all trading',
    child: ExcludeSemantics(
      child: InkWell(
        borderRadius: BorderRadius.circular(Tokens.radius),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(
            minWidth: Tokens.minTouch,
            minHeight: Tokens.minTouch,
          ),
          padding: const EdgeInsets.symmetric(horizontal: 14),
          decoration: BoxDecoration(
            color: Tokens.glassDense,
            border: Border.all(color: Tokens.loss),
            borderRadius: BorderRadius.circular(Tokens.radius),
          ),
          // centred but no larger than it needs: a tall bar must not stretch it
          child: Center(
            widthFactor: 1,
            heightFactor: 1,
            child: const Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.stop_circle_outlined, size: 18, color: Tokens.loss),
                SizedBox(width: 6),
                Text(
                  'Stop',
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: Tokens.loss,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
