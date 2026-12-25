import 'package:material_ui/material_ui.dart';

import '../pairing/device_key.dart';
import 'api_client.dart';
import '../approve/pending_store.dart';
import '../home/holdings_math.dart' show HoldingSort;
import '../more/settings.dart';
import '../stop/stop_controller.dart';
import 'action_client.dart';
import 'action_job.dart';
import '../more/app_update.dart';
import '../more/watchlist.dart';
import 'cache.dart';
import 'secret_store.dart';
import 'view_store.dart';

/// Everything the screens share: one client, one store per view.
class AppServices {
  AppServices({
    required this.api,
    required this.cache,
    required this.secrets,
    required this.key,
    AppSettings? settings,
    Watchlist? watchlist,
    ActionClient? actions,
    PendingStore? pending,
    this.update,
    Duration stopCheckEvery = const Duration(seconds: 5),
    Duration stopCheckFor = const Duration(seconds: 60),
    DateTime Function()? now,
  }) : settings = settings ?? AppSettings(),
       watchlist = watchlist ?? Watchlist(),
       pending = pending ?? PrefsPendingStore(),
       actions =
           actions ??
           ActionClient(
             actionsServer: api.actions,
             api: api,
             secret: api.secret,
           ),
       _now = now ?? DateTime.now {
    mode = _store('/v1/mode');
    // the portfolio's own `stale` flag and market_closed decide; a long window leaves age out of it
    portfolio = _store('/v1/portfolio', staleAfter: const Duration(days: 3650));
    offers = _store('/v1/offers');
    ideas = _store('/v1/ideas');
    practice = _store('/v1/practice');
    system = _store('/v1/system');
    replays = _store('/v1/replays');
    outlook = _store('/v1/outlook');
    stop = StopController(
      client: this.actions,
      mode: mode,
      checkEvery: stopCheckEvery,
      checkFor: stopCheckFor,
      now: _now,
    );
  }

  final ApiClient api;
  final Cache cache;
  final SecretStore secrets;
  final DeviceKey key;
  final AppSettings settings;
  final Watchlist watchlist;
  final PendingStore pending;
  final ActionClient actions;

  /// How the Portfolio tab orders its rows the next time it opens (Home asks for today's movers).
  HoldingSort nextHoldingSort = HoldingSort.value;

  /// Updates of the app itself; null in the sample.
  final AppUpdate? update;
  final DateTime Function() _now;

  /// The clock the stores judge freshness by, so a page's "3 days ago" agrees with them.
  DateTime now() => _now();
  late final StopController stop;
  late final ViewStore mode,
      portfolio,
      offers,
      ideas,
      practice,
      system,
      replays,
      outlook;
  final Map<String, ViewStore> _stocks = {};

  ViewStore _store(
    String path, {
    Map<String, String>? query,
    Duration? staleAfter,
  }) => ViewStore(
    path: path,
    query: query,
    api: api,
    cache: cache,
    now: _now,
    staleAfter: staleAfter ?? const Duration(minutes: 15),
  );

  final Map<String, ViewStore> _history = {};

  /// The portfolio's end-of-day values for one range (the server's names: 1m, 3m, 1y, all).
  ViewStore history(String range) => _history.putIfAbsent(
    range,
    () => _store('/v1/history', query: {'range': range}),
  );

  final Map<String, ViewStore> _screens = {};

  /// One screener universe, as the server last wrote it. The server writes it only when asked (see ScreenerScreen).
  ViewStore screen(String universe) => _screens.putIfAbsent(
    universe,
    () => _store('/v1/screener', query: {'universe': universe}),
  );

  final Map<String, ActionJob> _jobs = {};

  /// The request a card is waiting for or last had answered, kept while its page is closed.
  ActionJob job(String name) => _jobs.putIfAbsent(name, ActionJob.new);

  void clearJobs() {
    for (final j in _jobs.values) {
      j.clear();
    }
  }

  ViewStore stock(String symbol) => _stocks.putIfAbsent(
    symbol,
    () => _store('/v1/stock', query: {'symbol': symbol}),
  );

  final Map<String, ViewStore> _quotes = {};

  /// The few figures a list row shows, for many shares in ONE request (a watchlist does not ask once for each share).
  ViewStore quotes(List<String> symbols) {
    final key = ([...symbols]..sort()).join(',');
    return _quotes.putIfAbsent(
      key,
      () => _store('/v1/quotes', query: {'symbols': key}),
    );
  }

  List<ViewStore> get all => [mode, portfolio, offers, ideas, practice, system];
  Listenable get changes => Listenable.merge([...all, update]);
  bool get unpaired => all.any((s) => s.state.unpaired);
  int get openOffers => (offers.state.data?['open'] is List)
      ? (offers.state.data!['open'] as List).length
      : 0;

  Future<void> loadAll() => Future.wait(all.map((s) => s.load()));
  Future<void> refreshAll() => Future.wait(all.map((s) => s.refresh()));
  Future<void> refreshHome() =>
      Future.wait([mode, portfolio, offers, ideas].map((s) => s.refresh()));
}

class ServicesScope extends InheritedWidget {
  const ServicesScope({
    super.key,
    required this.services,
    required super.child,
  });
  final AppServices services;
  static AppServices of(BuildContext c) =>
      c.dependOnInheritedWidgetOfExactType<ServicesScope>()!.services;

  /// The services, or null when there is no scope above (a page pushed without one).
  static AppServices? maybeOf(BuildContext c) =>
      c.dependOnInheritedWidgetOfExactType<ServicesScope>()?.services;
  @override
  bool updateShouldNotify(ServicesScope old) => old.services != services;
}
