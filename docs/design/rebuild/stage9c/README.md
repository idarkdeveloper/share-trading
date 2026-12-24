# Stage 9c screenshots: the Run buttons of the Strategy lab

Made by `node tools/next_check.js --stage9c --shots`. The tool starts the offline sample dashboard only to serve the page files; every answer, and every answer to a start, is given by the tool
itself. The results on the page come from `tests/fixtures/next/strategy-tools.json` (built by the real engine over invented input). Every name and figure is invented; no key, account figure,
real holding, person or address is in any picture. The clock is fixed at 15 Dec 2026, 11:00 IST and the browser's own time zone is New York.

Without `--shots` the same command checks and writes nothing. With `--shots` it replaces the `run-*.jpg` files in this folder and nothing else (`tests/test_next_shots_guard.py`;
`tests/test_next_stage9c_folder.py` keeps this folder to exactly these pictures and this README). JPEG quality 60, at normal density: each picture is the window as it is.

`run-<state>-<width>.jpg`: 28 files. The four to look at first: `run-accounts-1440.jpg`, `run-accounts-390.jpg`, `run-confirm-390.jpg`, `run-finished-1440.jpg`.
Every picture also shows the bar of the eight pages, which floats over the bottom edge instead of the old menu on the left (the owner asked for it on 2026-12-24).
Nothing here is approved by the owner yet.

## What each picture shows

| name | what it shows | widths |
|---|---|---|
| `closed` | the portfolio backtest with its Run block closed, as the page opens | 1440, 390 |
| `open` | the investor deals backtest with its choices, "Another name…" chosen and its box shown | 1440, 1024, 768, 390 |
| `invalid` | two wrong choices: a sentence under each, the first one has the focus, nothing was sent | 1440, 390 |
| `confirm` | the question before a run: what it does, the choices, and the result that will be replaced | 1440, 1024, 768, 390 |
| `running` | the signal lab started: the button is off, the earlier result stays with a line about the new run | 1440, 390 |
| `refused` | the engine refused: its own words, and the button works | 1440, 390 |
| `unknown` | no answer came back: the page read the list of runs again and says what it found | 1440, 390 |
| `finished` | the run ended: one line, one short message, the new result | 1440, 390 |
| `failed` | the run failed: the engine's reason, the earlier result stays | 1440, 390 |
| `accounts` | the six paper accounts in one graph, a line for each (four of the six have invented values made in the tool) | 1440, 1024, 768, 390 |
| `backtest-lines` | the portfolio backtest with a line for each portfolio the engine stores month by month | 1440, 390 |

## What the check asserts (`--stage9c`)

Every state runs at 1440, 1024, 768 and 390 px with the rules of every stage (Tab reaches each control, outlines, 44 px, contrast, no sideways scroll, no storage).

- What each state sent is compared exactly, address and body. Only a state that names a send may make one, and none is made twice.
- `first` (no picture): with no result yet each block says "Run it" and the empty section points to it.
- `cancelled` (no picture): Cancel sends nothing, the button works and has the focus again.
- `others` (no picture): the factor screen and the deals backtest with every choice changed, both running at once; what was typed stays when the sections are drawn again.
- `halted` (no picture): with all trading stopped a run still starts, because it places no order.
- `finished` and `failed` end while the page is open and are found by the page's own 10-second read.

## Known limits

- The pictures of the earlier stages still show the menu on the left. They were not taken again; their checks were run again with the bar.
- The Nifty 50 price index has no line: the engine stores only its totals.
- No real tool ran for these pictures: no price source, no engine job. The server side is checked by `tests/test_next_strategy_sends_safety.py` with stand-ins for the four calculations.
- A run cannot be stopped once it has begun; the engine has no such address. A restart of the dashboard loses it, and the page says so.
- The choices are kept only while the browser page is open. After a reload the starting choices are back, and a run that is going is shown by its progress line without the message at the end.
- Two tabs do not know about each other: the engine refuses the same tool twice, and the second tab shows that refusal.
- A real phone or tablet, other browsers and a screen reader were not tried: Chromium only.
