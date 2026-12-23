# Stage 9b (Part 3) screenshots: search, Ask and voice

Made by `node tools/next_check.js --stage9b3 --shots`. As in Parts 1 and 2 the tool starts the offline sample dashboard only to serve the page files; every answer is served through `page.route`.
The answers to a question, the share matches and the headlines come from `tests/fixtures/next/ask.json` (built by the real engine over fakes: `tests/next_ask_answers.py`). The page behind
the dialog or under the answer is fed from that page's own fixtures (Overview, AI research, Replay); the practice account is Part 1's (`practice-state.json`). Every name and figure is invented
(`SAMPLE-A` to `SAMPLE-H`, `Sample Company A`, `Sample Wire`); no key, account figure, holding, person or address is in any picture. The clock is fixed at 15 Dec 2026, 11:00 IST and the
browser's own time zone is New York.

**Voice is shown with stand-ins, not with a real microphone or a real voice.** Before the page's scripts run, the check puts its own objects in place of the browser's two speech interfaces
(`s9b3StandIns` in the tool): a recogniser that hears nothing, hears one fixed sentence or reports a blocked microphone, and a list of voices that is empty, holds one on-device English voice or
holds one online voice. The browser's own recogniser is never started. No sound is made, recorded or sent in any run.

Without `--shots` the same command checks and writes nothing. With `--shots` it replaces the `part3-*.jpg` files in this folder and nothing else (it refuses a `STAGE9B3_SHOTS` path inside any
stage's folder or inside the repository, and fails if the total is 6 MB or more; `tests/test_next_shots_guard.py` proves another stage's folder is byte-identical after a real run;
`tests/test_next_stage9b3_folder.py` that this folder holds exactly these pictures and this README). A picture of the dialog or of the stock drawer is the window with it open, JPEG quality 60.
A picture of an answer is the top of the page down to a little under the answer panel, at normal density, JPEG quality 45.

`part3-<state>-<width>.jpg`: 64 files, 2.5 MB. The four to look at first: `part3-dialog-1440.jpg`, `part3-answer-live-1440.jpg`, `part3-answer-practice-390.jpg`, `part3-share-links-390.jpg`.
This part is built and awaits the owner's look. Nothing here is approved by the owner yet.

## What each picture shows

The first ten rows are the search dialog (the window with it open, over Overview). The rest are the answer panel under the header.

