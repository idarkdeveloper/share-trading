# Rebuild Stage 4: Android App, Stop and Approve Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone can stop all trading, and can review, place and reject an order the agent has offered, with a fingerprint; the Telegram alert opens the app on that offer.

**Architecture:** One `ActionClient` sends the six POST kinds of stage 2 and polls for each result. Each action is a small state machine with named states, tested without a phone. The Approve screen never decides anything: it shows the bridge's review and sends a signed request; the engine re-checks everything.

**Tech Stack:** As stage 3. The fingerprint-protected key and `DeviceKey` come from stage 3, Task 3.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (sections "Approve, step by step", "Stop", "Modes", "Who is allowed"). Server contract: `docs/superpowers/plans/2026-12-14-rebuild-2-way-in.md`, Tasks 2 and 5 Interfaces (routes, result bodies and the fixed refusal sentences).

## Global Constraints

- Everything in stage 3's Global Constraints.
- The app sends an approve request at most once per review code. It never resends an approval, on a timeout, an error, a retry button or an app restart.
- "Place real order" is enabled only when the review's `ok` is true, a `code` is present, the offer has not expired and the mode badge is `approve` or `dry`.
- In `dry` mode the button reads "Place practice order" and the screen says "Dry run: this goes to the practice account."
- The signed message is exactly `idev25-approve|v2|<offer id>|<code>|<at>|<mode>|<side>|<symbol>|<qty>` in UTF-8, where `<at>` is the phone's UTC time in ISO seconds with a `Z`, `<mode>` is `dry` or `live`, `<side>` is `buy` or `sell` (lower case), `<symbol>` is the share code as the offer has it and `<qty>` is the whole-number quantity in decimal. The four last values are taken from the review answer's `sign` block (`{"mode","side","symbol","qty"}`, which the server read from the offer book at that moment), never from the offers list. **The approval screen must display those four values next to what the offers list said, and the app refuses to sign (no fingerprint prompt) if they disagree**: this is what stops a taken-over read service from showing one order and having another signed. The server rebuilds the same message from its own offer book when it verifies, and refuses with "Review this order again." if the order changed after the review. A review with no `sign` block has no `code`.
- Pairing safety (stage 3, restated because approving depends on it): the app shows only the fingerprint it computed itself from its own public key (SHA-256 of the DER SubjectPublicKeyInfo bytes, first 16 hex characters in groups of four) and refuses to offer it if the server's pair result differs (red warning "This server registered a different key. Do not confirm. Revoke this phone on the server."). Test vector: DER (base64) `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPm2lzKnhg/uvIKZRylw1SXqxOXvYcKVZMEcLo8irPsEIgzBHML+UA4cfee5sqgmNzOUnUWzS5LX7rZdq7A0SVg==` gives `af59 77fa c67a f50a`.
- Stop needs a two-second hold and no fingerprint. Reject needs one confirm and no fingerprint. Neither is ever blocked by a missing key.
- The app cannot release the kill switch. After a stop it says: "Starting again is done on the server."
- An unknown outcome is shown as unknown and checked by reading `/v1/offers`; it is never shown as failed or as placed.
- Real orders stay off on the server until the owner has used this in dry run for at least a week and switches them on by the existing Enable step.

## Review Focus

1. No answer to an approve within 15 seconds. Expected: "Unknown: checking", then the app reads `/v1/offers` every 5 seconds for 3 minutes and shows what the offer became; no second approve is sent.
2. The app killed between sending approve and the answer. Expected: on reopening, the offer's state is read from `/v1/offers`; the stored code is discarded; no approve is sent.
3. The fingerprint prompt cancelled, or failed three times. Expected: nothing is sent; the screen returns to the review with the code still valid until it expires.
4. The offer expiring while the Approve screen is open. Expected: the button disables at zero, the screen says "This offer has expired", and no request is sent.
5. A double tap on "Place real order" or on the hold-to-stop. Expected: one request.

