#!/usr/bin/env node
// Browser check of the new /next shell: every destination and the component gallery, at 1440, 1024 and 768 px wide.
// Usage: node tools/next_check.js [--shots] [--stage5 | --stage6 | --stage7 | --stage8 | --stage8b | --stage9 | --stage9s | --stage9b | --stage9b2 | --stage9b3 | --stage9b4] [base-url]
//   Without --shots it only checks. With --shots it also writes the 27 screenshots (replacing the old ones).
//   With --stage5 it runs only the fixture check of the Overview and Portfolio pages (see the "Stage 5" block below); with --stage5 --shots it
//   writes docs/design/rebuild/stage5/<page>-<state>-<width>.jpg and leaves the stage 1 pictures alone.
//   With no argument it starts the offline sample dashboard itself (python -m trading_agent ui --demo --no-open) on a free
//   port, in a throwaway folder: its own working directory (so no .env is read), its own STATE_DIR, and an environment
//   with no credentials in it. It stops that server by its process id and deletes the folder when it ends.
//   With a base URL it uses that server and starts nothing. Never point it at a real dashboard you care about: it only
//   ever sends GET requests, but it is meant for the sample.
// Read-only by construction: the page is never asked to press Stop, and every request that is not a GET to the same origin is
// blocked and fails the run.
// Fails (exit 1) on: sideways page scroll, a console error or failed request, a control that Tab cannot reach, a focused control
// with no visible outline, a duplicate id, a text node whose contrast is under 4.5 to 1 against the real computed colour of the surface it sits on, a header that still says "Mode not known" once the sample answered, a gallery chart that did not draw.
// With --shots: 27 JPEG screenshots (quality 70) in docs/design/rebuild/stage1/<page>-<width>.jpg.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
// (playwright is required only where the browser is launched, so this file can be loaded, and finish() and shotsPlan() used, on a machine without it)

const ROOT = path.join(__dirname, '..');
const SHOTS = process.argv.includes('--shots');
const STAGE5 = process.argv.includes('--stage5');
const STAGE7 = process.argv.includes('--stage7');   // the Strategy lab, fixture-fed (see "Stage 7" below)
const STAGE9 = process.argv.includes('--stage9');   // System health, every fixture state, the flows and the request log (see "System health (stage 9)" below)
const STAGE9S = process.argv.includes('--stage9s');   // the Settings page, every state and flow, fixture-fed, every request recorded (see "Settings (stage 9, part C)" below)
const STAGE9B = process.argv.includes('--stage9b');   // the practice side (the Practice view of Portfolio and of the other destinations), every state and confirmation, fixture-fed, every request recorded (see "The practice side (stage 9b, part 1)" below)
const STAGE9B2 = process.argv.includes('--stage9b2');   // stage 9b, part 2: Dismiss and Restore, the paper order of a card, the hand-offs, position size and trade cost, fixture-fed, every request recorded (see "Stage 9b, part 2" below)
const STAGE9B3 = process.argv.includes('--stage9b3');   // stage 9b, part 3: the search dialog, the question box and its answer panel, voice against stand-ins, fixture-fed, every request recorded (see "Stage 9b, part 3" below)
const STAGE9B4 = process.argv.includes('--stage9b4');   // stage 9b, part 4: the full stock drawer, US, UK and Japan stocks, the two market pickers, the fan, the two saved files, fixture-fed, every request recorded (see "Stage 9b, part 4" below)
const STAGE9C = process.argv.includes('--stage9c');   // stage 9c: the Run buttons of the Strategy lab, fixture-fed, every request recorded and every send answered here (see "Stage 9c" below)
const STAGE8B = process.argv.includes('--stage8b');   // the Screener, every state at 1440, 1024 and 768 px, fixture-fed (see "The Screener (stage 8b)" below)
const STAGE8 = process.argv.includes('--stage8');   // Replay, every state, fixture-fed (see "Replay (stage 8a)" below)
const STAGE6 = process.argv.includes('--stage6');   // the Deals and orders approvals section, fixture-fed (see "Stage 6" below)
const ARG_BASE = process.argv.slice(2).find((a) => !a.startsWith('--'));
const OUT = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage1');
const OUT5 = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage5');
const OUT6 = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage6');
const OUT7 = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage7');
const OUT8 = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage8');
const OUT8B = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage8b');
const OUT9 = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage9');
const OUT9S = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage9s');
const OUT9B = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage9b');
const OUT9B2 = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage9b-2');
const OUT9B3 = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage9b-3');
const OUT9B4 = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage9b-4');
const OUT9C = path.join(ROOT, 'docs', 'design', 'rebuild', 'stage9c');
const QUALITY9B = 20;   // stage 9b pictures: the same as stage 9s (very long pages at normal density)
const QUALITY9B_DIALOG = 60;   // the confirmations: the window only (stage 9s uses 70; 32 of them at 70 leave no room under the 6 MB limit)
const QUALITY9S = 20;   // stage 9s pictures: very long pages at normal density, kept under 6 MB in all
const QUALITY9 = 34;   // stage 9 pictures: twice the pixel density, the top of the long pages, kept under 6 MB in all
const QUALITY8B = 32;   // stage 8b pictures: taken at twice the pixel density, kept under 6 MB in all
const QUALITY8 = 32;   // stage 8 pictures: long full pages, kept under 6 MB in all
const QUALITY7 = 45;   // stage 7 pictures: very long full pages, kept under 6 MB in all
// Where --shots writes, and what it may remove. A run writes only into the folder of its own stage (stage 1 with no stage flag), clears only the .jpg files directly inside it and can never be
// pointed at another stage's folder: STAGE7_SHOTS may name a scratch folder, not one of the four. tests/test_next_shots_guard.py runs this against a scratch copy of the tree.
function shotsPlan(argv, env) {
  const flags = ['--stage5', '--stage6', '--stage7', '--stage8', '--stage8b', '--stage9', '--stage9s', '--stage9b', '--stage9b2', '--stage9b3', '--stage9b4', '--stage9c'].filter((f) => argv.includes(f));
  if (flags.length > 1) throw new Error('give at most one --stageN flag');
  const own = { '--stage5': OUT5, '--stage6': OUT6, '--stage7': OUT7, '--stage8': OUT8, '--stage8b': OUT8B, '--stage9': OUT9, '--stage9s': OUT9S, '--stage9b': OUT9B, '--stage9b2': OUT9B2, '--stage9b3': OUT9B3, '--stage9b4': OUT9B4, '--stage9c': OUT9C }[flags[0]] || OUT;
  const scratch = flags[0] === '--stage7' ? env.STAGE7_SHOTS : flags[0] === '--stage8' ? env.STAGE8_SHOTS : flags[0] === '--stage8b' ? env.STAGE8B_SHOTS : flags[0] === '--stage9' ? env.STAGE9_SHOTS : flags[0] === '--stage9s' ? env.STAGE9S_SHOTS : flags[0] === '--stage9b' ? env.STAGE9B_SHOTS : flags[0] === '--stage9b2' ? env.STAGE9B2_SHOTS : flags[0] === '--stage9b3' ? env.STAGE9B3_SHOTS : flags[0] === '--stage9b4' ? env.STAGE9B4_SHOTS : flags[0] === '--stage9c' ? env.STAGE9C_SHOTS : undefined;   // a scratch folder, for tests; stages 1, 5 and 6 have none
  const dir = scratch ? path.resolve(scratch) : own;
  if (dir !== own && [OUT, OUT5, OUT6, OUT7, OUT8, OUT8B, OUT9, OUT9S, OUT9B, OUT9B2, OUT9B3, OUT9B4, OUT9C].some((p) => dir === p || dir.startsWith(p + path.sep))) throw new Error(`--shots may not write into another stage's folder (${dir})`);
  if (dir !== own && (dir === ROOT || dir.startsWith(ROOT + path.sep))) throw new Error(`STAGE7_SHOTS, STAGE8_SHOTS, STAGE8B_SHOTS, STAGE9_SHOTS, STAGE9S_SHOTS, STAGE9B_SHOTS, STAGE9B2_SHOTS, STAGE9B3_SHOTS, STAGE9B4_SHOTS and STAGE9C_SHOTS may name a scratch folder outside the repository, not a place inside it (${dir})`);   // docs/design/rebuild, baseline, the repository itself
  return { dir, own, pattern: flags[0] === '--stage7' ? STAGE7_FILES : flags[0] === '--stage8' ? STAGE8_FILES : flags[0] === '--stage8b' ? STAGE8B_FILES : flags[0] === '--stage9' ? STAGE9_FILES : flags[0] === '--stage9s' ? STAGE9S_FILES : flags[0] === '--stage9b' ? STAGE9B_FILES : flags[0] === '--stage9b2' ? STAGE9B2_FILES : flags[0] === '--stage9b3' ? STAGE9B3_FILES : flags[0] === '--stage9b4' ? STAGE9B4_FILES : flags[0] === '--stage9c' ? STAGE9C_FILES : /\.jpg$/ };
}
const STAGE7_FILES = /^strategy-[^/\\]*\.jpg$/;   // stage 7 clears only the pictures it makes itself
const STAGE8_FILES = /^replay-[^/\\]*\.jpg$/;   // so does stage 8
const STAGE8B_FILES = /^screener-[^/\\]*\.jpg$/;   // and stage 8b
const STAGE9_FILES = /^health-[^/\\]*\.jpg$/;   // and stage 9 (System health)
const STAGE9S_FILES = /^settings-[^/\\]*\.jpg$/;   // and stage 9s (Settings)
const STAGE9B_FILES = /^practice-[^/\\]*\.jpg$/;   // and stage 9b (the practice side)
const STAGE9B2_FILES = /^part2-[^/\\]*\.jpg$/;   // and stage 9b, part 2
const STAGE9B3_FILES = /^part3-[^/\\]*\.jpg$/;   // and stage 9b, part 3
const STAGE9B4_FILES = /^part4-[^/\\]*\.jpg$/;   // and stage 9b, part 4
const STAGE9C_FILES = /^run-[^/\\]*\.jpg$/;   // and stage 9c
function clearShots(dir, pattern) {
  pattern = pattern || /\.jpg$/;
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) if (f.isFile() && pattern.test(f.name)) { fs.unlinkSync(path.join(dir, f.name)); n++; }
  return n;
}
let SHOTS_DIR7 = OUT7;
let SHOTS_DIR8 = OUT8;
let SHOTS_DIR8B = OUT8B;
let SHOTS_DIR9 = OUT9;
let SHOTS_DIR9S = OUT9S;
let SHOTS_DIR9B = OUT9B;
let SHOTS_DIR9B2 = OUT9B2;
let SHOTS_DIR9B3 = OUT9B3;
let SHOTS_DIR9B4 = OUT9B4;
let SHOTS_DIR9C = OUT9C;
const PAGES = ['overview', 'portfolio', 'deals', 'research', 'strategy', 'replay', 'screener', 'health', 'gallery'];
const SIZES = [[1440, 900], [1024, 768], [768, 1024]];
const SIZES_8B = SIZES.concat([[390, 844], [412, 915]]);   // --stage8b also looks at two phone widths
const PHONE_W = [390, 412];
const QUALITY = 70;
const QUALITY6 = 55;   // stage 6 pictures: long full pages, kept under 6.5 MB in all
// Toasts hide part of a picture and are not part of the page: dismiss them (the button is the page's own) before a shot.
const dismissToasts = (page) => page.evaluate(() => document.querySelectorAll('.toast-region .toast-close').forEach((b) => b.click())).then(() => page.waitForTimeout(80)).catch(() => {});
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

// Runs inside the page: the text nodes whose contrast is under the minimum, measured from the real computed colours (the ground, then every
// background between the text and the page).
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
  const bases = [ground];   // the page is one flat colour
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

// Runs inside the page: elements with a blurred backdrop that sit inside another element with one (a second blur over a blur).
function nestedBlurs() {
  const blurred = (e) => { const cs = getComputedStyle(e); const v = cs.backdropFilter && cs.backdropFilter !== 'none' ? cs.backdropFilter : (cs.webkitBackdropFilter || 'none'); return /blur/.test(v); };
  const name = (e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '');
  const out = [];
  document.querySelectorAll('*').forEach((e) => {
    if (!blurred(e)) return;
    for (let p = e.parentElement; p; p = p.parentElement) if (blurred(p)) { out.push(name(e) + ' inside ' + name(p)); break; }
  });
  return out;
}

// Runs inside the page: the controls Tab should reach.
function markControls() {
  const sel = 'a[href], button, input, select, textarea, [tabindex]';
  const els = Array.from(document.querySelectorAll(sel)).filter((e) => {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.disabled && e.getAttribute('tabindex') !== '-1' && !e.closest('[hidden]') && !e.closest('[inert]') && !(e.closest('details:not([open])') && !e.closest('summary'));
  });
  const hit = (e) => (e.matches('input[type="checkbox"], input[type="radio"]') && e.closest('label')) || e;   // a tick box inside its label is pressed through the label: the label is the target
  window.__shadow = {};
  els.forEach((e, i) => { e.setAttribute('data-chk', String(i)); window.__shadow[i] = getComputedStyle(e).boxShadow; });
  return els.map((e) => ({ i: e.getAttribute('data-chk'), what: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + ' "' + (e.textContent || e.getAttribute('aria-label') || e.getAttribute('value') || '').trim().slice(0, 30) + '"', h: Math.round(hit(e).getBoundingClientRect().height), w: Math.round(hit(e).getBoundingClientRect().width) }));
}

function focusState() {
  const a = document.activeElement;
  if (!a || a === document.body || a === document.documentElement) return { none: true };
  const cs = getComputedStyle(a);
  const m = /rgba?\(([^)]+)\)/.exec(cs.outlineColor || '');
  const alpha = m ? (m[1].split(/[\s,/]+/).filter(Boolean).length > 3 ? Number(m[1].split(/[\s,/]+/).filter(Boolean)[3]) : 1) : 0;
  return { skip: a.classList.contains('skip-link'), i: a.getAttribute('data-chk'), before: (window.__shadow || {})[a.getAttribute('data-chk')], tag: a.tagName.toLowerCase() + (a.id ? '#' + a.id : ''), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), alpha, shadow: cs.boxShadow };
}

async function checkOne(browser, base, id, [width, height], problems, shots, st = null) {
  const label = st ? `${id}/${st.name} @${width}` : `${id} @${width}`;
  const origin = new URL(base).origin;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: st && st.scale ? st.scale : 1, ...(st && st.timezone ? { timezoneId: st.timezone } : {}) });   // (stage 9 sets the browser's zone to New York: every time on the page must still be IST)
  const page = await ctx.newPage();
  const fail = (msg) => problems.push(`${label}: ${msg}`);
  if (st && st.coverage) await st.coverage.start(page);
  if (st && st.before) await st.before(page);   // stage 9b, part 3: the stand-ins for the browser's speech interfaces go in before any script of the page
  let approvals403 = 0;
  const allowed = st ? st.allow : [];
  const allowedHit = (url, status) => { try { return allowed.some((a) => a.path === new URL(url).pathname && (status === undefined || a.status === status)); } catch (e) { return false; } };
  const allowedSeen = new Set();
  const droppedHit = (url) => { try { return !!(st && st.dropped) && st.dropped.includes(new URL(url).pathname); } catch (e) { return false; } };
  const droppedSeen = new Set();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = m.location().url || '';
    if (st && allowedHit(url) && /\b([45]\d\d)\b/.test(m.text())) return;
    if (isFavicon(url) || (ownSample && isApprovals403(url, 403) && /\b403\b/.test(m.text()))) return;
    if (st && droppedHit(url) && /net::ERR_FAILED/.test(m.text())) return;   // (stage 9b: the one send this tool leaves unanswered on purpose)
    fail(`console error: ${m.text()} (${url})`);
  });
  page.on('pageerror', (e) => fail(`page error: ${e.message}`));
  let stateReads = 0;
  page.on('request', (r) => { try { if (r.method() === 'GET' && new URL(r.url()).pathname === '/api/state') stateReads += 1; } catch (e) { /* not a url */ } });
  page.on('response', (r) => {
    if (r.status() < 400 || new URL(r.url()).origin !== origin || isFavicon(r.url())) return;
    if (st && allowedHit(r.url(), r.status())) { allowedSeen.add(new URL(r.url()).pathname); return; }
    if (ownSample && isApprovals403(r.url(), r.status())) { expected.push(label); approvals403 += 1; return; }
    fail(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on('requestfailed', (r) => { if (st && r.method() === 'POST' && droppedHit(r.url())) { droppedSeen.add(new URL(r.url()).pathname); return; } if (!isFavicon(r.url())) fail(`request failed ${r.method()} ${r.url()} ${r.failure() && r.failure().errorText}`); });
  // read-only guard: nothing but a same-origin GET leaves the page
  if (st && st.handler) await page.route('**/*', st.handler(origin, fail));
  else if (st) await page.route('**/*', fixtureHandler(st.answers, origin, fail, st.post));
  else await page.route('**/*', (route) => {
    const r = route.request(), u = new URL(r.url());
    if (r.method() !== 'GET' || u.origin !== origin) { fail(`blocked ${r.method()} ${r.url()}`); route.abort(); } else route.continue();
  });
  if (st) await page.clock.setFixedTime(new Date(st.clock || STAGE5_NOW));
  await page.goto(`${base}/next#${st && st.hash ? st.hash : id}`, { waitUntil: 'load', timeout: 30000 });   // a state may open on a page address with its filters (stage 6)
  await page.waitForFunction(() => { const m = document.getElementById('mode'); return m && m.textContent && !/Checking the engine/.test(m.textContent); }, null, { timeout: 20000 });
  if (id === 'gallery') await page.waitForSelector('#g-chart canvas', { timeout: 10000 }).catch(() => fail('the gallery chart did not draw (no canvas)'));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);

  if (approvals403 > 2) fail(`GET /api/approvals answered 403 ${approvals403} times in one page load (at most 2 allowed)`);
  const title = await page.textContent('#title');
  const mode = (await page.textContent('#mode')).replace(/\s+/g, ' ').trim();
  const unreadableHeader = st && st.unreadableFile === true && /^Mode not knownThe saved \.env could not be read, so the saved setting is not known\.$/.test(mode);   // (the one state where the engine itself says the saved file cannot be read: the header says so, truthfully)
  if (/Mode not known/i.test(mode) && !unreadableHeader) fail(`the header says "${mode}" although the sample dashboard answered`);
  if (st) {
    if (!unreadableHeader && !/Recommendations only|Dry run|Practice|Real orders|All trading is stopped/.test(mode)) fail(`the header does not name a real mode: "${mode}"`);
    await stage5Settle(page, fail);
    if (stateReads > 2) fail(`${stateReads} GET /api/state requests while the page loaded: the header and the page must share one read (at most 2)`);
    if (st.prepare) await st.prepare(page, fail);
  }
  // the Replay badge and the violet edge: present on the replay route only, in words, and the engine's own mode badge stays beside it
  {
    const ctx = await page.evaluate(() => ({ route: location.hash.slice(1).split('?')[0], text: (document.getElementById('context') || {}).textContent || '', edge: document.querySelector('.shell').getAttribute('data-context'), mode: (document.getElementById('mode') || {}).textContent || '' }));
    if (ctx.route === 'replay') {
      if (!/^\s*Replay · .*past prices · practice money · nothing here reaches Groww\s*$/.test(ctx.text)) fail(`the Replay badge is missing or wrong on the replay page: "${ctx.text}"`);
      if (ctx.edge !== 'replay') fail(`the replay page has no data-context="replay" on .shell (it is ${JSON.stringify(ctx.edge)})`);
      if (!ctx.mode.trim() || /Replay ·/.test(ctx.mode)) fail('the engine\'s own mode badge must stay, unchanged by the Replay badge');
    } else if (st && st.practice) {   // stage 9b: the Practice view has its own badge and edge, and the engine's mode badge stays beside it, unchanged
      if (ctx.text.trim() !== 'PRACTICE · practice money only') fail(`the PRACTICE badge is missing or wrong on "${ctx.route}": "${ctx.text}"`);
      if (ctx.edge !== 'practice') fail(`the Practice view has no data-context="practice" on .shell (it is ${JSON.stringify(ctx.edge)})`);
      if (!ctx.mode.trim() || /PRACTICE ·/.test(ctx.mode)) fail('the engine\'s own mode badge must stay, unchanged by the PRACTICE badge');
    } else {
      if (ctx.text.trim() !== '') fail(`the Replay badge shows on "${ctx.route}": "${ctx.text}"`);
      if (ctx.edge !== null) fail(`.shell has data-context on "${ctx.route}"`);
    }
    if (/Paper trading only/i.test(ctx.text + ctx.mode)) fail('the header says "Paper trading only"');
    if (ctx.route === 'replay') {   // leaving the replay page clears the badge and the edge at once, and coming back does not keep a day from before
      const here = await page.evaluate(() => location.hash);
      await page.evaluate(() => { location.hash = '#overview'; });
      await page.waitForFunction(() => document.getElementById('title').textContent === 'Overview', null, { timeout: 10000 }).catch(() => fail('could not move from the replay page to Overview'));
      const away = await page.evaluate(() => ({ text: document.getElementById('context').textContent, edge: document.querySelector('.shell').getAttribute('data-context') }));
      if (away.text.trim() !== '' || away.edge !== null) fail(`after leaving the replay page the badge or the edge stayed: ${JSON.stringify(away)}`);
      await page.goto(`${base}/next${here}`, { waitUntil: 'load', timeout: 30000 });   // a fresh load: focus and the Tab start point are where the checks below expect them
      await page.reload({ waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => { const m = document.getElementById('mode'); return m && m.textContent && !/Checking the engine/.test(m.textContent) && document.getElementById('title').textContent === 'Replay'; }, null, { timeout: 20000 }).catch(() => fail('could not return to the replay page'));
      await page.waitForTimeout(300);
    }
  }
  if (await page.isDisabled('#stop') && !(st && st.stopped)) fail('the Stop button is disabled on a dashboard that is not halted');
  if (!(await page.textContent('#page')).trim()) fail('the page area is empty');

  if (st && st.early) await st.early(page, fail);   // stage 8: the flow of the state (a form filled, a box opened, a step running) runs before the picture and the checks below
  const file = st && st.shotFile ? st.shotFile(width) : st ? path.join(OUT5, `${id}-${st.name}-${width}.jpg`) : path.join(OUT, `${id}-${width}.jpg`);
  if (SHOTS && (!st || st.shoot(width))) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const clip = st && st.clip ? { x: 0, y: 0, width, height: Math.min(st.clip, await page.evaluate(() => document.documentElement.scrollHeight)) } : null;   // (stage 9: the informative top of a very long page)
    await page.screenshot({ path: file, fullPage: true, type: 'jpeg', quality: st && st.quality ? st.quality : QUALITY, ...(clip ? { clip } : {}) });
    shots.push(file);
  }

  const dupes = await page.evaluate(() => { const seen = {}, d = []; document.querySelectorAll('[id]').forEach((e) => { if (seen[e.id]) d.push(e.id); seen[e.id] = 1; }); return d; });
  dupes.forEach((d) => fail(`duplicate id "${d}"`));
  const over = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, win: window.innerWidth }));
  if (over.doc > over.win || over.body > over.win) fail(`the page scrolls sideways (scrollWidth ${over.doc}/${over.body} > width ${over.win})`);

  (await page.evaluate(nestedBlurs)).forEach((b) => fail(`a second blur over a blur: ${b}`));
  const low = await page.evaluate(contrastFailures, MIN_CONTRAST);
  low.slice(0, 8).forEach((l) => fail(`contrast ${l.ratio}:1 under ${MIN_CONTRAST} for "${l.text}" in ${l.where}`));
  if (low.length > 8) fail(`... and ${low.length - 8} more low-contrast text nodes`);

  const controls = await page.evaluate(markControls);
  // #tv-attr-logo is the attribution link the chart library's licence requires; it is not ours to resize
  controls.forEach((c) => { if ((c.h < 44 || c.w < 44) && !/#tv-attr-logo/.test(c.what)) fail(`touch target under 44 px: ${c.what} is ${c.w}x${c.h}`); });
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.scrollTo(0, 0); });
  const reached = new Set();
  let firstStop = null, skipBox = null;
  if (st && st.dialog) {   // stage 8: a confirmation is open and the page behind it cannot be reached; the box's own buttons are checked instead
    await r8DialogChecks(page, fail, st);
    if (st.dialogChecks) await st.dialogChecks(page, fail);
  } else {
    for (let k = 0; k < controls.length * 2 + 12; k++) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate(focusState);
      if (f.none) { if (reached.size >= controls.length) break; continue; }
      if (firstStop === null) {
        firstStop = f;
        skipBox = await page.evaluate(() => { const l = document.querySelector('.skip-link'); if (!l || document.activeElement !== l) return null; const r = l.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: window.innerWidth }; });
      }
      if (f.i !== null) reached.add(f.i);
      // a visible outline, or a box-shadow that is different from the one the control had before it was focused
      const ring = f.style !== 'none' && f.width > 0 && f.alpha > 0;
      const shadow = f.shadow && f.shadow !== 'none' && f.shadow !== f.before;
      if (!ring && !shadow) fail(`no visible focus outline on ${f.tag}`);
    }
    controls.forEach((c) => { if (!reached.has(c.i)) fail(`Tab never reached ${c.what}`); });
    if (!firstStop || firstStop.tag !== 'a' || !firstStop.skip) fail(`the first thing Tab reaches is ${firstStop ? firstStop.tag : 'nothing'}, not the "Skip to content" link`);
    else {
      // it is visible once focused, and using it moves focus to the page area without changing the address
      const box = skipBox;
      if (!box || box.top < 0 || box.bottom <= 0 || box.left < 0 || box.right > box.w) fail('the skip link is not visible on screen while it has focus');
      const before = await page.evaluate(() => location.hash);
      await page.focus('.skip-link'); await page.keyboard.press('Enter');
      const after = await page.evaluate(() => ({ hash: location.hash, id: document.activeElement && document.activeElement.id, title: document.getElementById('title').textContent }));
      if (after.hash !== before) fail(`the skip link changed the address from "${before}" to "${after.hash}"`);
      if (after.id !== 'page') fail(`the skip link did not move focus to the page area (focus is on "${after.id}")`);
      if (after.title !== title) fail(`the skip link changed the page ("${title}" to "${after.title}")`);
    }
  }
  const shotNote = SHOTS && (!st || st.shoot(width)) ? path.basename(file) + ' ' + (fs.statSync(file).size / 1024).toFixed(0) + ' KB' : 'no screenshot';
  if (st) {
    await stage5Checks(page, id, st, width, fail);
    for (const a of allowed) if (!allowedSeen.has(a.path)) fail(`the expected ${a.status} answer for ${a.path} never arrived (the state did not exercise it)`);
    for (const p of st.dropped || []) if (!droppedSeen.has(p)) fail(`the send to ${p} that was to get no answer was never made`);
  }
  console.log(`${label}: "${title}" | ${mode} | ${controls.length} controls, ${reached.size} reached | ${low.length} low-contrast | ${shotNote}`);

  if (id === 'gallery' && width === 1440) await galleryInteractions(page, fail);
  if (st && st.coverage) await st.coverage.finish(page);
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
  // a very long title must wrap inside the dialog, and nothing in the open dialog may blur a second time
  await page.click('#g-open-long');
  if (!(await page.isVisible('dialog[open]'))) fail('the long-title sample confirmation did not open');
  else {
    const d = await page.evaluate(() => { const e = document.querySelector('dialog[open]'); return { sw: e.scrollWidth, cw: e.clientWidth, doc: document.documentElement.scrollWidth, win: window.innerWidth }; });
    if (d.sw > d.cw) fail(`the dialog scrolls sideways (scrollWidth ${d.sw} > clientWidth ${d.cw})`);
    if (d.doc > d.win) fail(`the page scrolls sideways while the dialog is open (${d.doc} > ${d.win})`);
    (await page.evaluate(nestedBlurs)).forEach((b) => fail(`with the dialog open, a second blur over a blur: ${b}`));
  }
  await page.keyboard.press('Escape');
  if (await page.locator('dialog[open]').count()) fail('Escape did not close the long-title confirmation');
  await page.click('#g-open-drawer');
  if (!(await page.isVisible('.detail-drawer'))) fail('the detail drawer did not open');
  else {
    const d = await page.evaluate(() => { const e = document.querySelector('.detail-drawer'); return { sw: e.scrollWidth, cw: e.clientWidth }; });
    if (d.sw > d.cw) fail(`the drawer scrolls sideways (scrollWidth ${d.sw} > clientWidth ${d.cw})`);
    (await page.evaluate(nestedBlurs)).forEach((b) => fail(`with the drawer open, a second blur over a blur: ${b}`));
    // a confirmation opened over the drawer (as the app can): still one blurred layer inside another, never nested
    await page.evaluate(() => { window.IDEV.ConfirmationDialog.open({ title: 'Sample over the drawer', body: 'Nothing is sent.', confirmLabel: 'Yes' }); });
    (await page.evaluate(nestedBlurs)).forEach((b) => fail(`with the dialog over the drawer, a second blur over a blur: ${b}`));
    await page.evaluate(() => window.IDEV.ConfirmationDialog.cancelOpen());
  }
  await page.keyboard.press('Escape');
  if (await page.locator('.detail-drawer').count()) fail('Escape did not close the detail drawer');
  // moving to another page closes an open drawer and cancels an open confirmation (never confirms it)
  await page.click('#g-open-drawer');
  await page.evaluate(() => { window.__nav = null; window.IDEV.ConfirmationDialog.open({ title: 'Sample', body: 'Nothing is sent.', confirmLabel: 'Yes' }).then((v) => { window.__nav = v; }); });
  await page.evaluate(() => { location.hash = '#overview'; });
  await page.waitForFunction(() => document.getElementById('title').textContent === 'Overview', null, { timeout: 5000 });
  if (await page.locator('.detail-drawer').count()) fail('the detail drawer stayed open after moving to another page');
  if (await page.locator('dialog[open]').count()) fail('a confirmation stayed open after moving to another page');
  if ((await page.evaluate(() => window.__nav)) !== false) fail('a confirmation open while moving to another page was not cancelled (resolved false)');
}

// Fixture-free: six tiles each holding a 21-character figure and a long sub-line must neither spill out of their tile nor scroll the page
// sideways, at every width from a wide desktop to a narrow window.
const BIG_WIDTHS = [1920, 1600, 1440, 1280, 1024, 768, 480];
async function checkBigFigures(browser, base, problems) {
  for (const width of BIG_WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const fail = (msg) => problems.push(`big figures @${width}: ${msg}`);
    await page.route('**/*', (route) => { const r = route.request(); if (r.method() !== 'GET' || new URL(r.url()).origin !== new URL(base).origin) route.abort(); else route.continue(); });
    await page.goto(`${base}/next#overview`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('[data-slot="tiles"]', { timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => {
      const M = window.IDEV.MetricCard, big = '\u25BC \u2212\u20B91,23,45,67,890.50';   // 21 characters
      document.querySelector('[data-slot="tiles"]').innerHTML = ['Portfolio value', 'Profit or loss', 'Cash', 'Holdings', 'Deals to analyse', 'Practice account']
        .map((l) => M.html({ label: l, value: big, sub: 'Shown on the practice page', tone: 'loss', icon: 'value' })).join('');
    });
    const r = await page.evaluate(() => {
      const out = [], w = window.innerWidth;
      document.querySelectorAll('.ov-tiles .metric').forEach((m, i) => {
        const mb = m.getBoundingClientRect();
        m.querySelectorAll('.metric-value, .metric-sub, .metric-label').forEach((e) => {
          const eb = e.getBoundingClientRect();
          if (e.scrollWidth > e.clientWidth + 1 || eb.right > mb.right + 0.5 || eb.left < mb.left - 0.5) out.push(`tile ${i + 1} ${e.className} spills (${Math.round(e.scrollWidth)} > ${Math.round(e.clientWidth)})`);
        });
      });
      return { out, doc: document.documentElement.scrollWidth, w };
    });
    if (r.doc > r.w) fail(`the page scrolls sideways (${r.doc} > ${r.w})`);
    r.out.slice(0, 4).forEach(fail);
    await ctx.close();
  }
}

// The five Portfolio tiles with a very large figure: nothing spills, and a figure never breaks mid-number (every wrapped line of it holds at least
// three characters, so no lone digit is left on a line). Fed from the fixture; GET only.
async function checkPortfolioBigFigures(browser, base, problems) {
  const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'next', 'portfolio-live.json'), 'utf8'));
  const origin = new URL(base).origin;
  for (const width of BIG_WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const fail = (msg) => problems.push(`portfolio big figures @${width}: ${msg}`);
    await page.route('**/*', (route) => {
      const r = route.request(), u = new URL(r.url());
      if (r.method() !== 'GET' || u.origin !== origin) { fail(`blocked ${r.method()} ${r.url()}`); route.abort(); return; }
      const json = (v) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
      if (u.pathname === '/api/my-portfolio') return json(fx.holdings);
      if (u.pathname === '/api/state') return json(fx.state);
      if (u.pathname === '/api/freshness') return json(fx.freshness);
      if (u.pathname === '/api/equity-history') return json(fx.equity);
      if (u.pathname === '/api/candles') return json(fx.candles[u.searchParams.get('ticker')] || { bars: [] });
      route.continue();
    });
    await page.goto(`${base}/next#portfolio`, { waitUntil: 'load', timeout: 30000 });
    try { await page.waitForSelector('.pf-table tbody tr', { timeout: 15000 }); } catch (e) { fail('the page did not draw'); await ctx.close(); continue; }
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => {
      const M = window.IDEV.MetricCard, big = '▼ −₹1,23,45,67,890.50', box = document.querySelector('.pf-tiles');
      box.innerHTML = ['Value of holdings', 'Invested', 'Profit or loss', 'Cash', 'Realised profit'].map((l) => M.html({ label: l, value: big, sub: 'Shown for the check', tone: 'loss', icon: 'value' })).join('');
    });
    const r = await page.evaluate(() => {
      const out = [], w = window.innerWidth, tiles = [...document.querySelectorAll('.pf-tiles .metric')];
      if (tiles.length !== 5) out.push(`expected five tiles, found ${tiles.length}`);
      tiles.forEach((m, i) => {
        const mb = m.getBoundingClientRect();
        m.querySelectorAll('.metric-value, .metric-sub, .metric-label').forEach((e) => {
          const eb = e.getBoundingClientRect();
          if (e.scrollWidth > e.clientWidth + 1 || eb.right > mb.right + 0.5 || eb.left < mb.left - 0.5) out.push(`tile ${i + 1} ${e.className} spills (${Math.round(e.scrollWidth)} > ${Math.round(e.clientWidth)})`);
        });
        // the lines of the figure: group every character by the top of its box
        const v = m.querySelector('.metric-value'), lines = new Map(), walker = document.createTreeWalker(v, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          for (let k = 0; k < n.data.length; k++) {
            const rg = document.createRange(); rg.setStart(n, k); rg.setEnd(n, k + 1);
            const rc = rg.getClientRects()[0]; if (!rc) continue;
            const key = Math.round(rc.top); lines.set(key, (lines.get(key) || '') + n.data[k]);
          }
        }
        if (lines.size > 1) [...lines.values()].forEach((t) => { if (t.trim().length < 3) out.push(`tile ${i + 1}: a wrapped line of the figure holds only "${t.trim()}"`); });
      });
      return { out, doc: document.documentElement.scrollWidth, w };
    });
    if (r.doc > r.w) fail(`the page scrolls sideways (${r.doc} > ${r.w})`);
    r.out.slice(0, 4).forEach(fail);
    await ctx.close();
  }
}

// The Portfolio holdings table, fed from the fixture (the sample dashboard has no Groww holdings): the Stop at Groww column must be inside the
// visible box without scrolling sideways at 1024 px, and the Symbol column must stay in view when the table is scrolled to its end. Below 1024 px each holding is a card:
// every figure of it must be inside the box, with nothing to scroll sideways and no two cells on top of each other.
async function checkPortfolioStopColumn(browser, base, problems) {
  const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'next', 'portfolio-live.json'), 'utf8'));
  const origin = new URL(base).origin;
  for (const width of [1024, 768, 390, 360]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const fail = (msg) => problems.push(`portfolio stop column @${width}: ${msg}`);
    await page.route('**/*', (route) => {
      const r = route.request(), u = new URL(r.url());
      if (r.method() !== 'GET' || u.origin !== origin) { fail(`blocked ${r.method()} ${r.url()}`); route.abort(); return; }
      const json = (v) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
      if (u.pathname === '/api/my-portfolio') return json(fx.holdings);
      if (u.pathname === '/api/state') return json(fx.state);
      if (u.pathname === '/api/freshness') return json(fx.freshness);
      if (u.pathname === '/api/equity-history') return json(fx.equity);
      if (u.pathname === '/api/candles') return json(fx.candles[u.searchParams.get('ticker')] || { bars: [] });
      route.continue();
    });
    await page.goto(`${base}/next#portfolio`, { waitUntil: 'load', timeout: 30000 });
    try { await page.waitForSelector('.pf-table tbody tr', { timeout: 15000 }); } catch (e) { fail('the holdings table did not draw'); await ctx.close(); continue; }
    await page.evaluate(() => document.fonts.ready);
    if (width < 1024) {
      const c = await page.evaluate(() => {
        const box = document.querySelector('.pf-table'), b = box.getBoundingClientRect(), bad = [];
        box.querySelectorAll('tbody tr').forEach((tr) => {
          const cells = [...tr.children].map((td) => [td.className || 'symbol', td.getBoundingClientRect(), td.scrollWidth - td.clientWidth]);
          cells.forEach(([n, r, more], i) => {
            if (r.width < 1 || r.left < b.left - 0.5 || r.right > b.right + 0.5 || more > 1) bad.push(`${n} is cut`);
            cells.slice(i + 1).forEach(([m, q]) => { if (r.left < q.right - 0.5 && q.left < r.right - 0.5 && r.top < q.bottom - 0.5 && q.top < r.bottom - 0.5) bad.push(`${n} is over ${m}`); });
          });
        });
        return { bad, wide: box.scrollWidth > box.clientWidth + 1, rows: box.querySelectorAll('tbody tr').length, page: document.documentElement.scrollWidth > document.documentElement.clientWidth };
      });
      if (!c.rows || c.wide || c.page || c.bad.length) fail(`the holdings cards do not fit: ${JSON.stringify(c)}`);
      await ctx.close(); continue;
    }
    const r = await page.evaluate(() => {
      const box = document.querySelector('.pf-table'), b = box.getBoundingClientRect();
      const th = [...box.querySelectorAll('thead th')].find((t) => /Stop at Groww/.test(t.textContent)), tb = th.getBoundingClientRect();
      const cells = [...box.querySelectorAll('tbody tr')].map((tr) => tr.children[2].getBoundingClientRect());
      const inside = [tb, ...cells].every((c) => c.left >= b.left - 0.5 && c.right <= b.right + 0.5);
      const before = box.scrollLeft;
      box.scrollLeft = box.scrollWidth;
      const first = box.querySelector('tbody tr td:first-child').getBoundingClientRect();
      return { inside, before, symbolKept: Math.abs(first.left - b.left) < 3 && first.right <= b.right, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
    });
    if (!r.inside) fail('the Stop at Groww column is not fully inside the visible table box');
    if (r.before !== 0) fail('the table was already scrolled');
    if (!r.symbolKept) fail('the Symbol column does not stay in view when the table is scrolled sideways');
    if (r.sw > r.cw) fail(`the page scrolls sideways (${r.sw} > ${r.cw})`);
    await ctx.close();
  }
}

// ===================== Stage 5: the Overview and Portfolio pages fed from the invented fixtures =====================================
// `--stage5` serves tests/fixtures/next/*.json to the page through page.route for every GET route the two pages (and the shell) call, so the
// pages are full of invented figures. Each page is checked at 1440, 1024 and 768 px in the states below with every check checkOne makes, plus:
//   - a request to an /api/ route that has no fixture, a request that is not a GET, or a request to another host fails the run;
//   - a section left in "Loading…" after 5 seconds; "NaN", "undefined", "null" or "Paper trading only" anywhere in the page text;
//   - a table wider than its box without the scroll cue, a tile figure with a line of fewer than 3 characters;
//   - "Protected" on a stop the engine doubts (and on any holding while only a saved copy is shown); the allocation called "Fresh" while the
//     holdings are a saved copy; the Portfolio's "Refresh from Groww" and "Choose a report" buttons reached by Tab with a visible outline
//     (never pressed); anything in browser storage other than the "last visit" marker;
//   - the Overview with Groww linked but unreadable (the `error` state): no tile reads "No holdings", and the page says Groww could not be read;
//   - the Portfolio not linked: it never says a stop-loss "is kept for each live holding", and its empty value chart is a short box.
// The shell's mode badge needs the two saved-settings flags and the approvals answer: they come from overview-live.json (engine-made), so
// the badge reads a real mode (a dry run) instead of "Mode not known". The clock is fixed at 2026-12-15 10:30 IST, when the fixtures were made.
const STAGE5_NOW = '2026-12-15T05:00:30Z';
const STAGE5_OFFHOURS_NOW = '2026-12-15T03:00:30Z';   // 08:30 IST, before the open: the clock of the saved states (tests/fixtures/next/offhours-saved.json is the engine's freshness for 08:30:00)
const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'next');
const FX = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name + '.json'), 'utf8'));   // a fresh copy each time, so a state may edit it

function overviewAnswers(state) {
  let o;
  if (state === 'live') o = FX('overview-live');
  else if (state === 'saved') {   // Groww closed for the day: the off-hours saved copy, no cool-down; the engine's freshness for a closed market and the value history it would hold
    o = FX('overview-saved'); o.holdings = FX('portfolio-saved').holdings;
    const off = FX('offhours-saved'); o.freshness = off.freshness; o.equity = off.equity; o.state.now = off.freshness.now;   // the header's "As of" is the engine's own now
  }
  else if (state === 'error') { o = FX('overview-live'); o.holdings = FX('portfolio-error').holdings; }   // Groww linked, but it refused the login and no copy is saved
  else if (state === 'cooldown') o = FX('overview-saved');   // Groww refused the login: the saved copy and the wait
  else o = FX('overview-unlinked');
  return { '/api/state': o.state, '/api/my-portfolio': o.holdings, '/api/equity-history': o.equity, '/api/regime': o.regime, '/api/freshness': o.freshness,
    '/api/integration': o.integration, '/api/health': o.health, '/api/approvals': o.approvals };
}

function portfolioAnswers(state) {
  const pf = FX('portfolio-live'), an = FX('portfolio-analysis'), rp = FX('portfolio-reports'), ov = FX('overview-live');
  const hold = { live: 'live', saved: 'saved', cooldown: 'cooldown' }[state];
  let holdings = hold ? FX('portfolio-' + hold).holdings : pf.holdings;
  let analysis = an.analysis, news = an.news, reports = rp.reports, equity = pf.equity;
  const st = pf.state;
  st.settings = Object.assign({}, st.settings, { real_orders_persisted: ov.state.settings.real_orders_persisted, auto_trade_persisted: ov.state.settings.auto_trade_persisted });
  let freshness = pf.freshness;
  if (state === 'saved') { const off = FX('offhours-saved'); freshness = off.freshness; equity = off.equity; st.now = off.freshness.now; }   // the off-hours saved copy: a closed market, and the value history ends at the copy's value
  if (state === 'notlinked') { holdings = { linked: false }; analysis = an.analysis_unavailable; news = an.news_empty; reports = rp.reports_empty; equity = { days: [] }; }
  if (state === 'saved' || state === 'cooldown') analysis = Object.assign({}, analysis, { as_of: holdings.prices_as_of || holdings.at || holdings.saved_at });   // the engine's chain: the analysis is built from the saved copy
  if (state === 'analysis-not-loaded') analysis = an.analysis_not_loaded;
  if (state === 'news-failing') news = an.news_rate_limited;
  if (state === 'doubted-stop') st.protection = FX('portfolio-doubted-stop').protection;
  return { '/api/state': st, '/api/approvals': ov.approvals, '/api/freshness': freshness, '/api/my-portfolio': holdings, '/api/equity-history': equity,
    '/api/candles': (u) => pf.candles[u.searchParams.get('ticker')] || { bars: [] }, '/api/portfolio-analysis': analysis, '/api/portfolio-news': news, '/api/groww-reports': reports };
}

// [state, shot at every width (else only 1440), answers that are allowed to be HTTP errors]
const STAGE5_STATES = {
  overview: [['live', true], ['saved', true], ['notlinked', true, [{ path: '/api/approvals', status: 403 }]], ['cooldown', false], ['error', false]],
  portfolio: [['live', true], ['saved', true], ['notlinked', true], ['cooldown', false], ['analysis-not-loaded', false], ['doubted-stop', false],
    ['news-failing', false, [{ path: '/api/portfolio-news', status: 429 }]]],
};

// Every request of a fixture page: only same-origin GETs, and an /api/ GET only when there is a fixture for it.
function fixtureHandler(answers, origin, fail, post) {
  return (route) => {
    const r = route.request(), u = new URL(r.url());
    if (u.origin !== origin) { fail(`blocked request to another host ${r.method()} ${r.url()}`); return route.abort(); }
    if (r.method() !== 'GET') { if (post) return post(route, u, r); fail(`blocked ${r.method()} ${u.pathname}`); return route.abort(); }
    if (!u.pathname.startsWith('/api/')) return route.continue();
    const a = answers[u.pathname];
    if (a === undefined) { fail(`no fixture for GET ${u.pathname}${u.search}`); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no fixture"}' }); }
    const v = typeof a === 'function' ? a(u) : a;
    if (v && v.__error) return route.fulfill({ status: v.__error.status, contentType: 'application/json', body: JSON.stringify({ error: v.__error.message }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
  };
}

// Waits for the sections to leave "Loading…" (5 seconds at most) and for the sparklines to arrive; a section still loading is a failure.
async function stage5Settle(page, fail) {
  try { await page.waitForFunction(() => !document.querySelector('#page [data-state="loading"]'), null, { timeout: 5000 }); }
  catch (e) {
    const names = await page.evaluate(() => [...document.querySelectorAll('#page [data-state="loading"]')].map((s) => s.getAttribute('data-section')));
    fail(`still "Loading…" after 5 seconds: ${names.join(', ')}`);
  }
  await page.waitForFunction(() => !document.querySelector('#page .spark-wait'), null, { timeout: 5000 }).catch(() => fail('a 30-day line is still waiting after 5 seconds'));
  await page.waitForTimeout(200);
}

// Runs inside the page: the tables whose box is narrower than the table but that do not say so (data-more="right" is the cue).
function tablesWithoutCue() {
  return [...document.querySelectorAll('#page .table-box')].filter((b) => b.scrollWidth > b.clientWidth + 1 && b.scrollLeft === 0 && b.getAttribute('data-more') !== 'right')
    .map((b) => (b.getAttribute('aria-label') || 'table') + ` (${b.scrollWidth} > ${b.clientWidth})`);
}

// Runs inside the page: the lines of every tile figure; a line shorter than 3 characters leaves a lone digit or sign on its own line.
function shortFigureLines() {
  const out = [];
  document.querySelectorAll('#page .metric').forEach((m, i) => {
    const v = m.querySelector('.metric-value'); if (!v) return;
    const lines = new Map(), walker = document.createTreeWalker(v, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      for (let k = 0; k < n.data.length; k++) {
        const rg = document.createRange(); rg.setStart(n, k); rg.setEnd(n, k + 1);
        const rc = rg.getClientRects()[0]; if (!rc) continue;
        const key = Math.round(rc.top); lines.set(key, (lines.get(key) || '') + n.data[k]);
      }
    }
    if (lines.size > 1) [...lines.values()].forEach((t) => { if (t.trim().length < 3) out.push(`tile ${i + 1} (${(m.querySelector('.metric-label') || {}).textContent}): a wrapped line of the figure holds only "${t.trim()}"`); });
  });
  return out;
}

async function stage5Checks(page, id, st, width, fail) {
  if (st.stage9s) return s9sChecks(page, st, width, fail);
  if (st.stage9b) return s9bChecks(page, st, width, fail);
  if (st.stage9b2) return s9b2Checks(page, st, width, fail);
  if (st.stage9b3) return s9b3Checks(page, st, width, fail);
  if (st.stage9b4) return s9b4Checks(page, st, width, fail);
  if (st.stage9c) return s9cChecks(page, st, width, fail);
  if (id === 'health') { await health9Checks(page, st, width, fail); if (st.stage9) await health9Strict(page, st, width, fail); return; }
  if (id === 'replay') return replay8Checks(page, st, width, fail);
  if (id === 'screener') return screenerChecks(page, st, width, fail);
  if (id === 'deals') return deals6Checks(page, st, width, fail);
  if (id === 'research') return research6Checks(page, st, width, fail);
  if (id === 'strategy') return strategy7Checks(page, st, width, fail);
  const text = await page.evaluate(() => document.body.innerText);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /Paper trading only/]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(text)) fail('the page text still says "Loading…"');
  (await page.evaluate(tablesWithoutCue)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
  (await page.evaluate(shortFigureLines)).forEach((t) => fail(t));
  const store = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (store.local.some((k) => k !== 'liveSeen') || store.session.length || store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(store)}`);
  const sec = (name) => page.evaluate((n) => { const e = document.querySelector(`[data-section="${n}"]`); return e ? { state: e.getAttribute('data-state'), text: e.innerText } : null; }, name);
  if (id === 'overview') {
    if (st.name === 'notlinked' && !/not linked/i.test(text)) fail('Groww is not linked but the page never says so');
    if ((st.name === 'saved' || st.name === 'cooldown') && !/saved/i.test(text)) fail('the figures are a saved copy but the page never says "saved"');
    if (st.name === 'saved' && /NSE open/.test(text)) fail('the header says "NSE open" beside an off-hours saved copy');
    if (st.name === 'saved' && !/NSE closed/.test(text)) fail('the header does not say the NSE is closed beside an off-hours saved copy');
    if (st.name === 'error') {
      const subs = await page.evaluate(() => [...document.querySelectorAll('#page .metric-sub')].map((e) => e.textContent.trim()));
      if (subs.some((t) => /No holdings/.test(t))) fail(`a tile says "No holdings" although Groww is linked but could not be read: ${JSON.stringify(subs)}`);
      if (!subs.some((t) => /Could not read Groww/.test(t))) fail('no tile says "Could not read Groww" for a linked account that could not be read');
      if (/Groww is not linked/.test(text)) fail('the page says Groww is not linked although it is linked');
    }
    return;
  }
  // ---- Portfolio ----
  const sections = await page.evaluate(() => [...document.querySelectorAll('#page [data-section]')].map((s) => [s.getAttribute('data-section'), s.getAttribute('data-state')]));
  if (st.name === 'live' && sections.some(([, s]) => s !== 'ready')) fail(`a section is not ready in the live state: ${JSON.stringify(sections.filter(([, s]) => s !== 'ready'))}`);
  const rows = await page.evaluate(() => [...document.querySelectorAll('.pf-table tbody tr')].map((tr) => ({ sym: tr.querySelector('.pf-sym').textContent, stop: tr.querySelector('.pf-stopcell').innerText })));
  const doubted = st.name === 'doubted-stop' ? ['SAMPLE-A', 'SAMPLE-E'] : [];
  rows.forEach((r) => {
    if (/Protected/.test(r.stop) && doubted.includes(r.sym)) fail(`${r.sym} is shown "Protected" although the engine doubts its stop ("${r.stop.replace(/\s+/g, ' ')}")`);
    if (/Protected/.test(r.stop) && (st.name === 'saved' || st.name === 'cooldown')) fail(`${r.sym} is shown "Protected" from a saved copy`);
  });
  for (const sym of doubted) { const r = rows.find((x) => x.sym === sym); if (!r || !/Not known/.test(r.stop)) fail(`${sym}: a doubted stop should read "Not known" with the engine's words, got "${r && r.stop}"`); }
  if (st.name === 'live' && !rows.some((r) => /Protected/.test(r.stop))) fail('no holding reads "Protected" in the live state, so the doubt check proves nothing');
  if (st.name === 'doubted-stop' && !rows.some((r) => /Protected/.test(r.stop))) fail('the doubted state has no clean GTT left to compare with');
  const alloc = await sec('pf-allocation');
  if ((st.name === 'saved' || st.name === 'cooldown') && alloc && /\bFresh\b/.test(alloc.text)) fail('the allocation says "Fresh" while the holdings are a saved copy');
  if ((st.name === 'saved' || st.name === 'cooldown') && alloc && !/Stale/.test(alloc.text)) fail('the allocation of a saved copy does not say "Stale"');
  if ((st.name === 'saved' || st.name === 'cooldown') && !/saved/i.test(text)) fail('the figures are a saved copy but the page never says "saved"');
  if (st.name === 'saved' && /NSE open/.test(text)) fail('the header says "NSE open" beside an off-hours saved copy');
  if (st.name === 'notlinked') {
    if (!/not linked/i.test(text)) fail('Groww is not linked but the page never says so');
    const tiles = await page.evaluate(() => [...document.querySelectorAll('.pf-tiles .metric-value')].map((e) => e.textContent.trim()));
    tiles.forEach((t) => { if (/^[^\d]*0([.,]0+)?$/.test(t)) fail(`a tile reads "${t}" for a portfolio that is not linked`); });
    if (rows.length) fail('holdings rows are drawn although Groww is not linked');
    if (/is kept for each live holding/.test(text)) fail('the stop-losses card says a stop-loss "is kept for each live holding" although Groww is not linked');
    const chartBox = await page.evaluate(() => { const e = document.querySelector('[data-section="pf-chart"]'); return e ? { text: e.innerText, h: e.getBoundingClientRect().height } : null; });
    if (!chartBox || !/Groww is not linked/.test(chartBox.text)) fail('the empty value chart does not say "Groww is not linked"');
    else if (width >= 1280 && chartBox.h > 160) fail(`the empty value chart is a large empty box (${Math.round(chartBox.h)} px tall)`);
  }
  if (st.name === 'analysis-not-loaded' && !(alloc && /has not loaded yet/.test(alloc.text))) fail('the allocation does not say the analysis has not loaded yet');
  if (st.name === 'news-failing') {
    const n = await sec('pf-news');
    if (!n || n.state !== 'error' || !/Could not load this/.test(n.text) || !(await page.locator('button[data-retry="pf-news"]').count())) fail('the failing news section does not show "Could not load this" with a retry button');
    const others = sections.filter(([name, s]) => name !== 'pf-news' && s !== 'ready');
    if (others.length) fail(`one failing section took others with it: ${JSON.stringify(others)}`);
  }
  // Tab to "Refresh from Groww" and to the report import button: both reachable (when enabled) with a visible outline; nothing is pressed
  for (const [label, sel] of [['Refresh from Groww', 'button[data-action="refresh-groww"]'], ['Choose a report', 'button[data-action="choose-report"]']]) {
    const b = page.locator(sel);
    if (await b.count() !== 1) { fail(`the "${label}" button is missing`); continue; }
    if (await b.isDisabled()) {
      if (sel.includes('refresh-groww') && !(await page.locator('[data-reason]').count())) fail('"Refresh from Groww" is off without saying why');
      if (!sel.includes('refresh-groww')) fail('"Choose a report" is disabled');
      continue;
    }
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.scrollTo(0, 0); });
    let hit = null;
    for (let k = 0; k < 160 && !hit; k++) {
      await page.keyboard.press('Tab');
      hit = await page.evaluate((s) => { const a = document.activeElement; if (!a || !a.matches(s)) return null; const cs = getComputedStyle(a); return { w: parseFloat(cs.outlineWidth), style: cs.outlineStyle, shadow: cs.boxShadow }; }, sel);
    }
    if (!hit) fail(`Tab never reached "${label}"`);
    else if (hit.style === 'none' || !(hit.w > 0)) fail(`"${label}" has no visible outline when focused`);
  }
}

async function runStage5(browser, base, problems, shots) {
  for (const id of ['overview', 'portfolio']) {
    for (const [name, allWidths, allow] of STAGE5_STATES[id]) {
      const answers = id === 'overview' ? overviewAnswers(name) : portfolioAnswers(name);
      const st = { name, answers, allow: allow || [], shoot: (w) => allWidths || w === 1440, clock: name === 'saved' ? STAGE5_OFFHOURS_NOW : null };
      for (const size of SIZES) await checkOne(browser, base, id, size, problems, shots, st);
    }
  }
}

// ===================== System health (stage 9, part B): every fixture state, fed from tests/fixtures/next/health.json =====================
// The plain run serves each state the engine built (and the three hand-made ones) to the page through page.route. Nothing here can reach an engine: every GET without a fixture fails the run, and
// every request that is not a same-origin GET fails it too (fixtureHandler has no POST handler here). The dedicated --stage9 check, its pictures and its README are Task 12.
const HEALTH_NOW = '2026-12-15T05:30:00Z', HEALTH_EVENING = '2026-12-15T14:30:00Z';   // 11:00 and 20:00 IST, the clocks the fixtures were built at
const HEALTH_WIDE = ['healthy', 'halted', 'canary_failed', 'unknown', 'nothing_recorded', 'hostile', 'day_brake_unknown', 'damaged_money'];   // these are also looked at at 1024 and 768 px
function healthAnswers(key) {
  const a = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'health.json'), 'utf8'))[key];
  const out = { '/api/state': a.state, '/api/approvals': a.approvals, '/api/freshness': a.freshness, '/api/integration': a.integration, '/api/health': a.health };
  if (key === 'failed_reads') { const ok = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'health.json'), 'utf8')).healthy; out['/api/state'] = ok.state; out['/api/approvals'] = ok.approvals; }   // the header's own reads work; the page's three fail
  return out;
}
async function health9Checks(page, st, width, fail) {
  const text = await page.evaluate(() => document.querySelector('#page').textContent);   // (textContent: a folded group is part of the page's text too)
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Paper trading only/, /Nothing needs you/i]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(text)) fail('the page text still says "Loading…"');
  const secs = await page.evaluate(() => [...document.querySelectorAll('#page [data-section]')].map((s) => s.getAttribute('data-section')));
  const want = ['hl-summary', 'hl-watch', 'hl-canary', 'hl-sources', 'hl-groww'];
  if (JSON.stringify(secs.filter((x) => x !== 'hl-note')) !== JSON.stringify(want)) fail(`the sections read ${JSON.stringify(secs)}`);
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#page .hl-tabs button')].map((b) => b.getAttribute('data-tab')));   // (only the two tabs, and only inside .hl-tabs, are not controls of what the page reads)
  if (JSON.stringify(tabs) !== JSON.stringify(['health', 'settings'])) fail(`the tab buttons read ${JSON.stringify(tabs)}, expected exactly health and settings`);
  const buttons = await page.evaluate(() => [...document.querySelectorAll('#page button')].filter((b) => !b.closest('.hl-tabs')).map((b) => b.textContent.trim()));
  buttons.filter((b) => b !== 'Refresh' && b !== 'Try again').forEach((b) => fail(`an unexpected button on a page that only reads: ${b}`));
  const odd = await page.evaluate(() => [...document.querySelectorAll('#page a, #page form, #page input, #page select, #page textarea, #page iframe, #page img, #page script')].map((e) => e.tagName));
  odd.forEach((t) => fail(`an element a page that only reads must not have: ${t}`));
  const head = await page.evaluate(() => { const e = document.querySelector('#page [data-role="needs"]'); return e ? e.textContent.trim() : null; });
  const a = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'health.json'), 'utf8'))[st.name];
  const wantHead = st.name === 'failed_reads' || typeof a.health.needs_you !== 'number' ? 'Needs you: Not available' : `Needs you: ${a.health.needs_you}`;
  if (head !== wantHead) fail(`the top line reads ${JSON.stringify(head)}, expected ${JSON.stringify(wantHead)}`);
  const chips = await page.evaluate(() => [...document.querySelectorAll('#page .hl-chip')].filter((c) => !c.querySelector('.hl-word') || !c.querySelector('.hl-glyph') || !c.querySelector('.hl-word').textContent.trim()).length);
  if (chips) fail(`${chips} status chip(s) without a word and a symbol`);
  const store = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (store.local.some((k) => k !== 'liveSeen') || store.session.length || store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(store)}`);
  if (st.name === 'hostile' && !/<img src=x onerror=alert\(1\)>/.test(text)) fail('the hostile text is not on the page as text');
  if (st.name === 'failed_reads' && !(await page.locator('#page button[data-retry]').count())) fail('the failed reads show no Try again');
  if (st.name !== 'failed_reads' && (await page.locator('#page [data-section][data-state="error"]').count())) fail('a section is in the error state although every read worked');
}
async function runHealth9(browser, base, problems, shots) {
  const all = Object.keys(JSON.parse(fs.readFileSync(path.join(FIXTURES, 'health.json'), 'utf8')));
  for (const name of all) {
    const allow = name === 'failed_reads' ? [{ path: '/api/health', status: 500 }, { path: '/api/freshness', status: 500 }, { path: '/api/integration', status: 500 }] : [];
    const st = { name, answers: healthAnswers(name), allow, shoot: () => false, clock: name === 'closed_seen' || name === 'closed_dead' ? HEALTH_EVENING : HEALTH_NOW, stopped: name === 'halted' || name === 'hostile' };
    const sizes = HEALTH_WIDE.includes(name) || name === 'failed_reads' ? SIZES.concat([[390, 844]]) : [SIZES[0], [390, 844]];
    for (const size of sizes) await checkOne(browser, base, 'health', size, problems, shots, st);
  }
}

// ===================== Stage 6: the Deals and orders approvals section, fed from the engine-built fixtures ==========================
// `--stage6` serves tests/fixtures/next/deals-approvals.json to the page through page.route. Nothing here can reach an engine: every GET without
// a fixture fails the run, and every POST is answered by this tool itself (route.fulfill), never continued and never sent anywhere. Only the
// Review POST is answered with a fixture review; the Approve POST is answered (with an error, to draw the Unknown state) in the one state that
// presses Place, exactly once; a Reject POST, or any other POST, fails the run. The typed-code dialog is opened and cancelled, never confirmed.
// With --stage6 --shots it writes docs/design/rebuild/stage6/<page>-<state>-<width>.jpg (JPEG quality 70; main states at 1440, 1024 and 768, the main states of the two pages also at 480, the rest at 1440).
const S6 = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'deals-approvals.json'), 'utf8'));
const S6FEEDS = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'deals-feeds.json'), 'utf8'));
function dealsAnswers(name) {
  const fx = S6(), ov = FX('overview-live'), fd = S6FEEDS();
  const ap = { dry: fx.dry, real: fx.live, stopped: fx.dry, unknown: fx.dry, refused: fx.dry, keys: fx.live, autotrade: fx.auto, off: fx.off }[name] || fx.dry;
  const base = name === 'stopped' ? fx.state_halted : name === 'autotrade' ? fx.state_auto : fx.state_live;   // each state beside the approvals the engine built with it
  // the sections under the approvals read the same /api/state: its order history, trades and deals come from the engine-built feeds file, the mode and the stop from the approvals file
  const state = Object.assign({}, fd.state, base, { settings: Object.assign({}, fd.state.settings, base.settings) });
  const insider = name === 'failing' ? { __error: { status: 500, message: 'the insider book could not be read (fixture)' } } : fd.insider;
  return { '/api/state': state, '/api/approvals': ap, '/api/freshness': ov.freshness, '/api/insider': insider, '/api/big-money': fd.funds, '/api/trade-worst': fd.worst };
}
function dealsPost(st) {
  const fx = S6();
  return (route, u, r) => {
    const rec = { path: u.pathname, fulfilled: true };
    st.posts.push(rec);
    let body = null; try { body = JSON.parse(r.postData() || '{}'); } catch (e) { /* none */ }
    const open = (st.answers['/api/approvals'].open || []).filter((o) => body && o.id === body.id)[0];
    if (u.pathname === '/api/approvals/review' && open) {
      const base = open.mode === 'live' ? fx.review_live_ok : fx.review_ok;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(Object.assign({}, base, { offer: open })) });
    }
    if (u.pathname === '/api/approvals/approve' && st.name === 'refused') return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'The price moved too far from the offer (fixture).' }) });
    if (u.pathname === '/api/approvals/approve' && st.name === 'unknown') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'the engine could not be reached (fixture)' }) });
    rec.fulfilled = false;
    st.fail(`blocked POST ${u.pathname} in the ${st.name} state`);
    return route.abort();
  };
}
async function dealsShot(page, st, name, view) {   // `view`: the window only (a fixed panel such as the drawer would sit out of place in a full-page picture)
  if (!SHOTS) return;
  fs.mkdirSync(OUT6, { recursive: true });
  const file = path.join(OUT6, name + '.jpg');
  await dismissToasts(page);
  await page.screenshot({ path: file, fullPage: !view, type: 'jpeg', quality: QUALITY6 });
  st.shots.push(file);
}
// A click that fails with a plain sentence (not a Playwright timeout) when the control is covered, off the page or not pressable.
async function tryClick(page, sel, what, fail) {
  try { await page.click(sel, { timeout: 3000 }); return true; }
  catch (e) {
    const why = await page.evaluate((q) => { const el = document.querySelector(q); if (!el) return 'is not on the page'; const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit && (hit === el || el.contains(hit)) ? 'could not be pressed' : 'is covered by another element'; }, sel).catch(() => 'could not be pressed');
    fail(`${what} ${why}`); return false;
  }
}
async function dealsPrepare(page, st, fail) {
  const press = async (sel) => { const b = page.locator(sel).first(); if (await b.count() === 0 || await b.isDisabled()) { fail(`the button ${sel} is missing or off in the ${st.name} state`); return false; } return tryClick(page, sel, `the button ${sel}`, fail); };
  if (st.name === 'real' || st.name === 'unknown' || st.name === 'refused') {
    if (!(await press('button[data-action="review"]'))) return;
    await page.waitForFunction(() => { const b = document.querySelector('button[data-action="place"]'); return b && !b.disabled; }, null, { timeout: 5000 }).catch(async () => fail(`Place did not turn on after a passed Review in the ${st.name} state: ${await page.evaluate(() => [...document.querySelectorAll('.dl-reasons, .dl-blocked, .dl-status')].map((e) => e.innerText).join(' | '))}`));
  }
  if (st.name === 'unknown' || st.name === 'refused') {
    if (!(await press('button[data-action="place"]'))) return;
    await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => fail('the practice confirmation did not open'));
    if (await page.locator('dialog[open] .dialog-input').count()) fail('a practice order asked for a typed word');
    if (await page.locator('dialog[open] .dialog-confirm').count()) await tryClick(page, 'dialog[open] .dialog-confirm', 'the practice confirmation\'s Confirm button', fail);
    if (st.name === 'refused') await page.waitForFunction(() => /Result: The price moved/i.test(document.body.innerText) && !!document.querySelector('button[data-action="review"]:not([disabled])'), null, { timeout: 8000 }).catch(() => fail('the page did not show the refusal as the Result and offer a new Review'));
    else await page.waitForFunction(() => /Unknown: checking/i.test(document.body.innerText), null, { timeout: 8000 }).catch(async () => fail('the page did not read "Unknown: checking" after the approve answer failed: ' + await page.evaluate(() => document.querySelector('#page').innerText.slice(300, 900).replace(/\s+/g, ' '))));
  }
}
// The keyboard-only path of the REAL offer: Tab to Review, Enter, Tab to Place, Enter, the typed code, Escape; where focus is at each step; then Stop
// from inside the open confirmation. Every POST is still answered locally; the Stop flow's dialog is cancelled, never confirmed.
async function dealsKeys(page, st, fail) {
  const focused = () => page.evaluate(() => { const a = document.activeElement; if (!a || a === document.body) return 'body'; return (a.tagName || '').toLowerCase() + (a.getAttribute('data-action') ? ':' + a.getAttribute('data-action') : '') + (a.classList.contains('dl-offer') ? ':offer' : '') + (a.classList.contains('dialog-input') ? ':input' : '') + (a.classList.contains('dialog-stop') ? ':stop' : '') + (a.classList.contains('dialog-cancel') ? ':cancel' : '') + (a.classList.contains('dialog-confirm') ? ':confirm' : ''); });
  const tabTo = async (want, key = 'Tab', max = 60) => { for (let i = 0; i < max; i++) { if ((await focused()) === want) return true; await page.keyboard.press(key); } return (await focused()) === want; };
  const code = S6().live.open[0].code;
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.scrollTo(0, 0); });
  // a fresh load: only the keyboard from here (Review was not pressed in this state's prepare)
  if (!(await tabTo('button:review'))) { fail('keys: Tab never reached the Review button'); return; }
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const b = document.querySelector('button[data-action="place"]'); return b && !b.disabled; }, null, { timeout: 5000 }).catch(() => fail('keys: Place did not turn on after Review by keyboard'));
  let f = await focused(); if (f !== 'button:place') fail(`keys: after Review focus is on "${f}", expected button:place`);
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => fail('keys: the confirmation did not open from the keyboard'));
  f = await focused(); if (f !== 'button:cancel' && f !== 'dialog-cancel' && !/cancel/.test(f)) fail(`keys: the confirmation opened with focus on "${f}", expected its Cancel button`);
  if (!(await tabTo('input:input', 'Shift+Tab', 6))) fail('keys: Shift+Tab never reached the typed-code input');
  await page.keyboard.type(code.toLowerCase());
  if (!(await page.isDisabled('dialog[open] .dialog-confirm'))) fail('keys: Confirm turned on for the code in the wrong case');
  await page.keyboard.press('Control+A'); await page.keyboard.type(code);
  if (await page.isDisabled('dialog[open] .dialog-confirm')) fail('keys: Confirm stayed off for the exact code typed');
  await page.keyboard.press('Escape');
  if (await page.locator('dialog[open]').count()) fail('keys: Escape did not close the confirmation');
  f = await focused(); if (f !== 'button:place') fail(`keys: after Escape focus is on "${f}", expected button:place`);
  // Stop is reachable from inside an open confirmation, in the Tab order, and starts the Stop flow without sending anything
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => fail('keys: the confirmation did not open again'));
  const stopCount = await page.locator('dialog[open] .dialog-stop').count();
  if (stopCount !== 1) { fail(`keys: the open confirmation has ${stopCount} Stop buttons`); return; }
  if (!(await tabTo('button:stop', 'Shift+Tab', 8)) && !(await tabTo('button:stop', 'Tab', 8))) fail('keys: Tab never reached the Stop button inside the confirmation');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const d = document.querySelector('dialog[open]'); return d && /Stop all trading\?/.test(d.innerText); }, null, { timeout: 3000 }).catch(() => fail('keys: Stop inside the confirmation did not open the Stop flow'));
  const stopDlg = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d ? { stopInside: !!d.querySelector('.dialog-stop'), typed: !!d.querySelector('.dialog-input'), n: document.querySelectorAll('dialog[open]').length, text: d.innerText } : null; });
  if (!stopDlg || stopDlg.stopInside || !stopDlg.typed || stopDlg.n !== 1 || !/HALT/.test(stopDlg.text)) fail(`keys: the Stop flow's own dialog is wrong: ${JSON.stringify(stopDlg)}`);
  await page.keyboard.press('Escape');   // cancelled: the stop is never confirmed here
  if (await page.locator('dialog[open]').count()) fail('keys: Escape did not close the Stop flow dialog');
  const back = await page.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.tagName));
  if (back !== 'stop') fail(`keys: after the Stop flow was cancelled focus is on "${back}", expected the header Stop button`);
}
// Runs inside the page: the elements whose text sits on more than one line though it is one short word or a word and an arrow (the Buy/Sell cell, a badge such as Pledge).
function wrappedShortText() {
  const out = [];
  document.querySelectorAll('#page .dx-c-side, #page .dx-table .badge, #page .dl-offer .badge, #page .dx-table .dx-arrow').forEach((el) => {
    if (!el.getClientRects().length) return;
    const tops = new Set(), walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      for (let k = 0; k < n.data.length; k++) {
        if (!n.data[k].trim()) continue;
        const rg = document.createRange(); rg.setStart(n, k); rg.setEnd(n, k + 1);
        const rc = rg.getClientRects()[0]; if (rc) tops.add(Math.round(rc.top / 4));
      }
    }
    if (tops.size > 1) out.push(`${el.className.toString().trim() || el.tagName}: "${el.textContent.replace(/\s+/g, ' ').trim().slice(0, 30)}" breaks onto ${tops.size} lines`);
  });
  return out;
}
// The open confirmation carries "Stop all trading": fully on screen, nothing over it, at least 44 px.
async function dialogStopCheck(page, when, fail) {
  const g = await page.evaluate(() => {
    const s = document.querySelector('dialog[open] .dialog-stop'); if (!s) return null;
    const r = s.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { onScreen: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth, hit: !!hit && (hit === s || s.contains(hit)), size: [Math.round(r.width), Math.round(r.height)], text: s.textContent };
  });
  if (!g) { fail(`${when}: the confirmation has no "Stop all trading" control`); return; }
  if (!g.onScreen) fail(`${when}: the confirmation's Stop is not fully on screen`);
  if (!g.hit) fail(`${when}: something covers the confirmation's Stop`);
  if (g.size[0] < 44 || g.size[1] < 44) fail(`${when}: the confirmation's Stop is ${g.size.join('x')}, under 44 px`);
  if (g.text !== 'Stop all trading') fail(`${when}: the confirmation's Stop reads "${g.text}"`);
}
async function deals6Checks(page, st, width, fail) {
  const text = await page.evaluate(() => document.body.innerText);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /Paper trading only/i, /\bExecute\b/, /\bEnable\b/]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(text)) fail('the page text still says "Loading…"');
  const store = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (store.local.length || store.session.length || store.cookie) fail(`something is in browser storage: ${JSON.stringify(store)}`);
  const sec = await page.evaluate(() => { const e = document.querySelector('[data-section="dl-approvals"]'); return e ? { state: e.getAttribute('data-state'), first: [...document.querySelectorAll('#page [data-slot]')][0].contains(e) } : null; });
  if (!sec || sec.state !== (st.name === 'off' ? 'empty' : 'ready') || !sec.first) fail(`the approvals section is not the first ready section: ${JSON.stringify(sec)}`);
  const btn = async (a) => page.evaluate((x) => [...document.querySelectorAll(`button[data-action="${x}"]`)].map((b) => b.disabled), a);
  const places = await btn('place'), reviews = await btn('review'), rejects = await btn('reject');
  const apFx = st.answers['/api/approvals'], apMode = apFx.on ? apFx.mode : 'off';
  const slotText = () => page.evaluate(() => document.querySelector('[data-slot="dl-approvals"]').textContent);
  if (apMode === 'dry' && /REAL/.test(await slotText())) fail(`a practice (dry-run) approvals slot says REAL in the ${st.name} state`);
  if (apMode === 'live') {   // the mode words on the offer, the Place button and (below) the dialog title
    const w = await page.evaluate(() => ({ offers: [...document.querySelectorAll('li.dl-offer')].map((o) => (o.querySelector('.dl-offer-top') || o).textContent), places: [...document.querySelectorAll('button[data-action="place"]')].map((b) => b.textContent) }));
    if (!w.offers.length || w.offers.some((t) => !/REAL/.test(t))) fail(`a real offer does not say REAL on its title line: ${JSON.stringify(w.offers)}`);
    if (!w.places.length || w.places.some((t) => !/REAL/.test(t))) fail(`a real offer's Place button does not say REAL: ${JSON.stringify(w.places)}`);
  }
  if (!['real', 'keys', 'unknown', 'refused'].includes(st.name) && places.some((d) => !d)) fail(`Place is on with no passed Review in the ${st.name} state`);
  if (st.name === 'autotrade') {
    const head = (await page.textContent('#mode')).replace(/\s+/g, ' ');
    if (/Dry run/.test(head) || !/Practice: the agent trades practice money/.test(head)) fail(`the header says "${head.trim()}" beside AUTO_TRADE being on`);
    if (!reviews.length || reviews.some((d) => !d)) fail('Review is on while AUTO_TRADE is on');
    if (rejects.some((d) => d)) fail('Reject is off while AUTO_TRADE is on');
    if (!(await page.evaluate(() => [...document.querySelectorAll('[data-slot="dl-approvals"] [data-reason], [data-slot="dl-approvals"] .dl-reasons')].length))) fail('Review and Place are off under AUTO_TRADE without a reason');
  }
  if (st.name === 'off' && places.length) fail('approvals are off but a Place button is drawn');
  (await page.evaluate(wrappedShortText)).forEach((t) => fail(`a short cell wraps: ${t}`));
  (await page.evaluate(shortFigureLines)).forEach((t) => fail(t));
  if (st.name === 'dry') {
    const apText = await page.evaluate(() => document.querySelector('[data-slot="dl-approvals"]').innerText);
    if (!/Dry run/.test(text) || !/practice/i.test(text) || /REAL/.test(apText) || /\bREAL\b/.test(text)) fail('the practice state does not say Practice, or says REAL');   // the approvals: the strict word anywhere in them; the rest of the page: the word REAL, not the start of "Realised" (a tile label the page upper-cases)
    if (!places.length || places.some((d) => !d)) fail('Place is on before any Review');
    if (/logs in to Groww/.test(text)) fail('the practice state tells of a login to Groww');
  }
  if (st.name === 'real') {
    if (!/REAL/.test(text) || !/Place REAL order/i.test(text) || !/Review reads the price and your cash from Groww now, and may log in to Groww to do it\. Placing checks the price, and your cash or shares, at Groww again\./.test(text)) fail('the real state does not say REAL on the offer and the Groww note near Review');
    if (/Dry run/.test(text)) fail('the real state says Dry run');
    if (places.length !== 1 || places[0]) fail('Place is not on after the review of the real offer');
    await pageShot(page, st, 'deals', width);
    await tryClick(page, 'button[data-action="place"]', 'the Place REAL order button', fail);
    await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => fail('the REAL confirmation did not open'));
    const code = S6().live.open[0].code;
    const dlg = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d ? { text: d.innerText, hasInput: !!d.querySelector('.dialog-input'), off: d.querySelector('.dialog-confirm').disabled } : null; });
    if (!(await page.evaluate(() => /REAL/.test((document.querySelector('dialog[open] .dialog-title') || {}).textContent || '')))) fail('the REAL confirmation title does not say REAL');
    await dialogStopCheck(page, 'REAL confirmation', fail);
    if (!dlg || !dlg.hasInput || !dlg.off || !/REAL/.test(dlg.text) || !new RegExp('Type ' + code, 'i').test(dlg.text)) fail('the REAL confirmation is not a typed-code dialog with Confirm off');
    for (const bad of ['', code.toLowerCase(), ' ' + code, code.slice(1), code + ' ']) { await page.fill('dialog[open] .dialog-input', bad); if (!(await page.isDisabled('dialog[open] .dialog-confirm'))) fail(`Confirm turned on for ${JSON.stringify(bad)}`); }
    await page.fill('dialog[open] .dialog-input', code.slice(0, 3));
    if (width === 1440) await dealsShot(page, st, 'deals-confirm-real-1440', true);
    await page.fill('dialog[open] .dialog-input', code);
    if (await page.isDisabled('dialog[open] .dialog-confirm')) fail('Confirm stayed off for the exact code');
    await page.keyboard.press('Escape');   // cancelled: the order is never confirmed here
    if (await page.locator('dialog[open]').count()) fail('Escape did not close the REAL confirmation');
  }
  if (st.name === 'stopped') {
    if (!/Trading is stopped/.test(text)) fail('the stopped state does not say trading is stopped');
    if (places.some((d) => !d) || reviews.some((d) => !d)) fail('Review or Place is on while trading is stopped');
    if (rejects.some((d) => d)) fail('Reject is off while trading is stopped');
  }
  if (st.name === 'unknown') {
    if (!/Unknown: checking/i.test(text) || !/Check status/i.test(text)) fail('the unknown state lacks "Unknown: checking" or "Check status"');
    if (places.some((d) => !d)) fail('Place is on after an Unknown');
    if (/nothing (was )?placed/i.test(text.replace('Nothing was sent', ''))) fail('the page says nothing was placed after an Unknown');
  }
  if (st.name === 'refused') {
    if (!/Result: The price moved too far/i.test(text) || /Submitted: placing|Sending…|Unknown: checking/i.test(text)) fail('the refused state does not show the engine\'s words as the Result, or shows placing wording');
    if (places.some((d) => !d)) fail('Place is on right after a refusal: it needs a new Review');
    if (!reviews.some((d) => !d)) fail('Review did not come back after the refusal and a read that still shows the offer waiting');
  }
  if (st.name === 'keys') await dealsKeys(page, st, fail);
  if (!['real', 'keys', 'full', 'filtered', 'failing'].includes(st.name)) await pageShot(page, st, 'deals', width);   // real is shot after its Review; keys repeats it; full is the dry page again; the other two are shot by the feeds checks
  if (st.name === 'dry') {   // Review, Place, the practice confirmation (rows, Practice, Stop), Cancel: nothing is approved
    const bs = await page.evaluate(() => ({ r: !!document.querySelector('button[data-action="review"]:not([disabled])') }));
    if (!bs.r) fail('dry: no Review button is on');
    else {
      await tryClick(page, 'button[data-action="review"]:not([disabled])', 'dry: the Review button', fail);
      await page.waitForFunction(() => { const b = document.querySelector('button[data-action="place"]'); return b && !b.disabled; }, null, { timeout: 5000 }).catch(() => fail('dry: Place did not turn on after a passed Review'));
      await tryClick(page, 'button[data-action="place"]:not([disabled])', 'dry: the Place button', fail);
      await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => fail('dry: the practice confirmation did not open'));
      const d = await page.evaluate(() => { const e = document.querySelector('dialog[open]'); return e ? { text: e.innerText, title: (e.querySelector('.dialog-title') || {}).textContent || '', input: !!e.querySelector('.dialog-input') } : null; });
      if (!d || !/Practice/i.test(d.title + d.text) || /REAL/.test(d.text) || d.input) fail('dry: the practice confirmation does not say Practice, or says REAL, or asks for a typed word');
      await dialogStopCheck(page, 'practice confirmation', fail);
      if (width === 1440) await dealsShot(page, st, 'deals-confirm-dry-1440', true);
      await page.keyboard.press('Escape');
      if (await page.locator('dialog[open]').count()) fail('dry: Escape did not close the practice confirmation');
      if (/REAL/.test(await slotText())) fail('dry: the approvals slot says REAL after a Review');
    }
  }
  const approves = st.posts.filter((p) => p.path === '/api/approvals/approve').length, rejectsSent = st.posts.filter((p) => p.path === '/api/approvals/reject').length;
  if (rejectsSent) fail(`a reject was sent in the ${st.name} state`);
  const wantApproves = st.name === 'unknown' || st.name === 'refused' ? 1 : 0;
  if (approves !== wantApproves) fail(`${approves} approve request(s) in the ${st.name} state, expected ${wantApproves}`);
  if (st.posts.some((p) => !p.fulfilled)) fail('a POST was not answered by the fixture');
  if (st.posts.some((p) => p.path !== '/api/approvals/review' && p.path !== '/api/approvals/approve')) fail('a POST to a path other than review and approve');
  await feeds6Checks(page, st, width, fail);
}

// ===================== Stage 6, part 2: order history, disclosed deals, promoter and fund buying, fed from tests/fixtures/next/deals-feeds.json ===========
// Every deals state draws the four sections under the approvals; these checks run in all of them. `full` is the page with every section ready (three widths), `filtered`
// opens on "#deals?side=Sell&view=all&date=Last 7 days" (the filters come back from the address), `failing` has the insider book answer 500 (only that section fails).
// In each: the sections are in the state named; every table has its key column fully visible with no sideways scrolling and its first column stays put when the
// table is scrolled; no link but the research page; no order control; a toggle or a filter writes the address without a new history entry and asks for nothing.
async function feeds6Checks(page, st, width, fail) {
  const secs = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#page [data-section]')].map((s) => [s.getAttribute('data-section'), s.getAttribute('data-state')])));
  const want = { 'dl-approvals': st.name === 'off' ? 'empty' : 'ready', 'dl-orders': 'ready', 'dl-deals': 'ready', 'dl-insider': st.name === 'failing' ? 'error' : 'ready', 'dl-funds': 'ready' };
  if (JSON.stringify(secs) !== JSON.stringify(want)) fail(`the sections read ${JSON.stringify(secs)}, expected ${JSON.stringify(want)}`);
  const flat = await page.evaluate(() => document.querySelector('#page').textContent.replace(/\s+/g, ' '));
  for (const w of ['Inputs to research, not recommendations.', 'Real orders at Groww · IST', 'Not reported by Groww']) if (!flat.includes(w)) fail(`the page never says "${w}"`);
  if (/Paper buy|Copy trade|Buy now|Sell now/i.test(flat)) fail('an order word on the deals page');
  const links = await page.evaluate(() => [...document.querySelectorAll('#page .dx-table a, #page [data-slot="dl-orders"] a, #page [data-slot="dl-deals"] a, #page [data-slot="dl-insider"] a, #page [data-slot="dl-funds"] a')].map((a) => a.getAttribute('href')));
  links.forEach((h) => { if (!/^#research\?stock=SAMPLE-[A-F]$/.test(h)) fail(`a link that is not the research page: ${h}`); });
  if (!links.length) fail('no stock links are drawn');
  const buttons = await page.evaluate(() => [...document.querySelectorAll('#page button')].filter((b) => !b.closest('[data-slot="dl-approvals"]') && !b.closest('.filter-bar')).map((b) => b.getAttribute('data-dx-id') || (b.hasAttribute('data-retry') ? 'retry:' + b.getAttribute('data-retry') : 'other:' + b.textContent.trim())));
  buttons.filter((b) => b.startsWith('other:')).forEach((b) => fail(`an unexpected button in the sections: ${b}`));
  (await page.evaluate(tablesWithoutCue)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
  if (await page.evaluate(() => /<img|<b>|<i>/.test(document.querySelector('#page').innerHTML.replace(/&lt;[^&]*&gt;/g, '')) || !!document.querySelector('#page img'))) fail('markup in the engine\'s text became a real element');
  const folds = await page.evaluate(() => [...document.querySelectorAll('#page details.dx-fold')].map((d) => ({ key: d.getAttribute('data-dx-fold'), open: d.open, summary: d.querySelector('summary').textContent })));
  if (st.name !== 'failing' && (folds.length !== 2 || folds.some((f) => f.open || !/ rows?$/.test(f.summary) || !/updated/.test(f.summary)))) fail(`the promoter and fund books are not two closed folds with their line and row count: ${JSON.stringify(folds)}`);
  if (['filtered', 'failing'].includes(st.name)) await pageShot(page, st, 'deals', width);   // the page as it opens: the two books closed
  await page.evaluate(() => document.querySelectorAll('#page details.dx-fold').forEach((d) => { d.open = true; }));   // opened to measure their tables
  const tables = await page.evaluate(() => [...document.querySelectorAll('#page .dx-table')].map((box) => {
    box.scrollLeft = 0;
    const b = box.getBoundingClientRect(), keys = [...box.querySelectorAll('[data-key]')];
    const bad = keys.filter((c) => { const r = c.getBoundingClientRect(); return r.left < b.left - 1 || r.right > b.right + 1 || r.width < 20; }).length;
    const first = box.querySelector('tbody tr:not(.dx-day) td:first-child');
    let stuck = null;
    if (box.scrollWidth > box.clientWidth + 1 && first) { box.scrollLeft = box.scrollWidth; const fr = first.getBoundingClientRect(); stuck = Math.abs(fr.left - b.left) <= 2; box.scrollLeft = 0; }
    return { label: box.getAttribute('aria-label'), keys: keys.length, bad, stuck, section: box.closest('[data-section]').getAttribute('data-section'), wide: box.scrollWidth > box.clientWidth + 1,
      notes: [...box.querySelectorAll('tr.dx-notes td')].filter((td) => td.getBoundingClientRect().width < b.width - 40).length };
  }));
  const needed = st.name === 'failing' ? ['dl-orders', 'dl-deals', 'dl-funds'] : ['dl-orders', 'dl-deals', 'dl-insider', 'dl-funds'];
  for (const sec of needed) if (!tables.some((t) => t.section === sec)) fail(`no table in ${sec}`);
  tables.forEach((t) => {
    if (!t.keys) fail(`the ${t.label} table has no key column`);
    if (t.bad) fail(`the key column of the ${t.label} table is not fully visible without sideways scrolling at ${width} px`);
    if (t.stuck === false) fail(`the first column of the ${t.label} table does not stay put when it is scrolled sideways`);
    if (t.label === 'Trades' && width >= 768 && (t.wide || t.notes)) fail(`the Trades table scrolls sideways or its notes are not on a full-width line at ${width} px: ${JSON.stringify(t)}`);
  });
  if (st.name === 'failing') {
    const f = await page.evaluate(() => { const e = document.querySelector('[data-section="dl-insider"]'); return e ? { text: e.innerText, retry: !!e.querySelector('button[data-retry="dl-insider"]') } : null; });
    if (!f || !/Could not load this\. Try again\./.test(f.text) || !f.retry) fail('the failing insider section lacks its message or retry button');
    if (f && /the insider book could not be read/.test(f.text)) fail('the engine\'s error text reached the page');
  }
  if (st.name === 'filtered') {
    const h = await page.evaluate(() => ({ hash: location.hash, view: document.querySelector('button[data-dx-view="all"]').getAttribute('aria-pressed'), side: document.querySelector('[data-section="dl-deals"] select[data-filter-key="side"]').value,
      date: document.querySelector('[data-section="dl-deals"] select[data-filter-key="date"]').value, label: document.querySelector('[data-section="dl-orders"] .dx-table').getAttribute('aria-label'),
      sides: [...document.querySelectorAll('[data-section="dl-deals"] tbody tr:not(.dx-day) td.dx-c-side')].map((c) => c.textContent.trim()) }));
    if (h.view !== 'true' || h.label !== 'All orders') fail(`view=all in the address did not open the all-orders view: ${JSON.stringify(h)}`);
    if (h.side !== 'Sell' || h.date !== 'Last 7 days' || !h.sides.length || h.sides.some((t) => !/Sell/.test(t))) fail(`the deal filters did not come back from the address: ${JSON.stringify(h)}`);
    const sellLast7 = S6FEEDS().state.deals.filter((d) => d.transaction === 'Sale' && d.transaction_date >= '2026-12-08').length;
    if (h.sides.length !== sellLast7) fail(`the filtered deals number ${h.sides.length}, expected ${sellLast7}`);
  }
  await page.evaluate(() => document.querySelectorAll('#page details.dx-fold').forEach((d) => { d.open = false; }));
  if (st.name === 'full' && width === 1440) await feeds6Interactions(page, fail);
}
// Toggle the order view, change a filter, reload: the address follows each, the history grows by nothing, and nothing is asked of the engine until the reload.
async function feeds6Interactions(page, fail) {
  let reads = 0;
  page.on('request', (r) => { if (/\/api\//.test(new URL(r.url()).pathname)) reads += 1; });
  const hist = await page.evaluate(() => history.length);
  await page.click('button[data-dx-view="all"]');
  let now = await page.evaluate(() => ({ hash: location.hash, h: history.length, label: document.querySelector('[data-section="dl-orders"] .dx-table').getAttribute('aria-label'), focus: document.activeElement.getAttribute('data-dx-id') }));
  if (now.hash !== '#deals?view=all' || now.h !== hist || now.label !== 'All orders') fail(`the order toggle did not write view=all in place: ${JSON.stringify(now)}`);
  if (now.focus !== 'dx-view-all') fail(`focus did not stay on the order toggle (${now.focus})`);
  await page.selectOption('[data-section="dl-deals"] select[data-filter-key="side"]', 'Sell');
  now = await page.evaluate(() => ({ hash: location.hash, h: history.length, shown: document.querySelector('[data-section="dl-deals"] .dx-count').textContent }));
  if (now.hash !== '#deals?side=Sell&view=all' || now.h !== hist) fail(`the side filter did not write the address in place: ${JSON.stringify(now)}`);
  const total = S6FEEDS().state.deals.filter((d) => d.transaction === 'Sale').length;
  if (!new RegExp(`of ${total} deals`).test(now.shown)) fail(`the Sell filter shows "${now.shown}", expected ${total} deals`);
  await page.type('[data-section="dl-deals"] input[data-filter-key="stock"]', 'SAMPLE-A');
  now = await page.evaluate(() => ({ hash: location.hash, active: document.activeElement.getAttribute('data-filter-key'), value: document.activeElement.value }));
  if (now.hash !== '#deals?side=Sell&stock=SAMPLE-A&view=all') fail(`typing a stock did not write it to the address: ${now.hash}`);
  if (now.active !== 'stock' || now.value !== 'SAMPLE-A') fail(`typing in the Stock box lost the keyboard or the text: ${JSON.stringify(now)}`);
  if (reads !== 0) fail(`${reads} request(s) to the engine for a toggle and two filter changes: they must redraw from what is held`);
  await page.click('[data-section="dl-deals"] .dx-more', { timeout: 500 }).catch(() => { /* fewer than twenty rows: no Show more button */ });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('[data-section="dl-deals"][data-state="ready"]', { timeout: 8000 }).catch(() => fail('the page did not come back after a reload'));
  now = await page.evaluate(() => ({ hash: location.hash, side: document.querySelector('[data-section="dl-deals"] select[data-filter-key="side"]').value, stock: document.querySelector('[data-section="dl-deals"] input[data-filter-key="stock"]').value,
    view: document.querySelector('button[data-dx-view="all"]').getAttribute('aria-pressed') }));
  if (now.side !== 'Sell' || now.stock !== 'SAMPLE-A' || now.view !== 'true') fail(`the choices did not come back after a reload: ${JSON.stringify(now)}`);
  const stored = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) }));
  if (stored.local.length || stored.session.length) fail(`a choice was kept in browser storage: ${JSON.stringify(stored)}`);
  await page.evaluate(() => { location.hash = '#deals'; });
}

async function runStage6(browser, base, problems, shots) {
  for (const name of ['dry', 'real', 'stopped', 'unknown', 'refused', 'keys', 'autotrade', 'off', 'full', 'filtered', 'failing']) {
    const sizes = name === 'dry' ? [...SIZES, [480, 800]] : name === 'real' || name === 'full' ? SIZES : [SIZES[0]];
    for (const size of sizes) {
      const st = { name, answers: dealsAnswers(name), allow: [], shoot: () => false, clock: null, posts: [], shots, stopped: name === 'stopped', wide: name === 'dry' || name === 'real' || name === 'full', fail: (m) => problems.push(`deals/${name} @${size[0]}: ${m}`) };
      if (name === 'filtered') st.hash = 'deals?side=Sell&view=all&date=Last%207%20days';
      st.post = dealsPost(st);
      st.allow = name === 'unknown' ? [{ path: '/api/approvals/approve', status: 500 }] : name === 'refused' ? [{ path: '/api/approvals/approve', status: 400 }] : name === 'failing' ? [{ path: '/api/insider', status: 500 }] : [];
      st.prepare = async (page, fail) => { await dealsPrepare(page, st, fail); if (name !== 'dry') await page.waitForTimeout(800);   // let the approvals' own re-read after an answer draw and refocus first, so the blur below is the last word
        if (name !== 'dry') await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); }); };
      await checkOne(browser, base, 'deals', size, problems, shots, st);
    }
  }
}

// ===================== Stage 6, part 2: the AI research page (recommendations, track record, recent runs), fed from tests/fixtures/next/research.json ===
// Read-only by construction: the fixture handler answers every GET (and fails the run on a GET without a fixture, on any POST and on any other host), and
// this check presses no Run button, so a POST fails it (the Run buttons have their own check: --stage9c). States: `live` (every section ready), `empty` (nothing recommended, nothing scored, no runs), `failing` (the
// scorecard answers 500: only the track record fails, with its retry). Pictures go to docs/design/rebuild/stage6 with --shots.
function researchAnswers(name) {
  const fx = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'research.json'), 'utf8')), ov = FX('overview-live');
  const empty = name === 'empty';
  const failed = { __error: { status: 500, message: 'the scorecard could not be read (fixture)' } };
  let reads = 0;   // `refreshfailed`: the first read is good, every later one fails
  const scorecard = name === 'failing' ? failed : name === 'refreshfailed' ? () => (++reads === 1 ? fx.scorecard : failed) : empty ? fx.scorecard_empty : fx.scorecard;
  const state = name === 'back' ? FX('overview-live').state : empty ? fx.state_empty : fx.state;
  if (name === 'drawer') state.connections.groww = true;   // the engine says Groww is set up: the plain line about its daily logins shows beside the look-up
  const sk = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'research-stock.json'), 'utf8'));
  const sym = (u, k) => (u.searchParams.get(k) || '').toUpperCase();
  const hits = { search: 0, lookup: 0, stock: 0, news: 0 };   // how many times each was asked: the look-up must be sent only by an explicit submit
  const lookups = { 'SAMPLE-A': sk.lookup, 'SAMPLE-C': sk.lookup_band };
  return { '/api/state': state, '/api/approvals': fx.approvals, '/api/freshness': ov.freshness, '/api/scorecard': scorecard,
    __hits: hits,
    '/api/search': (u) => (hits.search++, /^sample-a$/i.test(u.searchParams.get('q') || '') ? sk.search_one : /^zz/i.test(u.searchParams.get('q') || '') ? sk.search_none : sk.search),
    '/api/lookup': (u) => (hits.lookup++, lookups[sym(u, 'ticker')] || sk.lookup_unpriced), '/api/stock': () => (hits.stock++, sk.stock), '/api/candles': (u) => sk.candles[u.searchParams.get('range')] || sk.candles['6M'],
    '/api/news': () => (hits.news++, name === 'partfailing' ? { __error: { status: 500, message: 'the news could not be read (fixture)' } } : sk.news), '/api/announcements': sk.announcements,
    '/api/insider': (u) => (sym(u, 'symbol') === 'SAMPLE-A' ? sk.insider_for : sk.insider_empty), '/api/big-money': sk.funds_for, ...(name === 'back' ? backExtras() : {}) };
}
// the Overview's own routes, for the state that goes to it and back (the research page then reads the Overview's state answer)
function backExtras() { const o = overviewAnswers('live'); delete o['/api/state']; delete o['/api/approvals']; delete o['/api/freshness']; return o; }

// The look-up: nothing is sent on page load or while typing except suggestions; Enter on a chosen suggestion sends exactly one look-up.
async function researchLookupPrepare(page, st, fail) {
  const hits = st.answers.__hits;
  if (hits.lookup) fail('the look-up was sent on page load');
  await page.click('#rs-q'); await page.keyboard.type('sample', { delay: 25 });
  await page.waitForSelector('[role="option"]', { timeout: 5000 }).catch(() => fail('no suggestions appeared after typing'));
  if (hits.lookup) fail('typing sent the look-up');
  if (hits.search < 1 || hits.search > 2) fail(`typing five letters sent ${hits.search} suggestion requests (debounced, so one or two)`);
  if ((await page.getAttribute('#rs-q', 'aria-expanded')) !== 'true') fail('the suggestions are open but the box does not say aria-expanded');
  await page.keyboard.press('ArrowDown');
  if ((await page.getAttribute('#rs-q', 'aria-activedescendant')) !== 'rs-opt-0') fail('ArrowDown did not move to the first suggestion');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.rs-stock-card', { timeout: 5000 }).catch(() => fail('Enter on a suggestion drew no card'));
  if (hits.lookup !== 1) fail(`expected one look-up, got ${hits.lookup}`);
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); });
}

// A picture of what is on screen now (the drawer is a fixed panel, so a full-page picture would show it out of place).
// <page>-<state>-<width>.jpg; a state with st.wide is pictured at every width it runs at, the rest at 1440 only
async function pageShot(page, st, pg, width) { if (st.wide || width === 1440) await dealsShot(page, st, `${pg}-${st.name}-${width}`); }
const shotView = (page, st, name) => dealsShot(page, st, name, true);

// The drawer, opened from the card by keyboard: full height, the page behind it locked, and Stop carried in its own header (the page's Stop is covered); Tab stays inside and reaches
// Stop; Stop closes it and opens the stop confirmation (cancelled here, never confirmed); Escape closes it and focus returns to the opener. Run at four widths, after scrolling the
// drawer and after a resize while it is open.
async function researchDrawerChecks(page, st, width, fail) {
  const hits = st.answers.__hits, opener = page.locator('button[data-action="open-stock"]');
  if (await opener.count() !== 1) { fail('no Open stock page button'); return; }
  const before = hits.lookup;
  const stopState = () => page.evaluate(() => {
    const d = document.querySelector('.detail-drawer'), s = document.querySelector('.drawer-stop');
    if (!d || !s) return { d: !!d, s: !!s };
    const dr = d.getBoundingClientRect(), r = s.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { d: true, s: true, top: dr.top, bottom: dr.bottom, right: dr.right, vh: window.innerHeight, vw: window.innerWidth, onScreen: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth,
      hit: !!hit && (hit === s || s.contains(hit)), size: [Math.round(r.width), Math.round(r.height)], text: s.textContent };
  });
  const checkStop = async (when) => {
    const g = await stopState();
    if (!g.s) { fail(`${when}: the drawer has no Stop all trading button`); return; }
    if (Math.abs(g.top) > 1 || Math.abs(g.bottom - g.vh) > 1) fail(`${when}: the drawer is not full height (top ${g.top}, bottom ${g.bottom}, window ${g.vh})`);
    if (!g.onScreen) fail(`${when}: the drawer's Stop is not fully on screen`);
    if (!g.hit) fail(`${when}: something covers the drawer's Stop button`);
    if (g.size[0] < 44 || g.size[1] < 44) fail(`${when}: the drawer's Stop is ${g.size.join('x')}, under 44 px`);
    if (g.text !== 'Stop all trading') fail(`${when}: the drawer's Stop reads "${g.text}"`);
  };
  await opener.focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('.detail-drawer', { timeout: 3000 }).catch(() => fail('the drawer did not open'));
  await page.waitForFunction(() => !document.querySelector('.detail-drawer [data-state="loading"]'), null, { timeout: 8000 }).catch(() => fail('a drawer part is still loading after 8 seconds'));
  await page.waitForTimeout(300);
  await checkStop('open');
  const info = await page.evaluate(() => ({ hash: location.hash, inside: document.querySelector('.detail-drawer').contains(document.activeElement), title: document.querySelector('.drawer-title').textContent, overflow: getComputedStyle(document.body).overflow, y: window.scrollY }));
  if (info.hash !== '#research?stock=SAMPLE-A') fail(`the address reads ${info.hash}, not #research?stock=SAMPLE-A`);
  if (!info.inside) fail('focus did not move into the drawer');
  if (!/Sample Company A/.test(info.title)) fail(`the drawer title is "${info.title}"`);
  if (info.overflow !== 'hidden') fail(`the page behind the drawer is not locked (body overflow is ${info.overflow})`);
  await page.mouse.move(10, 300); await page.mouse.wheel(0, 800); await page.waitForTimeout(250);   // a wheel over the dimmed page (the drawer covers all of a narrow window)
  if ((await page.evaluate(() => window.scrollY)) !== info.y) fail('the page behind the drawer scrolled while it was open');
  // the news may cost money at the engine: read only when asked
  if (hits.news !== 0) fail(`the news was read (${hits.news}) before Show news was pressed`);
  const ask = await page.evaluate(() => { const s = document.querySelector('.detail-drawer [data-section="st-news"]'); return s ? { text: s.textContent.replace(/\s+/g, ' '), button: !!s.querySelector('button[data-action="show-news"]') } : null; });
  if (!ask || !ask.button || !/Reading news may use the paid headline tagger, if it is switched on\./.test(ask.text)) fail(`the News part does not ask first: ${JSON.stringify(ask)}`);
  const secs0 = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.detail-drawer [data-section]')].map((x) => [x.getAttribute('data-section'), x.getAttribute('data-state')])));
  for (const k of ['st-price', 'st-chart', 'st-figures', 'st-announcements', 'st-insider', 'st-funds']) if (secs0[k] !== 'ready') fail(`the drawer part ${k} reads ${secs0[k]}`);
  await page.focus('button[data-action="show-news"]', { timeout: 2000 }).catch(() => fail('the News part has no Show news button')); await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('.detail-drawer [data-section="st-news"]'); return s && s.getAttribute('data-state') !== 'loading' && !s.querySelector('button[data-action="show-news"]'); }, null, { timeout: 5000 }).catch(() => fail('Show news did not read the news'));
  if (hits.news !== 1) fail(`Show news sent ${hits.news} news requests`);
  const wantNews = st.name === 'partfailing' ? 'error' : 'ready', gotNews = await page.evaluate(() => { const n = document.querySelector('.detail-drawer [data-section="st-news"]'); return n ? n.getAttribute('data-state') : 'missing'; });
  if (gotNews !== wantNews) fail(`the news part reads ${gotNews}, expected ${wantNews}`);
  const dtext = await page.evaluate(() => document.querySelector('.detail-drawer').textContent.replace(/\s+/g, ' '));
  for (const w of ['2026-12-12 17:45:02', 'Inputs to research, not recommendations.', 'Sample Person One', 'Sample Mutual Fund One', 'Market cap', 'As of 10:30 IST.']) if (!dtext.includes(w)) fail(`the drawer never says "${w}"`);
  if (st.name === 'partfailing') { if (!/Could not load this\. Try again\./.test(dtext) || !(await page.locator('.detail-drawer button[data-retry="st-news"]').count())) fail('the failing news part lacks its message or retry'); if (/news could not be read/.test(dtext)) fail('the engine\'s error text reached the drawer'); }
  else if (!dtext.includes('Headlines are inputs to your research, not recommendations.')) fail('the news does not say it is an input to research');
  if (/\b(NaN|undefined|null)\b/.test(dtext)) fail('the drawer text holds NaN, undefined or null');
  const links = await page.evaluate(() => [...document.querySelectorAll('.detail-drawer a:not([data-handoff])')].map((a) => ({ href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel') })));   // (the two hand-off links of stage 9b, part 2 stay in this window: --stage9b2 checks them)
  links.forEach((l) => { if (!/^https?:\/\//.test(l.href || '') || l.target !== '_blank' || l.rel !== 'noopener noreferrer') fail(`an outside link without target and rel, or not http(s): ${JSON.stringify(l)}`); });
  if (!links.length) fail('the drawer draws no outside link although the fixture has good ones');
  if (await page.evaluate(() => /javascript:|\/\/evil/.test(document.querySelector('.detail-drawer').innerHTML))) fail('a javascript: or //host address reached the drawer');
  if (await page.locator('.detail-drawer canvas').count() === 0) fail('the drawer chart did not draw (no canvas)');
  const low = await page.evaluate(contrastFailures, MIN_CONTRAST); low.slice(0, 5).forEach((l) => fail(`drawer contrast ${l.ratio}:1 for "${l.text}" in ${l.where}`));
  const controls = await page.evaluate(markControls); controls.forEach((c) => { if ((c.h < 44 || c.w < 44) && !/#tv-attr-logo/.test(c.what) && !/^a /.test(c.what)) fail(`drawer touch target under 44 px: ${c.what} is ${c.w}x${c.h}`); });
  // Tab stays inside the drawer and reaches Stop; Shift+Tab does too
  let sawStop = false;
  for (let k = 0; k < 40; k++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => ({ inside: document.querySelector('.detail-drawer').contains(document.activeElement), stop: document.activeElement.classList.contains('drawer-stop') }));
    if (!f.inside) { fail(`Tab left the drawer after ${k + 1} presses`); break; }
    if (f.stop) sawStop = true;
  }
  if (!sawStop) fail('Tab never reached the drawer\'s Stop button');
  // after scrolling the drawer, and after a resize while it is open, Stop is still in view and the drawer still full height
  await page.evaluate(() => { const d = document.querySelector('.detail-drawer'); d.scrollTop = d.scrollHeight; });
  await page.waitForTimeout(150); await checkStop('after scrolling the drawer');
  const vp = page.viewportSize();
  await page.setViewportSize({ width: vp.width, height: Math.max(420, vp.height - 200) }); await page.waitForTimeout(250); await checkStop('after the window got shorter');
  await page.setViewportSize({ width: Math.max(360, vp.width - 60), height: vp.height }); await page.waitForTimeout(250); await checkStop('after the window got narrower');
  await page.setViewportSize(vp); await page.waitForTimeout(250);
  await page.evaluate(() => { document.querySelector('.detail-drawer').scrollTop = 0; });
  if (st.name === 'partfailing') await page.evaluate(() => { const d = document.querySelector('.detail-drawer'), n = d.querySelector('[data-section="st-news"]'); d.scrollTop = n.offsetTop - 100; });   // the failing part is the one to show
  if (width === 1440) await shotView(page, st, st.name === 'partfailing' ? 'research-partfailing-1440' : 'research-drawer-1440');
  if (st.name === 'partfailing' && width !== 1440) { /* one picture at 1440 only */ }
  await page.keyboard.press('Escape');
  const closed = await page.evaluate(() => ({ open: !!document.querySelector('.detail-drawer'), active: document.activeElement && document.activeElement.getAttribute('data-action'), hash: location.hash, overflow: getComputedStyle(document.body).overflow }));
  if (closed.open) fail('Escape did not close the drawer');
  if (closed.active !== 'open-stock') fail(`focus did not return to Open stock page (it is on ${closed.active})`);
  if (closed.hash !== '#research') fail(`closing the drawer left the address at ${closed.hash}`);
  if (closed.overflow === 'hidden') fail('the page stayed locked after the drawer closed');
  if (width !== 1440 || st.name !== 'drawer') return;
  // Stop inside the drawer: the drawer closes first, then the shell's stop confirmation opens; it is cancelled here, never confirmed
  await opener.focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.detail-drawer', { timeout: 3000 }).catch(() => fail('the drawer did not reopen'));
  await page.click('.drawer-stop', { timeout: 2000 }).catch(() => fail('the drawer has no Stop button to press'));
  await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => fail('Stop in the drawer did not open the stop confirmation'));
  const after = await page.evaluate(() => ({ drawer: !!document.querySelector('.detail-drawer'), title: (document.querySelector('dialog[open]') || {}).innerText || '' }));
  if (after.drawer) fail('the drawer is still open over the stop confirmation');
  if (!/Stop all trading\?/.test(after.title)) fail(`the stop confirmation reads "${after.title.slice(0, 60)}"`);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  if (await page.locator('dialog[open]').count()) fail('Escape did not cancel the stop confirmation');
  // the same drawer from an address, with no look-up sent, and focus inside it after the app's own focus move
  await page.evaluate(() => { window.scrollTo(0, 0); location.hash = '#research?stock=SAMPLE-A'; });
  await page.waitForSelector('.detail-drawer', { timeout: 3000 }).catch(() => fail('#research?stock=SAMPLE-A did not open the drawer'));
  await page.waitForFunction(() => !document.querySelector('.detail-drawer [data-state="loading"]'), null, { timeout: 8000 }).catch(() => fail('a drawer part is still loading after 8 seconds (opened from the address)'));
  await page.waitForTimeout(300);
  if (hits.lookup !== before) fail('opening the drawer from an address sent a look-up');
  if (!(await page.evaluate(() => document.querySelector('.detail-drawer').contains(document.activeElement)))) fail('opened by an address change, focus is not inside the drawer');
  await checkStop('opened from the address');
  await page.keyboard.press('Escape');
  if ((await page.evaluate(() => location.hash)) !== '#research') fail('closing the address-opened drawer left a parameter in the address');
  if (await page.locator('.detail-drawer').count()) fail('the address-opened drawer did not close');
}

// Back and address changes through the real app: with the drawer open, going to another page or pressing Back must not be turned back into #research; an
// address that is not a stock code gets one plain message and no request; focus lands inside the drawer when an address change opens it.
async function researchBackChecks(page, st, fail) {
  const hits = st.answers.__hits, h1 = () => page.evaluate(() => document.querySelector('h1').textContent);
  await page.evaluate(() => { location.hash = '#overview'; });
  await page.waitForFunction(() => document.querySelector('h1').textContent === 'Overview', null, { timeout: 5000 }).catch(() => fail('the Overview did not open'));
  await page.waitForTimeout(500);
  await page.evaluate(() => { location.hash = '#research?stock=SAMPLE-A'; });
  await page.waitForSelector('.detail-drawer', { timeout: 5000 }).catch(() => fail('the address change did not open the drawer'));
  await page.waitForTimeout(400);
  if (!(await page.evaluate(() => document.querySelector('.detail-drawer').contains(document.activeElement)))) fail('opened by an address change through the app, focus is not inside the drawer (it is on <main> behind it)');
  await page.waitForTimeout(500);
  await page.goBack(); await page.waitForTimeout(900);
  const one = await page.evaluate(() => [location.hash, document.querySelector('h1').textContent, !!document.querySelector('.detail-drawer'), getComputedStyle(document.body).overflow]);
  if (one[0] !== '#overview' || one[1] !== 'Overview') fail(`Back with the drawer open went to ${one[0]} (${one[1]}), not the Overview`);
  if (one[2]) fail('the drawer stayed open after Back'); if (one[3] === 'hidden') fail('the page stayed locked after Back');
  await page.goBack(); await page.waitForTimeout(700);
  const two = await page.evaluate(() => [location.hash, document.querySelector('h1').textContent]);
  if (two[0] !== '#research' || two[1] !== 'AI research') fail(`the second Back went to ${two[0]} (${two[1]}), not #research`);
  await page.goForward(); await page.waitForTimeout(500); await page.goForward(); await page.waitForTimeout(700);
  // a symbol that is not a stock code
  await page.waitForTimeout(800); const stockHits = hits.stock;
  await page.evaluate(() => { location.hash = '#research?stock=%3Cimg%20src%3Dx%3E'; });
  await page.waitForSelector('.detail-drawer', { timeout: 5000 }).catch(() => fail('a bad symbol opened no drawer'));
  await page.waitForTimeout(300);
  const bad = await page.evaluate(() => { const d = document.querySelector('.detail-drawer'); return d ? { text: d.textContent.replace(/\s+/g, ' '), sections: d.querySelectorAll('[data-section]').length, retries: d.querySelectorAll('[data-retry]').length, img: !!d.querySelector('img'), title: d.querySelector('.drawer-title').textContent } : null; });
  if (!bad || !/That is not a stock code\./.test(bad.text) || bad.sections || bad.retries || bad.img) fail(`a bad symbol does not read as one plain message: ${JSON.stringify(bad)}`);
  if (bad && bad.title !== '<img src=x>') fail(`the bad symbol is not shown as plain text: ${bad.title}`);
  if (hits.stock !== stockHits) fail('a bad symbol sent a stock request');
  await page.keyboard.press('Escape');
}

async function research6Checks(page, st, width, fail) {
  const text = await page.evaluate(() => document.body.innerText);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /Paper trading only/i, /\bExecute\b/, /Buy now/i, /Paper buy/i, /Place (REAL |practice )?order/i]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(text)) fail('the page text still says "Loading…"');
  const store = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (store.local.length || store.session.length || store.cookie) fail(`something is in browser storage: ${JSON.stringify(store)}`);
  (await page.evaluate(tablesWithoutCue)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
  (await page.evaluate(shortFigureLines)).forEach((t) => fail(t));
  const sections = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#page [data-section]')].map((s) => [s.getAttribute('data-section'), s.getAttribute('data-state')])));
  const allReady = { 'rs-lookup': 'ready', 'rt-size': 'ready', 'rt-cost': 'ready', 'rs-recs': 'ready', 'rs-track': 'ready', 'rs-runs': 'ready' };   // (rt-size and rt-cost: the two tools of stage 9b, part 2)
  const want = { live: allReady, lookup: allReady, drawer: allReady, partfailing: allReady, back: Object.assign({}, allReady, { 'rs-runs': 'empty' }), empty: Object.assign({}, allReady, { 'rs-recs': 'empty', 'rs-track': 'empty', 'rs-runs': 'empty' }),
    failing: Object.assign({}, allReady, { 'rs-track': 'error' }), refreshfailed: allReady }[st.name];
  if (JSON.stringify(sections) !== JSON.stringify(want)) fail(`the sections read ${JSON.stringify(sections)}, expected ${JSON.stringify(want)}`);
  const odd = await page.evaluate(() => [...document.querySelectorAll('#page button, #page a, #page input, #page select, #page textarea')]
    .filter((e) => !(e.id === 'rs-q' || e.matches('[role="option"]') || (e.tagName === 'BUTTON' && e.matches('[data-action="lookup"], [data-action="open-stock"]'))))
    .filter((e) => !e.matches('#rt-size-q, #rt-cost-q, button[data-action="size"], button[data-action="cost"], button[data-rs-send], button[data-size-for], a[data-handoff]'))   // (what stage 9b, part 2 added; --stage9b2 checks each of them)
    .filter((e) => !(e.tagName === 'BUTTON' && e.matches('.rs-markets [data-market]') && /^(India|US|UK|Japan)$/.test(e.textContent.trim())))   // (the market picker of stage 9b, part 4)
    .filter((e) => !(e.tagName === 'BUTTON' && (e.matches('.rs-fold-btn, [data-retry]') || (e.matches('[data-action="refresh-track"]') && /^Refresh/.test(e.textContent.trim())))))
    .map((e) => `${e.tagName.toLowerCase()}:${(e.textContent || '').trim().slice(0, 30)}`));
  odd.forEach((c) => fail(`an unexpected control on a page that only reads: ${c}`));
  const flat = await page.evaluate(() => document.querySelector('#page').textContent.replace(/\s+/g, ' '));   // all the text, including what a closed fold holds
  if (await page.locator('#page a[href]:not([data-handoff])').count()) fail('the research page holds a link that is not a hand-off to the practice order form');
  if (st.name === 'drawer' || st.name === 'partfailing' || st.name === 'lookup') {
    const card = await page.evaluate(() => { const c = document.querySelector('.rs-stock-card'); return c ? c.textContent.replace(/\s+/g, ' ') : null; });
    if (!card) fail('no look-up card is drawn');
    else for (const w of ['Sample Company A', '\u20b9112.50', 'Strong', 'The practice account holds 10 shares', 'Open stock page', 'filter data unavailable: promoter pledges']) if (!card.includes(w)) fail(`the look-up card never says "${w}"`);
    if (card && /Buy now|Paper buy|Execute|\bscore\b/i.test(card)) fail('the card holds an order word or a score of its own');
    const g = await page.evaluate(() => { const e = document.querySelector('[data-slot="rs-groww"]'); return e ? e.textContent.trim() : null; });
    const line = 'With Groww set up, a look-up may read the price through Groww, which can use one of Groww\'s daily logins.', unknown = 'It is not known whether Groww is set up; a look-up may read the price through Groww.';
    if (st.name === 'drawer' ? g !== line : g) fail(`the Groww line reads "${g}"`);
    if (st.name === 'drawer' && !card.includes(line)) fail('the card does not repeat the Groww line');
    if (!card.includes('Price time time not known') && !/Price time\s*time not known/.test(card)) fail('the card does not say the look-up price has no time');
    if (st.name === 'drawer' || (st.name === 'partfailing' && width === 1440)) await researchDrawerChecks(page, st, width, fail);
  }
  if (st.name === 'live') {
    for (const w of ['A recommendation is Claude\'s view, not an order.', 'Inputs to research, not recommendations.', 'Failed: wrong at 20 days', 'Passed: right at 60 days', 'Incomplete: too recent',
      'Not evaluated: watch or hold', 'Hidden from the list in Live and Practice. Restore brings one back.', 'baseline: recorded as seen, not analysed', 'Prompted by Sample Investor One\'s deal', 'Later disclosed deals on this share', 'Not evaluated: price history could not be read', 'cost not known', 'Read at 10:30 IST']) {
      if (!flat.includes(w)) fail(`the live page never says "${w}"`);
    }
    if (!/Buy filters ?Not recorded with the call/.test(flat) || !/Buy filters ?Not a buy/.test(flat)) fail('a card does not say in words why its buy filters have no result');
    if (!/No order: not a buy or sell/.test(flat) || !/Not linked by the engine: see Deals and orders/.test(flat)) fail('a card does not say in words that no order is linked');
    // the Verdict of every call is fully inside the visible part of its table box, with no sideways scrolling
    const out = await page.evaluate(() => [...document.querySelectorAll('td.rs-verdict')].map((c) => { const b = c.closest('.table-box').getBoundingClientRect(), r = c.getBoundingClientRect(); return { left: r.left - b.left, right: b.right - r.right, text: c.innerText.slice(0, 40) }; }).filter((x) => x.left < -1 || x.right < -1));
    if (!(await page.locator('td.rs-verdict').count())) fail('no Verdict cell is drawn'); else out.forEach((x) => fail(`the Verdict cell "${x.text}" is not fully inside the visible table box (${JSON.stringify(x)})`));
    if (await page.locator('#page img').count()) fail('markup in the engine\'s reasoning became a real element (an img)');
    if (!flat.includes('<img src=x onerror=alert(1)>')) fail('the hostile reasoning is not shown as plain text');
    const cards = await page.evaluate(() => [...document.querySelectorAll('.rs-card')].map((c) => ({ why: c.querySelector('.rs-why') ? c.querySelector('.rs-why').scrollHeight <= c.querySelector('.rs-why').clientHeight + 1 : false })));
    if (!cards.length || cards.some((c) => !c.why)) fail('a recommendation\'s reasoning is clipped');
    const profit = await page.evaluate(() => { const p = document.createElement('span'); p.style.color = 'var(--profit)'; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c; });
    const failed = await page.evaluate(() => [...document.querySelectorAll('[data-verdict="Failed"]')].map((e) => ({ color: getComputedStyle(e).color, text: e.innerText })));
    if (!failed.length) fail('no Failed verdict is drawn');
    failed.forEach((f) => { if (f.color === profit) fail(`a Failed verdict is drawn green: ${f.text}`); });
    const groups = await page.evaluate(() => [...document.querySelectorAll('.rs-fold-btn')].map((b) => b.getAttribute('aria-expanded')));
    if (groups.length !== 1 || groups[0] !== 'false') fail(`expected one folded group of quiet runs, got ${JSON.stringify(groups)}`);
    if (width === 1440) {   // Refresh asks the scorecard once and comes back on; the fold opens in place
      const [resp] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === '/api/scorecard', { timeout: 5000 }).catch(() => null), page.click('button[data-action="refresh-track"]')]);
      if (!resp) fail('Refresh did not ask the scorecard');
      await page.waitForFunction(() => { const b = document.querySelector('button[data-action="refresh-track"]'); return b && !b.disabled; }, null, { timeout: 5000 }).catch(() => fail('Refresh stayed off after the answer'));
      await page.click('.rs-fold-btn');
      if ((await page.getAttribute('.rs-fold-btn', 'aria-expanded')) !== 'true' || !(await page.isVisible('.rs-sub-runs'))) fail('the quiet-runs fold did not open in place');
      await page.click('.rs-fold-btn');
    }
  }
  if (st.name === 'empty') for (const w of ['No recommendations yet.', 'No recommendations to score yet.', 'No runs yet.']) if (!text.includes(w)) fail(`the empty page never says "${w}"`);
  const trackButtons = () => page.evaluate(() => [...document.querySelectorAll('[data-section="rs-track"] button')].map((b) => b.textContent.trim()));
  if (st.name === 'refreshfailed') {
    if (!/From the read at [^.]*IST; the refresh failed\./.test(flat)) fail('the failed refresh does not say which read the figures are from');
    if (!/Failed: wrong at 20 days/.test(flat) || !/2 of 3 scored calls right/.test(flat)) fail('the earlier figures are not on screen after the failed refresh');
    const b = await trackButtons(); if (b.length !== 1 || b[0] !== 'Try again') fail(`expected one Try again button in the stale track record, got ${JSON.stringify(b)}`);
  }
  if (st.name === 'failing') {
    const b = await trackButtons(); if (b.length !== 1 || b[0] !== 'Try again') fail(`expected one Try again button in the failed track record, got ${JSON.stringify(b)}`);
    if (!/Could not load this\. Try again\./.test(text) || !(await page.locator('button[data-retry="rs-track"]').count())) fail('the failing track record lacks its message or retry button');
    if (/the scorecard could not be read/.test(text)) fail('the engine\'s error text reached the page');
  }
  if (['live', 'empty', 'failing', 'refreshfailed', 'lookup'].includes(st.name)) await pageShot(page, st, 'research', width);
}

async function runResearch6(browser, base, problems, shots) {
  for (const name of ['live', 'empty', 'failing', 'refreshfailed', 'lookup', 'drawer', 'partfailing', 'back']) {
    for (const size of name === 'live' ? [...SIZES, [480, 800]] : name === 'lookup' ? SIZES : name === 'drawer' ? [...SIZES, [480, 800]] : [SIZES[0]]) {
      const st = { name, answers: researchAnswers(name), allow: name === 'failing' || name === 'refreshfailed' ? [{ path: '/api/scorecard', status: 500 }] : name === 'partfailing' ? [{ path: '/api/news', status: 500 }] : [], shoot: () => false, clock: null, posts: [], shots, wide: name === 'live' };
      if (name === 'lookup' || name === 'drawer' || name === 'partfailing') st.prepare = (page, fail) => researchLookupPrepare(page, st, fail);
      if (name === 'back') st.prepare = async (page, fail) => { await researchBackChecks(page, st, fail); await page.evaluate(() => { if (location.hash !== '#research') location.hash = '#research'; }); await page.waitForTimeout(600); await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); }); };
      if (name === 'refreshfailed') st.prepare = async (page, fail) => {
        await page.click('button[data-action="refresh-track"]');
        await page.waitForSelector('[data-stale="true"]', { timeout: 5000 }).catch(() => fail('the failed refresh never drew the stale track record'));
        await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); });
      };
      await checkOne(browser, base, 'research', size, problems, shots, st);
    }
  }
}


// ===================== Stage 7: the Strategy lab (friction gate, settings in force, paper accounts), fed from tests/fixtures/next/strategy-accounts.json =====
// Read-only by construction: the fixture handler answers every GET (and fails the run on a GET without a fixture, on any POST and on any other host), and nothing on this
// page can send anything. /api/backtest, /api/screen, /api/factor-backtest, /api/signal-lab and /api/jobs have no fixture on purpose: asking for one fails the run.
// Every result slot is filled by its own code; one with no result is an empty state. With --shots the pictures go to $STAGE7_SHOTS (default docs/design/rebuild/stage7).
const STAGE7_STATES = [   // [name, state answer, paper answer of the SAME engine world, every width?, allowed HTTP errors, source of the state answer ('bt': strategy-backtest.json, 'bt0': accounts without a result)]
  ['live', 'state_forward_clear', 'paper', true, []],
  ['tripped', 'state_forward_tripped', 'paper_tripped', true, []],
  ['new', 'state_forward_new', 'paper_new', false, []],
  ['unreadable', 'state_forward_unreadable', 'paper_unreadable', false, []],
  ['hostile', 'state_forward_hostile', 'paper_hostile', false, []],
  ['falling', 'state_forward_falling', 'paper_falling', false, []],
  ['backtest', 'state_factor_luck', 'paper_factor_luck', true, [], 'bt'],   // the portfolio backtest and its luck checks, from strategy-backtest.json (its forward test is started, as in its paper answer)
  ['backtest-pit', 'state_factor_pit', 'paper_factor_pit', false, [], 'bt'],
  ['backtest-novalidation', 'state_factor_novalidation', 'paper_factor_novalidation', false, [], 'bt'],
  ['backtest-running', 'state_running', 'paper_running', false, [], 'bt'],
  ['backtest-failed-luck', 'state_factor_noisy', 'paper_factor_noisy', false, [], 'bt'],   // a noisy run: the engine's own luck check says no edge, with a real share of resamples that end in a loss
  ['signal', 'state_signals', 'paper', true, [], 'tools'],   // the signal lab, the factor screen and the deals backtest, from strategy-tools.json (the clear world, so `paper` is its paper answer)
  ['signal-pit', 'state_signals_pit', 'paper', false, [], 'tools'],
  ['screen', 'state_screen', 'paper', false, [], 'tools'],
  ['screen-quality', 'state_screen_quality', 'paper', false, [], 'tools'],
  ['deals-backtest', 'state_deals_all', 'paper', true, [], 'tools'],
  ['deals-one', 'state_deals_one', 'paper', false, [], 'tools'],
  ['deals-unpriced', 'state_deals_unpriced', 'paper', false, [], 'tools'],
  ['tools-failed', 'state_tools_failed', 'paper', false, [], 'tools'],
  ['tools-running', 'state_tools_running', 'paper', false, [], 'tools'],
  ['first-run', 'state_tools_firstrun', 'paper', false, [], 'tools'],   // the engine just started and the first signal lab is going: the empty slot says so and does not invite a second start
  ['old', 'state_factor_old', 'paper_factor', false, [], 'bt'],   // an older result: no index fund and no price index row, compared with NIFTYBEES alone (made by the builder, validation by the engine)
  ['address', 'state_full', 'paper', false, [], 'tfull', 'strategy?h=60&acct=model'],   // opened from an address that names the 60-day horizon and the model account
  ['full', 'state_full', 'paper', true, [], 'tfull'],   // every section filled: every tool run on one server (strategy-tools.json, state_full), paired with its own paper answer
  ['all-empty', 'state_forward_clear', 'paper', true, [], 'bt0'],   // no result of any tool since the dashboard started
  ['empty', 'state_empty', 'paper_none', true, []],
  ['failing', 'state_forward_clear', 'paper_failed', false, [{ path: '/api/paper-accounts', status: 500 }]],   // the state read is fine, the paper route fails
  ['refreshfailed', 'state_forward_clear', 'paper', false, [{ path: '/api/paper-accounts', status: 500 }]],
];
function strategyAnswers(name, stateKey, paperKey, src) {
  const fx = FX('strategy-accounts'), ov = FX('overview-live'), hits = { paper: 0, state: 0, approvals: 0, freshness: 0 };
  let reads = 0, state = fx[stateKey];
  let paperAns = fx[paperKey];
  if (src === 'bt') { const bt = FX('strategy-backtest'); state = bt[stateKey]; paperAns = bt[paperKey]; }   // each state is one engine world: its luck check is the one the engine computed for that very run
  if (src === 'bt0') { state = fx[stateKey]; state.factor_backtest = null; }   // the accounts world holds no tool result at all
  if (src === 'tools') { state = FX('strategy-tools')[stateKey]; }
  if (src === 'tfull') { state = FX('strategy-tools')[stateKey]; }   // the paper answer of that world is `paper` (the clear world)
  return { '/api/state': () => (hits.state++, state), '/api/approvals': () => (hits.approvals++, { on: false }), '/api/freshness': () => (hits.freshness++, ov.freshness), __hits: hits,
    '/api/paper-accounts': name === 'refreshfailed' ? () => (hits.paper++, ++reads === 1 ? fx.paper : fx.paper_failed) : () => (hits.paper++, paperAns) };
}
// A flow that cannot continue (a control that is not there) is a named failure of its state and width, never a bare Playwright timeout that hides what was missing.
async function strategy7Checks(page, st, width, fail) {
  try { await strategy7Inner(page, st, width, fail); } catch (e) { fail(`the checks of ${st.name} stopped: ${String((e && e.message) || e).split('\n')[0]}`); }
}
async function strategy7Inner(page, st, width, fail) {
  const text = await page.evaluate(() => document.body.innerText);
  for (const bad of [/Loading…/, /\bNaN\b/, /\bundefined\b/, /\bnull\b/, /Paper trading only/i, /\bExecute\b/, /Buy now/i, /Paper buy/i, /Place (REAL |practice )?order/i]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  const store = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (store.local.length || store.session.length || store.cookie) fail(`something is in browser storage: ${JSON.stringify(store)}`);
  (await page.evaluate(tablesWithoutCue)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
  (await page.evaluate(shortFigureLines)).forEach((t) => fail(t));
  const sections = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#page [data-section]')].map((s) => [s.getAttribute('data-section'), s.getAttribute('data-state')])));
  const READY = { full: ['sg-factor', 'sg-validation', 'sg-signals', 'sg-screen', 'sg-deals'], backtest: ['sg-factor', 'sg-validation'], old: ['sg-factor', 'sg-validation'], address: ['sg-factor', 'sg-validation', 'sg-signals', 'sg-screen', 'sg-deals'], 'backtest-pit': ['sg-factor', 'sg-validation'], 'backtest-novalidation': ['sg-factor', 'sg-validation'],
    'backtest-running': ['sg-factor', 'sg-validation', 'sg-screen'], 'backtest-failed-luck': ['sg-factor', 'sg-validation'], signal: ['sg-signals'], 'signal-pit': ['sg-signals'], screen: ['sg-screen'], 'screen-quality': ['sg-screen'],
    'deals-backtest': ['sg-deals'], 'deals-one': ['sg-deals'], 'tools-failed': ['sg-signals', 'sg-screen', 'sg-deals'], 'tools-running': ['sg-signals', 'sg-screen', 'sg-deals'], 'first-run': ['sg-signals'] };   // deals-unpriced: the deals section is an empty state ("No priced deals ...")
  const nothing = Object.fromEntries(['sg-factor', 'sg-validation', 'sg-signals', 'sg-screen', 'sg-deals'].map((n) => [n, (READY[st.name] || []).includes(n) ? 'ready' : 'empty']));   // a section with no result is an empty state, never a Loading… that never ends
  const friction = st.name === 'empty' ? 'empty' : 'ready';
  const want = { 'sg-friction': friction, 'sg-params': 'ready', 'sg-paper': st.name === 'failing' ? 'error' : 'ready', ...nothing };
  const keys = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  if (keys(sections) !== keys(want)) fail(`the sections read ${JSON.stringify(sections)}, expected ${JSON.stringify(want)}`);
  // one engine world: the gate and the accounts table never disagree about whether the forward test has started
  const pair = await page.evaluate(() => { const g = document.querySelector('[data-section="sg-friction"]'), row = document.querySelector('[data-section="sg-paper"] tr[data-key="forward"] td.sg-status');
    return { gate: g ? g.innerText.replace(/\s+/g, ' ') : '', verdict: g && g.querySelector('.sg-gate') ? g.querySelector('.sg-gate').getAttribute('data-verdict') : null, status: row ? row.getAttribute('data-status') : null }; });
  if (st.name !== 'failing') {
    if (/has not started/.test(pair.gate) && pair.status !== 'Not started') fail(`the gate says the forward test has not started but the accounts table shows it "${pair.status}"`);
    if (pair.verdict && !/could not be read/.test(pair.gate) && pair.status !== 'Started') fail(`the gate has a verdict (${pair.verdict}) but the accounts table shows the forward test "${pair.status}"`);
    if (/could not be read/.test(pair.gate) && pair.status !== 'Unreadable') fail(`the gate says the forward account could not be read but the accounts table shows it "${pair.status}"`);
  }
  // no large empty box: the gate and the settings in force are stacked across the page, one under the other
  const lay = await page.evaluate(() => { const a = document.querySelector('[data-slot="sg-friction"]').getBoundingClientRect(), b = document.querySelector('[data-slot="sg-params"]').getBoundingClientRect(), m = document.querySelector('#page').getBoundingClientRect();
    return { gap: b.top - a.bottom, wa: a.width / m.width, wb: b.width / m.width, left: Math.abs(a.left - b.left) }; });
  if (lay.gap < -1 || lay.gap > 24 || lay.wa < 0.85 || lay.wb < 0.85 || lay.left > 1) fail(`the gate and the settings in force are not stacked at full width: ${JSON.stringify(lay)}`);
  // the long detail blocks are native <details>, closed by default, with a summary a person can reach and press from the keyboard
  const folds = await page.evaluate(() => [...document.querySelectorAll('details.sg-fold')].map((d) => ({ k: d.getAttribute('data-fold'), open: d.open, h: Math.round(d.querySelector('summary').getBoundingClientRect().height) })));
  folds.forEach((f) => { if (f.open) fail(`the detail block ${f.k} is open by default`); if (f.h < 44) fail(`the summary of ${f.k} is ${f.h} px tall`); });
  if (['live', 'backtest'].includes(st.name) && !folds.some((f) => f.k === 'holdings')) fail('the holdings are not in a detail block');
  if (st.name === 'backtest' && !['luck-resample', 'luck-bias', 'luck-trials'].every((k) => folds.some((f) => f.k === k))) fail('the luck check details are not in detail blocks');
  if (st.name === 'backtest' || st.name === 'live') {
    const summaries = page.locator('details.sg-fold > summary');
    await summaries.first().focus(); await page.keyboard.press('Enter');
    if (!(await page.evaluate(() => document.querySelector('details.sg-fold').open))) fail('Enter on a summary did not open its detail block');
    await page.keyboard.press('Enter');
    if (await page.evaluate(() => document.querySelector('details.sg-fold').open)) fail('Enter on an open summary did not close it');
  }
  // every verdict carries its mark as well as its colour, and a Failed verdict is never in the profit tone
  const marks = await page.evaluate(() => [...document.querySelectorAll('#page [data-verdict]')].map((e) => { const m = e.querySelector('[aria-hidden="true"]'); return { word: e.getAttribute('data-verdict'), mark: m ? m.textContent.trim() : '', tone: e.getAttribute('data-tone'), color: getComputedStyle(e).color }; }));
  const MARKS = { Passed: '✓', Failed: '✕', Incomplete: '…', 'Not evaluated': '–' };
  marks.forEach((m) => { if (MARKS[m.word] !== m.mark) fail(`a ${m.word} verdict has the mark "${m.mark}", not "${MARKS[m.word]}"`); if (m.word === 'Failed' && m.tone === 'profit') fail('a Failed verdict has data-tone="profit"'); });
  if (await page.locator('#page button:not([data-run-start])').filter({ hasText: /^\s*(Run|Start|Execute|Enable|Apply)\b/i }).count()) fail('a button other than the four Run buttons starts or applies something');
  if ((await page.locator('#page .sg-run button[data-run-start]').count()) !== 4) fail('the page does not hold exactly the four Run buttons (stage 9c)');
  // the list of sections: buttons that move focus to a heading and never touch the address
  const jump = await page.evaluate(() => [...document.querySelectorAll('#page .sg-jump button[data-jump]')].map((b) => ({ id: b.getAttribute('data-jump'), h: Math.round(b.getBoundingClientRect().height) })));
  if (jump.length !== 8 || jump.some((j) => j.h < 44)) fail(`the section list is not eight 44 px buttons: ${JSON.stringify(jump)}`);
  if (await page.locator('#page .sg-jump a, #page a[href^="#"]:not(a.sg-sym):not(a.sg-open)').count()) fail('the section list holds an address anchor');
  if (st.name === 'full' && width === 1440) {
    const hash = await page.evaluate(() => location.hash);
    await page.focus('.sg-jump button[data-jump="sg-screen"]'); await page.keyboard.press('Enter'); await page.waitForTimeout(150);
    const at = await page.evaluate(() => { const a = document.activeElement; return { tag: a && a.tagName, inside: !!(a && a.closest && a.closest('[data-section="sg-screen"]')), top: document.querySelector('[data-section="sg-screen"]').getBoundingClientRect().top, hash: location.hash }; });
    if (at.tag !== 'H2' || !at.inside) fail(`a section button did not move focus to its heading: ${JSON.stringify(at)}`);
    if (at.hash !== hash) fail(`a section button changed the address from ${hash} to ${at.hash}`);
    if (Math.abs(at.top) > 120) fail(`a section button did not scroll its section to the top (it is ${Math.round(at.top)} px from it)`);
  }
  if (st.name === 'failing') {   // the retry of the paper accounts asks only for the paper accounts
    const h = st.answers.__hits, before = { ...h }; await page.click('button[data-retry="sg-paper"]'); await page.waitForTimeout(500);
    if (h.paper !== before.paper + 1 || h.state !== before.state || h.approvals !== before.approvals || h.freshness !== before.freshness) fail(`the retry of the paper accounts asked for more than the paper accounts: ${JSON.stringify(before)} then ${JSON.stringify(h)}`);
  }
  if (st.name === 'old') {
    const flat = await page.evaluate(() => document.querySelector('#page').textContent.replace(/\s+/g, ' '));
    if (/Index fund for this universe|price index, no dividends/.test(flat)) fail('an older result shows an index fund or price index row it does not have');
    if (!/Compared with NIFTYBEES/.test(flat)) fail('an older result is not compared with NIFTYBEES alone');
    if (!/The leakage test, the sealed holdout and the overfitting check run from the server's command line/.test(flat)) fail('the older result does not say what is not served');
  }
  if (st.name === 'address') {
    const a = await page.evaluate(() => ({ acct: [...document.querySelectorAll('button[role="tab"][data-acct][aria-selected="true"]')].map((b) => b.getAttribute('data-acct')), h: [...document.querySelectorAll('button[role="tab"][data-h][aria-selected="true"]')].map((b) => b.getAttribute('data-h')), hash: location.hash, chart: (document.querySelector('[data-section="sg-paper"] .chart-box') || { getAttribute() { return ''; } }).getAttribute('aria-label') }));
    if (JSON.stringify(a.acct) !== '["model"]' || JSON.stringify(a.h) !== '["60"]') fail(`the address did not open the model account and the 60-day horizon: ${JSON.stringify(a)}`);
    if (!/Prediction model/.test(a.chart || '')) fail(`the paper account chart is not the model account's: ${a.chart}`);
    if (a.hash !== '#strategy?h=60&acct=model') fail(`reading the address rewrote it: ${a.hash}`);
  }
  const odd = await page.evaluate(() => [...document.querySelectorAll('#page button, #page a, #page input, #page select, #page textarea')]
    .filter((e) => e.id !== 'tv-attr-logo')   // the attribution link the chart library's licence requires
    .filter((e) => !e.matches('.sg-run [data-run-field], .sg-run button[data-run-start]'))   // the Run blocks of stage 9c, checked by --stage9c
    .filter((e) => !(e.tagName === 'A' && e.matches('a.sg-sym') && /^#research\?stock=[A-Z0-9&.^=-]+$/.test(e.getAttribute('href') || '')))   // a pick links to the research page's stock drawer, nowhere else
    .filter((e) => !(e.tagName === 'A' && e.matches('[data-section="sg-screen"] a.sg-open') && /^#screener\?p=momentum&u=[A-Z0-9]+$/.test(e.getAttribute('href') || '')))   // the same list in the Screener (stage 9b, part 4)
    .filter((e) => !(e.tagName === 'BUTTON' && (e.matches('[data-retry], button[role="tab"][data-acct], button[role="tab"][data-h], button[data-more], button[data-jump]') || (e.matches('button[data-save]') && e.textContent === 'Export JSON') || (e.matches('[data-action="refresh-paper"]') && /^Refresh/.test(e.textContent.trim())))))
    .map((e) => `${e.tagName.toLowerCase()}:${(e.textContent || '').trim().slice(0, 30)}`));
  odd.forEach((c) => fail(`an unexpected control on a page that only reads: ${c}`));
  const flat = await page.evaluate(() => document.querySelector('#page').textContent.replace(/\s+/g, ' '));
  if (await page.locator('#page a[href]:not(#tv-attr-logo):not(a.sg-sym):not(a.sg-open)').count()) fail('the Strategy lab holds a link other than a pick or the way to the Screener');
  if (!flat.includes('Research results, not recommendations and not orders. A run here only reads prices and replaces a result.')) fail('the lead line is missing');
  if (await page.locator('#page button:not([data-run-start])').filter({ hasText: /^\s*(Run|Start|Execute|Enable|Apply)\b/i }).count()) fail('a button other than the four Run buttons starts or applies something');
  if ((await page.locator('#page .sg-run button[data-run-start]').count()) !== 4) fail('the page does not hold exactly the four Run buttons (stage 9c)');
  for (const w of ['Change this on the Settings page.', "Set in the server's settings file, not on the dashboard.", "Fixed in the engine's code."]) if (!flat.includes(w)) fail(`the settings never say "${w}"`);
  // the Verdict / Status column is fully inside the visible part of its table box (no sideways scrolling to reach it) at every width
  const cells = await page.evaluate(() => [...document.querySelectorAll('td.sg-level, td.sg-status, [data-section="sg-factor"] tbody td:nth-child(2), [data-section="sg-validation"] tbody td:nth-child(3), [data-section="sg-signals"] tbody td:nth-child(2), [data-section="sg-signals"] tbody td:nth-child(3), [data-section="sg-screen"] tbody td:nth-child(2), [data-section="sg-deals"] .table-box:first-of-type tbody td:nth-child(4)')].map((c) => { const b = c.closest('.table-box').getBoundingClientRect(), r = c.getBoundingClientRect();
    return { left: r.left - b.left, right: b.right - r.right, text: c.innerText.trim().slice(0, 40) }; }));
  cells.forEach((x) => { if (x.left < 0 || x.right < 0) fail(`the cell "${x.text}" is not fully inside the visible table box (${JSON.stringify(x)})`); });
  if (width === 1440) {   // L1 to L3: the signal table and the accounts table fit their box at 1440 (nothing cut by an inner scroll); the screen table's key columns are in view
    const fit = await page.evaluate(() => {
      const over = (sel) => { const b = document.querySelector(sel); return b ? b.scrollWidth - b.clientWidth : null; };
      const scr = document.querySelector('[data-section="sg-screen"] .table-box'), keys = scr ? [...scr.querySelectorAll('thead th')].slice(0, 6).map((h) => { const r = h.getBoundingClientRect(), b = scr.getBoundingClientRect(); return { text: h.innerText.trim(), cut: Math.round(r.right - b.right) }; }) : null;
      return { signals: over('[data-section="sg-signals"] .table-box'), accounts: over('[data-section="sg-paper"] .table-box'), screen: over('[data-section="sg-screen"] .table-box'), keys };
    });
    if (fit.signals !== null && fit.signals > 1) fail(`the signal table is cut by ${fit.signals} px at 1440`);
    if (fit.accounts !== null && fit.accounts > 1) fail(`the accounts table is cut by ${fit.accounts} px at 1440`);
    if (fit.screen !== null && fit.screen > 1) fail(`the screen table is cut by ${fit.screen} px at 1440`);
    if (fit.keys && fit.keys.some((k) => k.cut > 0)) fail(`a key column of the screen table is out of view at 1440: ${JSON.stringify(fit.keys)}`);
  }
  const gate = await page.evaluate(() => { const g = document.querySelector('.sg-gate'); return g ? { verdict: g.getAttribute('data-verdict'), color: getComputedStyle(g.querySelector('.sg-gate-word')).color, text: g.innerText.replace(/\s+/g, ' ') } : null; });
  const colors = await page.evaluate(() => Object.fromEntries(['profit', 'loss', 'warning', 'muted'].map((v) => { const p = document.createElement('span'); p.style.color = `var(--${v})`; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return [v, c]; })));
  if (['live', 'tripped', 'new', 'unreadable', 'hostile', 'falling'].includes(st.name)) {
    const wantGate = { live: 'Passed', tripped: 'Failed', 'new': 'Incomplete', unreadable: 'Not evaluated', hostile: 'Not evaluated', falling: 'Failed' }[st.name];
    if (!gate || gate.verdict !== wantGate) fail(`the gate reads ${gate && gate.verdict}, expected ${wantGate}`);
    else if (gate.verdict === 'Failed' && gate.color === colors.profit) fail('a tripped gate is drawn in the profit colour');
    else if (gate.verdict === 'Failed' && gate.color !== colors.loss) fail('a tripped gate is not drawn in the loss colour');
    if (gate && gate.verdict === 'Passed' && gate.color !== colors.profit) fail('a clear gate is not drawn in the profit colour');
    // a friction check is the engine's own level, never a research verdict: Warning is drawn in the warning colour, OK in the profit colour, never Passed or Failed
    const levels = await page.evaluate(() => [...document.querySelectorAll('td.sg-level')].map((e) => ({ level: e.getAttribute('data-level'), color: getComputedStyle(e).color, text: e.innerText.trim() })));
    levels.forEach((l) => {
      if (/^(Passed|Failed)$/.test(l.text)) fail(`a friction check reads "${l.text}"`);
      if (l.level === 'Warning' && (l.color === colors.profit || l.color !== colors.warning)) fail('a Warning level is not in the warning colour');
      if (l.level === 'OK' && l.color !== colors.profit) fail('an OK level is not in the profit colour');
    });
    if (['tripped', 'falling'].includes(st.name) && !levels.some((l) => l.level === 'Warning')) fail('the tripped state draws no Warning level');
    if (/Failed/.test(await page.evaluate(() => [...document.querySelectorAll('[data-section="sg-friction"] table')].map((t) => t.innerText).join(' ')))) fail('the word Failed is inside a friction table');
  }
  if (st.name === 'falling') {   // a falling account: every return is a minus with an arrow in the loss colour
    const rets = await page.evaluate(() => [...document.querySelectorAll('[data-section="sg-paper"] tr[data-key="forward"] td[data-tone], [data-section="sg-paper"] tr[data-key="model"] td[data-tone]')].map((e) => ({ text: e.innerText.trim(), color: getComputedStyle(e).color })));
    if (!rets.length) fail('no coloured return cell is drawn for the falling accounts');
    rets.forEach((r) => { if (!/^▼ −/.test(r.text)) fail(`a falling return reads "${r.text}"`); if (r.color === colors.profit) fail(`a falling return "${r.text}" is drawn green`); if (r.color !== colors.loss) fail(`a falling return "${r.text}" is not in the loss colour`); });
  }
  if (st.name.startsWith('backtest') || st.name === 'full' || st.name === 'all-empty') {   // the portfolio backtest and its luck checks
    const again = 'These checks belong to the portfolio backtest above: run it again there.';
    if (st.name === 'all-empty') {
      if (!flat.includes('No portfolio backtest has been run since the dashboard last started. Open “Run it” to start one.')) fail('the empty portfolio backtest does not say what is true');
      if (!/so there are no luck checks to show/.test(flat)) fail('the empty luck checks do not say why');
      for (const w of ['No signal lab has been run since the dashboard last started. Open “Run it” to start one.', 'No factor screen has been run since the dashboard last started. Open “Run it” to start one.', 'No investor deals backtest has been run since the dashboard last started. Open “Run it” to start one.']) if (!flat.includes(w)) fail(`the empty page never says "${w}"`);
      if (!/Switching the market clears it\. The market is India now\./.test(flat)) fail('the empty screen does not say that switching the market clears it');
      if (/Signal lab has been run since the dashboard last started\. Open “Run it” to start one\. Switching/i.test(flat)) fail('the empty signal lab says that switching the market clears it: the engine clears only the screen and the deals backtest');
    } else {
      if (!flat.includes(again)) fail('the portfolio backtest does not say where to run it again');
      if (!/Factor portfolio, after charges/.test(flat) || !/NIFTY 50 with dividends \(NIFTYBEES\)/.test(flat) || !/Starting money/.test(flat) || !/Stocks with price history/.test(flat)) fail('the portfolio backtest table or facts are missing');
      if (await page.locator('[data-section="sg-factor"] .chart-box canvas').count() < 1) fail('the portfolio backtest chart did not draw');
      const picks = await page.evaluate(() => [...document.querySelectorAll('[data-section="sg-factor"] a.sg-sym')].map((a) => a.getAttribute('href')));
      if (!picks.length || picks.some((h) => !/^#research\?stock=SAMPLE-[A-T]$/.test(h))) fail(`the picks do not link to the research stock drawer: ${JSON.stringify(picks)}`);
      const luck = await page.evaluate(() => { const g = document.querySelector('[data-section="sg-validation"] .sg-gate'); return g ? { verdict: g.getAttribute('data-verdict'), color: getComputedStyle(g.querySelector('.sg-gate-word')).color, text: g.innerText.replace(/\s+/g, ' ') } : null; });
      if (st.name === 'backtest-novalidation') {
        if (!luck || luck.verdict !== 'Not evaluated' || !/The luck checks did not run for this result\./.test(luck.text)) fail(`a result with no luck checks reads ${JSON.stringify(luck)}`);
      } else {
        if (!luck) fail('no luck verdict is drawn');
        else {
          if (st.name === 'backtest-failed-luck' && luck.verdict !== 'Failed') fail(`the run's own "no edge" luck check does not read Failed: ${JSON.stringify(luck)}`);
          if (st.name === 'backtest' && luck.verdict !== 'Incomplete') fail(`the "could be luck" check does not read Incomplete: ${JSON.stringify(luck)}`);
          if (luck.verdict === 'Failed' && (luck.color === colors.profit || luck.color !== colors.loss)) fail(`a Failed luck check is not in the loss colour: ${JSON.stringify(luck)}`);
          if (luck.verdict === 'Incomplete' && luck.color !== colors.warning) fail('an Incomplete luck check is not in the warning colour');
        }
        for (const w of ['Walk-forward by year', 'All years used', 'Odds it truly beats MID150BEES after', 'Resampled ranges', 'Worst fall in 90% of resamples', 'What could flatter the result', 'Tries counted', 'Portfolio sizes tried']) if (!flat.includes(w)) fail(`the luck checks never say "${w}"`);
        if (!flat.includes("The leakage test, the sealed holdout and the overfitting check run from the server's command line. Their results are not sent to the dashboard.")) fail('the luck checks do not say what is not served');
      }
    }
    if (st.name === 'backtest-running') {
      const job = await page.evaluate(() => { const j = document.querySelector('[data-section="sg-factor"] .sg-job'); return j ? { kind: j.getAttribute('data-kind'), text: j.innerText } : null; });
      if (!job || job.kind !== 'running' || !/^The result below is from the run at 09:00 IST; a new run started 09:05 IST: Reading history 5 of 22 stocks\.$/.test(job.text)) fail(`the run in progress is not a line under the kept result: ${JSON.stringify(job)}`);
      if (/member list could not be read/.test(await page.evaluate(() => document.querySelector('[data-section="sg-factor"]').innerText + document.querySelector('[data-section="sg-validation"]').innerText))) fail("a failed screen's message reached the portfolio backtest");
    }
    if (st.name === 'backtest-pit') {
      if (await page.locator('#page img').count()) fail("markup in the engine's caveat or reason became a real element (an img)");
      if (!flat.includes('<img src=x onerror=alert(1)>') || !flat.includes('<b>(invented)</b>')) fail('the hostile caveat or reason is not shown as plain text');
    }
  }
  if (st.name === 'first-run') {   // an empty slot with a first run going: the engine's own line, the promise that the result appears here, and no invitation to start a second run
    const sig = await page.evaluate(() => { const e = document.querySelector('[data-section="sg-signals"]'); return e ? { text: e.innerText.replace(/\s+/g, ' '), job: !!e.querySelector('.sg-job[data-kind="running"]') } : null; });
    if (!sig || !sig.job || !/Running now, started 09:05 IST: no progress line yet/.test(sig.text)) fail(`the signal lab slot does not show the first run in progress: ${JSON.stringify(sig)}`);
    else if (!/Its result appears here when it finishes\./.test(sig.text) || /Open “Run it” to start one/.test(sig.text)) fail(`the signal lab slot does not say the result will appear, or invites a second start: ${JSON.stringify(sig)}`);
    for (const w of ['No factor screen has been run', 'No investor deals backtest has been run', 'No portfolio backtest has been run']) if (!flat.includes(w)) fail(`the first signal lab run changed the other slots: "${w}" is missing`);
  }
  const toolStates = ['signal', 'signal-pit', 'screen', 'screen-quality', 'deals-backtest', 'deals-one', 'deals-unpriced', 'tools-failed', 'tools-running', 'full'];
  if (toolStates.includes(st.name)) {   // the signal lab, the factor screen and the investor deals backtest
    const sec = (n) => page.evaluate((x) => { const e = document.querySelector(`[data-section="${x}"]`); return e ? e.innerText.replace(/\s+/g, ' ') : ''; }, n);
    if (['signal', 'signal-pit', 'tools-failed', 'tools-running', 'full'].includes(st.name)) {
      const t = await sec('sg-signals');
      if (!/Top minus bottom fifth, before charges/i.test(t) || !/charges [\d.]+% a round trip/.test(t) || !/When NIFTYBEES was above its 200-day average/.test(t)) fail('the signal lab misses its caveats');
      const tabs = () => page.evaluate(() => ({ sel: [...document.querySelectorAll('[data-section="sg-signals"] button[role="tab"]')].filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.getAttribute('data-h')), stops: [...document.querySelectorAll('[data-section="sg-signals"] button[role="tab"]')].filter((b) => b.tabIndex === 0).map((b) => b.getAttribute('data-h')),
        focus: document.activeElement && document.activeElement.getAttribute('data-h'), hash: location.hash, panel: document.querySelectorAll('[data-section="sg-signals"] [role="tabpanel"]').length, controls: [...document.querySelectorAll('[data-section="sg-signals"] button[role="tab"]')].every((b) => !!document.getElementById(b.getAttribute('aria-controls'))) }));
      let a = await tabs();
      if (JSON.stringify(a.sel) !== '["20"]' || JSON.stringify(a.stops) !== '["20"]' || a.panel !== 1 || !a.controls) fail(`the horizon tabs are not ARIA tabs with 20 chosen: ${JSON.stringify(a)}`);
      if (width === 1440) {
        const before = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/api\//.test(r.name)).length), hist = await page.evaluate(() => history.length);
        await page.focus('[data-section="sg-signals"] button[role="tab"][data-h="20"]'); await page.keyboard.press('ArrowRight'); a = await tabs();
        if (a.sel[0] !== '60' || a.focus !== '60' || a.hash !== '#strategy?h=60') fail(`ArrowRight did not choose 60 days in the address: ${JSON.stringify(a)}`);
        await page.keyboard.press('Home'); a = await tabs(); if (a.sel[0] !== '5' || a.hash !== '#strategy?h=5') fail(`Home did not choose 5 days: ${JSON.stringify(a)}`);
        await page.keyboard.press('End'); a = await tabs(); if (a.sel[0] !== '60') fail('End did not choose the last horizon');
        await page.click('[data-section="sg-signals"] button[role="tab"][data-h="20"]'); a = await tabs(); if (a.sel[0] !== '20' || a.hash !== '#strategy?h=20') fail(`a click did not choose 20 days: ${JSON.stringify(a)}`);
        if ((await page.evaluate(() => history.length)) !== hist) fail('choosing a horizon added to the history');
        if ((await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/api\//.test(r.name)).length)) !== before) fail('choosing a horizon sent a request');
        const rows60 = await page.evaluate(() => [...document.querySelectorAll('[data-section="sg-signals"] tbody tr')].length);
        if (rows60 < 5) fail('the signal table has too few rows');
      }
      const verdicts = await page.evaluate(() => [...document.querySelectorAll('[data-section="sg-signals"] td.sg-verdict')].map((e) => ({ word: e.getAttribute('data-verdict'), color: getComputedStyle(e).color, text: e.innerText.trim() })));
      if (!verdicts.length) fail('no signal verdict is drawn');
      verdicts.forEach((v) => { if (v.word === 'Failed' && (v.color === colors.profit || v.color !== colors.loss)) fail(`a Failed signal is not in the loss colour: ${JSON.stringify(v)}`); if (v.word === 'Passed' && v.color !== colors.profit) fail('a Passed signal is not in the profit colour'); });
      if (!verdicts.some((v) => v.word === 'Failed') || !verdicts.some((v) => v.word === 'Passed')) fail('the signal fixture does not show both a Passed and a Failed signal');
    }
    if (['screen', 'screen-quality', 'tools-failed', 'tools-running', 'full'].includes(st.name)) {
      const t = await sec('sg-screen');
      if (!/eligible of \d+ scored/.test(t) || !/Score \(the engine's ranking\)/i.test(t)) fail('the factor screen misses its line or its caveats');
      if (['screen-quality', 'full'].includes(st.name) && (!/bank or finance/.test(t) || !/Quality and value use today's figures/.test(t) || !/Return on equity/i.test(t))) fail('the quality screen misses its overlay words');
      const links = await page.evaluate(() => [...document.querySelectorAll('[data-section="sg-screen"] a.sg-sym')].map((a) => a.getAttribute('href')));
      if (!links.length || links.some((h) => !/^#research\?stock=SAMPLE-[A-T]$/.test(h))) fail(`the screen's symbols do not link to the research stock drawer only: ${JSON.stringify(links)}`);
      if (await page.evaluate(() => !!document.querySelector('[data-section="sg-screen"] img'))) fail("markup in a company name became a real element");
    }
    if (['deals-backtest', 'deals-one', 'tools-failed', 'tools-running', 'full'].includes(st.name)) {
      const t = await sec('sg-deals');
      if (!/Buys, after charges/i.test(t) || !/Sells: the stock against the index afterwards \(right when it lagged\)/i.test(t) || !/charges 55 bps a round trip/.test(t) || /histogram/i.test(t)) fail('the deals backtest misses its labels');
      const rows = () => page.evaluate(() => [...document.querySelectorAll('[data-section="sg-deals"] tr[data-row]')].length);
      if (['deals-backtest', 'full'].includes(st.name)) {
        if ((await rows()) !== 20 || !(await page.locator('[data-section="sg-deals"] button[data-more="deals"]').count())) fail(`the deals backtest does not start with twenty deals and "Show 20 more" (${await rows()})`);
        if (width === 1440) {
          await page.click('[data-section="sg-deals"] details[data-fold="deals-outcomes"] > summary');   // the deals are in a closed block: open it first
          await page.click('[data-section="sg-deals"] button[data-more="deals"]');
          if ((await rows()) !== 26) fail('"Show 20 more" did not show the rest of the deals');
          const f = await page.evaluate(() => { const a = document.activeElement; const tr = a && a.closest ? a.closest('tr[data-row]') : null; return tr ? tr.getAttribute('data-row') : null; });
          if (f !== '20') fail(`"Show 20 more" did not move focus to the first new row (row ${f})`);
          if (await page.locator('[data-section="sg-deals"] button[data-more]').count()) fail('"Show 20 more" stays after every deal is shown');
        }
      }
      if (await page.evaluate(() => !!document.querySelector('[data-section="sg-deals"] i'))) fail('markup in a deal text became a real element');
    }
    if (st.name === 'deals-unpriced' && !/No priced deals for Sample Investor One in that window\./.test(await sec('sg-deals'))) fail('the unpriced deals backtest does not say so');
    if (st.name === 'tools-failed') {
      const jobs = await page.evaluate(() => [...document.querySelectorAll('.sg-job[data-kind="failed"]')].map((e) => e.innerText));
      if (jobs.length !== 2 || !jobs.some((j) => /ValueError: not enough benchmark history/.test(j)) || !jobs.some((j) => /RuntimeError: the deal source did not answer/.test(j))) fail(`the failed runs are not lines under their kept results: ${JSON.stringify(jobs)}`);
      if (await page.evaluate(() => !!document.querySelector('.sg-job b'))) fail('markup in a failed run became a real element');
    }
    if (st.name === 'tools-running') {
      const j = await page.evaluate(() => { const e = document.querySelector('[data-section="sg-signals"] .sg-job'); return e ? { kind: e.getAttribute('data-kind'), text: e.innerText } : null; });
      if (!j || j.kind !== 'running' || !/^The result below is from the run at 09:00 IST; a new run started 09:05 IST: no progress line yet\.$/.test(j.text)) fail(`the signal lab in progress is not a line under the kept result: ${JSON.stringify(j)}`);
    }
  }
  if (st.name === 'empty' && !/The forward test has not started/.test(flat)) fail('the empty state does not say the forward test has not started');
  if (st.name === 'live') {
    if (!/Friction gate clear/.test(flat) || !/Prediction model/.test(flat) || !/Could not be read: JSONDecodeError/.test(flat)) fail('the live state misses the gate sentence, the model account or the unreadable account');
    if (await page.locator('.chart-box canvas').count() < 1) fail('the paper account chart did not draw');
    if (width === 1440) {   // choosing the model account changes the chart and the address, sends nothing, and Refresh reads the paper accounts once
      const hits = st.answers.__hits, before = hits.paper;
      // the tabs are ARIA tabs: the chosen one is the only tab stop, Left/Right/Home/End move the choice and the focus
      const tabs = () => page.evaluate(() => ({ sel: [...document.querySelectorAll('button[role="tab"]')].filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.getAttribute('data-acct')),
        stops: [...document.querySelectorAll('button[role="tab"]')].filter((b) => b.tabIndex === 0).map((b) => b.getAttribute('data-acct')), focus: document.activeElement && document.activeElement.getAttribute('data-acct'),
        controls: [...document.querySelectorAll('button[role="tab"]')].map((b) => !!document.getElementById(b.getAttribute('aria-controls'))), panel: document.querySelectorAll('[role="tabpanel"]').length, list: document.querySelectorAll('[role="tablist"]').length }));
      let t = await tabs();
      if (JSON.stringify(t.sel) !== '["forward"]' || JSON.stringify(t.stops) !== '["forward"]' || t.panel !== 1 || t.list !== 1 || t.controls.some((c) => !c)) fail(`the tabs are not ARIA tabs: ${JSON.stringify(t)}`);
      await page.focus('button[role="tab"][data-acct="forward"]'); await page.keyboard.press('ArrowRight'); t = await tabs();
      if (t.sel[0] !== 'model' || t.focus !== 'model' || t.stops[0] !== 'model') fail(`ArrowRight did not move the choice and the focus to the model account: ${JSON.stringify(t)}`);
      await page.keyboard.press('ArrowRight'); t = await tabs(); if (t.sel[0] !== 'forward' || t.focus !== 'forward') fail(`ArrowRight did not wrap to the first account: ${JSON.stringify(t)}`);
      await page.keyboard.press('End'); t = await tabs(); if (t.sel[0] !== 'model' || t.focus !== 'model') fail(`End did not go to the last account: ${JSON.stringify(t)}`);
      await page.keyboard.press('Home'); t = await tabs(); if (t.sel[0] !== 'forward' || t.focus !== 'forward') fail(`Home did not go to the first account: ${JSON.stringify(t)}`);
      await page.keyboard.press('ArrowLeft'); t = await tabs(); if (t.sel[0] !== 'model') fail(`ArrowLeft did not wrap to the last account: ${JSON.stringify(t)}`);
      if (hits.paper !== before) fail('moving between the tabs sent a request');
      await page.click('button[role="tab"][data-acct="model"]');
      if ((await page.evaluate(() => location.hash)) !== '#strategy?acct=model') fail(`choosing an account left the address at ${await page.evaluate(() => location.hash)}`);
      if (!/Prediction model: value in rupees/.test(await page.evaluate(() => document.querySelector('[data-section="sg-paper"]').innerText + document.querySelector('.chart-box').getAttribute('aria-label')))) fail('the chart did not change to the model account');
      if (hits.paper !== before) fail('choosing an account sent a request');
      await page.locator('details[data-fold="holdings"] > summary').first().focus(); await page.keyboard.press('Enter');   // opened: it must stay open across the repaint that Refresh causes
      const [resp] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === '/api/paper-accounts', { timeout: 5000 }).catch(() => null), page.click('button[data-action="refresh-paper"]')]);
      if (!resp || hits.paper !== before + 1) fail('Refresh did not read the paper accounts exactly once');
      await page.waitForFunction(() => { const b = document.querySelector('button[data-action="refresh-paper"]'); return b && !b.disabled; }, null, { timeout: 5000 }).catch(() => fail('Refresh stayed off after the answer'));
      if (!(await page.evaluate(() => { const d = document.querySelector('details[data-fold="holdings"]'); return !!d && d.open; }))) fail('the holdings block closed itself when the accounts were read again');
    }
  }
  if (st.name === 'hostile') {
    if (await page.locator('#page img').count()) fail("markup in the engine's error text became a real element (an img)");
    if (!flat.includes('<img src=x onerror=alert(1)>')) fail('the hostile error text is not shown as plain text');
  }
  if (st.name === 'failing') {
    if (!/Could not load this\. Try again\./.test(text) || !(await page.locator('button[data-retry="sg-paper"]').count())) fail('the failing paper section lacks its message or retry button');
    if (/the forward folder could not be read/.test(text)) fail("the engine's error text reached the page");
  }
  if (st.name === 'refreshfailed') {
    await page.click('button[data-action="refresh-paper"]');
    await page.waitForSelector('[data-section="sg-paper"] [data-stale="true"]', { timeout: 5000 }).catch(() => fail('the failed refresh never drew the stale accounts'));
    const t = await page.evaluate(() => document.querySelector('[data-section="sg-paper"]').innerText.replace(/\s+/g, ' '));
    if (!/From the read at [^.]*IST; the refresh failed\./.test(t) || !/Forward test/.test(t) || !/Prediction model/.test(t)) fail('the failed refresh does not keep the earlier figures with their time');
    const b = await page.evaluate(() => [...document.querySelectorAll('[data-section="sg-paper"] [data-retry]')].map((e) => e.textContent.trim())); if (b.length !== 1) fail(`expected one retry button, got ${JSON.stringify(b)}`);
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); });
  }
  if (SHOTS && shot7(st.name, width)) {
    fs.mkdirSync(SHOTS_DIR7, { recursive: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(SHOTS_DIR7, `strategy-${st.name}-${width}.jpg`), fullPage: true, type: 'jpeg', quality: QUALITY7 });
  }
}
// the pictures: the full page at four widths, and the other main states at 1440
const SHOT_STATES7 = ['all-empty', 'tripped', 'backtest-running', 'old', 'failing', 'refreshfailed', 'address', 'signal', 'deals-backtest', 'backtest-failed-luck', 'tools-failed', 'hostile'];
const shot7 = (name, width) => (name === 'full' ? [1440, 1024, 768, 480].includes(width) : width === 1440 && SHOT_STATES7.includes(name));

async function runStage7(browser, base, problems, shots) {
  for (const [name, stateKey, paperKey, wide, allow, src, hash] of STAGE7_STATES) {
    for (const size of name === 'full' ? [...SIZES, [480, 800]] : wide ? SIZES : [SIZES[0]]) {
      const st = { name, answers: strategyAnswers(name, stateKey, paperKey, src), allow, shoot: () => false, clock: null, wide, hash };
      await checkOne(browser, base, 'strategy', size, problems, shots, st);
    }
  }
}

// ===================== Replay (stage 8a): an open replay and an ended replay, fed from the engine-built fixture =================================================
// The plain run opens a replay and an ended replay at 1440, 1024 and 768 px from tests/fixtures/next/replay-trial.json. Every /replay/api/ GET is answered by this tool (page.route), a GET with no
// fixture fails the run, and every POST fails the run and is aborted; the sample dashboard answers only the shell's own /api/ reads. Besides the checks every page gets (sideways scroll, contrast,
// Tab, outlines, touch targets), a table cell whose text is wrapped to fewer than 3 characters on a line fails, and so does a table that scrolls inside its box with no cue.
const REPLAY_FIX = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'replay-trial.json'), 'utf8'));
const REPLAY_TOOLS_FIX = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'replay-tools.json'), 'utf8'));
function replayHandler(answers) {
  return (origin, fail) => (route) => {
    const r = route.request(), u = new URL(r.url());
    if (u.origin !== origin) { fail(`blocked request to another host ${r.method()} ${r.url()}`); return route.abort(); }
    if (r.method() !== 'GET') { fail(`blocked ${r.method()} ${u.pathname}`); return route.abort(); }
    if (!u.pathname.startsWith('/replay/api/')) return route.continue();
    const a = answers[u.pathname];
    if (a === undefined) { fail(`no fixture for GET ${u.pathname}${u.search}`); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no fixture"}' }); }
    const v = typeof a === 'function' ? a(u) : a;
    if (v && v.__error) return route.fulfill({ status: v.__error.status, contentType: 'application/json', body: JSON.stringify({ error: v.__error.message }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
  };
}
// The tools states: the same GET answers, plus the one POST a person can make there, the tool's (answered with the fixture's job), and the job route. Any other POST still fails the run.
// `state.ran` is set by the POST, after which the stored results are answered; `state.posts` records every body that was sent.
function replayToolsHandler(answers, state) {
  const base = replayHandler(answers), tl = REPLAY_TOOLS_FIX();
  return (origin, fail) => {
    const inner = base(origin, fail);
    return (route) => {
      const r = route.request(), u = new URL(r.url());
      if (r.method() === 'POST' && u.origin === origin && /^\/replay\/api\/trial\/[a-z0-9-]+\/tool$/.test(u.pathname)) {
        state.posts.push(JSON.parse(r.postData() || '{}')); state.ran = true;
        return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify(tl.tool_job) });
      }
      return inner(route);
    };
  };
}
// The Ask Claude state: the same GET answers, plus the one POST of the ask (answered with the fixture's answer; the replay is then read with that answer in its list). `state.posts` records every body sent;
// any other POST still fails the run.
function replayAskHandler(answers, state) {
  const base = replayHandler(answers), tl = REPLAY_TOOLS_FIX();
  return (origin, fail) => {
    const inner = base(origin, fail);
    return (route) => {
      const r = route.request(), u = new URL(r.url());
      if (r.method() === 'POST' && u.origin === origin && /^\/replay\/api\/trial\/[a-z0-9-]+\/ask$/.test(u.pathname)) {
        state.posts.push(JSON.parse(r.postData() || '{}')); state.asked = true;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(Object.assign({}, tl.ask_answer, { date: state.day })) });
      }
      return inner(route);
    };
  };
}
// Runs in the browser through Playwright: type a stock, press Ask, read the confirmation, Escape (nothing sent), press again, Yes (one send), and the answer on top.
async function askPrepare(page, fail, state) {
  const sec = '[data-section="rp-claude"]', wait = (sel, what) => page.waitForSelector(sel, { timeout: 8000 }).catch(() => fail(`${what} did not appear`));
  await page.fill(`${sec} input[data-field="asktick"]`, 'sample-a');
  await page.press(`${sec} input[data-field="asktick"]`, 'Enter'); await page.waitForTimeout(150);
  if (await page.locator('dialog[open]').count() || state.posts.length) fail('Enter in the Ask box opened a confirmation or sent an ask');
  await page.click(`${sec} button[data-action="ask"]`); await wait('dialog[open]', 'the Ask confirmation');
  const dlg = await page.locator('dialog[open]').innerText();
  for (const want of ['Paid call', 'may use hindsight', 'Share sent', 'SAMPLE-A', 'Ask Claude (paid call)', 'Replay date']) if (!dlg.includes(want)) fail(`the Ask confirmation lacks "${want}": ${dlg.slice(0, 200)}`);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  if (state.posts.length) fail('Escape sent an ask');
  await page.click(`${sec} button[data-action="ask"]`); await wait('dialog[open]', 'the Ask confirmation (second press)');
  await page.fill(`${sec} input[data-field="asktick"]`, 'SAMPLE-D').catch(() => {});   // (a stock typed behind the box changes nothing: the box is modal, so this may not be possible)
  await page.click('dialog[open] .dialog-confirm'); await wait(`${sec} .rp-ans`, 'the answer'); await page.waitForTimeout(250);
}
// Runs in the browser through Playwright: a look-up with news, a position size, a trade cost and (on an open replay) a tool run, each answered from the fixture.
async function toolsPrepare(page, fail, open) {
  const sec = (id) => `[data-section="${id}"]`, wait = (sel, what) => page.waitForSelector(sel, { timeout: 8000 }).catch(() => fail(`${what} did not appear`));
  await page.fill(`${sec('rp-lookup')} input[data-field="lookup"]`, 'SAMPLE-A'); await page.click(`${sec('rp-lookup')} button[data-action="lookup"]`);
  await wait(`${sec('rp-lookup')} .rp-lk`, 'the look-up result'); await wait(`${sec('rp-lookup')} [data-deals] table`, 'the stock\'s deals');
  await page.click(`${sec('rp-lookup')} button[data-action="news"]`); await wait(`${sec('rp-lookup')} .rp-ann`, 'the announcements');
  await page.fill(`${sec('rp-size')} input[data-field="sizeticker"]`, 'SAMPLE-B'); await page.click(`${sec('rp-size')} button[data-action="size"]`); await wait(`${sec('rp-size')} .rp-kv`, 'the position size');
  await page.click(`${sec('rp-cost')} button[data-action="cost"]`); await wait(`${sec('rp-cost')} table`, 'the trade cost');
  if (open) { await page.click(`${sec('rp-tools')} button[data-action="runsignal"]`); await wait(`${sec('rp-tools')} pre.rp-pre`, 'the tool result'); }
  await page.waitForTimeout(200);
}

// Runs inside the page: a table cell (td or th) whose text has more than one line, one of them under 3 characters, in a cell with at least 6 characters in all.
function narrowCellLines() {
  const out = [];
  document.querySelectorAll('#page td, #page th').forEach((c) => {
    const text = c.textContent.replace(/\s+/g, ' ').trim();
    if (text.length < 6 || c.getClientRects().length === 0) return;
    const lines = new Map(), walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      for (let k = 0; k < n.data.length; k++) {
        if (/\s/.test(n.data[k])) continue;
        const rg = document.createRange(); rg.setStart(n, k); rg.setEnd(n, k + 1);
        const rc = rg.getClientRects()[0]; if (!rc) continue;
        const key = Math.round(rc.top); lines.set(key, (lines.get(key) || '') + n.data[k]);
      }
    }
    if (lines.size > 1) [...lines.values()].forEach((t) => { if (t.length < 3) out.push(`"${text.slice(0, 40)}" wraps to a line of "${t}"`); });
  });
  return out;
}
async function replay8Checks(page, st, width, fail) {
  if (st.stage8) { if (st.after) await st.after(page, fail); return stage8Checks(page, st, width, fail); }
  if (st.interact) await st.interact(page, fail);   // (after the badge check has left the page and come back: that draws the page afresh)
  const text = await page.evaluate(() => document.body.innerText), isOpen = st.name === 'open' || st.name === 'tools-open' || st.name === 'ask-open';
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /Paper trading only/, /\dNot available/, /Not available\w/]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(text)) fail('the page text still says "Loading…"');
  (await page.evaluate(tablesWithoutCue)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
  (await page.evaluate(narrowCellLines)).slice(0, 8).forEach((t) => fail(`a table cell is wrapped to a sliver: ${t}`));
  const sections = await page.evaluate(() => [...document.querySelectorAll('#page [data-section]')].map((e) => [e.getAttribute('data-section'), e.getAttribute('data-state')]));
  const names = sections.map((x) => x[0]);
  for (const want of ['rp-head', 'rp-tiles', 'rp-race', 'rp-summary']) if (!names.includes(want)) fail(`the open replay has no ${want} section`);
  if (!isOpen) for (const want of ['rp-score', 'rp-next', 'rp-followed']) if (!names.includes(want)) fail(`the ended replay has no ${want} section`);
  for (const want of ['rp-you', 'rp-order', 'rp-deals', 'rp-picks', 'rp-tools', 'rp-lookup', 'rp-size', 'rp-cost', 'rp-claude']) if (!names.includes(want)) fail(`the open replay has no ${want} section`);
  for (const id of ['rp-you', 'rp-order', 'rp-deals', 'rp-picks', 'rp-tools', 'rp-lookup', 'rp-size', 'rp-cost', 'rp-claude']) if (await page.locator(`[data-section="${id}"]`).filter({ hasText: 'Not on this page yet' }).count()) fail(`${id} still says "Not on this page yet"`);
  if (!text.includes('Claude was trained on data after most replay dates, so an answer here may use hindsight. Its replay record is shown for interest only and is never a reason to trust it with real money.')) fail('the hindsight warning is missing from the replay page');
  if (/What this means/i.test(await page.locator('[data-section="rp-tools"], [data-section="rp-lookup"], [data-section="rp-size"], [data-section="rp-cost"]').allInnerTexts().then((a) => a.join(' ')))) fail('a browser-made "What this means" reading is on the page');
  if (st.ask) {
    if (JSON.stringify(st.ask.posts) !== JSON.stringify([{ ticker: 'SAMPLE-A' }])) fail(`the ask was not exactly one send of SAMPLE-A: ${JSON.stringify(st.ask.posts)}`);
    const claude = await page.locator('[data-section="rp-claude"]').textContent();
    if (!/Asks sent from this page since it was opened: 1/.test(claude)) fail('the Ask section does not count the ask');
    if (!claude.includes('may include hindsight') || !claude.includes('Blind-ticker test (')) fail('the Ask section lacks the hindsight words or the blind-ticker line');
    if (await page.locator('dialog[open]').count()) fail('a confirmation is still open after the ask');
    if (await page.locator('[data-section="rp-claude"] button[data-action="ask"][disabled]').count()) fail('the Ask button is off after the answer');
  }
  const toolBtns = await page.locator('button[data-action="runsignal"], button[data-action="runfactor"]').count();
  if (isOpen && toolBtns !== 2) fail(`the open replay shows ${toolBtns} tool buttons, not 2`);
  if (!isOpen && toolBtns !== 0) fail('the ended replay still shows tool buttons');
  if (st.tools) {
    const sel = (css) => page.locator(css).count();
    if ((await sel('[data-section="rp-lookup"] .rp-lk')) !== 1 || (await sel('[data-section="rp-lookup"] .rp-ann li')) !== 3 || (await sel('[data-section="rp-size"] .rp-kv')) !== 1 || (await sel('[data-section="rp-cost"] table')) !== 1) fail('a look-up, its news, a size or a cost result is missing');
    const links = await page.locator('[data-section="rp-lookup"] .rp-ann a').evaluateAll((a) => a.map((x) => [x.getAttribute('href'), x.getAttribute('rel')]));
    if (links.length !== 1 || links[0][0] !== 'https://example.invalid/files/a1.pdf' || links[0][1] !== 'noopener noreferrer') fail(`announcement links are not exactly the one safe file: ${JSON.stringify(links)}`);
    if (isOpen) {
      if ((await sel('[data-section="rp-tools"] pre.rp-pre')) !== 2) fail('the open replay shows no result for each tool after a run');
      if (JSON.stringify(st.tools.posts) !== JSON.stringify([{ kind: 'signal_lab', years: 3 }])) fail(`the tool request was not exactly one signal lab of 3 years: ${JSON.stringify(st.tools.posts)}`);
      if ((await sel('button[data-action="usesize"]')) !== 1 || (await sel('button[data-action="usecost"]')) !== 1) fail('Use on order is missing from the size or cost result of an open replay');
    } else if ((await sel('button[data-action="usesize"]')) !== 0 || (await sel('button[data-action="usecost"]')) !== 0 || st.tools.posts.length) fail('the ended replay offers Use on order or sent a tool request');
  }
  const placeBtns = await page.locator('button[data-action="place"]').count(), sellBtns = await page.locator('button[data-sell-all]').count();
  if (isOpen && (placeBtns !== 1 || !/Place practice order/i.test(text))) fail('the open replay has no "Place practice order" button');
  if (isOpen && sellBtns < 1) fail('the open replay shows no "Sell all…" for a holding');
  if (!isOpen && (placeBtns !== 0 || sellBtns !== 0 || (await page.locator('[data-section="rp-order"] input').count()) !== 0)) fail('the ended replay still shows an order control');
  if (/\bBuy\b\s*\n?\s*\bExecute\b|\bExecute\b/.test(text)) fail('wording that could be mistaken for a real order: "Execute"');
  const stepBtns = await page.locator('button[data-step]').count();
  if (isOpen && stepBtns !== 3) fail(`the open replay shows ${stepBtns} step buttons, not 3`);
  if (!isOpen && stepBtns !== 0) fail('the ended replay still shows step buttons');
  const store = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (store.local.some((k) => k !== 'liveSeen') || store.session.length || store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(store)}`);
}
async function runReplay8(browser, base, problems, shots) {
  const fx = REPLAY_FIX();
  for (const [name, key] of [['open', 'stepped'], ['ended', 'ended'], ['ended-long', 'ended_long']]) {
    const snap = fx[key], slug = snap.trial.slug;
    const answers = { [`/replay/api/trial/${slug}`]: snap, [`/replay/api/trial/${slug}/deals-summary`]: fx.followed, [`/replay/api/trial/${slug}/deals`]: fx.deals, [`/replay/api/trial/${slug}/tools`]: {} };
    const st = { name, answers, allow: [], shoot: () => false, clock: null, hash: `replay?r=${slug}`, handler: replayHandler(answers) };
    for (const size of SIZES) await checkOne(browser, base, 'replay', size, problems, shots, st);
  }
  const tl = REPLAY_TOOLS_FIX();
  // the Ask state: an open replay, one confirmed ask of SAMPLE-A, the replay read again with the answer in it
  for (const size of SIZES) {
    const snap = fx.stepped, slug = snap.trial.slug, state = { asked: false, posts: [], day: snap.trial.clock };
    const after = JSON.parse(JSON.stringify(snap)); after.claude = after.claude.concat([Object.assign({}, tl.ask_answer, { date: snap.trial.clock })]); after.claude_presses += 1;
    const answers = { [`/replay/api/trial/${slug}`]: () => (state.asked ? after : snap), [`/replay/api/trial/${slug}/deals-summary`]: fx.followed, [`/replay/api/trial/${slug}/deals`]: fx.deals, [`/replay/api/trial/${slug}/tools`]: {} };
    const st = { name: 'ask-open', answers, allow: [], shoot: () => false, clock: null, hash: `replay?r=${slug}`, handler: replayAskHandler(answers, state), ask: state, interact: (page, fail) => askPrepare(page, fail, state) };
    await checkOne(browser, base, 'replay', size, problems, shots, st);
  }
  // the tools states: an open replay and an ended one, with a look-up (and its news), a position size, a trade cost and, on the open one, a tool run
  for (const [name, key] of [['tools-open', 'stepped'], ['tools-ended', 'ended']]) {
    const snap = fx[key], slug = snap.trial.slug;
    for (const size of SIZES) {
      const state = { ran: false, posts: [] };
      const answers = {
        [`/replay/api/trial/${slug}`]: snap, [`/replay/api/trial/${slug}/deals-summary`]: fx.followed, [`/replay/api/trial/${slug}/deals`]: (u) => (u.searchParams.get('ticker') ? tl.deals_stock : fx.deals),
        [`/replay/api/trial/${slug}/tools`]: () => (state.ran ? tl.tools : tl.tools_none), [`/replay/api/trial/${slug}/lookup`]: tl.lookup, [`/replay/api/trial/${slug}/news`]: tl.news,
        [`/replay/api/trial/${slug}/size`]: tl.size, [`/replay/api/trial/${slug}/cost`]: tl.cost, [`/replay/api/job/${tl.tool_job.id}`]: tl.tool_done_signal };
      const st = { name, answers, allow: [], shoot: () => false, clock: null, hash: `replay?r=${slug}`, handler: replayToolsHandler(answers, state), tools: state, interact: (page, fail) => toolsPrepare(page, fail, name === 'tools-open') };
      await checkOne(browser, base, 'replay', size, problems, shots, st);
    }
  }
}

// ===================== Replay (stage 8a): --stage8, every Replay state at 1440, 1024 and 768 px from the engine-built fixtures ==========================================================
// Every GET the page makes is answered by this tool (page.route) from tests/fixtures/next/replay-home.json, replay-trial.json, replay-tools.json and the overview fixture's state; a GET with no
// fixture fails the run, so does any request to another origin. A POST is answered only when the state lists it (the Start of a replay, a step, an order, Sell all, auto-sell, End, a tool, an Ask):
// the answer comes from the fixtures, the body is recorded, and the state says exactly which POSTs it expects. Any other POST fails the run and is aborted. The Stop button is never pressed.
// Besides the checks every page gets (sideways scroll, contrast, Tab, outlines, touch targets, duplicate ids) each state checks: no "Loading…" left, no NaN/undefined/null, no table cell wrapped to a
// sliver, a scroll cue on a table wider than its box, the Replay badge beside the engine's own mode badge, the Stop button, nothing in browser storage, and the request log (see r8Verify).
// With --shots the pictures go ONLY to docs/design/rebuild/stage8 (replay-<state>-<width>.jpg); the other stages' folders are never opened for writing (see shotsPlan).
const HOME_FIX = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'replay-home.json'), 'utf8'));
const R8_READ = /^\/replay\/api\/(?:meta|trials|job\/[1-9][0-9]{0,8}|trial\/[a-z0-9-]{1,40}(?:\/(?:lookup|news|deals|deals-summary|size|cost|tools))?)$/;   // the page's own read list (services/api-client.js)
const R8_SHELL_READS = ['/api/state', '/api/approvals', '/api/freshness', '/api/search'];
const R8_HOSTILE_NAME = '<img src=x onerror=alert(1)>';
// A copy of a fixture answer for the PICTURES: the engine fixtures keep one hostile replay name and one hostile Claude summary on purpose (the plain run and the harness test them); a picture shows the plain sample names.
function r8Clean(obj, name, slug) {
  return JSON.parse(JSON.stringify(obj).split(R8_HOSTILE_NAME + ' ').join('').split('img-src-x-onerror-alert-1').join(slug).split(R8_HOSTILE_NAME).join(name));
}
const R8_NOW = '2026-12-15T05:00:00+00:00';
function r8State(over) {
  const s = FX('overview-live').state;
  return Object.assign(s, { now: R8_NOW, halt: null, running_jobs: [] }, over || {});
}
const r8Json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) });
function r8Gate() { let go; const wait = new Promise((r) => { go = r; }); return { wait, go }; }
function r8Handler(st) {
  return (origin, fail) => async (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname;
    if (u.origin !== origin) { fail(`blocked request to another host ${r.method()} ${r.url()}`); return route.abort(); }
    const api = p.startsWith('/api/') || p.startsWith('/replay/api/');
    if (!api) { if (r.method() !== 'GET') { fail(`blocked ${r.method()} ${p}`); return route.abort(); } return route.continue(); }
    let body = null;
    if (r.method() === 'POST') { try { body = JSON.parse(r.postData() || '{}'); } catch (e) { body = { unreadable: r.postData() }; } }
    st.log.push({ method: r.method(), path: p, search: u.search, body });
    if (r.method() === 'POST') {
      const h = (st.postAnswers || []).find((x) => x.re.test(p));
      if (!h) { fail(`blocked POST ${p} ${JSON.stringify(body)}`); return route.abort(); }
      return h.answer(route, body, u);
    }
    if (r.method() !== 'GET') { fail(`blocked ${r.method()} ${p}`); return route.abort(); }
    const a = st.answers[p];
    if (a === undefined) { fail(`no fixture for GET ${p}${u.search}`); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no fixture"}' }); }
    const v = typeof a === 'function' ? a(u) : a;
    if (v && v.__error) return r8Json(route, v.__error.status, { error: v.__error.message });
    return r8Json(route, 200, v);
  };
}
// The GET answers of one replay (or of the home when `snap` is null). `st.snap` may be changed by a flow (a step moves the day, an ask adds an answer).
function r8Answers(st, o) {
  const fx = REPLAY_FIX(), tl = REPLAY_TOOLS_FIX(), hm = HOME_FIX();
  const A = { ...overviewAnswers('live'), '/api/state': () => r8State(st.stateOver),   // (the shell's own reads, and the Overview's for the badge check, which leaves the page and comes back)
    '/api/search': () => [{ symbol: 'SAMPLE-A', name: 'Sample Company A' }, { symbol: 'SAMPLE-B', name: 'Sample Company B' }],
    '/replay/api/meta': o.meta || hm.meta_ready, '/replay/api/trials': () => (o.trials ? o.trials : hm.trials) };
  if (st.snap) {
    const slug = st.snap.trial.slug;
    Object.assign(A, { [`/replay/api/trial/${slug}`]: () => st.snap, [`/replay/api/trial/${slug}/deals-summary`]: o.followed || fx.followed,
      [`/replay/api/trial/${slug}/deals`]: (u) => (u.searchParams.get('ticker') ? tl.deals_stock : fx.deals), [`/replay/api/trial/${slug}/tools`]: () => (st.toolsRan ? tl.tools : tl.tools_none),
      [`/replay/api/trial/${slug}/lookup`]: () => (o.tools ? tl.lookup : fx.lookup_price), [`/replay/api/trial/${slug}/news`]: tl.news, [`/replay/api/trial/${slug}/size`]: tl.size, [`/replay/api/trial/${slug}/cost`]: tl.cost });
  }
  Object.assign(A, o.extra || {});
  return A;
}
const r8Wait = (page, fail, sel, what, ms) => page.waitForSelector(sel, { timeout: ms || 8000 }).then(() => true).catch(() => { fail(`${what} did not appear`); return false; });
const r8Post = (st, re, answer) => { st.postAnswers.push({ re, answer }); };
const R8_STEP = /^\/replay\/api\/trial\/[a-z0-9-]+\/step$/, R8_ORDER = /\/order$/, R8_AUTO = /\/auto-stop$/, R8_END = /\/end$/, R8_TOOL = /\/tool$/, R8_ASK = /\/ask$/, R8_START = /^\/replay\/api\/trials$/;
const R8_SEC = (id) => `[data-section="${id}"]`;
const R8_LATER_IDS = ['rp-you', 'rp-order', 'rp-deals', 'rp-picks', 'rp-tools', 'rp-lookup', 'rp-size', 'rp-cost', 'rp-claude'];
// While a job or a request holds the replay every control of the later sections must be visibly disabled, not only inert.
async function r8AllOff(page, fail, what) {
  const on = await page.evaluate((ids) => ids.flatMap((id) => [...document.querySelectorAll(`[data-section="${id}"] button:not([disabled]), [data-section="${id}"] input:not([disabled]), [data-section="${id}"] select:not([disabled]), [data-section="${id}"] textarea:not([disabled])`)].map((e) => id + ' ' + e.tagName.toLowerCase() + ' "' + (e.textContent || e.getAttribute('data-field') || '').trim().slice(0, 24) + '"')), R8_LATER_IDS);
  if (on.length) fail(`${what}: controls that look live while the page is held: ${on.slice(0, 6).join(', ')}`);
}

// Builds one state. `def.make(st, fixtures)` fills in st.snap, st.hash, st.kind and the flows (early: before the pictures and the generic checks; after: once they are done).
function r8Build(def, size) {
  const fx = REPLAY_FIX(), tl = REPLAY_TOOLS_FIX(), hm = HOME_FIX();
  const st = { name: def.name, stage8: true, kind: def.kind || 'open', answers: null, allow: def.allow || [], clock: null, log: [], postAnswers: [], expectPosts: [], expectAsk: 0, hash: 'replay', stopped: !!def.stopped, dialog: !!def.dialog,
    quality: QUALITY8, shoot: (w) => (def.shotWidths || []).includes(w), shotFile: (w) => path.join(SHOTS_DIR8, `replay-${def.name}-${w}.jpg`) };
  const o = def.make(st, { fx, tl, hm, size }) || {};
  st.answers = r8Answers(st, o);
  st.handler = r8Handler(st);
  const early = st.flow, after = st.afterFlow;
  st.early = async (page, fail) => {
    st.log.length = 0;   // the page was drawn afresh by the badge check: what counts is what happens from here
    if (early) await early(page, fail);
    await dismissToasts(page);
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); window.scrollTo(0, 0); });   // Tab starts from the top of the page again
  };
  st.after = after;
  return st;
}
// The request log: only the shell's own reads, the replay reads on the page's own list, and exactly the POSTs the state expects. Never more than one ask, and one only where the state is the confirmed Ask.
function r8Verify(st, fail) {
  const posts = st.log.filter((e) => e.method === 'POST');
  for (const e of st.log) {
    if (e.method === 'GET' && (R8_SHELL_READS.includes(e.path) || R8_READ.test(e.path))) continue;
    if (e.method === 'POST') continue;
    fail(`a request outside the allowed list: ${e.method} ${e.path}`);
  }
  const got = posts.map((e) => [e.path.replace(/^\/replay\/api\//, ''), e.body]);
  if (JSON.stringify(got) !== JSON.stringify(st.expectPosts)) fail(`the POSTs of this state were ${JSON.stringify(got)}, expected ${JSON.stringify(st.expectPosts)}`);
  const asks = posts.filter((e) => /\/ask$/.test(e.path)).length;
  if (asks !== st.expectAsk) fail(`${asks} ask POST(s) in a state that expects ${st.expectAsk}`);
  if (st.noJobRead && st.log.some((e) => /\/replay\/api\/job\//.test(e.path))) fail('a job was read after a refusal (a refused job is never followed)');
}

// Common checks of every stage 8 state (called from replay8Checks).
async function stage8Checks(page, st, width, fail) {
  const text = await page.evaluate(() => document.body.innerText);
  if (process.env.STAGE8_DUMP && width === 1440) fs.writeFileSync(path.join(process.env.STAGE8_DUMP, `${st.name}.txt`), text);   // (for the person writing the checks: what each state says)
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /Paper trading only/, /\dNot available/, /Not available\w/]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(text)) fail('the page text still says "Loading…"');
  (await page.evaluate(tablesWithoutCue)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
  (await page.evaluate(narrowCellLines)).slice(0, 8).forEach((t) => fail(`a table cell is wrapped to a sliver: ${t}`));
  if (!(await page.isVisible('#stop'))) fail('the Stop button is not visible');
  if (!(await page.textContent('#mode')).trim()) fail('the engine\'s mode badge is empty');
  if (await page.locator('form').count()) fail('a <form> is on the page');
  if (await page.locator('#page img, #page iframe, #page script').count()) fail('markup from engine text became an element');
  const store = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (store.local.some((k) => k !== 'liveSeen') || store.session.length || store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(store)}`);
  if (/\bExecute\b/.test(text)) fail('wording that could be mistaken for a real order: "Execute"');
  const names = await page.evaluate(() => [...document.querySelectorAll('#page [data-section]')].map((e) => e.getAttribute('data-section')));
  if (st.kind === 'open' || st.kind === 'ended') {
    for (const want of ['rp-head', 'rp-tiles', 'rp-race', 'rp-summary', 'rp-you', 'rp-order', 'rp-deals', 'rp-picks', 'rp-tools', 'rp-lookup', 'rp-size', 'rp-cost', 'rp-claude']) if (!names.includes(want)) fail(`the replay view has no ${want} section`);
    if (!text.includes('Claude was trained on data after most replay dates, so an answer here may use hindsight. Its replay record is shown for interest only and is never a reason to trust it with real money.')) fail('the hindsight warning is missing');
    if (st.kind === 'ended') {
      for (const want of ['rp-score', 'rp-next', 'rp-followed']) if (!names.includes(want)) fail(`the ended replay has no ${want} section`);
      const ctl = await page.locator('button[data-step], button[data-action="end"], button[data-action="place"], button[data-sell-all], button[data-action="autosell"], button[data-action="runsignal"], button[data-action="runfactor"], button[data-action="ask"]:not([disabled])').count();
      if (ctl) fail(`the ended replay still shows ${ctl} control(s) that change a replay`);
      if (await page.locator('[data-section="rp-order"] input').count()) fail('the ended replay still shows an order box');
    }
  }
  if (st.kind === 'home' && (await page.locator('button[data-action="start"]').count()) !== 1) fail('the home has no Start replay button');
  if (st.verify) await st.verify(page, fail, text);
  r8Verify(st, fail);
}
// The confirmation box itself: its rows, its two buttons, the Stop button beside them, Tab staying inside it; nothing is sent by looking at it.
async function r8DialogChecks(page, fail, st) {
  const d = page.locator('dialog[open]');
  if ((await d.count()) !== 1) { fail('expected exactly one open confirmation'); return; }
  const info = await page.evaluate(() => { const e = document.querySelector('dialog[open]'); const r = e.getBoundingClientRect(); return { sw: e.scrollWidth, cw: e.clientWidth, left: r.left, right: r.right, win: window.innerWidth, confirm: !!e.querySelector('.dialog-confirm'), cancel: !!e.querySelector('.dialog-cancel'), stop: !!e.querySelector('.dialog-stop'), disabled: e.querySelector('.dialog-confirm') ? e.querySelector('.dialog-confirm').disabled : null }; });
  if (!info.confirm || !info.cancel) fail('the confirmation lacks its Confirm or Cancel button');
  if (!info.stop) fail('the confirmation has no Stop button');
  if (info.sw > info.cw + 1 || info.left < 0 || info.right > info.win) fail(`the confirmation overflows (scroll ${info.sw}/${info.cw}, box ${Math.round(info.left)}..${Math.round(info.right)} of ${info.win})`);
  const seen = new Set();
  for (let k = 0; k < 12; k++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => { const a = document.activeElement; if (!a || a === document.body) return null; const cs = getComputedStyle(a); return { inside: !!a.closest('dialog[open]'), cls: a.className, ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== 'none' }; });
    if (!f) continue;
    if (!f.inside) fail(`Tab left the confirmation (on ${f.cls})`);
    if (!f.ring && !f.shadow) fail(`no visible focus outline inside the confirmation on ${f.cls}`);
    seen.add(String(f.cls).split(/\s+/).find((c) => /^dialog-/.test(c)) || f.cls);
  }
  for (const want of ['dialog-confirm', 'dialog-cancel', 'dialog-stop']) if (!seen.has(want) && !(want === 'dialog-confirm' && info.disabled)) fail(`Tab never reached ${want} in the confirmation`);
  return info;
}

// ---- the states ----
const R8_ALL = [1440, 1024, 768];
const r8Open = (st, snap) => { st.snap = snap; st.hash = `replay?r=${snap.trial.slug}`; };
const r8Fill = async (page, id, value) => { await page.fill(id, value); };
const R8_NEW = { name: 'Sample replay four', start: '2021-03-15', cash: '250000' };
async function r8FillNew(page) {
  await page.fill('#rp-n-name', R8_NEW.name); await page.fill('#rp-n-start', R8_NEW.start); await page.fill('#rp-n-cash', R8_NEW.cash);
  await page.waitForTimeout(150);
}
const R8_NEW_BODY = { name: R8_NEW.name, start: R8_NEW.start, cash: 250000, universe: 'NIFTYMIDCAP150', top: 10, dividends: 'reinvest' };   // (the form's own defaults for the rest)
async function r8TypeOrder(page, fail, qty) {
  const sec = R8_SEC('rp-order');
  await page.fill(`${sec} #rp-o-symbol`, 'SAMPLE-A');
  await page.waitForTimeout(700);   // the price under the box (350 ms) and the search (250 ms)
  await page.fill(`${sec} #rp-o-qty`, String(qty));
}
async function r8Place(page, fail) { await page.click(`${R8_SEC('rp-order')} button[data-action="place"]`); await r8Wait(page, fail, 'dialog[open]', 'the order confirmation'); }
const r8Cancel = async (page) => { await page.click('dialog[open] .dialog-cancel'); await page.waitForTimeout(250); };

function r8Defs() {
  const D = [];
  const def = (name, widths, shot, kind, make, extra) => D.push(Object.assign({ name, widths, shotWidths: shot, kind, make }, extra || {}));
  // ---------------- the home ----------------
  def('home-empty', R8_ALL, [1440], 'home', (st, f) => ({ trials: [] }));
  def('home-list', R8_ALL, [1440], 'home', (st, f) => ({ trials: r8Clean(f.hm.trials, 'Sample replay three', 'sample-replay-three') }));
  def('home-new-filled', R8_ALL, [1440], 'home', (st, f) => {
    st.flow = async (page, fail) => { await r8FillNew(page); };
    st.verify = async (page, fail) => { if ((await page.inputValue('#rp-n-name')) !== R8_NEW.name) fail('the typed name is not in the box'); };
    return { trials: r8Clean(f.hm.trials, 'Sample replay three', 'sample-replay-three') };
  });
  def('home-start-refused', R8_ALL, [1440], 'home', (st, f) => {   // the engine refuses the start (a step is running): the answer is a finished job with ok false; the page says so and never reads the job
    st.noJobRead = true;
    r8Post(st, R8_START, (route) => r8Json(route, 202, f.hm.create_refused));
    st.expectPosts = [['trials', R8_NEW_BODY]];
    st.flow = async (page, fail) => { await r8FillNew(page); await page.click('button[data-action="start"]'); await page.waitForFunction(() => /still running/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => fail('the refusal was not shown')); };
    st.verify = async (page, fail, text) => { if (!/A replay step is still running/.test(text)) fail('the engine\'s refusal words are not shown'); if (await page.locator('button[data-action="start"][disabled]').count()) fail('Start stays off after a refusal'); };
    return { trials: r8Clean(f.hm.trials, 'Sample replay three', 'sample-replay-three') };
  });
  def('home-start-unknown', R8_ALL, [1440], 'home', (st, f) => {   // the answer arrives but cannot be read: the page does not know whether it started, says so, reads the list again and never resends
    r8Post(st, R8_START, (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: 'not json' }));
    st.expectPosts = [['trials', R8_NEW_BODY]];
    st.flow = async (page, fail) => { await r8FillNew(page); await page.click('button[data-action="start"]'); await page.waitForFunction(() => /may have started/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => fail('the unknown-outcome words were not shown')); await page.waitForTimeout(300); };
    st.verify = async (page, fail, text) => { if (!/Look for it in the list before starting another/.test(text)) fail('the unknown-outcome line does not send the person to the list'); };
    return { trials: r8Clean(f.hm.trials, 'Sample replay three', 'sample-replay-three') };
  });
  def('home-start-ok', R8_ALL, [], 'any', (st, f) => {   // the start job is polled to done and the new replay opens
    const job = Object.assign({}, f.hm.create_done, { id: f.hm.create_job.id, started_at: f.hm.create_job.started_at });
    r8Post(st, R8_START, (route) => r8Json(route, 202, f.hm.create_job));
    const fresh = r8Clean(f.fx.fresh, 'Sample replay one', 'sample-replay-one');
    st.expectPosts = [['trials', R8_NEW_BODY]];
    st.flow = async (page, fail) => { await r8FillNew(page); await page.click('button[data-action="start"]'); await page.waitForFunction(() => /^#replay\?r=sample-replay-one/.test(location.hash), null, { timeout: 12000 }).catch(() => fail('the finished start did not open the new replay')); await r8Wait(page, fail, R8_SEC('rp-head'), 'the new replay'); st.snap = fresh; };
    st.verify = async (page, fail) => { if (!/sample-replay-one/.test(await page.evaluate(() => location.hash))) fail('the address does not name the new replay'); };
    return { trials: [], extra: { '/replay/api/trial/sample-replay-one': () => fresh, '/replay/api/trial/sample-replay-one/deals-summary': f.fx.followed_none, '/replay/api/trial/sample-replay-one/deals': f.fx.deals, '/replay/api/trial/sample-replay-one/tools': {}, [`/replay/api/job/${job.id}`]: job } };
  });
  // ---------------- an open replay ----------------
  def('open-fresh', R8_ALL, [1440], 'open', (st, f) => { r8Open(st, r8Clean(f.fx.fresh, 'Sample replay one', 'sample-replay-one')); });
  def('open-stepped', R8_ALL, R8_ALL, 'open', (st, f) => { r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one')); });
  def('open-hostile', R8_ALL, [], 'open', (st, f) => { r8Open(st, f.fx.stepped); });   // engine text with markup in the replay name, a holding... shown as text (no picture: the markup is on the page)
  def('open-step-running', R8_ALL, [1440], 'open', (st, f) => {   // +1 month pressed: the buttons go off, the progress line shows, the job is polled; then the new day
    const fresh = r8Clean(f.fx.fresh, 'Sample replay one', 'sample-replay-one'), stepped = r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one');
    r8Open(st, fresh);
    r8Post(st, R8_STEP, (route) => r8Json(route, 202, f.fx.step_job));
    st.expectPosts = [['trial/sample-replay-one/step', { by: 'month' }]];
    const jobId = f.fx.step_job.id;
    const done = Object.assign({}, f.fx.step_done), running = Object.assign({}, f.fx.step_running);
    st.release = false;
    const extra = { [`/replay/api/job/${jobId}`]: () => { if (st.release) { st.snap = stepped; return done; } return running; } };
    st.flow = async (page, fail) => {
      await page.click('button[data-step="month"]');
      await page.waitForFunction(() => /rebalancing the agent on 2026-07-01/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => fail('the progress line of the running step never showed'));
      if ((await page.locator('button[data-step]:not([disabled])').count()) !== 0) fail('a step button is still on while a step runs');
      if (!(await page.locator('button[data-action="end"][disabled]').count())) fail('End is still on while a step runs');
      await r8AllOff(page, fail, 'a step is running');
    };
    st.afterFlow = async (page, fail) => {
      st.release = true;
      await page.waitForFunction(() => document.querySelector('[data-day="2026-08-01"]'), null, { timeout: 12000 }).catch(() => fail('the page never moved to the new day'));
      await page.waitForTimeout(300);
      if ((await page.locator('button[data-step]:not([disabled])').count()) !== 3) fail('the step buttons did not come back after the step');
    };
    return { extra };
  });
  def('open-409', R8_ALL, [1440], 'open', (st, f) => {   // the server says a step is already running (409): its words are shown and the press is not retried
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'));
    r8Post(st, R8_STEP, (route) => r8Json(route, 409, { error: f.fx.busy.__error.message }));
    st.expectPosts = [['trial/sample-replay-one/step', { by: 'week' }]];
    st.flow = async (page, fail) => {
      await page.click('button[data-step="week"]');
      await page.waitForFunction((m) => document.body.innerText.includes(m), f.fx.busy.__error.message, { timeout: 8000 }).catch(() => fail('the 409 words of the server were not shown'));
      await page.waitForTimeout(1500);   // a retry would show up in the log
    };
  }, { allow: [{ path: '/replay/api/trial/sample-replay-one/step', status: 409 }] });
  def('open-held', R8_ALL, [1440], 'open', (st, f) => {   // a research tool job is running on the server: every change on this page is held
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'));
    st.stateOver = { running_jobs: [Object.assign({}, f.fx.state_running.running_jobs[0], { kind: 'replay_tool', label: 'A replay tool', message: 'running the signal lab' })] };
    st.verify = async (page, fail, text) => {
      if (!/A replay job is running on the dashboard \(it may be for another replay\): Running now/.test(text)) fail('the held page does not say a replay job is running, maybe another replay\'s');
      if (await page.locator(`${R8_SEC('rp-claude')} button[data-action="ask"]:not([disabled])`).count()) fail('the Ask button is on while a job holds the page');
      if ((await page.locator('button[data-step]:not([disabled])').count()) !== 0) fail('a step button is on while a job holds the page');
      if ((await page.locator('button[data-action="end"]:not([disabled])').count()) !== 0) fail('End is on while a job holds the page');
      if ((await page.locator('button[data-action="runsignal"]:not([disabled])').count()) !== 0) fail('a tool button is on while a job holds the page');
      await r8AllOff(page, fail, 'a job holds the page');
    };
  });
  def('open-reload-own-step', R8_ALL, [], 'open', (st, f) => {   // the page is reloaded in the middle of this replay's own step: the replay answers 409 while the job holds it; when the job ends the page reads the replay by itself
    const stepped = r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'), jobs = f.fx.step_running;
    r8Open(st, stepped); st.release = false;
    st.stateOver = { running_jobs: [{ id: jobs.id, kind: 'replay_step', label: 'A replay step', started_at: jobs.started_at, message: jobs.message }] };
    const extra = { '/replay/api/trial/sample-replay-one': () => (st.release ? stepped : { __error: f.fx.busy.__error }), [`/replay/api/job/${jobs.id}`]: () => (st.release ? f.fx.step_done : jobs) };
    st.afterFlow = async (page, fail) => {
      const before = await page.evaluate(() => document.body.innerText);
      if (!/A replay job is running on the dashboard/.test(before) || !/A step is running for this replay/.test(before)) fail('the reloaded page does not show the running line with the replay\'s own 409 words');
      st.release = true;
      await page.waitForFunction(() => document.querySelector('[data-day="2026-08-01"]'), null, { timeout: 15000 }).catch(() => fail('the page did not show the replay by itself after its own job ended'));
      await page.waitForTimeout(300);
      if (/A replay job is running/.test(await page.evaluate(() => document.body.innerText))) fail('the running line stayed after the job ended');
    };
    return { extra };
  }, { allow: [{ path: '/replay/api/trial/sample-replay-one', status: 409 }] });
  def('open-stopped', R8_ALL, [1440], 'open', (st, f) => {   // trading is stopped: the header says so, Replay keeps working, a line says Replay is practice only
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'));
    st.stateOver = { halt: f.fx.state_halted.halt };
    st.stopped = true;
    st.verify = async (page, fail, text) => {
      if (!/STOPPED|stopped/.test(await page.textContent('#mode'))) fail(`the header does not say trading is stopped: "${await page.textContent('#mode')}"`);
      if (!/Replay uses practice money and past prices only/.test(text)) fail('the stopped page does not say Replay is practice only');
      if ((await page.locator('button[data-step]:not([disabled])').count()) !== 3) fail('Replay stopped working while trading is stopped');
    };
  });
  // ---------------- the desk ----------------
  def('desk-suspended', R8_ALL, [1440], 'open', (st, f) => {
    r8Open(st, r8Clean(f.fx.stepped_suspended, 'Sample replay one', 'sample-replay-one'));
    st.verify = async (page, fail, text) => { if (!/suspended or delisted/i.test(text)) fail('the suspended holding is not marked'); if (await page.locator('button[data-sell-all]').count()) fail('Sell all is offered for a suspended holding'); };
  });
  def('order-confirm', R8_ALL, [1440], 'open', (st, f) => {   // Place with shares typed: the box lists what will happen; Cancel sends nothing
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one')); st.dialog = true;
    st.flow = async (page, fail) => { await r8TypeOrder(page, fail, 3); await r8Place(page, fail); };
    st.dialogChecks = async (page, fail) => {
      const t = await page.locator('dialog[open]').innerText();
      for (const want of ['SAMPLE-A', 'nothing reaches Groww', 'Replay date']) if (!t.includes(want)) fail(`the order confirmation lacks "${want}": ${t.slice(0, 300)}`);
    };
    st.afterFlow = async (page, fail) => { await r8Cancel(page); if (await page.locator('dialog[open]').count()) fail('Cancel did not close the confirmation'); };
  });
  def('order-placed', R8_ALL, [], 'open', (st, f) => {   // Confirm sends exactly one order
    const snap = r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one');
    r8Open(st, snap);
    r8Post(st, R8_ORDER, (route) => r8Json(route, 200, f.fx.order_buy));
    st.expectPosts = [['trial/sample-replay-one/order', { symbol: 'SAMPLE-A', side: 'buy', qty: 3 }]];
    st.flow = async (page, fail) => {
      await r8TypeOrder(page, fail, 3); await r8Place(page, fail);
      await page.click('dialog[open] .dialog-confirm');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 8000 }).catch(() => fail('the confirmation did not close after Confirm'));
      await page.waitForTimeout(500);
    };
  });
  def('sellall-confirm', R8_ALL, [1440], 'open', (st, f) => {
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one')); st.dialog = true;
    st.flow = async (page, fail) => { await page.click('button[data-sell-all]'); await r8Wait(page, fail, 'dialog[open]', 'the Sell all confirmation'); };
    st.dialogChecks = async (page, fail) => { const t = await page.locator('dialog[open]').innerText(); for (const want of ['SAMPLE-B', 'nothing reaches Groww']) if (!t.includes(want)) fail(`the Sell all confirmation lacks "${want}": ${t.replace(/\s+/g, ' ').slice(0, 500)}`); };
    st.afterFlow = r8CancelAfter;
  });
  def('autosell-confirm', R8_ALL, [1440], 'open', (st, f) => {
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one')); st.dialog = true;
    st.flow = async (page, fail) => { await page.click('button[data-action="autosell"]'); await r8Wait(page, fail, 'dialog[open]', 'the auto-sell confirmation'); };
    st.dialogChecks = async (page, fail) => { const t = await page.locator('dialog[open]').innerText(); if (!/auto-sell/i.test(t)) fail('the auto-sell confirmation does not say what it turns on'); };
    st.afterFlow = r8CancelAfter;
  });
  def('deals-filtered', R8_ALL, [1440], 'open', (st, f) => {   // the investor filter lives in the address
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'));
    st.hash += '&inv=' + encodeURIComponent('Sample Investor One');
    st.verify = async (page, fail) => {
      const on = await page.locator('button[data-inv][aria-pressed="true"]').allInnerTexts();
      if (on.length !== 1 || !/Sample Investor One/i.test(on[0])) fail(`the investor filter is not on from the address: ${JSON.stringify(on)}`);
      const rows = await page.locator(`${R8_SEC('rp-deals')} tbody tr`).allInnerTexts();
      if (rows.some((r) => /SAMPLE INVESTOR TWO/i.test(r))) fail('a deal of another investor is shown under the filter');
    };
  });
  // ---------------- the tools ----------------
  def('tools-open', R8_ALL, [1440], 'open', (st, f) => {   // look-up with its news, a position size, a trade cost and one tool run
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'));
    r8Post(st, R8_TOOL, (route) => { st.toolsRan = true; return r8Json(route, 202, f.tl.tool_job); });
    st.expectPosts = [['trial/sample-replay-one/tool', { kind: 'signal_lab', years: 3 }]];
    st.flow = async (page, fail) => { await toolsPrepare(page, fail, true); };
    st.verify = async (page, fail) => { const u = await page.locator(`${R8_SEC('rp-claude')} button[data-action="askuse"]`).allInnerTexts(); if (u.length !== 1 || !/Use SAMPLE-A from the look-up/i.test(u[0])) fail(`the Ask section does not offer the look-up's stock after a look-up: ${JSON.stringify(u)}`); };
    return { tools: true, extra: { [`/replay/api/job/${f.tl.tool_job.id}`]: f.tl.tool_done_signal } };
  });
  def('tools-refused', R8_ALL, [1440], 'open', (st, f) => {   // the engine refuses a tool (a start is running): the finished, not-ok job is shown and never followed
    r8Open(st, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one')); st.noJobRead = true;
    r8Post(st, R8_TOOL, (route) => r8Json(route, 202, f.tl.tool_refused));
    st.expectPosts = [['trial/sample-replay-one/tool', { kind: 'signal_lab', years: 3 }]];
    st.flow = async (page, fail) => { await page.click(`${R8_SEC('rp-tools')} button[data-action="runsignal"]`); await page.waitForFunction(() => /still running/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => fail('the refusal of the tool was not shown')); await page.waitForTimeout(300); };
    st.verify = async (page, fail, text) => { if (!/Starting a replay is still running/.test(text)) fail('the engine\'s words for the refused tool are not shown'); };
    return { tools: true };
  });
  // ---------------- Ask Claude ----------------
  const askBase = (st, f, snap) => {
    r8Open(st, snap); st.asked = false;
    const answer = r8Clean(Object.assign({}, f.tl.ask_answer, { date: snap.trial.clock }), 'Sample replay one', 'sample-replay-one');
    const after = JSON.parse(JSON.stringify(snap)); after.claude = after.claude.concat([answer]); after.claude_presses += 1;
    st.afterSnap = after; st.askAnswer = answer;
    return answer;
  };
  const askOpen = async (page, fail) => {
    const sec = R8_SEC('rp-claude');
    await page.fill(`${sec} input[data-field="asktick"]`, 'sample-a');
    await page.press(`${sec} input[data-field="asktick"]`, 'Enter'); await page.waitForTimeout(200);
    if (await page.locator('dialog[open]').count()) fail('Enter in the Ask box opened a confirmation');
    await page.click(`${sec} button[data-action="ask"]`); await r8Wait(page, fail, 'dialog[open]', 'the Ask confirmation');
  };
  def('ask-confirm', R8_ALL, [1440], 'open', (st, f) => {   // the confirmation says "Paid call", "may use hindsight" and "Share sent: SAMPLE-A"; Cancel sends nothing
    askBase(st, f, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one')); st.dialog = true;
    st.flow = askOpen;
    st.dialogChecks = async (page, fail) => { const t = await page.locator('dialog[open]').innerText(); for (const want of ['Paid call', 'may use hindsight', 'Share sent', 'SAMPLE-A', 'Ask Claude (paid call)', 'Replay date']) if (!t.includes(want)) fail(`the Ask confirmation lacks "${want}"`); };
    st.afterFlow = async (page, fail) => {
      await r8CancelAfter(page, fail); await page.waitForTimeout(200);
      if (!(await page.evaluate(() => { const a = document.activeElement; return !!a && a.matches('[data-section="rp-claude"] button[data-action="ask"]'); }))) fail('after Cancel focus is not on the Ask button');
    };
  });
  const askPost = (st, f, mode, gate) => r8Post(st, R8_ASK, async (route) => {
    if (gate) await gate.wait;
    if (mode === 'unknown') return route.fulfill({ status: 200, contentType: 'text/plain', body: '<html>gateway</html>' });
    st.asked = true; st.snap = st.afterSnap; return r8Json(route, 200, st.askAnswer);
  });
  def('ask-awaiting', R8_ALL, [1440], 'open', (st, f) => {   // confirmed: the answer is awaited (the replay's other controls are off)
    askBase(st, f, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'));
    const gate = r8Gate(); askPost(st, f, 'ok', gate); st.expectAsk = 1; st.expectPosts = [['trial/sample-replay-one/ask', { ticker: 'SAMPLE-A' }]];
    st.flow = async (page, fail) => {
      await askOpen(page, fail); await page.click('dialog[open] .dialog-confirm');
      await page.waitForFunction(() => /awaited|waiting|Waiting|answer is/i.test(document.querySelector('[data-section="rp-head"]').innerText + document.querySelector('[data-section="rp-claude"]').innerText), null, { timeout: 8000 }).catch(() => fail('no "answer awaited" line while the ask is out'));
      if ((await page.locator('button[data-step]:not([disabled])').count()) !== 0) fail('a step button is on while an ask is out');
      if ((await page.locator(`${R8_SEC('rp-claude')} button[data-action="ask"]:not([disabled])`).count()) !== 0) fail('the Ask button is on while an ask is out');
    };
    st.afterFlow = async (page, fail) => { gate.go(); await r8Wait(page, fail, `${R8_SEC('rp-claude')} .rp-ans`, 'the answer'); await page.waitForTimeout(300); };
  });
  def('ask-answer', R8_ALL, [1440], 'open', (st, f) => {   // exactly one ask, the answer on top with the hindsight words and the blind-ticker line
    askBase(st, f, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'));
    askPost(st, f, 'ok'); st.expectAsk = 1; st.expectPosts = [['trial/sample-replay-one/ask', { ticker: 'SAMPLE-A' }]];
    st.flow = async (page, fail) => { await askOpen(page, fail); await page.click('dialog[open] .dialog-confirm'); await r8Wait(page, fail, `${R8_SEC('rp-claude')} .rp-ans`, 'the answer'); await page.waitForTimeout(400);
      if (!(await page.evaluate(() => { const a = document.activeElement; return !!a && a.matches('[data-section="rp-claude"] [data-ans-head]'); }))) fail('after the answer focus is not on the answer\'s heading'); };
    st.verify = async (page, fail) => {
      const claude = await page.locator(R8_SEC('rp-claude')).textContent();
      if (!/Asks sent from this page since it was opened: 1/.test(claude)) fail('the Ask section does not count the ask');
      if (!claude.includes('may include hindsight') || !claude.includes('Blind-ticker test (')) fail('the Ask section lacks the hindsight words or the blind-ticker line');
      if (!claude.includes('Just received · Share sent: SAMPLE-A')) fail('"Just received · Share sent" did not stay after the replay was read again');
      if (await page.locator('dialog[open]').count()) fail('a confirmation is still open after the ask');
      if (await page.locator(`${R8_SEC('rp-claude')} button[data-action="ask"][disabled]`).count()) fail('the Ask button is off after the answer');
    };
  });
  def('ask-unknown', R8_ALL, [1440], 'open', (st, f) => {   // the answer cannot be read: it may have been made and charged; the page reads once and never resends
    askBase(st, f, r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'));
    askPost(st, f, 'unknown'); st.expectAsk = 1; st.expectPosts = [['trial/sample-replay-one/ask', { ticker: 'SAMPLE-A' }]];
    st.flow = async (page, fail) => { await askOpen(page, fail); await page.click('dialog[open] .dialog-confirm'); await page.waitForFunction(() => /may have been (made|charged)/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => fail('the unknown-outcome words of the Ask were not shown')); await page.waitForTimeout(1500); };
    st.verify = async (page, fail, text) => { if (!/charged/.test(text)) fail('the unknown ask does not say it may have been charged'); };
  });
  def('ask-nokey', R8_ALL, [], 'open', (st, f) => {   // no key on the server: Ask is off and says why
    const snap = r8Clean(f.fx.stepped, 'Sample replay one', 'sample-replay-one'); snap.claude_ready = false; r8Open(st, snap);
    st.verify = async (page, fail, text) => { if (!/ANTHROPIC_API_KEY/.test(text)) fail('Ask is off without saying a key is needed'); if (await page.locator(`${R8_SEC('rp-claude')} button[data-action="ask"]:not([disabled])`).count()) fail('Ask is on without a key'); };
  });
  // ---------------- an ended replay ----------------
  def('ended', R8_ALL, R8_ALL, 'ended', (st, f) => { r8Open(st, r8Clean(f.fx.ended, 'Sample replay two', 'sample-replay-two')); });
  def('ended-offline', R8_ALL, [], 'ended', (st, f) => { r8Open(st, r8Clean(f.fx.ended_offline, 'Sample replay two', 'sample-replay-two')); });
  def('ended-long', R8_ALL, [], 'ended', (st, f) => { r8Open(st, r8Clean(f.fx.ended_long, 'Sample replay two', 'sample-replay-two')); });
  def('ended-tools', R8_ALL, [], 'ended', (st, f) => {   // reads still work on an ended replay (look-up, size, cost); nothing that changes it is offered
    r8Open(st, r8Clean(f.fx.ended, 'Sample replay two', 'sample-replay-two'));
    st.flow = async (page, fail) => { await toolsPrepare(page, fail, false); };
    return { tools: true };
  });
  return D;
}
async function r8CancelAfter(page, fail) { await r8Cancel(page); if (await page.locator('dialog[open]').count()) fail('Cancel did not close the confirmation'); }

async function runStage8(browser, base, problems, shots) {
  const only = process.env.STAGE8_ONLY ? process.env.STAGE8_ONLY.split(',') : null;
  for (const def of r8Defs()) {
    if (only && !only.includes(def.name)) continue;
    for (const size of SIZES.filter((s) => def.widths.includes(s[0]))) {
      const st = r8Build(def, size);
      await checkOne(browser, base, 'replay', size, problems, shots, st);
    }
  }
}

// ===================== The Screener (stage 8b): the plain run opens each state at 1440 px (the complete list also at 1024 and 768) from the engine-built fixture ===========================
// Every /api/ GET is answered by this tool (page.route) from tests/fixtures/next/screener.json (the lists) and overview-live.json (the shell's own reads); a GET with no fixture fails the run, any
// request that is not a same-origin GET fails the run and is aborted (the page can send nothing, so the request log must hold GETs only). On top of what every page gets (sideways scroll, contrast,
// Tab and outlines, 44 px targets, duplicate ids): no "Loading…" left, no NaN, undefined, null or n/a, no "Paper trading only", no TradingView Summary words, no cell reading exactly Buy or Sell, no
// control that reads like an order, no link but the stock page or a shell destination, no <form>, nothing in browser storage, a table wider than its box says so, no cell wrapped to a sliver, and the
// request log (one read of the list on screen, none for a preset, a filter, a sort, a search or the columns).
// Words an order is made of. No control text, title or label may hold buy, sell, trade or execute (in any form); nothing is allowed. (The two followed-investors labels that once held "buys"
// were removed on 18 Dec 2026. The per-row badge "Bought by a followed investor" is not a control: this check reads buttons, links, inputs and selects only.)
const SC_ORDER_WORDS = /\b(buys?|sells?|sold|bought|order|orders|trades?|traded|practice|watch|invest|executes?|executed)\b/i;
const scOrderish = (t) => SC_ORDER_WORDS.test(String(t));
// Rating words (--stage8b): the engine's TradingView summary word (Buy, Sell, Strong buy, Strong sell, Neutral) is never shown, so no piece of visible text, no attribute and no cell of the exported file
// may hold buy, buys, sell, sells, hold or neutral as a word of its own (a badge, a cell, a footnote that "says Buy", a title), except what is listed here, each exactly as it is written (it is taken
// out of the text before the rest is tested). The one text listed is the engine's own note when the pledges feed is down (the engine says buys are held
// back only by the other rules: it names buys, it does not rate a stock).
const SC_RATING = /\b(?:strong\s+)?(?:buy|buys|sell|sells|hold|neutral)\b/i;
const SC_RATING_ALLOWED = ['Filter data unavailable: promoter pledges (buys are held back only by the other rules)'];
function ratingProblems(units) {   // units: [{where, text}]; returns one line for each that holds a rating word outside the listed texts
  const out = [];
  for (const u of units) {
    const rest = SC_RATING_ALLOWED.reduce((s, a) => s.split(a).join(' '), String(u.text));
    const m = SC_RATING.exec(rest);
    if (m) out.push(`${u.where} holds the rating word "${m[0]}": "${String(u.text).trim().slice(0, 80)}"`);
  }
  return out;
}
function csvCells(text) {   // a small reader for the exported file: quoted cells with "" inside, lines ending in CRLF
  const cells = []; let cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',' || c === '\n') { cells.push(cur.replace(/\r$/, '')); cur = ''; }
    else cur += c;
  }
  if (cur !== '') cells.push(cur.replace(/\r$/, ''));
  return cells;
}
// Every piece of visible text (each element's own text), every attribute that is not styling or an address, and the text a style gives (::before, ::after) inside the page and the open drawer.
async function scRatingUnits(page) {
  return page.evaluate(() => {
    const out = [], skip = new Set(['class', 'id', 'style', 'href', 'd', 'points', 'viewBox', 'fill', 'stroke', 'stroke-width', 'x', 'y', 'width', 'height', 'transform']);
    for (const root of [document.querySelector('#page'), document.querySelector('.detail-drawer')]) {
      if (!root) continue;
      const where = root.id === 'page' ? 'the page' : 'the drawer';
      for (const e of [root, ...root.querySelectorAll('*')]) {
        const tag = e.tagName.toLowerCase();
        for (const n of e.childNodes) if (n.nodeType === 3 && n.textContent.trim()) out.push({ where: `${where}, <${tag}> text`, text: n.textContent });
        for (const a of e.attributes) if (!skip.has(a.name) && a.value.trim()) out.push({ where: `${where}, <${tag}> ${a.name}`, text: a.value });
        for (const pe of ['::before', '::after']) { const c = getComputedStyle(e, pe).content; if (c && c !== 'none' && c !== 'normal' && c !== '""') out.push({ where: `${where}, <${tag}>${pe}`, text: c }); }
      }
    }
    return out;
  });
}
// The sticky Stock column: at scroll position 0 no other cell's text sits under it (a wide "Not available" must not read "vailable"), and its cells are opaque, in every state of the pointer too (a cell
// that scrolls sideways passes under it, so a see-through cell would show it).
function stickyColumnProblems() {
  const out = [], opaque = (c) => { const m = /rgba?\(([^)]*)\)/.exec(c); if (!m) return false; const p = m[1].split(/[,\/\s]+/).filter(Boolean); return p.length < 4 || Number(p[3]) === 1; };
  for (const box of document.querySelectorAll('#page .table-box')) {
    const table = box.querySelector('table'); if (!table) continue;
    const saved = box.scrollLeft; box.scrollLeft = 0;
    for (const row of table.rows) {
      const first = row.cells[0]; if (!first) continue;
      const edge = first.getBoundingClientRect().right;
      for (const cell of [...row.cells].slice(1)) {
        const r = document.createRange(); r.selectNodeContents(cell);
        for (const b of r.getClientRects()) if (b.width > 0 && b.left < edge - 0.5) out.push(`text of "${cell.textContent.trim().slice(0, 30)}" starts ${(edge - b.left).toFixed(1)} px under the sticky column`);
      }
    }
    box.scrollLeft = box.scrollWidth;   // as far right as it goes: whatever is under the Stock column, the Stock column is what is seen there
    for (const cell of table.querySelectorAll('tr > :first-child')) { const r = cell.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (top && !cell.contains(top) && !(top.closest && (top.closest('td, th') === cell || top.closest('#nav'))))   /* (the bar of pages floats over the window's bottom edge; the page scrolls clear of it) */ out.push(`scrolled right, something is painted over a sticky cell (${top.tagName.toLowerCase()})`); }
    box.scrollLeft = 0;
    for (const cell of table.querySelectorAll('tr > :first-child')) { const bg = getComputedStyle(cell).backgroundColor; if (!opaque(bg)) out.push(`a sticky cell is see-through (${bg})`); }
    box.scrollLeft = saved;
  }
  return [...new Set(out)];
}
// Text that is cut off under the sticky Stock column (--stage8b). Measured from the real boxes at three sideways positions (0, the middle, as far right as it goes): the text of a cell or a
// heading (a Range over its text nodes) never leaves its own cell on either side (so a right-aligned cell cannot spill leftwards under the Stock column), the cell does not overflow itself
// (scrollWidth against clientWidth), and at position 0 every cell's text starts at or right of the Stock column's right edge. At any other position a cell may be under the Stock column only
// whole or by the person's own scroll: its text must still sit inside its own box, and a partly covered cell must be one whose box really reaches under the column.
function stickyClipProblems() {
  const out = [], box = document.querySelector('#page .sc-table');
  if (!box) return out;
  const table = box.querySelector('table'), head = table.querySelector('thead th');
  if (!head) return out;
  const saved = box.scrollLeft, max = box.scrollWidth - box.clientWidth, name = (c) => `${c.tagName.toLowerCase()}[${c.getAttribute('data-col') || '?'}] "${(c.textContent || '').trim().slice(0, 24)}"`;
  const textRect = (c) => {
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT), r = document.createRange();
    let l = Infinity, rt = -Infinity, n = 0, t;
    while ((t = w.nextNode())) { if (!t.nodeValue.trim()) continue; r.selectNodeContents(t); for (const q of r.getClientRects()) { if (q.width === 0) continue; l = Math.min(l, q.left); rt = Math.max(rt, q.right); n++; } }
    return n ? { l: l, r: rt } : null;
  };
  for (const pos of [0, Math.round(max / 2), max]) {
    box.scrollLeft = pos;
    const edge = head.getBoundingClientRect().right;
    for (const c of table.querySelectorAll('th, td')) {
      const cr = c.getBoundingClientRect(), tr = textRect(c), first = c === c.parentElement.firstElementChild;
      if (!tr) continue;
      if (tr.l < cr.left - 0.5 || tr.r > cr.right + 0.5) out.push(`at scroll ${pos}, the text of ${name(c)} leaves its own cell (text ${Math.round(tr.l)}..${Math.round(tr.r)}, cell ${Math.round(cr.left)}..${Math.round(cr.right)})`);
      if (c.scrollWidth > c.clientWidth + 1) out.push(`${name(c)} overflows itself (scrollWidth ${c.scrollWidth} over clientWidth ${c.clientWidth})`);
      if (first) continue;
      if (pos === 0 && tr.l < edge - 0.5) out.push(`at scroll 0 the text of ${name(c)} starts at ${Math.round(tr.l)}, under the Stock column that ends at ${Math.round(edge)}`);
      if (pos !== 0 && tr.l < edge - 0.5 && tr.r > edge + 0.5 && cr.left >= edge - 0.5) out.push(`at scroll ${pos}, ${name(c)} is partly under the Stock column though its box is not`);
    }
  }
  box.scrollLeft = saved;
  return [...new Set(out)];
}
// The phone rules of the table (--stage8b, 600 px and narrower): the Stock column is no wider than 42% of the table's box; at scroll 0 at least two whole data columns and the start of a third are
// beside it; and when the person scrolls sideways (the wheel here, a swipe on a phone) and lets go, the columns stop whole beside the Stock column: at 40% and 80% of the way, and again at the far end,
// no heading or cell is partly under it (only the one column the end of the table leaves over may be, never one whose text is then unreadable: its own text stays inside its own box).
async function scPhoneTableCheck(page, width, fail) {
  const geo = () => page.evaluate(() => {
    const box = document.querySelector('#page .sc-table'); if (!box) return null;
    const table = box.querySelector('table'), ths = [...table.querySelectorAll('thead th')], br = box.getBoundingClientRect(), edge = ths[0].getBoundingClientRect().right;
    return { box: br.width, max: box.scrollWidth - box.clientWidth, left: box.scrollLeft, stick: ths[0].getBoundingClientRect().width, edge, right: br.left + box.clientLeft + box.clientWidth,
      cols: ths.slice(1).map((h) => { const r = h.getBoundingClientRect(); return { key: h.getAttribute('data-col'), l: r.left, r: r.right }; }) };
  });
  await page.evaluate(() => { const b = document.querySelector('#page .sc-table'); if (b) b.scrollLeft = 0; }); await page.waitForTimeout(300);
  let g = await geo(); if (!g) return;
  if (g.stick > g.box * 0.42 + 0.5) fail(`on a phone the Stock column is ${Math.round(g.stick)} px of the ${Math.round(g.box)} px table box (${Math.round(100 * g.stick / g.box)}%), over 42%`);
  const whole = g.cols.filter((c) => c.l >= g.edge - 1 && c.r <= g.right + 1).length, started = g.cols.filter((c) => c.l >= g.edge - 1 && c.l < g.right - 8 && c.r > g.right + 1).length;
  if (whole < 2 || started < 1) fail(`at scroll 0 on a phone ${whole} whole data columns and ${started} started ones are beside the Stock column (wanted 2 and 1)`);
  if (g.max <= 0) return;
  const box = page.locator('#page .sc-table'), bb = await box.boundingBox();
  await page.mouse.move(bb.x + bb.width * 0.7, bb.y + 60);
  for (const frac of [0.4, 0.8, 2]) {
    const want = frac >= 1 ? g.max : Math.round(g.max * frac);
    for (let k = 0; k < 6; k++) { const cur = (await geo()).left; if (Math.abs(cur - want) < 40 || (frac >= 1 && cur >= g.max - 1)) break; await page.mouse.wheel(Math.max(-300, Math.min(300, want - cur)), 0); await page.waitForTimeout(120); }
    await page.waitForTimeout(500);
    const h = await geo()
    const under = h.cols.filter((c) => c.l < h.edge - 1 && c.r > h.edge + 1);
    if (frac < 1 && under.length) fail(`after scrolling to ${Math.round(h.left)} of ${Math.round(h.max)} on a phone the columns ${under.map((c) => c.key).join(', ')} are partly under the Stock column`);
    if (frac >= 1 && under.length > 1) fail(`at the far end on a phone ${under.length} columns are partly under the Stock column: ${under.map((c) => c.key).join(', ')}`);
    if (frac >= 1 && h.cols.length && h.cols[h.cols.length - 1].r > h.right + 2) fail('at the far end the last column is not wholly in view');
  }
  await page.evaluate(() => { document.querySelector('#page .sc-table').scrollLeft = 0; });
}
async function scStickyCheck(page, fail, width) {
  (await page.evaluate(stickyClipProblems)).slice(0, 8).forEach((p) => fail(p));
  (await page.evaluate(stickyColumnProblems)).slice(0, 6).forEach((p) => fail(p));
  const row = page.locator('#page tbody tr[data-symbol]').first();
  if (await row.count()) { await row.hover(); (await page.evaluate(stickyColumnProblems)).slice(0, 3).forEach((p) => fail(`with the pointer on a row, ${p}`)); await page.mouse.move(0, 0); }
}
async function scRatingCheck(page, fail) { ratingProblems(await scRatingUnits(page)).forEach((p) => fail(p)); }
// The strict request rules of --stage8b (st.strict): the only requests the page may make are same-origin GETs of the shell's own files (/next and its scripts, styles and icons), the shell's own reads
// (state, approvals, freshness, search) and /api/screener?universe=<KEY> where KEY is the list the address on screen names (the frame's own address at the moment of the request) and, for a list of
// 100 stocks or more, only after the person pressed "Load this list" (st.pressed). While a flow has left the page on purpose (st.leaving: the stock page, Overview) the fixtures of the state answer too.
const SC_SHELL_READS = ['/api/state', '/api/approvals', '/api/freshness', '/api/search'];
const SC_BIG = ['NIFTY100', 'NIFTY200', 'NIFTY500', 'NIFTYMIDCAP150', 'NIFTYSMALLCAP250', 'SP500_US', 'FTSE100_UK', 'TOPIX100_JP'];
const SC_SHELL_FILES = /^\/(next(\/[A-Za-z0-9._\/-]*)?|static\/[A-Za-z0-9._-]+|fonts\/[A-Za-z0-9._-]+|favicon[^/]*)$/;
// one of the shell's files, with nothing after its name but the stamp of its contents that the server writes into the page (?v= and 16 hex digits)
const shellFile = (p, search) => SC_SHELL_FILES.test(p) && (search === '' || (/^\/(next\/)?static\//.test(p) && /^\?v=[0-9a-f]{16}$/.test(search)));
function scHandler(st) {
  return (origin, fail) => (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname;
    if (u.origin !== origin) { fail(`blocked request to another host ${r.method()} ${r.url()}`); return route.abort(); }
    if (r.method() !== 'GET') { fail(`blocked ${r.method()} ${p}`); return route.abort(); }
    if (st.strict && !p.startsWith('/api/')) {
      if (!shellFile(p, u.search)) fail(`a request that is not one of the shell's files: GET ${p}${u.search}`);
      return route.continue();
    }
    if (!p.startsWith('/api/')) return route.continue();
    st.log.push({ method: r.method(), path: p, search: u.search, t: Date.now() });
    if (st.strict) {
      const shell = SC_SHELL_READS.includes(p) && !u.search, mine = p === '/api/screener', away = st.leaving === true && Object.prototype.hasOwnProperty.call(st.answers, p);
      if (!shell && !mine && !away) fail(`a request outside the allowed list: GET ${p}${u.search}`);
      if (mine) {
        const keys = [...u.searchParams.keys()], k = u.searchParams.get('universe');
        if (keys.length !== 1 || keys[0] !== 'universe' || !Object.prototype.hasOwnProperty.call(st.lists, k)) fail(`a screener read that is not exactly ?universe=<a list of this state>: ${u.search}`);
        if (SC_BIG.includes(k) && st.pressed !== true) fail(`a list of 100 or more stocks (${k}) was read before "Load this list" was pressed`);
        let shown = null; try { const h = new URL(r.frame().url()).hash.replace(/^#/, ''); const q = new URLSearchParams(h.split('?')[1] || ''); shown = h.split('?')[0] === 'screener' ? (q.get('u') || 'NIFTY50') : null; } catch (e) { /* no frame */ }
        if (shown !== k) fail(`a read of ${k} while the address on screen names ${shown === null ? 'another page' : shown}`);
      }
    }
    let v;
    if (p === '/api/screener') {
      const k = u.searchParams.get('universe');
      v = st.lists[k];
      if (typeof v === 'function') v = v(SC_READS(st).length - 1, st);   // the answers of a list in turn: the n-th read gets the n-th answer
      if (v === undefined) { fail(`no fixture for GET ${p}${u.search}`); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no fixture"}' }); }
    } else {
      const a = st.answers[p];
      if (a === undefined) { fail(`no fixture for GET ${p}${u.search}`); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no fixture"}' }); }
      v = typeof a === 'function' ? a(u) : a;
    }
    if (v && v.__error) return route.fulfill({ status: v.__error.status, contentType: 'application/json', body: JSON.stringify({ error: v.__error.message }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
  };
}
const SC_READS = (st) => st.log.filter((l) => l.path === '/api/screener');
const scSeq = (...a) => (n) => a[Math.min(n, a.length - 1)];
const scFor = (key, a) => Object.assign(JSON.parse(JSON.stringify(a)), { universe: key });
function scDefs() {
  const fx = FX('screener'), halted = FX('replay-trial').state_halted;
  return [
    { name: 'complete', widths: [1440, 1024, 768], lists: { NIFTY50: fx.complete }, flow: true },
    { name: 'filling', hash: 'screener?c=all&u=NIFTY50', lists: { NIFTY50: (n, st) => (st.flip ? fx.complete : fx.pending) }, expect: ['6 of 6 stocks still being fetched', 'Not available until the whole list has loaded'], noCounts: true, timeline: 'filling' },
    { name: 'typing', hash: 'screener?u=NIFTY50', lists: { NIFTY50: (n, st) => (st.flip ? fx.complete : fx.pending) }, timeline: 'typing', reads: 'custom', noCounts: true },
    { name: 'stale', lists: { NIFTY50: fx.stale }, expect: ['These prices are from 26 Sep 2025, more than a few days old.'] },
    { name: 'big-list', hash: 'screener?u=NIFTY500', lists: { NIFTY500: scFor('NIFTY500', fx.complete) }, expect: ['Load Nifty 500 (about 500 stocks).', 'takes several minutes', 'Load this list'], timeline: 'big-list', reads: 'custom' },
    { name: 'failed-refresh', retry: 'later', allow: [{ path: '/api/screener', status: 500 }], lists: { NIFTY50: (n, st) => (st.flip ? fx.complete : n === 0 ? fx.pending : fx.failed) }, timeline: 'failed-refresh', reads: 'custom' },
    { name: 'read-failed', allow: [{ path: '/api/screener', status: 500 }], lists: { NIFTY50: fx.failed }, expect: ['Could not load this. Try again.', 'The engine answered with an error (500).'], retry: true },
    { name: 'dead', hash: 'screener?u=NIFTY100', press: true, lists: { NIFTY100: scFor('NIFTY100', fx.dead) }, expect: ['ConnectionError: NSE did not answer (sample)'], retry: true, timeline: 'dead' },
    { name: 'holdings', hash: 'screener?u=HOLDINGS', lists: { HOLDINGS: fx.holdings }, expect: ['Held'] },
    { name: 'us', hash: 'screener?c=all&u=SP500_US', press: true, lists: { SP500_US: fx.us }, expect: ['United States market, view-only; prices delayed.', 'Closed now'], refuse: [/Price band|Mkt cap|Followed investors/] },
    { name: 'filters', hash: 'screener?c=all&f=pe.gt.20&p=near-high&q=sample&s=ret_1y.desc&u=NIFTY50', lists: { NIFTY50: fx.complete } },
    { name: 'drawer', drawer: 'in', answers: researchAnswers('drawer'), lists: { NIFTY50: fx.complete } },
    { name: 'drawer-us', drawer: 'us', hash: 'screener?u=SP500_US', press: true, lists: { SP500_US: scFor('SP500_US', fx.us) } },
    { name: 'export', export: true, lists: { NIFTY50: fx.complete } },
    { name: 'stopped', stopped: true, lists: { NIFTY50: fx.complete }, expect: ['Trading is stopped for the real account. The Screener only reads market data, so it still works.'],
      state: Object.assign(FX('overview-live').state, { now: halted.now, halt: halted.halt, running_jobs: [] }) }
  ];
}
function scBuild(def) {
  const answers = def.answers || overviewAnswers('live');
  if (def.state) answers['/api/state'] = def.state;
  const st = Object.assign({ allow: [], shoot: () => false, clock: null, answers, log: [], widths: [1440], hash: 'screener', snap: async () => {} }, def, { handler: null, early: null });
  if (def.stage8b) Object.assign(st, { strict: true, scale: 2, quality: QUALITY8B, shoot: (w) => !def.late && (def.shotWidths || []).includes(w), shotFile: (w) => path.join(SHOTS_DIR8B, `screener-${def.name}-${w}.jpg`) });
  if (def.press) st.prepare = async (page, fail) => { st.pressed = true; await page.click('[data-action="load-list"]').catch(() => fail('the Load this list button is missing')); await page.waitForSelector('[data-section="sc-table"]:not([data-state="loading"])', { timeout: 8000 }).catch(() => fail('the pressed list never answered')); await page.waitForTimeout(300); await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); }); };   // (puts the keyboard's starting point back before the first link of the page)
  return st;
}
async function screenerChecks(page, st, width, fail) {
  const text = await page.evaluate(() => document.body.innerText);
  if (st.strict) await screenerStrict(page, st, width, fail);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\bn\/a\b/i, /Paper trading only/, /Strong buy|Strong sell/, /\bSummary\b/, /Practice buy|Execute/, /\dNot available/, /Not available\w/]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(text)) fail('the page text still says "Loading…"');
  for (const want of st.expect || []) if (!text.includes(want)) fail(`the page does not say "${want}"`);
  for (const no of st.refuse || []) if (no.test(text)) fail(`the page text holds ${no}, which this state must not show`);
  (await page.evaluate(tablesWithoutCue)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
  (await page.evaluate(narrowCellLines)).slice(0, 8).forEach((t) => fail(`a table cell is wrapped to a sliver: ${t}`));
  const names = await page.evaluate(() => [...document.querySelectorAll('#page [data-section]')].map((e) => e.getAttribute('data-section')));
  if (JSON.stringify(names) !== JSON.stringify(['sc-head', 'sc-presets', 'sc-filters', 'sc-table'])) fail(`the sections are ${JSON.stringify(names)}`);
  const facts = await page.evaluate(() => ({
    controls: [...document.querySelectorAll('#page button, #page a, #page [role="button"], #page input, #page select, .detail-drawer button, .detail-drawer a')].map((e) => [e.tagName.toLowerCase(), (e.textContent || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('title') || '')]),
    links: [...document.querySelectorAll('#page a[href]')].map((a) => a.getAttribute('href')),
    forms: document.querySelectorAll('#page form').length,
    cells: [...document.querySelectorAll('#page td')].map((c) => c.textContent.trim()).filter((t) => /^(buy|sell|strong buy|strong sell|neutral)$/i.test(t)),
    store: { local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie },
    sticky: (() => { const th = document.querySelector('#page table thead th'); return th ? getComputedStyle(th).position : null; })(),
    firstCell: (() => { const td = document.querySelector('#page tbody td'); return td ? getComputedStyle(td).position : null; })(),
    rows: document.querySelectorAll('#page tbody tr[data-symbol]').length,
    hash: location.hash
  }));
  facts.controls.forEach(([tag, t]) => { if (scOrderish(t)) fail(`a control reads like an order: ${tag} "${t.trim().slice(0, 60)}"`); });
  facts.links.forEach((h) => { if (!/^#(research\?stock=[A-Za-z0-9&.^=-]{1,25}|[a-z]+)$/.test(h)) fail(`a link that is not the stock page or a shell destination: ${h}`); });
  if (facts.forms) fail('the page holds a <form>');
  facts.cells.forEach((t) => fail(`a cell reads exactly "${t}"`));
  if (facts.store.local.some((k) => k !== 'liveSeen') || facts.store.session.length || facts.store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(facts.store)}`);
  if (facts.rows > 0 && facts.firstCell !== 'sticky') fail(`the Stock column is not sticky (${facts.firstCell})`);
  const reads = SC_READS(st), key = st.listKey || (new URLSearchParams(st.hash.split('?')[1] || '')).get('u') || 'NIFTY50';
  if (st.log.some((l) => l.method !== 'GET')) fail('the request log holds a request that is not a GET');
  if (st.reads !== 'custom' && !st.timeline && (reads.length !== 1 || reads[0].search !== `?universe=${key}`)) fail(`the page made ${reads.length} screener reads (${reads.map((r) => r.search).join(' ')}), not one of ${key}`);
  if (reads.some((r) => r.search !== `?universe=${key}`)) fail(`a read of a list that is not on screen: ${reads.map((r) => r.search).join(' ')}`);
  if (st.noCounts && /\(\d+\)/.test(await page.locator('[data-section="sc-presets"]').innerText())) fail('a preset shows a count while the list is still filling');
  if (st.retry === true && (await page.locator('button[data-retry="sc-table"]').count()) !== 1) fail('the failed list has no single Retry button');
  if (!st.retry && (await page.locator('button[data-retry]').count())) fail('a Retry button on a list that read fine');
  const count = await page.locator('[data-role="count"]').textContent();
  { // the List control offers no followed-investors list and no preset names one; an address naming DEALS or the old preset fell back to the default list
    const lo = await page.evaluate(() => ({ opts: [...document.querySelectorAll('#page select[data-field="universe"] option')].map((o) => o.getAttribute('value') + '|' + o.textContent), presets: [...document.querySelectorAll('#page [data-preset]')].map((b) => b.getAttribute('data-preset') + '|' + b.textContent), hash: location.hash }));
    if (lo.opts.some((o) => /DEALS|ollowed/.test(o)) || lo.presets.some((o) => /followed|ollowed/.test(o))) fail(`the page still offers a followed-investors list or preset: ${JSON.stringify(lo)}`);
    if (st.name === 'deals-address' && (lo.hash.includes('DEALS') || lo.hash.includes('followed'))) fail(`the address still names DEALS or the old preset: ${lo.hash}`);
  }
  if (st.name === 'complete' && (!/6 of 6 stocks match/.test(count) || facts.rows !== 6)) fail(`the complete list shows "${count}" and ${facts.rows} rows`);
  if (st.name === 'complete') { for (const w of ['Could not be read', 'Held', 'Bought by a followed investor']) if (!text.includes(w)) fail(`the complete list does not say "${w}"`); }
  if (st.name === 'filters') {
    const f = await page.evaluate(() => ({ chip: document.querySelectorAll('#page button[data-remove]').length, pressed: document.querySelector('#page [data-preset="near-high"]').getAttribute('aria-pressed'),
      q: document.querySelector('#page [data-field="q"]').value, sort: (document.querySelector('#page th[aria-sort]') || { getAttribute: () => null }).getAttribute('aria-sort'), hash: location.hash }));
    if (f.chip !== 1 || f.pressed !== 'true' || f.q !== 'sample' || f.sort !== 'descending') fail(`the address did not bring the view back: ${JSON.stringify(f)}`);
  }
  if (SHOTS && st.late && st.shotFile && (st.shotWidths || []).includes(width)) st.snap = async () => {   // a picture of the moment the state is about (after typing, after a failed read, with the drawer open)
    await dismissToasts(page); const f = st.shotFile(width); fs.mkdirSync(path.dirname(f), { recursive: true });
    await page.screenshot({ path: f, fullPage: true, type: 'jpeg', quality: st.quality }); st.shots.push(f);
  };
  if (st.timeline) await screenerTimeline(page, st, key, fail);
  if (st.flow && width === 1440) await screenerFlow(page, st, fail);
  if (st.leaves) await screenerLeaves(page, st, fail);
  if (st.address) await screenerAddress(page, st, fail);
  if (st.drawer) await screenerDrawer(page, st, fail);
  if (st.export) await screenerExport(page, st, fail);
}
// What the request log shows over time (the clock here is real: a poll is 3 seconds). Each state asks one question of the log.
async function screenerTimeline(page, st, key, fail) {
  const reads = () => SC_READS(st), wait = (ms) => page.waitForTimeout(ms), hash = () => page.evaluate(() => location.hash);
  if (st.timeline === 'filling') {   // read again every 3 seconds while pending, none once the list is whole, none after leaving
    await wait(3400);
    if (reads().length < 2) fail(`the filling list was read ${reads().length} times in all; it should be read again every 3 seconds`);
    const gaps = reads().slice(1).map((r, i) => r.t - reads()[i].t); if (gaps.some((g) => g < 2500 || g > 4500)) fail(`the filling list was not read every 3 seconds: gaps ${gaps}`);
    st.flip = true; await wait(3600);
    if ((await page.locator('[data-role="progress"]').count()) !== 0) fail('the whole list still says it is being fetched');
    const n = reads().length; await wait(4500); if (reads().length !== n) fail('the whole list was read again');
  }
  if (st.timeline === 'typing') {   // a person types in the search box and the filter value while the list is still filling: a read lands between letters, and no letter is lost or moved
    const field = (k) => `[data-field="${k}"]`, val = (k) => page.evaluate((sel) => document.querySelector(sel).value, field(k)), n0 = reads().length;
    await page.click(field('q')); await page.keyboard.type('sample', { delay: 900 });   // about 5.4 s: at least one poll lands in it
    if ((await val('q')) !== 'sample') fail(`typing "sample" in the search box while the list fills left "${await val('q')}"`);
    if (!(await hash()).includes('q=sample')) fail(`the address does not hold the search: ${await hash()}`);
    await page.click(field('f-val')); await page.keyboard.type('123456', { delay: 900 });
    if ((await val('f-val')) !== '123456') fail(`typing "123456" in the filter value while the list fills left "${await val('f-val')}"`);
    if ((await page.evaluate(() => document.activeElement.getAttribute('data-field'))) !== 'f-val') fail('focus left the filter value box while typing');
    // Enter adds the filter once: the box then shows the model's (empty) value, there is one chip, and a second Enter adds nothing and does not write the address again
    const chips = () => page.evaluate(() => document.querySelectorAll('#page button[data-remove]').length);
    await page.keyboard.press('Enter'); await wait(400);
    if ((await chips()) !== 1) fail(`Enter in the filter value made ${await chips()} filters, not one`);
    if ((await val('f-val')) !== '') fail(`after Enter added the filter the value box still holds "${await val('f-val')}"`);
    if (!/[?&]f=/.test(await hash())) fail(`the added filter is not in the address: ${await hash()}`);
    const added = await hash();
    await page.keyboard.press('Enter'); await wait(400);
    if ((await chips()) !== 1) fail(`a second Enter made ${await chips()} filters, not still one`);
    if ((await hash()) !== added) fail(`a second Enter changed the address: ${await hash()}`);
    await page.click(field('q')); await page.fill(field('q'), ''); await page.keyboard.type('abcd', { delay: 800 }); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.type('XY', { delay: 800 });
    if ((await val('q')) !== 'abXYcd') fail(`typing in the middle of the search while the list fills left "${await val('q')}", not "abXYcd"`);
    if (!(await hash()).includes('q=abXYcd')) fail(`the address does not hold the search typed in the middle: ${await hash()}`);
    if (reads().length - n0 < 3) fail(`only ${reads().length - n0} reads landed while typing; the list should have been read every 3 seconds`);
    await st.snap();
  }
  if (st.timeline === 'big-list') {   // nothing is read until Load this list is pressed, one press makes one read
    await wait(3300); if (reads().length !== 0) fail(`a big list was read ${reads().length} times with no press`);
    if ((await page.locator('tbody tr').count()) !== 0) fail('rows are drawn for a big list that was not loaded');
    st.pressed = true;
    await page.click('[data-action="load-list"]'); await page.waitForSelector('tr[data-symbol]', { timeout: 8000 }).catch(() => fail('the pressed big list did not draw'));
    await wait(300); if (reads().length !== 1) fail(`one press made ${reads().length} reads`);
    if ((await page.locator('[data-action="load-list"]').count()) !== 0) fail('the Load button is still there after the list answered');
  }
  if (st.timeline === 'failed-refresh') {   // pending, then a failed read: rows kept, said, no read by itself, one Retry makes one read
    await page.waitForSelector('[data-role="refresh-failed"]', { timeout: 8000 }).catch(() => fail('a failed refresh did not say so'));
    const text = await page.locator('[data-role="refresh-failed"]').innerText();
    if (!/Could not refresh at .* IST\. The figures are from the read before\./.test(text)) fail(`the failed refresh says "${text}"`);
    if ((await page.locator('tr[data-symbol]').count()) !== 6) fail('the last rows did not stay on screen after a failed refresh');
    await st.snap();
    if ((await page.locator('button[data-retry="sc-table"]').count()) !== 1) fail('the failed refresh has no single Retry button');
    const n = reads().length; await wait(7000); if (reads().length !== n) fail('the page read again by itself after a failed read');
    st.flip = true; await page.click('[data-retry="sc-table"]'); await wait(500);
    if (reads().length !== n + 1) fail(`Retry made ${reads().length - n} reads`);
  }
  if (st.timeline === 'big-list-before') {   // a big list that was not pressed: nothing is read, no row, no spinner, the button stays and is not pressed here
    await wait(3600); if (reads().length !== 0) fail(`a big list was read ${reads().length} times with no press`);
    if ((await page.locator('tbody tr').count()) !== 0) fail('rows are drawn for a big list that was not loaded');
    if ((await page.locator('[data-action="load-list"]').count()) !== 1) fail('the Load this list button is not there exactly once');
    await page.reload({ waitUntil: 'load' }); await page.waitForSelector('[data-action="load-list"]', { timeout: 8000 }).catch(() => fail('the Load button is missing after a reload'));
    await wait(1000); if (reads().length !== 0) fail('a reload of the address of a big list read it without a press');
  }
  if (st.timeline === 'dead') { const n = reads().length; await wait(5000); if (reads().length !== n) fail('a dead list was read again by itself'); }
  if (st.timeline === 'filling') { st.leaving = true; await page.evaluate(() => { location.hash = '#overview'; }); await page.waitForFunction(() => document.getElementById('title').textContent === 'Overview', null, { timeout: 8000 }).catch(() => {}); const n = reads().length; await wait(4000); if (reads().length !== n) fail('the Screener read after the page was left'); }
}
// A few presses on the complete list: a preset, a filter that is added and taken away, a heading, the search and the columns. Each writes the address and none sends a read.
async function screenerFlow(page, st, fail) {
  const before = SC_READS(st).length, hash = () => page.evaluate(() => location.hash);
  await page.click('[data-preset="near-high"]'); await page.waitForTimeout(100);
  if ((await hash()) !== '#screener?p=near-high&u=NIFTY50') fail(`a preset did not write the address: ${await hash()}`);
  await page.click('[data-preset="near-high"]');
  await page.selectOption('[data-field="f-col"]', 'pe'); await page.selectOption('[data-field="f-op"]', '>'); await page.fill('[data-field="f-val"]', 'abc'); await page.click('[data-action="add-filter"]');
  if (!(await page.locator('[data-role="filter-msg"]').textContent()).includes('Enter a number (or text) for this filter')) fail('a bad filter value was not refused in words');
  await page.fill('[data-field="f-val"]', '20'); await page.click('[data-action="add-filter"]');
  if (!(await hash()).includes('f=pe.gt.20') || (await page.locator('button[data-remove]').count()) !== 1) fail(`a filter did not reach the address: ${await hash()}`);
  await page.click('button[data-remove="0"]');
  if ((await page.locator('button[data-remove]').count()) !== 0) fail('a filter chip was not taken away');
  await page.click('th button[data-sort-key="ret_1y"]'); await page.click('th button[data-sort-key="ret_1y"]');
  if (!(await hash()).includes('s=ret_1y.desc')) fail(`a second press on a heading did not flip the sort: ${await hash()}`);
  await page.fill('[data-field="q"]', 'sample-c'); await page.waitForTimeout(100);
  if ((await page.locator('tbody tr[data-symbol]').count()) !== 1) fail('the search did not narrow the rows');
  await page.fill('[data-field="q"]', '');
  await page.click('[data-action="columns"]');
  if (!(await hash()).includes('c=all')) fail('All columns did not reach the address');
  if (SC_READS(st).length !== before) fail(`a preset, filter, sort, search or column press sent ${SC_READS(st).length - before} screener reads`);
}
// The details drawer, by keyboard: Enter on a row opens it, it holds Stop, Tab stays inside, next walks the rows, Escape closes it and focus is on the row; the way on is the stock page.
async function screenerDrawer(page, st, fail) {
  const reads = () => SC_READS(st).length, before = reads(), hash = () => page.evaluate(() => location.hash);
  const sym = st.drawer === 'us' ? 'SAMPLEUS.US' : 'SAMPLE-A';
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.focus(`tr[data-symbol="${sym}"]`); await page.keyboard.press('Enter');
  await page.waitForSelector('.sc-drawer .detail-drawer', { timeout: 5000 }).catch(() => fail('Enter on a row did not open the drawer'));
  const d = await page.evaluate(() => { const a = document.querySelector('.sc-drawer .detail-drawer'); if (!a) return null; const st = document.querySelector('.sc-drawer .drawer-stop'), r = st ? st.getBoundingClientRect() : null;
    return { title: document.querySelector('.sc-drawer .drawer-title').textContent, text: a.innerText, hasStop: !!st, stop: !!st && r.width >= 44 && r.height >= 44 && r.top >= 0 && r.bottom <= innerHeight, hash: location.hash, focusIn: a.contains(document.activeElement),
      links: [...a.querySelectorAll('a[href]')].map((x) => [x.getAttribute('href'), x.textContent.trim()]), controls: [...a.querySelectorAll('button, a')].map((x) => x.textContent + ' ' + (x.getAttribute('aria-label') || '')).join(' | '),
      line: a.querySelector('svg.sparkline') ? a.querySelector('svg.sparkline').getAttribute('aria-label') : null, polyTone: !!a.querySelector('svg.sparkline [data-tone], svg.sparkline.profit, svg.sparkline.loss') }; });
  if (!d) return;
  await page.waitForTimeout(200); await st.snap();
  if (st.strict) await scRatingCheck(page, fail);   // the open drawer: the same rating words are never there
  if (st.stopped) {   // trading is already stopped: the header's Stop is there but off, and the drawer offers none (the shell's own rule: no Stop to press twice)
    if (d.hasStop) fail('the drawer offers Stop although trading is already stopped');
    if (!(await page.isVisible('#stop'))) fail('the header Stop is not visible while trading is stopped');
  } else if (!d.stop) fail('Stop is not inside the drawer, fully on screen and at least 44 px');
  if (st.strict) {   // with the drawer open: every control in it is at least 44 px, has a visible outline when Tab reaches it, and the text still has the contrast
    const small = await page.evaluate(() => [...document.querySelectorAll('.sc-drawer button, .sc-drawer a')].map((e) => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.width > 0 && (r.width < 44 || r.height < 44)).map(([e, r]) => `${e.tagName.toLowerCase()} "${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`));
    small.forEach((x) => fail(`a control in the drawer is under 44 px: ${x}`));
    const low = await page.evaluate(contrastFailures, MIN_CONTRAST); low.slice(0, 6).forEach((l) => fail(`with the drawer open, contrast ${l.ratio}:1 under ${MIN_CONTRAST} for "${l.text}" in ${l.where}`));
    await page.evaluate(markControls);
    for (let k = 0; k < 8; k++) { await page.keyboard.press('Tab'); const f = await page.evaluate(focusState); if (f.none) continue; const ring = f.style !== 'none' && f.width > 0 && f.alpha > 0, shadow = f.shadow && f.shadow !== 'none' && f.shadow !== f.before; if (!ring && !shadow) fail(`with the drawer open, no visible focus outline on ${f.tag}`); }
    if (!(await page.isVisible('#stop')) && !d.stop) fail('with the drawer open no Stop is visible');
  }
  if (!d.focusIn) fail('focus did not move into the drawer');
  if (!d.hash.includes('sel=' + encodeURIComponent(sym))) fail(`the address does not name the stock: ${d.hash}`);
  if (scOrderish(d.controls)) fail(`a control in the drawer reads like an order: ${d.controls}`);
  if (!/^Last 60 closing prices/.test(d.line || '')) fail(`the drawer's line is "${d.line}"`);
  if (/\b(low|high)\b/i.test(d.text.replace(/From 52-week high %/gi, '').replace(/vs 52w high/gi, ''))) fail('the drawer shows a low or a high');
  if (/NaN|undefined|null|n\/a/i.test(d.text)) fail('the drawer text holds NaN, undefined, null or n/a');
  if (st.drawer === 'in') {
    if (JSON.stringify(d.links) !== JSON.stringify([['#research?stock=SAMPLE-A', 'Open stock page']])) fail(`the way on is ${JSON.stringify(d.links)}`);
    for (let k = 0; k < 14; k++) { await page.keyboard.press('Tab'); if (!(await page.evaluate(() => document.querySelector('.sc-drawer .detail-drawer').contains(document.activeElement)))) { fail('Tab left the drawer'); break; } }
    await page.click('.sc-drawer [data-step="1"]'); await page.waitForTimeout(150);
    const next = await page.evaluate(() => ({ title: document.querySelector('.sc-drawer .drawer-title').textContent, pos: document.querySelector('.sc-drawer [data-role="position"]').textContent, hash: location.hash }));
    if (next.title === d.title || !/^2 of 6$/.test(next.pos) || !next.hash.includes('sel=' + encodeURIComponent(next.title))) fail(`Next did not walk to the second row: ${JSON.stringify(next)}`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(150);
    const back = await page.evaluate(() => ({ open: !!document.querySelector('.sc-drawer'), focus: document.activeElement && document.activeElement.getAttribute('data-symbol'), hash: location.hash }));
    if (back.open) fail('Escape did not close the drawer');
    if (back.focus !== next.title) fail(`focus is not back on the row of ${next.title} (it is on ${back.focus})`);
    if (back.hash.includes('sel=')) fail(`closing left the stock in the address: ${back.hash}`);
    // the way on: the stock page of AI research, which reads only with GETs of its own
    await page.focus(`tr[data-symbol="SAMPLE-A"]`); await page.keyboard.press('Space'); await page.waitForSelector('.sc-drawer a[href^="#research?stock="]', { timeout: 5000 }).catch(() => fail('Space did not open the drawer'));
    const n = st.log.length; st.leaving = true; await page.click('.sc-drawer a[href^="#research?stock="]'); await page.waitForTimeout(1500);
    const there = await page.evaluate(() => ({ hash: location.hash, title: document.getElementById('title').textContent, drawers: document.querySelectorAll('.sc-drawer').length }));
    if (there.hash !== '#research?stock=SAMPLE-A' || there.title !== 'AI research') fail(`"Open stock page" went to ${there.hash} (${there.title})`);
    if (there.drawers) fail('the Screener drawer is still open on the research page');
    const after = st.log.slice(n);
    if (after.some((l) => l.method !== 'GET') || after.some((l) => l.path === '/api/screener')) fail(`leaving for the stock page sent ${JSON.stringify(after.filter((l) => l.method !== 'GET' || l.path === '/api/screener'))}`);
  } else {
    if (JSON.stringify(d.links) !== JSON.stringify([['#research?stock=SAMPLEUS.US', 'Open stock page']])) fail(`the way on from another market's stock is ${JSON.stringify(d.links)}`);   // (its page is for viewing only: stage 9b, part 4)
    await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  }
  if (reads() !== before) fail(`the drawer caused ${reads() - before} screener reads`);
}
// Export CSV: a file is made in the browser (a download), its first line is one quoted cell that names the list, and nothing is sent.
async function screenerExport(page, st, fail) {
  const n = st.log.length;
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click('[data-action="export-csv"]')]);
  if (!download) { fail('Export CSV made no download'); return; }
  const file = await download.path(); const text = fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''), first = text.split('\r\n')[0];
  if (download.suggestedFilename() !== 'screener-NIFTY50-2026-12-15.csv') fail(`the file is called ${download.suggestedFilename()}`);
  if (!/^"# Nifty 50 · .*, delayed · prices up to 2026-12-14 · updated 15 Dec 2026, 10:30 IST"$/.test(first)) fail(`the first line is ${first}`);
  if (/Strong buy|Strong sell|Summary|\bNaN\b|undefined/.test(text)) fail('the file holds Summary words, NaN or undefined');
  if (st.strict) ratingProblems(csvCells(text).map((c) => ({ where: 'a cell of the exported file', text: c }))).forEach((p) => fail(p));
  if (text.split('\r\n').filter(Boolean).length !== 8) fail(`the file holds ${text.split('\r\n').filter(Boolean).length} lines, not the comment, the heading and six stocks`);
  if (st.log.length !== n) fail(`the download sent ${st.log.length - n} requests`);
}
async function runScreener8b(browser, base, problems, shots) {
  const only = process.env.SCREENER_ONLY ? process.env.SCREENER_ONLY.split(',') : null;   // (a way to run some states alone while working on them)
  for (const def of scDefs()) {
    if (only && !only.includes(def.name)) continue;
    for (const size of SIZES.filter((s) => (def.widths || [1440]).includes(s[0]))) {
      const st = scBuild(def); st.handler = scHandler(st);
      await checkOne(browser, base, 'screener', size, problems, shots, st);
    }
  }
}

// ===================== The Screener (stage 8b): --stage8b, every state at 1440, 1024 and 768 px, under the strict request rules above ==========================================
// The same fixture and the same checks as the plain run (screenerChecks), with: the strict request log (scHandler: shell files, the shell's reads and the one list on screen, no big list before its press),
// Stop visible in every state, no "Strong buy", "Strong sell" or Summary anywhere in the markup, every control of the page and of the open drawer free of order words (except the two labels the owner is being
// asked about), the drawer's own controls at 44 px with an outline and readable, and more flows: a stock that leaves the list while its drawer is open, the address (reload, Back, Forward), and a
// big list that is reloaded without a press. Pictures are taken at twice the pixel density from the engine-built fixture only (invented names; the markup that the engine fixture keeps on purpose in
// two names is taken out of the pictures, and the `hostile` state keeps it to show it stays text).
async function screenerStrict(page, st, width, fail) {
  if (!(await page.isVisible('#stop'))) fail('the Stop button is not visible');
  const html = await page.evaluate(() => ['#page', '.detail-drawer'].map((q) => { const e = document.querySelector(q); return e ? e.outerHTML : ''; }).join('\n'));
  for (const bad of [/Strong\s+buy/i, /Strong\s+sell/i, /\bSummary\b/, /\btv_summary/i]) if (bad.test(html)) fail(`the page's markup holds ${bad}`);
  if (await page.locator('#page img, #page iframe, #page script, #page object, #page embed').count()) fail('markup from engine text became an element');
  await scRatingCheck(page, fail);
  await scStickyCheck(page, fail, width);
  if (width <= 600) await scPhoneTableCheck(page, width, fail);
}
// A stock that leaves the list while its details are open: the drawer closes by itself, focus goes to the table's heading (there is no row to give it to), the page says so in its live line, and the address
// no longer names the stock.
async function screenerLeaves(page, st, fail) {
  const sym = 'SAMPLE-A';
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.focus(`tr[data-symbol="${sym}"]`); await page.keyboard.press('Enter');
  await page.waitForSelector('.sc-drawer .detail-drawer', { timeout: 5000 }).catch(() => fail('Enter on a row did not open the drawer'));
  if (!(await page.locator('.sc-drawer .drawer-stop').count())) fail('the drawer holds no Stop');
  st.leaveNow = true;   // the next read (within 3 seconds) no longer holds the stock
  const closed = await page.waitForFunction(() => !document.querySelector('.sc-drawer'), null, { timeout: 9000 }).then(() => true).catch(() => false);
  if (!closed) { fail('the drawer of a stock that left the list stayed open'); return; }
  await page.waitForTimeout(150);
  const a = await page.evaluate(() => ({ live: document.querySelector('[data-role="live"]').textContent, focus: document.activeElement ? document.activeElement.tagName + ' in ' + ((document.activeElement.closest('[data-slot]') || { getAttribute: () => '' }).getAttribute('data-slot')) : null, hash: location.hash,
    row: !!document.querySelector('tr[data-symbol="SAMPLE-A"]'), rows: document.querySelectorAll('tr[data-symbol]').length, stop: !!document.getElementById('stop') && document.getElementById('stop').getBoundingClientRect().height >= 44 }));
  if (a.live !== `${sym} is no longer in this list.`) fail(`the live line says "${a.live}"`);
  if (a.focus !== 'H2 in sc-table') fail(`focus is on ${a.focus}, not the table's heading`);
  if (a.hash.includes('sel=')) fail(`the address still names the stock: ${a.hash}`);
  if (a.row || a.rows !== 5) fail(`the table holds ${a.rows} rows and ${a.row ? 'still' : 'no longer'} the stock`);
  if (!a.stop) fail('Stop is not visible after the drawer closed');
  await st.snap();
}
// The address: a view with a preset, a filter, a search and a sort comes back after a reload, after Back and after Forward; each reads the list the address names, once; leaving for Overview and
// coming Back brings the view back; an open stock stays in the address and its details open again after a reload.
async function screenerAddress(page, st, fail) {
  const home = '#' + st.hash, other = '#screener?u=HOLDINGS', hash = () => page.evaluate(() => location.hash);
  const view = () => page.evaluate(() => ({ chips: document.querySelectorAll('#page button[data-remove]').length, pressed: (document.querySelector('#page [data-preset="near-high"]') || { getAttribute: () => null }).getAttribute('aria-pressed'), q: (document.querySelector('#page [data-field="q"]') || { value: null }).value,
    sort: (document.querySelector('#page th[aria-sort]') || { getAttribute: () => null }).getAttribute('aria-sort'), list: (document.querySelector('#page select[data-field="universe"]') || { value: null }).value, rows: document.querySelectorAll('#page tbody tr[data-symbol]').length }));
  const same = async (what, want) => { const got = JSON.stringify(await view()); if (got !== JSON.stringify(want)) fail(`${what}: the view is ${got}, expected ${JSON.stringify(want)}`); };
  const rowsOf = (n) => page.waitForFunction((k) => document.querySelectorAll('#page tbody tr[data-symbol]').length === k, n, { timeout: 8000 }).catch(() => fail(`${n} rows did not come`));
  const want = await view();
  if (want.chips !== 1 || want.pressed !== 'true' || want.q !== 'sample' || want.sort !== 'descending' || want.list !== 'NIFTY50' || want.rows < 1) { fail(`the address did not bring the view back: ${JSON.stringify(want)}`); return; }
  if ((await hash()) !== home) fail(`the address was rewritten: ${await hash()}`);
  await page.reload({ waitUntil: 'load' }); await rowsOf(want.rows);
  await same('after a reload', want); if ((await hash()) !== home) fail(`a reload changed the address: ${await hash()}`);
  await page.evaluate((h) => { location.hash = h; }, other); await rowsOf(2);
  if ((await view()).list !== 'HOLDINGS') fail('a new address for My holdings did not show it');
  await page.goBack(); await rowsOf(want.rows); await same('after Back', want); if ((await hash()) !== home) fail(`Back gave ${await hash()}`);
  await st.snap();
  await page.goForward(); await rowsOf(2); if ((await hash()) !== other || (await view()).list !== 'HOLDINGS') fail(`Forward gave ${await hash()}`);
  await page.goBack(); await rowsOf(want.rows);
  const before = SC_READS(st).map((r) => r.search);
  const expect = ['NIFTY50', 'NIFTY50', 'HOLDINGS', 'NIFTY50', 'HOLDINGS', 'NIFTY50'].map((k) => `?universe=${k}`);
  if (JSON.stringify(before) !== JSON.stringify(expect)) fail(`the reads so far were ${before.join(' ')}, expected ${expect.join(' ')}`);
  st.leaving = true; await page.evaluate(() => { location.hash = '#overview'; });
  await page.waitForFunction(() => document.getElementById('title').textContent === 'Overview', null, { timeout: 8000 }).catch(() => fail('could not leave for Overview'));
  const away = SC_READS(st).length; await page.waitForTimeout(500);
  await page.goBack(); await rowsOf(want.rows); await same('after leaving and coming back', want);
  if (SC_READS(st).length !== away + 1) fail(`coming back made ${SC_READS(st).length - away} reads, not one`);
  st.leaving = false;
  const first = await page.evaluate(() => document.querySelector('#page tbody tr[data-symbol]').getAttribute('data-symbol'));
  await page.focus(`tr[data-symbol="${first}"]`); await page.keyboard.press('Enter');
  await page.waitForSelector('.sc-drawer .detail-drawer', { timeout: 5000 }).catch(() => fail('Enter on a row did not open the drawer'));
  if (!(await hash()).includes('sel=' + encodeURIComponent(first))) fail(`the open stock is not in the address: ${await hash()}`);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.sc-drawer .detail-drawer', { timeout: 8000 }).catch(() => fail('a reload with a stock in the address did not open its details'));
  if (!(await page.locator('.sc-drawer .drawer-stop').count())) fail('the reopened drawer holds no Stop');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  if ((await hash()).includes('sel=')) fail(`closing the details left the stock in the address: ${await hash()}`);
  const reads = SC_READS(st).map((r) => r.search); if (reads.some((r) => !/^\?universe=(NIFTY50|HOLDINGS)$/.test(r))) fail(`a read of something else: ${reads.join(' ')}`);
}
function sc8bDefs() {
  const raw = FX('screener'), halted = FX('replay-trial').state_halted, base = Object.fromEntries(scDefs().map((d) => [d.name, d]));
  const MARK = '<img src=x onerror=alert(1)>';
  const fx = JSON.parse(JSON.stringify(raw).split(' ' + MARK).join('').split(MARK).join(''));   // (the pictures show the plain sample names)
  const without = (a, sym) => { const c = JSON.parse(JSON.stringify(a)); c.rows = c.rows.filter((r) => r.symbol !== sym); c.count = c.rows.length; c.total = c.rows.length; if (c.pending > 0) c.pending = c.rows.length; return c; };
  const W3 = [1440, 1024, 768];
  const stoppedState = Object.assign(FX('overview-live').state, { now: halted.now, halt: halted.halt, running_jobs: [] });
  const mk = (name, shotWidths, o) => Object.assign({ name, shotWidths, stage8b: true, widths: W3 }, o);
  const list = (key, a) => ({ [key]: a });
  return [
    mk('complete', W3.concat([390]), { lists: list('NIFTY50', fx.complete), flow: true }),
    mk('filling', [1440], { hash: 'screener?c=all&u=NIFTY50', lists: { NIFTY50: (n, st) => (st.flip ? fx.complete : fx.pending) }, expect: base.filling.expect, noCounts: true, timeline: 'filling' }),
    mk('typing', [1440], { late: true, hash: 'screener?u=NIFTY50', lists: { NIFTY50: (n, st) => (st.flip ? fx.complete : fx.pending) }, timeline: 'typing', reads: 'custom', noCounts: true }),
    mk('stale', [1440], { lists: list('NIFTY50', fx.stale), expect: base.stale.expect }),
    mk('big-list', [1440], { hash: 'screener?u=NIFTY500', lists: list('NIFTY500', scFor('NIFTY500', fx.complete)), expect: base['big-list'].expect, timeline: 'big-list-before', reads: 'custom' }),
    mk('big-list-loaded', [1440], { hash: 'screener?u=NIFTY500', press: true, lists: list('NIFTY500', scFor('NIFTY500', fx.complete)) }),
    mk('failed-refresh', [1440, 390], { late: true, retry: 'later', allow: [{ path: '/api/screener', status: 500 }], lists: { NIFTY50: (n, st) => (st.flip ? fx.complete : n === 0 ? fx.pending : raw.failed) }, timeline: 'failed-refresh', reads: 'custom' }),
    mk('read-failed', [1440], { allow: [{ path: '/api/screener', status: 500 }], lists: list('NIFTY50', raw.failed), expect: base['read-failed'].expect, retry: true }),
    mk('dead', [1440], { hash: 'screener?u=NIFTY100', press: true, lists: list('NIFTY100', scFor('NIFTY100', fx.dead)), expect: base.dead.expect, retry: true, timeline: 'dead' }),
    mk('holdings', [1440], { hash: 'screener?u=HOLDINGS', lists: list('HOLDINGS', fx.holdings), expect: ['Held'] }),
    mk('holdings-empty', [1440], { hash: 'screener?u=HOLDINGS', lists: list('HOLDINGS', fx.holdings_empty), expect: ['No holdings are saved, so there is nothing to list.'] }),
    mk('deals-address', [], { hash: 'screener?p=followed&u=DEALS', listKey: 'NIFTY50', lists: list('NIFTY50', fx.complete), expect: ['Nifty 50'] }),   // the old address reads only the default list (a read of DEALS has no fixture and fails the run)
    mk('us', [1440], { hash: 'screener?c=all&u=SP500_US', press: true, lists: list('SP500_US', fx.us), expect: base.us.expect, refuse: base.us.refuse }),
    mk('filters', [1440, 768], { hash: base.filters.hash, lists: list('NIFTY50', fx.complete) }),
    mk('presets', [1440], { hash: 'screener?p=dividend&u=NIFTY50', lists: list('NIFTY50', fx.complete) }),
    mk('sorted', [1440], { hash: 'screener?s=ret_1y.desc&u=NIFTY50', lists: list('NIFTY50', fx.complete) }),
    mk('search', [1440], { hash: 'screener?q=sample-c&u=NIFTY50', lists: list('NIFTY50', fx.complete) }),
    mk('drawer', [1440, 768, 390], { late: true, drawer: 'in', answers: researchAnswers('drawer'), lists: list('NIFTY50', fx.complete) }),
    mk('drawer-us', [1440], { late: true, drawer: 'us', hash: 'screener?u=SP500_US', press: true, lists: list('SP500_US', scFor('SP500_US', fx.us)) }),
    mk('drawer-leaves', [1440], { late: true, leaves: true, hash: 'screener?u=NIFTY50', lists: { NIFTY50: (n, st) => (st.leaveNow ? without(fx.pending, 'SAMPLE-A') : fx.pending) } }),
    mk('export', [1440], { export: true, lists: list('NIFTY50', fx.complete) }),
    mk('stopped', [1440], { stopped: true, lists: list('NIFTY50', fx.complete), expect: base.stopped.expect, state: stoppedState }),
    mk('stopped-drawer', [1440], { late: true, stopped: true, drawer: 'in', answers: researchAnswers('drawer'), lists: list('NIFTY50', fx.complete), state: stoppedState, expect: base.stopped.expect }),
    mk('address', [1440], { late: true, address: true, hash: base.filters.hash, lists: { NIFTY50: fx.complete, HOLDINGS: fx.holdings } }),
    mk('sample', [1440], { lists: list('NIFTY50', raw.sample), expect: [raw.sample.error] }),
    mk('hostile', [1440], { widths: [1440], lists: list('NIFTY50', raw.complete), expect: ['<img src=x onerror=alert(1)>'] })
  ];
}
const SC_PHONE = { complete: [390, 412], filling: [390], 'failed-refresh': [390, 412], filters: [390], 'big-list': [390], drawer: [390], 'stopped-drawer': [390], typing: [390] };   // the states looked at on a phone
async function runStage8b(browser, base, problems, shots) {
  const only = process.env.STAGE8B_ONLY ? process.env.STAGE8B_ONLY.split(',') : null;
  for (const def of sc8bDefs()) {
    if (only && !only.includes(def.name)) continue;
    def.widths = def.widths.concat(SC_PHONE[def.name] || []);
    for (const size of SIZES_8B.filter((s) => def.widths.includes(s[0]))) {
      const st = scBuild(def); st.handler = scHandler(st); st.shots = shots;
      await checkOne(browser, base, 'screener', size, problems, shots, st);
    }
  }
}

// ===================== System health (stage 9, part B), the dedicated check: --stage9 =====================================================================================================
// Every fixture state of tests/fixtures/next/health.json at 1440 px (and a representative set at 1024, 768 and 390), plus the flows (a poll after 60 seconds with a changed answer, a hidden tab, leaving the
// page, a failed read and Try again, Refresh, approvals off, the state read failing, a fold that survives a poll), all in a browser whose own zone is New York, under strict request rules:
//  - any request that is not a same-origin GET fails the run; so does any request other than a GET of the shell's own files, the shell's own reads (state, approvals, freshness, search) and the four
//    health reads (health, freshness, integration, approvals); so does a GET with no fixture;
//  - the reads are counted for every minute of every flow and fail the run above the documented figure (H9_PER_MINUTE);
//  - what is on the page is held to the rules of the page (no "clear" look beside a banner or a "not counted" line, no "Nothing needs you", no control that reads like an order, only the tags and
//    attributes the page makes, every time in IST, a Stop control in every state);
//  - Chromium's own JS coverage is measured over the whole run, and the run fails if a function of pages/health.js, pages/health-view.js or pages/health-model.js was never called (the figure is printed).
// Pictures (--stage9 --shots) go only to docs/design/rebuild/stage9, from the fixtures only, at twice the pixel density.
const H9_PAGE_READS = ['/api/health', '/api/freshness', '/api/integration', '/api/approvals'];
const H9_SHELL_READS = ['/api/state', '/api/approvals', '/api/freshness', '/api/search'];
// The documented figure: while the tab is shown, in any 60 seconds, the page reads each of its four things once and the shell's own header reads the state, the approvals and the freshness once (the page shares the state read with the
// shell: at worst one more). So the four paths together are read 6 times a minute at the most, 4 of them the page's own.
const H9_PER_MINUTE = { '/api/health': 1, '/api/integration': 1, '/api/freshness': 2, '/api/approvals': 2, '/api/state': 2 };
const H9_PER_MINUTE_TOTAL = 6;   // /api/health + /api/integration + /api/freshness + /api/approvals together
const H9_TZ = 'America/New_York';
const H9_ORDER_ALLOWED = [];   // control texts that may hold an order word, each exactly: none (Refresh, Try again, and the folds' "OK · 17 sources")
const H9_TAGS = ['div', 'p', 'ul', 'ol', 'li', 'span', 'strong', 'h2', 'h3', 'section', 'button', 'details', 'summary', 'meter'];   // the only elements the page makes
// Times the engine wrote into its own sentences without a zone (the page copies them as the engine gave them); every other time on the page is followed by IST.
const H9_ENGINE_TIMES = [/Integration: (?:ok|failed|nothing checked|not run yet|result file unreadable)[^.]*? \d{1,2}:\d{2}(?! IST)/, /one saved read at the close \(15:35–15:50\)/, /\(expected by \d{1,2}:\d{2}(?: that day)?\)/];
const H9_WIDE = ['healthy', 'halted', 'day_brake', 'day_brake_unknown', 'damaged_money', 'unknown', 'unreadable', 'canary_failed', 'logins_stopped', 'nothing_recorded', 'failed_reads', 'hostile', 'unknown_status'];   // also at 1024, 768 and 390
// state -> the widths a picture is made at; the same table as tests/test_next_stage9_folder.py. Flow pictures (the fold, open) are listed in H9_FLOW_SHOTS.
const H9_SHOTS = { healthy: [1440, 1024, 390], halted: [1440, 768, 390], day_brake: [1440], damaged_money: [1440], unknown: [1440], unreadable: [1440], canary_failed: [1440], flag_left: [1440], canary_skipped: [1440], logins_stopped: [1440],
  nothing_recorded: [1440, 390], failed_reads: [1440, 390], hostile: [1440], failing: [1440], closed_dead: [1440], closed_seen: [1440], unknown_status: [1440] };
const H9_FLOW_SHOTS = [['fold_open', 1440], ['fold_open', 390]];
const H9_CLIP = 1800;   // CSS pixels: a picture shows at most the top of the page this tall
const h9File = (name, w) => path.join(SHOTS_DIR9, `health-${name}-${w}.jpg`);
const h9Raw = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'health.json'), 'utf8'));

// ---- the function coverage of the page's three files, from Chromium's own JS coverage ----------------------------------------------------------------------------------------------------------------
const H9_COVERED = ['/next/static/pages/health.js', '/next/static/pages/health-view.js', '/next/static/pages/health-model.js'];
function h9Coverage(covered) {
  covered = covered || H9_COVERED;
  const fns = new Map(), bytes = new Map(), sources = new Map();
  const add = (entries) => {
    for (const e of entries) {
      const url = (() => { try { return new URL(e.url).pathname; } catch (x) { return ''; } })();
      if (!covered.includes(url) || typeof e.source !== 'string') continue;
      sources.set(url, e.source);
      if (!bytes.has(url)) bytes.set(url, new Uint8Array(e.source.length));
      const hit = bytes.get(url), page = new Uint8Array(e.source.length), all = [];
      for (const f of e.functions) {
        const r0 = f.ranges[0], key = `${url}:${r0.startOffset}:${r0.endOffset}`;
        const g = fns.get(key) || { url, name: f.functionName || '(anonymous)', start: r0.startOffset, end: r0.endOffset, count: 0 };
        g.count += r0.count; fns.set(key, g);
        for (const r of f.ranges) all.push(r);
      }
      all.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);   // (an outer range first, so a nested range with a count of 0 takes its bytes back)
      for (const r of all) page.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
      for (let i = 0; i < page.length; i++) if (page[i]) hit[i] = 1;   // (the union over every page of the run)
    }
  };
  return {
    async start(page) { await page.coverage.startJSCoverage({ resetOnNavigation: false }); },
    async sample(page) { add(await page.coverage.stopJSCoverage()); await page.coverage.startJSCoverage({ resetOnNavigation: false }); },   // (before a reload or a leave: what ran so far is kept)
    async finish(page) { add(await page.coverage.stopJSCoverage()); },
    report() {
      const per = {}, never = [];
      for (const g of fns.values()) {
        const o = per[g.url] = per[g.url] || { total: 0, called: 0 };
        o.total++; if (g.count > 0) o.called++; else never.push(`${g.url.split('/').pop()}:${(sources.get(g.url) || '').slice(0, g.start).split('\n').length} ${g.name}`);
      }
      let total = 0, called = 0; for (const o of Object.values(per)) { total += o.total; called += o.called; }
      let all = 0, hit = 0; for (const [u, arr] of bytes) { all += arr.length; for (let i = 0; i < arr.length; i++) hit += arr[i]; }
      const files = covered.filter((u) => per[u]).map((u) => `${u.split('/').pop()} ${per[u].called}/${per[u].total}`).join(', ');
      return { total, called, never, missing: covered.filter((u) => !per[u]).map((u) => u.split('/').pop()), line: `${called} of ${total} functions called (${files}); ${all ? (100 * hit / all).toFixed(1) : '0'}% of the source's bytes ran` };
    }
  };
}

// ---- the request rules: the handler of every stage 9 page ------------------------------------------------------------------------------------------------------------------------------------------------
function h9Handler(st) {
  return (origin, fail) => (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname;
    if (u.origin !== origin) { fail(`blocked request to another host ${r.method()} ${r.url()}`); return route.abort(); }
    if (r.method() !== 'GET') { fail(`blocked ${r.method()} ${p}: the page only reads`); return route.abort(); }
    if (!p.startsWith('/api/')) {
      if (!shellFile(p, u.search)) fail(`a request that is not one of the shell's files: GET ${p}${u.search}`);
      return route.continue();
    }
    const n = st.log.filter((l) => l.path === p).length;
    st.log.push({ method: r.method(), path: p, search: u.search, t: Date.now() });
    if (!(H9_PAGE_READS.includes(p) || H9_SHELL_READS.includes(p)) || u.search) fail(`a request outside the allowed list: GET ${p}${u.search}`);
    const a = st.answers[p];
    if (a === undefined) { fail(`no fixture for GET ${p}${u.search}`); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no fixture"}' }); }
    const v = typeof a === 'function' ? a(n) : a;
    if (v && v.__error) return route.fulfill({ status: v.__error.status, contentType: 'application/json', body: JSON.stringify({ error: v.__error.message }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
  };
}
// the reads of the four paths and the state in a stretch of the log: returns problems against the documented figure for one minute
function h9MinuteProblems(entries, what) {
  const by = {}; for (const l of entries) by[l.path] = (by[l.path] || 0) + 1;
  const out = [];
  for (const [p, max] of Object.entries(H9_PER_MINUTE)) if ((by[p] || 0) > max) out.push(`${what}: ${by[p]} reads of ${p} in one minute, the documented figure is ${max}`);
  const four = H9_PAGE_READS.reduce((n, p) => n + (by[p] || 0), 0);
  if (four > H9_PER_MINUTE_TOTAL) out.push(`${what}: ${four} reads of the four health paths in one minute, the documented figure is ${H9_PER_MINUTE_TOTAL}`);
  const other = Object.keys(by).filter((p) => !(p in H9_PER_MINUTE) && p !== '/api/search'); if (other.length) out.push(`${what}: reads of ${other.join(', ')}`);
  return out;
}

// ---- what every state's page must hold (on top of health9Checks) ---------------------------------------------------------------------------------------------------------------------------------------------
async function health9Strict(page, st, width, fail) {
  const stop = await page.evaluate(() => { const b = document.getElementById('stop'); if (!b) return null; const r = b.getBoundingClientRect(); return { text: b.textContent.replace(/\s+/g, ' ').trim(), disabled: b.disabled, ok: r.width > 0 && r.height > 0 }; });
  if (!stop || !stop.ok) fail('the Stop control is not on the screen');
  else if (st.stopped && !/Stopped/.test(stop.text)) fail(`trading is stopped but the shell's control reads "${stop.text}", not "Stopped"`);
  else if (!st.stopped && (/Stopped/.test(stop.text) || stop.disabled)) fail(`trading is not stopped but the Stop control reads "${stop.text}" (disabled: ${stop.disabled})`);
  const f = await page.evaluate(() => {
    const page = document.querySelector('#page'), css = getComputedStyle(document.documentElement);
    const colour = (v) => { const e = document.createElement('i'); e.style.color = `var(${v})`; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; };
    const needs = page.querySelector('.hl-needs'), ns = needs ? getComputedStyle(needs) : null, head = page.querySelector('[data-role="needs"]');
    const label = (e) => ((e.textContent || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('title') || '')).replace(/\s+/g, ' ').trim();
    return {
      text: page.textContent, aria: [...page.querySelectorAll('[aria-label],[title]')].map((e) => (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('title') || '')).join(' | '),
      needs: needs ? { tone: needs.getAttribute('data-tone'), state: needs.getAttribute('data-state'), colour: ns.color, border: ns.borderLeftColor, text: head ? head.textContent.trim() : null } : null,
      profit: colour('--profit'), banners: page.querySelectorAll('.hl-banner').length, notCounted: page.querySelectorAll('[data-role="not-counted"] li').length,
      controls: [...page.querySelectorAll('button, summary, a, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])')].map(label),
      tags: [...new Set([...page.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()))],
      attrs: [...page.querySelectorAll('*')].flatMap((e) => [...e.attributes].map((a) => a.name).filter((n) => /^on/i.test(n) || ['style', 'href', 'src', 'srcdoc', 'action', 'formaction', 'xlink:href'].includes(n.toLowerCase()))),
      chips: [...page.querySelectorAll('.hl-chip')].filter((c) => !c.querySelector('.hl-word') || !c.querySelector('.hl-glyph[aria-hidden="true"]') || !c.querySelector('.hl-word').textContent.trim() || !c.querySelector('.hl-glyph').textContent.trim()).length,
      tones: [...page.querySelectorAll('[data-tone="loss"],[data-tone="warning"],[data-tone="profit"]')].filter((e) => e.textContent.replace(/[✕⚠✓?◷↷–▸▾·]/g, '').trim() === '' && !e.querySelector('meter')).length,
      live: [...page.querySelectorAll('[data-role="live"]')].map((e) => [e.getAttribute('role'), e.getAttribute('aria-live')])
    };
  });
  // the look: never the profit look (the profit tone, the profit colour) while a banner or a "not counted" line is on the page, nor when the engine's number is not a count above nothing
  const a = h9Raw()[st.name], given = a.health && typeof a.health.needs_you === 'number' ? a.health.needs_you : null;
  if (f.needs) {
    const looksFine = f.needs.tone === 'profit' || f.needs.state === 'clear' || f.needs.colour === f.profit || f.needs.border === f.profit;
    if (looksFine && (f.banners || f.notCounted)) fail(`the top line has the profit look beside ${f.banners} banner(s) and ${f.notCounted} "not counted" line(s)`);
    if (looksFine && (given === null || given > 0 || st.name === 'failed_reads')) fail(`the top line has the profit look although the engine's number is ${given === null ? 'not a count' : given}`);
    const held = a.integration && typeof a.integration.canary === 'string' && a.integration.canary.trim() !== '';
    if (looksFine && held) fail('the top line looks clear while the engine says buys are held by the pre-market check');
  } else fail('the top line (.hl-needs) is not on the page');
  // "NSE is open." is a fact only when the engine says its holiday list was read
  const cal = a.freshness && a.freshness.calendar, said = /NSE is (?:open|closed)\./.test(f.text);
  if (said && !(cal && cal.known === true)) fail('the page says "NSE is open/closed." as a fact although the engine did not say its holiday list was read');
  if (!said && cal && cal.known === true && a.freshness && typeof a.freshness.market_open === 'boolean' && a.health && !a.health.__error) fail('the page does not say whether NSE is open although the engine did and read its holiday list');
  if (/nothing needs you|all clear|all good|everything (?:is )?(?:fine|ok|healthy)|no action needed/i.test(f.text + ' ' + f.aria)) fail('the page says that nothing needs the person');
  f.controls.forEach((t) => { if (scOrderish(t) && !H9_ORDER_ALLOWED.includes(t)) fail(`a control reads like an order: "${t.slice(0, 60)}"`); });
  f.tags.filter((t) => !H9_TAGS.includes(t)).forEach((t) => fail(`the page holds a <${t}> element, which the page never makes`));
  f.attrs.forEach((n) => fail(`an element of the page has the attribute ${n}`));
  if (st.name === 'hostile') {
    if ((f.text.split('<img src=x onerror=alert(1)>').length - 1) < 4) fail('the hostile text is not on the page, as text, at least four times');
    if (await page.locator('#page img, #page iframe, #page script, #page object, #page embed, #page svg, #page style, #page link').count()) fail('hostile text became an element');
  }
  if (f.chips) fail(`${f.chips} status chip(s) without a word and a symbol`);
  if (f.tones) fail(`${f.tones} item(s) carry a tone with no words`);
  if (f.live.length !== 1 || f.live[0][0] !== 'status' || f.live[0][1] !== 'polite') fail(`the live region is ${JSON.stringify(f.live)}, not exactly one role=status, aria-live=polite`);
  // times: all in IST, whatever the browser's zone (it is New York here); no 12-hour clock, no other zone
  let t = f.text.replace(/\d{1,2}:\d{2}\s?[–-]\s?\d{1,2}:\d{2} IST/g, ' '); for (const re of H9_ENGINE_TIMES) t = t.replace(new RegExp(re.source, 'g'), ' ');   // (a schedule "09:15–18:30 IST" names its zone once, at the end)
  (t.match(/\b\d{1,2}:\d{2}\b(?! IST)/g) || []).slice(0, 3).forEach((x) => fail(`a time without IST: ${x} (in "${t.slice(Math.max(0, t.indexOf(x) - 40), t.indexOf(x) + 20).replace(/\s+/g, ' ')}")`));
  if (/\b(?:AM|PM|GMT|UTC|EST|EDT|PST|PDT)\b|New York/.test(f.text)) fail('the page names a time zone or a 12-hour clock that is not IST');
  // the folds: native summaries at least 44 px, reached by Tab with a visible outline, opened and shut from the keyboard; nothing hidden from the count
  const sums = await page.evaluate(() => [...document.querySelectorAll('#page summary')].map((s) => { const r = s.getBoundingClientRect(); return { h: Math.round(r.height), w: Math.round(r.width), text: s.textContent.replace(/\s+/g, ' ').trim(), rows: s.parentElement.querySelectorAll('li.hl-row').length, open: s.parentElement.open }; }));
  sums.forEach((x) => { if (x.h < 44 || x.w < 44) fail(`a fold's summary is ${x.w}x${x.h}`); if (x.open) fail('a fold is open before anyone opened it'); const m = /(\d+) sources?$/.exec(x.text); if (!m || Number(m[1]) !== x.rows) fail(`a fold says "${x.text}" and holds ${x.rows} sources`); });
  const engineRows = a.health && Array.isArray(a.health.sources) ? a.health.sources.length : 0;
  const rows = await page.evaluate(() => document.querySelectorAll('#page li.hl-row').length);
  if (rows !== engineRows) fail(`the page lists ${rows} sources, the engine sent ${engineRows}`);
  // nothing that needs attention is ever inside a closed fold: a fold holds only OK and Not configured sources, none of them with a back-off line (a source with one keeps its group open)
  const closed = await page.evaluate(() => [...document.querySelectorAll('#page details')].filter((d) => !d.open).map((d) => ({ group: d.getAttribute('data-fold-group'), chips: [...d.querySelectorAll('li.hl-row .hl-state .hl-word')].map((x) => x.textContent.trim()), backoff: /Back-off:/.test(d.textContent), rows: d.querySelectorAll('li.hl-row').length })));
  closed.forEach((d) => {
    if (d.group !== 'ok' && d.group !== 'off') fail(`a fold of the "${d.group}" group is closed (only OK and Not configured may be folded)`);
    d.chips.filter((c) => c !== 'OK' && c !== 'Not configured').forEach((c) => fail(`a closed fold holds a source that reads "${c}"`));
    if (d.chips.length !== d.rows) fail(`a closed fold has ${d.rows} sources and ${d.chips.length} status words`);
    if (d.backoff) fail('a closed fold holds a source with a back-off line');
  });
  const first = await page.evaluate(() => { const g = [...document.querySelectorAll('#page .hl-group')]; return g.map((e) => e.tagName.toLowerCase()); });
  const seenFold = first.indexOf('details'); if (seenFold >= 0 && first.slice(seenFold).some((x) => x !== 'details')) fail(`a group that needs attention comes after a folded one: ${first.join(',')}`);
  if (sums.length) {
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.scrollTo(0, 0); });
    const got = new Set(); let bad = null;
    for (let k = 0; k < 120 && got.size < sums.length; k++) {
      await page.keyboard.press('Tab');
      const s = await page.evaluate(() => { const e = document.activeElement; if (!e || e.tagName !== 'SUMMARY') return null; const cs = getComputedStyle(e); return { id: e.getAttribute('data-fold'), style: cs.outlineStyle, w: parseFloat(cs.outlineWidth) }; });
      if (s) { got.add(s.id); if (s.style === 'none' || !(s.w > 0)) bad = s.id; }
    }
    if (got.size < sums.length) fail(`Tab reached ${got.size} of the ${sums.length} folds' summaries`);
    if (bad) fail(`the summary of the "${bad}" fold has no visible outline when focused`);
    const sum = page.locator('#page summary').first(), det = page.locator('#page details').first();
    await sum.focus(); await page.keyboard.press('Enter');
    if (!(await det.evaluate((d) => d.open))) fail('Enter on a summary did not open its fold');
    await page.keyboard.press('Enter');
    if (await det.evaluate((d) => d.open)) fail('Enter on an open summary did not shut its fold');
  }
}

// ---- the state runs ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
function h9Build(name, cov) {
  const raw = h9Raw(), a = raw[name];
  const allow = name === 'failed_reads' ? [{ path: '/api/health', status: 500 }, { path: '/api/freshness', status: 500 }, { path: '/api/integration', status: 500 }] : [];
  const widths = H9_SHOTS[name] || [];
  const st = { name, answers: healthAnswers(name), allow, log: [], stage9: true, coverage: cov, timezone: H9_TZ, scale: SHOTS ? 2 : 1, quality: QUALITY9, clip: H9_CLIP,
    stopped: !!(a.state && typeof a.state === 'object' && a.state.halt), clock: name === 'closed_seen' || name === 'closed_dead' ? HEALTH_EVENING : HEALTH_NOW,
    shoot: (w) => widths.includes(w), shotFile: (w) => h9File(name, w) };
  st.handler = h9Handler(st);
  return st;
}
const H9_SIZES = { 1440: [1440, 900], 1024: [1024, 768], 768: [768, 1024], 390: [390, 844] };

// ---- the flows: a page in its own browser context, the clock installed (time moves only when the flow moves it) ---------------------------------------------------------------------------------------
async function h9Open(browser, base, problems, flow, o) {
  o = o || {};
  const width = o.width || 1440, origin = new URL(base).origin, label = `health/flow ${flow} @${width}`;
  const ctx = await browser.newContext({ viewport: { width, height: H9_SIZES[width][1] }, timezoneId: H9_TZ, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await ctx.newPage();
  const fail = (msg) => problems.push(`${label}: ${msg}`);
  const st = { name: o.state || 'healthy', answers: healthAnswers(o.state || 'healthy'), log: [], allow: o.allow || [] };
  const allowed = (url, status) => { try { return st.allow.some((x) => x.path === new URL(url).pathname && (status === undefined || x.status === status)); } catch (e) { return false; } };
  const seen = new Set();
  page.on('console', (m) => { if (m.type() !== 'error') return; const url = m.location().url || ''; if (o.policy && /Content Security Policy/.test(m.text())) return; if (allowed(url) && /\b([45]\d\d)\b/.test(m.text())) return; if (isFavicon(url)) return; fail(`console error: ${m.text()} (${url})`); });   // (o.policy: the policy flow breaks the policy on purpose and sees the browser refuse)
  page.on('pageerror', (e) => fail(`page error: ${e.message}`));
  page.on('response', (r) => { if (r.status() < 400 || new URL(r.url()).origin !== origin || isFavicon(r.url())) return; if (allowed(r.url(), r.status())) { seen.add(new URL(r.url()).pathname + ':' + r.status()); return; } fail(`HTTP ${r.status()} ${r.url()}`); });
  page.on('requestfailed', (r) => { if (o.policy && r.failure() && r.failure().errorText === 'csp') return; if (!isFavicon(r.url())) fail(`request failed ${r.method()} ${r.url()} ${r.failure() && r.failure().errorText}`); });
  await page.route('**/*', h9Handler(st)(origin, fail));
  if (o.patch) o.patch(st.answers);   // (the answers of the very first read: nothing here reloads a page, so a flow that needs a failing read starts with it)
  await h9Cov.start(page);
  await page.clock.install({ time: new Date(o.clock || HEALTH_NOW) });
  await page.goto(`${base}/next#${o.hash || 'health'}`, { waitUntil: 'load', timeout: 30000 });
  if (!o.noHeader) await page.waitForFunction(() => { const m = document.getElementById('mode'); return m && m.textContent && !/Checking the engine/.test(m.textContent); }, null, { timeout: 20000 }).catch(() => fail('the header never left "Checking the engine"'));
  await page.waitForFunction(() => !document.querySelector('#page [data-state="loading"]') && document.querySelector('#page [data-section]'), null, { timeout: 8000 }).catch(() => fail('the page never left "Loading…"'));
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(now + 1000));   // from here time moves only when the flow moves it
  const f = { page, ctx, st, fail, label, width, seen };
  f.pause = (ms) => page.waitForTimeout(ms || 250);
  f.run = async (ms) => { await page.clock.runFor(ms); await f.pause(300); };
  f.mark = () => st.log.length;
  f.since = (m) => st.log.slice(m);
  f.counts = (m) => { const by = {}; for (const l of st.log.slice(m)) by[l.path] = (by[l.path] || 0) + 1; return by; };
  f.minute = async (what) => { const m = f.mark(); await f.run(60000); h9MinuteProblems(f.since(m), `${label}, ${what}`).forEach((p) => problems.push(p)); return f.counts(m); };
  f.text = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
  f.hide = async (hidden) => { await page.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, hidden); await f.pause(400); };
  f.close = async () => { await h9Cov.finish(page); for (const a of st.allow) if (!seen.has(a.path + ':' + a.status)) fail(`the expected ${a.status} answer for ${a.path} never arrived`); await ctx.close(); };
  f.expect = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fail(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
  return f;
}
let h9Cov = null;   // the coverage collector of the run in progress
const h9Only = (counts) => Object.keys(counts).sort();
const H9_FOUR = H9_PAGE_READS.slice().sort();

// a poll after 60 seconds with a changed answer: one announcement, and not one for a poll that changes nothing
async function h9FlowPoll(browser, base, problems) {
  const f = await h9Open(browser, base, problems, 'poll');
  await f.page.evaluate(() => { const live = document.querySelector('[data-role="live"]'); window.__said = [live.textContent]; new MutationObserver(() => { window.__said.push(live.textContent); }).observe(live, { childList: true, characterData: true, subtree: true }); });
  const said = () => f.page.evaluate(() => window.__said);
  f.expect('the first announcement', await said(), ['Needs you: 0.']);
  let c = await f.minute('a poll that changes nothing');
  f.expect('the four reads of a poll', H9_FOUR.filter((p) => (c[p] || 0) >= 1), H9_FOUR); if (c['/api/health'] !== 1 || c['/api/integration'] !== 1) f.fail(`a poll read health ${c['/api/health']} times and the pre-market check ${c['/api/integration']} times, not once each`);
  f.expect('a poll that changes nothing announces nothing', await said(), ['Needs you: 0.']);
  const changed = h9Raw().failing.health, was = h9Raw().healthy.health;
  f.st.answers['/api/health'] = changed;
  c = await f.minute('a poll that changes the answer');
  const head = await f.text('[data-role="needs"]');
  if (head !== `Needs you: ${changed.needs_you}`) f.fail(`after the poll the top line reads "${head}"`);
  f.expect('a changed needs-you number is announced once', await said(), ['Needs you: 0.', `Needs you: ${changed.needs_you}.`]);
  await f.minute('a second poll, the answer as before'); f.expect('the same answer again announces nothing', await said(), ['Needs you: 0.', `Needs you: ${changed.needs_you}.`]);
  if (!/Failing/.test(await f.text('[data-section="hl-sources"]'))) f.fail('the sources do not show the changed answer');
  f.st.answers['/api/health'] = was; await f.minute('the answer back'); f.expect('a number that fell is announced once', await said(), ['Needs you: 0.', `Needs you: ${changed.needs_you}.`, 'Needs you: 0.']);
  if (await f.page.evaluate(() => document.getElementById('stop').disabled)) f.fail('the Stop control is off on a day with no stop');
  await f.close();
}
// a hidden tab reads nothing; coming back reads once and goes on
async function h9FlowHidden(browser, base, problems) {
  const f = await h9Open(browser, base, problems, 'hidden');
  await f.hide(true);
  let m = f.mark();
  for (let i = 0; i < 4; i++) await f.run(60000);
  const hid = f.since(m).filter((l) => H9_PAGE_READS.includes(l.path) || l.path === '/api/state');
  if (hid.length) f.fail(`${hid.length} reads while the tab was hidden: ${hid.map((l) => l.path).join(' ')}`);
  m = f.mark(); await f.hide(false); await f.pause(400);
  const back = f.counts(m);
  if (back['/api/health'] !== 1 || back['/api/integration'] !== 1 || !back['/api/freshness'] || !back['/api/approvals']) f.fail(`coming back to the tab read ${JSON.stringify(back)}, not each of the four once`);
  const c = await f.minute('after coming back'); if (c['/api/health'] !== 1) f.fail('the poll did not go on after the tab came back');
  await f.close();
}
// leaving the page stops its reads; coming back reads once
async function h9FlowLeave(browser, base, problems) {
  const f = await h9Open(browser, base, problems, 'leave');
  await f.page.evaluate(() => { location.hash = '#gallery'; });
  await f.page.waitForFunction(() => document.getElementById('title').textContent !== 'System health', null, { timeout: 8000 }).catch(() => f.fail('could not leave the page'));
  await f.pause(600);
  const m = f.mark();
  for (let i = 0; i < 3; i++) { const k = f.mark(); await f.run(60000); h9MinuteProblems(f.since(k), `${f.label}, away`).forEach((p) => problems.push(p)); }
  const gone = f.counts(m); if (gone['/api/health'] || gone['/api/integration']) f.fail(`the page's own reads went on after it was left: ${JSON.stringify(gone)}`);
  const n = f.mark(); await f.page.evaluate(() => { location.hash = '#health'; });
  await f.page.waitForSelector('#page [data-section="hl-summary"]', { timeout: 8000 }).catch(() => f.fail('coming back did not draw the page')); await f.pause(500);
  const back = f.counts(n); if (back['/api/health'] !== 1 || back['/api/integration'] !== 1) f.fail(`coming back read health ${back['/api/health']} times and the pre-market check ${back['/api/integration']} times, not once each`);
  await f.close();
}
// the second tab (Settings): the Settings tab draws it and writes tab=settings, System health's own reads stop while it is shown and come back with the Health tab; an address with tab=settings opens it
// straight; nothing but GETs leave (the handler fails any other request). The Settings page's own flows and pictures are the --stage9s check.
async function h9FlowTabs(browser, base, problems) {
  const f = await h9Open(browser, base, problems, 'tabs');
  await f.page.click('button[data-tab="settings"]');
  await f.page.waitForSelector('#page [data-section="st-order"] [data-role="order-live"]:not([hidden])', { timeout: 8000 }).catch(() => f.fail('the Settings tab did not draw the Order mode card'));
  f.expect('the address after choosing Settings', await f.page.evaluate(() => location.hash), '#health?tab=settings');
  f.expect('the sections of Settings', await f.page.evaluate(() => [...document.querySelectorAll('#page [data-section]')].map((s) => s.getAttribute('data-section'))), ['st-order', 'st-enable', 'st-budget', 'st-safeguards', 'st-alerts', 'st-watch', 'st-emails', 'st-tools', 'st-appearance', 'st-readonly']);
  f.expect('the selected tab', await f.page.evaluate(() => [...document.querySelectorAll('button[data-tab]')].filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.getAttribute('data-tab'))), ['settings']);
  const text = await f.page.evaluate(() => document.querySelector('#page').textContent);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /Paper trading only/, /Execute/, /Enable trading/]) if (bad.test(text)) f.fail(`the Settings text holds ${bad}`);
  const m = f.mark(); for (let i = 0; i < 3; i++) await f.run(60000);   // (a minute at a time: a request begun at a tick is answered before the next one)
  const away = f.counts(m);
  if (away['/api/health'] || away['/api/integration']) f.fail(`System health went on reading while Settings was shown: ${JSON.stringify(away)}`);
  await f.page.click('button[data-tab="health"]');
  await f.page.waitForSelector('#page [data-section="hl-summary"]', { timeout: 8000 }).catch(() => f.fail('the Health tab did not bring the page back'));
  f.expect('the address after choosing System health', await f.page.evaluate(() => location.hash), '#health');
  await f.pause(800);   // (the page's reads are answered before the context goes: a read cut off by the close is not a failure of the page)
  await f.close();
  const g = await h9Open(browser, base, problems, 'tabs-address', { hash: 'health?tab=settings&card=st-enable' });
  g.expect('the tab an address names', await g.page.evaluate(() => [...document.querySelectorAll('button[data-tab]')].filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.getAttribute('data-tab'))), ['settings']);
  g.expect('the card an address names has the focus', await g.page.evaluate(() => (document.activeElement && document.activeElement.closest('[data-section]') || { getAttribute: () => null }).getAttribute('data-section')), 'st-enable');
  if (g.counts(0)['/api/health']) g.fail('System health was read although Settings was asked for');
  await g.pause(800);
  await g.close();
}
// a failed read says so on its own section with the engine's reason and a Try again; it is never read again by itself; Try again makes exactly one read
async function h9FlowFailed(browser, base, problems) {
  const bad = { __error: { status: 500, message: 'The engine could not answer (sample).' } };
  const f = await h9Open(browser, base, problems, 'failed', { allow: [{ path: '/api/integration', status: 500 }], patch: (a) => { a['/api/integration'] = bad; } });
  await f.page.waitForSelector('#page [data-section="hl-canary"][data-state="error"]', { timeout: 8000 }).catch(() => f.fail('the failed read did not show on its section')); await f.pause(500);
  const sec = await f.text('[data-section="hl-canary"]'); if (!sec || !sec.includes('Could not load this. The engine could not answer (sample).')) f.fail(`the failed section says "${sec}"`);
  if ((await f.page.locator('#page button[data-retry="hl-canary"]').count()) !== 1) f.fail('the failed section has no single Try again');
  if ((await f.page.locator('#page [data-section][data-state="error"]').count()) !== 1) f.fail('one failed read took another section with it');
  if (!(await f.text('[data-role="live"]') || '').includes('Could not read the pre-market check')) f.fail('the failure was not announced');
  const says = await f.text('[data-role="live"]');
  const m = f.mark(); await f.run(60000); await f.run(60000);
  if (f.counts(m)['/api/integration']) f.fail('the failed read was read again by itself');
  if (await f.text('[data-role="live"]') !== says) f.fail('the failure was announced again by a poll');
  f.st.answers['/api/integration'] = h9Raw().healthy.integration;
  const k = f.mark(); await f.page.click('#page button[data-retry="hl-canary"]'); await f.pause(600);
  f.expect('Try again reads only what failed there', f.counts(k), { '/api/integration': 1 });
  if (!/Integration: ok 08:35/.test(await f.text('[data-section="hl-canary"]') || '')) f.fail('Try again did not bring the section back');
  if (await f.page.locator('#page [data-state="error"]').count()) f.fail('a section is still in the error state after Try again');
  // a read that fails AFTER a good one keeps the last good answer on screen, says when it was read and how long ago, and gives the reason and a Try again
  f.st.answers['/api/integration'] = bad; await f.run(60000);
  const kept = await f.text('[data-section="hl-canary"]') || '';
  if (!/Integration: ok 08:35/.test(kept) || !/Could not read the pre-market check at \d{1,2}:\d{2} IST: The engine could not answer \(sample\)\./.test(kept) || !/Showing what was read at \d{1,2}:\d{2} IST \(1 min ago\)\./.test(kept)) f.fail(`a failed read after a good one says "${kept.slice(0, 400)}"`);
  if ((await f.page.locator('#page button[data-retry="hl-canary"]').count()) !== 1) f.fail('the kept answer has no single Try again');
  await f.close();
}
// Refresh reads the four once each, the failed one included
async function h9FlowRefresh(browser, base, problems) {
  const f = await h9Open(browser, base, problems, 'refresh');
  const m = f.mark(); await f.page.click('#page button[data-action="refresh"]'); await f.pause(700);
  const c = f.counts(m);
  f.expect('Refresh reads the four things once each', H9_FOUR.map((p) => c[p]), [1, 1, 1, 1]); if ((c['/api/state'] || 0) > 1) f.fail(`Refresh read the state ${c['/api/state']} times`);
  h9MinuteProblems(f.since(m), `${f.label}, one Refresh`).forEach((p) => problems.push(p));
  if (!/^Updated at \d{1,2}:\d{2} IST\.$/.test(await f.text('[data-role="live"]') || '')) f.fail(`Refresh announced "${await f.text('[data-role="live"]')}"`);
  await f.close();
}
// approvals off: a plain "no" from the engine (on: false) and the practice page's 403 are one fixed line, never an error
async function h9FlowApprovalsOff(browser, base, problems) {
  for (const mode of ['off', '403']) {
    const f = await h9Open(browser, base, problems, `approvals-${mode}`, { allow: mode === '403' ? [{ path: '/api/approvals', status: 403 }] : [], patch: (a) => { a['/api/approvals'] = mode === '403' ? { __error: { status: 403, message: 'Live approvals are not on this page.' } } : { on: false }; } });
    await f.page.waitForSelector('#page [data-role="approvals-off"]', { timeout: 8000 }).catch(() => f.fail('the page does not say the approvals are off')); await f.pause(500);
    const t = await f.text('[data-role="approvals-off"]'); if (t !== 'Approvals are off, so there are no money-file or waiting-raise notes to show.') f.fail(`the approvals-off line reads "${t}"`);
    if (await f.page.locator('#page [data-state="error"], #page button[data-retry]').count()) f.fail('approvals off is shown as an error');
    if (/approval/i.test(await f.text('[data-role="live"]') || '')) f.fail('approvals off was announced');
    await f.close();
  }
}
// the state read failing: "whether trading is stopped is not known", never "no stop"; Try again reads the state once
async function h9FlowStateFails(browser, base, problems) {
  const f = await h9Open(browser, base, problems, 'state-fails', { allow: [{ path: '/api/state', status: 500 }], noHeader: true, patch: (a) => { a['/api/state'] = { __error: { status: 500, message: 'The engine could not answer (sample).' } }; } });
  await f.page.waitForSelector('#page .hl-banner[data-kind="halt_unknown"]', { timeout: 8000 }).catch(() => f.fail('the page does not say that whether trading is stopped is not known')); await f.pause(500);
  const t = await f.text('[data-section="hl-summary"]');
  if (!t || !t.includes('Whether trading is stopped is not known.') || !t.includes('Could not read the stop and the day brake') || /Nothing needs you/i.test(t)) f.fail(`the summary says "${t}"`);
  if ((await f.page.locator('#page button[data-retry="hl-summary"]').count()) !== 1) f.fail('no single Try again beside the state that could not be read');
  const tone = await f.page.evaluate(() => { const e = document.querySelector('.hl-needs'); return e && [e.getAttribute('data-tone'), e.getAttribute('data-state')]; }); if (!tone || tone[0] === 'profit' || tone[1] === 'clear') f.fail(`the top line looks fine (${JSON.stringify(tone)}) with the stop not known`);
  if (!(await f.page.isVisible('#stop'))) f.fail('the Stop control is not on the screen');
  f.st.answers['/api/state'] = h9Raw().healthy.state;
  const k = f.mark(); await f.page.click('#page button[data-retry="hl-summary"]'); await f.pause(600);
  f.expect('Try again beside the state reads only the state', f.counts(k), { '/api/state': 1 });
  if (await f.page.locator('#page .hl-banner[data-kind="halt_unknown"]').count()) f.fail('the "not known" banner stayed after the state could be read');
  await f.close();
}

// a read that fails AFTER a good one: the last good number stays, is marked, and is never clear; the page says what is not known since when (each of the five reads)
async function h9FlowLaterFailure(browser, base, problems) {
  const bad = { __error: { status: 500, message: 'The engine could not answer (sample).' } };
  const reads = [['state', '/api/state', 'Whether trading is stopped is not known since', 'hl-summary'], ['approvals', '/api/approvals', 'Whether buys are off is not known since', 'hl-summary'], ['integration', '/api/integration', 'Whether buys are held by the pre-market check is not known since', 'hl-canary'],
    ['freshness', '/api/freshness', 'Whether the watch service is running is not known since', 'hl-watch'], ['health', '/api/health', 'The health report could not be read since', 'hl-summary']];
  for (const [name, route, line, home] of reads) {
    const f = await h9Open(browser, base, problems, `later-${name}`, { allow: [{ path: route, status: 500 }], noHeader: false });
    const box = () => f.page.evaluate(() => { const e = document.querySelector('.hl-needs'); return e && { state: e.getAttribute('data-state'), tone: e.getAttribute('data-tone'), glyph: e.querySelector('.hl-glyph').textContent.trim(), needs: document.querySelector('[data-role="needs"]').textContent.trim(), nc: [...document.querySelectorAll('[data-role="not-counted"] li')].map((l) => l.textContent.replace(/\s+/g, ' ').trim()), age: (document.querySelector('[data-role="needs-age"]') || {}).textContent || null }; });
    const first = await box(); if (!first || first.state !== 'clear') f.fail(`${name}: the page does not start clear (${JSON.stringify(first)})`);
    f.st.answers[route] = bad; await f.run(60000); await f.run(60000);
    const after = await box();
    if (!after) f.fail(`${name}: the top line is gone`);
    else {
      if (after.needs !== 'Needs you: 0') f.fail(`${name}: the last good number did not stay (${after.needs})`);
      if (after.state === 'clear' || after.tone === 'profit' || after.glyph === '✓') f.fail(`${name}: the top line still has the clear look after the read failed (${after.state}/${after.tone}/${after.glyph})`);
      if (!after.nc.some((t) => t.replace(/^⚠\s*/, '').startsWith(line) && /since \d{1,2}:\d{2} IST[.:]/.test(t))) f.fail(`${name}: no line "${line} <time> IST." in ${JSON.stringify(after.nc)}`);
      if (name === 'health' && !/^Last good read: \d{1,2}:\d{2} IST \(\d+ min ago\)$/.test(after.age || '')) f.fail(`health: the number is not marked with its age ("${after.age}")`);
    }
    if (!/Could not read/.test(await f.text(`[data-section="${home}"]`) || '')) f.fail(`${name}: ${home} does not say why`);
    f.st.answers[route] = h9Raw().healthy[name]; await f.page.click(`#page button[data-retry="${home}"]`); await f.pause(700);
    const back = await box(); if (!back || back.state !== 'clear') f.fail(`${name}: the clear look did not return once every read worked (${JSON.stringify(back)})`);
    await f.close();
  }
}
// the policy: the page's own document carries it, and three attacks of the final review are blocked at run time (Function built code, a form posted from pieces, a picture from another host)
async function h9FlowPolicy(browser, base, problems) {
  const f = await h9Open(browser, base, problems, 'policy', { policy: true });
  f.page.__cspExpected = true;   // (this page breaks the policy on purpose)
  const shell = await f.page.request.get(`${base}/next`), files = await f.page.request.get(`${base}/next/static/pages/health.js`), api = await f.page.request.get(`${base}/api/state`);
  if (shell.headers()['content-security-policy'] !== NEXT_CSP) f.fail(`the shell is served with the policy "${shell.headers()['content-security-policy']}"`);
  if (files.headers()['content-security-policy'] !== NEXT_CSP) f.fail('a /next file is served without the policy');
  if (api.headers()['content-security-policy'] !== undefined) f.fail('the API answer carries the policy');
  // The attacks run as the page's own code (a script file of this server's own origin, which the policy allows to run): DevTools evaluation is exempt from the eval rule, so page.evaluate could not show it.
  // N2: code built at run time (Function, Function.call, eval); N5: a form made from pieces and sent; N6: a picture from another host, by script and by markup; and markup with an inline handler.
  const attack = `
    window.__viol = []; window.__img = 'pending'; window.__res = {};
    document.addEventListener('securitypolicyviolation', function (e) { window.__viol.push(e.violatedDirective + ' | ' + e.blockedURI); }, true);
    try { window.__res.fn = String(new Function('return 40 + 2')()); } catch (e) { window.__res.fn = 'blocked: ' + e.name; }
    try { window.__res.ev = String(eval('40 + 2')); } catch (e) { window.__res.ev = 'blocked: ' + e.name; }
    try { window.__res.fn2 = String(Function.call(null, 'return 1')()); } catch (e) { window.__res.fn2 = 'blocked: ' + e.name; }
    var holder = document.createElement('div');
    holder.innerHTML = '<' + 'form method=post action=/api/kill-switch><button>x</button></' + 'form>'; document.body.appendChild(holder);
    try { holder.firstChild.requestSubmit(); window.__res.form = 'submitted'; } catch (e) { window.__res.form = 'blocked: ' + e.name; }
    var im = new Image(); im.onload = function () { window.__img = 'loaded'; }; im.onerror = function () { window.__img = 'blocked'; }; im.src = 'http://example.invalid/p.png';
    var h2 = document.createElement('div'); h2.innerHTML = '<' + 'img src=//example.invalid/q.png>'; document.body.appendChild(h2);
    var h3 = document.createElement('div'); h3.innerHTML = '<' + 'img src=data:image/gif;base64,R0lGODlhAQABAAAAACw= onload="window.__inline = 1" onerror="window.__inline = 1">'; document.body.appendChild(h3);
    window.__done = true;`;
  await f.page.route('**/next/static/attack-check.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: attack }));
  await f.page.evaluate(() => { const s = document.createElement('script'); s.src = '/next/static/attack-check.js'; document.head.appendChild(s); });
  await f.page.waitForFunction(() => window.__done === true, null, { timeout: 8000 }).catch(() => f.fail('the attack script never ran (the page cannot show the policy)'));
  await f.pause(600);
  const got = await f.page.evaluate(() => ({ viol: window.__viol || [], img: window.__img, res: window.__res || {}, inline: window.__inline === 1, still: location.pathname }));
  if (!/^blocked: EvalError/.test(got.res.fn || '') || !/^blocked: EvalError/.test(got.res.ev || '') || !/^blocked: EvalError/.test(got.res.fn2 || '')) f.fail(`code built at run time was not blocked: ${JSON.stringify(got.res)}`);
  if (!got.viol.some((v) => /^script-src/.test(v))) f.fail(`no script-src violation was reported: ${JSON.stringify(got.viol)}`);
  if (!got.viol.some((v) => /^form-action/.test(v)) || got.still !== '/next') f.fail(`the posted form was not blocked (${JSON.stringify(got.viol)}, now at ${got.still})`);
  if (got.img !== 'blocked' || !got.viol.some((v) => /^img-src.*example\.invalid\/p/.test(v)) || !got.viol.some((v) => /^img-src.*example\.invalid\/q/.test(v))) f.fail(`a picture from another host was not blocked (${got.img}, ${JSON.stringify(got.viol)})`);
  if (got.inline || !got.viol.some((v) => /^script-src-attr/.test(v))) f.fail(`an inline handler ran or was not reported (${got.inline}, ${JSON.stringify(got.viol)})`);
  await f.close();
}
// a fold the person opened (and the keyboard's place on it) survive a poll that redraws the sources; one they shut stays shut
async function h9FlowFold(browser, base, problems, shots, width) {
  const f = await h9Open(browser, base, problems, 'fold', { width, state: 'healthy' });
  const det = (k) => f.page.locator(`#page details[data-fold-group="${k}"]`), sum = (k) => f.page.locator(`#page summary[data-fold="${k}"]`);
  if ((await det('ok').count()) !== 1 || (await det('off').count()) !== 1) { f.fail('the OK and Not configured groups are not both folds'); await f.close(); return; }
  const isOpen = (k) => det(k).evaluate((d) => d.open);
  if ((await isOpen('ok')) || (await isOpen('off'))) f.fail('a fold starts open');
  await f.page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.scrollTo(0, 0); });
  for (let k = 0; k < 120; k++) { await f.page.keyboard.press('Tab'); if (await f.page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-fold') === 'ok')) break; }
  if (!(await f.page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-fold') === 'ok'))) f.fail('Tab never reached the OK fold');
  await f.page.keyboard.press('Enter'); await f.pause(200);
  if (!(await isOpen('ok'))) f.fail('Enter did not open the OK fold');
  if (shots && SHOTS) {   // (the picture is taken before any answer is changed: fixture values only; it starts at the sources, where the opened group is)
    const file = h9File('fold_open', width); fs.mkdirSync(path.dirname(file), { recursive: true }); await dismissToasts(f.page);
    const top = await f.page.evaluate(() => Math.max(0, Math.round(document.querySelector('[data-section="hl-sources"]').getBoundingClientRect().top + window.scrollY) - 70));
    await f.page.screenshot({ path: file, fullPage: true, type: 'jpeg', quality: QUALITY9, clip: { x: 0, y: top, width, height: Math.min(1700, await f.page.evaluate(() => document.documentElement.scrollHeight) - top) } }); shots.push(file);
  }
  f.st.answers['/api/health'] = (n) => { const h = h9Raw().healthy.health; h.sources.forEach((x) => { if (x.status === 'ok') x.detail = `read number ${n + 1}`; }); return h; };
  const textBefore = await f.text('#page [data-section="hl-sources"]');
  const over = await f.page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth })); if (over.doc > over.win) f.fail(`an open fold makes the page scroll sideways (${over.doc} > ${over.win})`);
  await f.run(60000);
  if ((await f.text('#page [data-section="hl-sources"]')) === textBefore) f.fail('the poll did not redraw the sources (the answer changed)');
  if (!(await isOpen('ok'))) f.fail('a poll shut the fold the person had opened');
  if (await isOpen('off')) f.fail('a poll opened a fold nobody opened');
  if (!(await f.page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-fold') === 'ok'))) f.fail('a poll took the keyboard off the fold it was on');
  await f.page.keyboard.press(' '); await f.pause(200); if (await isOpen('ok')) f.fail('Space did not shut the fold');
  await f.run(60000); if (await isOpen('ok')) f.fail('a poll opened a fold the person had shut');
  const n = (await f.page.locator('#page li.hl-row').count()); const want = h9Raw().healthy.health.sources.length; if (n !== want) f.fail(`the page holds ${n} sources, the engine sent ${want}`);
  await f.close();
}

// ---- the whole stage 9 run ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
async function runStage9(browser, base, problems, shots) {
  const only = process.env.STAGE9_ONLY ? process.env.STAGE9_ONLY.split(',') : null;
  h9Cov = h9Coverage();
  for (const name of Object.keys(h9Raw())) {
    if (only && !only.includes(name)) continue;
    const widths = H9_WIDE.includes(name) ? [1440, 1024, 768, 390] : [1440, 390];
    for (const w of widths) await checkOne(browser, base, 'health', H9_SIZES[w], problems, shots, h9Build(name, h9Cov));
  }
  if (!only || only.includes('flows')) {
    for (const fl of [h9FlowPoll, h9FlowHidden, h9FlowLeave, h9FlowTabs, h9FlowFailed, h9FlowRefresh, h9FlowApprovalsOff, h9FlowStateFails, h9FlowLaterFailure, h9FlowPolicy]) await fl(browser, base, problems);
    for (const w of [1440, 390]) await h9FlowFold(browser, base, problems, shots, w);
  }
  const rep = h9Cov.report();
  console.log(`System health JS coverage: ${rep.line}`);
  if (!only) {
    rep.never.forEach((n) => problems.push(`a function of the health page was never called during the run: ${n}`));
    rep.missing.forEach((n) => problems.push(`no coverage was read for ${n} (it never loaded)`));
  }
}

// ===================== Settings (stage 9, part C), the dedicated check: --stage9s ========================================================================================================================
// The whole Settings page (#health?tab=settings) in Chromium, with every request answered by this tool from tests/fixtures/next/settings.json and health.json, and every POST recorded:
//  - a GET is answered only for the shell's own four reads (state, approvals, freshness, and the pre-market result); a GET with no fixture, a query string, another origin, any method other than GET and POST fail the run;
//  - a POST is accepted only at the seven frozen settings addresses (and, in the one Stop flow, the kill switch, answered by a made-up answer of this tool); each is recorded with its body, answered from the fixtures,
//    and a request body that names groww_live_orders fails the run;
//  - twelve states at 1440 px (plain and halted also at 1024, 768, 412 and 390) with the generic rules of every stage (no sideways scroll, contrast, Tab reaches every control, 44 px targets, no console error) and the
//    rules of this page (banned words, no form or frame, no browser storage, no cut-off text, nothing in a loading or error state);
//  - the flows below, each in its own browser context, each asserting what the request log holds afterwards;
//  - every browser context is watched for Content-Security-Policy violations (watchPolicy), and Chromium's own function coverage of the page's files is measured and printed (information, not a failure).
// Pictures (--stage9s --shots) go only to docs/design/rebuild/stage9s, from the fixtures only.
const S9S_PATHS = ['/api/settings', '/api/approvals/enable', '/api/approvals/budget', '/api/approvals/max-order', '/api/integration/run', '/api/reset', '/api/digest/preview'];
const S9S_KILL = '/api/kill-switch';
const S9S_FILE_OFF = 'The saved settings could not be read, so this is off until they can be.';
const S9S_KILL_ANSWER = { status: 200, body: { ok: true, summary: 'Trading is stopped (invented answer of the check).' } };   // the one answer that is not in a fixture file: the engine's own kill-switch answer is not one of the settings fixtures
const S9S_GETS = ['/api/state', '/api/approvals', '/api/freshness', '/api/integration'];
const S9S_SECTIONS = ['st-order', 'st-enable', 'st-budget', 'st-safeguards', 'st-alerts', 'st-watch', 'st-emails', 'st-tools', 'st-appearance', 'st-readonly'];
const S9S_FX = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'settings.json'), 'utf8'));
// state name -> the three reads the page makes (fixture keys of settings.json)
const S9S_STATES = {
  plain: { state: 'state_plain', approvals: 'appr_dry_green_no_flag', integ: 'integ_passed' },
  real_off: { state: 'state_real_off', approvals: 'appr_dry_not_green', integ: 'integ_never' },
  armed: { state: 'state_armed', approvals: 'appr_live', integ: 'integ_never' },
  halted: { state: 'state_halted', approvals: 'appr_halted_cancelled', integ: 'integ_passed' },
  mixed: { state: 'state_mixed', approvals: 'appr_dry_green_no_flag', integ: 'integ_never' },
  appr_off: { state: 'state_plain', approvals: 'appr_off', integ: 'integ_never' },
  appr_dry_green: { state: 'state_real_off', approvals: 'appr_dry_green', integ: 'integ_nothing_checked' },
  appr_live: { state: 'state_real_off', approvals: 'appr_live', integ: 'integ_failed' },
  pending_raise: { state: 'state_plain', approvals: 'appr_pending_raise', integ: 'integ_passed' },
  damaged_budget: { state: 'state_plain', approvals: 'appr_damaged_budget', integ: 'integ_unreadable' },
  bad_email: { state: 'state_bad_email', approvals: 'appr_dry_green_no_flag', integ: 'integ_never' },
  hostile: { state: 'state_hostile', approvals: 'appr_hostile', integ: 'integ_hostile' },
  unreadable: { state: 'state_unreadable_env', approvals: 'appr_dry_green', integ: 'integ_never' },   // the saved file cannot be read: Enable and both raises are off
};
const H9S_SHOTS = { plain: [1440, 1024, 768, 412, 390], halted: [1440, 1024, 768, 412, 390], real_off: [1440], armed: [1440], mixed: [1440], appr_off: [1440], appr_dry_green: [1440], appr_live: [1440], pending_raise: [1440], damaged_budget: [1440], bad_email: [1440], hostile: [1440] };
const H9S_DIALOG_SHOTS = { 'real-confirm': [1440], 'enable-confirm': [1440], 'raise-confirm': [1440], 'off-confirm': [1440] };   // the four typed-word confirmations, from their own flows
const H9S_CLIP = 16000;   // CSS pixels: a picture shows at most the top of the page this tall (every state fits: the phone pages are about 12000 tall)
const h9sFile = (name, w) => path.join(SHOTS_DIR9S, `settings-${name.replace(/_/g, '-')}-${w}.jpg`);
const S9S_COVERED = ['/next/static/pages/settings.js', '/next/static/pages/settings-model.js', '/next/static/pages/settings-orders.js', '/next/static/pages/settings-safeguards.js', '/next/static/pages/settings-general.js', '/next/static/pages/settings-tools.js', '/next/static/services/settings-service.js'];
let s9sCov = null, s9sShots = [];
const S9S_SIZES = { 1440: [1440, 900], 1024: [1024, 768], 768: [768, 1024], 412: [412, 915], 390: [390, 844] };

function s9sAnswers(def) {
  const fx = S9S_FX(), d = typeof def === 'string' ? S9S_STATES[def] : def;
  return { '/api/state': fx[d.state], '/api/approvals': fx[d.approvals], '/api/integration': fx[d.integ], '/api/freshness': h9Raw().healthy.freshness };
}
// a made check state: the answers of the three reads, the log of every API request, the POSTs and what each is answered with
function s9sMake(def) {
  const st = { answers: s9sAnswers(def), log: [], posts: [], post: {}, killAnswer: null, hold: {}, fx: S9S_FX() };
  return st;
}
function s9sHandler(st) {
  return (origin, fail) => async (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname, m = r.method();
    if (u.origin !== origin) { fail(`blocked request to another host ${m} ${r.url()}`); return route.abort(); }
    if (m === 'GET') {
      if (!p.startsWith('/api/')) {
        if (!shellFile(p, u.search)) fail(`a request that is not one of the shell's files: GET ${p}${u.search}`);
        return route.continue();
      }
      const n = st.log.filter((l) => l.method === 'GET' && l.path === p).length;
      st.log.push({ method: 'GET', path: p, search: u.search, t: Date.now() });
      if (!S9S_GETS.includes(p) || u.search) fail(`a request outside the allowed list: GET ${p}${u.search}`);
      const a = st.answers[p];
      if (a === undefined) { fail(`no fixture for GET ${p}${u.search}`); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no fixture"}' }); }
      const v = typeof a === 'function' ? a(n) : a;
      if (v && v.__error) return route.fulfill({ status: v.__error.status, contentType: 'application/json', body: JSON.stringify({ error: v.__error.message }) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    }
    const raw = r.postData() || '';
    let body = null; try { body = JSON.parse(raw); } catch (e) { /* not JSON: recorded as null */ }
    const rec = { method: m, path: p, search: u.search, body, raw, t: Date.now() };
    st.log.push(rec);
    if (m !== 'POST') { fail(`blocked ${m} ${p}`); return route.abort(); }
    const kill = p === S9S_KILL && st.killAnswer !== null;
    if (!(S9S_PATHS.includes(p) || kill) || u.search) { fail(`blocked POST ${p}${u.search}: not one of the seven settings addresses${p === S9S_KILL ? ' (the kill switch is answered only in the Stop flow)' : ''}`); return route.abort(); }
    if (/groww_live_orders/i.test(raw)) fail(`a request body names groww_live_orders: POST ${p} ${raw}`);
    st.posts.push(rec);
    const a = kill ? st.killAnswer : st.post[p];
    if (a === undefined) { fail(`no fixture answer for POST ${p}`); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no fixture"}' }); }
    const count = st.posts.filter((x) => x.path === p).length;
    if (st.hold[p]) await st.hold[p].wait;   // a flow holds an answer back on purpose (leave and return while a request is out)
    const v = typeof a === 'function' ? await a(body, count) : a;
    return route.fulfill({ status: v.status, contentType: 'application/json', body: JSON.stringify(v.body) });
  };
}

// ---- what every state's page must hold (on top of the rules of every stage) -------------------------------------------------------------------------------------------------------------------------------
async function s9sChecks(page, st, width, fail) {
  const text = await page.evaluate(() => document.querySelector('#page').textContent);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Paper trading only/, /\bExecute\b/, /Enable trading/]) if (bad.test(text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(text)) fail('the page text still says "Loading…"');
  const secs = await page.evaluate(() => [...document.querySelectorAll('#page [data-section]')].map((s) => [s.getAttribute('data-section'), s.getAttribute('data-state')]));
  if (JSON.stringify(secs.map((x) => x[0])) !== JSON.stringify(S9S_SECTIONS)) fail(`the sections read ${JSON.stringify(secs.map((x) => x[0]))}`);
  secs.filter((x) => x[1] !== 'ready').forEach((x) => fail(`section ${x[0]} is in the "${x[1]}" state although every read worked`));
  const odd = await page.evaluate(() => [...document.querySelectorAll('#page form, #page iframe, #page img, #page script, #page a')].map((e) => e.tagName));
  odd.forEach((t) => fail(`an element the Settings page must not have: ${t}`));
  const store = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (store.local.some((k) => k !== 'liveSeen') || store.session.length || store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(store)}`);
  const cut = await page.evaluate(() => {
    const out = [], win = window.innerWidth;
    document.querySelectorAll('#page *').forEach((e) => {
      if (/^(INPUT|TEXTAREA|SELECT|OPTION|SCRIPT|STYLE)$/.test(e.tagName) || e.closest('[hidden]')) return;
      const cs = getComputedStyle(e), r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || cs.display === 'none') return;
      const name = e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '');
      if ((cs.overflowX !== 'visible' || cs.overflowY !== 'visible') && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) && e.textContent.trim()) out.push(`${name} clips its text (${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight})`);
      if (cs.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) out.push(`${name} ends its text with an ellipsis`);
      if (r.right > win + 1 && e.textContent.trim()) out.push(`${name} reaches past the right edge (${Math.round(r.right)} > ${win})`);
    });
    return out.slice(0, 10);
  });
  cut.forEach((c) => fail(`text cut off: ${c}`));
  const want = S9S_STATES[st.name];
  if (st.name === 'hostile' && !/<img src=x onerror=alert\(1\)>/.test(text)) fail('the hostile text is not on the page as text');
  if (st.name === 'halted') {
    for (const sel of ['[data-pick="auto"]', '[data-action="enable"]', '[data-sg="PRICE_BAND_FILTER"][data-want="off"]', '[data-action="run-check"]', '[data-action="forget-seen"]']) {
      if (!(await page.locator(sel).isDisabled())) fail(`while stopped ${sel} is not disabled`);
    }
    if (!/stopped/i.test(await page.evaluate(() => document.querySelector('[data-section="st-enable"]').textContent))) fail('the Enable card does not say in words that trading is stopped');
    if (!/stopped/i.test(await page.evaluate(() => document.querySelector('[data-section="st-safeguards"]').textContent))) fail('the Safeguards card does not say in words that trading is stopped');
  }
  if (st.name === 'unreadable') {
    if (!(await page.locator('[data-action="enable"]').isDisabled())) fail('with the saved file unreadable Enable is not disabled');
    if (!(await page.evaluate(() => document.querySelector('[data-section="st-enable"]').textContent)).includes(S9S_FILE_OFF)) fail('with the saved file unreadable the Enable card does not say so in words');
  }
  // a closed select can cut its longest label on a phone: the chosen option's whole label is printed under it as wrapped text
  const lines = await page.evaluate(() => ['writer', 'source'].map((n) => { const sel = document.querySelector(`#page select[data-field="${n}"]`), line = document.querySelector(`#page [data-role="${n}-full"]`); if (!sel || !line) return [n, 'missing']; const r = line.getBoundingClientRect(); return [n, line.textContent === sel.options[sel.selectedIndex].textContent && line.textContent !== '' ? (r.width > 0 && line.scrollWidth <= line.clientWidth + 1 && r.right <= window.innerWidth + 1 ? 'ok' : 'cut off') : 'wrong words']; }));
  lines.filter((x) => x[1] !== 'ok').forEach((x) => fail(`the full-label line under the ${x[0]} box is ${x[1]}`));
  if (!want) fail(`unknown state ${st.name}`);
  if ((await page.evaluate(() => document.getElementById('stop').disabled)) !== (st.name === 'halted')) fail('the header Stop control is in the wrong state');
}

function s9sBuild(name, cov) {
  const widths = H9S_SHOTS[name] || [];
  const st = Object.assign(s9sMake(name), { name, allow: [], stage9s: true, hash: 'health?tab=settings', coverage: cov, timezone: H9_TZ, scale: 1, quality: QUALITY9S, clip: H9S_CLIP, stopped: name === 'halted', unreadableFile: name === 'unreadable', clock: HEALTH_NOW,
    shoot: (w) => widths.includes(w), shotFile: (w) => h9sFile(name, w) });
  st.handler = s9sHandler(st);
  return st;
}

// ---- the flows -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// a page in its own browser context. o: {def (a state name), width, allow [{path, status}] (answers this flow makes on purpose), timed (the clock is installed and paused: time moves only when the flow moves it), hash}
async function s9sOpen(browser, base, problems, flow, o) {
  o = o || {};
  const width = o.width || 1440, origin = new URL(base).origin, label = `settings/flow ${flow} @${width}`;
  const ctx = await browser.newContext({ viewport: { width, height: S9S_SIZES[width][1] }, timezoneId: H9_TZ, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const fail = (msg) => problems.push(`${label}: ${msg}`);
  const st = s9sMake(o.def || 'plain');
  st.allow = o.allow || [];
  const allowed = (url, status) => { try { return st.allow.some((x) => x.path === new URL(url).pathname && (status === undefined || x.status === status)); } catch (e) { return false; } };
  const seen = new Set();
  page.on('console', (m) => { if (m.type() !== 'error') return; const url = m.location().url || ''; if (allowed(url) && /\b([45]\d\d)\b/.test(m.text())) return; if (isFavicon(url)) return; fail(`console error: ${m.text()} (${url})`); });
  page.on('pageerror', (e) => fail(`page error: ${e.message}`));
  page.on('response', (r) => { if (r.status() < 400 || new URL(r.url()).origin !== origin || isFavicon(r.url())) return; if (allowed(r.url(), r.status())) { seen.add(new URL(r.url()).pathname + ':' + r.status()); return; } fail(`HTTP ${r.status()} ${r.url()}`); });
  page.on('requestfailed', (r) => { if (!isFavicon(r.url())) fail(`request failed ${r.method()} ${r.url()} ${r.failure() && r.failure().errorText}`); });
  await page.route('**/*', s9sHandler(st)(origin, fail));
  if (o.patch) o.patch(st);
  await s9sCov.start(page);
  if (o.timed) await page.clock.install({ time: new Date(HEALTH_NOW) }); else await page.clock.setFixedTime(new Date(HEALTH_NOW));
  await page.goto(`${base}/next#${o.hash || 'health?tab=settings'}`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => { const m = document.getElementById('mode'); return m && m.textContent && !/Checking the engine/.test(m.textContent); }, null, { timeout: 20000 }).catch(() => fail('the header never left "Checking the engine"'));
  await page.waitForFunction(() => document.querySelector('#page [data-section="st-readonly"]') && !document.querySelector('#page [data-state="loading"]'), null, { timeout: 8000 }).catch(() => fail('the Settings page never left "Loading…"'));
  await page.waitForTimeout(300);
  const f = { page, ctx, st, fail, label, width, seen, problems, base };
  f.pause = (ms) => page.waitForTimeout(ms || 250);
  f.pauseClock = async () => { const now = await page.evaluate(() => Date.now()); await page.clock.pauseAt(new Date(now + 1000)); };
  f.run = async (ms) => { await page.clock.runFor(ms); await f.pause(300); };
  f.posts = () => st.posts;
  f.reads = (p, m) => st.log.slice(m || 0).filter((l) => l.method === 'GET' && l.path === p).length;
  f.mark = () => st.log.length;
  f.setDef = (d) => { const a = s9sAnswers(d); for (const k of Object.keys(a)) st.answers[k] = a[k]; };
  f.postAnswer = (p, key) => { st.post[p] = st.fx[key]; };
  f.text = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
  f.expect = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fail(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
  f.close = async () => { await s9sCov.finish(page); for (const a of st.allow) if (!seen.has(a.path + ':' + a.status)) fail(`the expected ${a.status} answer for ${a.path} never arrived`); await ctx.close(); };
  return f;
}
const s9sDisabled = (f, sel) => f.page.locator(sel).isDisabled();
// every place a text could sit in the page: input values, attributes, text, the address, browser storage (what a typed word or secret must not leave behind)
const s9sFind = (page, needle) => page.evaluate((n) => {
  const hits = [];
  document.querySelectorAll('input, textarea, select').forEach((e) => { if (String(e.value).includes(n)) hits.push(`the value of ${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}`); });
  document.querySelectorAll('*').forEach((e) => { for (const a of e.attributes) if (a.value.includes(n)) hits.push(`the attribute ${a.name} of ${e.tagName.toLowerCase()}`); });
  if ((document.body.textContent || '').includes(n)) hits.push('the text of the page');
  if (document.documentElement.outerHTML.includes(n)) hits.push('the markup');
  for (const [name, s] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]]) for (const k of Object.keys(s)) if ((k + s.getItem(k)).includes(n)) hits.push(name);
  if (document.cookie.includes(n) || location.href.includes(n)) hits.push('the cookie or the address');
  return hits;
}, needle);
// how many times a typed word (as its own word, in capitals) stands in the text of the page
const s9sWordCount = (page, word) => page.evaluate((w) => (document.body.textContent.match(new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`, 'g')) || []).length, word);
const s9sDialogInfo = (page) => page.evaluate(() => {
  const d = document.querySelector('dialog[open]'); if (!d) return null;
  const input = d.querySelector('.dialog-input'), confirm = d.querySelector('.dialog-confirm');
  return { title: (d.querySelector('.dialog-title') || {}).textContent, label: (d.querySelector('.dialog-label') || {}).textContent || null, hasBox: !!input, box: input ? input.value : null, confirmOff: confirm ? confirm.disabled : null, stop: !!d.querySelector('.dialog-stop'), count: document.querySelectorAll('dialog[open]').length };
});
async function s9sWaitDialog(f, what) {
  try { await f.page.waitForSelector('dialog[open]', { timeout: 5000 }); await f.pause(150); return true; } catch (e) { f.fail(`${what}: no confirmation opened`); return false; }
}
async function s9sWaitPosts(f, n, what) {
  for (let k = 0; k < 40 && f.st.posts.length < n; k++) await f.pause(100);
  if (f.st.posts.length < n) f.fail(`${what}: ${f.st.posts.length} request(s) went out, expected ${n}`);
  await f.pause(400);
}
// Tab round the open confirmation: every control of it is reached, none outside it, each with a visible outline
async function s9sDialogTab(f, expect) {
  const seen = new Set();
  for (let k = 0; k < 12; k++) {
    await f.page.keyboard.press('Tab');
    const a = await f.page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const cs = getComputedStyle(e); return { inside: !!e.closest('dialog[open]'), cls: String(e.className), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== 'none' }; });
    if (!a) continue;
    if (!a.inside) f.fail(`Tab left the confirmation (on ${a.cls})`);
    if (!a.ring && !a.shadow) f.fail(`no visible focus outline inside the confirmation on ${a.cls}`);
    seen.add(a.cls.split(/\s+/).find((c) => /^dialog-/.test(c)) || a.cls);
  }
  for (const want of expect) if (!seen.has(want)) f.fail(`Tab never reached ${want} in the confirmation (reached ${[...seen].join(', ')})`);
}
async function s9sDialogShape(f, what) {   // the box fits the screen; its Stop is on screen, unobstructed and at least 44 px
  const info = await f.page.evaluate(() => { const e = document.querySelector('dialog[open]'); const r = e.getBoundingClientRect(); return { sw: e.scrollWidth, cw: e.clientWidth, left: r.left, right: r.right, win: window.innerWidth }; });
  if (info.sw > info.cw + 1 || info.left < 0 || info.right > info.win) f.fail(`${what}: the confirmation overflows (scroll ${info.sw}/${info.cw}, box ${Math.round(info.left)}..${Math.round(info.right)} of ${info.win})`);
  await dialogStopCheck(f.page, what, f.fail);
}

// One typed word, start to finish. o: {word, title (regexp of the title), starter (async: leaves the page ready to press, then presses), path, body (expected), answerKey, then (async: what the page reads after), shot (picture name)}
async function s9sWordFlow(f, o) {
  const w = o.word, page = f.page;
  const before = await s9sWordCount(page, w);
  // 1: open, look, Escape: nothing sent
  await o.starter(); if (!(await s9sWaitDialog(f, `${w}: first press`))) return;
  let info = await s9sDialogInfo(page);
  if (!o.title.test(info.title || '')) f.fail(`${w}: the confirmation is titled "${info.title}"`);
  if (!info.hasBox || info.box !== '') f.fail(`${w}: the box does not start empty (${JSON.stringify(info.box)})`);
  if (info.label !== `Type ${w} to confirm`) f.fail(`${w}: the box is labelled "${info.label}"`);
  if (info.confirmOff !== true) f.fail(`${w}: Confirm is on before anything is typed`);
  if (!info.stop) f.fail(`${w}: no Stop button inside the confirmation`);
  await s9sDialogShape(f, `${w} dialog`);
  if (o.shot && SHOTS) { const file = h9sFile(o.shot, f.width); fs.mkdirSync(path.dirname(file), { recursive: true }); await page.screenshot({ path: file, type: 'jpeg', quality: 70 }); s9sShots.push(file); }
  for (const wrong of [w.toLowerCase(), w[0] + w.slice(1).toLowerCase(), w + ' ', ' ' + w, w.slice(0, -1), w + 'X', w.split('').join(' ')]) {
    await page.fill('dialog[open] .dialog-input', wrong);
    if (!(await page.evaluate(() => document.querySelector('dialog[open] .dialog-confirm').disabled))) f.fail(`${w}: Confirm is on for the typed text ${JSON.stringify(wrong)}`);
  }
  await page.fill('dialog[open] .dialog-input', '');
  await page.keyboard.press('Escape'); await f.pause(300);
  if (await page.locator('dialog[open]').count()) f.fail(`${w}: Escape did not close the confirmation`);
  f.expect(`${w}: after Escape the requests`, f.posts().length, 0);
  // 2: open again: the box is empty (nothing was kept), the exact word with Cancel pressed: nothing sent and the word is nowhere
  await o.reopen(); if (!(await s9sWaitDialog(f, `${w}: second press`))) return;
  info = await s9sDialogInfo(page); if (info.box !== '') f.fail(`${w}: the box was not empty the second time (${JSON.stringify(info.box)})`);
  await page.fill('dialog[open] .dialog-input', w);
  if (await page.evaluate(() => document.querySelector('dialog[open] .dialog-confirm').disabled)) f.fail(`${w}: Confirm stays off for the exact word`);
  await s9sDialogTab(f, ['dialog-stop', 'dialog-cancel', 'dialog-confirm', 'dialog-input']);
  await page.click('dialog[open] .dialog-cancel'); await f.pause(300);
  if (await page.locator('dialog[open]').count()) f.fail(`${w}: Cancel did not close the confirmation`);
  f.expect(`${w}: after Cancel the requests`, f.posts().length, 0);
  const left = await s9sFind(page, `value="${w}"`); if (left.length) f.fail(`${w}: after Cancel the typed word is still in ${left.join(', ')}`);
  if ((await page.evaluate(() => [...document.querySelectorAll('input, textarea')].map((e) => e.value))).includes(w)) f.fail(`${w}: after Cancel a box holds the word`);
  // 3: open a third time: empty again; type the word, Confirm: exactly one request with exactly this body
  await o.reopen(); if (!(await s9sWaitDialog(f, `${w}: third press`))) return;
  info = await s9sDialogInfo(page); if (info.box !== '') f.fail(`${w}: the box was not empty the third time (${JSON.stringify(info.box)})`);
  await page.fill('dialog[open] .dialog-input', w); await page.click('dialog[open] .dialog-confirm');
  await s9sWaitPosts(f, 1, `${w}: Confirm`);
  const p = f.posts();
  if (p.length !== 1 || p[0].path !== o.path) f.fail(`${w}: the requests were ${JSON.stringify(p.map((x) => x.path))}, expected exactly one to ${o.path}`);
  else f.expect(`${w}: the body`, p[0].body, o.body);
  if (await page.locator('dialog[open]').count()) f.fail(`${w}: the confirmation is still open after the answer`);
  await f.pause(600);
  const after = await s9sWordCount(page, w);
  if (after > before) f.fail(`${w}: the word stands ${after} times in the page after the confirmation, ${before} before`);
  if ((await page.evaluate(() => [...document.querySelectorAll('input, textarea')].map((e) => e.value))).includes(w)) f.fail(`${w}: after the confirmation a box holds the word`);
  const kept = await s9sFind(page, `value="${w}"`); if (kept.length) f.fail(`${w}: after the confirmation the word is in ${kept.join(', ')}`);
  if (o.then) await o.then();
  await f.pause(500);
  f.expect(`${w}: the requests after everything settled`, f.posts().length, 1);   // nothing is sent again, whatever the answer
}

// the four words, each in its own page
async function s9sFlowReal(browser, base, problems, width) {
  const f = await s9sOpen(browser, base, problems, 'real', { def: 'real_off', width }); const page = f.page;
  f.postAnswer('/api/settings', 'save_ok');
  const press = async () => { await page.click('[data-pick="auto"]'); await page.click('[data-action="order-save"]'); };
  await s9sWordFlow(f, { word: 'REAL', title: /trade by itself/i, path: '/api/settings', body: { auto_trade: true, confirm_real: 'REAL' }, starter: async () => { await f.pause(100); await press(); }, reopen: async () => { await f.pause(300); if (await page.locator('[data-pick="auto"][aria-pressed="true"]').count() === 0) await page.click('[data-pick="auto"]'); await page.click('[data-action="order-save"]'); },
    shot: width === 1440 ? 'real-confirm' : null, then: async () => { f.setDef('armed'); } });
  if (width === 1440) { const t = await f.text('[data-section="st-order"]'); if (!t || /Nothing was sent/.test(t)) f.fail(`the Order mode card after the save says: ${t}`); }
  await f.close();
}
async function s9sFlowEnable(browser, base, problems, width) {
  const f = await s9sOpen(browser, base, problems, 'enable', { def: { state: 'state_real_off', approvals: 'appr_dry_green', integ: 'integ_never' }, width }); const page = f.page;
  f.postAnswer('/api/approvals/enable', 'enable_ok');
  const press = async () => { await f.pause(300); await page.click('[data-action="enable"]'); };
  await s9sWordFlow(f, { word: 'ENABLE', title: /Enable real orders/i, path: '/api/approvals/enable', body: { enabled: true, confirm: 'ENABLE' }, starter: press, reopen: press, shot: width === 1440 ? 'enable-confirm' : null,
    then: async () => { f.setDef({ state: 'state_real_off', approvals: 'appr_live', integ: 'integ_never' }); } });
  await f.close();
}
async function s9sFlowRaise(browser, base, problems, width) {
  const f = await s9sOpen(browser, base, problems, 'raise', { def: 'plain', width }); const page = f.page;
  f.postAnswer('/api/approvals/budget', 'budget_raise_ok');
  const press = async () => { await f.pause(300); await page.fill('#st-box-budget', '1,00,000'); await page.click('[data-action="budget-save"]'); };
  await s9sWordFlow(f, { word: 'RAISE', title: /Raise the budget/i, path: '/api/approvals/budget', body: { budget: 100000, confirm: 'RAISE' }, starter: press, reopen: press, shot: width === 1440 ? 'raise-confirm' : null,
    then: async () => { f.setDef({ state: 'state_plain', approvals: 'appr_pending_raise', integ: 'integ_passed' }); } });
  await f.close();
}
async function s9sFlowOff(browser, base, problems, width) {
  const f = await s9sOpen(browser, base, problems, 'off', { def: 'plain', width }); const page = f.page;
  f.postAnswer('/api/settings', 'save_off_ok');
  const press = async () => { await f.pause(300); if ((await page.locator('[data-sg="PRICE_BAND_FILTER"][data-want="off"][aria-pressed="true"]').count()) === 0) await page.click('[data-sg="PRICE_BAND_FILTER"][data-want="off"]'); await page.click('[data-action="safeguards-save"]'); };
  await s9sWordFlow(f, { word: 'OFF', title: /Switch off/i, path: '/api/settings', body: { price_band_filter: false, confirm_off: 'OFF' }, starter: press, reopen: press, shot: width === 1440 ? 'off-confirm' : null });
  await f.close();
}

// ---- the armed state: a safe-looking save asks for REAL; a page that is out of date asks again and never resends -------------------------------------------------------------------------------------------
async function s9sFlowArmed(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'armed', { def: 'armed' }); const page = f.page;
  f.postAnswer('/api/settings', 'save_ok');
  const press = async () => { await f.pause(300); await page.fill('#st-f-email', 'sample@example.invalid'); await page.click('[data-action="alerts-save"]'); };
  await s9sWordFlow(f, { word: 'REAL', title: /real orders may be placed/i, path: '/api/settings', body: { notify_email_to: 'sample@example.invalid', confirm_real: 'REAL' }, starter: press, reopen: press });
  await f.close();
}
// the page thinks nothing real is on, the engine's fixture answer says it needs REAL: one request, nothing resent, and the next press asks
async function s9sFlowStale(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'stale', { def: 'plain', allow: [{ path: '/api/settings', status: 400 }] }); const page = f.page;
  f.postAnswer('/api/settings', 'save_needs_real');
  const plain = s9sAnswers('plain'), armed = s9sAnswers('armed');   // what the engine says before its first answer, and after it (its file is armed: the page of the press was out of date)
  for (const k of ['/api/state', '/api/approvals']) f.st.answers[k] = () => (f.st.posts.length ? armed[k] : plain[k]);
  await page.fill('#st-f-email', 'sample@example.invalid'); await page.click('[data-action="alerts-save"]');
  await s9sWaitPosts(f, 1, 'a save the engine says needs REAL');
  await f.pause(1500);
  f.expect('requests after the engine asked for the word', f.posts().length, 1);
  const msg = await f.text('[data-section="st-alerts"]'); if (!/Type REAL|REAL/.test(msg || '')) f.fail(`the Alerts card does not tell the engine wanted REAL: ${msg}`);
  await page.fill('#st-f-email', 'sample@example.invalid');
  await page.click('[data-action="alerts-save"]');
  if (!(await s9sWaitDialog(f, 'the press after the engine asked'))) { await f.close(); return; }
  f.expect('requests while the new confirmation is open', f.posts().length, 1);
  await page.keyboard.press('Escape'); await f.pause(500);
  f.expect('requests after Escape', f.posts().length, 1);
  await f.close();
}
// secrets: typed in the boxes, sent once, and in no box, text, attribute or storage afterwards; a cancelled confirmation leaves none either
async function s9sFlowSecrets(browser, base, problems) {
  const WEB = 'https://example.invalid/hook-s3cr3t-marker', TOK = '123456:s3cr3t-token-marker', CHAT = 's3cr3t-chat-marker', BEAT = 'https://example.invalid/beat-s3cr3t-marker';
  const f = await s9sOpen(browser, base, problems, 'secrets', { def: 'plain' }); const page = f.page;
  f.postAnswer('/api/settings', 'save_ok');
  await page.fill('#st-f-webhook', WEB); await page.fill('#st-f-token', TOK); await page.fill('#st-f-chat', CHAT); await page.fill('#st-f-heartbeat', BEAT);
  await page.click('[data-action="alerts-save"]');
  await s9sWaitPosts(f, 1, 'the Alerts save');
  f.expect('the Alerts save body', f.posts()[0] && f.posts()[0].body, { notify_webhook_url: WEB, heartbeat_url: BEAT, telegram_bot_token: TOK, telegram_chat_id: CHAT });
  await f.pause(800);
  for (const s of [WEB, TOK, CHAT, BEAT, 's3cr3t']) { const hits = await s9sFind(page, s); if (hits.length) f.fail(`after the save "${s}" is still in ${hits.join(', ')}`); }
  await f.close();
  const g = await s9sOpen(browser, base, problems, 'secrets-cancelled', { def: 'armed' });
  g.postAnswer('/api/settings', 'save_ok');
  await g.page.fill('#st-f-token', TOK); await g.page.fill('#st-f-webhook', WEB);
  await g.page.click('[data-action="alerts-save"]');
  if (await s9sWaitDialog(g, 'a secret save while armed')) {
    const dlg = await g.page.evaluate(() => document.querySelector('dialog[open]').textContent);
    if (dlg.includes('s3cr3t')) g.fail('the confirmation shows a typed secret');
    await g.page.click('dialog[open] .dialog-cancel'); await g.pause(600);
    g.expect('requests after Cancel', g.posts().length, 0);
    for (const s of [WEB, TOK, 's3cr3t']) { const hits = await s9sFind(g.page, s); if (hits.length) g.fail(`after the cancelled confirmation "${s}" is still in ${hits.join(', ')}`); }
  }
  await g.close();
}
// stopped: what adds risk is off with its reason in words and makes no request; lowering and switching a safeguard on still work
async function s9sFlowHalted(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'halted', { def: 'halted' }); const page = f.page;
  const refused = [['[data-pick="auto"]', 'st-order'], ['[data-action="order-save"]', 'st-order'], ['[data-action="enable"]', 'st-enable'], ['[data-sg="PRICE_BAND_FILTER"][data-want="off"]', 'st-safeguards'], ['[data-sg="GROWW_SELL_T1"][data-want="off"]', 'st-safeguards'], ['[data-sg="GROWW_DDPI_CONFIRMED"][data-want="off"]', 'st-safeguards'], ['[data-action="run-check"]', 'st-tools'], ['[data-action="forget-seen"]', 'st-tools']];
  for (const [sel, card] of refused) {
    if (!(await s9sDisabled(f, sel))) f.fail(`while stopped ${sel} is not disabled`);
    if (!/stopped/i.test((await f.text(`[data-section="${card}"]`)) || '')) f.fail(`while stopped the ${card} card does not say in words why`);
    await page.click(sel, { force: true, timeout: 2000 }).catch(() => { /* a disabled control cannot be pressed */ });
  }
  await f.pause(400);
  if (await page.locator('dialog[open]').count()) f.fail('a refused control opened a confirmation');
  f.expect('requests made by pressing refused controls', f.posts().length, 0);
  // a raise typed in the budget box: the Save stays off and says why
  await page.fill('#st-box-budget', '1,00,000'); await f.pause(300);
  if (!(await s9sDisabled(f, '[data-action="budget-save"]'))) f.fail('while stopped a raise of the budget can be saved');
  if (!/stopped/i.test((await f.text('#st-check-budget')) || '') && !/stopped/i.test((await f.text('[data-section="st-budget"]')) || '')) f.fail('while stopped the budget card does not say why a raise is refused');
  // a lower budget is allowed while stopped: one confirmation, one request
  f.postAnswer('/api/approvals/budget', 'budget_lower_halted');
  await page.fill('#st-box-budget', '10,000'); await f.pause(300);
  if (await s9sDisabled(f, '[data-action="budget-save"]')) f.fail('while stopped lowering the budget is not allowed');
  else {
    await page.click('[data-action="budget-save"]');
    if (await s9sWaitDialog(f, 'lowering the budget while stopped')) {
      const info = await s9sDialogInfo(f.page); if (info.hasBox) f.fail('lowering the budget asks for a word');
      if (info.stop) f.fail('the confirmation offers Stop although trading is already stopped');
      await page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(f, 1, 'lowering the budget while stopped');
      f.expect('the body of the lowering', f.posts()[0] && f.posts()[0].body, { budget: 10000 });
    }
  }
  // switching a safeguard on still works: the saved GTT stop-loss is off; On, Save, one confirmation without a word, one request
  f.postAnswer('/api/settings', 'save_halted_safeguard_back_on');
  await page.click('[data-sg="GROWW_GTT_STOPS"][data-want="on"]'); await page.click('[data-action="safeguards-save"]');
  if (await s9sWaitDialog(f, 'switching a safeguard on while stopped')) {
    const info = await s9sDialogInfo(f.page); if (info.hasBox) f.fail('switching a safeguard on asks for a word');
    await page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(f, 2, 'switching a safeguard on while stopped');
    f.expect('the body of the switch on', f.posts()[1] && f.posts()[1].body, { groww_gtt_stops: true });
  }
  f.expect('requests of the whole flow', f.posts().map((p) => p.path), ['/api/approvals/budget', '/api/settings']);
  await f.close();
}
// the one flow that presses Stop: inside a confirmation, to prove it is there and reachable; the settings request is never sent, the kill switch is answered by this tool
async function s9sFlowStop(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'stop', { def: { state: 'state_real_off', approvals: 'appr_dry_not_green', integ: 'integ_never' } }); const page = f.page;
  f.st.killAnswer = S9S_KILL_ANSWER;
  f.postAnswer('/api/settings', 'save_ok');
  f.st.post[S9S_KILL] = S9S_KILL_ANSWER;
  S9S_KILL_ANSWER.after = null;
  await page.click('[data-pick="auto"]'); await page.click('[data-action="order-save"]');
  if (!(await s9sWaitDialog(f, 'the Order mode confirmation'))) { await f.close(); return; }
  await dialogStopCheck(page, 'the Stop of the Order mode confirmation', f.fail);
  // reach it with the keyboard from the box, then press it
  await page.focus('dialog[open] .dialog-input');
  let on = false; for (let k = 0; k < 8 && !on; k++) { await page.keyboard.press('Tab'); on = await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('dialog-stop')); }
  if (!on) f.fail('Tab never reached the Stop button inside the confirmation');
  f.setDef({ state: 'state_halted', approvals: 'appr_halted_cancelled', integ: 'integ_never' });   // what the engine will say once it is stopped
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const d = document.querySelector('dialog[open] .dialog-title'); return d && /Stop all trading/.test(d.textContent); }, null, { timeout: 5000 }).catch(() => f.fail('pressing Stop in the confirmation did not open the stop confirmation'));
  f.expect('settings requests while the stop confirmation is open', f.posts().length, 0);
  const inStop = await s9sDialogInfo(page);
  if (inStop && !inStop.hasBox) f.fail('the stop confirmation has no box for HALT');
  if (inStop && inStop.box !== '') f.fail('the stop confirmation box does not start empty');
  await page.fill('dialog[open] .dialog-input', 'HALT'); await page.click('dialog[open] .dialog-confirm');
  await s9sWaitPosts(f, 1, 'the stop');
  f.expect('the requests of the Stop flow', f.posts().map((p) => p.path), [S9S_KILL]);
  f.expect('the body of the stop', f.posts()[0] && f.posts()[0].body, { confirm: 'HALT', cancel_gtt: false });
  f.expect('settings requests in the Stop flow', f.posts().filter((p) => S9S_PATHS.includes(p.path)).length, 0);
  await f.pause(1500);
  if (!(await page.evaluate(() => document.getElementById('stop').disabled))) f.fail('after the stop answered the header Stop is still on');
  await f.close();
}
// leave and come back while a request is held: the controls stay off, and only one request exists
async function s9sFlowHeld(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'held', { def: 'plain' }); const page = f.page;
  let go; const wait = new Promise((r) => { go = r; });
  f.st.hold['/api/settings'] = { wait };
  f.postAnswer('/api/settings', 'save_ok');
  await page.fill('#st-f-email', 'sample@example.invalid'); await page.click('[data-action="alerts-save"]');
  await s9sWaitPosts(f, 1, 'the held save');
  if (!(await s9sDisabled(f, '[data-action="alerts-save"]'))) f.fail('Save is on while its request is out');
  await page.evaluate(() => { location.hash = '#gallery'; });
  await page.waitForFunction(() => document.getElementById('title').textContent !== 'System health', null, { timeout: 8000 }).catch(() => f.fail('could not leave System health'));
  await f.pause(500);
  await page.evaluate(() => { location.hash = '#health?tab=settings'; });
  await page.waitForFunction(() => document.querySelector('#page [data-section="st-alerts"]'), null, { timeout: 8000 }).catch(() => f.fail('could not return to Settings'));
  await f.pause(800);
  const off = await page.evaluate(() => ['[data-action="alerts-save"]', '[data-action="order-save"]', '[data-action="safeguards-save"]', '[data-action="watch-save"]', '[data-action="emails-save"]', '[data-action="checks-save"]', '[data-action="enable"]', '[data-action="run-check"]', '[data-action="forget-seen"]'].filter((s) => { const b = document.querySelector(s); return b && !b.disabled; }));
  if (off.length) f.fail(`after leaving and returning while a request is out these controls are on: ${off.join(', ')}`);
  if (!/still being sent/.test((await f.text('[data-section="st-alerts"]')) || '')) f.fail('the Alerts card does not say a change is still being sent');
  if (!(await s9sDisabled(f, '#st-f-email'))) f.fail('the Alerts box can be typed in while its request is out');
  await page.click('[data-action="alerts-save"]', { force: true, timeout: 2000 }).catch(() => { /* off */ });
  await f.pause(500);
  f.expect('requests while the first is held', f.posts().length, 1);
  go();
  await f.pause(1200);
  f.expect('requests after the answer', f.posts().length, 1);
  if (await s9sDisabled(f, '[data-action="alerts-save"]') && !/Nothing is changed|changed/.test((await f.text('[data-section="st-alerts"]')) || '')) { /* the card may still be showing the answer: checked below */ }
  // after the answer the page is free again: every control that has nothing to do is off (nothing changed, nothing picked, and Enable because real orders are switched off in .env) and Run and Forget are on
  const MUST_OFF = ['[data-action="alerts-save"]', '[data-action="order-save"]', '[data-action="safeguards-save"]', '[data-action="watch-save"]', '[data-action="emails-save"]', '[data-action="checks-save"]', '[data-action="enable"]'], MUST_ON = ['[data-action="run-check"]', '[data-action="forget-seen"]'];
  for (const sel of MUST_OFF) if (!(await s9sDisabled(f, sel))) f.fail(`after the answer ${sel} is on although nothing is changed`);
  for (const sel of MUST_ON) if (await s9sDisabled(f, sel)) f.fail(`after the answer ${sel} is still off`);
  await f.close();
}
// Appearance: no request, no browser storage
async function s9sFlowLook(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'look', { def: 'plain' }); const page = f.page;
  const snap = () => page.evaluate(() => JSON.stringify({ l: Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]), s: Object.keys(sessionStorage).map((k) => [k, sessionStorage.getItem(k)]), c: document.cookie }));
  const before = await snap(), m = f.mark();
  await page.click('[data-look="size"][data-want="large"]'); await f.pause(300);
  await page.click('[data-look="density"][data-want="compact"]'); await f.pause(300);
  if ((await page.getAttribute('[data-look="size"][data-want="large"]', 'aria-pressed')) !== 'true') f.fail('Large is not pressed after pressing it');
  if ((await page.getAttribute('[data-look="density"][data-want="compact"]', 'aria-pressed')) !== 'true') f.fail('Compact is not pressed after pressing it');
  await page.click('[data-look="size"][data-want="normal"]'); await page.click('[data-look="density"][data-want="comfortable"]'); await f.pause(300);
  f.expect('requests made by the Appearance card', f.st.log.slice(m).map((l) => `${l.method} ${l.path}`), []);
  f.expect('browser storage and cookies after the Appearance card', await snap(), before);
  await f.close();
}
// the pre-market check: Run -> one request, the result read while it runs and never after it finished or after leaving; Forget and the preview
async function s9sFlowTools(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'tools', { def: { state: 'state_plain', approvals: 'appr_dry_green_no_flag', integ: 'integ_never' }, timed: true }); const page = f.page;
  f.postAnswer('/api/integration/run', 'run_started');
  let started = null;
  f.st.post['/api/integration/run'] = async () => { started = f.st.log.filter((l) => l.method === 'GET' && l.path === '/api/integration').length; return f.st.fx.run_started; };
  const seq = [f.st.fx.integ_running, f.st.fx.integ_running, f.st.fx.integ_passed];
  f.st.answers['/api/integration'] = () => { if (started === null) return f.st.fx.integ_never; const k = f.st.log.filter((l) => l.method === 'GET' && l.path === '/api/integration').length - started - 1; return seq[Math.min(Math.max(k, 0), seq.length - 1)]; };
  await page.click('[data-action="run-check"]');
  if (!(await s9sWaitDialog(f, 'Run the pre-market check'))) { await f.close(); return; }
  const info = await s9sDialogInfo(page); if (info.hasBox) f.fail('Run asks for a word'); if (!info.stop) f.fail('the Run confirmation has no Stop button');
  await page.click('dialog[open] .dialog-cancel'); await f.pause(300); f.expect('requests after cancelling Run', f.posts().length, 0);
  await page.click('[data-action="run-check"]'); await s9sWaitDialog(f, 'Run the pre-market check (second press)');
  await page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(f, 1, 'Run');
  await f.pauseClock();
  f.expect('the request of Run', f.posts().map((p) => [p.path, p.body]), [['/api/integration/run', {}]]);
  const readsAfter = () => f.st.log.filter((l) => l.method === 'GET' && l.path === '/api/integration').length - started;
  const walk = [];
  walk.push(readsAfter());   // the read made at once after the request
  if (!(await s9sDisabled(f, '[data-action="run-check"]'))) f.fail('Run is on while the check runs');
  await f.run(3000); walk.push(readsAfter());
  await f.run(3000); walk.push(readsAfter());
  f.expect('the reads of the result: at once, then every 3 seconds while running (running, running, finished)', walk, [1, 2, 3]);
  const done = await f.text('[data-section="st-tools"]'); if (!/3 passed/.test(done || '')) f.fail(`the Tools card after the finished check says: ${done}`);
  for (let k = 0; k < 6; k++) await f.run(10000);
  f.expect('reads of the result after it finished (a minute later)', readsAfter(), 3);
  f.expect('requests after everything', f.posts().length, 1);
  // the preview is a POST of its own
  f.postAnswer('/api/digest/preview', 'preview_morning');
  await page.click('[data-action="preview-morning"]'); await s9sWaitPosts(f, 2, 'the preview');
  f.expect('the preview body', f.posts()[1] && f.posts()[1].body, { kind: 'morning', summary: false });
  // Forget: a confirmation that says what it deletes, one request
  f.postAnswer('/api/reset', 'forget_ok');
  await page.click('[data-action="forget-seen"]');
  if (await s9sWaitDialog(f, 'Forget seen deals')) {
    const d = await page.evaluate(() => document.querySelector('dialog[open]').textContent);
    for (const w of [/deals already seen/i, /recommendations/i, /Live account curve/i, /cannot be undone|can't be undone|undone/i]) if (!w.test(d)) f.fail(`the Forget confirmation does not say ${w}`);
    if (!(await s9sDialogInfo(page)).stop) f.fail('the Forget confirmation has no Stop button');
    await page.click('dialog[open] .dialog-cancel'); await f.pause(300); f.expect('requests after cancelling Forget', f.posts().length, 2);
    await page.click('[data-action="forget-seen"]'); await s9sWaitDialog(f, 'Forget (second press)'); await page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(f, 3, 'Forget');
    f.expect('the Forget request', f.posts()[2] && [f.posts()[2].path, f.posts()[2].body], ['/api/reset', {}]);
  }
  await f.close();
}
// a check that never finishes, and the person leaves: no read of the result afterwards
async function s9sFlowToolsLeave(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'tools-leave', { def: { state: 'state_plain', approvals: 'appr_dry_green_no_flag', integ: 'integ_never' }, timed: true }); const page = f.page;
  let started = false;
  f.st.post['/api/integration/run'] = async () => { started = true; return f.st.fx.run_started; };
  f.st.answers['/api/integration'] = () => (started ? f.st.fx.integ_running : f.st.fx.integ_never);
  await page.click('[data-action="run-check"]'); await s9sWaitDialog(f, 'Run'); await page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(f, 1, 'Run');
  await f.pauseClock();
  await f.run(3000);
  await page.evaluate(() => { location.hash = '#gallery'; });
  await page.waitForFunction(() => document.getElementById('title').textContent !== 'System health', null, { timeout: 8000 }).catch(() => f.fail('could not leave System health'));
  await f.pause(500);
  const m = f.mark();
  for (let k = 0; k < 6; k++) await f.run(10000);
  f.expect('reads of the result after leaving the page', f.st.log.slice(m).filter((l) => l.path === '/api/integration').length, 0);
  f.expect('requests after leaving', f.posts().length, 1);
  await f.close();
}
// a result that checked nothing is not shown as a pass: the engine's own words ("nothing checked", 0 passed), in the loss tone, and no word of passing
async function s9sFlowNothing(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'nothing', { def: { state: 'state_plain', approvals: 'appr_dry_green_no_flag', integ: 'integ_nothing_checked' } });
  const t = (await f.text('[data-section="st-tools"]')) || '';
  if (!/Integration: nothing checked 08:35 · 0 passed, 3 skipped/.test(t)) f.fail(`the Tools card does not carry the engine's "nothing checked" line: ${t.slice(0, 600)}`);
  if (/Integration: ok/.test(t) || /All live checks passed/.test(t) || /\bPassed\b/.test(t)) f.fail('the Tools card calls a run that checked nothing a pass');
  if ((await f.page.getAttribute('[data-section="st-tools"] [data-role="run-state"]', 'data-tone')) !== 'loss') f.fail('a run that checked nothing is not in the loss tone');
  await f.close();
}
// the per-order limit (RAISE again), going back to the practice run, and cancelling a waiting raise: one confirmation and one request each
async function s9sFlowLimits(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'limits', { def: 'pending_raise' }); const page = f.page;
  f.postAnswer('/api/approvals/max-order', 'max_raise_ok'); f.postAnswer('/api/approvals/budget', 'budget_lower'); f.postAnswer('/api/approvals/enable', 'disable_ok');
  const press = async () => { await f.pause(300); await page.fill('#st-box-pct', '8'); await page.click('[data-action="max-save"]'); };
  await s9sWordFlow(f, { word: 'RAISE', title: /Raise the per-order limit/i, path: '/api/approvals/max-order', body: { pct: 8, confirm: 'RAISE' }, starter: press, reopen: press });
  const n = f.posts().length;
  await page.click('[data-action="budget-cancel"]');   // a waiting raise of the budget: Cancel it
  if (await s9sWaitDialog(f, 'cancelling the waiting raise')) {
    const info = await s9sDialogInfo(page); if (info.hasBox) f.fail('cancelling a waiting raise asks for a word'); if (!info.stop) f.fail('the cancel confirmation has no Stop button');
    await page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(f, n + 1, 'cancelling the waiting raise');
    f.expect('the body of the cancel', f.posts()[n] && [f.posts()[n].path, f.posts()[n].body], ['/api/approvals/budget', { budget: 20000 }]);
  }
  await f.close();
  const g = await s9sOpen(browser, base, problems, 'back-to-practice', { def: { state: 'state_real_off', approvals: 'appr_live', integ: 'integ_never' } });
  g.postAnswer('/api/approvals/enable', 'disable_ok');
  await g.page.click('[data-action="disable"]');
  if (await s9sWaitDialog(g, 'Back to the practice run')) {
    const info = await s9sDialogInfo(g.page); if (info.hasBox) g.fail('Back to the practice run asks for a word'); if (!info.stop) g.fail('its confirmation has no Stop button');
    await g.page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(g, 1, 'Back to the practice run');
    g.expect('the body of Back to the practice run', g.posts()[0] && [g.posts()[0].path, g.posts()[0].body], ['/api/approvals/enable', { enabled: false }]);
  }
  await g.close();
}
// keyboard only: every card is reached with Tab alone and each control is worked with Space or Enter
async function s9sTabTo(f, sel, max) {
  await f.page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  for (let k = 0; k < (max || 260); k++) {
    await f.page.keyboard.press('Tab');
    if (await f.page.evaluate((s) => !!document.activeElement && document.activeElement.matches(s), sel)) return true;
  }
  f.fail(`Tab never reached ${sel}`); return false;
}
async function s9sFlowKeyboard(browser, base, problems, width) {
  const f = await s9sOpen(browser, base, problems, 'keyboard', { def: { state: 'state_plain', approvals: 'appr_dry_green', integ: 'integ_passed' }, width }); const page = f.page, kb = page.keyboard;
  f.postAnswer('/api/settings', 'save_ok');
  const pressed = (sel) => page.getAttribute(sel, 'aria-pressed');
  // Order mode: Space picks, the Save is reached by Tab and opens the practice confirmation with Enter; Escape closes it
  if (await s9sTabTo(f, '[data-pick="auto"]')) { await kb.press('Space'); if ((await pressed('[data-pick="auto"]')) !== 'true') f.fail('Space did not pick Automatic practice'); }
  if (await s9sTabTo(f, '[data-action="order-save"]')) { await kb.press('Enter'); if (await s9sWaitDialog(f, 'Order mode by keyboard')) { await kb.press('Escape'); await f.pause(300); } }
  // Enable: Enter opens the word box, the typed word and Enter confirm nothing here (cancelled with Escape)
  if (await s9sTabTo(f, '[data-action="enable"]')) { await kb.press('Enter'); if (await s9sWaitDialog(f, 'Enable by keyboard')) { await kb.type('ENABLE'); await kb.press('Escape'); await f.pause(300); } }
  // Budget: type in the box, Tab to Save, Enter, Escape
  if (await s9sTabTo(f, '#st-box-budget')) { await kb.type('10,000'); if (await s9sTabTo(f, '[data-action="budget-save"]', 6)) { await kb.press('Enter'); if (await s9sWaitDialog(f, 'Budget by keyboard')) { await kb.press('Escape'); await f.pause(300); } } }
  f.expect('requests after the first four cards by keyboard', f.posts().length, 0);
  // Safeguards: Enter switches one off (nothing sent); Alerts: type the email, Tab to Save, Enter sends (plain state: one request)
  if (await s9sTabTo(f, '[data-sg="ASM_GSM_FILTER"][data-want="off"]')) { await kb.press('Enter'); if ((await pressed('[data-sg="ASM_GSM_FILTER"][data-want="off"]')) !== 'true') f.fail('Enter did not pick Off for the ASM/GSM filter'); await kb.press('Enter'); }
  if (await s9sTabTo(f, '#st-f-email')) { await kb.type('sample@example.invalid'); if (await s9sTabTo(f, '[data-action="alerts-save"]', 20)) { await kb.press('Enter'); await s9sWaitPosts(f, 1, 'the Alerts save by keyboard'); } }
  f.expect('the Alerts save by keyboard sent', f.posts().map((p) => [p.path, p.body]), [['/api/settings', { notify_email_to: 'sample@example.invalid' }]]);
  // Watch list, Daily emails, Tools: a switch with Space; Appearance with Enter; Run opens its confirmation and Escape closes it
  if (await s9sTabTo(f, '[data-sw="flows_breadth"][data-want="off"]')) { await kb.press('Space'); if ((await pressed('[data-sw="flows_breadth"][data-want="off"]')) !== 'true') f.fail('Space did not pick Off for the flows switch'); }
  if (await s9sTabTo(f, '[data-sw="digest_charts"][data-want="off"]')) { await kb.press('Space'); if ((await pressed('[data-sw="digest_charts"][data-want="off"]')) !== 'true') f.fail('Space did not pick Off for the charts switch'); }
  if (await s9sTabTo(f, '[data-action="run-check"]')) { await kb.press('Enter'); if (await s9sWaitDialog(f, 'Run by keyboard')) { await kb.press('Escape'); await f.pause(300); } }
  if (await s9sTabTo(f, '[data-look="size"][data-want="large"]')) { await kb.press('Enter'); if ((await pressed('[data-look="size"][data-want="large"]')) !== 'true') f.fail('Enter did not pick Large'); }
  f.expect('requests of the keyboard pass', f.posts().length, 1);
  // every card with a control has been reached; the Read-only card has none of its own (the retry button is hidden)
  const ro = await page.evaluate(() => [...document.querySelectorAll('[data-section="st-readonly"] button, [data-section="st-readonly"] input')].filter((e) => !e.closest('[hidden]') && getComputedStyle(e).display !== 'none').length);
  if (ro) f.fail(`the Read-only card has ${ro} control(s) that can be reached`);
  await f.close();
}
// the page of a state at a phone width: a confirmation also fits
async function s9sFlowPhoneDialogs(browser, base, problems) {
  for (const flow of [s9sFlowReal, s9sFlowEnable, s9sFlowRaise, s9sFlowOff]) await flow(browser, base, problems, 390);
  await s9sFlowKeyboard(browser, base, problems, 390);
}

// ---- the whole stage 9s run ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// the saved file cannot be read: Enable and both raises are off with the reason in words, a forced press sends nothing and opens nothing; lowering still goes. And the same when the file becomes unreadable while a confirmation is open.
async function s9sFlowUnreadable(browser, base, problems) {
  const f = await s9sOpen(browser, base, problems, 'unreadable', { def: 'unreadable' }); const page = f.page;
  if (!(await s9sDisabled(f, '[data-action="enable"]'))) f.fail('with the saved file unreadable Enable is on');
  if (!((await f.text('[data-section="st-enable"]')) || '').includes(S9S_FILE_OFF)) f.fail('the Enable card does not say that the saved settings could not be read');
  await page.fill('#st-box-budget', '1,00,000'); await page.fill('#st-box-pct', '8'); await f.pause(300);
  for (const [sel, box] of [['[data-action="budget-save"]', '#st-check-budget'], ['[data-action="max-save"]', '#st-check-pct']]) {
    if (!(await s9sDisabled(f, sel))) f.fail(`with the saved file unreadable ${sel} is on for a raise`);
    if ((await f.text(box)) !== S9S_FILE_OFF) f.fail(`the check under ${box} reads ${JSON.stringify(await f.text(box))}, not the unreadable-file line`);
  }
  for (const sel of ['[data-action="enable"]', '[data-action="budget-save"]', '[data-action="max-save"]']) await page.click(sel, { force: true, timeout: 2000 }).catch(() => { /* off */ });
  await f.pause(400);
  if (await page.locator('dialog[open]').count()) f.fail('a refused control opened a confirmation');
  f.expect('requests made by pressing refused controls', f.posts().length, 0);
  f.postAnswer('/api/approvals/budget', 'budget_lower'); f.postAnswer('/api/approvals/max-order', 'max_ok');
  await page.fill('#st-box-budget', '10,000'); await page.fill('#st-box-pct', ''); await f.pause(300);
  if (await s9sDisabled(f, '[data-action="budget-save"]')) f.fail('with the saved file unreadable lowering the budget is off');
  else {
    await page.click('[data-action="budget-save"]');
    if (await s9sWaitDialog(f, 'lowering the budget with the saved file unreadable')) { await page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(f, 1, 'lowering the budget with the saved file unreadable'); }
  }
  f.expect('the body of the lowering', f.posts()[0] && f.posts()[0].body, { budget: 10000 });
  await f.close();
  // the file becomes unreadable while the confirmation is open: nothing is sent
  const plain = { state: 'state_plain', approvals: 'appr_dry_green', integ: 'integ_never' };
  for (const c of [
    { name: 'Enable', open: (pg) => pg.click('[data-action="enable"]'), word: 'ENABLE', msg: 'enable-message', path: '/api/approvals/enable' },
    { name: 'budget raise', open: async (pg) => { await pg.fill('#st-box-budget', '1,00,000'); await pg.click('[data-action="budget-save"]'); }, word: 'RAISE', msg: 'budget-message', path: '/api/approvals/budget' },
    { name: 'per-order raise', open: async (pg) => { await pg.fill('#st-box-pct', '8'); await pg.click('[data-action="max-save"]'); }, word: 'RAISE', msg: 'budget-message', path: '/api/approvals/max-order' },
  ]) {
    const g = await s9sOpen(browser, base, problems, 'unreadable-while-asked', { def: plain });
    await c.open(g.page);
    if (await s9sWaitDialog(g, `${c.name} while the file becomes unreadable`)) {
      g.setDef('unreadable');   // what the engine says once its saved file cannot be read
      await g.page.fill('dialog[open] .dialog-input', c.word); await g.page.click('dialog[open] .dialog-confirm'); await g.pause(1200);
      g.expect(`requests of the ${c.name} whose file became unreadable`, g.posts().length, 0);
      const said = (await g.text(`[data-role="${c.msg}"]`)) || '';
      if (!said.includes(S9S_FILE_OFF) || !/^Nothing was sent/.test(said)) g.fail(`the ${c.name} card says ${JSON.stringify(said)} when its file became unreadable`);
    }
    await g.close();
  }
}
// switching Telegram commands on opens a confirmation that says what the commands can do; Cancel sends nothing; a yes sends one request
async function s9sFlowTelegram(browser, base, problems) {
  const WORDS = 'Your Telegram chat can ask the agent questions and place practice orders. When real orders are enabled, a real order you review there can also be placed from the chat. The chat can also install a checked update of the agent, after you confirm there.';
  const f = await s9sOpen(browser, base, problems, 'telegram', { def: 'plain' }); const page = f.page;
  f.postAnswer('/api/settings', 'save_ok');
  const press = async () => { await page.click('[data-sw="telegram_commands"][data-want="on"]'); await page.click('[data-action="alerts-save"]'); };
  if (!((await f.text('[data-section="st-alerts"]')) || '').includes(WORDS)) f.fail('the Alerts card does not say what the Telegram commands can do');
  await press();
  if (await s9sWaitDialog(f, 'switching Telegram commands on')) {
    const text = await page.evaluate(() => document.querySelector('dialog[open]').textContent.replace(/\s+/g, ' '));
    if (!text.includes(WORDS)) f.fail('the confirmation of Telegram commands does not carry the sentence');
    const info = await s9sDialogInfo(page); if (info.hasBox) f.fail('switching Telegram commands on asks for a word');
    await page.click('dialog[open] .dialog-cancel'); await f.pause(500);
    f.expect('requests after Cancel', f.posts().length, 0);
  }
  await page.click('[data-action="alerts-save"]');   // (the pick is kept after Cancel; pressing On again would undo it)
  if (await s9sWaitDialog(f, 'the second press')) { await page.click('dialog[open] .dialog-confirm'); await s9sWaitPosts(f, 1, 'Telegram commands on'); }
  f.expect('the body', f.posts()[0] && f.posts()[0].body, { telegram_commands: true });
  await f.close();
}
async function runStage9s(browser, base, problems, shots) {
  const only = process.env.STAGE9S_ONLY ? process.env.STAGE9S_ONLY.split(',') : null;
  s9sShots = shots;
  s9sCov = h9Coverage(S9S_COVERED);
  for (const name of Object.keys(S9S_STATES)) {
    if (only && !only.includes(name)) continue;
    const widths = name === 'plain' || name === 'halted' ? [1440, 1024, 768, 412, 390] : [1440];
    for (const w of widths) await checkOne(browser, base, 'health', S9S_SIZES[w], problems, shots, s9sBuild(name, s9sCov));
  }
  const flowOn = (fn) => !only || only.includes('flows') || only.includes(fn.name.replace(/^s9sFlow/, '').toLowerCase());   // (a flow can also be run alone while working on it, e.g. STAGE9S_ONLY=held)
  for (const fl of [s9sFlowReal, s9sFlowEnable, s9sFlowRaise, s9sFlowOff]) if (flowOn(fl)) await fl(browser, base, problems, 1440);
  for (const fl of [s9sFlowArmed, s9sFlowStale, s9sFlowSecrets, s9sFlowHalted, s9sFlowStop, s9sFlowHeld, s9sFlowUnreadable, s9sFlowTelegram, s9sFlowLook, s9sFlowTools, s9sFlowToolsLeave, s9sFlowNothing, s9sFlowLimits]) if (flowOn(fl)) await fl(browser, base, problems);
  if (flowOn(s9sFlowKeyboard)) await s9sFlowKeyboard(browser, base, problems, 1440);
  if (flowOn(s9sFlowPhoneDialogs)) await s9sFlowPhoneDialogs(browser, base, problems);
  const rep = s9sCov.report();
  console.log(`Settings JS coverage: ${rep.line}`);
  if (rep.never.length) console.log(`functions of the Settings files the run never called (information, not a failure): ${rep.never.length}: ${rep.never.slice(0, 40).join('; ')}`);
  rep.missing.forEach((n) => problems.push(`no coverage was read for ${n} (it never loaded)`));
}

// ===================== The practice side (stage 9b, part 1), the dedicated check: --stage9b ==============================================================================================================
// The Practice view of the new dashboard (the address says ?account=practice) in Chromium, with every request answered by this tool from the fixtures and every request recorded:
//  - the practice account's answers come from tests/fixtures/next/practice-state.json and practice-answers.json (built by the real engine over fakes: tests/next_practice_answers.py); the Live reads of the
//    page it is drawn in come from the fixtures of that page's own stage;
//  - a GET under the practice prefix is answered only for the three practice reads (the state, a look-up, a suggested size); any other GET there, a GET with no fixture and another origin fail the run;
//  - a POST is accepted only under the practice prefix at one of the nine addresses of the shell client's frozen PRACTICE_POSTS list (read from the client's own source at run time); it is recorded with
//    its body and answered from a fixture, or, in the one "no answer" state, dropped on purpose. A POST to a Live /api/ address, a POST outside the nine and any other method fail the run and are aborted;
//  - the states of S9B_DEFS, each at 1440, 1024, 768 and 390 px, and the six other destinations in the Practice view at 1440 px, with the generic rules of every stage (no sideways scroll, contrast,
//    Tab reaches every control, 44 px targets, no console error) and the rules of this stage: the PRACTICE badge and the tinted edge are there and the engine's own mode badge stays beside them, every
//    confirmation's text ends with the practice sentence, the requests each state made are exactly the ones it was meant to make;
//  - every browser context is watched for Content-Security-Policy violations (watchPolicy), and Chromium's own function coverage of the practice files is printed (information, not a failure).
// Pictures (--stage9b --shots) go only to docs/design/rebuild/stage9b, from the fixtures only.
const S9B_PREFIX = '/demo';
const S9B_SENTENCE = 'Practice account only; Groww is never touched.';
const S9B_CHIP = 'PRACTICE · practice money only';
const S9B_NOT_KNOWN = 'Not known: check the practice portfolio';
const S9B_STOPPED_WHY = 'Trading is stopped, so the engine refuses this until the stop is released. Cancel, Edit stop and What if I sell? still work.';
const S9B_READS = ['/api/state', '/api/lookup', '/api/size'];   // the three practice reads
const S9B_SECTIONS = ['pr-stats', 'pr-positions', 'pr-order', 'pr-waiting', 'pr-sales', 'pr-account'];
const S9B_COVERED = ['/next/static/pages/practice.js', '/next/static/pages/practice-model.js', '/next/static/services/practice-service.js'];
const S9B_WIDTHS = [1440, 1024, 768, 390];
const S9B_SIZES = { 1440: [1440, 900], 1024: [1024, 768], 768: [768, 1024], 390: [390, 844] };
const H9B_SHOTS = { empty: [1440, 1024, 768, 390], positions: [1440, 1024, 768, 390], waiting: [1440, 1024, 768, 390], refused: [1440, 1024, 768, 390], stopped: [1440, 1024, 768, 390], not_known: [1440, 1024, 768, 390], overview: [1440], deals: [1440], research: [1440], strategy: [1440], screener: [1440], health: [1440] };
const H9B_DIALOG_SHOTS = { buy_confirm: [1440, 1024, 768, 390], filter_confirm: [1440, 1024, 768, 390], close_confirm: [1440, 1024, 768, 390], sell_confirm: [1440, 1024, 768, 390], reset_confirm: [1440, 1024, 768, 390], reset_groww_confirm: [1440, 1024, 768, 390], copy_confirm: [1440, 1024, 768, 390], copy_again_confirm: [1440, 1024, 768, 390] };   // the eight confirmations: the window with the box open, not the whole page
const H9B_CLIP = 16000;   // CSS pixels: a picture shows at most the top of the page this tall
const h9bFile = (name, w) => path.join(SHOTS_DIR9B, `practice-${name.replace(/_/g, '-')}-${w}.jpg`);
const S9B_STATE = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'practice-state.json'), 'utf8'));
const S9B_FX = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'practice-answers.json'), 'utf8'));
let s9bCov = null;
// the nine addresses, as the shell's own client writes them (never a second list kept here)
function s9bPostList() {
  const src = fs.readFileSync(path.join(ROOT, 'trading_agent', 'ui', 'next', 'services', 'api-client.js'), 'utf8');
  const m = /var PRACTICE_POSTS = Object\.freeze\(\[([\s\S]*?)\]\)/.exec(src);
  const list = m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
  if (list.length !== 9 || list.some((p) => !/^\/api\/[a-z/-]+$/.test(p))) throw new Error(`the client's PRACTICE_POSTS list could not be read as nine /api/ paths: ${JSON.stringify(list)}`);
  return list;
}
// The Live reads of the page a state is drawn in: the answers that page's own stage is checked with. While stopped, the Live state carries the same halt as the practice state (one state folder).
function s9bLive(page, halt) {
  const a = page === 'overview' ? overviewAnswers('live') : page === 'deals' ? dealsAnswers('dry') : page === 'research' ? researchAnswers('live') : page === 'strategy' ? strategyAnswers('live', 'state_forward_clear', 'paper')
    : page === 'screener' ? Object.assign(overviewAnswers('live'), { '/api/screener': FX('screener').complete }) : page === 'health' ? healthAnswers('healthy') : portfolioAnswers('live');
  if (halt) { const st = typeof a['/api/state'] === 'function' ? a['/api/state']() : a['/api/state']; a['/api/state'] = Object.assign({}, st, { halt, running_jobs: [] }); }
  return a;
}
function s9bHandler(st) {
  return (origin, fail) => async (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname, m = r.method();
    if (u.origin !== origin) { fail(`blocked request to another host ${m} ${r.url()}`); return route.abort(); }
    const practice = p === S9B_PREFIX || p.startsWith(S9B_PREFIX + '/'), inner = practice ? p.slice(S9B_PREFIX.length) : p;
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const answer = (v) => (v && v.__error ? json(v.__error.status, Object.assign({ error: v.__error.message }, Object.fromEntries(Object.entries(v.__error).filter(([k]) => k !== 'status' && k !== 'message')))) : json(200, v));   // a refusal keeps the flags the engine sends beside its words
    if (m === 'GET') {
      if (!practice && !p.startsWith('/api/')) {
        if (!shellFile(p, u.search)) fail(`a request that is not one of the shell's files: GET ${p}${u.search}`);
        return route.continue();
      }
      st.log.push({ method: 'GET', path: p, search: u.search });
      if (practice && !S9B_READS.includes(inner)) { fail(`a practice read outside the three allowed: GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
      const a = practice ? st.reads[inner] : st.answers[p];
      if (a === undefined) { fail(`no fixture for GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
      const v = typeof a === 'function' ? a(u) : a;
      if (v === undefined) { fail(`no fixture for GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
      return answer(v);
    }
    const raw = r.postData() || '';
    let body = null; try { body = JSON.parse(raw); } catch (e) { /* not JSON: recorded as null */ }
    const rec = { method: m, path: p, search: u.search, body };
    st.log.push(rec);
    if (m !== 'POST') { fail(`blocked ${m} ${p}`); return route.abort(); }
    if (!practice) { fail(`blocked POST ${p}${u.search}: a POST to a Live address in the practice check`); return route.abort(); }
    if (!st.postList.includes(inner) || u.search) { fail(`blocked POST ${p}${u.search}: not one of the nine practice addresses`); return route.abort(); }
    st.posts.push(rec);
    const a = st.post[inner];
    if (a === undefined) { fail(`no fixture answer for POST ${p} ${raw}`); return json(404, { error: 'no fixture' }); }
    const v = typeof a === 'function' ? a(body, st.posts.filter((x) => x.path === p).length) : a;
    if (v === S9B_NO_ANSWER) return route.abort();   // the one state whose send gets no answer at all
    return answer(v);
  };
}
const S9B_NO_ANSWER = 'no answer';

// ---- the flows of the states: each drives the page's own controls, and nothing else --------------------------------------------------------------------------------------------------------------------
const s9bWait = (page, fail, fn, arg, what) => page.waitForFunction(fn, arg, { timeout: 8000 }).then(() => true, () => { fail(`${what} never came`); return false; });
// the paper order's form. o: {symbol, shares | amount, limit, validity, stop: [type, value]}
async function s9bOrder(page, fail, o) {
  await page.fill('#pr-f-symbol', o.symbol);
  await page.press('#pr-f-symbol', 'Tab');   // the box is left: the one look-up of this ticker is asked
  await s9bWait(page, fail, (sym) => { const e = document.querySelector('[data-pr-lookup]'); return e && e.textContent.startsWith(sym + ' '); }, o.symbol, `the look-up of ${o.symbol}`);
  if (o.shares !== undefined) await page.click('button[data-pr-act="mode"][data-v="shares"]');
  await page.fill('#pr-f-size', String(o.shares !== undefined ? o.shares : o.amount));
  if (o.limit !== undefined) {
    await page.click('button[data-pr-act="ptype"][data-v="limit"]');
    await page.fill('#pr-f-limit', String(o.limit));
    await page.selectOption('#pr-f-validity', o.validity || 'day');
  }
  if (o.stop) { await page.selectOption('#pr-f-stop', o.stop[0]); await page.fill('#pr-f-stopv', String(o.stop[1])); }
  await page.waitForTimeout(150);
  await page.click('button[data-pr-act="order"]');
}
const s9bDialog = (page, fail, title) => s9bWait(page, fail, (t) => { const d = document.querySelector('dialog[open]'); return !!d && (d.querySelector('.dialog-title') || {}).textContent === t; }, title, `the confirmation "${title}"`);
const s9bConfirm = async (page) => { await page.click('dialog[open] .dialog-confirm'); };
const s9bResult = (page, fail, section, kind) => s9bWait(page, fail, ([s, k]) => { const e = document.querySelector(`[data-section="${s}"] .pr-result`); return !!e && e.getAttribute('data-kind') === k && !document.querySelector('dialog[open]'); }, [section, kind], `the "${kind}" line of ${section}`);
// after a flow that ends on the page (not in a confirmation): the account was read again, and the keyboard starts from the top like on a fresh page
async function s9bRest(page) {
  await page.waitForTimeout(500);
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); window.scrollTo(0, 0); });
}
// name -> {page (the destination, Portfolio unless said), state (key of practice-state.json), flow, dialog (the title of the confirmation left open), post (address -> key of practice-answers.json),
//          allow (answers that are HTTP errors on purpose), posts (the addresses the state must have sent to, in order), expect (texts the page must hold), result ([section, kind, text])}
const S9B_DEFS = {
  empty: { state: 'empty', expect: ['No practice trades yet. Place a paper order below.', 'No waiting orders.', 'Nothing has been sold by a stop-loss.'], posts: [] },
  positions: { state: 'full', expect: ['SAMPLE-A', 'SAMPLE-D', 'No stop: nothing will sell this automatically', 'Practice stops are checked every minute in market hours while the dashboard is running; prices may be delayed.'], posts: [] },
  waiting: { state: 'full', post: { '/api/order': 'order_waiting' }, posts: ['/api/order'], result: ['pr-order', 'waiting', 'Order waiting: buy SAMPLE-A at ₹240 or lower (now ₹250)'],
    flow: async (page, fail) => { await s9bOrder(page, fail, { symbol: 'SAMPLE-A', amount: 5000, limit: 240, validity: 'gtc', stop: ['percent', 8] }); if (await s9bDialog(page, fail, 'Place a paper buy?')) await s9bConfirm(page); await s9bResult(page, fail, 'pr-order', 'waiting'); await s9bRest(page); } },
  refused: { state: 'empty', post: { '/api/order': 'order_band' }, allow: [{ path: '/demo/api/order', status: 400 }], posts: ['/api/order'], result: ['pr-order', 'refused', 'SAMPLE-H: price band 5%: liquidity can vanish in a fall; not bought'],
    flow: async (page, fail) => { await s9bOrder(page, fail, { symbol: 'SAMPLE-H', shares: 5 }); if (await s9bDialog(page, fail, 'Place a paper buy?')) await s9bConfirm(page); await s9bResult(page, fail, 'pr-order', 'refused'); await s9bRest(page); } },
  stopped: { state: 'halted', stopped: true, expect: [S9B_STOPPED_WHY], posts: [] },
  not_known: { state: 'full', post: { '/api/order': S9B_NO_ANSWER }, dropped: ['/demo/api/order'], posts: ['/api/order'], result: ['pr-order', 'unknown', S9B_NOT_KNOWN],
    flow: async (page, fail) => { await s9bOrder(page, fail, { symbol: 'SAMPLE-A', shares: 10 }); if (await s9bDialog(page, fail, 'Place a paper buy?')) await s9bConfirm(page); await s9bResult(page, fail, 'pr-order', 'unknown'); await s9bRest(page); } },
  buy_confirm: { state: 'full', dialog: 'Place a paper buy?', posts: [],
    flow: async (page, fail) => { await s9bOrder(page, fail, { symbol: 'SAMPLE-A', shares: 10 }); await s9bDialog(page, fail, 'Place a paper buy?'); } },
  filter_confirm: { state: 'empty', dialog: 'The buy filters hold this back', post: { '/api/order': 'order_filter_warning' }, allow: [{ path: '/demo/api/order', status: 409 }], posts: ['/api/order'],
    flow: async (page, fail) => { await s9bOrder(page, fail, { symbol: 'SAMPLE-G', shares: 5 }); if (await s9bDialog(page, fail, 'Place a paper buy?')) await s9bConfirm(page); await s9bDialog(page, fail, 'The buy filters hold this back'); } },
  close_confirm: { state: 'full', dialog: 'Close the whole position?', posts: [],
    flow: async (page, fail) => { await page.click('button[data-pr-act="close"][data-sym="SAMPLE-A"]'); await s9bDialog(page, fail, 'Close the whole position?'); } },
  sell_confirm: { state: 'full', dialog: 'Sell in practice?', post: { '/api/practice/sell-preview': 'preview_loss' }, posts: ['/api/practice/sell-preview'],
    flow: async (page, fail) => {
      await page.click('button[data-pr-act="sell-open"][data-sym="SAMPLE-F"]');   // the panel opens and asks for the preview of the whole holding by itself
      if (await s9bWait(page, fail, () => { const b = document.querySelector('button[data-pr-act="sell"]'); return !!b && !b.disabled; }, null, 'the Sell button of a preview that arrived')) await page.click('button[data-pr-act="sell"]');
      await s9bDialog(page, fail, 'Sell in practice?');
    } },
  reset_confirm: { state: 'full', dialog: 'Reset the practice account?', posts: [],
    flow: async (page, fail) => { await page.click('button[data-pr-act="reset"]'); await s9bDialog(page, fail, 'Reset the practice account?'); } },
  reset_groww_confirm: { state: 'full', dialog: 'Reset to my Groww portfolio?', posts: [],
    flow: async (page, fail) => { await page.click('button[data-pr-act="reset-groww"]'); await s9bDialog(page, fail, 'Reset to my Groww portfolio?'); } },
  copy_confirm: { state: 'empty', dialog: 'Copy into practice account?', posts: [],
    flow: async (page, fail) => { await page.click('button[data-pr-act="copy"]'); await s9bDialog(page, fail, 'Copy into practice account?'); } },
  copy_again_confirm: { state: 'empty', dialog: 'Copy again?', post: { '/api/practice/copy-groww': 'copy_needs_confirm' }, allow: [{ path: '/demo/api/practice/copy-groww', status: 409 }], posts: ['/api/practice/copy-groww'],
    flow: async (page, fail) => { await page.click('button[data-pr-act="copy"]'); if (await s9bDialog(page, fail, 'Copy into practice account?')) await s9bConfirm(page); await s9bDialog(page, fail, 'Copy again?'); } },
  overview: { page: 'overview', state: 'full', expect: ['Practice money'], posts: [] },
  deals: { page: 'deals', state: 'full', expect: ['Live only'], posts: [] },
  research: { page: 'research', state: 'full', posts: [] },
  strategy: { page: 'strategy', state: 'full', expect: ['Same in Live and Practice: this page shows market and research data, not account money.'], posts: [] },
  screener: { page: 'screener', state: 'full', expect: ['Same in Live and Practice: this page shows market and research data, not account money.'], posts: [] },
  health: { page: 'health', state: 'full', expect: ['Live only: this page controls or reports on the real agent.'], posts: [] },
};

// ---- what every state's page must hold (on top of the rules of every stage) -------------------------------------------------------------------------------------------------------------------------------
async function s9bChecks(page, st, width, fail) {
  const d = st.def;
  const facts = await page.evaluate(() => ({
    text: document.querySelector('#page').textContent, whole: document.body.textContent, chip: (document.getElementById('context') || {}).textContent || '', edge: document.querySelector('.shell').getAttribute('data-context'),
    live: document.getElementById('account-live').getAttribute('aria-pressed'), practice: document.getElementById('account-practice').getAttribute('aria-pressed'), hash: location.hash, title: document.title,
    doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, win: window.innerWidth,
    dialogs: [...document.querySelectorAll('dialog[open]')].map((e) => ({ title: (e.querySelector('.dialog-title') || {}).textContent || '', text: ((e.querySelector('.dialog-text') || {}).textContent || '').trim(), all: e.textContent })),
    sections: [...document.querySelectorAll('#page [data-slot="pf-practice"] [data-section]')].map((s) => [s.getAttribute('data-section'), s.getAttribute('data-state')]),
    store: { local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie } }));
  if (facts.chip.trim() !== S9B_CHIP) fail(`the PRACTICE badge reads ${JSON.stringify(facts.chip)}`);
  if (facts.edge !== 'practice') fail(`.shell has data-context=${JSON.stringify(facts.edge)}, not "practice"`);
  if (facts.practice !== 'true' || facts.live !== 'false') fail(`the Live and Practice switch does not show Practice as pressed (${facts.live}, ${facts.practice})`);
  if (!/[?&]account=practice(&|$)/.test(facts.hash)) fail(`the address lost the account: ${facts.hash}`);
  if (!/ · Practice · /.test(facts.title)) fail(`the tab's title does not say Practice: ${JSON.stringify(facts.title)}`);
  if (facts.doc > facts.win || facts.body > facts.win) fail(`the page scrolls sideways after its flow (scrollWidth ${facts.doc}/${facts.body} > width ${facts.win})`);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Paper trading only/]) if (bad.test(facts.text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(facts.text)) fail('the page text still says "Loading…"');
  if (facts.store.local.some((k) => k !== 'liveSeen') || facts.store.session.length || facts.store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(facts.store)}`);
  for (const want of d.expect || []) if (!facts.whole.includes(want)) fail(`the page does not say "${want}"`);
  // the confirmation: the one this state leaves open, and its text ends with the practice sentence
  if (d.dialog) {
    if (facts.dialogs.length !== 1 || facts.dialogs[0].title !== d.dialog) fail(`the open confirmation is ${JSON.stringify(facts.dialogs.map((x) => x.title))}, expected "${d.dialog}"`);
  } else if (facts.dialogs.length) fail(`a confirmation is open in a state that has none: ${JSON.stringify(facts.dialogs.map((x) => x.title))}`);
  for (const x of facts.dialogs) {
    if (!x.text.endsWith(S9B_SENTENCE)) fail(`the text of the confirmation "${x.title}" does not end with "${S9B_SENTENCE}": ${JSON.stringify(x.text.slice(-120))}`);
    if (!/Practice account: practice money/.test(x.all)) fail(`the confirmation "${x.title}" does not name the practice account in its rows`);
    if (/dialog-input/.test(await page.evaluate(() => document.querySelector('dialog[open]').innerHTML))) fail(`the confirmation "${x.title}" asks for a typed word`);
  }
  // the requests: exactly the sends this state was meant to make, each once, and the practice state was read
  const sent = st.posts.map((x) => x.path);
  if (JSON.stringify(sent) !== JSON.stringify((d.posts || []).map((x) => S9B_PREFIX + x))) fail(`the POSTs were ${JSON.stringify(sent)}, expected ${JSON.stringify((d.posts || []).map((x) => S9B_PREFIX + x))}`);
  const reads = st.log.filter((l) => l.method === 'GET' && l.path === S9B_PREFIX + '/api/state').length;
  const wantsState = !d.page || d.page === 'overview';   // Portfolio and Overview draw the practice account; the other destinations may read nothing of it
  if (wantsState && reads < 1) fail('the practice state was never read');
  if (d.result) {
    const got = await page.evaluate((s) => { const e = document.querySelector(`[data-section="${s}"] .pr-result`); return e ? { kind: e.getAttribute('data-kind'), text: (e.querySelector('.pr-result-text') || {}).textContent || '' } : null; }, d.result[0]);
    if (!got || got.kind !== d.result[1] || got.text !== d.result[2]) fail(`the result line of ${d.result[0]} is ${JSON.stringify(got)}, expected ${JSON.stringify(d.result.slice(1))}`);
    if (reads < 2) fail(`after the answer the practice account was not read again (${reads} read(s))`);
    if (/Sending…/.test(facts.text)) fail('a control still reads "Sending…" after the answer');
    if (await page.locator('button[data-pr-act="order"]').isDisabled()) fail('the paper order button stayed off after the answer');
  }
  if (d.page) return;
  // ---- the Portfolio page in the Practice view ----
  if (JSON.stringify(facts.sections.map((x) => x[0])) !== JSON.stringify(S9B_SECTIONS)) fail(`the practice sections read ${JSON.stringify(facts.sections.map((x) => x[0]))}`);
  facts.sections.filter((x) => x[1] !== 'ready').forEach((x) => fail(`section ${x[0]} is in the "${x[1]}" state although every read worked`));
  if (!facts.text.includes(S9B_SENTENCE)) fail(`the page does not say "${S9B_SENTENCE}"`);
  if (!/Live only: the sections below show your real Groww account, not practice money\./.test(facts.text)) fail('the Live-only sections are not marked as such');
  await page.evaluate(() => document.querySelectorAll('#page .table-box').forEach((b) => { b.scrollLeft = 0; }));   // (Tab may have scrolled a box to a button at its right end: the cue is judged from the left end)
  await page.waitForTimeout(150);
  (await page.evaluate(tablesWithoutCue)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
  const off = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((b) => b.disabled), sel);
  if (d.stopped) {
    for (const sel of ['button[data-pr-act="order"]', 'button[data-pr-act="close"]', 'button[data-pr-act="copy"]', 'button[data-pr-act="reset"]', 'button[data-pr-act="reset-groww"]']) {
      const v = await off(sel); if (!v.length || v.some((x) => x !== true)) fail(`while stopped ${sel} is not disabled (${JSON.stringify(v)})`);
    }
    for (const sel of ['button[data-pr-act="cancel"]', 'button[data-pr-act="stop-open"]', 'button[data-pr-act="sell-open"]']) {
      const v = await off(sel); if (!v.length || v.some((x) => x !== false)) fail(`while stopped ${sel} should stay usable (${JSON.stringify(v)})`);
    }
    const why = await page.evaluate((w) => ['pr-positions', 'pr-order', 'pr-account'].filter((s) => !(document.querySelector(`[data-section="${s}"]`) || { textContent: '' }).textContent.includes(w)), S9B_STOPPED_WHY);
    why.forEach((s) => fail(`while stopped the section ${s} does not give the reason in words`));
    if (!(await page.evaluate(() => document.getElementById('stop').disabled))) fail('the header Stop control is not in its stopped state');
  } else if (!d.dialog) {
    const v = await off('button[data-pr-act="order"], button[data-pr-act="copy"], button[data-pr-act="reset"], button[data-pr-act="reset-groww"]');
    if (v.length !== 4 || v.some((x) => x !== false)) fail(`a send is off on a page that is not stopped and has nothing out (${JSON.stringify(v)})`);
  }
}

function s9bBuild(name, cov, postList) {
  const d = S9B_DEFS[name], states = S9B_STATE(), fx = S9B_FX(), ps = states[d.state], dialogShot = Object.prototype.hasOwnProperty.call(H9B_DIALOG_SHOTS, name);
  const widths = (dialogShot ? H9B_DIALOG_SHOTS : H9B_SHOTS)[name] || [];
  const looks = { 'SAMPLE-A': fx.lookup, 'SAMPLE-G': fx.lookup_filter, 'SAMPLE-H': fx.lookup_band };
  const st = { name, def: d, stage9b: true, practice: true, hash: `${d.page || 'portfolio'}?account=practice`, coverage: cov, timezone: H9_TZ, scale: 1, quality: QUALITY9B, clip: H9B_CLIP, stopped: d.stopped === true, clock: HEALTH_NOW,
    answers: s9bLive(d.page || 'portfolio', d.stopped ? ps.halt : null), allow: d.allow || [], dropped: d.dropped || [], log: [], posts: [], postList, post: {},
    reads: { '/api/state': ps, '/api/lookup': (u) => looks[(u.searchParams.get('ticker') || '').toUpperCase()], '/api/size': (u) => ((u.searchParams.get('ticker') || '').toUpperCase() === 'SAMPLE-A' ? fx.size : undefined) },
    shoot: (w) => !dialogShot && widths.includes(w), shotFile: (w) => h9bFile(name, w), dialog: !!d.dialog };
  for (const [p, key] of Object.entries(d.post || {})) { if (key !== S9B_NO_ANSWER && fx[key] === undefined) throw new Error(`practice-answers.json has no "${key}"`); st.post[p] = key === S9B_NO_ANSWER ? key : fx[key]; }
  if (ps === undefined) throw new Error(`practice-state.json has no "${d.state}"`);
  st.handler = s9bHandler(st);
  if (d.flow) st.early = async (page, fail) => {
    await d.flow(page, fail);
    if (dialogShot && SHOTS && widths.includes(page.viewportSize().width)) {   // the window with the box open (a whole-page picture would put the box out of place)
      const file = h9bFile(name, page.viewportSize().width); fs.mkdirSync(path.dirname(file), { recursive: true });
      await page.waitForTimeout(200);
      await page.screenshot({ path: file, type: 'jpeg', quality: QUALITY9B_DIALOG }); st.shots.push(file);
    }
  };
  return st;
}
async function runStage9b(browser, base, problems, shots) {
  const only = process.env.STAGE9B_ONLY ? process.env.STAGE9B_ONLY.split(',') : null;
  const postList = s9bPostList();
  s9bCov = h9Coverage(S9B_COVERED);
  for (const name of Object.keys(S9B_DEFS)) {
    if (only && !only.includes(name)) continue;
    const widths = S9B_DEFS[name].page ? [1440] : S9B_WIDTHS;
    for (const w of widths) { const st = s9bBuild(name, s9bCov, postList); st.shots = shots; await checkOne(browser, base, S9B_DEFS[name].page || 'portfolio', S9B_SIZES[w], problems, shots, st); }
  }
  const rep = s9bCov.report();
  console.log(`Practice JS coverage: ${rep.line}`);
  if (rep.never.length) console.log(`functions of the practice files the run never called (information, not a failure): ${rep.never.length}: ${rep.never.slice(0, 40).join('; ')}`);
  rep.missing.forEach((n) => problems.push(`no coverage was read for ${n} (it never loaded)`));
}

// ---- the Content-Security-Policy of /next, for every stage: no page of any run may break it -------------------------------------------------------------------------------------------------------------
// Every browser context any stage makes is given a listener for the browser's own `securitypolicyviolation` event (reported through the console, before any script of the page runs) and its pages are
// watched for Chromium's own "Refused to ..." console lines; any one fails the run. The attack flow of --stage9 marks its own page as expected (it breaks the policy on purpose, to see it hold).
const NEXT_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'sha256-3pRED1tOXas1FXFoPb9TGCjmYe9XQsmO9OV23khV2nY='; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'";   // (the exact text tests/test_next_csp.py pins)
const CSP_HITS = [];
let cspPages = 0;
function watchPolicy(browser) {
  const make = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const ctx = await make(...args);
    await ctx.addInitScript(() => { document.addEventListener('securitypolicyviolation', (e) => { console.log('__CSP__ ' + e.violatedDirective + ' | ' + e.blockedURI + ' | ' + e.sourceFile + ':' + e.lineNumber); }, true); });
    ctx.on('page', (p) => {
      cspPages += 1;
      p.on('console', (m) => {
        if (p.__cspExpected === true) return;
        const t = m.text();
        if (t.startsWith('__CSP__') || /Content[- ]Security[- ]Policy|Refused to (?:load|execute|apply|connect|frame|create|send|evaluate|run|navigate)/i.test(t)) CSP_HITS.push(`${t} (${m.location().url || ''})`);
      });
    });
    return ctx;
  };
}

// ===================== Stage 9b, part 2 (Dismiss and Restore, the paper order of a card, the hand-offs, position size and trade cost), the dedicated check: --stage9b2 =====================================
// What part 2 added to the AI research page and to the practice order form, in Chromium, with every request answered by this tool from the fixtures and every request recorded:
//  - the recommendations, the answers of a dismiss and a restore, the position sizes and the trade costs come from tests/fixtures/next/research-sends.json (built by the real engine over fakes:
//    tests/next_research_sends_answers.py); the rest of the Live state (the runs, the deals, the connections) and the other Live reads of the page are the stage 6 research fixtures; the practice
//    account's answers are part 1's (practice-state.json, practice-answers.json);
//  - a GET is answered only from a fixture; under the practice prefix only the three practice reads are answered. A position size or a trade cost is asked only by a state whose flow presses its
//    button, and the reads each state made are compared with the ones it was meant to make;
//  - a POST is accepted only when the state was meant to send it: on the Live side only at one of the two addresses of the shell client's frozen RESEARCH_POSTS list (dismiss, restore), under the
//    practice prefix only at one of the nine of PRACTICE_POSTS (both lists are read from the client's own source at run time). Every POST is recorded with its body and compared, path and body,
//    with the list the state was meant to send. Any other POST, any other method and any other origin fail the run and are aborted;
//  - the states of S9B2_DEFS, each at 1440, 1024, 768 and 390 px, with the generic rules of every stage (no sideways scroll, contrast, Tab reaches every control, 44 px targets, no console error
//    beyond the ones --stage9b tolerates) and the rules of this part: the PRACTICE badge only in the Practice view, a paper button only there, the confirmation ends with the practice sentence,
//    a hand-off link sends nothing and fills the practice order form once.
// Pictures (--stage9b2 --shots) go only to docs/design/rebuild/stage9b-2, from the fixtures only.
const QUALITY9B2 = 40;   // the top of the page down to the part the state is about, at normal density
const QUALITY9B2_VIEW = 60;   // the window only: a confirmation or the stock drawer open
const S9B2_COVERED = ['/next/static/pages/research.js', '/next/static/pages/research-tools.js', '/next/static/pages/research-stock.js', '/next/static/pages/research-model.js', '/next/static/pages/tools-model.js', '/next/static/pages/practice.js', '/next/static/services/research-service.js'];
const S9B2_ALL = [1440, 1024, 768, 390];
const H9B2_SHOTS = { cards: [1440, 1024, 768, 390], dismissed: [1440, 1024, 768, 390], restored: [1440, 390], list_changed: [1440, 1024, 768, 390], lookup: [1440, 1024, 768, 390], tools: [1440, 1024, 768, 390], tools_refused: [1440, 1024, 768, 390], tools_none: [1440, 1024, 768, 390], paper: [1440, 1024, 768, 390], paper_stopped: [1440, 390], handoff: [1440, 1024, 768, 390] };
const H9B2_VIEW_SHOTS = { drawer: [1440, 1024, 768, 390], paper_confirm: [1440, 1024, 768, 390] };   // the window with the drawer or the box open, not the whole page
const S9B2_OWNER = { drawer: 'lookup' };   // a picture made by a state of another name
const h9b2File = (name, w) => path.join(SHOTS_DIR9B2, `part2-${name.replace(/_/g, '-')}-${w}.jpg`);
// [picture, widths] of the states a run covers (all of them, or the ones STAGE9B2_ONLY names)
function s9b2Pictures(only) { return Object.entries(Object.assign({}, H9B2_SHOTS, H9B2_VIEW_SHOTS)).filter(([n]) => !only || only.includes(S9B2_OWNER[n] || n)); }
const S9B2_SENDS = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'research-sends.json'), 'utf8'));
const S9B2_LEAD = 'A recommendation is Claude\'s view, not an order. Nothing on this page places an order.';
const S9B2_LEAD_PAPER = 'A recommendation is Claude\'s view, not an order. Nothing on this page places a real order. A paper order uses practice money only, and asks you to confirm first.';
const S9B2_SHARED = 'Hides it in Live and Practice.';
const S9B2_RESTORE_NOTE = 'Hidden from the list in Live and Practice. Restore brings one back.';
const S9B2_HANDOFF_NOTE = 'Practice buy and Practice sell open the practice order form with this stock filled in. Nothing is sent from here.';
const S9B2_DRAWER_NOTE = 'This panel only reads. ' + S9B2_HANDOFF_NOTE;
const S9B2_USE_NOTE = 'Opens the practice order form with these shares filled in. Nothing is sent from here.';
const S9B2_BAD_SYMBOL = 'Enter a stock code: letters, digits and & . _ - only, up to 20 characters.';
const S9B2_BAD_AMOUNT = 'Enter an amount above zero.';
const S9B2_PAPER_STOPPED = 'Trading is stopped, so the engine refuses a paper order until the stop is released.';
let s9b2Cov = null;
// the two addresses a dismiss and a restore may go to, as the shell's own client writes them (never a second list kept here)
function s9b2LiveList() {
  const src = fs.readFileSync(path.join(ROOT, 'trading_agent', 'ui', 'next', 'services', 'api-client.js'), 'utf8');
  const m = /var RESEARCH_POSTS = Object\.freeze\(\[([\s\S]*?)\]\)/.exec(src);
  const list = m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
  if (list.length !== 2 || list.some((p) => !/^\/api\/[a-z]+$/.test(p))) throw new Error(`the client's RESEARCH_POSTS list could not be read as two /api/ paths: ${JSON.stringify(list)}`);
  return list;
}
// The Live state of this part: the engine's own recommendations (with their numbers and suggested amounts), settings and account from research-sends.json, over the rest of the stage 6 state.
function s9b2LiveState(sends, key, halt) {
  const base = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'research.json'), 'utf8')).state, s = sends[key];
  if (!s) throw new Error(`research-sends.json has no "${key}"`);
  const st = Object.assign({}, base, s, { settings: Object.assign({}, base.settings, s.settings) });
  if (halt) Object.assign(st, { halt, running_jobs: [] });
  return st;
}
// one more recommendation arrived and the engine cut its list: every number now names the next recommendation (the hazard the engine test records)
function s9b2Moved(state) {
  const moved = JSON.parse(JSON.stringify(state));
  moved.recommendations.forEach((x) => { x.index += 1; });
  moved.recommendations = moved.recommendations.filter((x) => x.index <= 5);
  moved.recommendations.push({ at: '2026-11-30T04:00:00+00:00', action: 'buy', ticker: 'SAMPLE-G', headline: 'An older call', rationale: 'An invented reason.', confidence: 'low', suggested_notional_usd: 0.0, currency: 'INR', investor: '', index: 0 });
  return moved;
}
function s9b2Handler(st) {
  return (origin, fail) => async (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname, m = r.method();
    if (u.origin !== origin) { fail(`blocked request to another host ${m} ${r.url()}`); return route.abort(); }
    const practice = p === S9B_PREFIX || p.startsWith(S9B_PREFIX + '/'), inner = practice ? p.slice(S9B_PREFIX.length) : p;
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const answer = (v) => (v && v.__error ? json(v.__error.status, Object.assign({ error: v.__error.message }, Object.fromEntries(Object.entries(v.__error).filter(([k]) => k !== 'status' && k !== 'message')))) : json(200, v));
    if (m === 'GET') {
      if (!practice && !p.startsWith('/api/')) {
        if (!shellFile(p, u.search)) fail(`a request that is not one of the shell's files: GET ${p}${u.search}`);
        return route.continue();   // (the sample server serves the shell's own files; nothing else gets past this handler)
      }
      st.log.push({ method: 'GET', path: p, search: u.search });
      if (practice && !S9B_READS.includes(inner)) { fail(`a practice read outside the three allowed: GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
      const a = practice ? st.reads[inner] : st.answers[p];
      const v = typeof a === 'function' ? a(u) : a;
      if (v === undefined) { fail(`no fixture for GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
      return answer(v);
    }
    const raw = r.postData() || '';
    let body = null; try { body = JSON.parse(raw); } catch (e) { /* not JSON: recorded as null */ }
    const rec = { method: m, path: p, search: u.search, body };
    st.log.push(rec);
    if (m !== 'POST') { fail(`blocked ${m} ${p}`); return route.abort(); }
    if (u.search) { fail(`blocked POST ${p}${u.search}: a send with a query`); return route.abort(); }
    if (practice ? !st.postList.includes(inner) : !st.liveList.includes(p)) { fail(`blocked POST ${p}: ${practice ? 'not one of the nine practice addresses' : 'a POST to a Live address other than dismiss and restore'}`); return route.abort(); }
    const a = (practice ? st.post : st.livePost)[inner];
    if (a === undefined) { fail(`blocked POST ${p} ${raw}: this state was not meant to send it`); return route.abort(); }
    st.posts.push(rec);
    return answer(typeof a === 'function' ? a(body) : a);
  };
}

// ---- the flows: each drives the page's own controls, and nothing else ------------------------------------------------------------------------------------------------------------------------------
const s9b2Send = (page, kind, index) => page.click(`button[data-rs-send="${kind}"][data-index="${index}"]`);
const s9b2Result = (page, fail, kind) => s9bWait(page, fail, (k) => { const e = document.querySelector('[data-slot="rs-recs"] .rs-result'); return !!e && e.getAttribute('data-kind') === k && !document.querySelector('dialog[open]') && ![...document.querySelectorAll('button[data-rs-send], button[data-rs-paper]')].some((b) => /…$/.test(b.textContent)); }, kind, `the "${kind}" line of the recommendations`);
async function s9b2Lookup(page, fail, sym) {
  await page.fill('#rs-q', sym);
  await page.click('button[data-action="lookup"]');
  await s9bWait(page, fail, (s) => !!document.querySelector(`.rs-stock-card[data-symbol-card="${s}"]`), sym, `the look-up card of ${sym}`);
}
async function s9b2Size(page, fail, text, done) {
  await page.fill('#rt-size-q', text);
  await page.click('button[data-action="size"]');
  await s9bWait(page, fail, (sel) => !!document.querySelector(`[data-slot="rt-size-out"] ${sel}`), done, `the position size (${done})`);
}
async function s9b2Cost(page, fail, text, done) {
  await page.fill('#rt-cost-q', text);
  await page.click('button[data-action="cost"]');
  await s9bWait(page, fail, (sel) => !!document.querySelector(`[data-slot="rt-cost-out"] ${sel}`), done, `the trade cost (${done})`);
}
const s9b2Asked = (st, p) => st.log.filter((l) => l.method === 'GET' && l.path === p).map((l) => l.search);
// What the practice order form holds after a hand-off (or after none).
const s9b2Form = (page) => page.evaluate(() => {
  const v = (id) => { const e = document.getElementById(id); return e ? e.value : null; }, note = document.querySelector('[data-pr-filled]'), a = document.activeElement;
  const pressed = (act) => [...document.querySelectorAll(`button[data-pr-act="${act}"]`)].filter((b) => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-v')).join(',');
  return { symbol: v('pr-f-symbol'), size: v('pr-f-size'), side: pressed('side'), mode: pressed('mode'), note: note ? note.textContent : null, focus: a ? a.id : null, hash: location.hash,
    chip: ((document.getElementById('context') || {}).textContent || '').trim(), edge: document.querySelector('.shell').getAttribute('data-context'), title: document.getElementById('title').textContent,
    wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth, drawer: !!document.querySelector('.detail-drawer'), order: !!document.querySelector('button[data-pr-act="order"]') };
});
// A hand-off link is followed: the practice order form on Portfolio, in the Practice view, filled once; nothing was sent; a refresh fills nothing again.
async function s9b2Follow(page, st, fail, sel, want) {
  const sent = st.posts.length, href = await page.getAttribute(sel, 'href');
  if (href !== want.href) fail(`the link ${sel} leads to ${JSON.stringify(href)}, expected ${JSON.stringify(want.href)}`);
  st.answers = s9bLive('portfolio', null);   // (the page the link leads to reads Portfolio's own Live answers)
  await page.click(sel);
  if (!(await s9bWait(page, fail, (s) => { const e = document.getElementById('pr-f-symbol'); return !!e && e.value === s && !document.querySelector('#page [data-slot="pf-practice"] [data-state="loading"]'); }, want.symbol, `the practice order form filled for ${want.symbol} after ${sel}`))) return;
  await page.waitForTimeout(400);
  const f = await s9b2Form(page);
  const note = `Form filled for ${want.symbol}. Nothing is sent until you press Place paper ${want.side} and confirm.`;
  if (f.title !== 'Portfolio' || f.chip !== S9B_CHIP || f.edge !== 'practice') fail(`after ${sel} the page is ${JSON.stringify([f.title, f.chip, f.edge])}, not Portfolio in the Practice view with its badge`);
  if (f.hash !== '#portfolio?account=practice') fail(`after ${sel} the address is ${f.hash}: the hand-off's parameters should be gone and the account kept`);
  if (f.side !== want.side) fail(`after ${sel} the form's side is ${JSON.stringify(f.side)}, expected ${want.side}`);
  if (want.shares !== undefined ? f.mode !== 'shares' || f.size !== String(want.shares) : f.size !== '') fail(`after ${sel} the form's size is ${JSON.stringify([f.mode, f.size])}, expected ${want.shares !== undefined ? 'shares ' + want.shares : 'nothing'}`);
  if (f.note !== note) fail(`after ${sel} the form says ${JSON.stringify(f.note)}, expected ${JSON.stringify(note)}`);
  if (f.focus !== 'pr-f-size') fail(`after ${sel} the cursor is in ${JSON.stringify(f.focus)}, not the amount or shares box`);
  if (f.drawer) fail(`after ${sel} the stock drawer is still open over the practice order form`);
  if (f.wide > 0) fail(`after ${sel} the page scrolls sideways by ${f.wide} px`);
  if (st.posts.length !== sent) fail(`following ${sel} sent ${JSON.stringify(st.posts.slice(sent).map((x) => x.path))}`);
  if (s9b2Asked(st, S9B_PREFIX + '/api/lookup').length) fail(`following ${sel} looked the stock up (a hand-off asks nothing but the account's own read)`);
  if (st.coverage) await st.coverage.sample(page);
  await page.reload({ waitUntil: 'load', timeout: 30000 });
  if (!(await s9bWait(page, fail, () => !!document.querySelector('button[data-pr-act="order"]') && !document.querySelector('#page [data-slot="pf-practice"] [data-state="loading"]'), null, 'the practice order form after a refresh'))) return;
  const g = await s9b2Form(page);
  if (g.symbol !== '' || g.size !== '' || g.note !== null) fail(`a refresh after the hand-off filled the form again: ${JSON.stringify([g.symbol, g.size, g.note])}`);
  if (st.posts.length !== sent) fail('the refresh after a hand-off sent something');
}
// The stock drawer of the look-up card: its two hand-off links and its last line; the picture is the window with the drawer open.
async function s9b2Drawer(page, st, width, fail) {
  await page.click('button[data-action="open-stock"]');
  if (!(await s9bWait(page, fail, () => !!document.querySelector('.detail-drawer [data-drawer-links]') && !document.querySelector('.detail-drawer [data-state="loading"]'), null, 'the stock drawer with its hand-off links'))) return;
  await page.waitForTimeout(600);
  const d = await page.evaluate(() => {
    const dr = document.querySelector('.detail-drawer'), box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
    return { links: [...dr.querySelectorAll('[data-drawer-links] a')].map((a) => ({ text: a.textContent, href: a.getAttribute('href'), kind: a.getAttribute('data-handoff'), box: box(a), target: a.getAttribute('target') })),
      foot: (dr.querySelector('[data-drawer-foot]') || {}).textContent || null, sw: dr.scrollWidth, cw: dr.clientWidth, body: (dr.querySelector('.drawer-body') || dr).scrollWidth - (dr.querySelector('.drawer-body') || dr).clientWidth,
      wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth, buttons: [...dr.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((t) => /buy|sell|order/i.test(t)) };
  });
  const want = [['Practice buy', '#portfolio?account=practice&buy=SAMPLE-A', 'buy'], ['Practice sell', '#portfolio?account=practice&sell=SAMPLE-A', 'sell']];
  if (JSON.stringify(d.links.map((l) => [l.text, l.href, l.kind])) !== JSON.stringify(want)) fail(`the drawer's hand-off links are ${JSON.stringify(d.links.map((l) => [l.text, l.href, l.kind]))}`);
  d.links.forEach((l) => { if (l.box[0] < 44 || l.box[1] < 44) fail(`the drawer's "${l.text}" link is ${l.box.join('x')}, under 44 px`); if (l.target) fail(`the drawer's "${l.text}" link opens another window`); });
  if (d.foot !== S9B2_DRAWER_NOTE) fail(`the drawer's last line reads ${JSON.stringify(d.foot)}`);
  if (d.buttons.length) fail(`the drawer holds an order button: ${JSON.stringify(d.buttons)}`);
  if (d.sw > d.cw + 1 || d.body > 1 || d.wide > 0) fail(`the drawer or the page scrolls sideways with the drawer open (${JSON.stringify([d.sw, d.cw, d.body, d.wide])})`);
  if (st.posts.length) fail('opening the stock drawer sent something');
  if (SHOTS && H9B2_VIEW_SHOTS.drawer.includes(width)) {
    const file = h9b2File('drawer', width); fs.mkdirSync(path.dirname(file), { recursive: true });
    await dismissToasts(page);
    await page.screenshot({ path: file, type: 'jpeg', quality: QUALITY9B2_VIEW }); st.shots.push(file);
  }
  await s9b2Follow(page, st, fail, '.detail-drawer [data-drawer-links] a[data-handoff="sell"]', { href: want[1][1], symbol: 'SAMPLE-A', side: 'sell' });
}
const S9B2_ORDER = { symbol: 'SAMPLE-A', side: 'buy', notional: 25000 };
// name -> {view ("live" unless "practice"), page (AI research unless said), hash, live (key of the Live state in research-sends.json), state (key of practice-state.json), stopped, clip (the picture
//          ends under this element), flow, after (driven after the checks of every stage: a drawer, a link followed), dialog, sends (address -> the fixture answer and, for the Live side, the key
//          of the state read afterwards), posts ([address, body] the state must have sent, in order), size and costs (the reads the state must have asked, in order), allow, expect, absent,
//          result ([kind, text] of the recommendations' result line)}
const S9B2_DEFS = {
  cards: { clip: '[data-slot="rs-recs"]', expect: [S9B2_LEAD, 'Dismissed (1)', S9B2_RESTORE_NOTE], absent: [S9B2_SHARED, 'Paper buy', 'Paper sell', 'Dismiss and restore stay on the current dashboard'], posts: [],
    buttons: ['dismiss 5', 'dismiss 3', 'dismiss 2', 'dismiss 1', 'dismiss 0', 'restore 4'] },
  dismissed: { clip: '[data-slot="rs-recs"]', sends: { '/api/dismiss': ['dismiss_ok', 'state_dismissed'] }, posts: [['/api/dismiss', { index: 1 }]], result: ['dismissed', 'Dismissed.'], expect: ['Dismissed (2)', 'Restore SAMPLE-D'],
    buttons: ['dismiss 5', 'dismiss 3', 'dismiss 2', 'dismiss 0', 'restore 4', 'restore 1'], foldOpen: true,
    flow: async (page, fail) => { await s9b2Send(page, 'dismiss', 1); await s9b2Result(page, fail, 'dismissed'); await s9bRest(page); } },
  restored: { live: 'state_dismissed', clip: '[data-slot="rs-recs"]', sends: { '/api/restore': ['restore_ok', 'state_restored'] }, posts: [['/api/restore', { index: 1 }]], result: ['restored', 'Restored.'], expect: ['Dismissed (1)', 'Dismiss SAMPLE-D'],
    buttons: ['dismiss 5', 'dismiss 3', 'dismiss 2', 'dismiss 1', 'dismiss 0', 'restore 4'], foldOpen: true,
    flow: async (page, fail) => { await page.click('[data-fold="dismissed"] > summary'); await s9b2Send(page, 'restore', 1); await s9b2Result(page, fail, 'restored'); await s9bRest(page); } },
  list_changed: { clip: '[data-slot="rs-recs"]', posts: [], result: ['changed', 'The list changed. It has been read again.'], expect: ['Dismiss SAMPLE-G'],
    buttons: ['dismiss 4', 'dismiss 3', 'dismiss 2', 'dismiss 1', 'dismiss 0', 'restore 5'],
    flow: async (page, fail, st) => { st.live.state = s9b2Moved(st.live.state); await s9b2Send(page, 'dismiss', 1); await s9b2Result(page, fail, 'changed'); await s9bRest(page); } },
  lookup: { clip: '[data-slot="rs-lookup"]', posts: [], expect: ['Sample Company A', 'Open stock page', 'Position size', 'Practice buy', 'Practice sell', S9B2_HANDOFF_NOTE],
    flow: async (page, fail) => { await s9b2Lookup(page, fail, 'SAMPLE-A'); await s9bRest(page); },
    after: (page, st, width, fail) => s9b2Drawer(page, st, width, fail) },
  tools: { clip: '[data-slot="rs-tools"]', posts: [], size: ['?ticker=SAMPLE-A'], costs: ['?amount=25000'],
    expect: ['Sized on the practice account: real orders are off.', 'risk 1.0% of equity on a 2x ATR move', 'Use in paper order', S9B2_USE_NOTE, 'Round-trip total', 'Charges to buy and to sell'],
    flow: async (page, fail, st) => {
      await s9b2Lookup(page, fail, 'SAMPLE-A');
      await page.click('button[data-size-for="SAMPLE-A"]');   // "Position size" on the look-up card: the box is filled and the focus moves to the button; nothing is asked yet
      const filled = await page.evaluate(() => ({ box: document.getElementById('rt-size-q').value, focus: (document.activeElement || {}).getAttribute ? document.activeElement.getAttribute('data-action') : null }));
      if (filled.box !== 'SAMPLE-A' || filled.focus !== 'size') fail(`"Position size" on the look-up card left ${JSON.stringify(filled)}, expected the box filled and the focus on "Work out size"`);
      if (s9b2Asked(st, '/api/size').length) fail('"Position size" on the look-up card asked for a size by itself');
      await page.keyboard.press('Enter');
      await s9bWait(page, fail, () => !!document.querySelector('[data-slot="rt-size-out"] [data-size="ready"]'), null, 'the position size of SAMPLE-A');
      await s9b2Cost(page, fail, '25000', '[data-cost="ready"]');
      await s9bRest(page);
    },
    after: (page, st, width, fail) => s9b2Follow(page, st, fail, 'a[data-handoff="size"]', { href: '#portfolio?account=practice&buy=SAMPLE-A&shares=40', symbol: 'SAMPLE-A', side: 'buy', shares: 40 }) },
  tools_refused: { clip: '[data-slot="rs-tools"]', posts: [], size: [], costs: [], expect: [S9B2_BAD_SYMBOL, S9B2_BAD_AMOUNT], absent: ['Use in paper order'],
    flow: async (page, fail) => { await s9b2Size(page, fail, 'SAMPLE A!', '.rt-problem'); await s9b2Cost(page, fail, '0', '.rt-problem'); await s9bRest(page); } },
  tools_none: { clip: '[data-slot="rs-tools"]', posts: [], size: ['?ticker=SAMPLE-H'], costs: ['?amount=500'], expect: ['no price or equity', 'Sized on the practice account: real orders are off.', 'Round-trip total'], absent: ['Use in paper order'],
    flow: async (page, fail) => { await s9b2Size(page, fail, 'sample-h', '[data-size="none"]'); await s9b2Cost(page, fail, '500', '[data-cost="ready"]'); await s9bRest(page); } },
  tools_unknown: { posts: [], size: ['?ticker=SAMPLE-Z', '?ticker=SAMPLE-C'], costs: [], allow: [{ path: '/api/size', status: 400 }], expect: ['The engine sized no shares.'], absent: ['Use in paper order'],
    flow: async (page, fail) => {
      await s9b2Size(page, fail, 'SAMPLE-Z', '.section-error');
      const said = await page.evaluate(() => document.querySelector('[data-slot="rt-size-out"]').textContent);
      if (!said.includes('No price known for SAMPLE-Z yet')) fail(`a stock the engine has no price for reads ${JSON.stringify(said)}, not the engine's own words`);
      await s9b2Size(page, fail, 'SAMPLE-C', '[data-size="none"]'); await s9bRest(page);
    } },
  paper: { view: 'practice', state: 'full', clip: '[data-slot="rs-recs"]', posts: [], psize: ['?ticker=SAMPLE-A'], expect: [S9B2_LEAD_PAPER, S9B2_SHARED, 'Paper buy ₹25,000', 'Paper sell ₹15,000', 'Sized on the practice account.'],
    buttons: ['dismiss 5', 'dismiss 3', 'dismiss 2', 'dismiss 1', 'dismiss 0', 'restore 4'], paper: ['1', '0'],
    flow: async (page, fail) => { await s9b2Size(page, fail, 'SAMPLE-A', '[data-size="ready"]'); await s9bRest(page); } },
  paper_confirm: { view: 'practice', state: 'full', dialog: 'Place a paper buy?', posts: [], paper: ['1', '0'],
    flow: async (page, fail) => { await page.click('button[data-rs-paper="0"]'); await s9bDialog(page, fail, 'Place a paper buy?'); } },
  paper_filled: { view: 'practice', state: 'full', sends: { '/api/order': 'order_filled_amount' }, posts: [['/demo/api/order', S9B2_ORDER]], result: ['filled', 'Done: Filled 5 SAMPLE-B @ ₹100, charges ₹6.49'], paper: ['1', '0'],
    flow: async (page, fail) => { await page.click('button[data-rs-paper="0"]'); if (await s9bDialog(page, fail, 'Place a paper buy?')) await s9bConfirm(page); await s9b2Result(page, fail, 'filled'); await s9bRest(page); } },
  paper_stopped: { view: 'practice', state: 'halted', stopped: true, clip: '[data-slot="rs-recs"]', posts: [], expect: [S9B2_PAPER_STOPPED, 'Paper buy ₹25,000'], paper: ['1', '0'], paperOff: true },
  handoff: { view: 'practice', page: 'portfolio', hash: 'portfolio?account=practice&buy=SAMPLE-A&shares=40', state: 'empty', clip: '[data-slot="pr-order"]', posts: [],
    flow: async (page, fail) => {   // the cursor is in the shares box on arrival; then the keyboard starts from the top like on a fresh page
      await page.waitForTimeout(300);
      const id = await page.evaluate(() => (document.activeElement || {}).id || null);
      if (id !== 'pr-f-size') fail(`after the hand-off the cursor is in ${JSON.stringify(id)}, not the shares box`);
      await s9bRest(page);
    },
    form: { symbol: 'SAMPLE-A', size: '40', side: 'buy', mode: 'shares', note: 'Form filled for SAMPLE-A. Nothing is sent until you press Place paper buy and confirm.' } },
  handoff_bad: { view: 'practice', page: 'portfolio', hash: 'portfolio?account=practice&buy=SAMPLE-A&shares=1.5', state: 'empty', posts: [], form: { symbol: '', size: '', side: 'buy', mode: 'amount', note: null } },
};

// ---- what every state's page must hold (on top of the rules of every stage) ----------------------------------------------------------------------------------------------------------------------------
async function s9b2Checks(page, st, width, fail) {
  const d = st.def, practice = d.view === 'practice';
  const facts = await page.evaluate(() => ({
    text: document.querySelector('#page').textContent, whole: document.body.textContent, chip: ((document.getElementById('context') || {}).textContent || '').trim(), edge: document.querySelector('.shell').getAttribute('data-context'),
    live: document.getElementById('account-live').getAttribute('aria-pressed'), practice: document.getElementById('account-practice').getAttribute('aria-pressed'), hash: location.hash,
    doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, win: window.innerWidth,
    dialogs: [...document.querySelectorAll('dialog[open]')].map((e) => ({ title: (e.querySelector('.dialog-title') || {}).textContent || '', text: ((e.querySelector('.dialog-text') || {}).textContent || '').trim(), all: e.textContent, typed: !!e.querySelector('.dialog-input') })),
    sends: [...document.querySelectorAll('#page button[data-rs-send]')].map((b) => ({ key: b.getAttribute('data-rs-send') + ' ' + b.getAttribute('data-index'), off: b.disabled, cls: b.className })),
    papers: [...document.querySelectorAll('#page button[data-rs-paper]')].map((b) => ({ key: b.getAttribute('data-rs-paper'), off: b.disabled, text: b.textContent })),
    fold: (() => { const f = document.querySelector('#page [data-fold="dismissed"]'); return f ? f.open : null; })(),
    result: (() => { const e = document.querySelector('[data-slot="rs-recs"] .rs-result'); return e ? { kind: e.getAttribute('data-kind'), text: e.textContent } : null; })(),
    links: [...document.querySelectorAll('#page a[href]')].map((a) => ({ href: a.getAttribute('href'), text: a.textContent, target: a.getAttribute('target'), kind: a.getAttribute('data-handoff') })),
    store: { local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie } }));
  if (practice ? facts.chip !== S9B_CHIP || facts.edge !== 'practice' || facts.practice !== 'true' : facts.chip !== '' || facts.edge !== null || facts.live !== 'true') fail(`the ${practice ? 'Practice' : 'Live'} view shows the badge ${JSON.stringify(facts.chip)}, the edge ${JSON.stringify(facts.edge)} and the switch (${facts.live}, ${facts.practice})`);
  if (practice && !/[?&]account=practice(&|$)/.test(facts.hash)) fail(`the address lost the account: ${facts.hash}`);
  if (facts.doc > facts.win || facts.body > facts.win) fail(`the page scrolls sideways after its flow (scrollWidth ${facts.doc}/${facts.body} > width ${facts.win})`);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Paper trading only/, /\bExecute\b/, /Buy now/i]) if (bad.test(facts.text)) fail(`the page text holds ${bad}`);
  if (/Loading…/.test(facts.text)) fail('the page text still says "Loading…"');
  if (facts.store.local.some((k) => k !== 'liveSeen') || facts.store.session.length || facts.store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(facts.store)}`);
  for (const want of d.expect || []) if (!facts.whole.includes(want)) fail(`the page does not say "${want}"`);
  for (const not of d.absent || []) if (facts.text.includes(not)) fail(`the page says "${not}"`);
  // a link on these pages is a hand-off and nothing else: it stays in this window and leads to the practice order form
  if (d.page !== 'portfolio') facts.links.forEach((l) => { if (!l.kind || l.target || !/^#portfolio\?account=practice&(buy|sell)=[A-Z0-9&._-]+(&shares=[0-9]+)?$/.test(l.href)) fail(`a link that is not a hand-off to the practice order form: ${JSON.stringify(l)}`); });
  // the confirmation: the one this state leaves open; its text ends with the practice sentence, it names the practice account and asks for no typed word
  if (d.dialog ? facts.dialogs.length !== 1 || facts.dialogs[0].title !== d.dialog : facts.dialogs.length) fail(`the open confirmation is ${JSON.stringify(facts.dialogs.map((x) => x.title))}, expected ${JSON.stringify(d.dialog || 'none')}`);
  for (const x of facts.dialogs) {
    if (!x.text.endsWith(S9B_SENTENCE)) fail(`the text of the confirmation "${x.title}" does not end with "${S9B_SENTENCE}": ${JSON.stringify(x.text.slice(-120))}`);
    if (!/Practice account: practice money/.test(x.all)) fail(`the confirmation "${x.title}" does not name the practice account in its rows`);
    if (x.typed) fail(`the confirmation "${x.title}" asks for a typed word`);
    if (d.dialog === 'Place a paper buy?' && x.text !== `Paper buy SAMPLE-A for ₹25,000 at the market price? ${S9B_SENTENCE}`) fail(`the paper buy of a card asks ${JSON.stringify(x.text)}`);
  }
  // the requests: exactly the sends this state was meant to make, path and body, each once; and exactly the size and cost reads its flow asked for
  const sent = st.posts.map((x) => [x.path, x.body]);
  if (JSON.stringify(sent) !== JSON.stringify(d.posts || [])) fail(`the POSTs were ${JSON.stringify(sent)}, expected ${JSON.stringify(d.posts || [])}`);
  for (const [p, want] of [['/api/size', d.size || []], ['/api/costs', d.costs || []], [S9B_PREFIX + '/api/size', d.psize || []]]) {
    const got = s9b2Asked(st, p); if (JSON.stringify(got) !== JSON.stringify(want)) fail(`GET ${p} was asked ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
  }
  const practiceReads = st.log.filter((l) => l.method === 'GET' && l.path.startsWith(S9B_PREFIX + '/'));
  if (!practice && practiceReads.length) fail(`the Live view asked the practice side: ${JSON.stringify(practiceReads.map((l) => l.path + l.search))}`);
  if (d.result) {
    if (!facts.result || facts.result.kind !== d.result[0] || facts.result.text !== d.result[1]) fail(`the result line of the recommendations is ${JSON.stringify(facts.result)}, expected ${JSON.stringify(d.result)}`);
    if (/Dismissing…|Restoring…|Sending…/.test(facts.text)) fail('a control still reads as sending after the answer');
    if (facts.sends.some((b) => b.off)) fail('a Dismiss or Restore button stayed off after the answer');
  }
  if (d.page === 'portfolio') {   // the practice order form after a hand-off in the address
    const f = await s9b2Form(page);
    const got = { symbol: f.symbol, size: f.size, side: f.side, mode: f.mode, note: f.note };
    if (JSON.stringify(got) !== JSON.stringify(d.form)) fail(`the practice order form holds ${JSON.stringify(got)}, expected ${JSON.stringify(d.form)}`);
    if (f.hash !== '#portfolio?account=practice') fail(`the hand-off's parameters stayed in the address: ${f.hash}`);
    if (await page.locator('button[data-pr-act="order"]').isDisabled()) fail('the paper order button is off after a hand-off');
    if (s9b2Asked(st, S9B_PREFIX + '/api/lookup').length || s9b2Asked(st, S9B_PREFIX + '/api/size').length) fail('the hand-off asked for a look-up or a size by itself');
  } else {   // the AI research page
    if (d.buttons && JSON.stringify(facts.sends.map((b) => b.key)) !== JSON.stringify(d.buttons)) fail(`the Dismiss and Restore buttons are ${JSON.stringify(facts.sends.map((b) => b.key))}, expected ${JSON.stringify(d.buttons)}`);
    if (!facts.sends.length || facts.sends.some((b) => !/\bov-button\b/.test(b.cls))) fail('a card has no Dismiss or Restore button of the shell\'s own kind');
    if (JSON.stringify(facts.papers.map((b) => b.key)) !== JSON.stringify(d.paper || [])) fail(`the paper buttons are ${JSON.stringify(facts.papers.map((b) => b.key))}, expected ${JSON.stringify(d.paper || [])}`);
    if (!practice && /Paper (buy|sell)/.test(facts.text)) fail('the Live view names a paper order');
    if (d.paperOff ? facts.papers.some((b) => !b.off) : !d.dialog && facts.papers.some((b) => b.off)) fail(`the paper buttons are ${d.paperOff ? 'on while trading is stopped' : 'off on a page that is not stopped and has nothing out'}: ${JSON.stringify(facts.papers)}`);
    if (d.paperOff && facts.sends.some((b) => b.off)) fail('Dismiss or Restore is off while trading is stopped (the engine does not refuse them under the stop)');
    if (d.foldOpen && facts.fold !== true) fail('after the answer the Dismissed list is not open (the undo should be in view)');
    const sections = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#page [data-section]')].map((s) => [s.getAttribute('data-section'), s.getAttribute('data-state')])));
    const want = { 'rs-lookup': 'ready', 'rt-size': 'ready', 'rt-cost': 'ready', 'rs-recs': 'ready', 'rs-track': 'ready', 'rs-runs': 'ready' };
    if (JSON.stringify(sections) !== JSON.stringify(want)) fail(`the sections read ${JSON.stringify(sections)}, expected ${JSON.stringify(want)}`);
    await page.evaluate(() => document.querySelectorAll('#page .table-box').forEach((b) => { b.scrollLeft = 0; }));
    await page.waitForTimeout(150);
    (await page.evaluate(tablesWithoutCue)).filter((t) => !/^Charges to buy and to sell/.test(t)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));
    const costBox = await page.evaluate(() => { const b = document.querySelector('.rt-table'); return b ? b.scrollWidth - b.clientWidth : 0; });
    if (costBox > 1) fail(`the charges table of the trade cost is wider than its box by ${costBox} px`);
  }
  if (d.after) await d.after(page, st, width, fail);
}

function s9b2Build(name, cov, lists) {
  const d = S9B2_DEFS[name], sends = S9B2_SENDS(), states = S9B_STATE(), fx = S9B_FX(), practice = d.view === 'practice', ps = practice ? states[d.state] : null;
  if (practice && ps === undefined) throw new Error(`practice-state.json has no "${d.state}"`);
  const page = d.page || 'research', view = Object.prototype.hasOwnProperty.call(H9B2_VIEW_SHOTS, name), widths = (view ? H9B2_VIEW_SHOTS : H9B2_SHOTS)[name] || [];
  const st = { name, def: d, stage9b2: true, practice, hash: d.hash || (practice ? `${page}?account=practice` : page), coverage: cov, timezone: H9_TZ, scale: 1, quality: QUALITY9B2, clip: H9B_CLIP, stopped: d.stopped === true, clock: HEALTH_NOW,
    allow: d.allow || [], dropped: [], log: [], posts: [], postList: lists.practice, liveList: lists.live, post: {}, livePost: {}, reads: {},
    live: { state: s9b2LiveState(sends, d.live || 'state', d.stopped ? ps.halt : null) },
    shoot: (w) => !view && widths.includes(w), shotFile: (w) => h9b2File(name, w), dialog: !!d.dialog };
  const sizes = { 'SAMPLE-A': sends.size_ok, 'SAMPLE-C': sends.size_zero, 'SAMPLE-H': sends.size_will_not, 'SAMPLE-Z': sends.size_unknown }, costs = { 25000: sends.costs_ok, 500: sends.costs_small };
  if (page === 'portfolio') st.answers = s9bLive('portfolio', null);
  else st.answers = Object.assign(researchAnswers('live'), { '/api/state': () => st.live.state, '/api/size': (u) => sizes[u.searchParams.get('ticker') || ''], '/api/costs': (u) => costs[u.searchParams.get('amount') || ''] });
  if (practice) st.reads = { '/api/state': ps, '/api/lookup': (u) => ((u.searchParams.get('ticker') || '').toUpperCase() === 'SAMPLE-A' ? fx.lookup : undefined), '/api/size': (u) => ((u.searchParams.get('ticker') || '').toUpperCase() === 'SAMPLE-A' ? fx.size : undefined) };
  else st.reads = { '/api/state': states.full };   // (only a followed hand-off link gets here: the Live view itself never asks the practice side, and the checks say so)
  for (const [p, key] of Object.entries(d.sends || {})) {
    if (Array.isArray(key)) {   // a dismiss or a restore: the engine's answer, and the state that is read afterwards
      if (sends[key[0]] === undefined || sends[key[1]] === undefined) throw new Error(`research-sends.json has no "${key[0]}" or no "${key[1]}"`);
      st.livePost[p] = () => { st.live.state = s9b2LiveState(sends, key[1], null); return sends[key[0]]; };
    } else { if (fx[key] === undefined) throw new Error(`practice-answers.json has no "${key}"`); st.post[p] = fx[key]; }
  }
  st.handler = s9b2Handler(st);
  st.early = async (pg, fail) => {
    if (d.flow) await d.flow(pg, fail, st);
    const w = pg.viewportSize().width;
    if (view && SHOTS && widths.includes(w)) {   // the window with the box open (a whole-page picture would put the box out of place)
      const file = h9b2File(name, w); fs.mkdirSync(path.dirname(file), { recursive: true });
      await pg.waitForTimeout(200);
      await pg.screenshot({ path: file, type: 'jpeg', quality: QUALITY9B2_VIEW }); st.shots.push(file);
    }
    if (d.clip) {   // the picture ends a little under the part the state is about (the track record and the runs below it are stage 6's, unchanged)
      const bottom = await pg.evaluate((sel) => { const e = document.querySelector(sel); return e ? Math.ceil(e.getBoundingClientRect().bottom + window.scrollY) + 24 : null; }, d.clip);
      if (bottom === null) fail(`the part the picture ends under (${d.clip}) is not on the page`); else st.clip = Math.min(H9B_CLIP, bottom);
    }
  };
  return st;
}
async function runStage9b2(browser, base, problems, shots) {
  const only = process.env.STAGE9B2_ONLY ? process.env.STAGE9B2_ONLY.split(',') : null;
  const lists = { practice: s9bPostList(), live: s9b2LiveList() };
  s9b2Cov = h9Coverage(S9B2_COVERED);
  for (const name of Object.keys(S9B2_DEFS)) {
    if (only && !only.includes(name)) continue;
    for (const w of S9B2_ALL) { const st = s9b2Build(name, s9b2Cov, lists); st.shots = shots; await checkOne(browser, base, S9B2_DEFS[name].page || 'research', S9B_SIZES[w], problems, shots, st); }
  }
  const rep = s9b2Cov.report();
  console.log(`Part 2 JS coverage: ${rep.line}`);
  if (rep.never.length) console.log(`functions of the part 2 files the run never called (information, not a failure): ${rep.never.length}: ${rep.never.slice(0, 40).join('; ')}`);
  rep.missing.forEach((n) => problems.push(`no coverage was read for ${n} (it never loaded)`));
}

// ===================== Stage 9b, part 3 (search, Ask, voice), the dedicated check: --stage9b3 ==============================================================================================================
// The header's search dialog, the question box and the answer panel, and the two voice controls, in Chromium, with every request answered by this tool from the fixtures and every request recorded:
//  - the answers to a question, the share matches and the headlines come from tests/fixtures/next/ask.json (built by the real engine over fakes: tests/next_ask_answers.py); the page a state is
//    drawn on is fed from the fixtures of that page's own stage (Overview, AI research, Portfolio, Replay); the practice account's state is part 1's (practice-state.json);
//  - a GET is answered only from a fixture; under the practice prefix only the three practice reads are answered. The share searches and the reads of today's news each state made are compared
//    with the ones it was meant to make;
//  - a POST is accepted only at the one address of the shell client's frozen ASK_POSTS list (read from the client's own source at run time), on the Live side or under the practice prefix as the
//    state says, and only when the state was meant to ask. Every POST is recorded with its body and compared, path and body, with the list the state was meant to send. Any other POST, any other
//    method and any other origin fail the run and are aborted. The run prints how many requests it answered;
//  - voice is checked against stand-ins put into the page before its scripts run (s9b3StandIns): a recogniser that hears nothing, hears one sentence or is blocked, and a list of voices that is
//    empty, holds one on-device English voice or holds one online voice. The browser's own recogniser is never started and no sound is made or heard;
//  - the states of S9B3_DEFS, each at 1440, 1024, 768 and 390 px, with the generic rules of every stage (no sideways scroll, contrast, Tab reaches every control, 44 px targets, no console error
//    beyond the answers a state expects) and the rules of this part: the dialog is a modal one that fits the window and keeps Tab inside, an answer is the engine's text under the name of the
//    account it was asked on, nothing is asked twice.
// Pictures (--stage9b3 --shots) go only to docs/design/rebuild/stage9b-3, from the fixtures only.
const QUALITY9B3 = 45;   // the top of the page down to a little under the answer panel, at normal density
const QUALITY9B3_VIEW = 60;   // the window only: the search dialog or the stock drawer open
const S9B3_COVERED = ['/next/static/pages/palette.js', '/next/static/pages/ask-panel.js', '/next/static/pages/voice.js', '/next/static/pages/ask-model.js', '/next/static/services/ask-service.js'];
const S9B3_ALL = [1440, 1024, 768, 390];
const H9B3_SHOTS = { waiting: [1440, 390], answer_live: [1440, 1024, 768, 390], answer_practice: [1440, 1024, 768, 390], switched: [1440, 390], not_it: [1440, 390], refused: [1440, 390], unknown: [1440, 390], news: [1440, 1024, 768, 390], too_many: [1440, 390], switched_off: [1440, 390], no_answer: [1440, 390], replay: [1440, 390], read_aloud: [1440, 1024, 768, 390], reading: [1440, 390] };
const H9B3_VIEW_SHOTS = { dialog: [1440, 1024, 768, 390], shares: [1440, 1024, 768, 390], pages: [1440, 390], unavailable: [1440, 390], share_links: [1440, 1024, 768, 390], asking_box: [1440, 390], mic_listening: [1440, 390], mic_blocked: [1440, 390], no_mic: [1440, 390], stock_opened: [1440, 1024, 768, 390] };   // the window with the dialog or the drawer open, not the whole page
const S9B3_OWNER = { asking_box: 'waiting', not_it: 'stock_opened', reading: 'read_aloud' };   // a picture made by a state of another name
const h9b3File = (name, w) => path.join(SHOTS_DIR9B3, `part3-${name.replace(/_/g, '-')}-${w}.jpg`);
// [picture, widths] of the states a run covers (all of them, or the ones STAGE9B3_ONLY names)
function s9b3Pictures(only) { return Object.entries(Object.assign({}, H9B3_SHOTS, H9B3_VIEW_SHOTS)).filter(([n]) => !only || only.includes(S9B3_OWNER[n] || n)); }
const S9B3_FX = () => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'ask.json'), 'utf8'));
const S9B3_Q = 'how is my portfolio';
const S9B3_BUTTON = 'Search a share or page, or ask';
const S9B3_SCOPE = 'Finds shares of the market you pick, and this dashboard\'s pages. Ctrl K or Cmd K opens and closes this box.';
const S9B3_NEWS_ROW = 'Today\'s news on what you hold';
const S9B3_UNAVAILABLE = 'Share search is unavailable right now.';
const S9B3_ACTIONS_NOTE = 'Three links. Practice buy opens the practice order form with this stock filled in. Nothing is sent from here.';
const S9B3_BUSY = 'One question at a time. Wait for the answer, then ask again.';
const S9B3_NO_ANSWER = 'No answer came in time. Asking only reads, so nothing was changed. You can ask again.';
const S9B3_SWITCHED = 'The account shown changed before the answer came, so the answer is not shown. Asking only reads, so nothing was changed. You can ask again.';
const S9B3_REPLAY_NOTE = 'About today, not the replay day.';
const S9B3_MODEL_NOTE = 'A local model read this sentence. The figures are the engine\'s own.';
const S9B3_NO_VOICE = 'No on-device English voice was found, so answers are text only.';
const S9B3_MIC_NOTICE = 'Your browser turns speech into text. Most browsers send the recording to their maker to do that (Chrome sends it to Google). This dashboard never receives the sound: it sends only the words, to your own engine.';
const S9B3_NO_MIC = 'This browser has no speech input. Type your question.';
const S9B3_MIC_BLOCKED = 'The microphone is blocked. Allow it for this site in the browser\'s settings, then try again.';
const S9B3_SEARCH_FAILED = { __error: { status: 500, message: 'the share search could not be run (an answer of the check)' } };   // the one answer that is not in a fixture file
const S9B3_TALLY = { pages: 0, gets: 0, live: 0, practice: 0 };   // what the whole run asked: the engine reads answered from a fixture, and the questions sent to each side
let s9b3Cov = null;
// the one address a question may go to, as the shell's own client writes it (never a second list kept here)
function s9b3AskList() {
  const src = fs.readFileSync(path.join(ROOT, 'trading_agent', 'ui', 'next', 'services', 'api-client.js'), 'utf8');
  const m = /var ASK_POSTS = Object\.freeze\(\[([\s\S]*?)\]\)/.exec(src);
  const list = m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
  if (list.length !== 1 || !/^\/api\/[a-z]+$/.test(list[0])) throw new Error(`the client's ASK_POSTS list could not be read as one /api/ path: ${JSON.stringify(list)}`);
  return list;
}
// Runs inside the page, before any script of the page: the stand-ins for the browser's two speech interfaces. o: {voice: 'none' | 'local' | 'online', mic: 'quiet' | 'blocked' | 'heard' | 'none', words}.
// Reading: the list of voices is the one named, and a text handed over is recorded and "read" until it is cancelled. Listening: the recogniser hears nothing ('quiet'), reports a blocked
// microphone, or hears `words` once; 'none' is a browser with no speech input at all. Nothing here makes or records a sound. What was asked of them is kept in window.__standIn.
function s9b3StandIns(o) {
  const out = { spoken: [], cancels: 0, starts: 0, stops: 0, aborts: 0 };
  window.__standIn = out;
  const voice = { name: 'Stand-in voice of the check', lang: 'en-IN', localService: o.voice === 'local', default: true, voiceURI: 'stand-in' };
  let reading = [];
  const synth = { getVoices: () => (o.voice === 'none' ? [] : [voice]), speak: (u) => { out.spoken.push(u.text); reading.push(u); },
    cancel: () => { out.cancels += 1; const was = reading; reading = []; was.forEach((u) => { if (typeof u.onend === 'function') u.onend(); }); }, addEventListener: () => {}, removeEventListener: () => {} };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => synth });
  window.SpeechSynthesisUtterance = function (text) { this.text = text; };
  function Recogniser() {}
  Recogniser.prototype.start = function () {
    out.starts += 1;
    if (o.mic === 'blocked') setTimeout(() => { if (this.onerror) this.onerror({ error: 'not-allowed' }); if (this.onend) this.onend(); }, 40);
    if (o.mic === 'heard') setTimeout(() => { if (this.onresult) this.onresult({ results: [[{ transcript: o.words }]] }); }, 40);
  };
  Recogniser.prototype.stop = function () { out.stops += 1; if (this.onend) this.onend(); };
  Recogniser.prototype.abort = function () { out.aborts += 1; if (this.onend) this.onend(); };
  for (const k of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, k, { configurable: true, writable: true, value: o.mic === 'none' ? undefined : Recogniser });
}
const s9b3StandIn = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__standIn)));
function s9b3Handler(st) {
  return (origin, fail) => async (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname, m = r.method();
    if (u.origin !== origin) { fail(`blocked request to another host ${m} ${r.url()}`); return route.abort(); }
    const practice = p === S9B_PREFIX || p.startsWith(S9B_PREFIX + '/'), inner = practice ? p.slice(S9B_PREFIX.length) : p, replay = p.startsWith('/replay/api/');
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const answer = (v) => (v && v.__error ? json(v.__error.status, { error: v.__error.message }) : json(200, v));
    if (m === 'GET') {
      if (!practice && !replay && !p.startsWith('/api/')) {
        if (!shellFile(p, u.search)) fail(`a request that is not one of the shell's files: GET ${p}${u.search}`);
        return route.continue();   // (the sample server serves the shell's own files; nothing else gets past this handler)
      }
      st.log.push({ method: 'GET', path: p, search: u.search });
      S9B3_TALLY.gets += 1;
      if (practice && !S9B_READS.includes(inner)) { fail(`a practice read outside the three allowed: GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
      const a = replay ? st.replay[p] : practice ? st.reads[inner] : st.answers[p];
      const v = typeof a === 'function' ? a(u) : a;
      if (v === undefined) { fail(`no fixture for GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
      return answer(v);
    }
    const raw = r.postData() || '';
    let body = null; try { body = JSON.parse(raw); } catch (e) { /* not JSON: recorded as null */ }
    const rec = { method: m, path: p, search: u.search, body };
    st.log.push(rec);
    if (m !== 'POST') { fail(`blocked ${m} ${p}`); return route.abort(); }
    if (u.search) { fail(`blocked POST ${p}${u.search}: a send with a query`); return route.abort(); }
    if (!st.askList.includes(inner)) { fail(`blocked POST ${p}: not the Ask address`); return route.abort(); }
    const want = (st.def.asks || [])[st.posts.length];
    if (!want || (want[0] === 'practice') !== practice) { fail(`blocked POST ${p} ${raw}: this state was not meant to send it`); return route.abort(); }
    st.posts.push(rec);
    S9B3_TALLY[practice ? 'practice' : 'live'] += 1;
    if (st.hold) await st.hold.wait;   // (a state that looks at the page while the question is out lets the answer go itself)
    if (want[2] === S9B_NO_ANSWER) return route.abort();   // the one state whose question gets no answer at all
    return answer(st.fx[want[2]]);
  };
}

// ---- what is on the screen --------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const s9b3Dialog = (page) => page.evaluate(() => {
  const d = document.querySelector('dialog.pal-dialog'); if (!d) return null;
  const part = (n) => d.querySelector(`[data-pal="${n}"]`), t = (n) => { const e = part(n); return e ? e.textContent : null; }, r = d.getBoundingClientRect(), input = part('input'), a = document.activeElement, two = part('two');
  const shown = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !e.closest('[hidden]'); };
  return { open: d.open, modal: d.matches(':modal'), title: (d.querySelector('#pal-title') || {}).textContent || null, label: (d.querySelector('label[for="pal-input"]') || {}).textContent || null,
    value: input ? input.value : null, off: input ? input.disabled : null, expanded: input ? input.getAttribute('aria-expanded') : null, active: input ? input.getAttribute('aria-activedescendant') : null,
    focus: a ? (a.id || a.getAttribute('data-pal') || a.getAttribute('data-action') || a.tagName.toLowerCase()) : null, inside: d.contains(a),
    rows: [...d.querySelectorAll('li[role="option"]')].map((li) => [li.getAttribute('data-kind'), (li.querySelector('.pal-kind') || {}).textContent || '', (li.querySelector('.pal-text') || {}).textContent || '']),
    marked: [...d.querySelectorAll('li[role="option"][aria-selected="true"]')].map((li) => li.id),
    note: t('note'), about: t('about'), mic: t('mic'), micPressed: part('mic') ? part('mic').getAttribute('aria-pressed') : null, micOff: part('mic') ? part('mic').disabled : null, micSay: t('mic-say'), notice: t('mic-notice'), noMic: t('no-mic'),
    stop: t('stop'), close: t('close'), scope: (d.querySelector('#pal-scope') || {}).textContent || null,
    step: !two || two.hasAttribute('hidden') ? null : { title: (two.querySelector('#pal-step') || {}).textContent || null, links: [...two.querySelectorAll('a.pal-action')].map((l) => [l.textContent, l.getAttribute('href'), l.getAttribute('target')]),
      fine: (two.querySelector('.pal-fine, .pal-note') || {}).textContent || null, back: t('back') },
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], win: [window.innerWidth, window.innerHeight],
    wide: Math.max(d.scrollWidth - d.clientWidth, ...[...d.querySelectorAll('.pal-box, .pal-list')].map((e) => e.scrollWidth - e.clientWidth)), pageWide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
    small: [...d.querySelectorAll('button, input, a[href], li[role="option"]')].filter(shown).map((e) => { const b = e.getBoundingClientRect(); return [`${e.tagName.toLowerCase()} "${(e.textContent || e.id).trim().slice(0, 30)}"`, Math.round(b.width), Math.round(b.height)]; }).filter((x) => x[1] < 44 || x[2] < 44),
    text: d.textContent, mark: document.documentElement.getAttribute('data-palette-open') };
});
const s9b3Read = (page) => page.evaluate(() => {
  const slot = document.getElementById('answer'), p = slot ? slot.querySelector('section.ask-panel') : null; if (!p) return null;
  const t = (sel) => { const e = p.querySelector(sel); return e ? e.textContent : null; }, r = p.getBoundingClientRect(), news = p.querySelector('[data-news]');
  return { state: p.getAttribute('data-state'), account: p.getAttribute('data-account'), title: t('#ask-title'), asked: t('.ask-asked'), say: t('.ask-say'), problem: t('.ask-body > .ask-problem'), replay: t('.ask-replay'),
    facts: [...p.querySelectorAll('.ask-fact')].map((f) => [f.querySelector('dt').textContent, f.querySelector('dd').textContent, f.querySelector('dd').getAttribute('data-tone') || '']),
    notes: [...p.querySelectorAll('.ask-body > .ask-note:not(.ask-replay)')].map((n) => n.textContent),
    linksLabel: t('.ask-links-label'), links: [...p.querySelectorAll('a.ask-link')].map((l) => [l.textContent, l.getAttribute('href'), l.getAttribute('target')]),
    news: news ? news.getAttribute('data-news') : null, newsNote: t('.ask-news > .ask-note'),
    items: [...p.querySelectorAll('.ask-item')].map((li) => { const l = li.querySelector('a.ask-headline'), s = li.querySelector('span.ask-headline'); return { tag: (li.querySelector('.ask-tag') || {}).textContent || null, title: l ? l.firstChild.textContent : s ? s.textContent : null,
      href: l ? l.getAttribute('href') : null, target: l ? l.getAttribute('target') : null, rel: l ? l.getAttribute('rel') : null, meta: (li.querySelector('.ask-meta') || {}).textContent || null, made: li.querySelectorAll('img, script, iframe').length }; }),
    buttons: [...p.querySelectorAll('button')].map((b) => [b.getAttribute('data-ask'), b.textContent]), live: slot.getAttribute('aria-live'), labelled: p.getAttribute('aria-labelledby'),
    box: [Math.round(r.left), Math.round(r.right)], win: window.innerWidth, wide: p.scrollWidth - p.clientWidth, text: p.textContent, focus: p.contains(document.activeElement) ? (document.activeElement.getAttribute('data-ask') || document.activeElement.tagName.toLowerCase()) : null };
});
const s9b3Same = (fail, what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fail(`${what} is ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
// The answer panel holds what the state says: want = {state, account ('live', 'practice' or null), asked (the question, or null), fx (the fixture answer whose sentence and figures it must show, exactly),
// say, problem, replay, notes, linksLabel, links, buttons}. Anything not named must be absent.
async function s9b3Expect(page, fail, st, want, when) {
  const g = await s9b3Read(page), what = (x) => `${when}: the answer panel's ${x}`;
  if (!g) { fail(`${when}: there is no answer panel`); return null; }
  const state = want.state || 'answer', account = want.account === undefined ? 'live' : want.account, a = want.fx ? st.fx[want.fx] : null;
  s9b3Same(fail, what('state'), g.state, state);
  s9b3Same(fail, what('account'), g.account, account);
  s9b3Same(fail, what('heading'), g.title, account === 'practice' ? 'Answer Practice account' : account === 'live' ? 'Answer Live account' : 'Answer');
  s9b3Same(fail, what('question line'), g.asked, want.asked === null || want.asked === undefined ? null : `You asked ${want.asked}`);
  s9b3Same(fail, what('sentence'), g.say, state === 'waiting' ? 'Asking…' : a ? a.say : want.say || null);
  s9b3Same(fail, what('figures'), g.facts, a && Array.isArray(a.facts) ? a.facts.map((f) => [f.label, f.value, f.tone || '']) : []);
  s9b3Same(fail, what('problem line'), g.problem, want.problem || null);
  s9b3Same(fail, what('Replay line'), g.replay, want.replay || null);
  s9b3Same(fail, what('notes'), g.notes, want.notes || []);
  s9b3Same(fail, what('links'), [g.linksLabel, g.links], [want.linksLabel || null, want.links || []]);
  s9b3Same(fail, what('buttons'), g.buttons, want.buttons || [['close', 'Close']]);
  if (g.live !== 'polite' || g.labelled !== 'ask-title') fail(`${when}: the answer panel is not a labelled part of a polite live region (${g.live}, ${g.labelled})`);
  if (g.box[0] < 0 || g.box[1] > g.win || g.wide > 1) fail(`${when}: the answer panel does not fit the window (${JSON.stringify([g.box, g.win, g.wide])})`);
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Claude/, /free of charge|costs nothing|no cost/i]) if (bad.test(g.text)) fail(`${when}: the answer panel holds ${bad}`);
  return g;
}

// ---- the flows: each drives the page's own controls, and nothing else ------------------------------------------------------------------------------------------------------------------------------
const s9b3PanelIs = (page, fail, state) => s9bWait(page, fail, (s) => !!document.querySelector(`#answer section.ask-panel[data-state="${s}"]`), state, `the answer panel in its "${state}" state`);
const s9b3Shut = (page, fail, what) => s9bWait(page, fail, () => !document.querySelector('dialog.pal-dialog') && !document.documentElement.getAttribute('data-palette-open'), null, `the search dialog closed (${what})`);
// The dialog is opened by the header's button (or by Ctrl K) and the cursor is in its box.
async function s9b3Open(page, fail, key) {
  if (key) await page.keyboard.press(key); else await page.click('#search');
  return s9bWait(page, fail, () => { const d = document.querySelector('dialog.pal-dialog'); return !!d && d.open && !!document.activeElement && d.contains(document.activeElement); }, null, 'the search dialog with the focus inside it');
}
// Text is typed and the share search of it has answered (250 ms after the last key), so what a state asked of the engine is the same in every run.
async function s9b3Type(page, fail, text) {
  await page.fill('#pal-input', text);
  if (text.trim().length < 2 || text.length > 80) { await page.waitForTimeout(100); return true; }   // (nothing is searched for: one character, or over the search's 80)
  await page.waitForTimeout(300);
  return s9bWait(page, fail, () => { const n = document.querySelector('dialog.pal-dialog [data-pal="note"]'); return !!n && n.textContent !== 'Searching…'; }, null, `the share search of "${text}"`);
}
// A question is typed and asked: by Enter (the "Ask" row is the marked one) or by a press on the row. The dialog closes and the panel says the question is out, or already holds the answer.
async function s9b3Ask(page, fail, text, o) {
  if (!(await s9b3Open(page, fail, o && o.key)) || !(await s9b3Type(page, fail, text))) return false;
  const g = await s9b3Dialog(page), at = g.rows.findIndex((x) => x[0] === 'ask');
  if (at < 0 || g.rows[at][2] !== `Ask: ${text}`) { fail(`typing "${text}" offers no "Ask: ${text}" row: ${JSON.stringify(g.rows)}`); return false; }
  if (o && o.enter) { if (JSON.stringify(g.marked) !== JSON.stringify([`pal-o-${at}`])) fail(`the "Ask" row is not the one Enter takes: ${JSON.stringify(g.marked)}`); await page.keyboard.press('Enter'); }
  else await page.click('dialog.pal-dialog li[data-kind="ask"]');
  return (await s9b3Shut(page, fail, 'a question was asked')) && s9bWait(page, fail, () => !!document.querySelector('#answer section.ask-panel'), null, 'the answer panel');
}
// A picture of a state: the window as it is (the dialog or the drawer open), or the top of the page down to a little under the answer panel. Every state takes its pictures by name, so a run without
// --shots still proves each one has a moment in a flow.
async function s9b3Snap(page, st, name) {
  const view = Object.prototype.hasOwnProperty.call(H9B3_VIEW_SHOTS, name), widths = (view ? H9B3_VIEW_SHOTS : H9B3_SHOTS)[name], w = page.viewportSize().width;
  if (!widths || (S9B3_OWNER[name] || name) !== st.name) throw new Error(`the state ${st.name} has no picture called "${name}"`);
  st.snapped.push(name);
  if (!SHOTS || !widths.includes(w)) return;
  const file = h9b3File(name, w); fs.mkdirSync(path.dirname(file), { recursive: true });
  await dismissToasts(page);
  await page.waitForTimeout(250);
  if (view) await page.screenshot({ path: file, type: 'jpeg', quality: QUALITY9B3_VIEW });
  else {
    const size = await page.evaluate(() => { const e = document.querySelector('#answer section.ask-panel'); return { bottom: e ? Math.ceil(e.getBoundingClientRect().bottom + window.scrollY) + 140 : null, all: document.documentElement.scrollHeight }; });
    if (size.bottom === null) throw new Error(`the picture "${name}" of ${st.name} was asked for with no answer panel on the page`);
    await page.screenshot({ path: file, fullPage: true, type: 'jpeg', quality: QUALITY9B3, clip: { x: 0, y: 0, width: w, height: Math.min(size.bottom, size.all) } });
  }
  st.shots.push(file);
}
// The open dialog, whatever it shows: a modal one that fits the window, with its fixed words, 44 px controls, readable text, and a Tab ring that stays inside and reaches every control.
async function s9b3DialogChecks(page, fail, when, o) {
  const g = await s9b3Dialog(page);
  if (!g || !g.open || !g.modal) { fail(`${when}: the search dialog is not open as a modal dialog`); return; }
  if (g.title !== 'Search or ask' || g.close !== 'Close' || g.scope !== S9B3_SCOPE || g.mark !== 'true') fail(`${when}: the dialog's fixed parts read ${JSON.stringify([g.title, g.close, g.scope, g.mark])}`);
  if (g.stop !== (o && o.noStop ? null : 'Stop all trading')) fail(`${when}: the dialog's Stop reads ${JSON.stringify(g.stop)}`);
  if (g.box[0] < 0 || g.box[1] < 0 || g.box[2] > g.win[0] || g.box[3] > g.win[1]) fail(`${when}: the dialog does not fit the window (${JSON.stringify([g.box, g.win])})`);
  if (g.wide > 1 || g.pageWide > 0) fail(`${when}: the dialog or the page scrolls sideways (${g.wide}, ${g.pageWide})`);
  g.small.forEach((x) => fail(`${when}: a control of the dialog under 44 px: ${x[0]} is ${x[1]}x${x[2]}`));
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Claude/]) if (bad.test(g.text)) fail(`${when}: the dialog's text holds ${bad}`);
  if (g.mic !== null ? g.notice !== S9B3_MIC_NOTICE || g.noMic !== null : g.notice !== null || g.noMic !== S9B3_NO_MIC) fail(`${when}: the microphone's lines read ${JSON.stringify([g.mic, g.notice, g.noMic])}`);
  const low = await page.evaluate(contrastFailures, MIN_CONTRAST);
  low.slice(0, 6).forEach((l) => fail(`${when}: contrast ${l.ratio}:1 under ${MIN_CONTRAST} for "${l.text}" in ${l.where}`));
  (await page.evaluate(() => { const seen = {}, d = []; document.querySelectorAll('[id]').forEach((e) => { if (seen[e.id]) d.push(e.id); seen[e.id] = 1; }); return d; })).forEach((d) => fail(`${when}: duplicate id "${d}"`));
  const want = await page.evaluate(() => [...document.querySelectorAll('dialog.pal-dialog button, dialog.pal-dialog input, dialog.pal-dialog a[href]')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !e.disabled && !e.closest('[hidden]'); })
    .map((e, i) => { e.setAttribute('data-p3', String(i)); return (e.textContent || '').trim().slice(0, 30) || e.id; }));
  const seen = new Set();
  for (let k = 0; k < want.length * 2 + 4; k++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => { const a = document.activeElement, d = document.querySelector('dialog.pal-dialog'); if (!a || a === document.body || a === document.documentElement) return null; const cs = getComputedStyle(a);
      return { inside: !!d && d.contains(a), i: a.getAttribute('data-p3'), what: a.tagName.toLowerCase() + (a.id ? '#' + a.id : ''), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== 'none' }; });
    if (!f) continue;   // (the browser's own bar is one stop of a modal dialog's ring)
    if (!f.inside) { fail(`${when}: Tab left the search dialog (on ${f.what})`); break; }
    if (!f.ring && !f.shadow) fail(`${when}: no visible focus outline on ${f.what} in the dialog`);
    if (f.i !== null) seen.add(Number(f.i));
  }
  want.forEach((w, i) => { if (!seen.has(i)) fail(`${when}: Tab never reached "${w}" in the search dialog`); });
}
// Escape closes the dialog and the focus goes back to the header's button it was opened from.
async function s9b3Escape(page, fail, when) {
  await page.keyboard.press('Escape');
  if (!(await s9b3Shut(page, fail, when))) return;
  const id = await page.evaluate(() => (document.activeElement || {}).id || null);
  if (id !== 'search') fail(`${when}: after Escape the focus is on ${JSON.stringify(id)}, not the header's search button`);
}
const s9b3ShareRows = (fx) => fx.search_matches.slice(0, 8).map((m) => ['share', 'Share', `${m.symbol} · ${m.name}`]);
const s9b3StepLinks = [['Open stock page', '#research?stock=SAMPLE-A', null], ['Position size', '#research?size=SAMPLE-A', null], ['Practice buy', '#portfolio?account=practice&buy=SAMPLE-A', null]];
const s9b3Live = { asked: S9B3_Q, fx: 'portfolio_live', notes: [S9B3_NO_VOICE] };
// name -> {view ("live" unless "practice"), page (Overview unless said), hash, voice and mic (the stand-ins: no voice and a recogniser that hears nothing unless said), words, also (the answers of a
//          second page the flow goes to), searchFails, asks ([side, question, key of ask.json or "no answer", stock] the state must send, in order), searches (the share searches it must
//          make, in order), news (the reads of today's news it must make), allow, dropped, ends (the account shown when the flow is over, where it changed), flow, after (driven after the
//          checks of every stage: the panel closed, a link followed)}
const S9B3_DEFS = {
  dialog: { asks: [], searches: [],
    flow: async (page, fail, st) => {
      const button = await page.evaluate(() => { const b = document.getElementById('search'); return [b.textContent, b.disabled, b.getAttribute('aria-haspopup'), b.getAttribute('aria-keyshortcuts')]; });
      s9b3Same(fail, 'the header\'s search button', button, [S9B3_BUTTON, false, 'dialog', 'Control+K Meta+K']);
      if (!(await s9b3Open(page, fail))) return;
      const g = await s9b3Dialog(page);
      s9b3Same(fail, 'the empty dialog', [g.focus, g.label, g.value, g.rows, g.marked, g.note, g.expanded, g.mic, g.micPressed, g.micSay, g.about], ['pal-input', 'Type a share, a page or a question', '', [['news', '', S9B3_NEWS_ROW]], [], '', 'true', 'Speak a question', 'false', '', '']);
      await s9b3Snap(page, st, 'dialog');
      await s9b3DialogChecks(page, fail, 'empty');
      await s9b3Escape(page, fail, 'the empty dialog');
      if (await s9b3Open(page, fail, 'Control+k')) {   // Ctrl K opens it with the cursor in the box; Cmd K closes it
        if ((await s9b3Dialog(page)).focus !== 'pal-input') fail('opened by Ctrl K, the cursor is not in the box');
        await page.keyboard.press('Meta+k'); await s9b3Shut(page, fail, 'Cmd K');
      }
      // Stop inside the dialog: the dialog closes first, then the shell's stop confirmation opens; it is cancelled here, never confirmed
      if (!(await s9b3Open(page, fail))) return;
      await page.click('dialog.pal-dialog [data-pal="stop"]');
      if (await s9bWait(page, fail, () => { const d = document.querySelector('dialog[open]'); return !!d && !d.classList.contains('pal-dialog') && /Stop all trading\?/.test(d.textContent); }, null, 'the stop confirmation after Stop in the search dialog')) {
        if (await page.locator('dialog.pal-dialog').count()) fail('the search dialog is still open over the stop confirmation');
        await page.keyboard.press('Escape'); await page.waitForTimeout(250);
        if (await page.locator('dialog[open]').count()) fail('Escape did not cancel the stop confirmation');
      }
      await s9bRest(page);
    } },
  shares: { asks: [], searches: ['sample'],
    flow: async (page, fail, st) => {
      if (!(await s9b3Open(page, fail)) || !(await s9b3Type(page, fail, 'sample'))) return;
      let g = await s9b3Dialog(page);
      s9b3Same(fail, 'the rows for "sample"', [g.rows, g.marked, g.active, g.note], [s9b3ShareRows(st.fx), ['pal-o-0'], 'pal-o-0', '8 results']);
      const marks = [];
      for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'End', 'Home']) { await page.keyboard.press(key); marks.push((await s9b3Dialog(page)).active); }
      s9b3Same(fail, 'the marked row after Down, Down, Up, End, Home', marks, ['pal-o-1', 'pal-o-2', 'pal-o-1', 'pal-o-7', 'pal-o-0']);
      g = await s9b3Dialog(page);
      if (g.value !== 'sample' || g.focus !== 'pal-input') fail(`the arrow keys moved the cursor out of the box or changed its text (${JSON.stringify([g.focus, g.value])})`);
      await s9b3Snap(page, st, 'shares');
      await s9b3DialogChecks(page, fail, 'share matches');
      await s9b3Escape(page, fail, 'share matches');
      await s9bRest(page);
    } },
  pages: { also: 'portfolio', asks: [], searches: ['re', 'port'],
    flow: async (page, fail, st) => {
      if (!(await s9b3Open(page, fail)) || !(await s9b3Type(page, fail, 're'))) return;
      const g = await s9b3Dialog(page);
      s9b3Same(fail, 'the rows for "re"', [g.rows, g.marked, g.note], [[['page', 'Page', 'Replay'], ['page', 'Page', 'AI research'], ['typed', 'Share', 'RE as typed']], ['pal-o-0'], '3 results']);
      await s9b3Snap(page, st, 'pages');
      await s9b3DialogChecks(page, fail, 'page matches');
      await s9b3Escape(page, fail, 'page matches');
      await s9bRest(page);
    },
    after: async (page, st, width, fail) => {   // Enter on a page's row goes there and closes the dialog; nothing is sent
      if (!(await s9b3Open(page, fail)) || !(await s9b3Type(page, fail, 'port'))) return;
      s9b3Same(fail, 'the rows for "port"', (await s9b3Dialog(page)).rows, [['page', 'Page', 'Portfolio'], ['typed', 'Share', 'PORT as typed']]);
      await page.keyboard.press('Enter');
      await s9b3Shut(page, fail, 'Enter on a page row');
      await s9bWait(page, fail, () => location.hash === '#portfolio' && document.getElementById('title').textContent === 'Portfolio', null, 'the Portfolio page after Enter on its row');
    } },
  unavailable: { searchFails: true, allow: [{ path: '/api/search', status: 500 }], asks: [], searches: ['re'],
    flow: async (page, fail, st) => {
      if (!(await s9b3Open(page, fail)) || !(await s9b3Type(page, fail, 're'))) return;
      const g = await s9b3Dialog(page);
      s9b3Same(fail, 'the rows while the share search is failing', [g.rows, g.note], [[['page', 'Page', 'Replay'], ['page', 'Page', 'AI research'], ['typed', 'Share', 'RE as typed']], S9B3_UNAVAILABLE]);
      if (/could not be run/.test(g.text)) fail('the engine\'s error text reached the dialog');
      await s9b3Snap(page, st, 'unavailable');
      await s9b3DialogChecks(page, fail, 'search unavailable');
      await s9b3Escape(page, fail, 'search unavailable');
      await s9bRest(page);
    } },
  share_links: { asks: [], searches: ['sample', 'sample'],
    flow: async (page, fail, st) => {
      if (!(await s9b3Open(page, fail)) || !(await s9b3Type(page, fail, 'sample'))) return;
      await page.keyboard.press('Enter');   // the marked row is the first share
      let g = await s9b3Dialog(page);
      s9b3Same(fail, 'the second step of SAMPLE-A', [g.step, g.focus], [{ title: 'SAMPLE-A · Sample Company A', links: s9b3StepLinks, fine: S9B3_ACTIONS_NOTE, back: 'Back to results' }, 'open']);
      const at = [];
      for (const key of ['ArrowDown', 'End', 'ArrowDown', 'Home']) { await page.keyboard.press(key); at.push((await s9b3Dialog(page)).focus); }
      s9b3Same(fail, 'the link with the focus after Down, End, Down, Home', at, ['size', 'buy', 'open', 'open']);
      await page.keyboard.press('Backspace');
      g = await s9b3Dialog(page);
      s9b3Same(fail, 'the dialog after Backspace in the second step', [g.step, g.focus, g.value, g.rows.length], [null, 'pal-input', 'sample', 8]);
      await page.keyboard.press('Enter');
      if (!(await s9b3Dialog(page)).step) { fail('Enter on the first share did not open its second step again'); return; }
      await s9b3Snap(page, st, 'share_links');
      await s9b3DialogChecks(page, fail, 'a share\'s three links');
      await s9b3Escape(page, fail, 'a share\'s three links');
      await s9bRest(page);
    },
    after: async (page, st, width, fail) => {   // "Position size" is followed: the tool on AI research is filled, the parameter leaves the address, nothing is asked and nothing is sent
      st.answers = Object.assign(researchAnswers('live'), s9b3Reads(st));
      if (!(await s9b3Open(page, fail)) || !(await s9b3Type(page, fail, 'sample'))) return;
      await page.keyboard.press('Enter');
      await page.click('dialog.pal-dialog a.pal-action[data-action="size"]');
      await s9b3Shut(page, fail, 'a press on Position size');
      if (!(await s9bWait(page, fail, () => { const b = document.getElementById('rt-size-q'); return !!b && b.value === 'SAMPLE-A' && location.hash === '#research'; }, null, 'the position size tool filled for SAMPLE-A, with the parameter gone from the address'))) return;
      const focus = await page.evaluate(() => (document.activeElement && document.activeElement.getAttribute ? document.activeElement.getAttribute('data-action') : null));
      if (focus !== 'size') fail(`after "Position size" the focus is on ${JSON.stringify(focus)}, not on "Work out size"`);
      if (s9b2Asked(st, '/api/size').length) fail('"Position size" from the search asked for a size by itself');
    } },
  too_long: { asks: [], searches: [],
    flow: async (page, fail) => {
      const text = 'word '.repeat(61).trim();   // 304 characters
      if (!(await s9b3Open(page, fail)) || !(await s9b3Type(page, fail, text))) return;
      const g = await s9b3Dialog(page);
      s9b3Same(fail, 'the dialog for a sentence of 304 characters', [g.rows, g.note], [[], 'A question can be 300 characters at most. This one is 304.']);
      await page.keyboard.press('Enter'); await page.waitForTimeout(300);
      if (!(await page.locator('dialog.pal-dialog[open]').count()) || (await page.locator('#answer section').count())) fail('Enter on a sentence that is too long closed the dialog or drew a panel');
      await s9b3Escape(page, fail, 'a sentence that is too long');
      await s9bRest(page);
    } },
  mic_listening: { asks: [], searches: [],
    flow: async (page, fail, st) => {
      if (!(await s9b3Open(page, fail))) return;
      await page.keyboard.press('Space'); await page.waitForTimeout(150);   // the Space key is a space in the box and nothing else
      if ((await s9b3StandIn(page)).starts !== 0 || (await s9b3Dialog(page)).value !== ' ') fail('the Space key did something other than type a space');
      await page.fill('#pal-input', '');
      await page.click('dialog.pal-dialog [data-pal="mic"]');
      await s9bWait(page, fail, () => (document.querySelector('dialog.pal-dialog [data-pal="mic-say"]') || {}).textContent === 'Listening…', null, 'the "Listening…" line');
      let g = await s9b3Dialog(page);
      s9b3Same(fail, 'the microphone while listening', [g.mic, g.micPressed, g.micSay, (await s9b3StandIn(page)).starts], ['Stop listening', 'true', 'Listening…', 1]);
      await s9b3Snap(page, st, 'mic_listening');
      await s9b3DialogChecks(page, fail, 'listening');
      await page.click('dialog.pal-dialog [data-pal="mic"]'); await page.waitForTimeout(150);   // a second press stops the listen
      g = await s9b3Dialog(page);
      s9b3Same(fail, 'the microphone after "Stop listening"', [g.mic, g.micPressed, g.micSay, (await s9b3StandIn(page)).aborts], ['Speak a question', 'false', '', 1]);
      await page.click('dialog.pal-dialog [data-pal="mic"]'); await page.waitForTimeout(150);   // and closing the dialog stops one that is running
      await s9b3Escape(page, fail, 'listening');
      s9b3Same(fail, 'the listens started and stopped once the dialog closed', await s9b3StandIn(page).then((x) => [x.starts, x.aborts]), [2, 2]);
      await s9bRest(page);
    } },
  mic_blocked: { mic: 'blocked', asks: [], searches: [],
    flow: async (page, fail, st) => {
      if (!(await s9b3Open(page, fail))) return;
      await page.click('dialog.pal-dialog [data-pal="mic"]');
      await s9bWait(page, fail, (t) => (document.querySelector('dialog.pal-dialog [data-pal="mic-say"]') || {}).textContent === t, S9B3_MIC_BLOCKED, 'the blocked microphone\'s sentence');
      const g = await s9b3Dialog(page);
      s9b3Same(fail, 'the microphone when it is blocked', [g.mic, g.micPressed, g.micSay], ['Speak a question', 'false', S9B3_MIC_BLOCKED]);
      await s9b3Snap(page, st, 'mic_blocked');
      await s9b3DialogChecks(page, fail, 'microphone blocked');
      await s9b3Escape(page, fail, 'microphone blocked');
      await s9bRest(page);
    } },
  mic_heard: { mic: 'heard', words: S9B3_Q, asks: [['live', S9B3_Q, 'portfolio_live']], searches: [],
    flow: async (page, fail, st) => {   // the words the stand-in hears are asked through the same send as typed ones, once
      if (!(await s9b3Open(page, fail))) return;
      await page.click('dialog.pal-dialog [data-pal="mic"]');
      if (!(await s9b3Shut(page, fail, 'a sentence was heard')) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, s9b3Live, 'heard');
      s9b3Same(fail, 'the listens started', (await s9b3StandIn(page)).starts, 1);
      await s9bRest(page);
    } },
  no_mic: { mic: 'none', asks: [], searches: [],
    flow: async (page, fail, st) => {
      if (!(await s9b3Open(page, fail))) return;
      const g = await s9b3Dialog(page);
      s9b3Same(fail, 'the dialog in a browser with no speech input', [g.mic, g.notice, g.micSay, g.noMic], [null, null, null, S9B3_NO_MIC]);
      await s9b3Snap(page, st, 'no_mic');
      await s9b3DialogChecks(page, fail, 'no speech input');
      await s9b3Escape(page, fail, 'no speech input');
      await s9bRest(page);
    } },
  waiting: { asks: [['live', S9B3_Q, 'portfolio_live']], searches: [S9B3_Q],
    flow: async (page, fail, st) => {
      st.hold = r8Gate();
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'waiting'))) { st.hold.go(); return; }
      await s9b3Expect(page, fail, st, { state: 'waiting', asked: S9B3_Q }, 'waiting');
      await s9b3Snap(page, st, 'waiting');
      if (await s9b3Open(page, fail)) {   // the dialog opened again while the question is out: the box is off and says why; no second question can be asked
        const g = await s9b3Dialog(page);
        s9b3Same(fail, 'the dialog while a question is out', [g.off, g.value, g.rows, g.note, g.micOff, g.focus], [true, 'Asking…', [], S9B3_BUSY, true, 'close']);
        await s9b3Snap(page, st, 'asking_box');
        await s9b3DialogChecks(page, fail, 'a question is out');
        await s9b3Escape(page, fail, 'a question is out');
      }
      st.hold.go();
      if (!(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, s9b3Live, 'after the wait');
      if (await s9b3Open(page, fail)) {   // and the box is usable again
        const g = await s9b3Dialog(page);
        s9b3Same(fail, 'the dialog once the answer came', [g.off, g.value, g.micOff, g.focus], [false, '', false, 'pal-input']);
        await s9b3Escape(page, fail, 'once the answer came');
      }
      await s9bRest(page);
    } },
  answer_live: { asks: [['live', S9B3_Q, 'portfolio_live']], searches: [S9B3_Q],
    flow: async (page, fail, st) => {
      if (!(await s9b3Ask(page, fail, S9B3_Q, { enter: true })) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      const g = await s9b3Expect(page, fail, st, s9b3Live, 'Live');
      if (g && !g.facts.some((f) => f[2] === 'pos') && !g.facts.some((f) => f[2] === 'neg')) fail('no figure of the Live answer carries the gain or loss colour');
      await s9b3Snap(page, st, 'answer_live');
      await s9bRest(page);
    },
    after: async (page, st, width, fail) => {   // Close removes the panel and the focus goes to the header's search button
      await page.click('#answer button[data-ask="close"]'); await page.waitForTimeout(200);
      const left = await page.evaluate(() => [document.getElementById('answer').innerHTML, (document.activeElement || {}).id || null]);
      s9b3Same(fail, 'the answer\'s place and the focus after Close', left, ['', 'search']);
    } },
  answer_practice: { view: 'practice', asks: [['practice', S9B3_Q, 'portfolio_practice']], searches: [S9B3_Q],
    flow: async (page, fail, st) => {
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, { account: 'practice', asked: S9B3_Q, fx: 'portfolio_practice', notes: [S9B3_NO_VOICE] }, 'Practice');
      await s9b3Snap(page, st, 'answer_practice');
      await s9bRest(page);
    } },
  switch: { ends: 'practice', asks: [['live', S9B3_Q, 'portfolio_live'], ['practice', S9B3_Q, 'portfolio_practice']], searches: [S9B3_Q, S9B3_Q],
    flow: async (page, fail, st) => {   // an answer about the Live account is on the page; the account is switched: the panel goes at once, and the next question goes to the practice side
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, s9b3Live, 'before the switch');
      await page.click('#account-practice');
      if (!(await s9bWait(page, fail, () => /[?&]account=practice(&|$)/.test(location.hash) && document.getElementById('answer').innerHTML === '', null, 'the answer panel removed by the switch to Practice'))) return;
      await page.waitForTimeout(400);
      if (st.posts.length !== 1) fail(`the switch to Practice sent something: ${JSON.stringify(st.posts.map((x) => x.path))}`);
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, { account: 'practice', asked: S9B3_Q, fx: 'portfolio_practice', notes: [S9B3_NO_VOICE] }, 'after the switch');
      await s9bRest(page);
    } },
  switched: { ends: 'practice', asks: [['live', S9B3_Q, 'portfolio_live']], searches: [S9B3_Q],
    flow: async (page, fail, st) => {   // the account is switched while the question is out: the answer about the other account is not drawn
      st.hold = r8Gate();
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'waiting'))) { st.hold.go(); return; }
      await page.click('#account-practice');
      await s9bWait(page, fail, () => /[?&]account=practice(&|$)/.test(location.hash) && document.getElementById('answer').innerHTML === '', null, 'the waiting panel removed by the switch to Practice');
      st.hold.go();
      if (!(await s9b3PanelIs(page, fail, 'note'))) return;
      await s9b3Expect(page, fail, st, { state: 'note', account: null, problem: S9B3_SWITCHED }, 'a late answer');
      await s9b3Snap(page, st, 'switched');
      await s9bRest(page);
    } },
  stock_opened: { page: 'research', asks: [['live', 'open sample company', 'stock']], searches: ['open sample company'],
    flow: async (page, fail, st) => {   // the engine names a stock: its page is opened at once, by an address the shell built; the drawer covers the panel until it is closed
      if (!(await s9b3Ask(page, fail, 'open sample company'))) return;
      if (!(await s9bWait(page, fail, () => location.hash === '#research?stock=SAMPLE-A' && !!document.querySelector('.detail-drawer .drawer-title') && !document.querySelector('.detail-drawer [data-state="loading"]'), null, 'the stock drawer of SAMPLE-A opened by the answer'))) return;
      await page.waitForTimeout(600);
      const title = await page.evaluate(() => document.querySelector('.detail-drawer .drawer-title').textContent);
      if (!/Sample Company A/.test(title)) fail(`the drawer opened by the answer is titled ${JSON.stringify(title)}`);
      await s9b3Snap(page, st, 'stock_opened');
      await page.keyboard.press('Escape');
      if (!(await s9bWait(page, fail, () => !document.querySelector('.detail-drawer') && location.hash === '#research', null, 'the drawer closed by Escape'))) return;
      await s9b3Expect(page, fail, st, { asked: 'open sample company', fx: 'stock', notes: [S9B3_NO_VOICE], linksLabel: 'Not it?',
        links: [['SAMPLE-B · Sample Company B', '#research?stock=SAMPLE-B', null], ['SAMPLE-C · Sample Company C', '#research?stock=SAMPLE-C', null], ['SAMPLE-D · Sample Company D', '#research?stock=SAMPLE-D', null]] }, 'a stock opened');
      await s9b3Snap(page, st, 'not_it');
      await s9bRest(page);
    } },
  about: { page: 'research', asks: [['live', 'buy ten shares', 'refused_on_page', 'SAMPLE-A']], searches: ['buy ten shares'],
    flow: async (page, fail, st) => {   // with a stock's page open the question carries that stock, and the box says so; Escape in the dialog closes the dialog only
      await page.evaluate(() => { location.hash = '#research?stock=SAMPLE-A'; });
      if (!(await s9bWait(page, fail, () => !!document.querySelector('.detail-drawer .drawer-title') && !document.querySelector('.detail-drawer [data-state="loading"]'), null, 'the stock drawer of SAMPLE-A'))) return;
      await page.waitForTimeout(400);
      if (!(await s9b3Open(page, fail, 'Control+k'))) return;
      if ((await s9b3Dialog(page)).about !== 'Asking about SAMPLE-A') fail(`with the stock page of SAMPLE-A open the box says ${JSON.stringify((await s9b3Dialog(page)).about)}`);
      await page.keyboard.press('Escape');
      await s9b3Shut(page, fail, 'Escape over the stock drawer');
      await page.waitForTimeout(200);
      if (!(await page.locator('.detail-drawer').count())) fail('Escape in the search dialog closed the stock drawer under it as well');
      if (!(await s9b3Ask(page, fail, 'buy ten shares', { key: 'Control+k' })) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await page.keyboard.press('Escape');
      if (!(await s9bWait(page, fail, () => !document.querySelector('.detail-drawer') && location.hash === '#research', null, 'the drawer closed by Escape'))) return;
      await s9b3Expect(page, fail, st, { asked: 'buy ten shares', fx: 'refused_on_page', notes: [S9B3_NO_VOICE] }, 'a question about the open stock');
      await s9bRest(page);
    } },
  refused: { asks: [['live', 'buy ten shares of sample company a', 'refused']], searches: ['buy ten shares of sample company a'],
    flow: async (page, fail, st) => {
      if (!(await s9b3Ask(page, fail, 'buy ten shares of sample company a')) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, { asked: 'buy ten shares of sample company a', fx: 'refused', notes: [S9B3_NO_VOICE] }, 'refused');
      await s9b3Snap(page, st, 'refused');
      await s9bRest(page);
    },
    after: async (page, st, width, fail) => {   // Escape with the focus inside the panel closes it
      await page.focus('#answer button[data-ask="close"]'); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
      s9b3Same(fail, 'the answer\'s place and the focus after Escape', await page.evaluate(() => [document.getElementById('answer').innerHTML, (document.activeElement || {}).id || null]), ['', 'search']);
    } },
  unknown: { asks: [['live', 'what should i think', 'unknown']], searches: ['what should i think'],
    flow: async (page, fail, st) => {
      if (!(await s9b3Ask(page, fail, 'what should i think')) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, { asked: 'what should i think', fx: 'unknown', notes: [S9B3_NO_VOICE] }, 'not understood');
      await s9b3Snap(page, st, 'unknown');
      await s9bRest(page);
    } },
  model_note: { asks: [['live', 'what is it all worth', 'model_portfolio']], searches: ['what is it all worth'],
    flow: async (page, fail, st) => {   // an answer the engine says a local model chose: one line says so
      if (!(await s9b3Ask(page, fail, 'what is it all worth')) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, { asked: 'what is it all worth', fx: 'model_portfolio', notes: [S9B3_MODEL_NOTE, S9B3_NO_VOICE] }, 'read by a local model');
      await s9bRest(page);
    } },
  news: { asks: [['live', 'any news today', 'news']], searches: ['any news today'], news: ['?scope=portfolio'],
    flow: async (page, fail, st) => {
      if (!(await s9b3Ask(page, fail, 'any news today')) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      if (!(await s9bWait(page, fail, () => !!document.querySelector('#answer [data-news="ready"]'), null, 'today\'s headlines in the panel'))) return;
      const g = await s9b3Expect(page, fail, st, { asked: 'any news today', fx: 'news', notes: [S9B3_NO_VOICE] }, 'the news');
      if (g) s9b3NewsItems(fail, st, g);
      await s9b3Snap(page, st, 'news');
      await s9bRest(page);
    } },
  news_row: { asks: [], searches: [], news: ['?scope=portfolio'],
    flow: async (page, fail, st) => {   // the one fixed row: it reads the headlines once and asks no question
      if (!(await s9b3Open(page, fail))) return;
      await page.click('dialog.pal-dialog li[data-kind="news"]');
      if (!(await s9b3Shut(page, fail, 'the news row')) || !(await s9bWait(page, fail, () => !!document.querySelector('#answer [data-news="ready"]'), null, 'today\'s headlines in the panel'))) return;
      const g = await s9b3Expect(page, fail, st, { asked: null, say: S9B3_NEWS_ROW + '.', notes: [S9B3_NO_VOICE] }, 'the news row');
      if (g) s9b3NewsItems(fail, st, g);
      await s9bRest(page);
    } },
  too_many: { allow: [{ path: '/api/ask', status: 429 }], asks: [['live', 'is the market open', 'too_many']], searches: ['is the market open'],
    flow: async (page, fail, st) => {
      if (!(await s9b3Ask(page, fail, 'is the market open')) || !(await s9b3PanelIs(page, fail, 'error'))) return;
      await s9b3Expect(page, fail, st, { state: 'error', asked: 'is the market open', problem: 'Too many questions in a minute; wait a little.' }, 'too many questions');
      await s9b3Snap(page, st, 'too_many');
      await s9bRest(page);
    } },
  switched_off: { allow: [{ path: '/api/ask', status: 403 }], asks: [['live', S9B3_Q, 'switched_off']], searches: [S9B3_Q],
    flow: async (page, fail, st) => {
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'error'))) return;
      await s9b3Expect(page, fail, st, { state: 'error', asked: S9B3_Q, problem: 'Ask is switched off (ASK_ENABLED=false)' }, 'Ask switched off');
      await s9b3Snap(page, st, 'switched_off');
      await s9bRest(page);
    } },
  no_answer: { dropped: ['/api/ask'], asks: [['live', S9B3_Q, S9B_NO_ANSWER]], searches: [S9B3_Q],
    flow: async (page, fail, st) => {   // the question is dropped by this tool: the panel says no answer came, and the question is not sent again
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'error'))) return;
      await s9b3Expect(page, fail, st, { state: 'error', asked: S9B3_Q, problem: S9B3_NO_ANSWER }, 'no answer');
      await s9b3Snap(page, st, 'no_answer');
      await page.waitForTimeout(1500);
      if (st.posts.length !== 1) fail(`a question with no answer was sent ${st.posts.length} times`);
      if (await s9b3Open(page, fail)) {
        if ((await s9b3Dialog(page)).off !== false) fail('after a question with no answer the box stayed off');
        await s9b3Escape(page, fail, 'after no answer');
      }
      await s9bRest(page);
    } },
  replay: { page: 'replay', asks: [['live', S9B3_Q, 'portfolio_live']], searches: [S9B3_Q],
    flow: async (page, fail, st) => {   // on Replay the question goes to the Live side, and the panel says it is about today
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, Object.assign({ replay: S9B3_REPLAY_NOTE }, s9b3Live), 'on Replay');
      await s9b3Snap(page, st, 'replay');
      await s9bRest(page);
    } },
  read_aloud: { voice: 'local', asks: [['live', S9B3_Q, 'portfolio_live']], searches: [S9B3_Q],
    flow: async (page, fail, st) => {   // with an on-device English voice (the stand-in) the answer offers "Read aloud"; nothing is read until it is pressed
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      const off = { asked: S9B3_Q, fx: 'portfolio_live', buttons: [['read', 'Read aloud'], ['close', 'Close']] };
      await s9b3Expect(page, fail, st, off, 'Read aloud offered');
      s9b3Same(fail, 'what was read before any press', (await s9b3StandIn(page)).spoken, []);
      await s9b3Snap(page, st, 'read_aloud');
      await page.click('#answer button[data-ask="read"]'); await page.waitForTimeout(200);
      await s9b3Expect(page, fail, st, Object.assign({}, off, { buttons: [['read', 'Stop reading'], ['close', 'Close']] }), 'while reading');
      s9b3Same(fail, 'what was handed to the voice', (await s9b3StandIn(page)).spoken, [st.fx.portfolio_live.say]);
      await s9b3Snap(page, st, 'reading');
      const before = (await s9b3StandIn(page)).cancels;
      await page.click('#answer button[data-ask="read"]'); await page.waitForTimeout(200);
      await s9b3Expect(page, fail, st, off, 'after Stop reading');
      if ((await s9b3StandIn(page)).cancels <= before) fail('"Stop reading" did not stop the voice');
      await s9bRest(page);
    },
    after: async (page, st, width, fail) => {   // closing the panel stops a reading
      await page.click('#answer button[data-ask="read"]'); await page.waitForTimeout(200);
      const before = (await s9b3StandIn(page)).cancels;
      await page.click('#answer button[data-ask="close"]'); await page.waitForTimeout(200);
      const x = await s9b3StandIn(page);
      if (x.cancels <= before) fail('closing the panel did not stop the reading');
      s9b3Same(fail, 'everything that was handed to the voice', x.spoken, [st.fx.portfolio_live.say, st.fx.portfolio_live.say]);
    } },
  voice_online: { voice: 'online', asks: [['live', S9B3_Q, 'portfolio_live']], searches: [S9B3_Q],
    flow: async (page, fail, st) => {   // the only English voice is an online one: it is not used, and the panel says answers are text only
      if (!(await s9b3Ask(page, fail, S9B3_Q)) || !(await s9b3PanelIs(page, fail, 'answer'))) return;
      await s9b3Expect(page, fail, st, s9b3Live, 'an online voice only');
      s9b3Same(fail, 'what was read with an online voice only', (await s9b3StandIn(page)).spoken, []);
      await s9bRest(page);
    } },
};
// The headlines in the panel are the fixture's, each drawn as text: a web address opens in a new tab with rel set, anything else is no link at all.
function s9b3NewsItems(fail, st, g) {
  const want = st.fx.news_items.items.map((it) => { const web = /^https?:\/\/\S+$/i.test(it.link || ''); return { tag: it.tag, title: it.title, href: web ? it.link : null, target: web ? '_blank' : null, rel: web ? 'noopener noreferrer' : null,
    meta: [it.symbol, it.name, it.source, it.time_ist + ' IST'].join(' · '), made: 0 }; });
  s9b3Same(fail, 'the headlines', [g.news, g.newsNote, g.items], ['ready', null, want]);
  if (!want.some((x) => x.href) || !want.some((x) => !x.href)) fail('the news fixture no longer holds both a headline with a web address and one without');
}
// the reads this part adds to a page's own: the share search (by what was typed) and today's news
function s9b3Reads(st) {
  return { '/api/search': (u) => { const q = u.searchParams.get('q') || ''; st.searched.push(q); return st.def.searchFails ? S9B3_SEARCH_FAILED : /^sample$/i.test(q.trim()) ? st.fx.search_matches : st.fx.search_none; },
    '/api/news/today': (u) => { st.newsReads.push(u.search); return st.fx.news_items; } };
}

// ---- what every state's page must hold at the end (on top of the rules of every stage) ----------------------------------------------------------------------------------------------------------------
async function s9b3Checks(page, st, width, fail) {
  const d = st.def, practice = (d.ends || d.view) === 'practice';
  const facts = await page.evaluate(() => ({ chip: ((document.getElementById('context') || {}).textContent || '').trim(), edge: document.querySelector('.shell').getAttribute('data-context'), route: location.hash.slice(1).split('?')[0],
    live: document.getElementById('account-live').getAttribute('aria-pressed'), practice: document.getElementById('account-practice').getAttribute('aria-pressed'), hash: location.hash,
    doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, win: window.innerWidth, dialogs: document.querySelectorAll('dialog[open]').length, drawer: !!document.querySelector('.detail-drawer'),
    mark: document.documentElement.getAttribute('data-palette-open'), search: (document.getElementById('search') || {}).textContent || null,
    store: { local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie } }));
  if (facts.route !== 'replay' && (practice ? facts.chip !== S9B_CHIP || facts.edge !== 'practice' || facts.practice !== 'true' : facts.chip !== '' || facts.edge !== null || facts.live !== 'true')) fail(`the ${practice ? 'Practice' : 'Live'} view shows the badge ${JSON.stringify(facts.chip)}, the edge ${JSON.stringify(facts.edge)} and the switch (${facts.live}, ${facts.practice})`);
  if (facts.doc > facts.win || facts.body > facts.win) fail(`the page scrolls sideways after its flow (scrollWidth ${facts.doc}/${facts.body} > width ${facts.win})`);
  if (facts.dialogs || facts.drawer || facts.mark) fail(`a dialog or the drawer is still open after the flow (${JSON.stringify([facts.dialogs, facts.drawer, facts.mark])})`);
  if (facts.search !== S9B3_BUTTON) fail(`the header's search button reads ${JSON.stringify(facts.search)}`);
  if (facts.store.local.some((k) => k !== 'liveSeen') || facts.store.session.length || facts.store.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify(facts.store)}`);
  // every picture this state owns had its moment in the flow (with or without --shots)
  const owned = Object.keys(Object.assign({}, H9B3_SHOTS, H9B3_VIEW_SHOTS)).filter((n) => (S9B3_OWNER[n] || n) === st.name).sort();
  s9b3Same(fail, 'the pictures the flow reached', st.snapped.slice().sort(), owned);
  if (d.after) await d.after(page, st, width, fail);
  // the requests: exactly the questions this state was meant to ask, path and body, each once; exactly the share searches and the news reads its flow made
  const sent = st.posts.map((x) => [x.path, x.body]);
  const want = (d.asks || []).map((a) => [(a[0] === 'practice' ? S9B_PREFIX : '') + st.askList[0], a[3] ? { text: a[1], ticker: a[3] } : { text: a[1] }]);
  if (JSON.stringify(sent) !== JSON.stringify(want)) fail(`the POSTs were ${JSON.stringify(sent)}, expected ${JSON.stringify(want)}`);
  s9b3Same(fail, 'the share searches', st.searched, d.searches || []);
  s9b3Same(fail, 'the reads of today\'s news', st.newsReads, d.news || []);
  const other = st.log.filter((l) => l.method !== 'GET' && l.method !== 'POST');
  if (other.length) fail(`a request that is neither a GET nor a POST: ${JSON.stringify(other.map((l) => l.method + ' ' + l.path))}`);
  const practiceReads = st.log.filter((l) => l.method === 'GET' && l.path.startsWith(S9B_PREFIX + '/'));
  if (!practice && practiceReads.length) fail(`the Live view asked the practice side: ${JSON.stringify(practiceReads.map((l) => l.path + l.search))}`);
  S9B3_TALLY.pages += 1;
}

function s9b3Build(name, cov, askList) {
  const d = S9B3_DEFS[name], states = S9B_STATE(), practice = d.view === 'practice', page = d.page || 'overview';
  const st = { name, def: d, stage9b3: true, practice, hash: d.hash || (practice ? `${page}?account=practice` : page), coverage: cov, timezone: H9_TZ, scale: 1, stopped: false, clock: HEALTH_NOW,
    allow: d.allow || [], dropped: d.dropped || [], log: [], posts: [], searched: [], newsReads: [], snapped: [], askList, fx: S9B3_FX(), hold: null, replay: {}, reads: { '/api/state': states.full }, shoot: () => false, dialog: false };
  for (const a of d.asks || []) if (a[2] !== S9B_NO_ANSWER && st.fx[a[2]] === undefined) throw new Error(`ask.json has no "${a[2]}"`);
  st.answers = Object.assign(page === 'research' ? researchAnswers('live') : overviewAnswers('live'), d.also === 'portfolio' ? portfolioAnswers('live') : {}, s9b3Reads(st));
  if (page === 'replay') {   // an open replay, as the plain run feeds it
    const fx = REPLAY_FIX(), snap = fx.stepped, slug = snap.trial.slug;
    st.hash = `replay?r=${slug}`;
    st.replay = { [`/replay/api/trial/${slug}`]: snap, [`/replay/api/trial/${slug}/deals-summary`]: fx.followed, [`/replay/api/trial/${slug}/deals`]: fx.deals, [`/replay/api/trial/${slug}/tools`]: {} };
  }
  st.handler = s9b3Handler(st);
  st.before = (pg) => pg.addInitScript(s9b3StandIns, { voice: d.voice || 'none', mic: d.mic || 'quiet', words: d.words || '' });
  st.early = async (pg, fail) => { await d.flow(pg, fail, st); };
  return st;
}
async function runStage9b3(browser, base, problems, shots) {
  const only = process.env.STAGE9B3_ONLY ? process.env.STAGE9B3_ONLY.split(',') : null;
  const askList = s9b3AskList();
  s9b3Cov = h9Coverage(S9B3_COVERED);
  for (const name of Object.keys(S9B3_DEFS)) {
    if (only && !only.includes(name)) continue;
    for (const w of S9B3_ALL) { const st = s9b3Build(name, s9b3Cov, askList); st.shots = shots; await checkOne(browser, base, S9B3_DEFS[name].page || 'overview', S9B_SIZES[w], problems, shots, st); }
  }
  const rep = s9b3Cov.report();
  console.log(`Part 3 requests: ${S9B3_TALLY.pages} pages; ${S9B3_TALLY.gets} engine reads (GET) answered from fixtures; ${S9B3_TALLY.live + S9B3_TALLY.practice} POSTs, every one a question at ${askList[0]} (${S9B3_TALLY.live} on the Live side, ${S9B3_TALLY.practice} under ${S9B_PREFIX})`);
  console.log(`Part 3 JS coverage: ${rep.line}`);
  if (rep.never.length) console.log(`functions of the part 3 files the run never called (information, not a failure): ${rep.never.length}: ${rep.never.slice(0, 40).join('; ')}`);
  rep.missing.forEach((n) => problems.push(`no coverage was read for ${n} (it never loaded)`));
}

// ===================== Stage 9b, part 4 (the rest of the stock page, US, UK and Japan stocks, the fan, the two files), the dedicated check: --stage9b4 ============================================================
// The full stock drawer, the two market pickers and the Strategy lab's fan, Export JSON and Open in Screener, in Chromium, with every request answered by this tool and every request recorded:
//  - the stock answers, the chart series, the headlines and the foreign searches come from tests/fixtures/next/stock-page.json (built by the real engine over invented input:
//    tests/next_stock_answers.py); announcements, insider trades, fund deals and the Indian look-up from research-stock.json; the holdings from portfolio-live.json; the backtest results from
//    strategy-backtest.json and strategy-tools.json. The look-up answer of a foreign stock is the one thing put together here (s9b4ForeignLookup), from two of those answers;
//  - only a GET is answered. Any other method, any other origin, any address without a fixture and any practice read outside the Practice state fail the run and are aborted;
//  - every state names the reads it may cause, address and parameters. They are compared exactly, so a holding read on opening, a second read for one press, or a size, practice, announcements,
//    insider or fund read for a foreign stock fails the state that made it;
//  - on a foreign card, drawer and search step the drawn text is read, and the text the chart paints on its canvas (s9b4CanvasWords), and a rupee sign fails the run;
//  - both files are really saved by Chromium and read back from the disk.
// The states of S9B4_DEFS run at 1440, 1024, 768 and 390 px, with the generic rules of every stage once the drawer is closed and the same rules inside the open drawer (s9b4DrawerChecks).
// Pictures (--stage9b4 --shots) go only to docs/design/rebuild/stage9b-4, from the fixtures only.
const QUALITY9B4 = 45;
const S9B4_COVERED = ['/next/static/pages/research-stock.js', '/next/static/pages/stock-sections.js', '/next/static/pages/stock-more-model.js', '/next/static/components/candle-chart.js', '/next/static/components/fan-chart.js', '/next/static/components/file-save.js', '/next/static/components/markets.js', '/next/static/pages/palette.js'];
const S9B4_ALL = [1440, 1024, 768, 390];
// the pictures: the whole drawer (the window is made as tall as the drawer's content), the window as it is, or one part of the page
const H9B4_DRAWER_SHOTS = { stock: [1440, 1024, 768, 390], fund: [1440, 1024, 768, 390], us: [1440, 1024, 768, 390], uk: [1440, 1024, 768, 390], jp: [1440, 1024, 768, 390] };
const H9B4_VIEW_SHOTS = { bse: [1440, 1024, 768, 390], part_failed: [1440, 1024, 768, 390], holding: [1440, 1024, 768, 390], pick_search: [1440, 1024, 768, 390], search_step: [1440, 1024, 768, 390] };
const H9B4_PART_SHOTS = { day: [1440, 1024, 768, 390], candles: [1440, 1024, 768, 390], pick_lookup: [1440, 1024, 768, 390], foreign_card: [1440, 1024, 768, 390], fan: [1440, 1024, 768, 390], no_fan: [1440, 1024, 768, 390], export_screen: [1440, 1024, 768, 390], export_deals: [1440, 1024, 768, 390] };
const S9B4_OWNER = { search_step: 'pick_search', foreign_card: 'pick_lookup', export_screen: 'exports', export_deals: 'exports' };   // a picture made by a state of another name
const h9b4Shots = () => Object.assign({}, H9B4_DRAWER_SHOTS, H9B4_VIEW_SHOTS, H9B4_PART_SHOTS);
function s9b4Pictures(only) { return Object.entries(h9b4Shots()).filter(([n]) => !only || only.includes(S9B4_OWNER[n] || n)); }
const S9B4_TALLY = { pages: 0, gets: 0, foreign: 0 };
const S9B4_NOTE = 'US, UK and Japan stocks are for viewing only: no orders, practice or real.';
const S9B4_SHELL_READS = ['/api/state', '/api/approvals', '/api/freshness', '/api/scorecard', '/api/paper-accounts'];   // what the shell and the page behind the drawer read by themselves
const S9B4_OVERVIEW_READS = ['/api/equity-history', '/api/health', '/api/integration', '/api/my-portfolio', '/api/regime'];   // what the Overview page reads by itself, under the search dialog
const S9B4_INDIAN_ONLY = ['/api/size', '/api/announcements', '/api/insider', '/api/big-money', '/api/my-portfolio'];   // never read for a foreign stock
let s9b4Cov = null;
// the reads a stock's drawer makes on opening; `x` is the exchange, null for a foreign stock (the client's default word NSE goes with that read, and the engine ignores it)
const s9b4Opens = (sym, x) => (x === null ? [`/api/stock?exchange=NSE&ticker=${sym}`, `/api/candles?range=6M&ticker=${sym}`]
  : [`/api/stock?exchange=${x}&ticker=${sym}`, `/api/candles?${x === 'BSE' ? 'exchange=BSE&' : ''}range=6M&ticker=${sym}`, `/api/announcements?exchange=${x}&ticker=${sym}`, `/api/insider?symbol=${sym}`, `/api/big-money?symbol=${sym}`]);
const s9b4Key = (p, u) => { const q = [...u.searchParams.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&'); return p + (q ? `?${q}` : ''); };
const s9b4Market = (t) => (/\.US$/i.test(t) ? 'us' : /\.L$/i.test(t) ? 'uk' : /\.T$/i.test(t) ? 'jp' : null);
// The engine's look-up answer for a foreign stock (App._foreign_lookup): its trend figures and the market's own facts. Put together from the look-up and the stock page answers the engine built.
function s9b4ForeignLookup(K, stock) {
  const m = Object.assign({}, K.lookup.momentum, { last_close: stock.price.last }), pick = {};
  for (const k of ['ticker', 'name', 'foreign', 'market', 'market_name', 'exchange', 'currency', 'view_only', 'note']) pick[k] = stock[k];
  return Object.assign({ momentum: m, momentum_summary: K.lookup.momentum_summary, matched_from: null, announcements: [], announcements_error: null, history: [], price: stock.price.last }, pick);
}
function s9b4Answers(st) {
  const P = st.fx, K = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'research-stock.json'), 'utf8')), d = st.def, of = (u) => u.searchParams.get('ticker') || '';
  return Object.assign(researchAnswers('live'), {
    '/api/search': (u) => { const m = u.searchParams.get('market'); return m ? P['search_' + m.toLowerCase()] : K.search; },
    '/api/lookup': (u) => { const m = s9b4Market(of(u)); return m ? s9b4ForeignLookup(K, P['stock_' + m]) : K.lookup; },
    '/api/stock': (u) => { const m = s9b4Market(of(u)); return m ? P['stock_' + m] : d.stock ? P[d.stock] : u.searchParams.get('exchange') === 'BSE' ? P.stock_bse : P.stock_nse; },
    '/api/candles': (u) => { const r = u.searchParams.get('range'); return s9b4Market(of(u)) ? P.candles_us : r === '1D' ? P.candles_day : r === '1W' ? P.candles_week : u.searchParams.get('exchange') === 'BSE' ? P.candles_daily_bse : P.candles_daily; },
    '/api/news': P.news_half, '/api/insider': K.insider_for, '/api/big-money': K.funds_for, '/api/my-portfolio': FX('portfolio-live').holdings,
    '/api/announcements': (u) => (u.searchParams.get('exchange') === 'BSE' ? Object.assign({}, K.announcements_error, { exchange: 'BSE', error: 'BSE refused this server (invented)' }) : K.announcements),
  });
}
function s9b4Handler(st) {
  return (origin, fail) => async (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname, m = r.method();
    if (u.origin !== origin) { fail(`blocked request to another host ${m} ${r.url()}`); return route.abort(); }
    const practice = p === S9B_PREFIX || p.startsWith(S9B_PREFIX + '/'), inner = practice ? p.slice(S9B_PREFIX.length) : p;
    if (m !== 'GET') { st.log.push({ method: m, path: p, key: p }); fail(`blocked ${m} ${p}: this part sends nothing`); return route.abort(); }
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (!practice && !p.startsWith('/api/')) {
      if (!shellFile(p, u.search)) fail(`a request that is not one of the shell's files: GET ${p}${u.search}`);
      return route.continue();   // (the sample server serves the shell's own files; nothing else gets past this handler)
    }
    const rec = { method: m, path: p, key: s9b4Key(p, u) };
    st.log.push(rec); S9B4_TALLY.gets += 1;
    if (practice && (st.practice !== true || inner !== '/api/state')) { fail(`a practice read this state may not make: GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
    const asked = `${u.searchParams.get('ticker') || ''} ${u.searchParams.get('symbol') || ''}`.trim();
    if (s9b4Market(asked)) { S9B4_TALLY.foreign += 1; if (S9B4_INDIAN_ONLY.includes(inner) || practice) fail(`a read a foreign stock must never cause: GET ${p}${u.search}`); }
    const a = practice ? st.practiceState : st.answers[p], v = typeof a === 'function' ? a(u) : a;
    if (v === undefined) { fail(`no fixture for GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
    if (st.hold && st.hold.key === rec.key) await st.hold.wait;   // (the state lets this one answer come late)
    return v && v.__error ? json(v.__error.status, { error: v.__error.message }) : json(200, v);
  };
}
// Runs in the page before its scripts: every text painted on a canvas is kept beside the canvas, because the prices on a chart's axis are painted and are not in the page's text.
function s9b4CanvasWords() {
  const draw = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (...a) { (this.canvas.__words = this.canvas.__words || []).push(String(a[0])); return draw.apply(this, a); };
}

// ---- what is on the screen --------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const s9b4Read = (page, sel) => page.evaluate((s) => {   // one part of the page: what it says (labels too), what its charts painted, its controls and its sections
  const e = document.querySelector(s); if (!e) return null;
  const flat = (x) => x.replace(/\s+/g, ' ').trim();
  return { text: flat(e.textContent), labels: [e, ...e.querySelectorAll('*')].map((x) => [x.getAttribute('aria-label'), x.getAttribute('title')].filter(Boolean).join(' ')).filter(Boolean).join(' | '),
    painted: [...e.querySelectorAll('canvas')].flatMap((c) => c.__words || []),
    sections: [...e.querySelectorAll('[data-section]')].map((x) => [x.getAttribute('data-section'), x.getAttribute('data-state')]),
    titles: Object.fromEntries([...e.querySelectorAll('[data-section]')].map((x) => [x.getAttribute('data-section'), flat((x.querySelector('h2') || {}).textContent || '')])),
    controls: [...e.querySelectorAll('a[href], button, input, select, textarea')].map((x) => ({ words: flat(x.textContent || x.getAttribute('aria-label') || ''), href: x.getAttribute('href'), does: [...x.attributes].filter((y) => /^data-(action|size-for|handoff|rs-send|kind|market|pal)$/.test(y.name)).map((y) => `${y.name}=${y.value}`).join(' ') })) };
}, sel);
const s9b4Part = (page, id) => page.evaluate((i) => { const e = document.querySelector(`.detail-drawer [data-section="${i}"]`); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, id);
const s9b4Pressed = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((b) => { const c = getComputedStyle(b); return { words: b.textContent.trim(), on: b.getAttribute('aria-pressed'), look: [c.color, c.borderTopColor, c.backgroundColor].join(' ') }; }), sel);
// one button of a group is the pressed one, it is `words`, and it looks different from every other one
async function s9b4OnePressed(page, fail, sel, words, all) {
  const b = await s9b4Pressed(page, sel), on = b.filter((x) => x.on === 'true'), off = b.filter((x) => x.on === 'false');
  s9b3Same(fail, `the buttons ${sel}`, b.map((x) => x.words), all);
  if (on.length !== 1 || on[0].words !== words || on.length + off.length !== b.length) fail(`${words} is not the one pressed button of ${sel}: ${JSON.stringify(b.map((x) => [x.words, x.on]))}`);
  else if (off.some((x) => x.look === on[0].look)) fail(`the pressed button "${words}" of ${sel} looks like the others (${on[0].look})`);
}
const S9B4_MARKETS = ['India', 'US', 'UK', 'Japan'];
// A foreign card, drawer or search step: no rupee sign in its words, its labels or its chart, the engine's own note, and no control that leads to a size, an order, an approval or the practice account.
async function s9b4Foreign(page, fail, sel, when, sign, line) {   // (the axis of the plain line chart has figures without a sign, for an Indian stock too)
  const g = await s9b4Read(page, sel); if (!g) { fail(`${when}: ${sel} is not on the page`); return; }
  for (const [what, text] of [['text', g.text], ['labels', g.labels], ['chart', g.painted.join(' ')]]) if (text.includes('\u20b9')) fail(`${when}: a rupee sign in the ${what} of a foreign stock: "${text.slice(Math.max(0, text.indexOf('\u20b9') - 40), text.indexOf('\u20b9') + 20)}"`);
  if (!g.text.includes(S9B4_NOTE)) fail(`${when}: the engine's view-only note is missing`);
  if (sign) for (const [what, text] of [['text', g.text], ...(g.painted.length && !line ? [['chart', g.painted.join(' ')]] : [])]) if (!text.includes(sign)) fail(`${when}: the ${what} never shows a price in ${JSON.stringify(sign)}`);
  g.controls.filter((c) => !/^https?:/.test(c.href || '') && c.words !== 'Stop all trading' && /size|buy|sell|order|approve|practice|dismiss/i.test([c.words, c.href, c.does].join(' '))).forEach((c) => fail(`${when}: a control of a foreign stock leads to an order or a size: ${JSON.stringify(c)}`));
}
// The open drawer, whatever it shows: it fits, its text can be read, its controls are 44 px, no table is cut without a cue, and Tab stays inside, reaches every control and always shows where it is.
async function s9b4DrawerChecks(page, fail, when) {
  const g = await page.evaluate(() => {
    const d = document.querySelector('.detail-drawer'); if (!d) return null;
    const r = d.getBoundingClientRect(), seen = {}, twice = []; document.querySelectorAll('[id]').forEach((e) => { if (seen[e.id]) twice.push(e.id); seen[e.id] = 1; });
    const els = [...d.querySelectorAll('a[href], button, input, select, [tabindex="0"]')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !e.disabled && !e.closest('[hidden]') && e.id !== 'tv-attr-logo'; });   // (the chart library's attribution link is not a Tab stop and not ours to resize)
    els.forEach((e, i) => e.setAttribute('data-p4', String(i)));
    return { box: [Math.round(r.left), Math.round(r.right), window.innerWidth], wide: d.scrollWidth - d.clientWidth, doc: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth, text: d.innerText, twice,
      controls: els.map((e) => { const b = e.getBoundingClientRect(); return { words: (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 30), w: Math.round(b.width), h: Math.round(b.height), region: e.getAttribute('role') === 'region' }; }),
      cut: [...d.querySelectorAll('.table-box')].filter((b) => b.scrollWidth > b.clientWidth + 1 && b.scrollLeft === 0 && b.getAttribute('data-more') !== 'right').map((b) => b.getAttribute('aria-label')),
      clipped: [...d.querySelectorAll('h2, h3, p, dt, dd, th, td, button, a, li, figcaption')].filter((e) => { const c = getComputedStyle(e); return (c.overflowX === 'hidden' || c.textOverflow === 'ellipsis') && e.scrollWidth > e.clientWidth + 1 && !e.closest('.ov-sr') && !e.matches('.ov-sr'); }).map((e) => e.textContent.trim().slice(0, 40)) };
  });
  if (!g) { fail(`${when}: the stock drawer is not open`); return; }
  if (g.box[0] < 0 || g.box[1] > g.box[2] || g.wide > 1 || g.doc > 0) fail(`${when}: the drawer does not fit the window (${JSON.stringify([g.box, g.wide, g.doc])})`);
  g.twice.forEach((d) => fail(`${when}: duplicate id "${d}"`));
  g.cut.forEach((t) => fail(`${when}: a table wider than its box has no scroll cue: ${t}`));
  g.clipped.forEach((t) => fail(`${when}: a text is cut off: "${t}"`));
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Loading…/, /Paper trading only/, /Claude/]) if (bad.test(g.text)) fail(`${when}: the drawer's text holds ${bad}`);
  g.controls.filter((c) => !c.region && (c.w < 44 || c.h < 44)).forEach((c) => fail(`${when}: a control of the drawer under 44 px: "${c.words}" is ${c.w}x${c.h}`));
  (await page.evaluate(contrastFailures, MIN_CONTRAST)).slice(0, 6).forEach((l) => fail(`${when}: contrast ${l.ratio}:1 under ${MIN_CONTRAST} for "${l.text}" in ${l.where}`));
  const seen = new Set(), dull = new Set();
  await page.focus('.detail-drawer .drawer-close');
  for (let k = 0; k < g.controls.length + 4; k++) {
    const f = await page.evaluate(() => { const a = document.activeElement, d = document.querySelector('.detail-drawer'), c = getComputedStyle(a); return { inside: !!d && d.contains(a), i: a.getAttribute('data-p4'), what: (a.textContent || a.getAttribute('aria-label') || a.tagName).trim().slice(0, 30), ring: c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0 }; });
    if (!f.inside) { fail(`${when}: Tab left the drawer (on "${f.what}")`); break; }
    if (k > 0 && !f.ring) dull.add(f.what);
    if (f.i !== null) seen.add(Number(f.i));
    await page.keyboard.press('Tab');
  }
  dull.forEach((w) => fail(`${when}: no visible focus outline on "${w}" in the drawer`));
  g.controls.forEach((c, i) => { if (!seen.has(i)) fail(`${when}: Tab never reached "${c.words}" in the drawer`); });
}

// ---- the flows: each drives the page's own controls, and nothing else ------------------------------------------------------------------------------------------------------------------------------
// Every part of the drawer has its answer (or its reason), and the reads so far are exactly the ones the state names.
const s9b4Ready = (page, fail, what) => s9bWait(page, fail, () => { const d = document.querySelector('.detail-drawer'); return !!d && !!d.querySelector('[data-section]') && !d.querySelector('[data-state="loading"]'); }, null, `the stock drawer with every part answered (${what})`);
function s9b4ReadsAre(st, fail, want, when) { s9b3Same(fail, `${when}: the reads`, st.log.filter((l) => !S9B4_SHELL_READS.includes(l.path) && l.path !== S9B_PREFIX + '/api/state').map((l) => l.key).sort(), want.slice().sort()); }
const s9b4Press = async (page, sel) => { await page.click(`.detail-drawer ${sel}`); await page.waitForTimeout(250); };
const s9b4Show = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s), d = e && e.closest('.detail-drawer'); if (d) { const head = d.querySelector('.drawer-head').getBoundingClientRect().height; d.scrollTop += e.getBoundingClientRect().top - d.getBoundingClientRect().top - head - 12; } }, sel);
async function s9b4Shut(page, fail) {   // Escape closes the drawer and the stock leaves the address
  await page.keyboard.press('Escape');
  if (await s9bWait(page, fail, () => !document.querySelector('.detail-drawer'), null, 'the closed drawer')) { const h = await page.evaluate(() => location.hash); if (/stock=/.test(h)) fail(`closing the drawer left the stock in the address: ${h}`); }
  await s9bRest(page);
}
async function s9b4Snap(page, st, name, sel) {
  const widths = h9b4Shots()[name], size = page.viewportSize(), drawer = Object.prototype.hasOwnProperty.call(H9B4_DRAWER_SHOTS, name), part = Object.prototype.hasOwnProperty.call(H9B4_PART_SHOTS, name);
  if (!widths || (S9B4_OWNER[name] || name) !== st.name) throw new Error(`the state ${st.name} has no picture called "${name}"`);
  st.snapped.push(name);
  if (!SHOTS || !widths.includes(size.width)) return;
  const file = path.join(SHOTS_DIR9B4, `part4-${name.replace(/_/g, '-')}-${size.width}.jpg`), o = { path: file, type: 'jpeg', quality: QUALITY9B4 };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await dismissToasts(page); await page.mouse.move(2, 2);   // (a pointer resting on a chart would draw its cross in the picture)
  if (drawer || part) {   // the window is made tall enough to hold the whole of it, and put back afterwards
    const box = drawer ? '.detail-drawer' : sel;
    const tall = await page.evaluate(([s, d]) => { const e = document.querySelector(s); return d ? e.scrollHeight : Math.ceil(e.getBoundingClientRect().height) + 400; }, [box, drawer]);
    await page.setViewportSize({ width: size.width, height: Math.max(size.height, tall) });
    await page.waitForTimeout(350);
    await page.locator(box).first().screenshot(o);
    await page.setViewportSize(size); await page.waitForTimeout(200);
  } else { await page.waitForTimeout(250); await page.screenshot(o); }
  st.shots.push(file);
}
const s9b4Says = async (page, fail, id, words, when) => { const t = await s9b4Part(page, id); for (const w of words) if (t === null || !t.includes(w)) fail(`${when}: ${id} does not say ${JSON.stringify(w)}: ${JSON.stringify((t || '').slice(0, 300))}`); };
const S9B4_FULL = ['st-price', 'st-holding', 'st-chart', 'st-figures', 'st-performance', 'st-technicals', 'st-financials', 'st-shareholding', 'st-similar', 'st-about', 'st-news', 'st-announcements', 'st-insider', 'st-funds'];
const s9b4Sections = async (page, fail, want, when) => { const g = await s9b4Read(page, '.detail-drawer'); s9b3Same(fail, `${when}: the sections`, g ? g.sections.map((s) => s[0]) : null, want); return g; };
// a US, UK or Japan page, opened from its address
function s9b4ForeignDef(sym, name, words, sign) {
  return { hash: `research?stock=${sym}`, reads: [...s9b4Opens(sym, null), `/api/news?ticker=${sym}`],
    flow: async (page, fail, st) => {
      if (!(await s9b4Ready(page, fail, st.name))) return;
      s9b4ReadsAre(st, fail, s9b4Opens(sym, null), 'on opening');
      const g = await s9b4Sections(page, fail, ['st-price', 'st-chart', 'st-figures', 'st-performance', 'st-technicals', 'st-financials', 'st-about', 'st-news'], st.name);
      for (const w of ['View only', ...words]) if (g && !g.text.includes(w)) fail(`the ${st.name} page does not say ${JSON.stringify(w)}`);
      if (await page.locator('.detail-drawer [data-exchange]').count()) fail('a foreign stock offers NSE and BSE');
      await s9b4Press(page, '[data-type="candles"]'); await s9b4Foreign(page, fail, '.detail-drawer', `${st.name}, candles`, sign);
      await s9b4Press(page, '[data-type="line"]'); await s9b4Press(page, '[data-action="show-news"]'); await s9b4Ready(page, fail, 'news');
      const t = await page.evaluate(() => document.querySelector('.drawer-title').textContent); if (t !== name) fail(`the drawer's title is ${JSON.stringify(t)}, not ${JSON.stringify(name)}`);
      await s9b4Foreign(page, fail, '.detail-drawer', st.name, sign, true);
      await s9b4Snap(page, st, st.name);
      await s9b4DrawerChecks(page, fail, st.name);
      await s9b4Shut(page, fail);
    } };
}
// A press on a control that saves a file: the browser really saves it, and the file is read back from the disk.
async function s9b4Saved(page, fail, key, name, want) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click(`button[data-save="${key}"]`)]);
  if (!d) { fail(`Export JSON (${key}) saved no file`); return; }
  const raw = fs.readFileSync(await d.path());
  if (d.suggestedFilename() !== name) fail(`Export JSON (${key}) named the file ${JSON.stringify(d.suggestedFilename())}, expected ${JSON.stringify(name)}`);
  if (raw[0] !== 0x7b) fail(`the file of ${key} does not start with "{" (a byte-order mark?)`);
  let got = null; try { got = JSON.parse(raw.toString('utf8')); } catch (e) { fail(`the file of ${key} is not JSON: ${e.message}`); return; }
  if (JSON.stringify(got) !== JSON.stringify(want)) fail(`the file of ${key} is not exactly the result the engine sent`);
  await s9bWait(page, fail, ([k, n]) => { const e = document.querySelector(`button[data-save="${k}"]`).closest('.sg-actions').querySelector('[data-save-note]'); return !!e && e.textContent.includes(n); }, [key, name], `the line that names the saved file (${key})`);
}
const s9b4OpenFold = (page, name) => page.evaluate((n) => { const d = document.querySelector(`details[data-fold="${n}"]`); if (d) d.open = true; return !!d; }, name);

// name -> {page (AI research unless said), hash, view, stock (the key of stock-page.json every Indian stock read gets), strategy ([state, paper, source] of the Strategy lab), reads (every read beyond the
//          shell's own that the state may cause, once each unless it is listed twice), flow, after}
const S9B4_DEFS = {
  stock: { hash: 'research?stock=SAMPLE-A', reads: [...s9b4Opens('SAMPLE-A', 'NSE'), '/api/news?ticker=SAMPLE-A'],
    flow: async (page, fail, st) => {
      if (!(await s9b4Ready(page, fail, 'the stock page'))) return;
      s9b4ReadsAre(st, fail, s9b4Opens('SAMPLE-A', 'NSE'), 'on opening');   // no news, no holding, no look-up without a press
      const g = await s9b4Sections(page, fail, S9B4_FULL, 'an Indian company');
      if (g) g.sections.filter((s) => s[1] !== 'ready').forEach((s) => fail(`the section ${s[0]} is ${s[1]}`));
      await s9b4OnePressed(page, fail, '.detail-drawer [data-exchange]', 'NSE', ['NSE', 'BSE']);
      await s9b4Press(page, '[data-action="show-news"]'); await s9b4Ready(page, fail, 'news');
      await s9b4Says(page, fail, 'st-news', ['Positive · Order win · high confidence'], 'the labels');
      await s9b4Snap(page, st, 'stock');
      await s9b4Press(page, 'button[data-kind="yearly"]'); await s9b4OnePressed(page, fail, '.detail-drawer [data-action="fin-kind"]', 'Yearly', ['Quarterly', 'Yearly']);
      await s9b4Press(page, 'button[data-quarter="2"]'); await s9b4Says(page, fail, 'st-shareholding', ['61.2%', 'Not available'], 'the third quarter');
      await s9b4DrawerChecks(page, fail, 'the stock page');
      await s9b4Shut(page, fail);
    } },
  bse: { hash: 'research?stock=SAMPLE-A', reads: [...s9b4Opens('SAMPLE-A', 'NSE'), ...s9b4Opens('SAMPLE-A', 'BSE').slice(0, 3)],
    flow: async (page, fail, st) => {   // the exchange is changed: the stock, the chart and the announcements are read again, the two others are not
      if (!(await s9b4Ready(page, fail, 'NSE'))) return;
      const nse = await s9b4Part(page, 'st-price');
      await s9b4Press(page, '[data-exchange="BSE"]'); if (!(await s9b4Ready(page, fail, 'BSE'))) return;
      await s9b4OnePressed(page, fail, '.detail-drawer [data-exchange]', 'BSE', ['NSE', 'BSE']);
      const g = await s9b4Read(page, '.detail-drawer');
      for (const id of ['st-price', 'st-chart', 'st-figures', 'st-performance', 'st-technicals', 'st-announcements']) if (!/ · BSE$/.test(g.titles[id] || '')) fail(`the title of ${id} does not say BSE: ${JSON.stringify(g.titles[id])}`);
      if ((await s9b4Part(page, 'st-price')) === nse) fail('the price part did not change with the exchange');
      await s9b4Says(page, fail, 'st-announcements', ['BSE refused this server (invented)'], 'announcements BSE refused');
      await s9b4Snap(page, st, 'bse');
      await s9b4DrawerChecks(page, fail, 'BSE');
      await s9b4Press(page, '[data-exchange="NSE"]'); await s9b4Ready(page, fail, 'NSE again');   // read less than a minute ago: nothing is asked again
      if ((await s9b4Part(page, 'st-price')) !== nse) fail('back on NSE the price part is not the one read first');
      await s9b4Shut(page, fail);
    } },
  late: { hash: 'research?stock=SAMPLE-A', reads: [...s9b4Opens('SAMPLE-A', 'NSE'), ...s9b4Opens('SAMPLE-A', 'BSE').slice(0, 3)], late: s9b4Opens('SAMPLE-A', 'NSE')[0],
    flow: async (page, fail, st) => {   // the NSE answer comes after BSE was picked and answered: it is never drawn
      await s9b4Press(page, '[data-exchange="BSE"]');
      if (!(await s9b4Ready(page, fail, 'BSE while the NSE answer is out'))) { st.hold.go(); return; }
      const bse = await s9b4Part(page, 'st-price'), other = st.fx.stock_nse.price.last;
      st.hold.go(); await page.waitForTimeout(500);
      const now = await s9b4Part(page, 'st-price');
      if (now !== bse || st.fx.stock_bse.price.last === other) fail(`a late NSE answer replaced the BSE one: ${JSON.stringify(now)}`);
      await s9b4Shut(page, fail);
    } },
  similar: { hash: 'research?stock=SAMPLE-A', reads: [...s9b4Opens('SAMPLE-A', 'NSE'), ...s9b4Opens('SAMPLE-B', 'NSE'), ...s9b4Opens('SAMPLE-A', 'NSE')],
    flow: async (page, fail, st) => {   // a similar stock opens its own page and changes the address; Back returns. The page is drawn again at each address, so the first stock is read again.
      const read = async (n) => { for (let k = 0; k < 40 && st.log.filter((l) => l.path === '/api/stock').length < n; k++) await page.waitForTimeout(100); await page.waitForTimeout(150); };
      if (!(await s9b4Ready(page, fail, 'SAMPLE-A'))) return;
      await page.click('.detail-drawer a[href="#research?stock=SAMPLE-B"]'); await read(2);
      if (!(await s9b4Ready(page, fail, 'SAMPLE-B'))) return;
      if ((await page.evaluate(() => location.hash)) !== '#research?stock=SAMPLE-B') fail('a similar stock did not change the address');
      await page.goBack(); await read(3);
      if (!(await s9b4Ready(page, fail, 'after Back'))) return;
      if ((await page.evaluate(() => location.hash)) !== '#research?stock=SAMPLE-A') fail('Back did not return to the first stock');
      await s9b4Shut(page, fail);
    } },
  fund: { hash: 'research?stock=SAMPLE-F', stock: 'stock_fund', reads: s9b4Opens('SAMPLE-F', 'NSE'),
    flow: async (page, fail, st) => {
      if (!(await s9b4Ready(page, fail, 'a fund'))) return;
      const g = await s9b4Sections(page, fail, ['st-price', 'st-holding', 'st-chart', 'st-performance', 'st-technicals', 'st-about', 'st-news', 'st-announcements'], 'a fund');
      if (g && !g.text.includes('A fund has no company figures.')) fail('a fund does not say why the company sections are missing');
      await s9b4Snap(page, st, 'fund');
      await s9b4DrawerChecks(page, fail, 'a fund');
      await s9b4Shut(page, fail);
    } },
  part_failed: { hash: 'research?stock=SAMPLE-A', stock: 'stock_part_failed', reads: s9b4Opens('SAMPLE-A', 'NSE'),
    flow: async (page, fail, st) => {   // two parts of one answer could not be read: each says why, the others stay
      if (!(await s9b4Ready(page, fail, 'a failed part'))) return;
      const g = await s9b4Sections(page, fail, S9B4_FULL, 'a failed part');
      if (g) s9b3Same(fail, 'the parts that are not there', g.sections.filter((s) => s[1] !== 'ready').map((s) => s[0]), ['st-technicals', 'st-similar']);
      await s9b4Says(page, fail, 'st-technicals', ['Could not be read', 'no price history (invented)'], 'technicals');
      await s9b4Show(page, '.detail-drawer [data-section="st-technicals"]');
      await s9b4Snap(page, st, 'part_failed');
      await s9b4DrawerChecks(page, fail, 'a failed part');
      await s9b4Shut(page, fail);
    } },
  day: { hash: 'research?stock=SAMPLE-A', reads: [...s9b4Opens('SAMPLE-A', 'NSE'), '/api/candles?range=1D&ticker=SAMPLE-A'],
    flow: async (page, fail, st) => {
      if (!(await s9b4Ready(page, fail, 'before 1D'))) return;
      await s9b4Press(page, '[data-range="1D"]');
      await s9bWait(page, fail, () => { const b = document.querySelector('.detail-drawer [data-range="1D"]'); return !!b && b.getAttribute('aria-pressed') === 'true'; }, null, 'the 1D range');
      await s9b4OnePressed(page, fail, '.detail-drawer [data-range]', '1D', ['1D', '1W', '1M', '3M', '6M', '1Y', '5Y', 'All']);
      await s9b4Says(page, fail, 'st-chart', ['Prices of 15 Dec 2026, India time.', 'Previous close', 'the dashed line'], '1D');
      const g = await s9b4Read(page, '.detail-drawer');
      if (!g.painted.some((w) => /^(09|1[0-5]):\d\d$/.test(w))) fail(`the 1D chart's axis shows no hour of the India session (the browser is in New York): ${JSON.stringify([...new Set(g.painted)].slice(0, 20))}`);
      if (g.painted.some((w) => /^(2[0-3]|0[0-8]):\d\d$/.test(w))) fail('the 1D chart shows an hour outside the India session: the times were moved again');
      await s9b4Snap(page, st, 'day', '.detail-drawer [data-section="st-chart"]');
      await s9b4DrawerChecks(page, fail, '1D');
      await s9b4Shut(page, fail);
    } },
  candles: { hash: 'research?stock=SAMPLE-A', reads: s9b4Opens('SAMPLE-A', 'NSE'),
    flow: async (page, fail, st) => {   // every indicator on; choosing what is drawn reads nothing
      if (!(await s9b4Ready(page, fail, 'before candles'))) return;
      await s9b4Press(page, '[data-type="candles"]'); await s9b4OnePressed(page, fail, '.detail-drawer [data-type]', 'Candles', ['Line', 'Candles']);
      s9b3Same(fail, 'the indicators that start on', (await s9b4Pressed(page, '.detail-drawer [data-show]')).map((b) => [b.words, b.on]), [['Averages', 'true'], ['Bollinger', 'false'], ['RSI', 'false'], ['MACD', 'false'], ['Volume', 'true']]);
      for (const k of ['bb', 'rsi', 'macd']) await s9b4Press(page, `[data-show="${k}"]`);
      if ((await s9b4Pressed(page, '.detail-drawer [data-show]')).some((b) => b.on !== 'true')) fail('an indicator that was pressed is not on');
      await s9b4Says(page, fail, 'st-chart', ['20-day EMA', '50-day EMA', '200-day average', 'Bollinger upper', 'RSI (14)', 'MACD signal', 'Volume'], 'the text line under the candles');
      if (!(await page.locator('.detail-drawer #tv-attr-logo').count())) fail('the chart library\'s attribution is missing');
      await s9b4Snap(page, st, 'candles', '.detail-drawer [data-section="st-chart"]');
      await s9b4DrawerChecks(page, fail, 'candles');
      await s9b4Shut(page, fail);
    } },
  holding: { hash: 'research?stock=SAMPLE-A', reads: [...s9b4Opens('SAMPLE-A', 'NSE'), '/api/my-portfolio', '/api/my-portfolio'],
    flow: async (page, fail, st) => {   // read only on a press, once for each press
      if (!(await s9b4Ready(page, fail, 'before the press'))) return;
      await page.waitForTimeout(800);
      const reads = () => st.log.filter((l) => l.path === '/api/my-portfolio').length;
      if (reads() !== 0) fail(`the holding was read ${reads()} times before any press`);
      await s9b4Says(page, fail, 'st-holding', ['Your Groww holding (read-only)', 'Not read until you press.', 'A press can use one of Groww\'s daily logins.'], 'before the press');
      await s9b4Press(page, '[data-action="show-holding"]'); await page.waitForTimeout(500);
      if (reads() !== 1) fail(`one press read the holding ${reads()} times`);
      await s9b4Says(page, fail, 'st-holding', ['100', '₹11,000', 'Read my holding again'], 'after the press');
      await s9b4Show(page, '.detail-drawer [data-section="st-price"]');
      await s9b4Snap(page, st, 'holding');
      await s9b4DrawerChecks(page, fail, 'the holding');
      if (reads() !== 1) fail('moving through the drawer read the holding again');
      await s9b4Press(page, '[data-action="show-holding"]'); await page.waitForTimeout(500);
      if (reads() !== 2) fail(`the second press made it ${reads()} reads, not 2`);
      await s9b4Shut(page, fail);
    } },
  not_held: { hash: 'research?stock=SAMPLE-F', stock: 'stock_fund', reads: [...s9b4Opens('SAMPLE-F', 'NSE'), '/api/my-portfolio'],
    flow: async (page, fail) => {
      if (!(await s9b4Ready(page, fail, 'a stock that is not held'))) return;
      await s9b4Press(page, '[data-action="show-holding"]'); await page.waitForTimeout(400);
      await s9b4Says(page, fail, 'st-holding', ['You do not hold this in Groww.'], 'not held');
      await s9b4Shut(page, fail);
    } },
  practice: { view: 'practice', hash: 'research?account=practice&stock=SAMPLE-A', reads: s9b4Opens('SAMPLE-A', 'NSE'),
    flow: async (page, fail) => {   // the Practice view: the same market data, no Groww holding, and no market picker (its look-up takes NSE codes only)
      if (!(await s9b4Ready(page, fail, 'the Practice view'))) return;
      await s9b4Sections(page, fail, S9B4_FULL.filter((s) => s !== 'st-holding'), 'the Practice view');
      if (await page.locator('#page [data-market]').count()) fail('the look-up offers other markets in the Practice view');
      await s9b4DrawerChecks(page, fail, 'the Practice view');
      await s9b4Shut(page, fail);
    } },
  us: s9b4ForeignDef('SAMPLEUS.US', 'Sample US Company', ['United States', 'NYSE / Nasdaq', 'USD', '$212.40'], '$'),
  uk: s9b4ForeignDef('SAMPLEUK.L', 'Sample UK Company', ['United Kingdom', 'LSE', 'GBp (pence)'], null),
  jp: s9b4ForeignDef('SAMPLEJP.T', 'Sample Japan Company', ['Japan', 'TSE', 'JPY'], '\u00a5'),
  pick_lookup: { reads: ['/api/search?market=US&q=sampleus', '/api/lookup?ticker=SAMPLEUS.US'],
    flow: async (page, fail, st) => {   // the picker of the look-up: India on opening, US picked, a suggestion list of that market, then the card
      const at = '#page [data-market]';
      await s9b4OnePressed(page, fail, at, 'India', S9B4_MARKETS);
      await page.click(`${at}[data-market="US"]`); await s9b4OnePressed(page, fail, at, 'US', S9B4_MARKETS);
      await page.fill('#rs-q', 'sampleus');
      if (!(await s9bWait(page, fail, () => document.querySelectorAll('#page [role="option"]').length === 2, null, 'the two US suggestions'))) return;
      await s9b4Snap(page, st, 'pick_lookup', '#page [data-slot="rs-lookup"]');
      await page.click('#page [data-action="lookup"]');
      if (!(await s9bWait(page, fail, () => !!document.querySelector('.rs-stock-card'), null, 'the card of the US stock'))) return;
      await s9b4OnePressed(page, fail, at, 'US', S9B4_MARKETS);
      await s9b4Foreign(page, fail, '.rs-stock-card', 'the US card', '$');
      const g = await s9b4Read(page, '.rs-stock-card');
      s9b3Same(fail, 'the controls of the US card', g.controls.map((c) => c.words), ['Open stock page']);
      for (const w of ['United States', 'NYSE / Nasdaq', 'USD', 'View only']) if (!g.text.includes(w)) fail(`the US card does not say ${JSON.stringify(w)}`);
      await s9b4Snap(page, st, 'foreign_card', '#page [data-slot="rs-lookup"]');
      await s9bRest(page);
    } },
  pick_search: { page: 'overview', reads: [...S9B4_OVERVIEW_READS, '/api/search?q=sample', '/api/search?market=JP&q=sample', ...s9b4Opens('SAMPLEJP.T', null)], stand: true,
    flow: async (page, fail, st) => {   // the picker of the search dialog: India on every opening, Japan picked, the typed text searched there, then a share's one link
      const at = 'dialog.pal-dialog [data-market]';
      if (!(await s9b3Open(page, fail))) return;
      await s9b4OnePressed(page, fail, at, 'India', S9B4_MARKETS);
      if (!(await s9b3Type(page, fail, 'sample'))) return;
      await page.click(`${at}[data-market="JP"]`); await page.waitForTimeout(300);
      if (!(await s9bWait(page, fail, () => { const n = document.querySelectorAll('dialog.pal-dialog li[data-kind="share"]'); return n.length === 1 && /SAMPLEJP\.T/.test(n[0].textContent); }, null, 'the one share of Japan'))) return;
      await s9b4OnePressed(page, fail, at, 'Japan', S9B4_MARKETS);
      await s9b4Snap(page, st, 'pick_search');
      await s9b3DialogChecks(page, fail, 'Japan picked');
      await page.focus('#pal-input'); await page.keyboard.press('Enter');
      const g = await s9b3Dialog(page);
      s9b3Same(fail, 'the second step of a Japan share', g.step && [g.step.links, g.step.fine], [[['Open stock page', '#research?stock=SAMPLEJP.T', null]], S9B4_NOTE]);
      await s9b4Foreign(page, fail, 'dialog.pal-dialog [data-pal="two"]', 'the search step of a Japan share', null);
      await s9b4Snap(page, st, 'search_step');
      await s9b3DialogChecks(page, fail, 'the step of a Japan share');
      await s9b3Escape(page, fail, 'the step of a Japan share');
      if (await s9b3Open(page, fail)) { await s9b4OnePressed(page, fail, at, 'India', S9B4_MARKETS); await s9b3Escape(page, fail, 'India again on the next opening'); }
      await s9bRest(page);
    },
    after: async (page, st, width, fail) => {   // the link is followed: the page of the Japan stock opens, and only its own two reads are made
      await page.evaluate(() => { location.hash = '#research?stock=SAMPLEJP.T'; });
      if (await s9b4Ready(page, fail, 'the Japan stock from the search')) await s9b4Foreign(page, fail, '.detail-drawer', 'the Japan page from the search', '\u00a5', true);
    } },
  fan: { page: 'strategy', strategy: ['state_factor_noisy', 'paper_factor_noisy', 'bt'], reads: [],
    flow: async (page, fail, st) => {
      if (!(await s9b4OpenFold(page, 'luck-resample'))) { fail('the resampled ranges are not on the page'); return; }
      const mc = st.state.factor_backtest.validation.monte_carlo, months = mc.fan.p50.length - 1;
      const g = await page.evaluate(() => { const f = document.querySelector('[data-fold="luck-resample"] figure.fan'); if (!f) return null; const t = (s) => [...f.querySelectorAll(s)].map((e) => e.textContent.replace(/\s+/g, ' ').trim());
        return { bands: f.querySelectorAll('.fan-draw:first-child polygon').length, lines: f.querySelectorAll('.fan-draw:first-child polyline').length, key: t('.fan-key li'), rows: t('.fan-last tbody tr'), caption: t('.fan-last caption')[0], alts: [...f.querySelectorAll('svg[role="img"]')].map((s) => s.getAttribute('aria-label')), inline: f.querySelectorAll('[style]').length, bars: f.querySelectorAll('.fan-bar').length, small: [...f.querySelectorAll('svg text')].filter((x) => x.getBoundingClientRect().height < 9).length }; });
      if (!g) { fail('the fan is not drawn'); return; }
      if (g.bands < 2 || g.lines < 2 || g.bars < 1 || g.inline || g.alts.length !== 2 || g.alts.some((a) => !a)) fail(`the fan's drawing reads ${JSON.stringify(g)}`);
      if (g.key.length < 4 || g.rows.length < 5 || !g.caption.includes(`month ${months}`)) fail(`the fan's legend or its table of month ${months} is short: ${JSON.stringify([g.key, g.rows, g.caption])}`);
      if (g.small) fail(`${g.small} texts of the fan are drawn under 9 px tall`);
      await s9b4Snap(page, st, 'fan', '[data-fold="luck-resample"]');
      await s9bRest(page);
    } },
  no_fan: { page: 'strategy', strategy: ['state_factor_novalidation', 'paper_factor_novalidation', 'bt'], reads: [],
    flow: async (page, fail, st) => {   // an older result without the resampled months: no fan, no empty box in its place
      if (await page.locator('#page .fan, #page [class^="fan-"]').count()) fail('a result without a fan draws a part of one');
      const s = await page.evaluate(() => { const e = document.querySelector('[data-section="sg-validation"]'); return e ? [e.getAttribute('data-state'), e.textContent.trim().length > 40] : null; });
      s9b3Same(fail, 'the luck check of a result without a fan', s, ['ready', true]);
      await s9b4Snap(page, st, 'no_fan', '[data-section="sg-validation"]');
      await s9bRest(page);
    } },
  exports: { page: 'strategy', strategy: ['state_full', 'paper', 'tfull'], reads: [],
    flow: async (page, fail, st) => {
      const from = st.log.length;
      await s9b4Saved(page, fail, 'screen', `screen-${st.state.screen.universe}.json`, st.state.screen);
      await s9b4Snap(page, st, 'export_screen', '[data-section="sg-screen"]');
      const file = `backtest-${st.state.backtest.summary.investor.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}.json`;
      await s9b4Saved(page, fail, 'deals', file, st.state.backtest);
      await s9b4Snap(page, st, 'export_deals', '[data-section="sg-deals"]');
      if (st.log.length !== from) fail(`saving a file asked the engine something: ${JSON.stringify(st.log.slice(from).map((l) => l.key))}`);
      await s9bRest(page);
    },
    after: async (page, st, width, fail) => {   // Open in Screener: the same list with the Momentum leaders preset; a list of 150 stocks waits for its own button, so nothing is read
      await page.click('#page a.sg-open');
      if (!(await s9bWait(page, fail, () => document.getElementById('title').textContent === 'Screener' && !!document.querySelector('[data-action="load-list"]'), null, 'the Screener with the list waiting to be loaded'))) return;
      const at = await page.evaluate(() => [location.hash, [...document.querySelectorAll('[data-section="sc-presets"] [aria-pressed="true"]')].map((b) => b.textContent.replace(/\s+/g, ' ').trim())]);
      if (at[0] !== '#screener?p=momentum&u=NIFTYMIDCAP150' || !at[1].some((t) => /Momentum leaders/.test(t))) fail(`Open in Screener went to ${JSON.stringify(at)}`);
    } },
};

// ---- what every state's page must hold at the end (on top of the rules of every stage) ----------------------------------------------------------------------------------------------------------------
async function s9b4Checks(page, st, width, fail) {
  const d = st.def, g = await page.evaluate(() => ({ dialogs: document.querySelectorAll('dialog[open], .detail-drawer').length, text: document.body.innerText, local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  if (g.dialogs) fail('a dialog or the drawer is still open after the flow');
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Loading…/, /Paper trading only/]) if (bad.test(g.text)) fail(`the page text holds ${bad}`);
  if (g.local.some((k) => k !== 'liveSeen') || g.session.length || g.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify([g.local, g.session, g.cookie])}`);
  (await page.evaluate(tablesWithoutCue)).filter((t) => !/^Investor activity/.test(t)).forEach((t) => fail(`a table wider than its box has no scroll cue: ${t}`));   // (the Overview's own table has no cue on a phone: older than this part, named in the README)
  s9b3Same(fail, 'the pictures the flow reached', st.snapped.slice().sort(), Object.keys(h9b4Shots()).filter((n) => (S9B4_OWNER[n] || n) === st.name).sort());
  if (d.after) await d.after(page, st, width, fail);
  s9b4ReadsAre(st, fail, d.reads, 'in the whole state');
  const other = st.log.filter((l) => l.method !== 'GET'); if (other.length) fail(`a request that is not a GET: ${JSON.stringify(other.map((l) => l.method + ' ' + l.path))}`);
  S9B4_TALLY.pages += 1;
}
function s9b4Build(name, cov) {
  const d = S9B4_DEFS[name], practice = d.view === 'practice', page = d.page || 'research';
  const st = { name, def: d, stage9b4: true, practice, hash: d.hash || page, coverage: cov, timezone: H9_TZ, scale: 1, stopped: false, clock: HEALTH_NOW, allow: [], dropped: [], log: [], snapped: [], fx: FX('stock-page'), hold: null, shoot: () => false, dialog: false, practiceState: S9B_STATE().full };
  if (d.late) st.hold = Object.assign(r8Gate(), { key: d.late });
  st.answers = d.strategy ? strategyAnswers('live', d.strategy[0], d.strategy[1], d.strategy[2]) : page === 'overview' ? Object.assign(s9b4Answers(st), overviewAnswers('live')) : s9b4Answers(st);
  if (d.strategy) st.state = JSON.parse(JSON.stringify(FX(d.strategy[2] === 'bt' ? 'strategy-backtest' : 'strategy-tools')[d.strategy[0]]));
  st.handler = s9b4Handler(st);
  st.before = async (pg) => { await pg.addInitScript(s9b4CanvasWords); if (d.stand) await pg.addInitScript(s9b3StandIns, { voice: 'none', mic: 'quiet', words: '' }); };
  st.early = async (pg, fail) => { await d.flow(pg, fail, st); };
  return st;
}
async function runStage9b4(browser, base, problems, shots) {
  const only = process.env.STAGE9B4_ONLY ? process.env.STAGE9B4_ONLY.split(',') : null;
  s9b4Cov = h9Coverage(S9B4_COVERED);
  for (const name of Object.keys(S9B4_DEFS)) {
    if (only && !only.includes(name)) continue;
    for (const w of S9B4_ALL) { const st = s9b4Build(name, s9b4Cov); st.shots = shots; await checkOne(browser, base, S9B4_DEFS[name].page || 'research', S9B_SIZES[w], problems, shots, st); }
  }
  const rep = s9b4Cov.report();
  console.log(`Part 4 requests: ${S9B4_TALLY.pages} pages; ${S9B4_TALLY.gets} engine reads, every one a GET answered from fixtures; ${S9B4_TALLY.foreign} of them for a US, UK or Japan stock`);
  console.log(`Part 4 JS coverage: ${rep.line}`);
  if (rep.never.length) console.log(`functions of the part 4 files the run never called (information, not a failure): ${rep.never.length}: ${rep.never.slice(0, 40).join('; ')}`);
  if (!only) rep.missing.forEach((n) => problems.push(`no coverage was read for ${n} (it never loaded)`));
}

// ===================== Stage 9c (the Run buttons of the Strategy lab), the dedicated check: --stage9c ============================================================================================
// The four Run blocks in Chromium, with a small engine kept here: a list of running jobs and of ended ones, and the four results of strategy-tools.json. Every request is recorded:
//  - a GET is answered from the fixtures; a POST only to one of the four addresses, and only in a state that names it, with its exact body. Any other method, address or origin fails the run and is aborted;
//  - no state sends more than it names: a refusal, a run with no clear answer and a cancelled question are each checked for a second send;
//  - nothing here can reach a price source or a broker: the sample server serves the shell's own files and nothing else.
// The states of S9C_DEFS run at 1440, 1024, 768 and 390 px, with the generic rules of every stage (Tab, outlines, 44 px, contrast, no sideways scroll). Pictures go only to docs/design/rebuild/stage9c.
const QUALITY9C = 60;
const S9C_COVERED = ['/next/static/pages/strategy-run.js', '/next/static/pages/strategy-run-model.js', '/next/static/services/strategy-service.js'];
const S9C_ALL = [1440, 1024, 768, 390];
const H9C_SHOTS = { closed: [1440, 390], open: [1440, 1024, 768, 390], invalid: [1440, 390], confirm: [1440, 1024, 768, 390], running: [1440, 390], refused: [1440, 390], unknown: [1440, 390], finished: [1440, 390], failed: [1440, 390], accounts: [1440, 1024, 768, 390], backtest_lines: [1440, 390] };
const S9C_KIND = { '/api/screen': 'screen', '/api/factor-backtest': 'factor_backtest', '/api/signal-lab': 'signal_lab', '/api/backtest': 'backtest' };
const S9C_SLOT = { screen: 'sg-screen', factor_backtest: 'sg-factor', signal_lab: 'sg-signals', backtest: 'sg-deals' }, S9C_AT = Object.assign({ paper: 'sg-paper' }, S9C_SLOT);
const S9C_LAB = ['/api/signal-lab', { universe: 'NIFTY50', years: 5, horizons: '5,20,60' }], S9C_BT = ['/api/factor-backtest', { universe: 'NIFTY200', years: 5, top: 20 }];
const S9C_REFUSAL = '3 research tools are already running (at most 3 at once); try again when one finishes.';
const S9C_TALLY = { pages: 0, gets: 0, posts: 0 };
let s9cCov = null;
const s9cBlock = (kind) => `#page [data-run="${kind}"]`;
const s9cOpen = (page, kind) => page.click(`${s9cBlock(kind)} summary`);
const s9cNote = (page, kind) => page.evaluate((s) => { const e = document.querySelector(`${s} [data-run-note]`); return e && !e.hidden ? e.textContent : ''; }, s9cBlock(kind));
const s9cSays = (page, fail, kind, words) => s9bWait(page, fail, ([s, w]) => { const e = document.querySelector(`${s} [data-run-note]`); return !!e && !e.hidden && e.textContent.includes(w); }, [s9cBlock(kind), words], `"${words}"`);
const s9cOff = (page, kind) => page.evaluate((s) => document.querySelector(`${s} button[data-run-start]`).disabled, s9cBlock(kind));
async function s9cPress(page, fail, kind, yes) {
  await page.click(`${s9cBlock(kind)} button[data-run-start]`);
  if (!(await s9bWait(page, fail, () => !!document.querySelector('dialog[open] .dialog-confirm'), null, 'the question before a run'))) return;
  if (yes !== undefined) await page.click(`dialog[open] ${yes ? '.dialog-confirm' : '.dialog-cancel'}`);
}
async function s9cSnap(page, st, name, kind) {   // the tool's section, from its heading to a little under the Run block
  st.snapped.push(name);
  const width = page.viewportSize().width;
  if (!SHOTS || !H9C_SHOTS[name].includes(width)) return;
  const file = path.join(SHOTS_DIR9C, `run-${name.replace(/_/g, '-')}-${width}.jpg`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (name !== 'finished' && name !== 'failed') await dismissToasts(page);   // (those two show the toast)
  if (kind) await page.evaluate((s) => { const e = document.querySelector(s); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 90); }, `#page [data-section="${S9C_AT[kind]}"]`);
  await page.mouse.move(2, 2); await page.waitForTimeout(300);
  await page.screenshot({ path: file, type: 'jpeg', quality: QUALITY9C });
  st.shots.push(file);
}
const S9C_DEFS = {
  closed: { posts: [], flow: async (page, fail, st) => {
    const g = await page.evaluate(() => [...document.querySelectorAll('#page .sg-run')].map((e) => [e.getAttribute('data-run'), e.closest('[data-section]').getAttribute('data-section'), e.querySelector('details').open, e.querySelector('summary').textContent, e.closest('[data-section]').querySelector('h2').nextElementSibling.contains(e)]));
    s9b3Same(fail, 'the four closed blocks, each under its heading', g, [['factor_backtest', 'sg-factor', false, 'Run again', true], ['signal_lab', 'sg-signals', false, 'Run again', true], ['screen', 'sg-screen', false, 'Run again', true], ['backtest', 'sg-deals', false, 'Run again', true]]);
    await s9cSnap(page, st, 'closed', 'factor_backtest');
  } },
  first: { empty: true, posts: [], flow: async (page, fail) => {
    s9b3Same(fail, 'the summaries with no result yet', await page.evaluate(() => [...document.querySelectorAll('#page .sg-run summary')].map((e) => e.textContent)), ['Run it', 'Run it', 'Run it', 'Run it']);
    if (!(await page.textContent('#page')).includes('No factor screen has been run since the dashboard last started. Open “Run it” to start one.')) fail('an empty tool does not point to its own block');
  } },
  open: { posts: [], flow: async (page, fail, st) => {   // every control of the four blocks, reached and measured by the generic rules
    for (const k of Object.keys(S9C_SLOT)) await s9cOpen(page, k);
    await page.selectOption('#sg-run-backtest-who', 'other');
    if (!(await page.isVisible('#sg-run-backtest-other'))) fail('"Another name…" did not open its box');
    await s9cSnap(page, st, 'open', 'backtest');
  } },
  accounts: { six: true, posts: [], flow: async (page, fail, st) => {   // all six paper accounts started: one graph with a line for each, named in its legend and in its label
    const g = await page.evaluate(() => { const e = document.querySelector('[data-section="sg-paper"] [data-all-mount]'); return e && { names: [...e.querySelectorAll('.legend-item')].map((x) => x.textContent.trim()), label: (e.querySelector('.chart-box').getAttribute('aria-label') || ''), drawn: !!e.querySelector('canvas') }; });
    const titles = st.six.map((a) => a.title), kinds = ['solid', 'dashed', 'dotted', 'long dashed', 'wide dotted', 'thick'];
    s9b3Same(fail, 'the six named lines', g && g.names, titles.map((t, i) => `${t} (${kinds[i]} line)`));
    if (!g || !g.drawn || titles.some((t) => !g.label.includes(t))) fail('the graph of the six accounts is not drawn or does not name them all');
    await s9cSnap(page, st, 'accounts', 'paper');
  } },
  backtest_lines: { posts: [], flow: async (page, fail, st) => {
    const g = await page.evaluate(() => [...document.querySelectorAll('[data-section="sg-factor"] .legend-label')].map((x) => x.textContent));
    if (g.length !== 4) fail(`the portfolio backtest draws ${g.length} named lines, not the four the engine stores`);
    if (!/Not drawn, because the engine stores only the totals: NIFTY 50 price index/.test(await page.textContent('[data-section="sg-factor"]'))) fail('the portfolio without a line is not named');
    await s9cSnap(page, st, 'backtest_lines', 'factor_backtest');
  } },
  invalid: { posts: [], flow: async (page, fail, st) => {
    await s9cOpen(page, 'backtest'); await page.fill('#sg-run-backtest-days', '5'); await page.fill('#sg-run-backtest-horizons', '5 and 20'); await page.click(`${s9cBlock('backtest')} button[data-run-start]`);
    const g = await page.evaluate(() => [document.activeElement.id, !!document.querySelector('dialog[open]'), document.querySelector('#sg-run-backtest-days-note').textContent, document.querySelector('#sg-run-backtest-horizons-note').textContent]);
    s9b3Same(fail, 'a wrong choice', g, ['sg-run-backtest-days', false, 'Type a whole number from 30 to 1500.', 'Type up to five whole numbers from 1 to 250, with commas.']);
    await s9cSnap(page, st, 'invalid', 'backtest');
  } },
  confirm: { posts: [], dialog: true, flow: async (page, fail, st) => {
    await s9cOpen(page, 'factor_backtest'); await s9cPress(page, fail, 'factor_backtest');
    const t = await page.evaluate(() => document.querySelector('dialog[open]').innerText.replace(/\s+/g, ' '));
    for (const w of ['Run the portfolio backtest?', 'It places no order.', 'A replay cannot be created or stepped until it ends.', 'Each extra try makes a lucky result more likely.', 'Nifty 200', 'will be replaced']) if (!t.includes(w)) fail(`the question lacks "${w}": ${t.slice(0, 300)}`);
    await s9cSnap(page, st, 'confirm');
  } },
  cancelled: { posts: [], flow: async (page, fail) => {
    await s9cOpen(page, 'screen'); await s9cPress(page, fail, 'screen', false); await page.waitForTimeout(300);
    if (await s9cOff(page, 'screen')) fail('the button stayed off after Cancel');
    if (!(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-run-start') === 'screen'))) fail('the focus did not come back to the button after Cancel');
  } },
  running: { answer: 'start', posts: [S9C_LAB], flow: async (page, fail, st) => {
    await s9cOpen(page, 'signal_lab'); await s9cPress(page, fail, 'signal_lab', true); await s9cSays(page, fail, 'signal_lab', 'Started. The result appears here when it ends.');
    await s9bWait(page, fail, () => /a new run started 11:00 IST/.test(document.querySelector('[data-section="sg-signals"]').textContent), null, 'the progress line of the run');
    if (!(await s9cOff(page, 'signal_lab'))) fail('the button works while its run is going');
    await s9cSnap(page, st, 'running', 'signal_lab');
  } },
  others: { answer: 'start', posts: [['/api/screen', { universe: 'NIFTYMIDCAP150', top: 30, quality: true, value: false }], ['/api/backtest', { investor: 'Sample Investor Two', days: 90, horizons: '5,20', cost_bps: 35.5 }]], flow: async (page, fail) => {   // the other two tools, with every choice changed, both going at once
    await s9cOpen(page, 'screen'); await page.selectOption('#sg-run-screen-universe', 'NIFTYMIDCAP150'); await page.fill('#sg-run-screen-top', '30'); await page.check('#sg-run-screen-quality'); await s9cPress(page, fail, 'screen', true); await s9cSays(page, fail, 'screen', 'Started.');
    await s9cOpen(page, 'backtest'); await page.selectOption('#sg-run-backtest-who', 'Sample Investor Two'); await page.fill('#sg-run-backtest-days', '90'); await page.fill('#sg-run-backtest-horizons', '20, 5'); await page.fill('#sg-run-backtest-cost-bps', '35.5');
    await s9cPress(page, fail, 'backtest', true); await s9cSays(page, fail, 'backtest', 'Started.');
    if (!(await s9cOff(page, 'screen')) || !(await s9cOff(page, 'backtest')) || (await s9cOff(page, 'signal_lab'))) fail('the buttons do not follow the two runs that are going');
    s9b3Same(fail, 'the choices kept while the sections were drawn again', await page.evaluate(() => [document.querySelector('#sg-run-screen-top').value, document.querySelector('#sg-run-screen-quality').checked, document.querySelector('#sg-run-backtest-days').value]), ['30', true, '90']);
  } },
  halted: { answer: 'start', halted: true, posts: [S9C_LAB], flow: async (page, fail) => {   // all trading is stopped: a research run places no order, so it stays allowed (the engine's own rule)
    if (!/stopped/i.test(await page.textContent('#mode'))) fail('the header does not say that trading is stopped');
    await s9cOpen(page, 'signal_lab'); await s9cPress(page, fail, 'signal_lab', true); await s9cSays(page, fail, 'signal_lab', 'Started.');
  } },
  refused: { answer: 'refuse', posts: [S9C_BT], flow: async (page, fail, st) => {
    await s9cOpen(page, 'factor_backtest'); await s9cPress(page, fail, 'factor_backtest', true); await s9cSays(page, fail, 'factor_backtest', `Not started. ${S9C_REFUSAL}`);
    if (await s9cOff(page, 'factor_backtest')) fail('the button stayed off after a refusal');
    await s9cSnap(page, st, 'refused', 'factor_backtest');
  } },
  unknown: { answer: 'drop', posts: [S9C_BT], flow: async (page, fail, st) => {
    await s9cOpen(page, 'factor_backtest'); await s9cPress(page, fail, 'factor_backtest', true); await s9cSays(page, fail, 'factor_backtest', 'No run of this tool is in progress now. Check the time of the result before you run it again.');
    await s9cSnap(page, st, 'unknown', 'factor_backtest');
  } },
  finished: { answer: 'start', posts: [S9C_LAB], flow: async (page, fail, st) => s9cEnds(page, fail, st, 'finished', true, 'Signal lab: finished. The new result is on the page.') },
  failed: { answer: 'start', posts: [S9C_LAB], flow: async (page, fail, st) => s9cEnds(page, fail, st, 'failed', false, 'Signal lab: the run failed. RuntimeError: the price source did not answer (invented)') },
};
async function s9cEnds(page, fail, st, name, ok, words) {   // a run that ends while the page is open: found by the page's own 10-second read
  await s9cOpen(page, 'signal_lab'); await page.selectOption('#sg-run-signal-lab-universe', 'NIFTY50'); await s9cPress(page, fail, 'signal_lab', true); await s9cSays(page, fail, 'signal_lab', 'Started.');
  const later = '2026-12-15T05:33:00Z', job = st.state.running_jobs.pop(), end = Object.assign({}, job, { finished_at: '2026-12-15T05:32:50+00:00', ok, message: ok ? 'sample' : 'RuntimeError: the price source did not answer (invented)' });
  st.state.jobs = [end]; if (ok) st.state.signal_lab.at = end.finished_at;
  await page.clock.setFixedTime(new Date(later));
  const came = await page.waitForFunction(([s, w]) => { const e = document.querySelector(`${s} [data-run-note]`); return e && e.textContent.includes(w); }, [s9cBlock('signal_lab'), words], { timeout: 14000 }).then(() => true, () => false);
  if (!came) fail(`"${words}" never came: ${await s9cNote(page, 'signal_lab')}`);
  if ((await page.locator('.toast-region .toast').count()) !== 1) fail('the end of a run is not told by exactly one toast');
  if (await s9cOff(page, 'signal_lab')) fail('the button stayed off after the run ended');
  if (ok && !/run at 11:02 IST/.test(await page.textContent('[data-section="sg-signals"]'))) fail('the new result is not on the page');
  await s9cSnap(page, st, name, 'signal_lab'); await dismissToasts(page);
}
function s9cHandler(st) {
  return (origin, fail) => async (route) => {
    const r = route.request(), u = new URL(r.url()), p = u.pathname, m = r.method(), json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.origin !== origin) { fail(`blocked request to another host ${m} ${r.url()}`); return route.abort(); }
    if (m === 'POST') {
      const kind = S9C_KIND[p]; let body = null; try { body = JSON.parse(r.postData()); } catch (e) { /* stays null */ }
      st.posts.push([p, body]); S9C_TALLY.posts += 1;
      if (!kind || u.search || !st.def.answer) { fail(`blocked POST ${p}: this state sends nothing there`); return route.abort(); }
      if (st.def.answer === 'drop') return route.abort();
      const job = { id: 7 + st.state.jobs.length, kind, started_at: '2026-12-15T05:30:00+00:00', finished_at: null, ok: null, message: '', result: null };
      if (st.def.answer === 'refuse') return json(202, Object.assign(job, { ok: false, finished_at: job.started_at, message: S9C_REFUSAL }));
      st.state.running_jobs.push(Object.assign({ label: 'The run' }, job)); st.state.jobs.push(job);
      return json(202, job);
    }
    if (m !== 'GET') { fail(`blocked ${m} ${p}`); return route.abort(); }
    if (!p.startsWith('/api/')) { if (!shellFile(p, u.search)) fail(`a request that is not one of the shell's files: GET ${p}${u.search}`); return route.continue(); }
    S9C_TALLY.gets += 1;
    const a = p === '/api/state' ? st.state : st.answers[p], v = typeof a === 'function' ? a(u) : a;
    if (v === undefined) { fail(`no fixture for GET ${p}${u.search}`); return json(404, { error: 'no fixture' }); }
    return json(200, v);
  };
}
async function s9cChecks(page, st, width, fail) {
  const more = page.locator('#nav-more'), folded = await more.isVisible();   // on a phone the last four pages wait behind More
  if (folded !== (width < 700)) fail(`More is ${folded ? 'drawn' : 'missing'} at ${width} px`);
  const top = await page.evaluate(() => document.querySelector('#nav').getBoundingClientRect().top);
  const press = folded && !st.def.dialog;   // an open dialog covers the bar
  if (press) await more.click();
  const bar = await page.evaluate((top) => {   // the bar of pages: all eight inside the window and readable, and at the end of the page nothing is left behind it
    window.scrollTo(0, document.documentElement.scrollHeight);
    const links = [...document.querySelectorAll('#nav a')], w = document.documentElement.clientWidth, h = window.innerHeight;
    return { names: links.map((a) => a.querySelector('.nav-label').textContent), out: links.filter((a) => { const b = a.getBoundingClientRect(), t = a.querySelector('.nav-label'); return b.left < 0 || b.right > w || b.top < 0 || b.bottom > h || t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().height > 20; }).length, behind: document.querySelector('#page').getBoundingClientRect().bottom > top };
  }, top);
  if (press) { await page.keyboard.press('Escape'); if (await page.evaluate(() => document.querySelector('#nav').hasAttribute('data-open') || document.activeElement.id !== 'nav-more')) fail('Escape does not close More and give it the focus back'); }
  s9b3Same(fail, 'the pages of the bar', bar.names, ['Overview', 'Portfolio', 'Deals', 'Research', 'Strategy', 'Replay', 'Screener', 'Health']);
  if (bar.out) fail(`${bar.out} page(s) of the bar are cut, wrapped or outside the window`);
  if (bar.behind) fail('the end of the page stays behind the bar');
  const g = await page.evaluate(() => ({ text: document.body.innerText, local: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie }));
  for (const bad of [/\bNaN\b/, /\bundefined\b/, /\bnull\b/, /\[object/, /Loading…/, /Paper trading only/, /current dashboard/, /Place (REAL |practice )?order/i, /Buy now/i]) if (bad.test(g.text)) fail(`the page text holds ${bad}`);
  if (g.local.some((k) => k !== 'liveSeen') || g.session.length || g.cookie) fail(`something other than the last-visit marker is in browser storage: ${JSON.stringify([g.local, g.session, g.cookie])}`);
  s9b3Same(fail, 'the pictures the flow reached', st.snapped, H9C_SHOTS[st.name] ? [st.name] : []);
  s9b3Same(fail, 'what the whole state sent, address and body', st.posts, st.def.posts);
  S9C_TALLY.pages += 1;
}
function s9cBuild(name) {
  const def = S9C_DEFS[name], state = JSON.parse(JSON.stringify(FX('strategy-tools').state_full));
  Object.assign(state, { running_jobs: [], jobs: [] }); state.settings.investors = ['Sample Investor One', 'Sample Investor Two'];
  if (def.halted) state.halt = JSON.parse(JSON.stringify(FX('deals-approvals').state_halted.halt));
  if (def.empty) for (const k of Object.keys(S9C_SLOT)) state[k] = null;
  const st = { name, def, stage9c: true, state, stopped: def.halted === true, posts: [], snapped: [], hash: 'strategy', coverage: s9cCov, timezone: H9_TZ, scale: 1, clock: HEALTH_NOW, allow: [], dropped: def.answer === 'drop' ? def.posts.map((x) => x[0]) : [], dialog: def.dialog === true, shoot: () => false };
  st.answers = strategyAnswers('live', 'state_full', 'paper', 'tfull');
  if (def.six) {   // the fixture has two started accounts; the other four take the first one's days with invented values of their own
    const paper = JSON.parse(JSON.stringify(FX('strategy-accounts').paper)), a = paper.accounts;
    a.forEach((x, i) => { if (!x.started) a[i] = Object.assign({}, JSON.parse(JSON.stringify(a[0])), { key: x.key, title: x.title, about: x.about, history: a[0].history.map((p, n) => ({ date: p.date, bench: p.bench, equity: Math.round(80000 + (p.equity - 80000) * [0, 0, 0.7, 1.3, -0.4, 0.15][i] + ((n * 37 + i * 211) % 900)) })) }); a[i].value = a[i].history[a[i].history.length - 1].equity; if (i > 1) { a[i].strategy_return = a[i].value / 80000 - 1; a[i].gap = a[i].strategy_return - a[i].benchmark_return; } });
    st.six = a; st.answers['/api/paper-accounts'] = paper;
  }
  st.handler = s9cHandler(st);
  st.early = async (page, fail) => { await def.flow(page, fail, st); if (!def.dialog) await s9bRest(page); };
  return st;
}
async function runStage9c(browser, base, problems, shots) {
  const only = process.env.STAGE9C_ONLY ? process.env.STAGE9C_ONLY.split(',') : null;
  s9cCov = h9Coverage(S9C_COVERED);
  for (const name of Object.keys(S9C_DEFS)) {
    if (only && !only.includes(name)) continue;
    for (const w of S9C_ALL) { const st = s9cBuild(name); st.shots = shots; await checkOne(browser, base, 'strategy', S9B_SIZES[w], problems, shots, st); }
  }
  const rep = s9cCov.report();
  console.log(`Stage 9c requests: ${S9C_TALLY.pages} pages; ${S9C_TALLY.gets} engine reads and ${S9C_TALLY.posts} sends, every one answered here`);
  console.log(`Stage 9c JS coverage: ${rep.line}`);
  if (rep.never.length) console.log(`functions of the stage 9c files the run never called (information, not a failure): ${rep.never.length}: ${rep.never.slice(0, 40).join('; ')}`);
  if (!only) rep.missing.forEach((n) => problems.push(`no coverage was read for ${n} (it never loaded)`));
}

async function main() {
  const plan = shotsPlan(process.argv.slice(2), process.env), dir = plan.dir;
  if (STAGE7) SHOTS_DIR7 = dir;
  if (STAGE8) SHOTS_DIR8 = dir;
  if (STAGE8B) SHOTS_DIR8B = dir;
  if (STAGE9) SHOTS_DIR9 = dir;
  if (STAGE9S) SHOTS_DIR9S = dir;
  if (STAGE9B) SHOTS_DIR9B = dir;
  if (STAGE9B2) SHOTS_DIR9B2 = dir;
  if (STAGE9B3) SHOTS_DIR9B3 = dir;
  if (STAGE9B4) SHOTS_DIR9B4 = dir;
  if (STAGE9C) SHOTS_DIR9C = dir;
  if (SHOTS) clearShots(dir, plan.pattern);   // only this stage's own pictures directly in its folder (stage 7: strategy-*.jpg)
  const sample = ARG_BASE ? null : await startSample();
  ownSample = sample !== null;
  const base = (ARG_BASE || sample.base).replace(/\/$/, '');
  const problems = [], shots = [];
  let browser;
  try {
    browser = await require('playwright').chromium.launch();
    watchPolicy(browser);
    if (STAGE5) await runStage5(browser, base, problems, shots);
    else if (STAGE7) await runStage7(browser, base, problems, shots);
    else if (STAGE8) await runStage8(browser, base, problems, shots);
    else if (STAGE8B) await runStage8b(browser, base, problems, shots);
    else if (STAGE9) await runStage9(browser, base, problems, shots);
    else if (STAGE9S) await runStage9s(browser, base, problems, shots);
    else if (STAGE9B) await runStage9b(browser, base, problems, shots);
    else if (STAGE9B2) await runStage9b2(browser, base, problems, shots);
    else if (STAGE9B3) await runStage9b3(browser, base, problems, shots);
    else if (STAGE9B4) await runStage9b4(browser, base, problems, shots);
    else if (STAGE9C) await runStage9c(browser, base, problems, shots);
    else if (STAGE6) { await runStage6(browser, base, problems, shots); await runResearch6(browser, base, problems, shots); }
    else if (process.env.SCREENER_ONLY) await runScreener8b(browser, base, problems, shots);   // (while working on the Screener's states: only those)
    else {
      for (const size of SIZES) for (const id of PAGES) await checkOne(browser, base, id, size, problems, shots);
      await checkBigFigures(browser, base, problems);
      await checkPortfolioStopColumn(browser, base, problems);
      await checkPortfolioBigFigures(browser, base, problems);
      await runReplay8(browser, base, problems, shots);
      await runScreener8b(browser, base, problems, shots);
      await runHealth9(browser, base, problems, shots);
    }
  } finally {
    if (browser) await browser.close();
    if (sample) await sample.stop();
  }
  const total = shots.reduce((n, f) => n + fs.statSync(f).size, 0);
  console.log(`expected answers (GET /api/approvals is 403 on the sample this tool started, read as approvals off): ${expected.length}`);
  const written7 = SHOTS && STAGE7 ? fs.readdirSync(dir).filter((f) => /^strategy-.*\.jpg$/.test(f)) : [];
  const written8 = SHOTS && STAGE8 ? fs.readdirSync(dir).filter((f) => STAGE8_FILES.test(f)) : [];
  const written8b = SHOTS && STAGE8B ? fs.readdirSync(dir).filter((f) => STAGE8B_FILES.test(f)) : [];
  const written9s = SHOTS && STAGE9S ? fs.readdirSync(dir).filter((f) => STAGE9S_FILES.test(f)) : [];
  const written9b = SHOTS && STAGE9B ? fs.readdirSync(dir).filter((f) => STAGE9B_FILES.test(f)) : [];
  const written9 = SHOTS && STAGE9 ? fs.readdirSync(dir).filter((f) => STAGE9_FILES.test(f)) : [];
  const total8 = written8.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  const total7 = written7.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  const written9b2 = SHOTS && STAGE9B2 ? fs.readdirSync(dir).filter((f) => STAGE9B2_FILES.test(f)) : [];
  const written9b3 = SHOTS && STAGE9B3 ? fs.readdirSync(dir).filter((f) => STAGE9B3_FILES.test(f)) : [];
  const written9b4 = SHOTS && STAGE9B4 ? fs.readdirSync(dir).filter((f) => STAGE9B4_FILES.test(f)) : [];
  const written9c = SHOTS && STAGE9C ? fs.readdirSync(dir).filter((f) => STAGE9C_FILES.test(f)) : [];
  console.log(SHOTS ? (STAGE9C ? `${written9c.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE9B4 ? `${written9b4.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE9B3 ? `${written9b3.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE9B2 ? `${written9b2.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE9B ? `${written9b.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE9S ? `${written9s.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE9 ? `${written9.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE8B ? `${written8b.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE8 ? `${written8.length} screenshots, ${(total8 / 1024 / 1024).toFixed(2)} MB, in ${dir}` : STAGE7 ? `${written7.length} screenshots, ${(total7 / 1024 / 1024).toFixed(2)} MB, in ${dir}` : `${shots.length} screenshots, ${(total / 1024 / 1024).toFixed(2)} MB, in ${dir}`) : 'screenshots not written (run with --shots)');
  if (SHOTS && STAGE7) { if (written7.length !== 4 + SHOT_STATES7.length) problems.push(`expected ${4 + SHOT_STATES7.length} stage 7 screenshots, wrote ${written7.length}`); if (total7 > 7 * 1024 * 1024) problems.push(`screenshots total ${(total7 / 1024 / 1024).toFixed(2)} MB, over the 7 MB limit`); }
  if (SHOTS && STAGE8) { const only8 = process.env.STAGE8_ONLY ? process.env.STAGE8_ONLY.split(',') : null, want8 = r8Defs().filter((d) => !only8 || only8.includes(d.name)).reduce((n, d) => n + d.shotWidths.length, 0); if (written8.length !== want8) problems.push(`expected ${want8} stage 8 screenshots, wrote ${written8.length}`); if (total8 > 6 * 1024 * 1024) problems.push(`screenshots total ${(total8 / 1024 / 1024).toFixed(2)} MB, over the 6 MB limit`); }
  if (SHOTS && STAGE8B) { const only8b = process.env.STAGE8B_ONLY ? process.env.STAGE8B_ONLY.split(',') : null, want8b = sc8bDefs().filter((d) => !only8b || only8b.includes(d.name)).reduce((n, d) => n + d.shotWidths.length, 0); if (written8b.length !== want8b) problems.push(`expected ${want8b} stage 8b screenshots, wrote ${written8b.length}`); if (total > 6 * 1024 * 1024) problems.push(`screenshots total ${(total / 1024 / 1024).toFixed(2)} MB, over the 6 MB limit`); }
  if (SHOTS && STAGE9) {
    const only9 = process.env.STAGE9_ONLY ? process.env.STAGE9_ONLY.split(',') : null;
    const want9 = Object.entries(H9_SHOTS).filter(([n]) => !only9 || only9.includes(n)).reduce((n, [, w]) => n + w.length, 0) + (!only9 || only9.includes('flows') ? H9_FLOW_SHOTS.length : 0);
    if (written9.length !== want9) problems.push(`expected ${want9} stage 9 screenshots, wrote ${written9.length}`);
  }
  if (SHOTS && STAGE9S) {
    const only9s = process.env.STAGE9S_ONLY ? process.env.STAGE9S_ONLY.split(',') : null;
    const want9s = Object.entries(H9S_SHOTS).filter(([n]) => !only9s || only9s.includes(n)).reduce((n, [, w]) => n + w.length, 0) + (!only9s || only9s.includes('flows') ? Object.values(H9S_DIALOG_SHOTS).reduce((n, w) => n + w.length, 0) : 0);
    if (written9s.length !== want9s) problems.push(`expected ${want9s} stage 9s screenshots, wrote ${written9s.length}`);
  }
  if (SHOTS && STAGE9B) {
    const only9b = process.env.STAGE9B_ONLY ? process.env.STAGE9B_ONLY.split(',') : null;
    const want9b = Object.entries(Object.assign({}, H9B_SHOTS, H9B_DIALOG_SHOTS)).filter(([n]) => !only9b || only9b.includes(n)).reduce((n, [, w]) => n + w.length, 0);
    if (written9b.length !== want9b) problems.push(`expected ${want9b} stage 9b screenshots, wrote ${written9b.length}`);
  }
  if (SHOTS && STAGE9B2) {
    const only9b2 = process.env.STAGE9B2_ONLY ? process.env.STAGE9B2_ONLY.split(',') : null;
    const want9b2 = s9b2Pictures(only9b2).reduce((n, [, w]) => n + w.length, 0);
    if (written9b2.length !== want9b2) problems.push(`expected ${want9b2} stage 9b part 2 screenshots, wrote ${written9b2.length}`);
  }
  if (SHOTS && STAGE9B3) {
    const only9b3 = process.env.STAGE9B3_ONLY ? process.env.STAGE9B3_ONLY.split(',') : null;
    const want9b3 = s9b3Pictures(only9b3).reduce((n, [, w]) => n + w.length, 0);
    if (written9b3.length !== want9b3) problems.push(`expected ${want9b3} stage 9b part 3 screenshots, wrote ${written9b3.length}`);
  }
  if (SHOTS && STAGE9B4) {
    const only9b4 = process.env.STAGE9B4_ONLY ? process.env.STAGE9B4_ONLY.split(',') : null;
    const want9b4 = s9b4Pictures(only9b4).reduce((n, [, w]) => n + w.length, 0);
    if (written9b4.length !== want9b4) problems.push(`expected ${want9b4} stage 9b part 4 screenshots, wrote ${written9b4.length}`);
  }
  if (SHOTS && STAGE9C) {
    const only9c = process.env.STAGE9C_ONLY ? process.env.STAGE9C_ONLY.split(',') : null;
    const want9c = Object.entries(H9C_SHOTS).filter(([n]) => !only9c || only9c.includes(n)).reduce((n, [, w]) => n + w.length, 0);
    if (written9c.length !== want9c) problems.push(`expected ${want9c} stage 9c screenshots, wrote ${written9c.length}`);
  }
  const wantShots = STAGE6 ? 26 : STAGE5 ? 2 * 3 * SIZES.length + 6 : PAGES.length * SIZES.length;   // stage 5: live, saved and not linked at three widths per page, plus six more states at 1440
  if (SHOTS && !STAGE7 && !STAGE8 && !STAGE8B && !STAGE9 && !STAGE9S && !STAGE9B && !STAGE9B2 && !STAGE9B3 && !STAGE9B4 && !STAGE9C && shots.length !== wantShots) problems.push(`expected ${wantShots} screenshots, wrote ${shots.length}`);
  const limitMb = STAGE8 || STAGE8B || STAGE9 || STAGE9S || STAGE9B || STAGE9B2 || STAGE9B3 || STAGE9B4 || STAGE9C ? 6 : STAGE6 ? 6.5 : STAGE5 ? 6 : 4;   // stage 5 writes 23 pictures, the long Portfolio page is about 0.3 MB each
  if (SHOTS && total > limitMb * 1024 * 1024) problems.push(`screenshots total ${(total / 1024 / 1024).toFixed(2)} MB, over the ${limitMb} MB limit`);
  CSP_HITS.forEach((h) => problems.push(`Content-Security-Policy violation: ${h}`));
  console.log(`Content-Security-Policy: ${CSP_HITS.length} violation(s) in ${cspPages} page(s)`);
  if (problems.length) {
    console.error(`FAILED: ${problems.length} problem(s)\n` + problems.join('\n'));
    process.exit(1);
  }
  const end = finish(process.env, problems);
  console.log(end.text);
  if (end.code !== 0) process.exit(end.code);
}
// The last line of a run that found no problem. The normal OK line says the whole plain check passed, so it is printed only when nothing narrowed the run: each switch below (ways to run some
// states alone while working on them) prints a loud PARTIAL RUN line instead and exits with 3, so nothing that reads the exit code or the last line takes it for the real result.
// Every *_ONLY switch this file reads must be listed here (a test reads the file and fails on one that is not).
const OK_LINE = 'OK: no sideways scroll, no console errors, every control reachable by Tab with a visible outline, contrast at least 4.5:1, no request other than a same-origin GET';
const PARTIAL_SWITCHES = { SCREENER_ONLY: 'Screener states', STAGE8_ONLY: 'Replay (stage 8) states', STAGE8B_ONLY: 'Screener (stage 8b) states', STAGE9_ONLY: 'System health (stage 9) states', STAGE9S_ONLY: 'Settings (stage 9s) states', STAGE9B_ONLY: 'practice side (stage 9b) states', STAGE9B2_ONLY: 'stage 9b part 2 states', STAGE9B3_ONLY: 'stage 9b part 3 states', STAGE9B4_ONLY: 'stage 9b part 4 states', STAGE9C_ONLY: 'stage 9c states' };
function finish(env, problems) {
  if (problems && problems.length) return { code: 1, text: `FAILED: ${problems.length} problem(s)` };
  const narrowed = Object.keys(PARTIAL_SWITCHES).filter((k) => env[k]);
  if (narrowed.length) return { code: 3, text: `PARTIAL RUN: only the ${PARTIAL_SWITCHES[narrowed[0]]} ${env[narrowed[0]]} were checked because ${narrowed.join(' and ')} ${narrowed.length > 1 ? 'are' : 'is'} set. This is NOT the full check and NOT a pass: run node tools/next_check.js with ${narrowed.join(' and ')} unset.` };
  return { code: 0, text: OK_LINE };
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
else module.exports = { finish, ratingProblems, csvCells, shotsPlan, clearShots, STAGE7_FILES, STAGE8_FILES, STAGE8B_FILES, OUT, OUT5, OUT6, OUT7, OUT8, OUT8B, OUT9, OUT9S, OUT9B, OUT9B2, OUT9B3, OUT9B4, OUT9C, STAGE9_FILES, STAGE9S_FILES, STAGE9B_FILES, STAGE9B2_FILES, STAGE9B3_FILES, STAGE9B4_FILES, STAGE9C_FILES };
