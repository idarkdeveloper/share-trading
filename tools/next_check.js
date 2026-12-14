#!/usr/bin/env node
// Browser check of the new /next shell: every destination and the component gallery, at 1440, 1024 and 768 px wide.
// Usage: node tools/next_check.js [--shots] [base-url]
//   Without --shots it only checks. With --shots it also writes the 27 screenshots (replacing the old ones).
//   With no argument it starts the offline sample dashboard itself (python -m trading_agent ui --demo --no-open) on a free
//   port, in a throwaway folder: its own working directory (so no .env is read), its own STATE_DIR, and an environment
//   with no credentials in it. It stops that server by its process id and deletes the folder when it ends.
//   With a base URL it uses that server and starts nothing. Never point it at a real dashboard you care about: it only
//   ever sends GET requests, but it is meant for the sample.
// Read-only by construction: the page is never asked to press Stop, and every request that is not a GET to the same origin is
// blocked and fails the run.
// Fails (exit 1) on: sideways page scroll, a console error or failed request, a control that Tab cannot reach, a focused control
// with no visible outline, a duplicate id, a text node whose contrast is under 4.5 to 1 against its panel (worst case over the brightest point
// of each background light), a header that still says "Mode not known" once the sample answered, a gallery chart that did not draw.
// With --shots: 27 JPEG screenshots (quality 70) in docs/design/rebuild/stage1/<page>-<width>.jpg.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const SHOTS = process.argv.includes('--shots');
const ARG_BASE = process.argv.slice(2).find((a) => !a.startsWith('--'));
const OUT = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage1');
const PAGES = ['overview', 'portfolio', 'deals', 'research', 'strategy', 'replay', 'screener', 'health', 'gallery'];
const SIZES = [[1440, 900], [1024, 768], [768, 1024]];
const QUALITY = 70;
const MIN_CONTRAST = 4.5;
const isFavicon = (url) => { try { return /^\/favicon[^/]*$/i.test(new URL(url).pathname); } catch (e) { return false; } };
// GET /api/approvals answers 403 on the offline sample (the approvals feature is for the Live page only; the shell reads that as
// "approvals off"). Chromium logs every 4xx as a console error, so exactly that one answer, and the log line it causes, are expected.
const isApprovals403 = (url, status) => { try { return status === 403 && new URL(url).pathname === '/api/approvals'; } catch (e) { return false; } };
const expected = [];
let ownSample = false;   // the 403 is accepted only on the sample this tool started itself

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function waitFor(url, ms) {
  const end = Date.now() + ms;
  for (;;) {
    try { const r = await fetch(url); if (r.status === 200) return; } catch (e) { /* not up yet */ }
    if (Date.now() > end) throw new Error('the server did not answer at ' + url);
    await new Promise((r) => setTimeout(r, 250));
  }
}