---

### Task 1: The action client

**Files:**
- Create: `app/lib/data/action_client.dart`
- Test: `app/test/action_client_test.dart`

**Interfaces:**
- Consumes: `ApiClient`, `SecretStore`, `DeviceKey` from stage 3.
- Produces: `sealed class ActionResult` with `Done(Map<String, dynamic> body)`, `RefusedByServer(String sentence)`, `NoAnswer(String requestId)`, `Unpaired()`, `ServerBusy()`, `CannotReach(String why)`.
- Produces: `class ActionClient { ActionClient({required Uri actionsServer, required ApiClient api, required Future<String?> Function() secret, http.Client? client, Duration pollEvery = const Duration(milliseconds: 500), Duration giveUpAfter = const Duration(seconds: 15)}); Future<ActionResult> send(String kind, Map<String, Object?> body); }`. `kind` must be one of `stop`, `review`, `approve`, `reject`, `pair`, `lookup`; anything else throws `ArgumentError` before any request. `send` posts once, then polls `/v1/requests/<id>` until a body arrives or `giveUpAfter` passes. A body with `ok: false` is `RefusedByServer(body['refused'])`. A POST that fails before any response is `CannotReach`; a POST that was sent but whose response was lost is `NoAnswer('')`.

- [ ] **Step 1: Write the failing tests** with a fake HTTP client and a fake clock

```dart
test('posts once and returns the result body', () async {});
test('a refusal carries the server sentence unchanged', () async {});
test('no result in 15 seconds is NoAnswer with the request id, and the POST was sent exactly once', () async {});
test('a lost response is NoAnswer, never retried', () async { /* the fake throws after accepting the request; postCount == 1 */ });
test('an unknown kind throws before any request', () { expect(() => client.send('release', {}), throwsArgumentError); });
test('401 is Unpaired, 429 is ServerBusy, 503 is CannotReach with the server sentence', () async {});
```

- [ ] **Step 2: Owner: run and see them fail.** `cd app && flutter test test/action_client_test.dart`

- [ ] **Step 3: Implement `action_client.dart`.**

- [ ] **Step 4: Owner: run and see them pass.**

- [ ] **Step 5: Commit**

```bash
git add app/lib/data/action_client.dart app/test/action_client_test.dart
git commit -m "phone app: the action client (one POST, then wait for the result)"
```

### Task 2: Stop

**Files:**
- Create: `app/lib/stop/stop_sheet.dart`, `app/lib/stop/hold_button.dart`, `app/lib/stop/stop_controller.dart`
- Modify: `app/lib/shell/top_bar.dart` (the Stop control is now drawn on every screen), `app/lib/shell/app_shell.dart`
- Test: `app/test/stop_test.dart`

**Interfaces:**
- Consumes: `ActionClient.send('stop', {'cancel_gtt': bool})`, the `/v1/mode` store.
- Produces: `enum StopState { idle, sending, stopped, unknown, failed }`; `class StopController extends ChangeNotifier { StopState state; String? message; Future<void> stop({required bool cancelGtt}); }`.
- Produces: `HoldButton({required Duration hold, required VoidCallback onHeld, required String label})`: fills while held; releasing early cancels; fires once.
- The sheet's words, exactly: title "Stop all trading"; lines "The agent stops watching and placing orders.", "Open orders the agent placed at Groww are cancelled.", "The saved Groww login is deleted.", "You get an alert.", "Starting again is done on the server."; a switch "Also cancel stop-loss orders at Groww", off; the button "Hold for 2 seconds to stop".
- After a stop: the mode store is refreshed at once; every screen's badge label reads STOPPED with the server's own sentence beneath it (the server sends the badge `stopped` and `app_views.STOPPED_TEXT`; the phone does not word it itself); the sheet shows the server's summary.

- [ ] **Step 1: Write the failing tests**

