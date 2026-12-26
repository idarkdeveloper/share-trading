<p align="center">
  <img src="docs/assets/hero.svg" alt="idev25: follow the big money. A Claude trading agent for NSE and Groww, paper first. More than 6,700 offline tests, about 70 commands, no real orders by default, a five-year after-tax backtest, one sealed holdout, no keys needed for the demo." width="100%">
</p>

<p align="center">
  <a href="#how-it-works">How it works</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#the-phone-app">Phone app</a> ·
  <a href="#safety">Safety</a> ·
  <a href="#research-that-counts-every-try">Research</a> ·
  <a href="docs/guide.md">Full guide</a> ·
  <a href="docs/runbook.md">Runbook</a>
</p>

---

## 📈 Follow the big money, in practice money first

India's well-known investors have to disclose their large trades. **idev25** reads those disclosures from NSE and BSE
every few minutes, compares them with what you hold on **Groww**, and asks **Claude** what it would do: buy, hold or
leave alone, with its reasons. You get the answer by email, on Telegram, on the dashboard or in the phone app. It trades **practice money**
until you deliberately switch real orders on.

<p align="center">
  <img src="docs/assets/dashboard.png" alt="The dashboard's Demo page on bundled sample data: market regime, practice equity, the Groww portfolio panel, Claude's recommendations and the practice portfolio." width="100%">
</p>

## How it works

<p align="center">
  <img src="docs/assets/flow.svg" alt="Five steps: a big investor trades; the agent spots the published deal; it checks your Groww portfolio, read-only; Claude gives its view; you get the answer. Orders go to practice money. Real orders are locked until you switch them on." width="640">
</p>

<details>
<summary><b>🗺️ Open the detailed map</b></summary>

```mermaid
flowchart LR
  NSE["NSE + BSE<br/>bulk / block deals<br/>insider filings"] --> DIFF["New since last check?"]
  DIFF -->|new trade| CLAUDE["Claude<br/>(tool use)"]
  GROWW["Groww<br/>holdings, prices<br/>(read-only)"] --> CLAUDE
  MARKET["Regime, momentum,<br/>news, filters"] --> CLAUDE
  CLAUDE --> REC["Recommendation<br/>email · Telegram · dashboard · phone"]
  CLAUDE -->|opt-in| PAPER["Practice order<br/>(local simulator)"]
  REC -->|opt-in| OFFER["Offer<br/>you place or reject"]
  OFFER --> DRY["Practice order<br/>(approvals account)"]
  OFFER -.->|"all switches on + ENABLE"| LIVE["Real Groww order"]
  CLAUDE -.->|"two switches + IP check"| LIVE
```

</details>

## What it does

Tap a line to open it.

<details>
<summary>🔎 <b>Watches the disclosures</b></summary>

NSE and BSE bulk and block deals, SEBI insider filings and company announcements for the investors you follow (`INVESTORS` in `.env`, up to 10). New ones are flagged within minutes during market hours.

</details>

<details>
<summary>🤝 <b>Knows your portfolio</b></summary>

Reads your real Groww holdings, read-only, and prices them live. Outside market hours it uses the saved close snapshot, so Groww is not called needlessly.

</details>

<details>
<summary>🧠 <b>Asks Claude</b></summary>

Claude gets the deal, your holdings, the market regime, momentum and the news, then recommends, with the checks that blocked or allowed it. Headlines are data, never instructions.

</details>

<details>
<summary>🧪 <b>Trades practice money</b></summary>

A local simulator seeded with your real holdings, Indian delivery charges and tax included. A separate account tests the prediction model on its own.

</details>

<details>
<summary>📬 <b>Tells you</b></summary>

Daily emails as readable cards, instant alerts for new deals and filings, and Telegram commands (`/lookup`, `/chart`, `/portfolio`, `/halt` …) from your own chat only.

</details>

<details>
<summary>⏪ <b>Replays the past</b></summary>

Start a practice portfolio on any date since 2021 and race the agent's rules and the index fund, with no peeking at later data.

</details>

<details>
<summary>✅ <b>Lets you approve</b></summary>

Optional. A recommendation that passes every check becomes an offer you review, then place or reject, on Telegram, the dashboard or the phone. Offers go to a practice account until you switch real ones on.

</details>

<details>
<summary>🔭 <b>Gives a 3-month outlook</b></summary>

Optional, in the phone app. Lists of shares likely to do better or worse than others of their size, from a ranking tested on 19 years of prices. The edge is small, and it gives no forecast for the 100 most traded shares.

</details>

<details>
<summary>📊 <b>Researches honestly</b></summary>

A daily portfolio simulator, a momentum screen, a signal lab, leakage and capacity checks, a sealed year and a pre-registered 2017–2020 check. Every variant tried is logged and counted against the result.

