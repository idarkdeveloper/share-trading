# Rebuild Stage 9b, Part 3: Search, Ask and Voice

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: planned 2026-12-23, after Part 2 was built and merged (PR #110). Tasks 1 to 4 built on 2026-12-23 (the plumbing; see "Found while building (Tasks 1 to 4)"). Tasks 5 to 7 built on 2026-12-23 (the search dialog, the answer panel, voice; see "Found while building (Tasks 5 to 7)"): built and checked in the sandbox. Task 8 built on 2026-12-23 (the browser check `--stage9b3`, the pictures in `docs/design/rebuild/stage9b-3/`, the roadmap; see "Found while building (Task 8)"). All of Part 3 is built and not approved: the owner has not looked at it yet. The calls below are mine; the owner can change any of them before or during the build. Three of them are put to the owner as closed choices ("Open decisions for the owner"); the build of Tasks 1 to 5 does not depend on the answers, Tasks 6 to 8 do.

**Goal:** the third of stage 9b's four parts (`2026-12-22-rebuild-9b-practice-side.md`): the header's search, the question box ("Ask") and voice. After it, the old page has nothing in this area that the new shell lacks, except what "What Part 3 does not do" lists.

| What | Where it lands | Sends |
|---|---|---|
| Search of shares and pages (Ctrl K) | The header's Search button, on every destination | Nothing (a read, `/api/search`) |
| A share's actions: open its page, position size, practice buy | The second step of the search | Nothing (three links) |
| Ask: a typed sentence answered by the engine | The same box; the answer is drawn in a panel under the header | `/api/ask`, or `/demo/api/ask` in the Practice view |
| Today's news on what you hold | An Ask answer, and one fixed row of the search | Nothing (a read, `/api/news/today`) |
| Voice: speak the sentence, hear the answer | A microphone button in the box; "Read aloud" on an answer | Nothing by the dashboard (see P9, P10 and D1) |

**Architecture, tech stack, task checks, house style:** as Parts 1 and 2. Services are the only files that name engine routes; pure models turn answers into words and addresses; pages draw. IIFE modules on `window.IDEV`, no build step, the strict CSP, colours only from `styles/tokens.css`, no `new Date()`, nothing kept in the browser, every engine text drawn escaped, no money figure worked out in the page. `ui.py` is not changed.

**Sources:** the old page's `palette.js`, `ask.js`, `voice.js` and `common.js`; `trading_agent/ask.py`, `ask_info.py` and the Ask, search and news parts of `ui.py`; the audit (`features.md` rows "Command palette", "Ask bar and voice", "Company suggestions"; `controls.md` lines 281 to 308 and 341 to 346; `api.md` rows for `/api/search`, `/api/ask`, `/api/news/today`; `safety.md` S45, S55); the spec's Shell (lines 326 to 330) and destinations table (339, 344); the new shell's client, research service, header and both source scans. The code was read at master 1b5cc64; the routes were not exercised. Task 2 exercises them.

---

## What today's dashboard does (checked 2026-12-23)

Line numbers are `trading_agent/ui.py` unless another file is named.

- **Ask is not Claude and costs nothing.** `POST /api/ask` (handler 3592 to 3597, `App.ask` 598 to 625) reads the sentence with fixed rules first (`ask.py` `parse_rules`, 266). Only when no rule fits it asks a local Ollama model (`ask.py` 424 to 448; `OLLAMA_URL`, default `http://127.0.0.1:11434`, `config.py` 592) to pick one intent from a fixed list. No Claude client is built anywhere on this path and no Groww call is made (`_portfolio_figures` 740 to 790 reads the cached portfolio and files on disk). The paid question box is Replay's "Ask Claude about this day", a different route that stage 8 already carried over.
- **The body** is `{"text": <string>}` and, optionally, `"ticker"` (or `"scope_ticker"`): the stock the question is asked about. Limits: text at most 300 characters after trimming (`ask.py` 25 and 496 to 497); the whole body at most 64 KB (`MAX_POST_BYTES`, 199); 30 questions a minute per client address (`ASK_RATE_PER_MIN`, `config.py` 589), one counter shared by the Live and the Demo address (608 to 611).
- **The answer** is `{intent, args, say, via}` and for some intents `facts` (a list of `{label, value, tone}`) and `loading`. `intent` is one of twelve read-only actions (`ask.py` `INTENTS`, 26), or `refused`, or `unknown`. `via` is `rules` or `ollama`. `say` is a fixed sentence built by the engine; every figure in `say` and `facts` comes from the engine's own data, never from the model (`ask.py` 377, 383; `ui.py` 619 to 622).
- **A wish to trade is refused before anything else runs** (`ask.py` `order_request`, 86; `REFUSAL`, 30: "I can suggest ideas and open pages, but I do not place orders."). An attempt to talk the model out of its rules never reaches the model (`_INJECTION`, 61). There is no intent for an order.
- **Errors:** text that is not a string, text over 300 characters or a bad `ticker` answers 400 `{error}`; `ASK_ENABLED=false` answers 403 "Ask is switched off (ASK_ENABLED=false)" (602 to 603); the limit answers 429 "Too many questions in a minute; wait a little." (3596 to 3597); a body over 64 KB answers 413; a body that is not JSON 415. Empty text answers 200 with `unknown` and the hint sentence.
- **The kill switch does not refuse Ask** (`HALT_REFUSED_POSTS`, 117 to 119, does not hold it). It is not a trade and does not reach Groww.
- **Live and Demo differ in one answer.** `/demo/api/ask` runs on the practice child (3578 to 3581): a question about "my portfolio" is answered from the practice account there (744 to 753) and from the cached real portfolio on the Live address (754 to 790). Every other intent answers the same on both.
- **Ask can start work, though it changes no account.** "Top stocks" starts the Screener's background fill when its table is empty (722 to 729); "profit today" reads daily bars for up to 12 seconds (`PORTFOLIO_BUDGET_S`, 738); the local model gets up to 9 seconds, twice in one case (`ask.py` 474 to 480, 518 to 521). The old page gives Ask 20 seconds and the news 45.
- **Search** is `GET /api/search?q=&market=` (3399 to 3403, `App.search` 1257 to 1265): NSE company names from the stored list, at most 8, as `[{symbol, name}]`; `q` is cut to 80 characters; `market` US, UK or JP asks Yahoo instead. The same on both addresses; empty on the offline sample. It searches shares only: there is no route that searches investors, saved screens or pages.
- **Today's news** is `GET /api/news/today?scope=&ticker=` (3371 to 3378, `App.news_today` 793 to 814): at most 10 headlines with `speech` and `speech_parts`, cached for a minute, 10 reads a minute per client (429 above), up to 25 seconds of fetching. "Your holdings" is the saved Groww snapshot and the practice account together, on both addresses (`_held_symbols`, 542 to 558). Scope `market` is not market news: it is the same list with a note that says so (836 to 837).
- **The old search (Ctrl K)** makes one GET and names no order route (S45). A share leads to a second step: Look up, Size, Chart, Practice buy. Practice buy only opens the practice form filled in. It also lists pages, sections, themes, holdings, "Refresh data" and "Read today's news", and offers "Ask: …" for a sentence.
- **The old Ask bar** sits at the bottom of every page and inside the Look up card ("Ask about TICKER"). It opens what the answer names at once, shows the engine's sentence and figures, keeps the last six questions in memory and offers follow-up chips.
- **Voice is the browser's, not the engine's.** Speech to text is the browser's `SpeechRecognition` (`ask.js` 13 and 123 to 150): Chrome sends the recording to its maker's speech service, and Firefox has none. The engine receives text only. Reading aloud is the browser's `speechSynthesis` (`ask.js` 14, 53 to 116). The old page reads every answer aloud unless muted, keeps "muted" and the chosen voice in `localStorage`, and starts the microphone on the Space key (`voice.js`).

## Found while planning, not changed

- **The old voice picker prefers online voices** (`ask.js` `pickVoice`: a name with "neural", "natural" or "online" scores higher). An online voice sends the text it reads, which can hold portfolio figures, to the browser's maker. The old file's privacy comment speaks of the microphone only. P10 does not carry this over.
- **`VOICE_UI=false` cannot be honoured by the new shell.** The old page obeys it by not serving `voice.js` (3196 to 3198). Nothing the new shell reads says whether it is set, and telling it would be a `ui.py` change. `ASK_ENABLED=false` is honoured by the engine itself (403). Raised with the owner; this plan does not touch it.
- **If `NEWS_TAGGER=claude` is set, reading today's news can start paid Claude calls** in the background, to tag headlines not yet tagged (`news.py` 395 to 426, 580 to 624). The default (`auto`) never uses Claude. The page cannot see the setting.
- **The Ollama address is the owner's own setting.** If `OLLAMA_URL` points at another machine, up to 300 characters of the sentence go there. By default it is this machine.
- **The engine's page names are the old page's** (`ask.py` `TABS`, 27: live, demo, tools, paper accounts and so on). P6 maps them.
- **The header's disabled button promises more than any route gives:** "Search a share, investor or page" (`index.html` 45), and the spec says the search is "extended to investors and saved screens" (line 326). See D2.
- **A bad `ticker` refuses the whole question** (400), so the shell must send one only when it passes the engine's pattern.
- **Behind a proxy every browser is one "client"** for the two rate limits (they count by the address the engine sees).

## Calls made

**P1. One box, in the header.** The disabled Search button becomes the way in to all three: it opens one dialog (also Ctrl K or Cmd K) with one text box. There is no second Ask bar at the bottom of the page and none inside the look-up card: one control for one job. Typing two characters or more searches; a sentence gets the row "Ask: …". The dialog carries the shell's Stop button, by the same registration the confirmation dialog and the drawer use.

**P2. Search finds shares and pages, and says so.** Shares come from `ResearchService.search` (it exists already: India only, 2 characters, 250 ms, the newest query wins), always from the Live address, because the company list is one list. Pages are the shell's own eight destinations, matched in the page. A valid code that matches nothing is offered "as typed". A failed search reads "Share search is unavailable right now."; the pages still match. The button's words become "Search a share or page, or ask" (D2). Not carried over: themes (the shell has one), sections, "Refresh data", the list of holdings.

**P3. A share's second step is three links and nothing else.** "Open stock page" (`#research?stock=SYM`), "Position size" (`#research?size=SYM`: fills Part 2's tool and puts the cursor on "Work out size"; it does not ask, by Part 2's rule) and "Practice buy" (`#portfolio?account=practice&buy=SYM`, Part 2's hand-off). The search places no order and names no order route (S45): its files may not name `PracticeService`, `practicePost`, `ApprovalsService` or any sending method except the one in P4. "Chart" is not a separate row: the stock page holds the chart.