```dart
testWidgets('releasing before two seconds sends nothing', (t) async {});
testWidgets('holding two seconds sends one stop with cancel_gtt false by default', (t) async {});
testWidgets('holding longer or tapping again while sending still sends one', (t) async {});
testWidgets('the switch sends cancel_gtt true', (t) async {});
testWidgets('stop needs no fingerprint and works with no device key', (t) async {});
testWidgets('no answer shows "Unknown: checking" and reads the mode until it says stopped or 60 seconds pass', (t) async {});
testWidgets('cannot reach the server says so and says to use Telegram /halt', (t) async {});
testWidgets('the Stop control is on Home, Ideas, Practice, More, Stock and Approve', (t) async {});
testWidgets('already stopped: the sheet says so and the hold still works', (t) async {});
```

- [ ] **Step 2: Owner: run and see them fail.**

- [ ] **Step 3: Implement.** The Stop control sits on dense glass so its text meets the contrast rule on the bare ground.

- [ ] **Step 4: Owner: run and see them pass; then try it once against the server in dry run and release with `kill-switch --release` on the server.**

- [ ] **Step 5: Commit**

```bash
git add app
git commit -m "phone app: stop all trading with a two-second hold"
```

### Task 3: Review, approve and reject

**Files:**
- Create: `app/lib/approve/approve_controller.dart`, `app/lib/approve/approve_screen.dart`, `app/lib/approve/order_result_screen.dart`, `app/lib/approve/pending_store.dart`
- Modify: `app/lib/home/home_screen.dart` (the banner opens the Approve screen), `app/lib/stock/stock_screen.dart` (the "Review the waiting order" button; look-up of a share that is not stored through `ActionClient.send('lookup', …)`)
- Test: `app/test/approve_controller_test.dart`, `app/test/approve_screen_test.dart`