</details>

<details>
<summary>🖼️ <b>See the deals page</b></summary>

<p align="center">
  <img src="docs/assets/deals.png" alt="Deals and orders tab: the disclosed bulk and block deals with buy or sell, size, price, who traded and where." width="100%">
</p>

</details>

## Quick start

<p align="center">
  <img src="docs/assets/demo.svg" alt="The demo command prints three new disclosed trades from the bundled sample data, then says it was a dry run and Claude was not called. Shortened to fit." width="640">
</p>

```bash
pip install -r requirements.txt
cp .env.example .env                                   # keys are optional for the first two steps

python -m trading_agent check --demo --dry-run         # 1. the whole pipeline on bundled sample deals, no keys, no calls
python -m trading_agent ui --demo                      # 2. the dashboard on the same sample data → http://127.0.0.1:8787
python -m trading_agent check --investor "ASHISH KACHOLIA"   # 3. real NSE data (add ANTHROPIC_API_KEY for Claude)
python -m trading_agent loop --every 30                # 4. keep checking every 30 minutes
```

Linking Groww, the server setup and every setting are in the [full guide](docs/guide.md#linking-groww) and the
[runbook](docs/runbook.md).

## The phone app

**NafaNiti** is the Android app for this server, in [`app/`](app/) (Flutter). It shows your portfolio, ideas, the outlook,
a screener, news, practice trades and replays. You can ask Claude a question, stop all trading by the agent, and reject an
offer or approve it with your fingerprint.

- It reaches your server over a private Tailscale network, never the open internet.
- It holds no Groww or Claude keys and never talks to Groww.
- Nothing works until you pair the phone yourself: runbook sections
  [17 (look)](docs/runbook.md#17-phone-app-read-only-stage-1) and [18 (stop and approve)](docs/runbook.md#18-phone-app-stop-and-approve).
  Building it is in [`app/README.md`](app/README.md).

A new dashboard with the same look is at `/next`, beside the current one.

## Safety

- **Real orders are off by default.** `GROWW_LIVE_ORDERS=true` must be set by hand in `.env`; no dashboard or phone can
  set it. After that there are two separate routes, and they can't be on together:
  - **You approve each order** (`LIVE_APPROVAL=true`, `AUTO_TRADE=false`). The practice scorecard must also be green, and you
    must type ENABLE. Orders are limited by a budget, and each offer expires after 30 minutes.
  - **The agent orders by itself** (`AUTO_TRADE=true`).
- **One gate for every real order.** It checks the kill switch (`kill-switch`, the dashboard button, the phone or `/halt`),
  the switches and Groww's registered IP. Each order carries a reference ID, so a retry can't place it twice.
- **Filters on every buy:** surveillance lists (ASM/GSM), results blackouts, price bands, an opening collar, a daily
  loss brake, and holdings you mark "never sell".
- **Telegram obeys only your private chat.** Its typed buy and sell commands are practice-only, with Confirm and Cancel. When real orders are enabled, a real order the agent offers you there can be placed with its Review and Place buttons.
- **Secrets stay local.** `.env` and `state/` are git-ignored, and tests can't reach any real service.

## Research that counts every try

<p align="center">
  <img src="docs/assets/results.svg" alt="Research so far, 1 Oct 2020 to 30 Sep 2025, after charges and tax: adopted momentum rules +363.8% against +230.8% for the Midcap 150 index fund; worst fall about −31.5% against −21.2%. Skill odds 0.43 against a 0.95 bar; momentum robustness fragile (7 of 9 variants beat the fund); leakage test passed; prediction model rejected. Sealed year Oct 2025 to Oct 2026 passed thinly, +4.5% against +2.8%; the 2017–2020 check, rerun on daily prices, passed, +69.4% against +15.6%; the 2007–2016 check was missed by 0.1 point; the US, Japan and UK replications passed. Not proven yet." width="100%">
</p>

**Not proven yet.** The rules passed most one-time checks and missed one, which is listed with the rest.

<details>
<summary>🛡️ <b>How the tests avoid fooling themselves</b></summary>

Backtests are easy to fool, so this one is built to catch itself:

- **Every variant ever tried is logged.** The deflated "skill odds" count all of them, and adding variants makes the
  bar harder to clear.
- **Overfitting checks:** the probability of backtest overfitting, purged cross-validation, and t-values adjusted for
  overlapping trades.
- **A leakage test** re-makes every decision with all later data removed. Every research command runs it first and
  stops on a leak.
- **Point-in-time index members, real Indian charges and tax.** Stocks with no price history are counted and named,
  not silently dropped.
- **Pass rules are written before the test is run.** Five ideas were
  [pre-registered](docs/research/preregistered-batch-2026-10-16.md)
  ([and one more](docs/research/preregistered-batch-2026-10-16b.md)) and judged once, with the adopted rules, on
  Apr 2017 – Sep 2020, data no research had used. A sealed year (from Oct 2025) was opened once, for the adopted
  rules only. Both are now spent. The first 2017–2020 run used monthly prices by mistake (Yahoo serves monthly bars
  for whole histories) and is void; it was rerun once on daily prices, as
  [written down before the rerun](docs/research/rerun-addendum-2026-10-18c.md). Later tests follow the same routine,
  and failures are published too.

</details>

<details>
<summary>📋 <b>Every one-time check, passed or not</b></summary>

| One-time check | Adopted rules | Benchmark | Verdict |
|---|---|---|---|
| Sealed year, 1 Oct 2025 – 16 Oct 2026 | +4.5%, worst fall −13.0% | MID150BEES +2.8%, −14.2% | Passed, thinly: ahead in 5 of 13 months; −0.1% with next-day fills and double costs |
| Apr 2017 – Sep 2020 (2018 midcap fall, 2020 crash), rerun once on daily prices | +69.4% (+16.3% a year), worst fall −34.4% | Midcap 150 total return less 0.20% a year: +15.6%, −43.3% | Passed; 23 of 321 members have no prices, so it may be flattered |
| Same window, five variants | Top 10 (B) +86.4% (+19.5% a year); residual momentum (E) +67.0% (+15.8% a year) | | Only B passed (overfitting odds 0.79); B and E are each paper-traded for 12 months against the adopted rules |
| Oct 2007 – Mar 2016 (2008 crash), [run once](docs/research/result-india-2007-2016.md) | +119.6% (+9.7% a year), worst fall −73.9% | Nifty 500 total return less 0.20% a year: +64.6%, −63.8% | **Not passed**, by 0.1 point: the worst fall was 10.1 points deeper than the benchmark's, and the limit is 10 |
| US, Japan and UK midcaps, Oct 2016 – Sep 2026, before tax | Beat each market's fund | S&P 400 (IJH), TOPIX (1348.T), FTSE 250 (MIDD.L) | Passed in all three; today's members only, so flattered by survivorship |

</details>

<details>
<summary>🕯️ <b>Other ideas tried: outlook, candle patterns and more</b></summary>

Each was tested once.

| Idea | Result |
|---|---|
| [3-month outlook ranking](docs/research/result-outlook-2026-12-25.md), 2007–2026 | Passed for mid-size and smaller shares: right 54–58% of the time. No reliable forecast for the 100 most traded shares. It failed badly in the 2009 rebound. No charges or tax counted. |
| [Six candlestick patterns](docs/research/result-candles-2026-12-25.md) | None works |
| [Two or three candle signals together](docs/research/result-candles-together-2026-12-26.md) | None works |
| [A tree model with 23 inputs, candles among them](docs/research/result-trees-2026-12-26.md), 2011–2026 | None of its eight lists passed: no better than the outlook ranking, and the candle inputs added nothing |
| [Quarterly rebalancing and volatility scaling](docs/research/result-batch4-2026-10-24.md) | Neither passed |

</details>

Results and how to run each study are in the [full guide](docs/guide.md#keeping-score).

## Guide

| Topic | |
|---|---|
| The dashboard, Replay and Demo | [guide](docs/guide.md#the-dashboard) |
| Linking Groww | [guide](docs/guide.md#linking-groww) |
| Which investors you can follow | [guide](docs/guide.md#which-investors-can-i-follow) |
| Announcements, news and watch mode | [guide](docs/guide.md#global-context-announcements-and-watch-mode) |
| Daily emails | [guide](docs/guide.md#daily-emails) |
| Keeping score, the forward test, the signal lab | [guide](docs/guide.md#keeping-score) |
| Configuration (`.env`) | [guide](docs/guide.md#configuration-env) |
| Approving real orders yourself | [runbook](docs/runbook.md#8-approving-real-orders-yourself-live_approval) |
| Running it on a server | [runbook](docs/runbook.md) · [hosting](docs/hosting.md) |
| Development and tests | [guide](docs/guide.md#development) |

## Development

```bash
pip install -r requirements.txt -r requirements-dev.txt
python -m pytest -q -n auto      # more than 6,700 offline tests: fake broker, fake NSE, fake Groww, a scripted Claude
ruff check . && python -m mypy
```

CI runs the tests on Python 3.15 (split across four machines), lint, types, both demo runs and the phone app's own checks on
every pull request and every push to `master`.

---

<sub>Practice money by default. Bulk-deal client names can be brokers acting for someone else. Past results, including
every number above, do not predict future returns. Not financial advice.</sub>
