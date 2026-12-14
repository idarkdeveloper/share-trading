#!/usr/bin/env node
// Baseline screenshots of every current dashboard view, on the bundled sample data.
// Usage: node tools/rebuild_baseline.js [base-url]   (default http://127.0.0.1:8787)
// Start the sample first:  python -m trading_agent ui --demo --no-open
// Writes full-page JPEGs to docs/design/rebuild/baseline/ as <page>-<tab>-<width>.jpg.
// Exits non-zero when a page logs a console error (other than the ignored ones below)
// or a view fails to render.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const BASE = (process.argv[2] || 'http://127.0.0.1:8787').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'docs', 'design', 'rebuild', 'baseline');
const WIDTHS = [[1440, 900], [390, 844]];
const QUALITY = 70;
const SETTLE_MS = 1500;   // the sample makes no network calls: a short fixed wait after each click
// A console error that only reports a failed request for a resource the offline sample
// deliberately does not load (for example the favicon) is not a failure.
const IGNORED = [/Failed to load resource.*(favicon|404)/i];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  const written = [];
  for (const [width, height] of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    let where = '';
    page.on('console', (m) => {
      if (m.type() === 'error' && !IGNORED.some((re) => re.test(m.text()))) errors.push(`${where}: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`${where}: ${e.message}`));

    const shot = async (name) => {
      const file = path.join(OUT, `${name}-${width}.jpg`);
      await page.waitForTimeout(SETTLE_MS);
      await page.screenshot({ path: file, fullPage: true, type: 'jpeg', quality: QUALITY });
      written.push(file);
      console.log(`${path.basename(file)}  ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
    };

    // Dashboard: the sample page is its own Demo page, served at "/".
    where = `/ @${width}`;
    await page.goto(BASE + '/', { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('[data-ws-tab]', { state: 'attached', timeout: 15000 });
    const tabs = await page.$$eval('[data-ws-tab]', (els) => els.map((e) => e.dataset.wsTab));
    for (const tab of tabs) {
      where = `/ ${tab} @${width}`;
      // Wide screens use the tab strip; on a phone the strip is hidden and the bottom bar (data-ws-go) does the same job.
      const strip = page.locator(`[data-ws-tab="${tab}"]`);
      const control = (await strip.isVisible()) ? strip : page.locator(`[data-ws-go="${tab}"]`);
      await control.click({ timeout: 10000 });
      await page.waitForSelector(`#ws-${tab}:not([hidden])`, { timeout: 10000 });
      await shot(`demo-${tab}`);
    }

    where = `/replay @${width}`;
    await page.goto(BASE + '/replay', { waitUntil: 'load', timeout: 30000 });
    await shot('replay-main');

    where = `/screener @${width}`;
    await page.goto(BASE + '/screener', { waitUntil: 'load', timeout: 30000 });
    await shot('screener-main');
    await ctx.close();
  }
  await browser.close();
  console.log(`${written.length} files written to ${OUT}`);
  if (errors.length) {
    console.error('Console errors:\n' + errors.join('\n'));
    process.exit(1);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