**P4. Ask has its own frozen list and its own method.** A sixth list in `api-client.js`, `ASK_POSTS`, holds exactly `/api/ask`. `askPost(text, ticker, practice)` is the only code that can send it. It builds the body itself: `{text}` or `{text, ticker}`, text a string of 1 to 300 characters after trimming (counted as the engine counts), ticker absent or matching the engine's stock pattern. `practice` must be exactly `true` or `false`: `true` puts the client's own practice prefix in front (its third use), `false` sends to the Live address. Every other method refuses `/api/ask`, and `askPost` can form no other address. It has its own time limit (30 seconds; the news read 45) through the client's existing `create({timeoutMs})`. (Changed to 45 seconds while building Task 2: the engine's own limits add up to 41. See "Found while building".)

**P5. One question at a time, never re-sent.** While a question is out the box is disabled and reads "Asking…"; the mark is kept outside the dialog, so closing and reopening it does not allow a second. The shell never sends a question again by itself. An answer that does not arrive reads: "No answer came in time. Asking only reads, so nothing was changed. You can ask again." A refusal shows the engine's own sentence (too many questions; Ask switched off; too long). The dialog refuses over 300 characters before sending and says so.

**P6. An answer is the engine's text, drawn escaped and exactly as given.** The panel shows `say`, then `facts` as label and value rows; `tone` may add the gain or loss colour to a value and changes no text. Nothing is added up, rounded or reworded. What the shell does with each intent is a fixed table in the model, and every address is built by the model from that table and a checked stock code, never from text the engine sent:

| Intent | The shell |
|---|---|
| `open_stock`, `open_chart` | Opens `#research?stock=SYM` at once; shows the sentence and up to three "Not it?" links |
| `open_size` | Opens `#research?size=SYM` at once (P3) |
| `open_tab` | Opens the destination: live and portfolio to Portfolio (Live); demo and practice to Portfolio (Practice); research and tools to AI research; paper accounts to Strategy lab; deals, screener, replay, health to their own |
| `show_health` | Opens System health |
| `portfolio_summary` | Sentence and figures; opens Portfolio only when the engine says `open` |
| `ideas`, `market_status`, `market_summary`, `market_top`, `followed_deals` | Sentence and figures; one fixed link where there is a page for it (AI research, Screener, Deals and orders) |
| `news_today` | Reads `/api/news/today` once and lists the headlines; each opens its source in a new tab (http or https only, `rel="noopener noreferrer"`) |
| `refused`, `unknown`, anything else | The sentence only |

A foreign stock (a code ending `.US`, `.L` or `.T`) is not opened: after the engine's sentence the panel says "US, UK and Japan stock pages are not in the new dashboard yet." (Part 4). When `via` is `ollama` the panel adds: "A local model read this sentence. The figures are the engine's own."

**P7. The answer panel is part of the page, not of the dialog.** The dialog closes when a question is sent; the answer appears in one panel under the header (a labelled region, announced politely, with Close; Escape closes it when the focus is inside). So an answer that opens a page can be read beside it. A new answer replaces the old one. No history, no follow-up chips, and nothing kept after a reload.

