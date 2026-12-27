import 'package:material_ui/material_ui.dart';

import '../data/json_read.dart';
import '../theme/format.dart';
import '../theme/glass.dart';
import '../theme/symbols.dart';
import '../theme/tokens.dart';

/// The kinds of filing the chips sort by. NSE has dozens of categories; every one lands in exactly one of these.
enum FilingKind { meetings, press, investors, other }

const filingKindNames = {
  FilingKind.meetings: 'Meetings',
  FilingKind.press: 'Press & Notices',
  FilingKind.investors: 'Investor Meets',
  FilingKind.other: 'Other',
};

/// From the exchange's own category. Investor meets first: their category also has the word "meet".
FilingKind filingKind(String? category) {
  final c = (category ?? '').toLowerCase();
  bool has(List<String> words) => words.any(c.contains);
  return switch (null) {
    _
        when has([
          'analyst',
          'investor meet',
          'investor presentation',
          'con. call',
        ]) =>
      FilingKind.investors,
    _ when has(['newspaper', 'press', 'media release']) => FilingKind.press,
    _ when has(['meeting', 'postal ballot']) => FilingKind.meetings,
    _ => FilingKind.other,
  };
}

/// The category in a word or two for the tag; one with no short form is shown as the exchange wrote it.
String filingTag(String category) {
  final c = category.toLowerCase();
  if (c.contains('newspaper')) return 'Newspaper Publication';
  if (c.contains('analyst')) return 'Analyst Meet';
  if (c.startsWith('shareholders meeting')) return 'Shareholders Meeting';
  if (c.contains('board meeting')) return 'Board Meeting';
  if (c.startsWith('press release')) return 'Press Release';
  return category;
}

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/// "23 Dec 2026 · 15:16" from the exchange's "2026-12-23 15:16:38" (India's time, shown as it is); anything else unchanged.
String filingTime(String at) {
  final t = DateTime.tryParse(at);
  if (t == null || !RegExp(r'^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}').hasMatch(at)) {
    return at;
  }
  return '${at.substring(8, 10)} ${_months[int.parse(at.substring(5, 7)) - 1]} ${at.substring(0, 4)} · ${at.substring(11, 16)}';
}

/// "15 Jul 2026" from "2026-07-15"; anything else unchanged.
String exDay(String day) => RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(day)
    ? '${day.substring(8)} ${_months[(int.parse(day.substring(5, 7)) - 1).clamp(0, 11)]} ${day.substring(0, 4)}'
    : day;

/// The dividends the server sent for one share: per share, by ex-date, newest first. [rows] is null when the server
/// could not read them, which is not the same as none paid. Nothing is worked out here: no yield, no total.
class Dividends extends StatelessWidget {
  const Dividends(this.rows, {super.key});
  final List<Json>? rows;

  @override
  Widget build(BuildContext context) {
    final rows = this.rows;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Dividends',
          style: TextStyle(
            fontSize: 20,
            fontWeight: FontWeight.w700,
            color: Tokens.text,
          ),
        ),
        const SizedBox(height: 2),
        const Text(
          'Per share, by ex-date, newest first',
          style: TextStyle(fontSize: 14, color: Tokens.muted),
        ),
        const SizedBox(height: 10),
        if (rows == null || rows.isEmpty)
          Text(
            rows == null
                ? 'The dividends could not be read just now.'
                : 'No dividend in the last ten years.',
            style: const TextStyle(fontSize: 14, color: Tokens.muted),
          )
        else
          Glass(
            child: Column(
              children: [
                for (final r in rows)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 5),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            exDay(strAt(r, 'date') ?? 'Date not known'),
                            style: const TextStyle(
                              fontSize: 14,
                              color: Tokens.text,
                            ),
                          ),
                        ),
                        Text(
                          formatInr(numAt(r, 'amount')),
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: Tokens.text,
                            fontFeatures: [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        const SizedBox(height: 6),
        const Text(
          'From a free price source, adjusted for later splits and bonuses; two dividends with the same ex-date are shown as one amount. The ex-date is the day the share starts trading without the dividend; you are paid later.',
          style: TextStyle(fontSize: 12, color: Tokens.muted, height: 1.4),
        ),
      ],
    );
  }
}

IconData _icon(FilingKind k) => switch (k) {
  FilingKind.meetings => Symbols.gavel,
  FilingKind.press => Symbols.newspaper,
  FilingKind.investors => Symbols.monitoring,
  FilingKind.other => Symbols.description,
};

/// The share's latest filings with the exchange, sorted by kind. A card opens out to the whole text and the exchange's own
/// category. The server sends no file and no link, so none is offered.
class Announcements extends StatefulWidget {
  const Announcements(this.rows, {super.key});
  final List<Json> rows;

  @override
  State<Announcements> createState() => _AnnouncementsState();
}

class _AnnouncementsState extends State<Announcements> {
  FilingKind? _kind; // null: all
  Json? _open;

