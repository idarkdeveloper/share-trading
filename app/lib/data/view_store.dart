import 'package:material_ui/material_ui.dart';

import '../widgets/freshness_line.dart';
import 'api_client.dart';
import 'cache.dart';

/// The server answered that it has not written this view yet: not a failure.
const noFiguresYet = 'The server has no figures yet';

class ViewState {
  const ViewState({
    this.data,
    this.freshness = Freshness.unavailable,
    this.asOf,
    this.why,
    this.loading = false,
    this.unpaired = false,
    this.notStored = false,
    this.fromServer = false,
    this.readAt,
    this.skew,
  });
  final Map<String, dynamic>? data;
  final Freshness freshness;
  final DateTime? asOf;
  final String? why;
  final bool loading;
  final bool unpaired; // the server no longer knows this phone
  final bool notStored; // the server has no page for this item

  /// The last read was answered by the server. False for the phone's saved copy and after a read that failed.
  final bool fromServer;

  /// When this phone got the server's answer.
  final DateTime? readAt;

  /// How far this phone's clock is ahead of the server's (negative: behind), from the last answer that said.
  final Duration? skew;

  /// How old the server's file is by now, by the server's own count plus the time since it was read.
  Duration? ageAt(DateTime now) {
    final s = data?['age_s'];
    if (s is num && readAt != null) {
      return Duration(seconds: s.round()) + now.difference(readAt!);
    }
    return asOf == null ? null : now.difference(asOf!);
  }

  /// Said by the server itself, in an answer that is not old: the only thing "Stopped" or "Not stopped" may rest on.
  bool confirmedAt(DateTime now) {
    final age = ageAt(now);
    return fromServer && age != null && age <= const Duration(minutes: 15);
  }

  ViewState copyWith({bool? loading}) => ViewState(
    data: data,
    freshness: freshness,
    asOf: asOf,
    why: why,
    loading: loading ?? this.loading,
    unpaired: unpaired,
    notStored: notStored,
    fromServer: fromServer,
    readAt: readAt,
    skew: skew,
  );
}

/// One screen's last answer: shown from disk at once, replaced by the server's, always with its freshness in words.
class ViewStore extends ChangeNotifier {
  ViewStore({
    required this.path,
    required this.api,
    required this.cache,
    this.query,
    this.staleAfter = const Duration(minutes: 15),
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final String path;
  final Map<String, String>? query;
  final ApiClient api;
  final Cache cache;
  final Duration staleAfter;
  final DateTime Function() _now;

  ViewState _state = const ViewState();
  ViewState get state => _state;

  String get _key => query == null || query!.isEmpty
      ? path
      : '$path?${(query!.entries.toList()..sort((a, b) => a.key.compareTo(b.key))).map((e) => '${e.key}=${e.value}').join('&')}';

  void _set(ViewState s) {
    _state = s;
    notifyListeners();
  }

  /// Open on the saved answer, then ask the server.
  Future<void> load() async {
    if (_state.loading) return;
    final saved = await cache.get(_key);
    if (saved != null) {
      final c = _classify(saved, fromServer: false);
      _set(
        ViewState(
          data: saved,
          freshness: Freshness.stale,
          asOf: c.asOf,
          why: c.why ?? 'Saved copy',
          loading: true,
        ),
      );
    } else {
      _set(_state.copyWith(loading: true));
    }
    await _fetch();
  }

  Future<void> refresh() async {
    if (_state.loading) return;
    _set(_state.copyWith(loading: true));
    await _fetch();
  }

  /// A read that starts now: one already on its way may have left before what the caller wants to see. True only when
  /// the server answered it.
  Future<bool> readNow() async {
    while (_running != null) {
      await _running;
    }
    _set(_state.copyWith(loading: true));
    await _fetch();
    return _state.fromServer;
  }

  Future<void>? _running;
  Future<void> _fetch() =>
      _running = _read().whenComplete(() => _running = null);

  Future<void> _read() async {
    final res = await api.get(path, query: query);
    final had = _state.data;
    switch (res) {
      case Ok(:final value):
        await cache.put(_key, value);
        final c = _classify(value, fromServer: true);
        _set(
          ViewState(
            data: value,
            freshness: c.fresh
                ? Freshness.fresh
                : (c.asOf == null ? Freshness.unknown : Freshness.stale),
            asOf: c.asOf,
            why: c.why,
            fromServer: true,
            readAt: _now(),
            skew: _skewOf(value, c.asOf) ?? _state.skew,
          ),
        );
      case Unpaired():
        await cache.clearAll();
        _set(
          const ViewState(
            unpaired: true,
            why: 'This phone is no longer paired',
          ),
        );
      case NotStored():
        _set(const ViewState(notStored: true, why: 'Not stored on the server'));
      case NoDataYet():
        _failed(had, noFiguresYet);
      case Busy():
        _failed(had, 'The server is busy; try again in a moment');
      case NotReady():
        _failed(had, 'The server is not ready; try again in a moment');
      case Unreachable(:final why):
        _failed(had, why);
    }
  }

  /// The server's clock when it answered is the file's time plus its age, so the difference from ours is the clock error.
  Duration? _skewOf(Map<String, dynamic> d, DateTime? asOf) {
    final s = d['age_s'];
    return asOf == null || s is! num
        ? null
        : _now().difference(asOf.add(Duration(seconds: s.round())));
  }

  void _failed(Map<String, dynamic>? had, String why) {
    if (had == null) {
      _set(ViewState(why: why));
    } else {
      _set(
        ViewState(
          data: had,
          freshness: Freshness.stale,
          asOf: _state.asOf,
          why: why,
          skew: _state.skew,
        ),
      );
    }
  }

  ({bool fresh, DateTime? asOf, String? why}) _classify(
    Map<String, dynamic> d, {
    required bool fromServer,
  }) {
    final asOf = d['as_of'] is String
        ? DateTime.tryParse(d['as_of'] as String)
        : null;
    if (asOf == null) return (fresh: false, asOf: null, why: null);
    final ageS = d['age_s'];
    final age = (fromServer && ageS is num)
        ? Duration(seconds: ageS.round())
        : _now().difference(asOf);
    final isOld = age > staleAfter || d['stale'] == true;
    if (d['badge'] == 'stopped') {
      return (fresh: false, asOf: asOf, why: 'stopped');
    }
    if (d['market_closed'] == true) {
      return (
        fresh: false,
        asOf: asOf,
        why: 'Market closed: figures from the close',
      );
    }
    if (isOld) return (fresh: false, asOf: asOf, why: 'figures are old');
    return (fresh: fromServer, asOf: asOf, why: null);
  }
}
