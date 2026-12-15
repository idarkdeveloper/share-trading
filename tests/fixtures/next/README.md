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
| `freshness` | `GET /api/freshness` | `App.freshness` over `safety.freshness` (`watch` from `safety.watch_info`). |
| `integration` | `GET /api/integration` | `App.integration`: `enabled`, `running`, `canary`, `line` (`integration.status_line`), `last` (`integration.load_result`). |
| `health` | `GET /api/health` | `App.health` over `health.report`: `at`, `sources` (one `health._row` each), `counts`, a reduced `groww`, `halt`, `note`. |
| `approvals` | `GET /api/approvals` | `App.approvals("state")` over `live_approval.api_state`; each open offer has the keys of `live_approval.PUBLIC_FIELDS` plus `remark`. A refusal is the `__error` form. |

## What the engine does not supply (so the Overview shows "Not available")

- A day change for the whole portfolio. No GET route returns one; the old page adds up per-holding candle moves in the browser.
- A buy-filter result for a recommendation. The filters run when the recommendation is sent and are not saved with it.
- A link from a recommendation to an order or an offer. An offer carries `symbol`, `side` and `headline`, never the recommendation's `index`.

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