  @override
  Widget build(BuildContext context) {
    final rows = widget.rows;
    final kinds = [
      for (final k in FilingKind.values)
        if (rows.any((r) => filingKind(strAt(r, 'category')) == k)) k,
    ];
    final kind = kinds.contains(_kind) ? _kind : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Exchange announcements',
          style: TextStyle(
            fontSize: 20,
            fontWeight: FontWeight.w700,
            color: Tokens.text,
          ),
        ),
        const SizedBox(height: 2),
        const Text(
          'Official filings with NSE, newest first',
          style: TextStyle(fontSize: 14, color: Tokens.muted),
        ),
        const SizedBox(height: 14),
        if (rows.isEmpty)
          const Padding(
            padding: EdgeInsets.only(bottom: 12),
            child: Text(
              'No recent announcements were read for this share.',
              style: TextStyle(fontSize: 14, color: Tokens.muted),
            ),
          ),
        // one kind only: nothing to choose between
        if (kinds.length > 1)
          Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                _chip('All', kind == null, () => setState(() => _kind = null)),
                for (final k in kinds)
                  _chip(
                    filingKindNames[k]!,
                    k == kind,
                    () => setState(() => _kind = k),
                  ),
              ],
            ),
          ),
        for (final r in rows)
          if (kind == null || filingKind(strAt(r, 'category')) == kind)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: _FilingCard(
                r,
                open: identical(_open, r),
                onTap: () =>
                    setState(() => _open = identical(_open, r) ? null : r),
              ),
            ),
      ],
    );
  }

  Widget _chip(String label, bool on, VoidCallback onTap) => Semantics(
    button: true,
    selected: on,
    label: 'Show $label',
    child: ExcludeSemantics(
      child: Material(
        color: on ? Tokens.action : Tokens.solid,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(Tokens.radius)),
          side: BorderSide(color: on ? Colors.transparent : Tokens.edge),
        ),
        child: InkWell(
          customBorder: const RoundedRectangleBorder(
            borderRadius: BorderRadius.all(Radius.circular(Tokens.radius)),
          ),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minHeight: Tokens.minTouch,
              minWidth: 56,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Center(
                widthFactor: 1,
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: on ? Tokens.onAction : Tokens.text,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

class _FilingCard extends StatelessWidget {
  const _FilingCard(this.r, {required this.open, required this.onTap});
  final Json r;
  final bool open;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final category = strAt(r, 'category'), at = strAt(r, 'at');
    final when = at == null ? 'Date not given' : filingTime(at);
    final tag = category == null ? null : filingTag(category);
    final text = strAt(r, 'text') ?? category ?? 'No text was given.';
    final calm =
        MediaQuery.maybeDisableAnimationsOf(context) == true ||
        EffectsScope.of(context);
    return Semantics(
      container: true,
      button: true,
      expanded: open,
      label: '$when. ${tag ?? ''}. $text',
      child: ExcludeSemantics(
        child: Glass(
          padding: EdgeInsets.zero,
          child: Material(
            type: MaterialType.transparency,
            child: InkWell(
              borderRadius: BorderRadius.circular(Tokens.radius),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, 14, 10, 14),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    DecoratedBox(
                      decoration: const BoxDecoration(
                        shape: BoxShape.circle,
                        color: Tokens.edge,
                      ),
                      child: SizedBox(
                        width: 38,
                        height: 38,
                        child: Icon(
                          _icon(filingKind(category)),
                          size: 20,
                          color: Tokens.muted,
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: 8,
                            runSpacing: 4,
                            children: [
                              Text(
                                when,
                                style: const TextStyle(
                                  fontSize: 13,
                                  color: Tokens.muted,
                                ),
                              ),
                              if (tag != null)
                                DecoratedBox(
                                  decoration: BoxDecoration(
                                    color: Tokens.edge,
                                    borderRadius: BorderRadius.circular(7),
                                  ),
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 3,
                                    ),
                                    child: Text(
                                      tag,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 12.5,
                                        color: Tokens.muted,
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Text(
                            text,
                            maxLines: open ? null : 2,
                            overflow: open ? null : TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 15.5,
                              height: 1.35,
                              fontWeight: FontWeight.w500,
                              color: Tokens.text,
                            ),
                          ),
                          if (open)
                            Padding(
                              padding: const EdgeInsets.only(top: 8),
                              child: Text(
                                '${category == null ? '' : 'NSE category: $category. '}The filing itself is on NSE\'s website; the server sends its text only.',
                                style: const TextStyle(
                                  fontSize: 12.5,
                                  height: 1.4,
                                  color: Tokens.muted,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 6),
                    AnimatedRotation(
                      turns: open ? 0.25 : 0,
                      duration: Duration(milliseconds: calm ? 0 : 180),
                      child: const Padding(
                        padding: EdgeInsets.only(top: 6),
                        child: Icon(
                          Icons.chevron_right_rounded,
                          color: Tokens.muted,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
