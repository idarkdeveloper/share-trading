# Design: approve a real buy from Telegram or email (not built yet)

Status: proposal for review. No code written. No order is ever placed by this document.

## Why

Today a real Groww order is sent only when `AUTO_TRADE=true` and `GROWW_LIVE_ORDERS=true`: the agent's own tool places it,
with nobody approving. With `AUTO_TRADE=false` (the server's setting since 12 Dec) nothing can place a real buy except the
CLI `groww-check --live-test`. There is no dashboard live-order button (the dashboard order path is paper-only; the
runbook line about a "live-order button" is out of date). So there is no way to act on a recommendation with real money
**and** keep a person in the loop. This design adds one.

## What the user sees

1. The agent sends a recommendation as it does today (email card + Telegram message).
2. If it is a **buy** that passes every pre-check, the Telegram message and the email carry an **offer**:
   `BUY ITC, 18 shares, limit about ₹423 (price now ₹421.10), about ₹7,600 · valid until 14:05 IST · offer #K7Q2`.
3. **Telegram:** two buttons, `Review & approve` and `Reject`. `Review` shows the final numbers with a fresh price and
   cash after the order, and a second button `Place REAL order`. Two taps, then the order goes out.
4. **Email:** the offer, plus a link to the dashboard **Approvals** page (reachable over your Tailscale address). Opening
   the link only shows the offer; the order is sent only by pressing a button there (a POST with a one-time token), never
   by opening a link, so an email preview or scanner cannot place an order.
5. A result message follows in both: placed (order id), filled, cancelled unfilled, or refused (with the reason).

## Rules (all checked again at the moment of approval, not just when the offer is made)

| Rule | Default | Why |
|---|---|---|
| Buys only (sells stay manual in the Groww app) | on | smallest first step |
| Offer lifetime | 30 min, never past 15:15 IST | a stale price is the main danger |
| Price check | refuse if the price moved more than 1% from the offer | re-offer instead |
| One order per offer, once | atomic state change `pending -> executing -> done` | a double tap or retry never double-buys |
| Per-order size cap | the smaller of `LIVE_APPROVAL_MAX_ORDER` (start ₹2,000), 10% of equity, and free cash | a mistake costs little |
| Daily cap | `LIVE_APPROVAL_MAX_DAY` (start ₹5,000) and 2 orders | |
| Market window | no buys before 09:17 IST; the existing opening collar (limit capped at today's open + 30 bps until 09:45) applies | reuses today's rules |
| Order type | DAY limit order at last price + `MAX_SLIPPAGE_PCT`, cancelled if unfilled after 120 s | the existing live order code |
| Refused when | halt is engaged, the day brake trips, the Indian filters flag the stock (ASM/GSM, price band, results), the stock is BSE-only or foreign | the existing guards |
| Who may approve | only the configured private Telegram chat; email approvals only through the dashboard page | |
| Reference id | the offer id is sent to Groww as the order reference, so a retry can be matched, not duplicated | |

## Pieces to build

1. `live_offers.py`: the offer store (`state/live_offers.json`, atomic writes, single-use, expiry) and the checks above.
2. A hook in the recommendation sender: with `LIVE_APPROVAL=true`, `AUTO_TRADE=false` and `GROWW_LIVE_ORDERS=true`, create an
   offer for qualifying buys and attach it to the Telegram card and the email card.
3. Telegram: callbacks `lo:<id>:review|reject` and `lo:<id>:place:<nonce>`, following the existing confirm-nonce pattern.
4. Dashboard: an **Approvals** list and a POST endpoint with a one-time token. It never exposes secrets.
5. Execution: the same `GrowwBroker` order code and `record_order` bookkeeping the agent tool uses, so Health, order
   history and alerts keep working.
6. Settings: `LIVE_APPROVAL` (default `false`), `LIVE_APPROVAL_TTL_MIN`, `LIVE_APPROVAL_MAX_ORDER`, `LIVE_APPROVAL_MAX_DAY`.
   It refuses to start if `AUTO_TRADE=true` (two ways to place orders at once is how mistakes happen).

## Tests (fakes only)

A fake Groww broker that records calls and never touches the network, a fake Telegram API, a fake clock. Cases: expired
offer; second tap; wrong chat; price moved; each cap; halt; day brake; filtered stock; outside hours; opening collar;
GET on the approval URL places nothing; two approvals racing on one offer places one order; the email contains no
executing link; secrets never appear in logs or messages. The full order path is exercised against the fake only.

## Rollout

1. **Dry run for a week or more:** offers appear and the buttons work, but "Place" runs against the practice broker
   and says so. Check that the offers are sensible.
2. **Live with tiny caps** (one order a day, ₹2,000), watched by you, after the Groww `--live-test` has been run once.
3. Raise the caps only after a few clean weeks.

## Decisions needed from you

1. Starting caps: ₹2,000 per order, ₹5,000 and 2 orders per day: right?
2. Offer lifetime: 30 minutes: right?
3. Buys only at first, or sells too?
4. Is the email link over Tailscale acceptable, or Telegram only? (I recommend Telegram as the main way to approve.)
5. Should the strategy's own rules (the paper tests of the forward screen) be proven before any live offer? Today the
   recommendations come from Claude reading deals and news.