**Interfaces:**
- Consumes: `ActionClient`, `DeviceKey.sign`, the `/v1/offers` and `/v1/mode` stores.
- Produces: `enum ApproveState { loading, ready, blocked, expired, signing, sending, placed, refused, unknown, rejected, cannotApprove }`.
- Produces: `class ApproveController extends ChangeNotifier { ApproveController({required String offerId, required ActionClient actions, required DeviceKey key, required ViewStore offers, required ViewStore mode, required PendingStore pending, DateTime Function() now}); ApproveState state; Map<String, dynamic>? review; String? message; Duration? timeLeft; Future<void> load(); Future<void> approve(); Future<void> reject(); Future<void> checkStatus(); }`.
- Produces: `class PendingStore { Future<void> markSent(String offerId, String requestId); Future<String?> sentRequestFor(String offerId); Future<void> clear(String offerId); }` (survives an app restart).
- State rules: `load` sends `review`; `ok: true` with a `code` → `ready`; `ok: false` → `blocked` (the failed checks are listed with their text); no `code` in the review → `cannotApprove`, showing the review's `cannot_approve` sentence when there is one ("Confirm this phone on the server: app-device confirm <name> <the code on this screen>"; the owner has not confirmed this phone's key yet), else "This phone cannot approve yet. Pair it on the server."; past `expires_at` → `expired`. `approve` is allowed only from `ready`: it calls `key.sign(utf8('idev25-approve|v2|<offer>|<code>|<at>|<mode>|<side>|<symbol>|<qty>'))` with the four order values from the review's `sign` block (`ready` is entered only if they equal the offers list's own mode, side, symbol and quantity; otherwise `cannotApprove` with "The order does not match what the offers list showed. Nothing was signed."); a cancelled prompt returns to `ready`; then `pending.markSent`, then one `send('approve', …)`; `Done` → `placed`; `RefusedByServer` → `refused` with the sentence; `NoAnswer` or `CannotReach` after the POST left → `unknown`. From `unknown`, `checkStatus` reads `/v1/offers`: the offer in `recent` with a final status → `placed` or `refused`; still `open` → stays `unknown` with "Not confirmed yet". On `load`, if `pending.sentRequestFor(offerId)` exists, go straight to `checkStatus` and never to `ready` for the old code.
- Engine change (2026-12-16, plan 2026-12-16-engine-place-outcome-unknown.md): an approve answer `{"ok": false, "unknown": "<sentence>", "offer": {...}}` (no `refused` key) means the order may have reached Groww. It is the `unknown` state with the sentence, NEVER `refused` / "Not placed" and never `placed`. The offer's `status` in the feed may be `unknown` (card word "Not known: check Groww"); `checkStatus` must not treat `unknown` as a final success or failure: it keeps reading until the status is `placed`, `done`, `failed` (then it is the engine's own word), and the app never re-sends the order. A `done`/`placed` offer whose `error` says "Found at Groww after it was marked not placed" shows that sentence. A refusal sentence "This offer's order may have reached Groww and its outcome is not known. Check Groww." is also the `unknown` state, not "Not placed". The stop report may carry "NOT CONFIRMED" lines: the summary shows them and a Stop with any is not final.
- Engine change (fix round 3): the bridge now also answers `{"ok": false, "unknown": <sentence>, "offer": {...}}` (never `refused`) when the engine raised any other error after the offer was claimed, or the offer can no longer be read: that is the `unknown` state too, never "Not placed". Only `{"ok": false, "refused": ...}` with an offer that was never claimed is "Not placed".
- Screen, top to bottom, on dense glass: back; "Order to approve" with the offer's code (for example "#A1B2"; the full id is only sent, never shown); the warning line ("Real money" or "Dry run: this goes to the practice account") with the expiry and a live countdown; side, share and quantity; limit and the fresh price with its time; order value, cash after, today's budget left after; "Safety checks, run again just now" with each check's own text and a tick or a cross; "Why Claude suggests it" and the sentence "A suggestion is not permission: the checks above decide."; Reject and the place button; the line "Asks for your fingerprint. Sent to Groww as a day limit order, cancelled if unfilled after 2 minutes." (in dry run: "Asks for your fingerprint. Goes to the practice account.").
- Result screen states and words: `placed` "Order placed" with the order id and "Filled" or "Waiting to fill" from the offer; `refused` "Not placed" with the sentence; `unknown` "Unknown: checking" with a "Check status" button and the line "The app will not send this order again."; `rejected` "Offer rejected".

- [ ] **Step 1: Write the failing controller tests**

```dart
test('a clean review is ready and carries the code', () async {});
test('a failed check is blocked and approve does nothing', () async { /* postCount for approve == 0 */ });
test('a review with no code is cannotApprove', () async {});
test('a review whose sign block differs from the offers list is cannotApprove and nothing is signed', () async {});
test('approve signs exactly the agreed message', () async {
  // the fake key records the bytes: utf8.decode(bytes) == 'idev25-approve|v2|a1b2c3d4e5f6|code1|2026-12-14T08:00:00Z|dry|buy|SAMPLEA|2'
});
test('a cancelled fingerprint returns to ready and sends nothing', () async {});
test('approve is sent once however many times it is called', () async { /* call approve() three times without awaiting */ });
test('done is placed; a refusal shows the server sentence', () async {});
test('no answer is unknown and checkStatus reads offers, never posts', () async {});
test('after a restart with a sent request, load goes to checkStatus and the old code is never used', () async {});
test('the countdown reaching zero is expired and approve does nothing', () async {});
test('reject needs no key and sends one request', () async {});
test('in stopped mode load shows the engine refusal and approve is impossible', () async {});
```

- [ ] **Step 2: Write the failing screen tests**

```dart
testWidgets('the place button is disabled until every check passes', (t) async {});
testWidgets('dry run changes the button and the warning words', (t) async {});
testWidgets('every check shows its own text and a tick or a cross with a spoken label', (t) async {});
testWidgets('the amounts use the rupee format and never show NaN', (t) async {});
testWidgets('unknown shows Check status and the will-not-resend line', (t) async {});
testWidgets('the screen draws without overflow at 360 wide with the largest font', (t) async {});
```

