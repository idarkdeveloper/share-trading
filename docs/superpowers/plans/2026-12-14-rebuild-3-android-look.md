# Rebuild Stage 3: Android App, Look Only Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Android app the owner installs on their phone that pairs with the server and shows Home, Ideas, Practice, More, a Stock page and Search, in the chosen look, changing nothing.

> Changed by the owner on 2026-12-15 (was: midnight-blue glass matching the laptop). The laptop is now flat dark teal; the two no longer share tokens. The phone's look is the one in the spec's "The look" (phone table): near-black ground with a static rose glow, frosted cards, rose accent. The values below are starting points: the builder adjusts them until text is at least 4.5 to 1 on its real backdrop and reports the final values.
> Changed again by the owner on 2026-12-15 during the build: glow 0.60 at the top, rose accent `#C0436A`, accent text `#F4A6BC` (was violet `#7C4DFF` / `#B9A2FF`, glow 0.35). Built on branch `claude/android-look`.

**Architecture:** A Flutter app in a new top-level `app/` folder. One `ApiClient` talks to the read routes of stage 2; one `Store` per screen holds the last answer, saves it to disk and exposes a freshness state; screens are plain widgets built from a small set of shared glass widgets. No screen in this stage sends a POST except pairing.

**Tech Stack:** Flutter stable with Dart 3, `flutter test`. Packages are the builder's choice (the spec leaves them open); check each on pub.dev for a current release and Android support before adding it. Expected kinds: HTTP client, secure storage, key-value storage, a chart library, a QR scanner, speech to text, `intl`.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (sections "The look", "The phone app", "Reading"). Mockup: `docs/design/rebuild/phone-chosen-look.jpg` (history: the superseded midnight-blue look; the current look is the owner's second reference, see the note above). Server contract: `docs/superpowers/plans/2026-12-14-rebuild-2-way-in.md`, Task 4 Interfaces.

## Global Constraints

- Android only. Built on the owner's Windows PC. No cloud build service and no account with one. Installed as an APK. No Play Store.
- This stage sends GET requests only, plus one `POST /v1/pair`. There is no stop, approve or reject in this stage, and no code path that could send one.
- The phone never holds Groww keys or tokens and never calls Groww or any address but the two on the pairing link: the owner's server on its Tailscale address, the read service (`api=`, port 8788) and the actions service (`server=`, port 8789), over plain `http` inside the tailnet. There is no `*.ts.net` name and no `tailscale serve` for these two services.
- The device secret is kept only in Android's encrypted storage. It is never logged, never shown after pairing, never put in a crash report.
- Token values are those in the spec's "The look" phone table, as starting points to be adjusted by the contrast test (ground `#0B0A0D`; glow top `rgba(214,128,140,0.60)` fading through `rgba(122,62,92,0.40)` to transparent by about 55% of the screen height, one static gradient, no animation; card `rgba(38,30,38,0.62)`, blur 18, edge `rgba(255,225,232,0.18)`; dense card `rgba(20,16,20,0.86)`; solid fallback `#1B161B`; text `#F6EEF0`; muted `#C9B8BF`; accent rose `#C0436A` with on-accent `#FFFFFF` (4.81:1), action = accent; accent-text `#F4A6BC` for accent-coloured TEXT on cards (the builder must measure it on a card over the glow); profit `#5FE0AC`; loss `#FF9A9A`; warning `#F8C257`; card radius 22). The rule: no text sits directly on the bare glow except the large primary figure in the `text` colour; everything else sits on a card. Kept: the four-item dock (Home, Ideas, Practice, More), every safety and honesty rule, the mode badge sentences from the server, and "Reduce effects" switching the frosted cards to the solid fallback. Sizes: total 38, headings 16, body 14, labels 12. Inter, tabular figures.
- Touch targets at least 44 logical pixels. Every icon-only control has a spoken label.
- Every figure block shows one of the four freshness states in words. A missing value shows "Not available", never 0.
- The mode badge is drawn from `/v1/mode`: its text is the server's `text`, shown unchanged. When the badge is `stopped` the server sends the word `stopped` and its own sentence (the same one the laptop shows, `app_views.STOPPED_TEXT`); the phone shows the word STOPPED as the badge label and the server's sentence beneath it.
- English only.
- A cloud session cannot build or run this app. Every step marked **Owner** is run by the owner on their PC or phone; the worker prepares the exact command and what to look for.

