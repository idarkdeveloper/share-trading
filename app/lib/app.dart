import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'ask/ask_claude.dart';
import 'data/action_client.dart' show ActionClient;
import 'data/api_client.dart';
import 'data/cache.dart';
import 'data/connection_store.dart';
import 'data/secret_store.dart';
import 'data/services.dart';
import 'approve/pending_store.dart' show MemoryPendingStore;
import 'demo/demo_data.dart';
import 'approve/orders_screen.dart';
import 'home/home_screen.dart';
import 'home/portfolio_screen.dart';
import 'screener/screener_screen.dart';
import 'ideas/ideas_screen.dart';
import 'more/app_lock.dart';
import 'more/app_update.dart';
import 'more/more_screen.dart';
import 'more/settings.dart';
import 'more/watchlist.dart';
import 'more/unpair.dart';
import 'research/research_screen.dart';
import 'outlook/outlook_screen.dart';
import 'replay/replay_screen.dart';
import 'pairing/device_key.dart';
import 'pairing/pair_link.dart';
import 'pairing/pairing_screen.dart';
import 'practice/practice_screen.dart';
import 'search/dictation.dart';
import 'search/search_screen.dart';
import 'shell/app_shell.dart';
import 'shell/section_page.dart';
import 'shell/shell_nav.dart';
import 'stock/stock_screen.dart';
import 'stop/stop_sheet.dart';
import 'theme/glass.dart';
import 'theme/tokens.dart';
import 'watchlist/watchlist_screen.dart';

/// Everything the app needs from the phone, in one place so tests can swap it.
class Platform {
  Platform({
    SecretStore? secrets,
    DeviceKey? key,
    Cache? cache,
    ConnectionStore? connection,
    AppSettings? settings,
    Watchlist? watchlist,
    Authenticator? authenticator,
    Dictation? dictation,
    this.update,
  }) : secrets = secrets ?? AndroidSecretStore(),
       key = key ?? BiometricDeviceKey(),
       cache = cache ?? PrefsCache(),
       connection = connection ?? ConnectionStore(),
       settings = settings ?? AppSettings(),
       watchlist = watchlist ?? Watchlist(),
       authenticator = authenticator ?? PhoneAuthenticator(),
       dictation = dictation ?? PhoneDictation();
  final SecretStore secrets;
  final DeviceKey key;
  final Cache cache;
  final ConnectionStore connection;
  final AppSettings settings;
  final Watchlist watchlist;
  final Authenticator authenticator;
  final Dictation dictation;

  /// Null where there is nothing to update (tests).
  final AppUpdate? update;
}

class ShareTradeApp extends StatefulWidget {
  const ShareTradeApp({super.key, required this.platform});
  final Platform platform;
  @override
  State<ShareTradeApp> createState() => _ShareTradeAppState();
}

class _ShareTradeAppState extends State<ShareTradeApp> {
  final _nav = GlobalKey<NavigatorState>();
  AppServices? _sv;
  Connection? _conn;
  bool _ready = false;
  bool _demo = false; // sample data only: no server, no secret, nothing saved
  int _tab = 0;
  int _section = 0;
  String? _code; // this phone's code for the server
  bool _codeWaiting = false; // it was on the screen when the app was closed
  final _shellKey = GlobalKey();

  Platform get p => widget.platform;

  @override
  void initState() {
    super.initState();
    _boot();
  }

  AppServices _build(Connection c) => AppServices(
    api: ApiClient(api: c.api, actions: c.actions, secret: p.secrets.read),
    cache: p.cache,
    secrets: p.secrets,
    key: p.key,
    settings: p.settings,
    watchlist: p.watchlist,
    update: p.update,
  );

  Future<void> _boot() async {
    await p.settings.load();
    await p.watchlist.load();
    final c = await p.connection.load();
    final secret = await p.secrets.read();
    if (c != null && secret != null && secret.isNotEmpty) {
      _conn = c;
      _sv = _build(c);
      _code = await p.connection.code();
      _codeWaiting = _code != null && await p.connection.codeWaiting();
    }
    if (mounted) setState(() => _ready = true);
    unawaited(p.update?.check());
  }

  void _openStock(String symbol) => _nav.currentState?.push(
    MaterialPageRoute<void>(builder: (_) => StockScreen(symbol: symbol)),
  );

  void _openSearch() => _nav.currentState?.push(
    MaterialPageRoute<void>(
      builder: (_) => SearchScreen(
        onOpenStock: _openStock,
        onGoTo: (i, [section]) => setState(() {
          _tab = i;
          _section = section ?? 0;
        }),
        dictation: p.dictation,
      ),
    ),
  );

  void _openSettings() {
    final sv = _sv!, c = _conn!;
    _nav.currentState?.push(
      MaterialPageRoute<void>(
        // its own services: unpairing takes the app's away while this page is still sliding out
        builder: (_) => ServicesScope(
          services: sv,
          child: MoreScreen(
            deviceName: c.name,
            serverHost: c.api.host,
            onUnpair: _unpair,
            phoneCode: _demo ? null : _code,
          ),
        ),
      ),
    );
  }

