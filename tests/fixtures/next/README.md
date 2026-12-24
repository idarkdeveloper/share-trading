# Fixtures for the new laptop shell (`/next`)

Every value here is invented: symbols `SAMPLE-A` to `SAMPLE-E`, companies `Sample Company A`, investors `Sample Investor One`,
round figures. Nothing is a real holding, account, company or person. `tests/test_next_pages.py` fails on a symbol or name outside
those patterns and on any `http` address that is not under `example.invalid`.

The shapes are the engine's. The values were produced by calling the engine's own functions on invented input (for example
`runner._assemble`, `regime.compute_regime`, `safety.freshness`, `integration.status_line`, `health._row`), and
`tests/test_next_pages.py` checks the key sets of each object against those functions again, so a fixture cannot drift from the code.

## How a fixture is read

One file holds the answer of every route a page reads, under the name the page's model uses (`raw` in
`IDEV.OverviewModel.build`). A route that answered with an error is written as `{"__error": {"status": 403, "message": "..."}}`; the
harness turns that into the loader's failure result `{ok: false, status, message}`, and every other entry into `{ok: true, data}`.

## `overview-live.json` (Groww read just now, three holdings, one down 12 percent, one open recommendation, one waiting offer, one failing source)
`overview-saved.json` (Groww could not be read: the saved snapshot, two trading days old) and `overview-unlinked.json` (Groww not
linked, approvals refused with 403, as on the offline sample dashboard) have the same keys.