## Review Focus

1. The server unreachable (Tailscale off, server down). Expected: the last saved figures with their time and "Cannot reach the server", never a spinner that does not end, never a blank screen.
2. A saved answer from days ago on first open. Expected: shown at once, marked Stale with its date, then replaced.
3. A response missing a field or holding `null` (a holding with no price). Expected: that row shows "Not available"; the screen still draws.
4. The secret revoked on the server (401 on every call). Expected: one screen saying "This phone is no longer paired" with a button to pair again; saved figures are cleared.
5. Very large values and long names (₹1,00,00,00,000; a 40-character company name). Expected: text shrinks or wraps; nothing is cut off or overlaps.

---

### Task 1: Project, theme and the glass widgets

**Files:**
- Create: `app/` (a new Flutter project, package name `in.sharetrade.app`, Android only), `app/lib/theme/tokens.dart`, `app/lib/theme/glass.dart`, `app/lib/widgets/` (`figure_text.dart`, `freshness_line.dart`, `mode_badge.dart`, `status_pill.dart`, `empty_state.dart`)
- Create: `app/README.md` (how to build and install on Windows), `app/.gitignore`
- Test: `app/test/theme_test.dart`, `app/test/widgets_test.dart`
- Modify: `.gitignore` (Flutter build folders), `.github/workflows/ci.yml` (a job that runs `flutter analyze` and `flutter test` in `app/`)

