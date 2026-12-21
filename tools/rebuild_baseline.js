#!/usr/bin/env node
// Baseline screenshots of every current dashboard view, on the bundled sample data.
// Usage: node tools/rebuild_baseline.js [base-url]   (default http://127.0.0.1:8787)
// Start the sample first:  python -m trading_agent ui --demo --no-open
// Writes full-page JPEGs to docs/design/rebuild/baseline/ as <page>-<tab>-<width>.jpg.
// Exits non-zero on any console error, page error or same-origin response with status 400+,
// on a view that does not render, or on a tab that is not marked selected before its capture.
// The only thing ignored is a failed request for the favicon (decided by URL, and printed).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const BASE = (process.argv[2] || 'http://127.0.0.1:8787').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'docs', 'design', 'rebuild', 'baseline');
const WIDTHS = [[1440, 900], [390, 844]];
const QUALITY = 70;
const SETTLE_MS = 1500;   // the sample makes no network calls: a short fixed wait after each click
const isFavicon = (url) => { try { return /^\/favicon[^/]*$/i.test(new URL(url).pathname); } catch (e) { return false; } };
const ignored = [];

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
      if (m.type() !== 'error') return;
      const url = m.location().url || '';
      if (isFavicon(url)) { ignored.push(`${where}: ${m.text()} (${url})`); return; }
      errors.push(`${where}: ${m.text()} (${url})`);
    });
    page.on('pageerror', (e) => errors.push(`${where}: ${e.message}`));
    page.on('response', (r) => {
      const u = r.url();
      if (r.status() < 400 || new URL(u).origin !== new URL(BASE).origin) return;
      if (isFavicon(u)) { ignored.push(`${where}: HTTP ${r.status()} ${u}`); return; }
      errors.push(`${where}: HTTP ${r.status()} ${u}`);
    });
    page.on('requestfailed', (r) => {
      if (isFavicon(r.url())) ignored.push(`${where}: request failed ${r.url()}`);
      else errors.push(`${where}: request failed ${r.url()} ${r.failure() && r.failure().errorText}`);
    });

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
      // The selected marker the page really sets: aria-selected on the tab, aria-current on the bottom-bar button.
      const marker = (await strip.isVisible())
        ? `[data-ws-tab="${tab}"][aria-selected="true"]`
        : `[data-ws-go="${tab}"][aria-current="page"]`;
      await page.waitForSelector(marker, { timeout: 5000 });
      await shot(`demo-${tab}`);
    }

    where = `/replay @${width}`;
    await page.goto(BASE + '/replay', { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('#trials tr', { timeout: 15000 });   // the replays table row ("No replays yet" on the sample)
    await shot('replay-main');

    where = `/screener @${width}`;
    await page.goto(BASE + '/screener', { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('#sc-markets button', { timeout: 15000 });   // the India/US/UK/Japan buttons
    await shot('screener-main');
    await ctx.close();
  }
  await browser.close();
  console.log(`${written.length} files written to ${OUT}`);
  console.log(`ignored (favicon only): ${ignored.length}`);
  ignored.forEach((i) => console.log('  ignored: ' + i));
  if (errors.length) {
    console.error('Console errors:\n' + errors.join('\n'));
    process.exit(1);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