  void _startDemo() => setState(() {
    _demo = true;
    _conn = (
      api: Uri.parse('http://100.64.0.1:8788'),
      actions: Uri.parse('http://100.64.0.1:8789'),
      name: 'sample data',
    );
    final demo = demoClient();
    _sv = AppServices(
      api: ApiClient(
        api: _conn!.api,
        actions: _conn!.actions,
        secret: () async => 'demo',
        client: demo,
      ),
      actions: ActionClient(
        actionsServer: _conn!.actions,
        api: ApiClient(
          api: _conn!.api,
          actions: _conn!.actions,
          secret: () async => 'demo',
          client: demo,
        ),
        secret: () async => 'demo',
        client: demo,
        pollEvery: const Duration(milliseconds: 50),
      ),
      cache: MemoryCache(),
      secrets: MemorySecretStore('demo'),
      key: DemoDeviceKey(),
      pending: MemoryPendingStore(),
      settings: p.settings,
      watchlist: p.watchlist,
    );
  });

  Connection _connOf(PairLink link) =>
      (api: link.api, actions: link.server, name: link.name);

  /// Before the code is on the screen, so closing the app then loses nothing.
  Future<void> _saveCode(PairLink link, String fingerprint) async {
    await p.connection.save(_connOf(link));
    await p.connection.saveCode(fingerprint);
    _code = fingerprint;
  }

  Future<void> _codeSeen() async {
    await p.connection.codeSeen();
    if (mounted) setState(() => _codeWaiting = false);
  }

  Future<void> _paired(PairLink link) async {
    final c = _connOf(link);
    await p.connection.save(c);
    await p.connection.codeSeen();
    setState(() {
      _conn = c;
      _sv = _build(c);
    });
  }

  Future<void> _unpair() async {
    final sv = _sv;
    if (sv != null && !_demo) {
      await unpairThisPhone(
        sv,
        p.connection,
      ); // leaving the sample never touches a real pairing
    }
    _nav.currentState?.popUntil((r) => r.isFirst);
    setState(() {
      _sv = null;
      _conn = null;
      _code = null;
      _codeWaiting = false;
      _demo = false;
      _tab = tabHome; // the next pairing opens on Home
      _section = 0;
    });
  }

  Widget _home() {
    final sv = _sv!;
    return ServicesScope(
      services: sv,
      child: AppShell(
        key: _shellKey,
        initialIndex: _tab,
        initialSection: _section,
        onTab: (i, section) => setState(() {
          _tab = i;
          _section = section;
        }),
        onPairAgain: _unpair,
        onSearch: _openSearch,
        onOpenStock: _openStock,
        onSettings: _openSettings,
        pages: [
          HomeScreen(onOpenStock: _openStock),
          SectionPage(
            tab: tabMarkets,
            sections: [
              ('Screener', ScreenerScreen(onOpenStock: _openStock)),
              ('Watchlist', WatchlistScreen(onOpenStock: _openStock)),
              (
                'Holdings news',
                IdeasScreen(onOpenStock: _openStock, part: FeedPart.news),
              ),
            ],
          ),
          PortfolioScreen(onOpenStock: _openStock),
          SectionPage(
            tab: tabIntelligence,
            sections: [
              ('Claude', IdeasScreen(onOpenStock: _openStock)),
              ('Outlook', OutlookScreen(onOpenStock: _openStock)),
              ('Ask', const AskScreen()),
              ('Research', const ResearchScreen()),
              (
                'Smart money',
                IdeasScreen(onOpenStock: _openStock, part: FeedPart.smartMoney),
              ),
              (
                'Track record',
                IdeasScreen(
                  onOpenStock: _openStock,
                  part: FeedPart.trackRecord,
                ),
              ),
            ],
          ),
          SectionPage(
            tab: tabActivity,
            sections: [
              ('Orders', const OrdersScreen()),
              ('Practice', PracticeScreen(onOpenStock: _openStock)),
              ('Paper accounts', PaperAccountsScreen(onOpenStock: _openStock)),
              ('Replays', const ReplayScreen()),
            ],
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: p.settings,
    builder: (context, _) => EffectsScope(
      reduce: p.settings.reduceEffects,
      child: MaterialApp(
        navigatorKey: _nav,
        title: 'NafaNiti',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(),
        // The services go here, above the Navigator, so every screen pushed on top (stock, search, approve, holdings) can
        // find them. Inside `home` they were invisible to pushed routes, which crashed to a grey screen.
        builder: (context, child) {
          final gate = AppLockGate(
            lockMinutes: p.settings.lockMinutes,
            authenticator: p.authenticator,
            stop: _sv == null
                ? null
                : (close) => StopSheet(onClose: close, brief: true),
            child: child!,
          );
          final sv = _sv;
          return sv == null ? gate : ServicesScope(services: sv, child: gate);
        },
        home: !_ready
            ? const AppGround(child: Center(child: CircularProgressIndicator()))
            : _sv == null
            ? AppGround(
                child: Material(
                  type: MaterialType.transparency,
                  child: PairingScreen(
                    secrets: p.secrets,
                    key_: p.key,
                    onPaired: _paired,
                    onCode: _saveCode,
                    onTryDemo: _startDemo,
                    apiFor: (l) => ApiClient(
                      api: l.api,
                      actions: l.server,
                      secret: p.secrets.read,
                    ),
                  ),
                ),
              )
            : _codeWaiting
            ? AppGround(
                child: Material(
                  type: MaterialType.transparency,
                  child: CodeAgainScreen(
                    name: _conn!.name,
                    fingerprint: _code!,
                    onContinue: _codeSeen,
                  ),
                ),
              )
            : _home(),
      ),
    ),
  );
}