// Starts the sample dashboard. Returns {base, stop}. stop() ends it by its process id and removes the throwaway folder.
async function startSample() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'next-check-'));
  const cwd = path.join(dir, 'cwd'), state = path.join(dir, 'state');
  fs.mkdirSync(cwd); fs.mkdirSync(state);
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: dir, LANG: 'C.UTF-8', PYTHONPATH: ROOT, PYTHONUNBUFFERED: '1', STATE_DIR: state };   // no broker, mail or chat settings
  const child = spawn(process.env.PYTHON || 'python', ['-m', 'trading_agent', 'ui', '--demo', '--no-open', '--host', '127.0.0.1', '--port', String(port)],
    { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const t = setTimeout(() => child.kill('SIGKILL'), 5000);
      await exited; clearTimeout(t);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try { await waitFor(`http://127.0.0.1:${port}/next`, 40000); } catch (e) { await stop(); throw new Error(e.message + '\n' + log); }
  console.log(`sample dashboard started (pid ${child.pid}, port ${port}, state ${state})`);
  return { base: `http://127.0.0.1:${port}`, stop };
}

// Runs inside the page: the text nodes whose contrast is under the minimum, worst case over the brightest point of each light.
function contrastFailures(min) {
  const parse = (c) => {
    const h = /^#([0-9a-f]{6})$/i.exec((c || '').trim());
    if (h) return { r: parseInt(h[1].slice(0, 2), 16), g: parseInt(h[1].slice(2, 4), 16), b: parseInt(h[1].slice(4, 6), 16), a: 1 };
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const over = (top, bottom) => {
    const a = top.a + bottom.a * (1 - top.a);
    if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
    const mix = (t, b) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
    return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
  };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const root = getComputedStyle(document.documentElement);
  const tok = (n) => parse(root.getPropertyValue(n).trim());
  const ground = tok('--ground');
  // under a panel the page shows the ground, or the ground lit by the brightest point of one light
  const bases = [ground].concat(['--light-blue', '--light-teal', '--light-indigo'].map((n) => over(tok(n), ground)));
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.replace(/\s+/g, ' ').trim();
    const el = node.parentElement;
    if (!text || !el || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
    const cs = getComputedStyle(el);
    if (el.getClientRects().length === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
    // the backgrounds between the text and the page, top first, up to the first opaque one
    const chain = [];
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const bg = parse(getComputedStyle(e).backgroundColor);
      if (bg && bg.a > 0) { chain.push(bg); if (bg.a >= 1) break; }
    }
    let worst = Infinity;
    for (const base of bases) {
      let surface = base;
      for (let i = chain.length - 1; i >= 0; i--) surface = over(chain[i], surface);
      const fg = over(parse(cs.color) || { r: 255, g: 255, b: 255, a: 1 }, surface);
      worst = Math.min(worst, ratio(fg, surface));
    }
    if (worst < min) out.push({ text: text.slice(0, 60), ratio: Math.round(worst * 100) / 100, where: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '') });
  }
  return out;
}

// Runs inside the page: the controls Tab should reach.
function markControls() {
  const sel = 'a[href], button, input, select, textarea, [tabindex]';
  const els = Array.from(document.querySelectorAll(sel)).filter((e) => {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.disabled && e.getAttribute('tabindex') !== '-1' && !e.closest('[hidden]');
  });
  window.__shadow = {};
  els.forEach((e, i) => { e.setAttribute('data-chk', String(i)); window.__shadow[i] = getComputedStyle(e).boxShadow; });
  return els.map((e) => ({ i: e.getAttribute('data-chk'), what: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + ' "' + (e.textContent || e.getAttribute('aria-label') || e.getAttribute('value') || '').trim().slice(0, 30) + '"', h: Math.round(e.getBoundingClientRect().height), w: Math.round(e.getBoundingClientRect().width) }));
}

function focusState() {
  const a = document.activeElement;
  if (!a || a === document.body || a === document.documentElement) return { none: true };
  const cs = getComputedStyle(a);
  const m = /rgba?\(([^)]+)\)/.exec(cs.outlineColor || '');
  const alpha = m ? (m[1].split(/[\s,/]+/).filter(Boolean).length > 3 ? Number(m[1].split(/[\s,/]+/).filter(Boolean)[3]) : 1) : 0;
  return { i: a.getAttribute('data-chk'), before: (window.__shadow || {})[a.getAttribute('data-chk')], tag: a.tagName.toLowerCase() + (a.id ? '#' + a.id : ''), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), alpha, shadow: cs.boxShadow };
}

