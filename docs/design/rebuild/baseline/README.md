# Baseline screenshots of the current dashboard

These 18 JPEG files show every current dashboard view as it looked before the rebuild. Later stages compare against them. They show the bundled sample data only (`ui --demo`, offline): no real account, key or holding appears in any of them.

- Taken with the dashboard code at commit `8259785` (the page, Replay and Screener sources are the same as at `4696ac1`; later commits only add documents). Regenerated after the script was made stricter.
- Made with:

  ```
  python -m trading_agent ui --demo --no-open --port 8791
  node tools/rebuild_baseline.js http://127.0.0.1:8791
  ```

- File names are `<page>-<tab>-<width>.jpg`. Full page, JPEG quality 70, viewport 1440x900 and 390x844, scale 1. Total size about 2 MB (the largest is `demo-health-1440.jpg`, about 400 KB; none needed a lower quality).
- Views (9, each at 2 widths = 18 files): the page's seven workspace tabs `overview`, `holdings`, `deals`, `research`, `paper`, `tools`, `health` (read from `WORKSPACES`, so there are 18 files, not the 16 first planned, because a Holdings tab was added); `replay-main`; `screener-main`.
- Addresses: on the offline sample the dashboard is served at `/` (it is its own Demo page; `/demo` serves the same page too) and the script uses `/`. Replay is `/replay`, Screener is `/screener`.
- At 390 wide the tab strip is hidden and the bottom bar is used; the script clicks whichever control is visible.

## Things to know when comparing

- Fixed elements (the "Ask about your market" bar, the microphone button, the phone bottom bar) appear once, partway down the full-page images. That is how a full-page capture draws fixed elements, not a layout fault.
- The offline sample has no market data, so the Screener table shows "The screener needs live market data, which the offline sample does not use", and the Health tab lists every data source as late or not configured. That is the sample's real state.
- Console errors: none in the run. The script fails on any console error, page error, failed request, or same-origin response with status 400 or above. The only thing it ignores is a failed request for the favicon (decided by the request URL, not the message text), and it prints every ignored message with its URL; the last run ignored none. It also fails if a tab is not marked selected before its capture, or if the Replay or Screener page does not show its known element in time.
