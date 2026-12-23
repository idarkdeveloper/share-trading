// Driven by tools/old_page_health_check.py (it starts the real handler with fakes). Usage: node old_page_health_check.js BASE STATE_DIR [SHOTS_DIR]
// Drives the OLD dashboard page in a real browser over every health state the engine can now report. One line per check, exit 1 on a failure.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const [base, stateDir, shots] = process.argv.slice(2);
const F = (n) => path.join(stateDir, n);
let failed = 0;
const check = (name, cond, extra) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); if (!cond) failed++; };
const iso = (d) => { const p = (n) => String(n).padStart(2, '0'); const o = 330; const t = new Date(d.getTime() + o * 60000); return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}+05:30`; };
const rm = (n) => fs.rmSync(F(n), { recursive: true, force: true });
const step = (n, ok = true, skipped = false) => ({ name: n, ok, ms: 1, detail: 'detail <b>x</b>', ...(skipped ? { skipped: true } : {}) });
const result = (steps, ok) => JSON.stringify({ at: iso(new Date()), last_trading_day: '2026-10-09', ok, steps });
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  const load = async () => { await page.goto(base + '/', { waitUntil: 'load' }); await page.waitForTimeout(2500); await page.click('#wst-health'); await page.waitForTimeout(800); };
  const NAMES = { 'Watch service': 'Watch service and heartbeat', 'Pre-market check': 'Pre-market check (canary)' };
  const row = (name) => page.locator('#hl-list li').filter({ has: page.locator('.hl-name', { hasText: new RegExp('^' + (NAMES[name] || name).replace(/[()/.]/g, '\\$&') + '$') }) }).first();
  const pill = async (name) => { const el = row(name).locator('.pill'); return { cls: await el.getAttribute('class'), text: (await el.textContent()).trim() }; };
  const text = (sel) => page.textContent(sel).then((s) => (s || '').trim());
  const api = async (p) => page.evaluate(async (u) => (await fetch(u)).json(), p);

  // The engine's own count and words, shown as sent: the tab badge, the summary line, the "What needs you today" chip, the header chip.
  const engineWords = async (label) => {
    const h = await api('/api/health'), f = await api('/api/freshness'), n = h.needs_you, ws = f.watch_status;
    const badgeHidden = await page.isHidden('#ws-health-count'), badge = await text('#ws-health-count'), sub = await text('#hl-sub'), chips = await text('#needs-chips');
    check(label + ': the tab badge shows the engine\'s needs_you (' + n + ')', n === 0 ? badgeHidden : (!badgeHidden && badge === String(n)), { n, badge, badgeHidden });
    check(label + ': the Health summary line starts with the engine\'s count', sub.startsWith(n + ' need' + (n === 1 ? 's' : '') + ' you'), sub);
    check(label + ': "What needs you today" ' + (n ? 'lists them' : 'is clear only when the engine counts none'), n ? (new RegExp('^' + n + ' data sources? needs? you').test(chips.replace(/\s+/g, ' ').replace(/^(\d+)\s*/, '$1 ')) || chips.includes(n + ' data source')) && !/Nothing needs you right now/.test(chips) : /Nothing needs you right now/.test(chips) || /data source/.test(chips) === false, { n, chips });
    const chipText = await text('#fresh-text'), cls = await page.getAttribute('#freshness', 'class');
    check(label + ': the header chip says the engine\'s sentence for the watch (' + ws.status + ')', chipText.startsWith(ws.text), { chipText, ws });
    const want = { ok: ws.status === 'ok' ? (f.market_open ? 'ok' : 'idle') : '', late: 'warn', failing: 'bad', unknown: 'warn', unreadable: 'bad' }[ws.status];
    check(label + ': ...in the colour of that status', new RegExp('\\b' + want + '\\b').test(cls), { cls, status: ws.status });
    return { h, f };
  };

  // ---------- 1. nothing on disk: the watch service is "unknown", the pre-market check is "not run yet"
  await load();
  let p = await pill('Watch service');
  check('no heartbeat file: the Health row says unknown, in the warn colour', p.text === 'unknown' && /\bpill mini warn\b/.test(p.cls), p);
  check('...and the row says what is not known', /No heartbeat from the watch service on this machine/.test(await row('Watch service').textContent()));
  check('the pre-market row says "not run yet" only because there is no file', /not run yet/.test(await row('Pre-market check').textContent()));
  check('the integration chip says not run yet', (await text('#integ-text')) === 'Integration: not run yet');
  check('the integration note says "Not run yet" (no file)', (await text('#integ-note')) === 'Not run yet');
  let h = await api('/api/health');
  check('/api/health: unknown counted, needs_you is the engine figure', h.counts.unknown === h.sources.filter((r) => r.status === 'unknown').length && h.sources.some((r) => r.id === 'watch' && r.status === 'unknown') && h.needs_you === h.counts.failing + h.counts.unreadable + h.counts.unknown + h.counts.late, h.counts);
  let f = await api('/api/freshness');
  check('/api/freshness: the watch status is unknown and needs the owner', f.watch_status.status === 'unknown' && f.watch_status.needs_you === true && f.watch.level === 'unseen', f.watch_status);
  check('the header freshness chip still renders a sentence', (await text('#fresh-text')).length > 3, await text('#fresh-text'));
  check('the unknown watch is counted: the badge is shown and the page does not say "Nothing needs you right now"', !(await page.isHidden('#ws-health-count')) && !/Nothing needs you right now/.test(await text('#needs-chips')), await text('#needs-chips'));
  await engineWords('no heartbeat');
  await shot('1-nothing-on-disk');

  // ---------- 2. unreadable files of every kind
  fs.writeFileSync(F('watch_alive.json'), Buffer.from([0xff, 0xfe]));
  fs.writeFileSync(F('integration_check.json'), '{');
  fs.writeFileSync(F('source_runs.json'), '[]');
  fs.writeFileSync(F('groww_logins.jsonl'), Buffer.from([0xff, 0xfe, 0xfd]));
  fs.writeFileSync(F('flows.json'), '');
  fs.mkdirSync(F('price_bands.json'), { recursive: true });
  await load();
  for (const [name, file] of [['Watch service', 'watch_alive.json'], ['Pre-market check', 'integration_check.json'], ['NSE bulk and block deals', 'source_runs.json'], ['FII/DII flows', 'flows.json'], ['NSE price bands', 'price_bands.json']]) {
    p = await pill(name);
    check(name + ': file unreadable in the bad colour', p.text === 'file unreadable' && /\bpill mini bad\b/.test(p.cls), p);
    check('...and it names the file, not its content', (await row(name).textContent()).includes(file + ' could not be read'));
  }
  check('the integration chip is red and says the result file is unreadable', (await text('#integ-text')) === 'Integration: result file unreadable' && /\bbad\b/.test(await page.getAttribute('#integ-chip', 'class')));
  check('the integration note is not "Not run yet"', (await text('#integ-note')) === 'Result file unreadable', await text('#integ-note'));
  check('the Groww login panel still draws with an unreadable log', (await text('#gl-body')).length > 20 && /sent/.test(await text('#gl-body')), await text('#gl-body'));
  const order = await page.$$eval('#hl-list > li', (els) => els.map((e) => e.className.replace('hl-item hl-', '')));
  const rank = { failing: 0, unreadable: 1, unknown: 2, late: 3, ok: 4, off: 5 };
  check('rows are listed failing, unreadable, unknown, late, ok, not configured', order.every((s, i) => i === 0 || rank[order[i - 1]] <= rank[s]), order);
  h = await api('/api/health');
  check('/api/health: unreadable counted and in needs_you', h.counts.unreadable >= 5 && h.needs_you >= h.counts.unreadable, h.counts);
  f = await api('/api/freshness');
  check('/api/freshness: the heartbeat is unreadable (the old watch object still says unseen)', f.watch_status.status === 'unreadable' && f.watch_status.text === 'watch_alive.json could not be read.' && f.watch.level === 'unseen', f.watch_status);
  let j = await api('/api/integration');
  check('/api/integration: unreadable true, no result, no counts', j.unreadable === true && j.last === null && j.counts === null, j);
  await engineWords('unreadable files');
  await shot('2-unreadable');
  for (const n of ['watch_alive.json', 'integration_check.json', 'source_runs.json', 'groww_logins.jsonl', 'flows.json', 'price_bands.json']) rm(n);

  // ---------- 3. skipped steps are shown as skipped, never as passed
  fs.writeFileSync(F('integration_check.json'), result([step('A'), step('B'), ...[1, 2, 3, 4, 5].map((i) => step('S' + i, true, true))], true));
  await load();
  check('the chip says "2 passed, 5 skipped"', (await text('#integ-text')) === 'Integration: ok 08:35 · 2 passed, 5 skipped' || /Integration: ok \d\d:\d\d · 2 passed, 5 skipped/.test(await text('#integ-text')), await text('#integ-text'));
  check('the step list shows five skipped lines', (await page.locator('#integ-steps span', { hasText: 'skipped ·' }).count()) === 5);
  check('the step detail is escaped', (await page.locator('#integ-steps b').count()) === 0);
  check('the pre-market row says 2 passed, 5 skipped', /2 passed, 5 skipped/.test(await row('Pre-market check').textContent()));
  fs.writeFileSync(F('integration_check.json'), result([step('A'), step('B', false), step('S', true, true)], false));
  await load();
  check('failed and skipped: the chip is red and says so', /Integration: failed \d\d:\d\d · 1 failed, 1 passed, 1 skipped/.test(await text('#integ-text')) && /\bbad\b/.test(await page.getAttribute('#integ-chip', 'class')), await text('#integ-text'));
  fs.writeFileSync(F('integration_check.json'), result([1, 2, 3].map((i) => step('S' + i, true, true)), true));
  await load();
  check('only skipped steps: "0 passed, 3 skipped", never "3/3"', /0 passed, 3 skipped/.test(await text('#integ-text')) && !/3\/3/.test(await text('#integ-text')), await text('#integ-text'));
  rm('integration_check.json');

  // ---------- 4. a heartbeat with hostile text, and a future-dated one
  fs.writeFileSync(F('watch_alive.json'), JSON.stringify({ at: iso(new Date(Date.now() - 1000 * 1000)), every: 60, last_error: '<img src=x onerror=window.__pwned=1> token=abc' }));
  await load();
  check('hostile heartbeat text is escaped on the Health tab', (await page.locator('#hl-list img').count()) === 0 && !(await page.evaluate(() => window.__pwned)));
  fs.writeFileSync(F('watch_alive.json'), JSON.stringify({ at: iso(new Date(Date.now() + 3600 * 1000)), every: 60 }));
  await load();
  p = await pill('Watch service');
  check('a heartbeat dated an hour ahead is unknown', p.text === 'unknown' && /cannot be told/.test(await row('Watch service').textContent()), p);
  await engineWords('future-dated heartbeat');
  // a good heartbeat: the engine says ok, and whatever it counts is what the page shows
  fs.writeFileSync(F('watch_alive.json'), JSON.stringify({ at: iso(new Date()), every: 60 }));
  await load();
  const good = await engineWords('good heartbeat');
  check('...the watch row is ok and the header sentence is the engine\'s', good.f.watch_status.status === 'ok' && good.f.watch_status.needs_you === false, good.f.watch_status);
  rm('watch_alive.json');
  check('no script error or console error in the whole run', errors.length === 0, errors);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