| name | what it shows | widths |
|---|---|---|
| `dialog` | the dialog as it opens from the header's button: the box, "Speak a question", the one fixed row "Today's news on what you hold", the notice of where the sound goes, "Stop all trading" and Close | 1440, 1024, 768, 390 |
| `shares` | "sample" typed: eight shares found, the first one marked ("8 results") | 1440, 1024, 768, 390 |
| `pages` | "re" typed: the pages Replay and AI research, and "RE as typed" because no share matched | 1440, 390 |
| `unavailable` | the share search failed: "Share search is unavailable right now."; the pages still match | 1440, 390 |
| `share-links` | the second step of SAMPLE-A: three links (Open stock page, Position size, Practice buy), the line that nothing is sent from here, and "Back to results" | 1440, 1024, 768, 390 |
| `asking-box` | the dialog opened again while a question is out: the box is off and reads "Asking…", with "One question at a time. Wait for the answer, then ask again." | 1440, 390 |
| `mic-listening` | the microphone pressed (stand-in recogniser): the button reads "Stop listening" and the line "Listening…" | 1440, 390 |
| `mic-blocked` | the microphone is blocked (stand-in recogniser): "The microphone is blocked. Allow it for this site in the browser's settings, then try again." | 1440, 390 |
| `no-mic` | a browser with no speech input (stand-in): no microphone button, and "This browser has no speech input. Type your question." | 1440, 390 |
| `stock-opened` | "open sample company" asked on AI research: the stock page of SAMPLE-A opened at once. The drawer covers the answer until it is closed | 1440, 1024, 768, 390 |
| `not-it` | the same answer once the drawer is closed: "Opening Sample Company A." and three "Not it?" links | 1440, 390 |
| `waiting` | a question is out: "You asked how is my portfolio" and "Asking…" under "Live account" | 1440, 390 |
| `answer-live` | the answer in the Live view: the engine's sentence, its seven figures, "Live account" in the heading, and the line that no on-device voice was found | 1440, 1024, 768, 390 |
| `answer-practice` | the same question in the Practice view: sent to the practice address, answered about practice money, "Practice account" in the heading | 1440, 1024, 768, 390 |
| `switched` | the account was switched while the question was out: the answer is not drawn, and one line says why | 1440, 390 |
| `refused` | "buy ten shares of sample company a": the engine's own refusal ("I can suggest ideas and open pages, but I do not place orders.") | 1440, 390 |
| `unknown` | a sentence the engine did not understand: its own list of what it can answer | 1440, 390 |
| `news` | "any news today": three headlines of the fixture. Two open their source in a new tab; the third has no address and is plain text. Its title holds markup on purpose, drawn as text | 1440, 1024, 768, 390 |
| `too-many` | the engine answers 429: "Too many questions in a minute; wait a little." | 1440, 390 |
| `switched-off` | the engine answers 403: "Ask is switched off (ASK_ENABLED=false)", its own words | 1440, 390 |
| `no-answer` | the question got no answer: "No answer came in time. Asking only reads, so nothing was changed. You can ask again." | 1440, 390 |
| `replay` | a question asked on Replay: sent to the Live address, with "About today, not the replay day." | 1440, 390 |
| `read-aloud` | with an on-device English voice (stand-in): the answer offers "Read aloud" and the no-voice line is gone | 1440, 1024, 768, 390 |
| `reading` | "Read aloud" pressed (stand-in voice): the button reads "Stop reading" | 1440, 390 |

## What the check asserts (`--stage9b3`)

Twenty-eight states, each at 1440, 1024, 768 and 390 px (112 pages; the run takes about five minutes). Twenty-one have pictures (`asking-box` is taken inside `waiting`, `not-it` inside
`stock_opened`, `reading` inside `read_aloud`). Seven have none: `too_long` (a sentence of 304 characters is refused in the dialog and nothing is sent), `mic_heard` (the stand-in hears "how is
my portfolio" and it is asked once, through the same send as typed words), `switch` (an answer about the Live account is on the page, the account is switched, the panel goes at once, and the
next question goes to the practice address), `about` (with the stock page of SAMPLE-A open the box says "Asking about SAMPLE-A" and the question carries that stock; Escape in the dialog closes
the dialog only, not the drawer under it), `model_note` (an answer the engine says a local model chose adds "A local model read this sentence. The figures are the engine's own."), `news_row`
(the fixed row reads the headlines once and asks no question) and `voice_online` (the only English voice is an online one: no "Read aloud", and nothing is handed to it).

In every state, as in every stage: no sideways scroll, no console error beyond the answers a state expects, contrast at least 4.5:1, 44 px targets, Tab reaches every control with a visible
outline, no duplicate id, no `NaN`, `undefined`, `null`, no browser storage, no Content-Security-Policy violation (0 in a passing run).

The dialog, each time it is pictured: it is a modal dialog that fits the window, its fixed words are exact, every control and row is 44 px or more, Tab stays inside and reaches every control,
Escape closes it and the focus goes back to the header's button. Also: Ctrl K opens it and Cmd K closes it; Down, Up, Home and End move the mark; Enter on a share opens its three links with
exact addresses; Backspace returns with the text kept; Enter on a page row goes there; "Position size" fills the tool on AI research and asks nothing; "Stop all trading" closes the dialog and
opens the shell's stop confirmation, which the check cancels (it never confirms it). The Space key types a space and starts nothing. A second press on the microphone stops the listen, and so
does closing the dialog.

