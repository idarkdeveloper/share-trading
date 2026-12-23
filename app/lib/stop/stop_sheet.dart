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

Future<void> showStopSheet(BuildContext context) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  backgroundColor: Colors.transparent,
  builder: (_) => ServicesScope(
    services: ServicesScope.of(context),
    child: const StopSheet(),
  ),
);

class StopSheet extends StatefulWidget {
  const StopSheet({super.key});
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
      child: Glass(
        dense: true,
        padding: const EdgeInsets.all(20),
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
                Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'Also cancel stop-loss orders at Groww',
                        style: TextStyle(fontSize: 14, color: Tokens.text),
                      ),
                    ),
                    Semantics(
                      label: 'Also cancel stop-loss orders at Groww',
                      child: Switch(
                        value: _cancelGtt,
                        onChanged: busy || done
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
                    child: Text(
                      stop.message!,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: stop.state == StopState.failed
                            ? Tokens.warning
                            : (done ? Tokens.profit : Tokens.text),
                      ),
                    ),
                  ),
                if (done)
                  const Text(
                    alreadyStoppedHint,
                    style: TextStyle(fontSize: 12, color: Tokens.muted),
                  ),
                if (!done)
                  HoldButton(
                    hold: const Duration(seconds: 2),
                    label: 'Hold for 2 seconds to stop',
                    enabled: !busy,
                    onHeld: () => stop.stop(cancelGtt: _cancelGtt),
                  ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(
                    onPressed: () {
                      stop.reset();
                      Navigator.of(context).pop();
                    },
                    child: const Text('Close'),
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

/// The Stop control: on dense glass so its words pass the contrast rule on the bare glow.
class StopButton extends StatelessWidget {
  const StopButton({super.key});
  @override
  Widget build(BuildContext context) =>
      StopChip(onTap: () => showStopSheet(context));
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
        borderRadius: BorderRadius.circular(999),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(
            minWidth: Tokens.minTouch,
            minHeight: Tokens.minTouch,
          ),
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 14),
          decoration: BoxDecoration(
            color: Tokens.glassDense,
            border: Border.all(color: Tokens.loss),
            borderRadius: BorderRadius.circular(999),
          ),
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
  );
}