async function checkOne(browser, base, id, [width, height], problems, shots) {
  const label = `${id} @${width}`;
  const origin = new URL(base).origin;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const fail = (msg) => problems.push(`${label}: ${msg}`);
  let approvals403 = 0;
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = m.location().url || '';
    if (isFavicon(url) || (ownSample && isApprovals403(url, 403) && /\b403\b/.test(m.text()))) return;
    fail(`console error: ${m.text()} (${url})`);
  });
  page.on('pageerror', (e) => fail(`page error: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() < 400 || new URL(r.url()).origin !== origin || isFavicon(r.url())) return;
    if (ownSample && isApprovals403(r.url(), r.status())) { expected.push(label); approvals403 += 1; return; }
    fail(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on('requestfailed', (r) => { if (!isFavicon(r.url())) fail(`request failed ${r.method()} ${r.url()} ${r.failure() && r.failure().errorText}`); });
  // read-only guard: nothing but a same-origin GET leaves the page
  await page.route('**/*', (route) => {
    const r = route.request(), u = new URL(r.url());
    if (r.method() !== 'GET' || u.origin !== origin) { fail(`blocked ${r.method()} ${r.url()}`); route.abort(); } else route.continue();
  });
  await page.goto(`${base}/next#${id}`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => { const m = document.getElementById('mode'); return m && m.textContent && !/Checking the engine/.test(m.textContent); }, null, { timeout: 20000 });
  if (id === 'gallery') await page.waitForSelector('#g-chart canvas', { timeout: 10000 }).catch(() => fail('the gallery chart did not draw (no canvas)'));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);

  if (approvals403 > 2) fail(`GET /api/approvals answered 403 ${approvals403} times in one page load (at most 2 allowed)`);
  const title = await page.textContent('#title');
  const mode = (await page.textContent('#mode')).replace(/\s+/g, ' ').trim();
  if (/Mode not known/i.test(mode)) fail(`the header says "${mode}" although the sample dashboard answered`);
  if (await page.isDisabled('#stop')) fail('the Stop button is disabled on a dashboard that is not halted');
  if (!(await page.textContent('#page')).trim()) fail('the page area is empty');

  const file = path.join(OUT, `${id}-${width}.jpg`);
  if (SHOTS) {
    // The page background is fixed to the window, which is right for a person scrolling (checked in a browser: the lights stay
    // put) but a full-page capture paints it once, in the first window height, leaving a hard band on a long page. For the capture
    // only, let it scroll with the page so the lights spread over the whole picture.
    const tag = await page.addStyleTag({ content: 'html { min-height: 100vh; } body { background-attachment: scroll !important; }' });
    await page.screenshot({ path: file, fullPage: true, type: 'jpeg', quality: QUALITY });
    await tag.evaluate((e) => e.remove());
    shots.push(file);
  }

  const dupes = await page.evaluate(() => { const seen = {}, d = []; document.querySelectorAll('[id]').forEach((e) => { if (seen[e.id]) d.push(e.id); seen[e.id] = 1; }); return d; });
  dupes.forEach((d) => fail(`duplicate id "${d}"`));
  const over = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, win: window.innerWidth }));
  if (over.doc > over.win || over.body > over.win) fail(`the page scrolls sideways (scrollWidth ${over.doc}/${over.body} > width ${over.win})`);

  const low = await page.evaluate(contrastFailures, MIN_CONTRAST);
  low.slice(0, 8).forEach((l) => fail(`contrast ${l.ratio}:1 under ${MIN_CONTRAST} for "${l.text}" in ${l.where}`));
  if (low.length > 8) fail(`... and ${low.length - 8} more low-contrast text nodes`);

  const controls = await page.evaluate(markControls);
  // #tv-attr-logo is the attribution link the chart library's licence requires; it is not ours to resize
  controls.forEach((c) => { if ((c.h < 44 || c.w < 44) && !/#tv-attr-logo/.test(c.what)) fail(`touch target under 44 px: ${c.what} is ${c.w}x${c.h}`); });
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.scrollTo(0, 0); });
  const reached = new Set();
  for (let k = 0; k < controls.length * 2 + 12; k++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(focusState);
    if (f.none) { if (reached.size >= controls.length) break; continue; }
    if (f.i !== null) reached.add(f.i);
    // a visible outline, or a box-shadow that is different from the one the control had before it was focused
    const ring = f.style !== 'none' && f.width > 0 && f.alpha > 0;
    const shadow = f.shadow && f.shadow !== 'none' && f.shadow !== f.before;
    if (!ring && !shadow) fail(`no visible focus outline on ${f.tag}`);
  }
  controls.forEach((c) => { if (!reached.has(c.i)) fail(`Tab never reached ${c.what}`); });
  console.log(`${label}: "${title}" | ${mode} | ${controls.length} controls, ${reached.size} reached | ${low.length} low-contrast | ${SHOTS ? path.basename(file) + ' ' + (fs.statSync(file).size / 1024).toFixed(0) + ' KB' : 'no screenshot'}`);

  if (id === 'gallery' && width === 1440) await galleryInteractions(page, fail);
  await ctx.close();
}

