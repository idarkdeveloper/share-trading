import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

/// The parts the forms share: practice orders, questions to Claude and the research tools.
class CardTitle extends StatelessWidget {
  const CardTitle(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
    header: true,
    child: Text(
      text,
      style: const TextStyle(
        fontSize: 18,
        fontWeight: FontWeight.w700,
        color: Tokens.text,
      ),
    ),
  );
}

class Hint extends StatelessWidget {
  const Hint(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Text(
    text,
    style: const TextStyle(fontSize: 13, height: 1.4, color: Tokens.muted),
  );
}

/// A field with its name always in sight.
class FormBox extends StatelessWidget {
  const FormBox({
    super.key,
    required this.label,
    required this.controller,
    this.onChanged,
    this.keyboard,
    this.formatters,
    this.capitals = false,
    this.maxLines = 1,
  });
  final String label;
  final TextEditingController controller;
  final ValueChanged<String>? onChanged;
  final TextInputType? keyboard;
  final List<TextInputFormatter>? formatters;
  final bool capitals;
  final int maxLines;

  @override
  Widget build(BuildContext context) {
    OutlineInputBorder border(Color c) => OutlineInputBorder(
      borderRadius: BorderRadius.circular(Tokens.radius),
      borderSide: BorderSide(color: c),
    );
    return TextField(
      controller: controller,
      onChanged: onChanged,
      keyboardType: keyboard,
      inputFormatters: formatters,
      minLines: 1,
      maxLines: maxLines,
      textCapitalization: capitals
          ? TextCapitalization.characters
          : TextCapitalization.sentences,
      autocorrect: !capitals && keyboard == null,
      style: const TextStyle(fontSize: 16, color: Tokens.text),
      cursorColor: Tokens.accentText,
      decoration: InputDecoration(
        labelText: label,
        labelStyle: const TextStyle(fontSize: 15, color: Tokens.muted),
        floatingLabelStyle: const TextStyle(color: Tokens.accentText),
        filled: true,
        fillColor: Tokens.glassDense,
        enabledBorder: border(Tokens.edge),
        focusedBorder: border(Tokens.accentText),
      ),
    );
  }
}

/// A few choices side by side; they wrap when the font is large.
class PickRow<T> extends StatelessWidget {
  const PickRow({
    super.key,
    required this.options,
    required this.value,
    required this.onPick,
  });
  final Map<T, String> options;
  final T value;
  final ValueChanged<T>? onPick;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 8,
    runSpacing: 8,
    children: [
      for (final o in options.entries)
        Semantics(
          selected: o.key == value,
          child: OutlinedButton(
            onPressed: onPick == null ? null : () => onPick!(o.key),
            style: OutlinedButton.styleFrom(
              minimumSize: const Size(64, Tokens.minTouch),
              backgroundColor: o.key == value ? Tokens.action : null,
              foregroundColor: o.key == value ? Tokens.onAction : Tokens.text,
              side: const BorderSide(color: Tokens.edge),
            ),
            child: Text(o.value),
          ),
        ),
    ],
  );
}

class Busy extends StatelessWidget {
  const Busy({super.key});

  @override
  Widget build(BuildContext context) => const Padding(
    padding: EdgeInsets.only(top: 12),
    child: LinearProgressIndicator(minHeight: 2),
  );
}

/// What went wrong, with a sign as well as the words.
class Problem extends StatelessWidget {
  const Problem(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: Semantics(
      liveRegion: true,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(
            Icons.error_outline_rounded,
            size: 18,
            color: Tokens.warning,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(
                fontSize: 14,
                height: 1.4,
                color: Tokens.text,
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

/// One fact: its name on the left and its figure on the right.
class Fact extends StatelessWidget {
  const Fact(this.name, this.value, {super.key, this.color = Tokens.text});
  final String name, value;
  final Color color;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 5),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Text(
            name,
            style: const TextStyle(fontSize: 14, color: Tokens.muted),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            value,
            textAlign: TextAlign.end,
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: color,
              fontFeatures: tabular,
            ),
          ),
        ),
      ],
    ),
  );
}