| key | route | engine function it mirrors |
|---|---|---|
| `state` | `GET /api/state` | `App.snapshot` (`trading_agent/ui.py`). A subset of its top-level keys, the ones the Overview reads or sits beside: `now`, `page`, `regime`, `equity_history`, `equity_stats`, `settings` (a subset), `market_day`, `connections`, `account` (`Account.to_dict`), `positions`, `performance` (`LocalPaperBroker.performance`), `bands`, `broker_error`, `deals` (`DisclosedTrade.to_dict` without `raw`, plus `status`, `client_type`, `who`), `deals_error`, `recommendations` (newest first, as `record_recommendation` stores them plus `index`), `runs`, `seen_count`, `busy`, `running`, `running_jobs`, `jobs`, `protection`, `live_orders`, `halt`, `day_brake`, `stop_fills`, and `forward` reduced to `telemetry.gate` (`forward_telemetry.telemetry`). |
| `holdings` | `GET /api/my-portfolio` | `App.my_portfolio` over `runner.read_groww_portfolio`: a good read is `runner._assemble` plus `bands`, `filter_flags`, `corp_actions`, `corp_actions_note`, `cash`, `cash_as_of`, and with live prices `prices_as_of`, `prices_src`. The saved answer is `runner._from_snapshot` (`source`, `saved_at`, `reason`, `prices`, `age_trading_days`) plus `blocked_until`, `cooldown_until`. The unlinked answer is `{"linked": false}`. `pl_pct` is a fraction (`-0.12` is down 12 percent). |
| `equity` | `GET /api/equity-history` | `App.equity_history` over `equity_history.read_days`: `{days: [{day, value, invested}]}`, oldest first. |
| `regime` | `GET /api/regime` | `GlobalContext.fetch` over `regime.compute_regime` plus `errors`. |
| `freshness` | `GET /api/freshness` | `App.freshness` over `safety.freshness` (`watch` from `safety.watch_info`) plus `watch_status` (`health.watch_status`: `status`, `status_text`, `text`, `last_seen`, `age`, `age_s`, `needs_you`; the engine's own words for the watch service). |
| `integration` | `GET /api/integration` | `App.integration`: `enabled`, `running`, `canary`, `line` (`integration.status_line`), `last` (`integration.load_result_state`), `counts` (`integration.step_counts`: passed, failed, skipped) and `unreadable` (true when the result file exists but cannot be read). |
| `health` | `GET /api/health` | `App.health` over `health.report`: `at`, `sources` (one `health._row` each), `counts` (one key per `health.STATUS_ORDER` status: failing, unreadable, unknown, late, ok, off), `needs_you` (failing + unreadable + unknown + late), a reduced `groww`, `halt`, `note`. |
| `approvals` | `GET /api/approvals` | `App.approvals("state")` over `live_approval.api_state`; each open offer has the keys of `live_approval.PUBLIC_FIELDS` plus `remark`. A refusal is the `__error` form. |

## What the engine does not supply (so the Overview shows "Not available")

- A day change for the whole portfolio. No GET route returns one; the old page adds up per-holding candle moves in the browser.
- A buy-filter result for a recommendation. The filters run when the recommendation is sent and are not saved with it.
- A link from a recommendation to an order or an offer. An offer carries `symbol`, `side` and `headline`, never the recommendation's `index`.
- The sector donut of the old page (`GET /api/portfolio-sectors`): replaced by the sector list of the analysis route (`GET /api/portfolio-analysis`), drawn in the Allocation card.
- The "Checked" / last-check stamp of the old status line: not carried over. The header's "As of" and the price source in the holdings line cover part of it.
- The Investors-followed count of new disclosures and recommendations: covered by the "Deals to analyse" tile and by "Since your last visit".

## Which shapes are checked against engine functions, and which are not

Checked by calling the engine (see `tests/test_next_pages.py`): holdings rows and totals (`runner._assemble`), the saved answer
(`runner.trading_days_old`), regime (`regime.compute_regime`), freshness (`safety.freshness`, `safety.watch_info`), the integration line
(`integration.status_line`) and the integration top level (`App.integration`), health rows (`health._row`), the friction gate
(`forward_telemetry.telemetry`), approvals top level (`live_approval.api_state`) and offer fields (`live_approval.PUBLIC_FIELDS`),
account (`Account.to_dict`), deals (`DisclosedTrade.to_dict`).

Not checked against a function, because the engine has none to call: a recommendation's keys. The record is built inline inside the
`record_recommendation` tool in `trading_agent/agent.py` (action, ticker, headline, rationale, confidence, suggested_notional_usd,
currency, investor) with `at` added by `State.record_recommendation`; `index` and `dismissed` are added by the dashboard. That key list is
frozen in the test and must be updated by hand if the tool changes.

## The Portfolio fixtures (`portfolio-live.json`, `portfolio-saved.json`, `portfolio-cooldown.json`, `portfolio-error.json`)

Same rules: invented names, answers shaped by the engine's own functions, key sets and values checked again by
`test_portfolio_fixture_shapes_are_the_engines_shapes`. Each file holds the answer of the routes the Portfolio model reads, under the key the model uses.

| key | route | engine function it mirrors |
|---|---|---|
| `holdings` | `GET /api/my-portfolio` | live: `runner._assemble` over five invented holdings (`SAMPLE-C` has no price, so it is in `unpriced`) plus `bands`, `filter_flags`, `corp_actions`, `corp_actions_note`, `cash`, `cash_as_of`, `prices_as_of`, `prices_src`. `portfolio-saved.json` is the off-hours saved copy (`read_groww_portfolio` outside the Groww window with the one off-hours read spent: `runner._from_snapshot`'s keys and `market_closed: true`, the engine's text "market closed — Groww is read again at the next open", no cool-down), three trading days old. `portfolio-cooldown.json` is the saved copy served when Groww refuses the token (`reason` is the refusal text, `blocked_until`, and `cooldown_until` from `App._cooldown`; no `market_closed`). Both carry `cash` and `cash_as_of` as `App.my_portfolio` adds them: the feed's cash when its file is fresh, else null (shown as Not supplied). Error: `{linked, error, blocked_until, cooldown_until}` with the text `groww._block_message` writes. |
| `state` | `GET /api/state` | A subset of `App.snapshot`: `now`, `page`, `settings` (`groww_gtt_stops`), `connections` (`groww_gtt_active`), `protection` (`safety.protection_map`: `SAMPLE-A`, `SAMPLE-C`, `SAMPLE-E` have a GTT at Groww, `SAMPLE-B` only a server stop that alerts, `SAMPLE-D` nothing), `live_orders`, `halt`. |
| `freshness` | `GET /api/freshness` | Only `prices.last_close` and `prices.bar_at` (what the saved-copy rule compares against). |
| `equity` | `GET /api/equity-history` | `equity_history.read_days`: `{days: [{day, value, invested}]}`. |
| `candles` | `GET /api/candles?ticker=...&range=1M`, one answer per symbol | `candles.build_candles`; `SAMPLE-C` is the engine's own "price history unavailable" answer. |

### What the engine does not supply for the real portfolio

- A share of the portfolio per holding (the old page divides in the browser; the engine sends no weight), so the new page has no such column.
- A day change per holding or for the whole (no GET route returns one), so there is no "Today" column.
- A drawdown, risk or return series. `equity_stats` in `/api/state` is computed from the agent's own account curve (`state.equity_history` for the broker in use), not from the Groww holdings.
- A realised profit: that comes from the imported Groww reports (a later task).

## `portfolio-doubted-stop.json` (the stop the engine doubts)

`{"protection": ...}`: the protection map (`safety.protection_map`) for the same four positions and invented GTT records as `portfolio-live.json`,
except that `SAMPLE-A`'s GTT covers 50 of 100 shares (`covers 50 of 100 shares`, tone `warn`) and `SAMPLE-E`'s carries a `last_error` (tone `solid`, with
`warning: "GTT problem: refused the modify"`). `test_the_doubted_stop_fixture_is_the_engines_protection_map` rebuilds it with the engine and checks it. The browser check
puts it in place of `state.protection` for its `doubted-stop` state and fails if either holding reads "Protected".

## `offhours-saved.json` (the freshness and value history beside the off-hours saved copy)

`{"freshness", "equity"}`, built by `tests/next_portfolio_answers.py` (`_offhours`) and checked again by
`test_the_off_hours_saved_state_fixture_is_the_engines_freshness_and_value_history` and `test_allocation_news_and_report_fixtures_are_what_the_engine_builds`.
`freshness` is `safety.freshness` for 15 Dec 2026 08:30 IST (before the open): `market_open` false, `last_close` 14 Dec 15:30 (the engine's own), watch
level `idle`. `equity` is what `equity_history.record_day` would hold: earlier days read live, then the saved copy's own value (30,800 invested 35,000) under the
last close's date, as `App.my_portfolio` writes it when the market is closed. The `saved` states of both pages serve these (and `state.now` set to the same
08:30, the page clock too) so the header says "NSE closed" beside a saved copy and the Overview's value history ends at the copy's value.

## How `node tools/next_check.js --stage5` uses the fixtures

One answer per route, per state (`overviewAnswers` / `portfolioAnswers` in `tools/next_check.js`): `live`, `saved`, `notlinked`, `cooldown`, and for the Portfolio
`analysis-not-loaded`, `news-failing` and `doubted-stop`. Nothing is edited except: the Overview's `saved` state takes the holdings of `portfolio-saved.json`
(the off-hours copy), `offhours-saved.json`'s freshness and value history, and its `error` state is `overview-live.json` with the holdings of `portfolio-error.json` (Groww linked, refused, nothing saved); its `cooldown` state is `overview-saved.json` as it is; the Portfolio's state answer gets the two saved-settings flags and its approvals
answer from `overview-live.json` so the mode badge reads a real mode (a dry run); the saved states' analysis gets the holdings' own as-of (the engine builds it from the saved copy).

## `deals-approvals.json` (the approvals the Deals and orders page reads, and the answers to its three actions)

Built by `tests/next_deals_answers.py`: `live_offers.Approvals` over fake outside dependencies (a price table, a cash figure, a place function, a clock set by hand at
15 Dec 2026 10:30 IST, offer ids fixed so a rebuild is identical) and read back through `live_approval`'s own `api_state`, `api_review`, `api_approve`, `api_reject` and
`api_budget`. `tests/test_next_deals.py` rebuilds the file and compares it to the last digit, and checks the key sets against the engine. No broker named `groww` is ever
built. An answer that failed is written `{"__error": {"status", "message"}}` as in the other files; `approve_halted`'s words are `killswitch.reason(state_dir, "use /api/approvals/approve")`.

| key | what it is |
|---|---|
| `off`, `demo` | approvals off (`{"on": false}`); the Demo page's 403 "approvals are on the Live page only" (`App.approvals` on a demo app). |
| `dry` | a practice book: open `SAMPLE-A` buy (pending, never reviewed) and `SAMPLE-B` sell (held through offers); recent: `SAMPLE-E` failed (the practice place raised), `SAMPLE-C` rejected, `SAMPLE-B` done (filled), `SAMPLE-D` expired. `scorecard` is `paper_gate.scorecard` with a fake equity (not green), set by hand because `api_state` leaves it null when `approvals=` is passed. |
| `dry_raise` | the same book after a budget raise was asked for (`pending_raise`). |
| `auto` | the `dry` book read with AUTO_TRADE on. |
| `live` | a real-orders book (`live_orders=True`, the switch file written by `set_live_enabled`): open `SAMPLE-A` buy, recent `SAMPLE-B` placed and not filled yet. |
| `review_ok`, `review_blocked`, `review_auto`, `review_gone`, `review_live_ok` | `api_review` of the first `dry` offer (price as offered; price moved 2 percent; AUTO_TRADE on: the `switches` check fails), of the rejected offer (one `status` check, `cash` null), and of the first `live` offer. |
| `approve_done`, `approve_started` | `api_approve` answering `{started: false, offer}` and `{started: true}` (the practice place held on an event, `wait` short). |
| `approve_unreviewed`, `reject_twice`, `approve_halted` | the engine's refusals: 400 "Review the offer first ...", 400 "This offer is already rejected.", 403 under the kill switch. |
| `state_live`, `state_halted` | the subset of `GET /api/state` the model reads: `now`, `page`, `halt` (`App._halt()`'s shape), `settings` (`auto_trade`, `real_orders_persisted`, `auto_trade_persisted`), `connections`. |

What the engine does not tell the page (so the model does not show or use it): the review time. `live_approval._public` leaves `reviewed_at` out of every offer, so a review answer
carries no time; the model counts the page's own record of when the answer arrived, and holds an engine `reviewed_at` to the same two-minute rule if one is ever supplied.
`est_value` is the engine's own quantity times price (rupees); no figure is computed in the browser. The older `overview-*.json` approvals answers use made-up ids (`sample-offer-1`) and codes
(`A1`): they are only counted by the Overview, and the approvals model would (correctly) refuse to act on them.

## `research.json` (the AI research page: recommendations, track record, recent runs)

Built by `tests/next_research_answers.py`, rebuilt and compared to the last digit by `tests/test_next_research.py`. `state` is `App.snapshot()` itself over a state file written by
`State.record_recommendation`, `dismiss_recommendation`, `record_run` and `mark_seen` (record times passed in, `App.deals` supplying `DisclosedTrade` objects), reduced to
`now, page, settings (a subset), connections, halt, deals, recommendations, runs`. `state_empty` is the same with nothing recorded. `approvals` is `App.approvals("state")` with
approvals off (`{"on": false}`). `scorecard` is `scorecard.score_recommendations` over the same stored recommendations with the cost model and benchmark rule of `App.scorecard`, a fake
price source of invented bars and fake index membership; `scorecard_empty` has no recommendations. States present: a buy right at 5, 20 and 60 days; a buy that beat its index but not its
round-trip cost (so `correct` is false while `returns` and `excess` are positive); a sell that lagged its index (right); a watch and a hold (not scored); a too-recent buy; a call made after the
last price bar (`error` "no trading day after the recommendation yet"); one whose history raised; a PORTFOLIO note (not scored); one dismissed; one with markup in its rationale. The five run shapes
of `runner.run_once` (baseline, skipped, dry run, a full run with `usage` from `agent.Usage.to_dict`, with refusal, step limit and reply cut short). No broker named `groww` and no network is touched.

`usage` on a run is `agent.Usage.to_dict()` after `Usage.add` over a fake usage object: one model priced through the engine's own price table (an invented price patched in for the build), one not in the table (so `cost_usd` is None, as the engine computes it).

What the engine supplies neither of, so every card says so in words: the buy-filter result of a recommendation (a buy reads "Not recorded with the call", anything else "Not a buy") and a link from a recommendation to an offer (a buy or sell reads "Not linked by the engine: see Deals and orders", anything else "No order: not a buy or sell").

What the engine does not supply, so the page shows "Not available" or leaves it out: the buy-filter result of a recommendation, a link from a recommendation to an offer, a confidence number.

## `deals-feeds.json` (the Deals and orders page, part 2: order history, disclosed deals, promoter and fund buying)

Built by `tests/next_deals_feeds_answers.py`, rebuilt and compared to the last digit by `tests/test_next_deals_sections.py`; invented names only (`SAMPLE-A` to `SAMPLE-F`, "Sample Investor One", "Sample Insider One",
"Sample Mutual Fund One"), hostile text in a deal's size, an order's remark, an insider person and a fund client.

| key | route | engine function it mirrors |
|---|---|---|
| `state` | `GET /api/state` | `App.snapshot()` over a `state.json` whose `live_orders` were written by `live.record_order` (filled buys and sells making two closed trades, one held with a price, one held without, an open order, a part-filled-then-cancelled one, a rejected one with the exchange's words) and `live.record_order_error` (no Groww order id); the practice broker's one position carries `current_price`. Reduced to `now, page, settings (a subset), halt, deals, deals_error, orders (App.orders), trade_view (trades.trade_view)`. Deals come from `nse._norm_deal`, `nse._norm_insider`, `bse.to_trade` and `quiver._norm_congress` (a raw code `Pledge`, an empty size, a hostile size). |
| `state_priced` | `GET /api/state` | the same with every held position priced, so `trade_view.summary.unrealised_known` is true. |
| `state_empty`, `state_deals_failed` | `GET /api/state` | nothing recorded; and `deals_error` set beside three deals. |
| `worst` | `GET /api/trade-worst` | `App.trade_worst()` over a fake price service: one trade never below its buy, one with a dip (`pct` is a percentage), the others with no price history. |
| `insider`, `insider_failed`, `insider_nodata`, `insider_error_only`, `insider_quiet` | `GET /api/insider` | `InsiderBook.view()` over rows made by `insider_watch.compact`, written to the book's own file: 12 notable rows; an update that failed after a good one; no book yet; an error with no update; a book with nothing above the minimum. `who` is `insider_watch.who`'s role word. |
| `funds`, `funds_failed` | `GET /api/big-money` | `BigMoneyBook.view()` over rows made by `big_money.compact` (13 notable rows, buys and sales, BSE and NSE). |

What the engine does not supply, so the page shows "Not available" or a plain word: a deal's value (its `size` is text, shown as written), a live order's charges (`Not reported by Groww`), a held trade's profit when no position carries a price, a worst dip for a stock past the 25 the engine looks up.
The page's tables are hand-built (`dx-table`) rather than `DataTable`: they need a sticky first column, one cell holding several lines (a figure and its percentage and its note), day heading rows inside the body and a full-width notes line under each trade, none of which `DataTable`'s one-value-per-cell sort/format model offers; they keep its box, its scroll cue and its look.

## `research-stock.json` (the look-up card and the stock drawer)

Built by `build_stock` in `tests/next_research_answers.py`, rebuilt and compared to the last digit by `tests/test_next_research.py`. Nothing touches the network, and no broker named `groww` is built.

| key | what it is |
|---|---|
| `search`, `search_one`, `search_none` | `App.search` (the real `CompanyNames.search`) over an invented names list (`SAMPLE-A` to `SAMPLE-F`, "Sample Company A"): rows `{symbol, name, score}` (the page ignores `score`). |
| `lookup`, `lookup_band`, `lookup_unpriced` | `App.lookup` on an App with a practice broker (a fake price function), a fake price history feeding the real `MomentumScreen`, a fake data source, the real `BandBook` and `FilterBook` over stored invented lists (the books' clock fixed at 15 Dec 2026 10:30 IST). `lookup`: held (10 shares), strong momentum, no band. `lookup_band`: price band 5% (the engine's "not bought" note), ASM and results-due flags with reasons, momentum "insufficient". `lookup_unpriced`: `price` null, band 10%. The year of closes (`history`) is dropped: the page does not read it. |
| `stock` | `StockService.get` over a fake source with invented Yahoo figures, kept to `ticker, exchange, name, fund, price, week52, fundamentals, fetched_at (epoch seconds), error, errors`. |
| `candles`, `candles_empty` | `candles.build_candles` over invented bars for `1M` and `6M` (`1Y` reuses `6M` in the checks); the empty one is the engine's "price history unavailable". |
| `news`, `news_empty` | `news.news_for` over a fake feed whose invented RSS goes through the engine's `parse_rss`; links on `example.invalid` and one `javascript:` link. |
| `announcements`, `announcements_error` | `App.announcements` over rows normalised by `nse._norm_announcement`: `at` is NSE's own text with no zone; one `file` on `example.invalid`, one `//evil.example`, one empty; the error one is the engine's `error` text. |
| `insider_for`, `insider_empty`, `funds_for` | `InsiderBook.view(symbol)` and `BigMoneyBook.view(symbol)` over rows made by the books' own `compact`. |

Error shapes the engine produces, kept so the drawer shows them: `stock_error` (`StockService.get` when Yahoo does not answer: no figures, `error` and `errors` text), `news_error` (`news_for` over a feed that failed: no items, the engine's `errors`), `news_partial` (one item and an error beside it), `insider_error` (the insider book kept from an earlier read with the latest read's `error` beside the rows).
`/api/news` can be a paid call: `news.news_for` starts the headline tagger in the background on every read when `NEWS_TAGGER` resolves to a real tagger (`claude` is paid), and `/api/state` does not say which is set, so the drawer reads the news only when the person presses Show news.

What the engine does not supply, so the card does not show it: a checklist score or a buy verdict (the old page works one out in the browser; this one shows only the engine's momentum word, its summary text, its band note and its buy-rule flags and reasons).
`/api/lookup` can use one of Groww's daily logins when Groww is set up; the page sends it only when the owner presses Look up, presses Enter or chooses a suggestion, never from typing, the address or page load.

## How `node tools/next_check.js --stage6` uses the fixtures

Nothing is edited except the mode and the stop. Deals and orders (`dealsAnswers`): `/api/approvals` is `deals-approvals.json`'s `dry` (states `dry`, `stopped`, `unknown`, `refused`, `full`, `filtered`, `failing`), `live` (`real`, `keys`), `auto` (`autotrade`: the dry book read with AUTO_TRADE on) or `off` (`{"on": false}`); `/api/state` is `deals-feeds.json`'s `state` with `state_live` (or `state_halted` for `stopped`) laid over its mode, settings and halt; `/api/insider`, `/api/big-money` and `/api/trade-worst` are `deals-feeds.json`'s `insider` (500 in `failing`), `funds` and `worst`; `/api/freshness` is `overview-live.json`'s. The only POST answered is Review, with `review_ok` or `review_live_ok` plus the offer it was asked about, and, in `unknown` and `refused` only, one Approve answered with a made-up 500 or 400 body; every other POST, a second Approve and a Reject fail the run. AI research (`researchAnswers`): `research.json` (`state`, `state_empty`, `scorecard`, `scorecard_empty`, `approvals`) and `research-stock.json` (search, look-up, stock, candles, news, announcements, insider, funds); `/api/lookup` and `/api/news` are counted, and the run fails when either is asked outside an explicit press. `failing`, `refreshfailed` and `partfailing` answer 500 for the scorecard or the news by design.

## `strategy-accounts.json` (the Strategy lab: the friction gate and the six paper accounts)

Built by `tests/next_strategy_answers.py` (`build_accounts`), rebuilt and compared to the last digit by `tests/test_next_strategy.py`, which also rebuilds it on another date to prove no time in it
comes from the real clock (every time is the `NOW` of 15 Dec 2026 10:30 IST or a day the builder passes to `ForwardTest`). Invented names only (`SAMPLE-A` to `SAMPLE-T`; the fund is the engine's own
`MID150BEES`). The forward account's files are written by `ForwardTest(...).run(screen_fn)` with a fixed clock and invented prices (19 Oct to 14 Dec 2026, one run a Monday, the first of each month
rebalances; 10 holdings of 20 names, cost model `cost_model_for("in")`, money per account 80,000 = `settings.paper_starting_cash`, as every real account starts); the state keys are `App.snapshot()` on a practice-broker App with `ui._now` patched, cut to
`now, page, settings (nine keys), halt, forward, backtest, screen, factor_backtest, signal_lab, running_jobs, jobs, costs`. An answer that failed is `{"__error": {"status", "message"}}` as in the other files.

| key | what it is |
|---|---|
| `state_empty` | no forward file and nothing run: `forward`, `backtest`, `screen`, `factor_backtest`, `signal_lab` null, `running_jobs` and `jobs` empty. |
| `paper_new`, `paper_tripped`, `paper_unreadable` | the paper-accounts answers of the `new`, `tripped` and `unreadable` worlds (see below). |
| `state_forward_new` | one run (the build): the friction gate is not armed ("arms after 2 monthly rebalances (0 so far)"). |
| `state_forward_clear` | three monthly rebalances, the stocks rising more than the fund: armed and clear (`tripped` false); the screen reported the price-band and Indian filters as applied, so `band_filter_since` and `indian_filters_since` are 19 Oct 2026 (in the other states they are null: not applied yet). The active-share check warns (equal weights over 20 members), the others are ok or n/a. |
| `state_forward_tripped` | three monthly rebalances, the fund rising and the stocks flat: armed and tripped ("there is no return above MID150BEES to pay the charges"). `charge_share` is null, `gross_excess` negative. |
| `state_forward_unreadable` | the forward file holds invalid JSON: `forward` is `{"error": str(e)}`. |
| `state_forward_hostile` | the forward file is valid JSON whose `capital` is text; the engine's error quotes it, so `forward.error` holds `<img src=x onerror=alert(1)>`. |
| `paper` | `App.paper_accounts()`: `forward` and `model` started (each with `refs`: Nifty 50 from `state/paper_references.json`'s invented NIFTYBEES closes, and cash), `resmom` unreadable (`error` only: invalid JSON), `top10`, `brake`, `cluster` not started. |
| `paper_hostile` | as `paper` with `resmom` valid JSON whose `capital` is the markup text, so the row's `error` quotes it. |
| `state_forward_falling` | three months of falling prices (the stocks faster than the fund): a negative return, gap and worst fall; the gate is armed and tripped (no return above the fund). |
| `paper_falling` | `forward` and `model` started over the same weeks of falling prices against a Nifty 50 that also fell: negative `strategy_return`, `gap`, `strategy_max_drawdown` and `refs` gaps. |
| `paper_none` | nothing started: six rows of `key, title, about, started: false`. |
| `paper_failed` | `{"__error": {"status": 500, "message": "OSError: the forward folder could not be read (fixture)"}}` (the shape of a 500 `{"error": ...}`). |

What the engine does not supply, so nothing is invented: a holding has no company name (`ForwardTest.summary` gives `symbol, qty, avg, price, value, weight, pl`), so no holding carries markup;
the markup is in the one place the engine passes file text through, the error text of an unreadable account.

## `strategy-backtest.json` (the Strategy lab: the portfolio backtest and its luck checks)

Built by `build_backtest` in `tests/next_strategy_answers.py`, rebuilt and compared to the last digit by `tests/test_next_strategy.py` (also on another date, with the engine's modules seeing 2031). Every record time is the build clock's
(`TICK0` 09:00 IST on 15 Dec 2026 plus whole seconds: `ui._now` is patched and each Job's own start time, which the engine reads from the real clock, is set by the builder). Invented names only (`SAMPLE-A` to `SAMPLE-V`, "Sample Company A");
the funds are the engine's own `MID150BEES`, `NIFTYBEES` and `^NSEI`. The price source is invented daily bars to 14 Dec 2026 (a slow swing and a fast one per symbol over a drift), read through `App.research_prices`.

| key | what it is |
|---|---|
| `state_factor` | `App.snapshot()` (cut as in `strategy-accounts.json`) after `App.start_factor_backtest("NIFTYMIDCAP150", 5, 2)` finished: `run_factor_backtest`, then `validate_factor_backtest` over the neighbouring sizes 10, 20 and 30. Today's members only (`point_in_time` false). The strategy beat the index fund over the period and the engine's own verdict is "no edge". |
| `state_factor_pit` | the same with an invented `Membership` (SAMPLE-S replaced SAMPLE-U before the first rebalance; SAMPLE-T replaced SAMPLE-V in March 2026): `point_in_time` true, SAMPLE-V a later-dropped member with no price history. The membership warning (so the caveat) and the missing-history reason carry markup. |
| `state_factor_novalidation` | `validate_factor_backtest` patched to raise: the engine stores `validation: null` and the result still stands. |
| `state_running` | an earlier finished portfolio backtest, a good screen, a failed screen (`ValueError` from `load_universe`, markup in its text), then a second portfolio backtest held part-way through reading: `running_jobs` holds it with the engine's own "Reading history 5 of 22 stocks", `jobs` is oldest first (the held run has `ok: null`), and `factor_backtest` is still the earlier result. |
| `validation_skill`, `validation_luck`, `validation_noedge` | `validate_factor_backtest` itself over invented monthly curves (72 months from 80,000: a fund curve and a curve per portfolio size 10, 20 and 30 that is the fund's month plus an edge plus a wobble): the engine's own `_verdict` gives "likely skill", "could be luck" and "no edge". |
| `validation_short` | the same over six months: five monthly returns, so `monte_carlo` is null. |

What the engine does not supply, so the page shows "Not available" or says so: a signal-lab trial count when the lab has not run, a verdict for a result whose luck checks raised, and the leakage test, sealed holdout and overfitting check (command line only).

## One engine world per answer pair

Each state answer of `strategy-accounts.json` is paired with the paper-accounts answer of the SAME world (one state directory read twice, `App.snapshot` and `App.paper_accounts`), so the forward test is started in both or in neither with the
same figures: `state_empty` / `paper_none`, `state_forward_new` / `paper_new`, `state_forward_clear` / `paper`, `state_forward_tripped` / `paper_tripped`, `state_forward_falling` / `paper_falling`, `state_forward_unreadable` / `paper_unreadable`,
`state_forward_hostile` / `paper_hostile` (`WORLDS` in `tests/next_strategy_answers.py`). `paper_failed` is a failed read of the route beside a fine state answer. In `strategy-backtest.json` each `state_factor*`, `state_running` has its `paper_factor*`,
`paper_running` (the clear world, then the portfolio backtest run on the same server). `tests/test_next_strategy.py`, the harness and `--stage7` check the pairs.

## `strategy-tools.json` (the Strategy lab: the signal lab, the factor screen and the investor deals backtest)

Built by `build_tools` in `tests/next_strategy_answers.py` (rebuilt and compared with a float tolerance by `tests/test_next_strategy.py`, also from the build clock alone). Every state is the `clear` world of `strategy-accounts.json` (forward and model accounts
started), so the paper-accounts answer that goes with each is the accounts fixture's `paper`; the tool runs are made on the same server through `App`: an invented price source with a drift, two swings and a seeded day-to-day noise per symbol
(`_Research(noise=0.03)`), `load_universe` patched to 20 invented members (SAMPLE-D is "Sample Bank", SAMPLE-E's company name carries markup), the bands and filters books of `tests/next_research_answers.py` and, for the quality screen, a fake
fundamentals provider whose results go through the engine's own `parse_summary`. Invented names only; deals are two followed investors, `Sample Investor One` and `Sample Investor Two`, and the engine's own label `All followed`.

| key | what it is |
|---|---|
| `signal_verdicts` | `signal_lab._summarise` itself over invented IC and spread lists, one summary per verdict word: predictive, could be luck, too small to trade (a positive spread that does not beat the charges), reversed, no edge, and not enough data (only `{periods, verdict}`). |
| `state_signals` | `App.start_signal_lab("NIFTY50", 2, [5, 20, 60])` finished: 13 signals plus the walk-forward model at three horizons (the model has no 60-day result: too few periods), `index_timing`, today's members only. `state_signals_pit` has an invented `Membership` whose warning carries markup. |
| `state_screen` | `App.start_screen("NIFTYMIDCAP150", 10)`: the price-band and Indian filters books are active (one stock skipped for a price band, the pledge list missing). `state_screen_quality` is `start_screen(..., 20, quality=True)`: the overlay excluded three stocks (a loss-maker among them: the engine drops excluded rows from `top`, so only the count reaches the page), a bank whose debt is not counted. |
| `state_deals_one`, `state_deals_all`, `state_deals_unpriced` | `App.start_backtest("Sample Investor One", 365, (5, 20, 60), 55.0)` over invented NSE deals (13 deals, one with markup in its `size`); the same for `"All followed"` (26 deals, `summary.investors` has both investors); deals dated after the last price (none priced, `error` on each). |
| `state_tools_failed` | a good screen, signal lab and deals backtest, then the signal lab (markup in its message) and the deals backtest failed: `jobs` oldest first, the earlier results still in the state. |
| `state_tools_running` | the same three results, then a signal lab held part-way: the dashboard gives it no progress function, so its `running_jobs` message is empty. |

What the engine does not supply, so the page shows "Not available" or leaves it out: a reason for an excluded screen row (`excluded` is on rows the screen drops), a deals histogram (today's page subtracts the cost in the browser; the engine's own post-charges means, medians and hit rates are shown instead), a share of resamples past a loss limit.

## `replay-home.json` (the Replay page, home: the list of replays, the New replay form and the start jobs)

Built by `build_home` in `tests/next_replay_answers.py` with the real replay engine (`ReplayApp`, `Trial`, `list_trials`, `App.run_background`) over fakes: invented prices for `SAMPLE-A` to `SAMPLE-E` and the three index
symbols (`path()` of `tests/replay_fakes.py`), an invented index membership (`Sample Company A` to `E`), a fake news client and a fake deals fetcher. No real broker is built, nothing touches the network, and the
only clock is the builder's (`ui._now` ticks one second at a time from 15 Dec 2026, 09:00 IST; the replay engine's own "today" is 9 Oct 2026), so a rebuild is the same on any day. Every answer is taken through
`ReplayApp.route(method, path, query, body)`, the engine's own router, so the shapes, status codes and error words are the engine's. `tests/test_next_replay.py` rebuilds the file (also while the engine sees another
year as today) and compares it, to a float tolerance, with the saved one. A failed read is written `{"__error": {"status", "message"}}`.

| key | what it is |
|---|---|
| `meta` / `meta_ready` | `GET /replay/api/meta`: the earliest start (`2021-01-04`), the engine's today, the six universes, `claude_ready` false (no key) / true (a key set). |
| `trials_none` | `GET /replay/api/trials` with no replay yet: `[]`. |
| `trials` | the same with three replays, newest replay date first: `Sample replay two` (fresh, universe NIFTY50, dividends as cash), `Sample replay one` (one practice buy, then stepped a month: its three returns are fractions since the start) and a replay whose name is the markup `<img src=x onerror=alert(1)>` (the engine passes a hostile name through as text), ended. `ended` is the end day or null. |
| `trials_failed` | the same route when the list cannot be read: 500, `OSError: ...`. |
| `create_job` | the job route's answer for a start held part-way in the fake screen: `kind: "replay_create"`, `ok` null, the engine's own progress words. (The 202 answer of the POST is the same `Job.to_dict()`; its words depend on thread timing, so the held job is read through the job route.) |
| `create_done` | the finished start: `ok` true, `message` "Replay Sample replay one started on 2021-03-15", `result: {slug}`. |
| `create_failed`, `create_bad_start` | finished starts that failed, in the engine's words: "a replay called sample-replay-one already exists", "pick a start date in the past". |
| `create_refused` | the answer a start gets, 202 with `ok: false`, `finished_at` set and "A replay step is still running (started 03:30 UTC); try again when it finishes.", while a replay step holds the one exclusive job slot. A refused attempt is never recorded, so its `id` is the id the next real job gets: `create_job` has the SAME `id` on purpose, and the page must never follow a refusal. |
| `job_missing` | `GET /replay/api/job/999`: 404 "no such job". |

What the engine does not supply, so the page shows "Not available": a return for a replay whose value is null (the list gives only the three fractions since the start, no money figures and no company names).

## `replay-trial.json` (the Replay page, an open replay: controls, race, summary, Scorecard, What happened next, Deals you could have followed)

Built by `build_trial` in `tests/next_replay_answers.py` with the same real engine and fakes as `replay-home.json`, over an invented market in which `SAMPLE-C` falls by almost half on 15 Jul 2026 (the agent's trailing stop sells
it) and `SAMPLE-E` stops trading on 30 Jun 2026. Replays start on 1 Jun 2026 (the engine's today is 9 Oct 2026); `ended_long` starts on 1 Sep 2025 and steps a year. A fake Anthropic client answers one ask; a fake deals fetcher
returns bulk deals by `SAMPLE INVESTOR ONE` and `TWO`; nothing touches the network; the clock is the builder's. A failed read is `{"__error": {"status", "message"}}`. Markup (`<img src=x onerror=alert(1)>`) is in the stepped
replay's name, in Claude's summary and in SAMPLE-D's company name in the picks.

| key | what it is |
|---|---|
| `fresh` | the snapshot of a replay just created: one race point, `summary` null, `picks` set. |
| `stepped` | two monthly steps, practice buys and a sell, a stop by the agent, the engine's summary, one Claude entry, a `blind_test` read from a saved report; not ended (`scorecard` and `next` null). |
| `stepped_suspended` | a practice holding of SAMPLE-E more than 7 days after its last trade (`suspended` true). |
| `ended`, `end_answer` | the same kind of replay ended: the Scorecard with graded Claude rows and `next` (rupee curves after the end). `end_answer` is what `POST end` answers, `ended` what a later read answers. |
| `ended_offline` | the ended replay reopened by a ReplayApp whose price source cannot be read: `next` is `{error}`. |
| `ended_long` | an ended replay of more than a year (the Scorecard's a-year figure shows). |
| `busy`, `step_busy` | 409 in the engine's words, "A step is running for this replay; try again when it finishes.", for the snapshot and for a second step. |
| `missing` | 404 "no such replay". |
| `step_job`, `step_running`, `step_done` | one step: the POST's answer, the job route's answer while it runs (the engine's own progress words) and when it is done. They share one id and start time. |
| `step_failed` | the job route's answer when the price download fails: "RuntimeError: Price data could not be loaded for SAMPLE-B: ...; nothing was changed — try again". |
| `step_refused` | a step refused while another job holds the engine's one exclusive slot: 202, `ok` false, `finished_at` set, not recorded. |
| `step_ended_refused` | a step on an ended replay: the route answers 202 and the job fails with "this replay has ended; it is read-only" (the plan said 400; the engine does it this way). |
| `followed`, `followed_none`, `followed_not_ended` | `GET deals-summary` of an ended replay with priced deals, with none public, and asked before the end (400). |
| `state_running`, `state_halted` | `App.snapshot()` cut to `now`, `halt`, `running_jobs`: a replay step running, and the kill switch engaged. |
| `order_buy`, `order_sell` | `POST order` answers (200): a practice buy of 3 `SAMPLE-A` and the sale of them, `{ok: true, order}`; the order has the keys of `LocalPaperBroker.submit_order` (a sale adds `avg_entry_price`, `realised_pl`, `long_term`). Built in their own replay, so no snapshot above changes. |
| `order_refused_suspended`, `order_refused_ended` | `POST order` refused (400) in the engine's words: a buy of `SAMPLE-E` more than 7 days after its last trade ("SAMPLE-E last traded 2026-06-30: it is suspended or delisted on the replay date"), and an order on an ended replay. |
| `autostop_on`, `autostop_ended` | `POST auto-stop` turning auto-sell on (`{ok: true, auto_stop: true}`) and on an ended replay (400). |
| `deals` | `GET deals?days=30` on 1 Aug 2026: two followed investors, a purchase, a sale and a purchase that carries no price (`price` and `value` null), each with the keys of `deals.deal_row`; nothing reported after the replay day. |
| `deals_none`, `deals_unavailable`, `deals_failed` | the same read with no followed deal public (`deals: []`), with no deals feed (`available: false` and the engine's note "Disclosed deals in Replay cover the Indian market (bulk, block and insider filings)."), and failing (500, "OSError: ..."). |
| `lookup_price` | `GET lookup?ticker=SAMPLE-A&news=0` on 1 Aug 2026: the order box reads `price` (and checks `today` is the replay day). |

The deals and orders of task 5 are built in replays of their own (after everything above), with a fake fetcher that returns three bulk deals; the 202 answer of a step is taken with its job's thread held, so it never depends on thread timing.

## `replay-tools.json` (the Replay page: look-up, position size, trade cost, the two research tools, Claude's earlier answers)

Built by `build_tools` in `tests/next_replay_answers.py` with the same real engine and fakes as `replay-trial.json`, in replays of their own over the open replay's invented market plus `SAMPLE-F`, which lists on 1 Sep 2026, a month
after the replay day. Every answer is taken through `ReplayApp.route`. The replay day of the reads is 1 Aug 2026 (two monthly steps from 1 Jun 2026); the replay holds 10 shares of `SAMPLE-A`. A fake NSE announcements client,
a fake deals fetcher and a fake Anthropic client stand in for the network; nothing else is invented by hand. `tests/test_next_replay.py` rebuilds the file (also while the engine sees another date) and compares it to the last digit.

| Key | What it is |
|---|---|
| `lookup` | `GET lookup?ticker=SAMPLE-A&news=0`: `price`, `momentum` and the engine's own `momentum_summary`, 252 days of `history` (`d`, `c`, `ma200`), `announcements_pending: true`, and `position` (`qty`, `avg_entry_price`, `stop`) because the replay holds the stock. |
| `lookup_unlisted` | the same for `SAMPLE-F` before its listing: `history` empty, `price` null, no `position`, and the engine's clocked words ("... not listed until 2026-09-01") in `momentum` and `momentum_summary`. |
| `lookup_bad` | text that is not a ticker: 400 in `check_ticker`'s words. |
| `news` | `GET news?ticker=SAMPLE-A`: three announcements (`at`, `category`, `text`, `file`): a file under `https://example.invalid/`, a `javascript:` file (never a link) and one whose words carry markup. `news_error` is the engine's `announcements_error` when the NSE client fails. |
| `deals_stock` | `GET deals?days=90&ticker=SAMPLE-A`: every investor's deals in the one stock that were public on the replay day, one with no price and one by an investor that is not followed. |
| `size`, `size_warning`, `size_zero`, `size_bad` | `GET size`: a share count (with `name_today`, `round_trip_cost`), a stock that stopped trading (the engine's `warning`), a limit too small for one share (`qty` 0 with the engine's `basis`; the engine's `reason` key exists only for a replay with no equity, which a replay cannot reach, so the model test builds that shape by hand and a Python test ties it to `position_size`), and a risk of 0 (400). |
| `cost`, `cost_bad` | `GET cost?amount=25000` (every charge on the buy and the sell, `charges`, `charges_bps`, `total`, `total_bps`, `slippage_bps_one_way`), and an amount of 0 (400). |
| `tool_job` | the 202 answer of `POST tool`: kind `replay_tool`, `ok` null, message "". The job's thread is held until this answer is taken, so it never depends on timing. |
| `tool_busy`, `tool_step_busy` | 409 in the engine's words: a look-up while a tool holds the replay's lock, and a tool while a step holds it. |
| `tool_done_signal`, `tool_done_factor` | the job route's answers when each tool is done ("signal lab as of 2026-08-01 finished"). |
| `tool_refused` | a tool while a replay start holds the engine's one exclusive slot: 202 with `ok: false` and a finish time, not recorded, so its `id` is the id the next real job gets. The page never follows it. |
| `tools`, `tools_none` | `GET tools`: both results (`date`, `years`, `text`, `result`) made on the replay day, and none (`{}`). Memory only, lost when the dashboard restarts. |
| `claude_none`, `claude_two`, `blind_partial` | snapshots: no earlier answer and no key, two earlier answers (one per replay day, both `hindsight: true`) with a complete blind test, and an interrupted blind test whose verdict ends "(partial, 2 of 5 cases)". |
| `ask_answer`, `ask_snapshot` | `POST ask` with the stock `SAMPLE-A` through the real `claude.ask` and the fake Anthropic client (the entry: `date`, `summary`, `recommendations`, `model`, `hindsight: true`), and the replay read after it (one earlier answer, `claude_presses` 1). One paid call each time in real life; here the fake client counts them. |
| `ask_no_key`, `ask_ended`, `ask_busy` | the refusals of `POST ask`: no key (403 "Ask Claude needs ANTHROPIC_API_KEY in .env"), the replay has ended (400 "this replay has ended; it is read-only"), and a step holds the replay's lock (409 "A step is running for this replay; try again when it finishes."). |

What the engine does not supply, so the page shows "Not available" or nothing: the company's name in a look-up (`name` is always null), a price on a deal that carries none, an ATR for a stock with too little history.

## The Screener fixture (`screener.json`, stage 8b)

One file, one key per answer of `GET /api/screener?universe=<KEY>` (the method the route calls is `App.screener_data`), built by `tests/next_screener_answers.py` with a real
`ScreenerService` over fakes (invented bars, fundamentals, a price-band book and a buy-filter book in the engine's words, and the engine's own `TradingViewColumns` over a fake
session, so `parse_scan` and `summary_label` made the TradingView columns). `generated_at` is stamped by a datetime fixed at 15 Dec 2026, 10:30 IST, every clock the service reads is
fixed, and the list that is still filling is held on a `threading.Event` the builder sets (one worker, the held stock last, so every stock before it is stored when the read reaches
it). `tests/test_next_screener.py` rebuilds the file and compares it to the last digit, on any date. A failed read is the `{"__error": {status, message}}` form of the other fixtures.

| key | what it is |
|---|---|
| `first` | the first read of a list: `loading` true, `pending` 1, no rows (the list itself is not here yet) |
| `pending` | six stocks: four priced (their `mom_score` is relative to those four), `SAMPLE-X` failed with the engine's words, `SAMPLE-E` held; no company figures yet (the fill reads them only after every price), so `pending` is 6 and every `pe` and `market_cap_cr` is null |
| `complete` | the same list once the held stock arrived and the fill finished: `pending` 0, every `mom_score` different from `pending`'s (the fact the page's "wait for the whole list" rests on), buy filters (one ASM flag, one price band, the engine's note that pledge data is missing), and TradingView columns including the Summary words the page leaves out |
| `stale` | the same list with the newest bar dated 26 Sep 2025 |
| `dead` | `NIFTY100` whose list could not be read: `error` "ConnectionError: NSE did not answer (sample)", no rows |
| `holdings`, `holdings_empty` | the lists made from saved state: two held stocks (one from the saved account snapshot, one from the practice account), and nothing saved. (The `deals` and `deals_empty` states of the followed-investors list were removed on 18 Dec 2026, when the owner took that list off the new Screener; the engine still has the list, and a row's `deal` and `deal_who` stay in `complete`: `SAMPLE-C`.) |
| `us`, `uk_dead` | other markets, each with the engine's `market` block (`market_info`): three US stocks with their currency, and a UK list that could not be read |
| `tv_off`, `tv_backoff`, `tv_refused` | the engine's three other TradingView states (`tv.state`); no `tv_*` field in any row |
| `sample` | the offline sample dashboard's answer (`ui --demo`): no `total`, `generated_at` or `filters_note` |
| `bad`, `failed` | the real handler's 400 for an unknown list (its own words), and the client's words for a server error |

Markup (`<img src=x onerror=alert(1)>`) is in one company name, one industry and the followed investor's name: the places the engine passes text through.

### What the engine does not supply (so nothing is invented)

- A company figure while a price read is held: `ScreenerService._fill` reads the figures only after every price, so no P/E or market cap exists in `pending`.
- A reason for a list that is slow to fill, a stock count other than `total`, a "last updated" per stock (only `as_of`, the day of the newest bar).
- A TradingView Summary the page may show: the engine sends it (`tv_summary`, `tv_summary_label`) and the page drops it by design.

## The System health fixture (`health.json`, stage 9 part B)

One file, one key per state of the page. Each state holds the four reads of the page and the shell's shared state read: `health` (`GET /api/health`, `App.health`), `freshness` (`GET /api/freshness`,
`App.freshness`), `integration` (`GET /api/integration`, `App.integration`), `approvals` (`GET /api/approvals`, `App.approvals("state")`, with `LIVE_APPROVAL` on and the paper scorecard replaced by a fixed invented
one) and `state` (`App.snapshot()` cut to `now`, `halt`, `day_brake`, `live_orders` and the two saved-file switches the page does not use). `tests/next_health_answers.py` builds each state in its own folder, with the
files the real watch service, pre-market check and Groww login code write, and reads them back through the engine's own answers; every clock is fixed (Tuesday 15 Dec 2026, 11:00 IST, or 20:00 the same day), the NSE holiday list
is loaded empty, nothing is waited on, and a temp folder in an engine text is written as `state`. `tests/test_next_health.py` rebuilds the file and compares it to the last digit (`tests/next_fixture_compare.py`), on
any date, with a Groww client, the AI and the kill switch trip-wired and the network guard on. A failed read is the `{"__error": {status, message}}` form of the other fixtures.
To rebuild it on purpose: `python -m tests.next_health_answers`.

| key | what it is |
|---|---|
| `healthy` | every source ok, the watch seen 40 s ago, the pre-market check passed at 08:35 (11 passed, 1 skipped: the paid Claude step is off) |
| `late` | the deals and the news sources last worked three hours ago: two rows `late`, `needs_you` 2 |
| `failing` | the NSE circuit breaker is paused (a back-off on every NSE row, each `failing`), and the BSE deals source recorded a failure |
| `unknown` | market open, no heartbeat file: the watch row and `watch_status` are `unknown` |
| `never_run` | BSE announcements never ran on this machine: `unknown`, with the engine's sentence |
| `unreadable` | the heartbeat and the pre-market result are damaged: both rows `unreadable`; `watch_status` `unreadable`; the integration answer `unreadable: true` and `last: null` |
| `runs_unreadable` | `source_runs.json` is damaged: ten rows `unreadable` |
| `closed_seen`, `closed_dead` | 20:00, heartbeat 2 minutes old ("Market closed. Last seen 19:58 IST (2 min ago)."), and 6 hours old (`late`, "No heartbeat since 14:00 IST (6 h ago). ...") |
| `halted` | `state/HALT` written, and a waiting raise of the budget that the engine cancelled when the budget was read (`raise_cancelled_note`) |
| `day_brake`, `day_brake_unknown` | live orders on (settings only; the app has its own practice broker): the brake on at 3.8 %, and the brake that cannot be measured (`unknown: true`) |
| `damaged_money` | `live_budget.json` cannot be read: `buys_off` and `budget.unreadable` in the engine's words |
| `canary_failed`, `canary_skipped`, `canary_unreadable`, `damaged_flag` | the pre-market check failed (failure record written by `integration.set_flag`: `canary` holds buys), passed with five steps skipped (7 passed, 5 skipped), its result file damaged, and its failure record damaged (a folder: buys held, the row `unreadable`) |
| `token_times`, `token_expired` | Groww configured, only the saved token's times known (valid, and expired), no login sent today |
| `logins_amber`, `logins_red`, `logins_stopped` | 110, 141 and 146 token requests today (the engine's levels `amber`, `red`, `stopped`); `stopped` makes the Groww row `failing` |
| `logins_unreadable`, `logins_skipped_lines` | the login log cannot be read (`unreadable` true), and a log with two lines that are not entries (`skipped_lines` 2) |
| `logins_this_process` | the log reads fine but this process could not write a request down: `this_process.uncounted` true and the engine's note |
| `cooldown` | Groww refused a login: token requests paused until 11:40 IST |
| `nothing_recorded` | an empty state folder: two rows `unknown`, fourteen `late`, one `ok` (the NSE daily file, "none needed is normal"), `needs_you` 16; the pre-market line "Integration: not run yet" |
| `hostile` | markup in the places the engine copies text from a file: a step detail, a failure record, a source's error, the stop's author |
| `failed_reads` | HAND-MADE: every read failed (the shell's own failed-read shape; nothing from the engine) |
| `unknown_status`, `fields_missing` | HAND-MADE variants of `healthy`, each carrying `__variant`: a status word a newer engine might send (`quarantined`, `paused`), and answers with fields the engine normally sends removed |

What the engine does not supply, so the page shows "Not available" or nothing: a time of last success for a source that never ran, a day brake figure when the brake cannot be measured, a token's age in a word the page could not make (it uses the engine's `age`).

## The Settings fixture (`settings.json`, stage 9 part C)

One file, three kinds of key, all read from the real engine over fakes (`tests/next_settings_answers.py`; rebuilt on purpose with `python -m tests.next_settings_answers`). Each key is built on a state folder of its own with a
real saved `.env` written for the state, a fixed clock (Tuesday 15 Dec 2026, 11:00 IST), the NSE holiday list saved (never fetched), a practice broker (never "groww": a state that needs "real orders are on" writes an
invented saved-token line, so the saved file reads as the Groww one, and patches the app's own "use Groww" answer), the paper scorecard replaced by a fixed invented one, and trip-wires on every Groww client, the AI and the kill
switch (a stop is a `HALT` file written the way the engine reads it). `tests/test_next_settings.py` rebuilds the file and compares it to the last digit (`tests/next_fixture_compare.py`), on any date, with the network guard on.
A temp folder in an engine text is written as `state`.

- `state_*`: `GET /api/state` cut to `now`, `halt`, `day_brake`, `live_orders`, `settings` (with `real_orders_persisted`, `auto_trade_persisted` and the eight `safeguards_persisted` rows the engine reads from the saved file)
  and `connections`.
- `appr_*`: `GET /api/approvals` (`live_approval.api_state`).
- the rest: ONE request each through the real server handler on 127.0.0.1, as `{status, body}`: the handler's own JSON (an error is `{"error", "needs_word"?}`). The preview is the offline sample's email, with the engine's own
  "Unavailable" sections; the pre-market check's thread is a stand-in that does nothing (the real check reads outside services).
- `failed_read`, `timed_out`: HAND-MADE (each carries `__variant`): the shell's own failed-read and timed-out shapes.

| key | what it is |
|---|---|
| `state_plain` | recommendations only, real orders off in the saved file; two followed investors; every safeguard as the engine defaults it (the GTT stop-loss is off by default) |
| `state_real_off` | real orders on in the saved file, automatic trading off (`real_orders_persisted` true, `mode` live) |
| `state_armed` | both on: the saved file would place real orders by itself |
| `state_halted` | `state/HALT` written: `halt` holds the engine's stop sentence |
| `state_mixed` | `PRICE_BAND_FILTER` written in two cases that disagree: the safeguard reads `on: null` (the file reads differently on Windows and Linux) |
| `state_unreadable_env` | the saved file cannot be read (a folder here): every safeguard is `on: null`, the two order flags fall back to memory |
| `state_bad_email` | an old `NOTIFY_EMAIL_TO` that is not an address (a saved value is never judged again) |
| `state_alerts_set` | a webhook, a Telegram token and chat and a heartbeat saved (the engine sends only `*_set` flags for the secrets), the price-band filter and the T1 guard in their less safe positions, TradingView not allowed |
| `state_hostile`, `state_halted_hostile` | markup in a followed investor's name, and in the stop's author |
| `appr_off`, `appr_dry_not_green`, `appr_dry_green_no_flag`, `appr_dry_green`, `appr_live` | approvals off; a scorecard not green; green but real orders switched off; green and everything met; real orders enabled |
| `appr_pending_raise`, `appr_halted_cancelled`, `appr_damaged_budget`, `appr_hostile` | a waiting raise of the budget and of the per-order limit; a raise the engine cancelled because of the stop (its note); an unreadable budget file (`unreadable`, `buys_off`); markup in the scorecard's words |
| `save_*` | a settings save: ok, needing REAL, needing OFF, with OFF, refused while stopped (switching automatic on, switching a filter off), allowed while stopped (lowering), a bad address, a webhook that is not https, the file saved but memory not (`warning`) |
| `enable_*`, `disable_*` | Enable real orders: ok, no word, scorecard not green, automatic trading on, real orders off in `.env`, stopped; Disable (always allowed) |
| `budget_*`, `max_*` | lowering, raising without the word, raising with it (waiting, `applied: false`), refused while stopped (raise), allowed while stopped (lower); the per-order limit over its cap |
| `run_*`, `preview_*`, `forget_*` | the pre-market check: started, already running, refused while stopped; the offline sample's email preview and a preview already being built (409); forgetting seen deals, refused while stopped |

## `practice-state.json` and `practice-answers.json` (stage 9b, part 1: the practice side)

Both are read from the real engine over fakes (`tests/next_practice_answers.py`; rebuilt on purpose with `python -m tests.next_practice_answers`). Every entry is ONE request
through the real server handler on 127.0.0.1, sent to the practice address (`/demo/api/...`) of a real `App` whose practice account is a `LocalPaperBroker` on a temp folder. What is
invented: the prices (a table changed by hand), the price bars, the company names, the price-band and buy-filter lists (written with `BandBook.save` and `FilterBook.store`) and the
Groww holdings read (`runner._assemble` over invented rows, in place of `read_groww_portfolio`). The stop-loss sale and the limit fill are one pass of the engine's own
`PracticeStopChecker.check_once`, called by hand. Clocks: the account opens on 10 Jun 2025, most orders are placed on Mon 14 Dec 2026, the answers are read on Tue 15 Dec 2026, 11:00 IST;
order ids are counted from a fixed start. The build fails on any Groww client, any broker or notifier the engine tries to make, and any connection that leaves the machine.
`tests/test_next_practice.py` rebuilds both files and compares them to the last digit, and checks every key set against the engine again.

- `practice-state.json`: `GET /demo/api/state` (`App.snapshot` on the practice child app) cut to `now`, `page`, `halt`, `live_orders`, `settings` (a subset), `connections`, `account`,
  `positions`, `performance`, `bands`, `broker_error`, `practice_tax` (`taxes.fy_summary`), `copy_info`, `limit_orders` (`LimitBook.orders`), `stop_sells`, `stop_fills`, `orders`.
  `full`: five positions (a trailing, a fixed and a percent stop, and two copied from Groww with no stop, one of them ticked "held more than a year"; SAMPLE-D was bought more than a
  year earlier), five limit orders (two waiting, one of them with the engine's reason for not filling; one filled, one cancelled, one expired), one sale made by a stop, one practice sale.
  `empty`: a fresh account. `halted`: a small account while `state/HALT` is set.
- `practice-answers.json`: each POST's answer (`order_filled*`, `order_waiting*`, `order_filter_override`, `cancel_ok`, `stop_saved`, `close_ok`, `preview_*`, `sell_ok`, `sell_capped`,
  `copy_ok`, `copy_again_ok`, `reset_groww_ok`, `reset_ok`, `halted_cancel_ok`, `halted_stop_ok`), each refusal in the `__error` form with the flags the engine sends beside its words
  (`halted_*` 403; `order_live_address` 403, the same order on the Live address; `order_filter_warning` 409 with `filter_warning`; `copy_needs_confirm` 409 with `needs_confirm` and
  `copied_on`; the rest 400: price band, foreign stock, no amount, not held, more than held, no cash, a stop that would sell at once, Groww not linked or not answering), and
  `GET /demo/api/size` and `GET /demo/api/lookup` (without `history` and `momentum`) for the order form.

What the engine does not supply (so the practice portfolio shows "Not available" and says so): an invested total, a "value now" total and a profit-or-loss total of the open positions,
a position's invested amount, and a total of the stop-loss sales. Today's page works each of these out in the browser. The account total, the cash and the since-start figure are the
engine's own (`account.equity`, `account.cash`, `performance.pnl`, `performance.pnl_pct`), and so are each position's value and profit or loss (`market_value`, `unrealized_pl`).

## `research-sends.json` (stage 9b, part 2: dismiss and restore, the position size, the trade cost)

Read from the real engine over fakes (`tests/next_research_sends_answers.py`; rebuilt on purpose with `python -m tests.next_research_sends_answers`). Every entry is ONE request
through the real server handler on 127.0.0.1, sent to the Live address (`/api/...`), as the new shell sends it. The world is the practice builder's (`World` in
`tests/next_practice_answers.py`: a local practice account, invented prices and bars, invented company names, a hand-set clock, Tue 15 Dec 2026, 11:00 IST). The Live app of that
world has no Groww key and real orders off, so its account is the practice account and the size answers are sized on it. The recommendations are stored by the engine's own
`State.record_recommendation` (each with its time passed in) and one is dismissed by `State.dismiss_recommendation`. The build fails on any Groww client, any broker or notifier
the engine tries to make, and any connection that leaves the machine. `tests/test_next_research.py` rebuilds the file and compares it to the last digit, and checks every key set
against the engine again (`risk.position_size`, `costs.cost_quote_for`, the handler's own lines).

- `state`, `state_dismissed`, `state_restored`: `GET /api/state` cut to `now`, `page`, `halt`, `live_orders`, `settings` (a subset), `account`, `recommendations`, before anything,
  after the dismiss of number 1 and after its restore. Six recommendations, newest first, each with the engine's `index`: a buy and a sell with a suggested amount, a buy and a sell
  without one (`suggested_notional_usd` 0.0, as the agent's tool stores it), a buy with an amount that was dismissed earlier, and a watch note. (The general note on `PORTFOLIO` is
  in `research.json`.)
- `dismiss_ok`, `dismiss_again`, `restore_ok`: `{"ok": true}`. `restore_not_dismissed`, `dismiss_bad_index`, `restore_bad_index`: `{"ok": false}`, with HTTP 200.
  `dismiss_no_index`: the handler's 400 for a body with no index, in the `__error` form.
- `size_ok`: `GET /api/size?ticker=` (`App.size_quote`: `risk.position_size` plus `ticker`, `equity`, `name` and `round_trip_cost`). `size_zero`: no shares and no reason (the price
  is above the most the engine puts in one stock). `size_will_not`: no shares, with the engine's `reason` (no price). `size_unknown`: a stock code it has no price for, the
  handler's 400. `size_no_ticker`: its 400 for no stock code.
- `costs_ok`, `costs_small`: `GET /api/costs?amount=` (`costs.cost_quote_for`), every line of the buy and the sell breakdown. `costs_zero`, `costs_not_a_number`: its 400s.

## `ask.json` (stage 9b, part 3: the question box, the share search, today's news)

Read from the real engine over fakes (`tests/next_ask_answers.py`; rebuilt on purpose with `python -m tests.next_ask_answers`). Every entry is ONE request through the real
server handler on 127.0.0.1: a question is `POST /api/ask` with the body the shell's client writes (`{"text"}` or `{"text", "ticker"}`), sent to the Live address, and to the
practice address (`/demo/api/ask`) where the answer differs. The world is the practice builder's (`World` in `tests/next_practice_answers.py`: a local practice account
holding SAMPLE-B and SAMPLE-E, invented prices, invented company names, a hand-set clock, Tue 15 Dec 2026, 11:00 IST). No key of any kind is set, and the Live app has real
orders off. `tests/test_next_ask.py` rebuilds the file and compares it to the last character, checks the shapes against the engine again, and fails if any fixture here
holds a key-shaped string, a settings broker with the Groww name, or a stock code that is not an invented one.

Stood in, and only this (every sentence and figure is composed by the engine's own code): the local model is a fake session that answers what the builder set (the engine's
own client class talks to it; there is no Ollama and no network); Yahoo's name search answers one invented US listing (`SAMPLEUS`); the news feeds answer invented headlines
(one with markup in its title and one with a link that is not a web address); the Screener's table is four invented rows for the two "ready" answers, and its background
fill is not started; the real portfolio is the dashboard's cached read (`App._my_portfolio`), set by hand, with invented holdings. The build fails on any Groww client, any
broker or notifier the engine tries to make, the Claude client, and any connection that leaves the machine.

- A stock: `stock` (found, with three alternatives), `stock_one`, `stock_checklist` ("should I buy"), `stock_foreign` (a US listing, under the engine's `.US` suffix),
  `stock_as_typed` (one word the list does not know, taken as a code), `chart`, `size`; and asked on a stock's own page, with its code in the body: `page_details`,
  `page_chart`, `page_size`, `page_news`.
- A page: `tabs` (the eight names the engine's rules give), `tab_practice_word` (the rules read "practice" as the paper accounts), `tabs_by_model` (the three only a model
  can give: `health`, and `portfolio` and `practice`, which the engine turns into `live` and `demo`; `via` is `ollama`), `health` (`show_health`).
- The portfolio: `portfolio_live` and `portfolio_practice` (the same sentence on the two addresses: the real portfolio's cached read, and the practice account),
  `portfolio_live_open` and `portfolio_practice_open` (`args.open` true), `portfolio_today_live`, `portfolio_today_practice`, `portfolio_movers_live`, `portfolio_cash_live`
  (the engine has no cash figure: it says so), `portfolio_cash_practice`, `portfolio_not_loaded` (no cached read: the engine's own sentence, no figures).
- `ideas`; `market_open`, `market_closed` (asked at 18:05 IST), `market_us`, `market_tomorrow`; `deals`, `deals_none`; `summary` (no quotes are held: the engine says so);
  `top_ready`, `top_gainers` (the invented table), `top_loading` (no table: `loading` true, and the engine asks for the fill of its first list, not started here).
- The news as an answer (the engine only says it will be read): `news`, `news_market`, `news_stock`.
- `refused`, `refused_on_page`; `unknown` (an empty sentence), `unknown_injection`, `unknown_company`; what the fake model read: `model_stock`, `model_portfolio` (the model
  wrote a figure of its own: it is in no answer), `model_not_allowed` (it named an action outside the list: "not understood"), `model_absent` (no model was there: the engine
  still writes `via: "ollama"` on the "not understood").
- The share search (`GET /api/search?q=`): `search_matches` (eight), `search_one`, `search_code`, `search_none`, `search_one_letter`. The engine adds its own `score` to
  each row.
- Today's news (`GET /api/news/today`): `news_items` (three headlines of today, newest first), `news_one_stock`, `news_market_note` (the same list, with the engine's note
  that market headlines are not available), `news_last_day` (nothing dated today: the last 24 hours, with the note), `news_none`, `news_bad_stock` (the handler's 400),
  `news_too_many` (the eleventh read in a minute: 429).
- The refusals of a question, in the `__error` form: `too_long` (400), `bad_ticker` (400), `too_many` (429), `switched_off` (403).

## `stock-page.json` (stage 9b, part 4: the full stock drawer, and the US, UK and Japan stocks)

Built by the engine's own code over invented sources (`tests/next_stock_answers.py`; rebuilt on purpose with `python -m tests.next_stock_answers`). `tests/test_next_stock.py`
rebuilds it and compares it to the last character. The clock is 15 Dec 2026, 10:30 IST. No network, no Groww client, no AI client: the builder fails if one is touched.

- `stock_*`: `StockService.get`. `stock_nse`, `stock_bse` (the same company on the two exchanges; the NSE one's description carries markup that must stay text), `stock_fund`,
  `stock_no_holders` (NSE did not give the shareholding), `stock_part_failed` (no price history and no index list), `stock_loss` (loss-making years and quarters, one quarter with no
  sales), `stock_unread` (Yahoo failed, the other sources answered), `stock_nothing` (nothing answered), `stock_us`, `stock_uk` (priced in pence, reports in euros), `stock_jp` (60 days
  of prices, so no 200-day average).
- `candles_*`: `App.candles`. `candles_daily` and `candles_daily_bse` (1M; `position` is the one practice holding), `candles_day` (1D, 5 minute bars), `candles_week` (1W, 30 minute
  bars), `candles_us`, and the two empty answers `candles_none` and `candles_day_none` with the engine's reason. The number times of 1D and 1W are already in India time.
- `news_*`: `news.news_for` with a stand-in for the language model: `news_labelled`, `news_half` (one of three has its label), `news_unlabelled` (`tagger` is `none`).
- `search_*`: `App.search` with a market; Yahoo's name search is stood in. `search_empty` is what the engine answers both for no match and for a search that failed.

What the engine does not supply or words oddly: the market cap text is in rupees for every stock, foreign ones too; a foreign stock's shareholding says "unavailable from NSE right now",
though there never is any; the search does not say why it is empty. A result without the fan of a luck check is in `strategy-backtest.json` already (`state_factor_novalidation`).