**Interfaces:**
- Produces: `class Tokens` with `static const Color ground, glowTop, glowMid, glass, glassDense, edge, text, muted, accent, accentText, onAccent, action (= accent), profit, loss, warning, solid` and `static const double blur = 18, radius = 22`; `ThemeData buildTheme()`.
- Produces: `class Glass extends StatelessWidget { const Glass({required Widget child, bool dense = false, EdgeInsets padding}) }`. It draws a solid `Tokens.solid` panel when `MediaQuery.highContrast` is on or the app setting `reduceEffects` is true, and a blurred panel otherwise.
- Produces: `String formatInr(num? v)` (`₹12,48,300`, `₹421.10`, `Not available` for null or non-finite); `({String text, Tone tone}) formatSigned(num? v, {bool percent = false})` with `enum Tone { profit, loss, flat, none }` (`▲ +₹8,420`, `▼ −₹1,150`, `▲ +0.68%`); `String formatIst(DateTime? t, DateTime now)` (`13:42 IST`, `12 Dec, 15:35 IST`, `time not known`).
- Produces: `enum Freshness { fresh, stale, unavailable, unknown }`; `FreshnessLine({required Freshness state, DateTime? asOf, String? why})` with the exact words `Fresh · as of <time>`, `Stale · from <time> · <why>`, `Unavailable · <why>`, `Time not verified`.
- Produces: `ModeBadge({required String badge, required String text})`: `auto` and `stopped` use `Tokens.loss`, others `Tokens.warning`. For every badge except `stopped` the label is `text`; for `stopped` the label is the word STOPPED and `text` (the server's sentence) is shown beneath it.

- [ ] **Step 1: Owner: create the project**

Run on the PC, in the repository root: `flutter create --platforms=android --org in.sharetrade --project-name app app`
Expected: an `app/` folder; `flutter doctor` shows Flutter and the Android toolchain with no errors.

- [ ] **Step 2: Write the failing tests**

```dart
test('token values match the design', () {
  // the starting values; if the contrast test below needs different ones, change both and report the final values
  expect(Tokens.ground, const Color(0xFF0B0A0D));
  expect(Tokens.action, const Color(0xFFC0436A));
  expect(Tokens.accentText, const Color(0xFFF4A6BC));
  expect(Tokens.loss, const Color(0xFFFF9A9A));
  expect(Tokens.glass, const Color.fromRGBO(38, 30, 38, 0.62));
  expect(Tokens.glassDense, const Color.fromRGBO(20, 16, 20, 0.86));
  expect(Tokens.solid, const Color(0xFF1B161B));
});
test('text is readable on the cards over the brightest part of the glow, and on the white-on-rose action', () {
  // composite the brightest glow colour over the ground, the card over that, contrast >= 4.5 (the builder adjusts the values until this holds)
  for (final light in [Tokens.glowTop, Tokens.glowMid]) {
    final bare = Color.alphaBlend(light, Tokens.ground);
    // the large primary figure is the only text allowed on the bare glow, and only in the text colour
    expect(contrast(Tokens.text, bare), greaterThanOrEqualTo(4.5));
    // everything else sits on a card, including accent-coloured text
    for (final surface in [Color.alphaBlend(Tokens.glass, bare), Color.alphaBlend(Tokens.glassDense, bare)]) {
      for (final ink in [Tokens.text, Tokens.muted, Tokens.accentText, Tokens.profit, Tokens.loss, Tokens.warning]) {
        expect(contrast(ink, surface), greaterThanOrEqualTo(4.5));
      }
    }
  }
  expect(contrast(Tokens.onAccent, Tokens.accent), greaterThanOrEqualTo(4.5));
});
test('formatInr', () {
  expect(formatInr(1248300), '₹12,48,300');
  expect(formatInr(421.1), '₹421.10');
  expect(formatInr(10000000000), '₹10,00,00,00,000');
  for (final v in [null, double.nan, double.infinity]) { expect(formatInr(v), 'Not available'); }
});
test('formatSigned', () {
  expect(formatSigned(8420).text, '▲ +₹8,420');
  expect(formatSigned(-1150), (text: '▼ −₹1,150', tone: Tone.loss));
  expect(formatSigned(0.0068, percent: true).text, '▲ +0.68%');
  expect(formatSigned(0).tone, Tone.flat);
  expect(formatSigned(null), (text: 'Not available', tone: Tone.none));
});
testWidgets('freshness words', (t) async {
  await t.pumpWidget(wrap(const FreshnessLine(state: Freshness.unavailable, why: 'Cannot reach the server')));
  expect(find.text('Unavailable · Cannot reach the server'), findsOneWidget);
  await t.pumpWidget(wrap(const FreshnessLine(state: Freshness.unknown)));
  expect(find.text('Time not verified'), findsOneWidget);
});
testWidgets('glass turns solid when effects are reduced', (t) async {
  await t.pumpWidget(wrap(const Glass(child: Text('x')), reduceEffects: true));
  expect(find.byType(BackdropFilter), findsNothing);
});
testWidgets('mode badge tones', (t) async { /* auto and stopped -> Tokens.loss; approve -> Tokens.warning */ });
testWidgets('stopped shows the word STOPPED and the server sentence beneath it', (t) async { /* badge 'stopped', text 'All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this.' */ });
```

- [ ] **Step 3: Owner: run them and see them fail**

Run: `cd app && flutter test`
Expected: FAIL, the files do not exist.

- [ ] **Step 4: Implement the theme, formatters and widgets**

The ground is one `DecoratedBox` at the app root with three radial gradients in the positions the spec gives; it does not animate. Bundle Inter from `trading_agent/ui/fonts/` (copy the two files into `app/assets/fonts/`, with the licence file).

- [ ] **Step 5: Owner: run the tests and the analyzer**

Run: `cd app && flutter analyze && flutter test`
Expected: no issues; all pass.

- [ ] **Step 6: Commit**

```bash
git add app .gitignore .github/workflows/ci.yml
git commit -m "phone app: project, the look as tokens and glass widgets"
```

### Task 2: The API client, saved answers and freshness

**Files:**
- Create: `app/lib/data/api_client.dart`, `app/lib/data/secret_store.dart`, `app/lib/data/cache.dart`, `app/lib/data/view_store.dart`
- Test: `app/test/api_client_test.dart`, `app/test/view_store_test.dart`

**Interfaces:**
- Produces: `sealed class ApiResult<T>` with `Ok(T value)`, `NotStored()` (the stock 404 with `lookup: true`), `NoDataYet()` (503), `Unpaired()` (401), `Busy()` (429), `Unreachable(String why)`.
- Produces: `class ApiClient { ApiClient({required Uri api, required Uri actions, required Future<String?> Function() secret, http.Client? client}); Future<ApiResult<Map<String, dynamic>>> get(String path, {Map<String, String>? query}); Future<ApiResult<Map<String, dynamic>>> pair(String pubkeyB64); }`. `get` goes to the read address (`api`, port 8788) and refuses any path not starting with `/v1/`; `pair` is a POST to the actions address (`actions`, port 8789). Timeout 10 seconds. It never follows a redirect to another host.
- Produces: `abstract class SecretStore { Future<String?> read(); Future<void> write(String secret); Future<void> clear(); }` with an Android encrypted implementation and an in-memory fake for tests.
- Produces: `class Cache { Future<void> put(String key, Map<String, dynamic> json); Future<Map<String, dynamic>?> get(String key); Future<void> clearAll(); }`.
- Produces: `class ViewState { final Map<String, dynamic>? data; final Freshness freshness; final DateTime? asOf; final String? why; final bool loading; }` and `class ViewStore extends ChangeNotifier { ViewStore({required String path, required ApiClient api, required Cache cache, Duration staleAfter, DateTime Function() now}); ViewState get state; Future<void> load(); Future<void> refresh(); }`.
- Freshness rules: data from the server with `stale != true` and `age_s` under `staleAfter` (default 15 minutes; the portfolio uses the server's own `stale` flag) is `fresh`; older or flagged is `stale` with why `"figures are old"`, or `"Market closed: figures from the close"` when `market_closed` is true, or `"stopped"` when the mode is stopped; a failed request with saved data is `stale` with why `"Cannot reach the server"`; a failed request with none is `unavailable`; data with no parsable `as_of` is `unknown`.

- [ ] **Step 1: Write the failing tests** with a fake HTTP client

```dart
test('sends the secret as a bearer token and maps statuses', () async { /* 200 -> Ok, 401 -> Unpaired, 429 -> Busy, 503 -> NoDataYet, 404 with lookup -> NotStored, socket error -> Unreachable */ });
test('refuses a path outside /v1 and never calls the network', () async { /* '/api/order', 'https://evil.example/v1/x', '../v1/x' */ });
test('opens on the saved answer, then replaces it', () async {
  // cache holds yesterday's portfolio; the server answers after a delay
  // state 1: data from cache, freshness stale; state 2: data from server, freshness fresh
});
test('server unreachable with a saved answer is stale with the reason', () async { /* why == 'Cannot reach the server' */ });
test('server unreachable with nothing saved is unavailable', () async {});
test('an answer with no as_of is unknown, never fresh', () async {});
test('market closed is said in words', () async { /* why == 'Market closed: figures from the close' */ });
test('unpaired clears the cache', () async {});
```

- [ ] **Step 2: Owner: run and see them fail.** `cd app && flutter test test/api_client_test.dart test/view_store_test.dart`

- [ ] **Step 3: Implement the four files.**

- [ ] **Step 4: Owner: run and see them pass.** Same command; then `flutter analyze`.

- [ ] **Step 5: Commit**

```bash
git add app/lib/data app/test
git commit -m "phone app: API client, saved answers and the four freshness states"
```

### Task 3: Pairing

**Files:**
- Create: `app/lib/pairing/pairing_screen.dart`, `app/lib/pairing/pair_link.dart`, `app/lib/pairing/device_key.dart`
- Create: `app/android/app/src/main/kotlin/in/sharetrade/app/DeviceKeyPlugin.kt` (if no maintained package gives a biometric-bound P-256 key with DER signatures and SPKI export)
- Test: `app/test/pair_link_test.dart`, `app/test/pairing_screen_test.dart`

**Interfaces:**
- Produces: `({Uri server, Uri api, String name, String secret})? parsePairLink(String text)` for `idev25://pair?name=…&secret=…&server=…&api=…` (`server` is the actions service, port 8789; `api` is the read service, port 8788); null unless the scheme and host match, BOTH `server` and `api` are present and are `http://<address>:<port>` where the address is a literal inside 100.64.0.0/10 or fd7a:115c:a1e0::/48 (the server's Tailscale address; WireGuard encrypts the tailnet, so plain `http` is fine there) and nothing else (no `https`, no names), the secret is 20 to 128 URL-safe characters and the name is 1 to 40 characters (the rule the server's `app-device add` enforces).
- Produces: `abstract class DeviceKey { Future<String> createAndExportPublicKey(); Future<bool> exists(); Future<String> sign(List<int> message); Future<void> delete(); }`. The Android implementation makes an EC P-256 key in the Android Keystore with user authentication required for every use and strong biometrics only; the public key is exported as base64 of DER SubjectPublicKeyInfo; `sign` returns base64 of a DER ECDSA SHA-256 signature. A fake for tests.
- Cleartext rule: the app's HTTP client allows plain `http` ONLY to an address inside 100.64.0.0/10 or fd7a:115c:a1e0::/48, checked in code before every request (not only at pairing); any other `http` host is refused before anything is sent.
- Fingerprint rule (the owner's only protection against a taken-over server showing a false code): the app computes the fingerprint ITSELF, locally: SHA-256 over the DER SubjectPublicKeyInfo bytes of its own public key, the first 16 hex characters, in groups of four (the same rule as the server's `app_keys.fingerprint`). The pairing screen shows ONLY that value. It compares it with the `fingerprint` in the pair result; if they differ it shows a blocking red warning: "This server registered a different key. Do not confirm. Revoke this phone on the server." and no code is offered for typing.
- Screen flow: scan (or paste) → show the server and device name and ask "Pair this phone?" → save the secret → create the key → `POST /v1/pair` → poll `/v1/requests/<id>` up to 15 seconds → show the locally computed fingerprint (after checking it against the result's) with "Type this code on the server: `app-device confirm <name> <code>`. Type the code shown HERE, never one copied from the server. Until you do, this phone can look and stop but cannot approve." → Home. If the device has no fingerprint sensor enrolled: pair without a key and say "This phone can look and stop, but cannot approve orders until a fingerprint is set up."

- [ ] **Step 1: Write the failing tests**

```dart
test('parsePairLink accepts the server command output', () {
  final p = parsePairLink('idev25://pair?name=pixel&secret=${'a' * 43}&server=http%3A%2F%2F100.101.102.103%3A8789&api=http%3A%2F%2F100.101.102.103%3A8788')!;
  expect(p.name, 'pixel'); expect(p.server.host, '100.101.102.103'); expect(p.server.port, 8789);
  expect(p.api.host, '100.101.102.103'); expect(p.api.port, 8788);
});
test('parsePairLink refuses anything else', () {
  const ok = 'server=http://100.101.102.103:8789&api=http://100.101.102.103:8788';
  for (final bad in ['', 'https://evil.example', 'idev25://pair?name=p&secret=short&$ok',
      'idev25://pair?name=p&secret=${'a' * 43}&server=http://a.ts.net&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=${'a' * 43}&server=http://evil.example&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=${'a' * 43}&server=http://203.0.113.8:8789&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=${'a' * 43}&server=http://198.51.100.1:8789&api=http://100.101.102.103:8788',
      'idev25://pair?name=p&secret=${'a' * 43}&server=https://a.ts.net&api=http://100.101.102.103:8788',
      // the link must carry BOTH addresses, and both must be inside the tailnet
      'idev25://pair?name=p&secret=${'a' * 43}&server=http://100.101.102.103:8789',
      'idev25://pair?name=p&secret=${'a' * 43}&server=http://100.101.102.103:8789&api=http://203.0.113.8:8788',
      'idev25://pair?name=p&secret=${'a' * 43}&server=http://100.101.102.103:8789&api=https://a.ts.net',
      'idev25://pair?name=${'n' * 41}&secret=${'a' * 43}&$ok',
      'idev25://approve?name=p', 'idev25://pair?secret=${'a' * 43}&$ok']) {
    expect(parsePairLink(bad), isNull, reason: bad);
  }
});
test('the fingerprint is computed locally from known DER bytes', () {
  // vector made with the server's app_keys.fingerprint (a throwaway key, private half discarded)
  const der = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPm2lzKnhg/uvIKZRylw1SXqxOXvYcKVZMEcLo8irPsEIgzBHML+UA4cfee5sqgmNzOUnUWzS5LX7rZdq7A0SVg==';   // base64 of the DER SubjectPublicKeyInfo
  expect(fingerprintOf(base64Decode(der)), 'af59 77fa c67a f50a');
});
testWidgets('a pair result whose fingerprint differs shows the blocking red warning and offers no code', (t) async {
  // expects the text: This server registered a different key. Do not confirm. Revoke this phone on the server.
});
testWidgets('pairing saves the secret, sends the public key and shows the locally computed fingerprint', (t) async {});
testWidgets('no fingerprint enrolled: pairs for looking and says approving is off', (t) async {});
testWidgets('the pair request refused: the secret is cleared and the reason is shown', (t) async {});
testWidgets('the secret is never shown on screen', (t) async {});
```

- [ ] **Step 2: Owner: run and see them fail.**

- [ ] **Step 3: Implement.** For the key, first look for a maintained package that meets the `DeviceKey` contract exactly; if none does, write the small Kotlin plugin with `KeyGenParameterSpec` (`setUserAuthenticationRequired(true)`, `AUTH_BIOMETRIC_STRONG`, `setInvalidatedByBiometricEnrollment(true)`, `StrongBox` when available) and `BiometricPrompt` with a `CryptoObject`.

- [ ] **Step 4: Owner: run the tests, then pair a real phone against the server in dry run.**

Run: `flutter test`, then `flutter run` with the phone on USB, then on the server `python -m trading_agent app-device add pixel --server http://100.101.102.103:8789` (your own `tailscale ip -4`; the code also carries the read address, the same address on port 8788) and scan the code.
Expected: the fingerprint on the phone equals the one `app-device list` prints, which says "(NOT confirmed: cannot approve)" until `app-device confirm pixel <code>` is run on the server.

- [ ] **Step 5: Commit**

```bash
git add app
git commit -m "phone app: pairing with a fingerprint-protected key"
```

### Task 4: The shell, the floating dock and Home

**Files:**
- Create: `app/lib/shell/app_shell.dart`, `app/lib/shell/floating_dock.dart`, `app/lib/shell/top_bar.dart`, `app/lib/home/home_screen.dart`, `app/lib/home/holding_card.dart`, `app/lib/home/idea_row.dart`, `app/lib/widgets/sparkline.dart`
- Test: `app/test/shell_test.dart`, `app/test/home_screen_test.dart`

**Interfaces:**
- Consumes: `ViewStore` for `/v1/mode`, `/v1/portfolio`, `/v1/offers`, `/v1/ideas`.
- Produces: `FloatingDock({required int index, required ValueChanged<int> onSelect, int ideasCount = 0})` with four items in order Home, Ideas, Practice, More; the active one shows its name; the others are icons with `Semantics` labels; the Ideas icon shows `ideasCount` when above zero.
- Produces: `TopBar({required String badge, required String modeText, VoidCallback? onSearch, VoidCallback? onStop})`. In this stage `onStop` is null and the Stop control is not drawn (it arrives in stage 4); nothing in this stage can send a stop.
- Home, top to bottom: mode badge; "Total value · Groww" with the freshness line; the total (38 px) with today's change beside it; returns and today's change in words; the waiting-order banner when `/v1/offers` has an open offer (in this stage it opens a page saying "Approving from the phone arrives in the next update. Use Telegram for now."); "Holdings" as two-up cards with "View all N"; "Claude recommends" rows with a small trend line.

- [ ] **Step 1: Write the failing tests** with fake stores

```dart
testWidgets('dock has four destinations with spoken labels and no Approve item', (t) async {});
testWidgets('home shows the total, change and freshness from the feed', (t) async {});
testWidgets('home with no feed yet says so and still draws', (t) async { /* NoDataYet -> "No figures yet. The server writes them in market hours." */ });
testWidgets('a holding with no price shows Not available', (t) async {});
testWidgets('the banner appears only while an offer is open', (t) async {});
testWidgets('a 40-character name and a ₹10,00,00,00,000 total do not overflow at 360 wide', (t) async { /* pump at 360x800; expect(tester.takeException(), isNull) */ });
testWidgets('pull to refresh reloads every store on the screen', (t) async {});
testWidgets('there is no Stop control in this stage', (t) async { expect(find.text('Stop'), findsNothing); });
```

- [ ] **Step 2: Owner: run and see them fail.**

- [ ] **Step 3: Implement.** Any widget golden images are taken only after the final token values are settled by the contrast test. One blurred layer at most over another: the dock is glass, cards are glass, nothing glass sits inside a card.

- [ ] **Step 4: Owner: run the tests, then look at Home on the phone beside the new reference (the old `docs/design/rebuild/phone-chosen-look.jpg` shows the superseded midnight-blue look and stays as history).**

Expected: the same structure as the owner's second reference (Vaulta AI, rose glow, frosted cards, rose accent; `phone-chosen-look.jpg` is the superseded midnight-blue look, kept as history); scrolling is smooth with the blur on. If it stutters, turn on "Reduce effects" in More (Task 6) and say so in the report.

- [ ] **Step 5: Commit**

```bash
git add app
git commit -m "phone app: shell with the floating dock, and Home"
```

### Task 5: Ideas, Practice and the Stock page

**Files:**
- Create: `app/lib/ideas/ideas_screen.dart`, `app/lib/ideas/recommendation_card.dart`, `app/lib/practice/practice_screen.dart`, `app/lib/stock/stock_screen.dart`, `app/lib/stock/price_chart.dart`
- Test: `app/test/ideas_screen_test.dart`, `app/test/practice_screen_test.dart`, `app/test/stock_screen_test.dart`

**Interfaces:**
- Consumes: `/v1/ideas`, `/v1/practice`, `/v1/stock?symbol=`, `ApiResult.NotStored`.
- Ideas: one feed with a filter row (All, Claude, Deals, Insiders, Funds). A recommendation card shows five labelled lines in this order: `Claude's call`, `Confidence` (`Not supplied` unless the server sends one), `Buy filters`, `Permission`, `Order`. A deal row carries the words "Disclosed deal: an input, not a recommendation".
- Practice: every block is headed "Practice money". No figure from here is ever added to a Groww figure.
- Stock: price with its time, range buttons 1D, 1W, 1M, 1Y, Max (a range the file does not hold is disabled, not hidden), chart, "You hold", "Claude says", deals for the share. A share not stored shows "Fetching this share…" and, in this stage, "Open it on the dashboard for now" (look-up by request arrives in stage 4, since it needs a POST).

- [ ] **Step 1: Write the failing tests**

```dart
testWidgets('recommendation card keeps the five ideas apart and in order', (t) async {});
testWidgets('confidence is Not supplied unless the server sends one', (t) async {});
testWidgets('a deal is labelled as an input, not a recommendation', (t) async {});
testWidgets('the filter row filters and remembers the choice', (t) async {});
testWidgets('practice blocks all say Practice money', (t) async {});
testWidgets('a range with no candles is disabled', (t) async {});
testWidgets('an empty candle list draws "No price history" and no chart', (t) async {});
testWidgets('a share that is not stored says so and offers no order', (t) async {});
testWidgets('the stock page has no buy or sell control', (t) async { for (final w in ['Buy', 'Sell']) { expect(find.textContaining(w), findsNothing); } });
```

- [ ] **Step 2: Owner: run and see them fail.**

- [ ] **Step 3: Implement.** Before mapping fields, read the stage 2 view files produced by a real `app-bridge` run in dry mode and write the field names you found at the top of each screen's test file as a fixture.

- [ ] **Step 4: Owner: run and see them pass.**

- [ ] **Step 5: Commit**

```bash
git add app
git commit -m "phone app: Ideas, Practice and the Stock page"
```

### Task 6: More, Search and ask, and the installable build

**Files:**
- Create: `app/lib/more/more_screen.dart`, `app/lib/more/settings.dart`, `app/lib/search/search_screen.dart`, `app/lib/search/commands.dart`
- Test: `app/test/more_screen_test.dart`, `app/test/commands_test.dart`, `app/test/search_screen_test.dart`
- Create: `docs/design/rebuild/phone-checklist.md`

**Interfaces:**
- Consumes: `/v1/system`, `/v1/search?q=`, `/v1/mode`.
- Produces: `sealed class Command` with `ShowShare(String query)`, `ShowNews()`, `ShowPortfolio()`, `ShowCash()`, `ShowPractice()`, `Refused(String why)`, `Unknown()`; `Command parseCommand(String text)`.
- Command rules: text containing any of `buy`, `sell`, `order`, `approve`, `place`, `stop`, `halt`, `cancel`, `change`, `set` as a whole word is `Refused("This app cannot do that from a command.")`, checked first. `portfolio` or `holdings` → `ShowPortfolio`; `cash` or `balance` → `ShowCash`; `news` → `ShowNews`; `practice` or `paper` → `ShowPractice`; `show <words>`, `open <words>` or a bare word or symbol → `ShowShare`. Empty text → `Unknown`.
- More: data health with failing sources first; Groww login count; order history; the kill-switch state in words (no control in this stage); settings `Reduce effects` (bool, default off) and `Lock after` (1, 5 or 15 minutes; the app asks for the fingerprint or screen lock when reopened after that long); the paired server and device name; "Unpair this phone".
- Search: results as you type (debounced 300 ms, at least 2 characters); a microphone button that turns speech into text on the phone and puts it in the box; the text goes through `parseCommand`.

- [ ] **Step 1: Write the failing tests**

```dart
test('commands that would change something are refused first', () {
  for (final s in ['buy ITC', 'please sell infy', 'place order', 'approve it', 'STOP everything', 'set stop loss', 'show me how to buy ITC']) {
    expect(parseCommand(s), isA<Refused>(), reason: s);
  }
});
test('read commands', () {
  expect(parseCommand('show portfolio'), isA<ShowPortfolio>());
  expect(parseCommand('cash'), isA<ShowCash>());
  expect(parseCommand('latest news'), isA<ShowNews>());
  expect(parseCommand('practice accounts'), isA<ShowPractice>());
  expect((parseCommand('show tata steel') as ShowShare).query, 'tata steel');
  expect((parseCommand('ITC') as ShowShare).query, 'ITC');
  expect(parseCommand('   '), isA<Unknown>());
});
testWidgets('failing sources are listed first', (t) async {});
testWidgets('Reduce effects removes every blur in the app', (t) async {});
testWidgets('unpair clears the secret, the key and the saved answers after a confirm', (t) async {});
testWidgets('search waits for two characters and shows matches', (t) async {});
testWidgets('a refused command shows the fixed sentence and opens nothing', (t) async {});
```

- [ ] **Step 2: Owner: run and see them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Write `docs/design/rebuild/phone-checklist.md`**

A numbered list the owner ticks on the real phone: cold open shows saved figures in under a second; aeroplane mode shows "Cannot reach the server" with the saved figures; each of the four dock screens at the phone's own font size and at the largest; TalkBack reads every dock item and the total; rotate once; a 10-minute idle then reopen asks for the lock; Reduce effects on and off; after `app-device revoke` on the server the app says it is no longer paired.

- [ ] **Step 5: Owner: build and install**

Run: `cd app && flutter analyze && flutter test && flutter build apk --release`
Expected: `app/build/app/outputs/flutter-apk/app-release.apk`. Install it, run the checklist, and send back the ticked list with a screenshot of each dock screen.

- [ ] **Step 6: Commit**

```bash
git add app docs/design/rebuild/phone-checklist.md
git commit -m "phone app: More, Search and ask, and the owner's phone checklist"
```