- [ ] **Step 3: Owner: run and see them fail.**

- [ ] **Step 4: Implement.**

- [ ] **Step 5: Owner: run and see them pass.**

- [ ] **Step 6: Commit**

```bash
git add app
git commit -m "phone app: review, place with a fingerprint, and reject an offered order"
```

### Task 4: The Telegram link

**Not built yet (checked against the code on 2026-12-14): this whole task is stage 4 work.** Today `trading_agent/app_api.py` answers GET only on its authenticated `/v1/...` routes (its module text and its tests pin that list); there is no `/open/offer/<id>` route, no `APP_LINK_BASE` setting and no app button in the Telegram offer message. This task builds all three, and changes the read service's pinned route list and its tests on purpose (the new route is the one that needs no secret).

**Files:**
- Modify: `trading_agent/live_offers.py` (`offer_text` already takes `approvals_url`; add the app link beside it), `trading_agent/telegram_bot.py` or the card module that builds the offer message's buttons, `trading_agent/config.py` and `.env.example` (`APP_LINK_BASE`, empty by default)
- Modify: `trading_agent/app_api.py` (one GET route `/open/offer/<id>`, no secret needed, that returns a tiny page)
- Modify: `app/android/app/src/main/AndroidManifest.xml` (intent filters), `app/lib/shell/app_shell.dart` (open the Approve screen for an incoming link)
- Test: `tests/test_live_offers.py`, `tests/test_app_api.py`, `app/test/link_test.dart`

**Interfaces:**
- Produces (Python): with `APP_LINK_BASE=http://100.101.102.103:8788` (the server's Tailscale address and the READ service's port: the same address the phone was paired with as `api=`; no `*.ts.net` name and no `tailscale serve`) the offer message gains a button "Open in the app" whose URL is `<APP_LINK_BASE>/open/offer/<offer id>`, that is `http://<the paired read address>:8788/open/offer/<12-hex id>`. With it empty, the message is byte-for-byte what it is today. Check in this task whether Telegram accepts a button whose address is a Tailscale address; if it refuses, the message carries the link as plain text instead, and the result of the check is written here.
- Produces (Python): `GET /open/offer/<id>` answers 200 with a static HTML page: the words "Open this offer in the idev25 app" and one link `idev25://offer/<id>`. The id is the offer's id and must match `^[0-9a-f]{12}$` (so `a1b2c3d4e5f6` is valid; the 4-character code `A1B2`, `a1b2c3d4e5f` and upper-case hex are not), else 404. The screen shows the offer's code (`#A1B2`) and sends the id. The page holds no data about the offer, no script and no secret.
- Produces (Dart): `String? offerIdFromLink(Uri uri, {Uri? pairedApi})` accepting `idev25://offer/<id>` and `http://<host>:<port>/open/offer/<id>` only when the host AND port equal the paired READ address (`api=` from the pairing link); anything else is null. The app opens the Approve screen for that id after its usual lock check. A link never causes any request other than the review.

- [ ] **Step 1: Write the failing tests**

```python
def test_without_app_link_base_the_offer_message_is_unchanged(): ...   # compare with the text before this change
def test_with_app_link_base_the_message_has_one_app_button_with_the_offer_id(): ...
def test_the_open_page_has_one_link_and_no_offer_data(api):
    status, body, _ = api.get_raw("/open/offer/a1b2c3d4e5f6")
    assert status == 200 and "idev25://offer/a1b2c3d4e5f6" in body and "<script" not in body and "₹" not in body
def test_bad_offer_ids_are_404(api):
    for bad in ("A1B2", "a1b2c3d4e5f", "A1B2C3D4E5F6", "a1b2c3d4e5f6/..", "a1b2c3d4e5f6%3Cscript%3E", "", "a" * 13):
        assert api.get_raw(f"/open/offer/{bad}")[0] == 404
```