// The gallery's own buttons only: a sample dialog and drawer open and close, and a toast shows. Nothing is sent anywhere.
async function galleryInteractions(page, fail) {
  await page.click('#g-open-typed');
  if (!(await page.isVisible('dialog[open]'))) { fail('the sample confirmation did not open'); return; }
  if (!(await page.isDisabled('dialog[open] .dialog-confirm'))) fail('the typed-word confirm button is enabled before the word is typed');
  await page.fill('dialog[open] .dialog-input', 'sample');
  if (!(await page.isDisabled('dialog[open] .dialog-confirm'))) fail('the typed word was accepted in the wrong case');
  await page.fill('dialog[open] .dialog-input', 'SAMPLE');
  if (await page.isDisabled('dialog[open] .dialog-confirm')) fail('the typed-word confirm button stayed disabled after the exact word');
  await page.keyboard.press('Escape');
  if (await page.locator('dialog[open]').count()) fail('Escape did not close the sample confirmation');
  const back = await page.evaluate(() => document.activeElement && document.activeElement.id);
  if (back !== 'g-open-typed') fail(`focus did not return to the button that opened the dialog (it is on "${back}")`);
  await page.waitForSelector('.toast-region .toast', { timeout: 3000 }).catch(() => fail('no toast after cancelling the sample confirmation'));
  if (await page.locator('.toast-region[aria-live="polite"]').count() !== 1) fail('the polite live region is missing');
  await page.click('#g-open-drawer');
  if (!(await page.isVisible('.detail-drawer'))) fail('the detail drawer did not open');
  await page.keyboard.press('Escape');
  if (await page.locator('.detail-drawer').count()) fail('Escape did not close the detail drawer');
}

async function main() {
  if (SHOTS) { fs.mkdirSync(OUT, { recursive: true }); for (const f of fs.readdirSync(OUT)) if (/\.jpg$/.test(f)) fs.unlinkSync(path.join(OUT, f)); }
  const sample = ARG_BASE ? null : await startSample();
  ownSample = sample !== null;
  const base = (ARG_BASE || sample.base).replace(/\/$/, '');
  const problems = [], shots = [];
  let browser;
  try {
    browser = await chromium.launch();
    for (const size of SIZES) for (const id of PAGES) await checkOne(browser, base, id, size, problems, shots);
  } finally {
    if (browser) await browser.close();
    if (sample) await sample.stop();
  }
  const total = shots.reduce((n, f) => n + fs.statSync(f).size, 0);
  console.log(`expected answers (GET /api/approvals is 403 on the sample this tool started, read as approvals off): ${expected.length}`);
  console.log(SHOTS ? `${shots.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${OUT}` : 'screenshots not written (run with --shots)');
  if (SHOTS && shots.length !== PAGES.length * SIZES.length) problems.push(`expected ${PAGES.length * SIZES.length} screenshots, wrote ${shots.length}`);
  if (SHOTS && total > 4 * 1024 * 1024) problems.push(`screenshots total ${(total / 1024 / 1024).toFixed(2)} MB, over the 4 MB limit`);
  if (problems.length) {
    console.error(`FAILED: ${problems.length} problem(s)\n` + problems.join('\n'));
    process.exit(1);
  }
  console.log('OK: no sideways scroll, no console errors, every control reachable by Tab with a visible outline, contrast at least 4.5:1, no request other than a same-origin GET');
}

main().catch((e) => { console.error(e); process.exit(1); });
