import 'package:material_ui/material_ui.dart';

import '../widgets/freshness_line.dart';
import 'api_client.dart';
import 'cache.dart';

class ViewState {
  const ViewState({
    this.data,
    this.freshness = Freshness.unavailable,
    this.asOf,
    this.why,
    this.loading = false,
    this.unpaired = false,
    this.notStored = false,
  });
  final Map<String, dynamic>? data;
  final Freshness freshness;
  final DateTime? asOf;
  final String? why;
  final bool loading;
  final bool unpaired; // the server no longer knows this phone
  final bool notStored; // the server has no page for this item

  ViewState copyWith({bool? loading}) => ViewState(
    data: data,
    freshness: freshness,
    asOf: asOf,
    why: why,
    loading: loading ?? this.loading,
    unpaired: unpaired,
    notStored: notStored,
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

  Future<void> _fetch() async {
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
        _failed(had, 'The server has no figures yet');
      case Busy():
        _failed(had, 'The server is busy; try again in a moment');
      case NotReady():
        _failed(had, 'The server is not ready; try again in a moment');
      case Unreachable(:final why):
        _failed(had, why);
    }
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