The answer panel: its state, account, heading, "You asked" line, sentence, figures (label, value and colour, compared with the fixture), notes, links and buttons are compared exactly. A
headline with a web address opens in a new tab with `rel="noopener noreferrer"`; one without is no link. Close and Escape remove the panel and put the focus on the header's button. Nothing
is read aloud before "Read aloud" is pressed; "Stop reading" and closing the panel both stop the stand-in voice.

Request rules: any request to another origin, any GET without a fixture, any GET under `/demo/` other than the three practice reads, any method other than GET and POST fail the run. A POST
is accepted only at the one address of the client's frozen `ASK_POSTS` list (read from `services/api-client.js` at run time), on the Live side or under `/demo` as the state says, and only
when the state was meant to ask. Each state's POSTs are compared, path and body, with its own list; so are its share searches and its reads of today's news.
In the whole run: 76 POSTs, every one a question at `/api/ask` (68 on the Live side, 8 under `/demo`), each with the body `{text}` except the four of `about`, which are `{text, ticker}`. The tool prints these counts, and the
number of reads it answered, at the end of a run.

What it does not drive: a hidden tab stopping a listen, the other microphone errors (nothing heard, no microphone, network), the news read aloud from the engine's spoken parts, a failed or
empty news read, a foreign stock, "open the screener" and the other page-opening answers, the engine's 400 answers, a second browser tab while a question is out, the real 45-second wait
(the `no-answer` question is dropped by the tool at once). The Node harnesses (`tests/next_ask_page_harness.js`, `tests/next_shell_harness.js`) cover these on stand-in documents.

## Not shown and not checked

- A real microphone and a real speech service. Whether Chrome on the owner's laptop hears a sentence, and what it sends to its maker when it does, was not seen.
- Real voices. Headless Chromium has none. Whether the owner's browser has any voice it marks as on the device is not known; with none the page reads "text only", as in `answer-live`.
- Other browsers: Firefox, Safari, Edge, a real phone. Ctrl K is also Firefox's own shortcut.
- A screen reader. Roles, labels, the live region, Tab order and focus were checked as markup and behaviour. How they are spoken was not heard.
- A real local model (Ollama), real news feeds, a real Groww account. Every answer is a fixture.
- A real dashboard. The offline sample (`--demo`) only serves the files here.
- A light theme: the new shell has none (`html { color-scheme: dark; }`).
- The states listed under "What it does not drive".

## Known limits and oddities

- In the offline sample (`--demo`) the Live address is itself a practice page, so a question asked there in the Live view is answered about the practice account under "Live account". That is the sample, not a real setup. The pictures here do not use the sample's answers: each Live answer is the fixture of a Live engine.
- `no-answer` reads "No answer came in time." although the tool dropped the question at once. The page uses one sentence for a question that timed out and one that could not reach the engine.
- `answer-practice` says practice equity is ₹99,985 while the Overview tiles under it say ₹1,02,204.77: the answer and the page come from two fixture files built at different times. A real engine gives one figure.
- The third headline of `news` and the name of the replay in `replay` hold markup (`<img src=x onerror=alert(1)>`). Those are the fixtures' own test values; the pictures show them drawn as text.
- "No match" can stand under the box beside an "Ask: …" row: it says no share or page matched, and the row offers to ask the sentence instead.
- "RE as typed" is offered for any text that has the form of a stock code and matched no share, as in `pages`.
- "Ask is switched off (ASK_ENABLED=false)" is the engine's own sentence, shown unchanged.
- An answer that opens a stock is behind the drawer's shade until the drawer is closed (`stock-opened`, then `not-it`).
- The dialog was 16 px taller than a 390 by 844 window when eight shares were listed, so its bottom edge was cut off. Found by this check and fixed in `styles/layout.css` (the dialog's greatest height now leaves room for its top margin).
- Checked in Chromium only.