```dart
test('offerIdFromLink', () {
  expect(offerIdFromLink(Uri.parse('idev25://offer/a1b2c3d4e5f6')), 'a1b2c3d4e5f6');
  final paired = Uri.parse('http://100.101.102.103:8788');
  expect(offerIdFromLink(Uri.parse('http://100.101.102.103:8788/open/offer/a1b2c3d4e5f6'), pairedApi: paired), 'a1b2c3d4e5f6');
  for (final bad in ['idev25://approve/a1b2c3d4e5f6', 'http://evil.example/open/offer/a1b2c3d4e5f6', 'http://100.101.102.104:8788/open/offer/a1b2c3d4e5f6',
      'http://100.101.102.103:8789/open/offer/a1b2c3d4e5f6', 'https://100.101.102.103:8788/open/offer/a1b2c3d4e5f6', 'idev25://offer/A1B2', 'idev25://offer/a1b2c3d4e5f6/x']) {
    expect(offerIdFromLink(Uri.parse(bad), pairedApi: paired), isNull, reason: bad);
  }
});
testWidgets('a link opens the Approve screen and sends only a review', (t) async {});
testWidgets('a link while unpaired opens pairing, not approve', (t) async {});
```

- [ ] **Step 2: Run and see them fail.** `python -m pytest tests/test_live_offers.py tests/test_app_api.py -q`; Owner: `cd app && flutter test test/link_test.dart`

- [ ] **Step 3: Implement both sides.**

- [ ] **Step 4: Run and see them pass.** Also `python -m ruff check . && python -m mypy && python -m pytest -q -n auto`.

- [ ] **Step 5: Commit**

```bash
git add trading_agent app tests .env.example
git commit -m "offers: the Telegram alert can open the phone app on the offer"
```

### Task 5: Dry-run week, security review and the release build

**Files:**
- Modify: `docs/design/rebuild/phone-checklist.md`, `docs/runbook.md` (the "Phone app: stop and approve" section from stage 2)

- [ ] **Step 1: Security review**

Use the `security-review` skill over `app/lib/approve`, `app/lib/stop`, `app/lib/data/action_client.dart`, `app/lib/pairing`, the Kotlin key code if any, and Task 4's Python changes. Ask specifically: can any path send an approve twice; can a link, a notification or a restored state reach `approve()` without a fresh fingerprint; is the secret or a signature ever logged; can the app be pointed at another server after pairing. Fix each real finding with a test first.

- [ ] **Step 2: Add to the phone checklist**

Dry run only: open an offer from Home and from the Telegram button; a clean approve; cancel the fingerprint; let an offer expire on screen; approve in aeroplane mode (expected: "Cannot reach the server", nothing sent); turn aeroplane mode on right after pressing and confirming (expected: "Unknown: checking", then the true outcome once back online, and one order in the practice account); reject; stop, then check Telegram shows the HALT alert and the app says STOPPED; release on the server and check the badge returns.

- [ ] **Step 3: Owner: build, install and run the checklist**

Run: `cd app && flutter analyze && flutter test && flutter build apk --release`
Expected: all pass; the APK installs over stage 3's.

- [ ] **Step 4: Owner: one week in dry run**

Use the phone for every offer for at least a week with `LIVE_APPROVAL=true` and live approvals not enabled. Each day the practice account's orders must match what the phone showed. Report any mismatch; it blocks the next step.

- [ ] **Step 5: Owner's decision**

Only the owner switches real orders on, by the existing Enable step on the dashboard (green scorecard, `GROWW_LIVE_ORDERS`, the word ENABLE). This plan does not do it.

- [ ] **Step 6: Commit**

```bash
git add docs
git commit -m "phone app: dry-run checklist and runbook for stop and approve"
```
