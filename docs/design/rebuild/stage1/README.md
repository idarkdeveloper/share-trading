# Stage 1 screenshots

Made by `node tools/next_check.js --shots` on the offline sample dashboard (`python -m trading_agent ui --demo`), which the tool starts
itself in a throwaway folder. Nine pages at three widths: `<page>-<width>.jpg`, JPEG quality 70.

- Pages: `overview`, `portfolio`, `deals`, `research`, `strategy`, `replay`, `screener`, `health` (all still "Not built yet"
  apart from the shell) and `gallery` (`/next#gallery`, every component with invented sample values).
- Widths: 1440, 1024 and 768 px.

That is 27 files. The two to look at for the stage 1 decision: `gallery-1440.jpg` and `overview-1440.jpg`.
Running the tool again overwrites them.

The Overview and Portfolio pages as built in stage 5 (with invented data in several states) are in `../stage5/`. The Deals and orders and AI research pages (stage 6) are in `../stage6/`. The Strategy lab (stage 7) is in `../stage7/`.