**P8. Live and Practice.** Search is the same in both. Ask follows the view (D3): in Practice it is sent to the practice address, and every answer panel is headed "Live account" or "Practice account", in words. The panel is removed when the account is switched, so a practice figure is never read under a Live header. A page opened from the Practice view stays in Practice (the shell's existing rule). In Replay the box works and is sent to the Live address; the panel says "About today, not the replay day." Ask works while trading is stopped, as today. With a stock page open, the question carries that stock as `ticker` and the box says "Asking about SYM".

**P9. Speaking a question: the browser listens, the dashboard gets words (if D1 keeps it).** The microphone button is drawn only where the browser has `SpeechRecognition` and the page is on https or localhost. Pressing it starts one listen of one sentence (`en-IN`); the words heard go into the box, shown, and are asked through P4, the only path. Beside the button, every time (nothing is stored, so there is no "seen it"): "Your browser turns speech into text. Most browsers send the recording to their maker to do that (Chrome sends it to Google). This dashboard never receives the sound: it sends only the words, to your own engine." That is true of the code: no file under `next/` may name `getUserMedia`, `MediaRecorder`, `AudioContext` or any upload of sound (scan, Task 1). Listening stops when the dialog closes or the tab is hidden. The Space key does not start it. Where there is no support the button is not drawn and one line says "This browser has no speech input. Type your question." A blocked microphone shows the old page's sentence.

**P10. Reading aloud is asked for, and stays on the device (if D1 keeps it).** Each answer has a "Read aloud" button and, while reading, "Stop reading". Nothing is read by itself, because the choice cannot be remembered without browser storage and a dashboard that starts talking is a surprise. Only a voice the browser marks as on the device (`localService === true`) is used: Indian English first, then British, then any English. With none, the button is not drawn and the panel says "No on-device English voice was found, so answers are text only." Reading stops when the panel closes, the account changes or the page changes. No voice menu, no test button, no word-by-word highlight.

**P11. The page says nothing about cost.** Ask costs nothing per question, and the engine sends no cost. A fixed "free" line would be false in one setup (`NEWS_TAGGER=claude`, see above), so none is written. Nothing in the box or the panel mentions Claude; Replay's "Ask Claude about this day" keeps its own words.

## Open decisions for the owner

**Answered by the owner on 2026-12-23: D1 both (the microphone and "Read aloud"), D2 shares and pages only, D3 yes, Ask answers about the practice account in the Practice view. All three are the recommended choices, so the calls stand as written.**

**D1. Voice: build both, build "Read aloud" only, or build neither?**
Recommended: **both**, as P9 and P10 describe them.
What it means: with the microphone, each time you press it Chrome sends a recording of your voice to Google to turn into text; with "Read aloud" only, no sound ever leaves your computer; with neither, speaking to the dashboard ends when the old dashboard is removed in stage 10.

**D2. Search: shares and pages only, or hold this part until investors can be searched too?**
Recommended: **shares and pages only.**
What it means: the button will read "Search a share or page, or ask"; finding an investor or a saved screen by name needs a new search in the engine, which would be planned on its own.

**D3. In the Practice view, should Ask answer about the practice account?**
Recommended: **yes**, with "Practice account" written above the answer.
What it means: "how is my portfolio" asked in Practice reports practice money; if you choose no, Ask always reports the real account, with "Live account" above it, even while the rest of the page shows practice money.

## Tasks

### Task 1: The client and the services

**Files:** `services/api-client.js`, new `services/ask-service.js`, `services/research-service.js`, both source scans (`tests/test_next_shell.py`, `tests/next_shell_harness.js`), new `tests/ask_scan_cases.json` and `tests/ask_scan_edits.json`.

- [x] Tests first. `ASK_POSTS` is frozen and holds exactly `/api/ask`, written once; six frozen lists, in order. `askPost(text, ticker, practice)` as P4: each near miss is refused with `notSent: true` and no request (text not a string, empty, 301 characters, 300 astral characters allowed; a ticker with a slash, a space, lower case left as typed, 21 characters; `practice` given as `1`, `"true"`, `null` or left out; a caller's own object as text).
- [x] Every other method refuses `/api/ask` and `/demo/api/ask`; `askPost` cannot reach a settings, practice, research, approvals, replay or kill-switch address, whatever it is given.
- [x] `AskService.ask(text, ticker, practice)` and `AskService.newsToday(scope, ticker)` (scope one of portfolio, market, stock; a GET through a client with the 45-second limit). `ResearchService.search` is used as it is.
- [x] Source scans, Python and Node twins: `/api/ask` leaves "named in no file" and becomes "named in the client's list, once, and nowhere else" (the service calls `Api.askPost(` and names no path); `/api/news/today` only in `services/`; the practice prefix is used on three lines of the client, pinned. New rule for every file under `next/`: `getUserMedia`, `MediaRecorder`, `AudioContext`, `mediaDevices` and `WebSocket` appear nowhere; `SpeechRecognition` and `speechSynthesis` appear only in `pages/voice.js`.

### Task 2: The engine boundary test

**Files:** new `tests/test_next_ask_safety.py`, in the style of `tests/test_next_research_sends_safety.py`.

- [x] The real handler over a real `App` on a temp state dir with real orders on, a stand-in broker whose order methods raise, a Groww client that fails the test on any call, a trip-wire on the Claude client, and an Ollama session that is a fake (no network). No key of any kind in the settings; the broker name is never the Groww one in what the test writes.
- [x] One question for each of the twelve intents, plus refused and unknown, on both addresses: no order is placed, cancelled or read; no Groww client is built; no Claude client is built; `state.json` and the settings file are byte-identical before and after. What Ask does write (price and screener caches) is listed, not asserted away.
- [x] Every order phrasing of `tests/test_ask.py` answers `refused` through the real route, and the fake model is never called for it.
- [x] The Live and Demo addresses differ only in the portfolio answer; the practice one never holds a Live figure.
- [x] Not refused while stopped, and nothing reaches Groww then. The error shapes: 400 (not a string, 301 characters, bad ticker), 403 (switched off), 413, 415, 429 on the 31st question, the counter shared by the two addresses.
- [x] `/api/search` and `/api/news/today` on both addresses place nothing and leave `state.json` as it was; with the default tagger no Claude client is built. The longest time a question can take with the fake model at its limit is measured and written here; P4's 30 seconds is changed if it is too short.

### Task 3: Fixtures

**Files:** new `tests/next_ask_answers.py`, `tests/fixtures/next/ask.json`.

- [x] Each answer is one request through the real handler, with invented names and "AXZ"-style stand-ins, no network and no key: one per intent (a stock with three alternatives; a foreign stock; each open_tab name; a portfolio answer on each address; ideas; market open and closed; top stocks ready and `loading`; deals; summary), refused, unknown, a `via: ollama` answer from the fake model, 400 too long, 403, 429; search (matches, none); news today (items, none, the 24-hour note, 429).
- [x] A test fails if any fixture holds a key-shaped string, the Groww broker name as a settings broker, or a real company's figures.

### Task 4: The models

**Files:** new `pages/ask-model.js`, new `tests/next_ask_harness.js`, `tests/test_next_ask.py`.

- [x] Pure. The search rows from a query, the shell's destinations and the engine's matches: ranking, the "as typed" row, the "Ask: …" row (3 characters and a space, or no match), the notes ("Searching…", "No match", unavailable). The second step's three links (P3).
- [x] The intent table of P6 as data: for each answer, the address to open (or none), the links, the lines to draw. A stock code that fails the pattern opens nothing. An unknown intent, a missing `say`, `facts` that are not a list, a `tone` that is neither `pos` nor `neg`: drawn as far as they are sound, never as "undefined".
- [x] The outcome sentences of P5; the account heading and the Replay line of P8; the cost-free wording check (no sentence of the model holds "Claude", "free" or a rupee sign).
- [x] The voice parts that need no browser: which voice to pick from a list (on-device English only), the listening states, the sentence for each microphone error.

### Task 5: The search dialog

**Files:** new `pages/palette.js`, `app.js`, `index.html`, `styles/layout.css` (or a new `styles/palette.css`), `pages/research-tools.js` and `pages/research.js` (the `size=` address), harness, `tests/test_next_shell.py` (the "search is disabled" test is replaced).

- [x] The header button is enabled and opens the dialog; Ctrl K and Cmd K open and close it; focus goes to the box and returns to the button. Combobox and listbox roles, Up, Down, Home, End, Enter, Backspace out of the second step, Escape. The Stop button is in the dialog and works.
- [x] Search as P2 and the second step as P3. `#research?size=SYM` fills the tool once, removes the parameter, asks nothing; a bad code fills nothing.
- [x] The two Live baselines (`tests/next_context_live_baseline.json`, `tests/next_portfolio_live_baseline.json`) hold byte for byte without being remade. The header button is the one served line that changes.
- [x] At 390 px the dialog fills the width, every row is 44 px or more, nothing scrolls sideways.

### Task 6: Ask and the answer panel

**Files:** `pages/palette.js`, new `pages/ask-panel.js`, `app.js`, styles, harness, new `tests/test_next_ask_page_safety.py`.

- [x] Sending as P5 (one at a time, the mark outside the dialog, never re-sent, every outcome sentence). The panel as P6 and P7, fed by each fixture; every engine text escaped (a fixture with markup in `say`, a label, a value, a headline and a link proves it).
- [x] P8: the address chosen from the shell's account and nothing else; the heading; the panel removed on an account switch; the Replay line; the stock page's `ticker`. A forged press cannot make the Live view send to the practice address or the other way round.
- [x] The page safety test: with every fixture answer in turn, the only request that is not a GET is `askPost`'s, at most one per press; no answer, however worded, leads to an order route, a settings route or a practice send.

### Task 7: Voice (only what D1 keeps)

**Files:** new `pages/voice.js`, `pages/palette.js`, `pages/ask-panel.js`, styles, harness with stand-in `SpeechRecognition` and `speechSynthesis` objects.

- [x] P9: drawn only with support and a secure page; the notice always beside it; one listen at a time; heard words go through the same send; stop on close and on a hidden tab; each error's sentence; no Space key.
- [x] P10: "Read aloud" only with an on-device English voice; never by itself; stops on close, account change and page change; the news is read from the engine's `speech_parts`.
- [ ] (Does not apply: the owner chose both.) If D1 is "neither": this task is the scan rule alone (the two browser names appear in no file) and the lines "Voice is not part of the new dashboard." in the folder's README.

### Task 8: Pictures, the folder and the roadmap

**Files:** `tools/next_check.js` (`--stage9b3`), `tests/test_next_shots_guard.py`, new `tests/test_next_stage9b3_folder.py`, `docs/design/rebuild/stage9b-3/`, the roadmap.

- [x] Each state at 1440, 1024, 768 and 390: the dialog empty; page and share matches; "unavailable"; the second step; an answer with figures in Live and in Practice; a stock opened with "Not it?"; refused; unknown; the news; too many questions; switched off; no answer; the microphone notice, listening and blocked (with the stand-in, and the README says so); "Read aloud" offered and not offered.
- [x] A POST is answered only at the client's `ASK_POSTS` address, Live or under the practice prefix as the state says, with the exact body; the README gives the count for the whole run. No key in any picture or fixture.
- [x] README with what is checked, what was not seen in a browser and "Known limits"; nothing approved. The older stage checks still pass (stage 1's and stage 6's assumptions about the header button are updated by selector, as Part 2 did for stage 6).
- [ ] The owner looks at the pages before the roadmap says more than "Built".

## Found while building (Tasks 1 to 4)

Built on 2026-12-23. Where the engine does something the plan got wrong, the build follows the engine. Nothing in `trading_agent/*.py` was changed.

**What the engine does that the plan got wrong**

- **A question can take longer than 30 seconds, so the client waits 45.** By the engine's own limits: the local model gets 9 seconds; "profit today" then starts a read of daily bars for each holding while fewer than 12 seconds have passed, and the last read it starts runs to its own end (the price source allows 20 seconds a read). That is 41 seconds for a portfolio question. Measured in real seconds (`tests/test_next_ask_safety.py`, the last test): a model that never answers is given up on after 9.0 seconds; with a stand-in model answering after 8.6 seconds and two bar reads of 11.8 seconds each, the question took about 32 seconds. `ASK_TIMEOUT_MS` in `services/ask-service.js` is 45000 (the plan said 30000).
- **Two things a question can wait for have no limit of Ask's own.** A company the stored list does not know is searched at Yahoo in three markets (US, UK, Japan; 20 seconds each), before the model is asked and again after it. And "how is the market today" reads the NSE holiday list when the engine holds none: a download with a 45-second limit of its own, though `App._info_answer` says the list is "never fetched here". With a slow outside service such a question reads "No answer came in time"; nothing is changed by it.
- **The local model is asked at most once for one question, not twice.** The first asking needs "no rule fitted", the second "a rule fitted but the company is unknown". They cannot both happen.
- **"No Groww call is made" is not true of the practice address when Groww is the broker.** A portfolio question there opens the practice account, and that account prices itself through a Groww client built with real orders OFF (`runner.make_practice_broker`), inside Groww's hours. It reads prices and can place nothing. The Live address builds no Groww client at all. Task 2 holds this to its form: the only client ever asked for has real orders off, on the practice address, for a portfolio question, and only a price is read from it.
- **"Not understood" says `via: "ollama"` even when no model was there.** So the line "A local model read this sentence" is shown only for an answer that is not `unknown` (the model, `MODEL_NOTE`).
- **The question route's check of a stock code is not the shell's.** `nse.check_ticker` takes letters, digits, `&`, `.` and `-` (no underscore, and it may start with `&` or `-`). The client has that pattern for `askPost` (`ASK_TICKER`, no trimming, no upper-casing); the model sends a code, and builds an address from one, only when it fits both patterns (`/^[A-Z0-9][A-Z0-9&.\-]{0,19}$/`).
- **The engine's page names.** `portfolio` and `practice` never come out of the engine: it turns them into `live` and `demo` first. Its rules read the typed word "practice" as the paper accounts (Strategy lab); only the model's "practice" becomes `demo`. The model's table keeps all eleven names.
- **A search row has three keys:** `symbol`, `name` and the engine's own `score`.
- **One word after "open" that no list knows is opened as a stock code as it stands** ("open zzqq" answers "Opening ZZQQ."), when it has the form of one.
- **The 30-a-minute count is taken before the question is checked**, so a question the engine refuses for its length or its stock code still counts. The client refuses those before they are sent.
- **A GET of the question's address is not refused by the client.** "Every other method refuses it" holds for every sending method. The two plain reads are not held to the lists: `get("/api/ask")` and `practiceGet("/api/ask")` send a GET. The engine has no such read: it answers 404 on both addresses and does nothing (Task 2). A path that already carries the practice prefix is refused by both reads, like any other.

**Done differently from the plan**

- **Two more scripts are loaded by `index.html` now** (`services/ask-service.js`, `pages/ask-model.js`), as Part 2 loaded its model in its own Task 4. Nothing uses them yet. So in Task 5 the header button is still the one served line that changes.
- **The sound rule bans more than the five names:** also `MediaStream`, `AudioWorklet`, `RTCPeerConnection`, `createMediaStreamSource` and `ScriptProcessor`, in any letter case, comments included. The two speech names (and `SpeechGrammar`, `SpeechSynthesisUtterance`) are allowed in `pages/voice.js` alone, which does not exist yet. So no other file, not even a comment or a sentence, may write "speech recognition" or "speech synthesis": the model says "speech input" and "read aloud".
- **The question service is in the scans' hard form** (with the Screener's, System health's, Settings' and the practice service).
- **`askPost` takes `undefined` or `null` for "no stock"**; an empty text as the stock is refused like any other near miss.
- **In the model:** a page matches by the start of its name or of one of its words, not by letters inside a word ("re" finds Replay and AI research, not Screener). "As typed" is offered only when no share matched. Rows are ordered: pages whose name starts with the text, the engine's shares, pages with a later word that matches, "as typed", then "Ask: …". "Go to live" and "demo" open Portfolio with the account named in the address (`#portfolio?account=live`, `…=practice`), because the shell's stay-in-Practice rule would otherwise carry Practice over. A portfolio answer that says `open` opens the account the question was asked on. In Replay the question always goes to the Live address.

**Not verified**

- No real Ollama, no real Yahoo, no real NSE, no real news feed, no real Groww: each is a stand-in (named at the top of `tests/test_next_ask_safety.py` and `tests/next_ask_answers.py`). What the engine keeps in its caches when the real sources answer (prices, bars, the Screener's tables) is named in the test and not exercised.
- The news service's feed reads are stood in at `NewsService.for_symbol`; its choice of tagger is the engine's own (with the default setting, no Claude client is built). `NEWS_TAGGER=claude` is not exercised.
- Nothing was seen in a browser: there is no page yet. The voice parts of the model (which voice, the listening states, the microphone sentences) are tested on plain values only.
- One read outside the tests: while writing the "invented names only" check, a scratch script called `screen.load_universe` once, which downloads the NSE's public list of index members. No key was used and nothing was kept; the check in the suite does not use it (the suite blocks the network).

## Found while building (Tasks 5 to 7)

Built on 2026-12-23. Nothing in `trading_agent/*.py` was changed. New files: `pages/palette.js`, `pages/ask-panel.js`, `pages/voice.js`, `tests/next_ask_page_harness.js`, `tests/test_next_ask_page_safety.py`.

**Done differently from the plan**

- **`app.js` is not changed at all.** The dialog's own file finds the header's button by its id and wires the button, Ctrl K and Cmd K itself; the panel listens for the address change itself. The shell script still holds no word of the search (the old test of that is kept).
- **More than one served line of `index.html` changes:** the button's line, one new line for the place of the answer (`<div id="answer" aria-live="polite"></div>`, between the header and the offer banner), and three script lines. The two Live baselines are of the pages' own markup, not of the header, so neither holds the button; both pass untouched and neither was remade.
- **No new stylesheet.** The dialog's and the panel's rules are at the end of `styles/layout.css` (the pinned list of stylesheets is as it was). The rule for the disabled button is removed.
- **The Stop registration is read by a third file.** `pages/palette.js` joins the detail drawer and the confirmation dialog in the list of files that may name `getEmergency` (`tests/test_next_shell.py` `EMERGENCY_GET_OK`, and its twin in `tests/next_deals_harness.js`). It reads it once, to draw "Stop all trading" and to run the shell's own stop flow after closing itself.
- **One fixed row before anything is typed:** "Today's news on what you hold" (the table at the top of this plan names it; the tasks did not). It reads the headlines once and asks no question. The model gained `emptyRows`, `found`, `newsAnswer` and ten sentences; `rows("")` is as it was.
- **The second step is a group of three real links, not rows of the list.** The focus moves to the first; Up, Down, Home and End move between them; Backspace or "Back to results" returns to the box with the text kept. A plain press goes there and closes the dialog; a press for a new tab is the browser's.
- **A key pressed while the dialog is open is stopped before a drawer or a page behind it sees it**, wherever the focus is. Found in the browser: with the stock drawer open under the dialog and the focus on the browser's own bar (one stop of a modal's Tab ring), Escape closed the drawer as well. A listener that is there only while the dialog is open now stops such a key on its way down; Ctrl K and Cmd K still close the dialog from there. Seen fixed in headless Chromium; the Node document cannot model the order of the two phases, so the test there holds only that the key is stopped.
- **Home and End move the mark only after an arrow key was pressed.** Before that they are the text box's own keys (start and end of what is typed).
- **While a question is out the whole box is off, the search included** (P5 says the box is disabled). It reads "Asking…" and the line under it says "One question at a time. Wait for the answer, then ask again."
- **An answer that lands after the account shown has changed is not drawn and opens nothing.** The panel says so in one line with no account heading ("The account shown changed before the answer came, so the answer is not shown. …"). The plan only said the panel is removed on a switch.
- **"Go to demo" asked in Live removes its own panel**, because the page it opens is the Practice one and every account change removes the panel. The page asked for is on screen; the engine's "Opening…" sentence is not.
- **The panel shows the question** ("You asked …"), so words that were heard can be read back. It scrolls into view when it is drawn (at a narrow width the header is below the navigation).
- **The microphone notice is always under the box where the button is drawn**, not shown on a press. Heard words are asked at once, as P9 says; they are in the box for an instant and then in the panel's "You asked" line.
- **"A secure page" is the browser's own `isSecureContext`.** Where it is not true (or the browser has no speech input) the line reads "This browser has no speech input. Type your question.", which on an insecure address is not the exact reason.
- **"With a stock page open"** means the address names it (`#research?stock=SYM`) and the code fits the question route's pattern. A stock looked up in the look-up box without its page open is not sent.
- **`#research?size=SYM` fills only a code that is exactly a stock code** (upper case, no spaces). The parameter leaves the address either way.
- **The old assertion "the page names no Ctrl K" is gone** (`tests/test_next_shell.py`): the button now carries `aria-keyshortcuts="Control+K Meta+K"`, and the words "Ctrl K or Cmd K opens and closes this box." are in the dialog.

**Seen in a real browser (headless Chromium, the offline sample, 2026-12-23)**

- The dialog at 1440, 1024, 768 and 390: no sideways scroll, every control 44 px high, 640 px wide (366 at 390). Focus goes to the box, stays inside over five Tabs, returns to the button; Escape, Ctrl K and Cmd K work; arrows move the mark; the second step and Backspace work.
- A question on the sample's real engine (no fixture): "how is my portfolio" was answered by the rules ("Your practice account has no holdings."). **The offline sample's Live address is itself a practice page, so that answer stood under "Live account".** That is the sample, not a real setup; it is worth knowing before the pictures of Task 8.
- With the fixture answers routed in: waiting, a Live answer, a Practice answer (the panel went on the switch), a stock opened with "Not it?", the news, refused, "too many questions". The sends were one POST each, to `/api/ask` in Live and `/demo/api/ask` in Practice, with `{"text": …}` and nothing else.
- Headless Chromium has speech input (so the microphone button and the notice were drawn) and no voices (so "No on-device English voice was found…" was shown). Pressing the microphone there gave "Listening…" and no error; nothing can be heard. "Read aloud" was seen only with a stand-in voice put into the page.
- `node tools/next_check.js`, `--stage6`, `--stage9b` and `--stage9b2` pass unchanged.

**Not verified**

- A real microphone, a real speech service, real voices, and what Chrome, Edge, Safari and Firefox on the owner's laptop do. Whether the owner's browser has any voice it marks as on the device.
- A screen reader: the roles, labels and live regions are in the markup and tested as markup; how they are spoken was not heard.
- A real Ollama model, real news feeds, a real Groww snapshot (as for Tasks 1 to 4).
- Ctrl K in Firefox (its own shortcut for the search bar).

**For Task 8**

- An answer that opens a stock opens the stock drawer over the page: the panel (and its "Not it?" links) is behind the drawer's shade until the drawer is closed.
- Voice pictures need stand-ins (`window.speechSynthesis` with one `localService: true` voice; `webkitSpeechRecognition` exists in headless Chromium but hears nothing).
- The dialog is a top-layer `<dialog>`; its parts carry `data-pal` names (`input`, `list`, `note`, `mic`, `mic-say`, `mic-notice`, `no-mic`, `one`, `two`, `back`, `stop`, `close`); the panel's buttons carry `data-ask` (`read`, `close`) and its root `data-state` (`waiting`, `answer`, `error`, `note`) and `data-account`.

## Found while building (Task 8)

Built on 2026-12-23. Nothing in `trading_agent/*.py` was changed. New: the `--stage9b3` mode of `tools/next_check.js`, `docs/design/rebuild/stage9b-3/` (64 pictures and a README), `tests/test_next_stage9b3_folder.py`.

**One fault found by the pictures, and fixed**

- **At 390 px the dialog's bottom edge was cut off when eight shares were listed.** Its greatest height was the window less 24 px, but it starts 8% of the window down, so at 390 by 844 it ended 16 px below the window and that part could not be scrolled to. `styles/layout.css` now takes the top margin off the greatest height (`max-height: calc(100vh - max(12px, 8vh) - 12px)`). The test that pins that rule (`tests/test_next_ask_page_safety.py`) was updated to the new text. This is the only change to the dashboard's source in Task 8.

**Done differently from the plan**

- **Every state is checked at the four widths; not every state is pictured at all four.** The eight main screens are (the dialog, share matches, a share's links, a stock opened, the Live and Practice answers, the news, "Read aloud"); the other sixteen are pictured at 1440 and 390. 64 pictures, about 2.5 MB. Seven more states are checked with no picture (the README names them).
- **"No answer" is a question the tool drops at once**, not a real 45-second wait at four widths. The page says the same sentence for both.
- **The check never starts the browser's own recogniser.** Every state gets stand-ins for both speech interfaces before the page's scripts run (one new line in the tool's shared page opener, `st.before`). So "no on-device voice" in the pictures is the stand-in's empty list, not headless Chromium's own.
- **"Position size" from the search is followed in the browser** (the tool on AI research is filled, the parameter leaves the address, nothing is asked). "Practice buy" and "Open stock page" are checked by their addresses only: Part 2's check follows the first, and the `stock_opened` state arrives at the second by an answer.
- **The four older modes needed no change.** `node tools/next_check.js`, `--stage6`, `--stage9b` and `--stage9b2` passed as they were after Tasks 5 to 7.

**Pinned lists that changed**

- `tests/test_next_shots_guard.py`: the map of mode to folder gained `--stage9b3`; nineteen more refused combinations; each real picture run of an older stage now also proves `stage9b-3` byte-identical; two new tests (what part 3 clears, and a real narrow part 3 run).
- `tests/test_next_screener.py`: the list of `*_ONLY` switches gained `STAGE9B3_ONLY` (a narrowed run prints PARTIAL RUN and exits 3).
- `tests/test_next_ask_page_safety.py`: the dialog's CSS rule, as above.
- `tests/test_next_stage9b2_folder.py`: the part of the tool it reads as "Part 2's block" now ends where Part 3's block starts (it ended at `main`).

**Seen in the pictures and left as it is**

- The Practice answer's equity (₹99,985) and the Overview tiles under it (₹1,02,204.77) differ: two fixture files. A real engine gives one figure.
- "No match" can stand beside an "Ask: …" row. "RE as typed" is offered for any text shaped like a stock code that matched no share.
- An answer that opens a stock is behind the drawer's shade until the drawer is closed.

**Not verified**

- A real microphone, a real speech service, real voices, other browsers, a screen reader, a real local model, real news, a real Groww account (the README's "Not shown and not checked").
- The owner has not looked at any of it.

## Risks, and what cannot be checked in the sandbox

- **No microphone and no speech service.** Listening is tested against a stand-in object. Whether Chrome on the owner's laptop hears a sentence, what it does on an address that is neither https nor localhost, and what Safari and Edge do, need the owner's machine.
- **Which voices are "on the device"** differs by browser and system, and headless Chromium has none. P10's rule may leave the owner's browser with no voice at all; that reads as "text only", which is the safe side, but the owner may then want a different rule.
- **No real Ollama.** The model's answers are a fake's. How often a real one is right, and how long it takes, is not measured. The 30-second limit comes from reading the code.
- **No real news feeds, no real Groww snapshot.** The news list and "your holdings" are fixtures.
- **No Claude key exists in the sandbox, and none is needed:** nothing in this part calls Claude. The one setup that would (`NEWS_TAGGER=claude`) is not exercised.
- **Ctrl K** is also a browser shortcut in Firefox (its search bar). The old page takes it over; so does this. Not checked on the owner's browsers.
- **A sixth list and a third use of the practice prefix** widen what the client can send. The cost is held by the scans and Task 2; the residual harm of a mistake is a question asked of the wrong account's address, which reads and changes nothing.
- **Opening a page from an answer** moves the owner without a press on a link. It is what today's page does and what the engine's sentence says ("Opening …"); a wrong match is one press on "Not it?" away.

## What Part 3 does not do

Foreign stock pages and the market picker of the search (Part 4); search of investors and saved screens (no engine route, D2); the bottom Ask bar and the one inside the look-up card (P1); the six-question history, follow-up chips, the voice menu, word-by-word highlight, reading every answer aloud, the Space key (P7, P9, P10); honouring `VOICE_UI=false`; anything about Replay's "Ask Claude about this day"; any change to `ui.py`, `ask.py` or a setting.
