// Driven by tools/old_page_stage9_check.py (it starts the real handler with fakes). Usage: node old_page_stage9_check.js BASE STATE_DIR [SHOTS_DIR]
// Drives the OLD dashboard page in a real browser. Prints one line per check ("ok" or "FAIL") and exits 1 on any failure.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const [base, stateDir, shots] = process.argv.slice(2);
const ENV = path.join(stateDir, '.env');
const HALT = path.join(stateDir, 'HALT');
let failed = 0;
const check = (name, cond, extra) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); if (!cond) failed++; };
const env = () => fs.readFileSync(ENV, 'utf8');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const posts = [];     // every POST the page sends: {path, body, status}
  page.on('request', (r) => { if (r.method() === 'POST') posts.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() }); });
  page.on('response', async (r) => { if (r.request().method() === 'POST') { const p = posts.filter((x) => x.path === new URL(r.url()).pathname && x.status === undefined).pop(); if (p) { p.status = r.status(); try { p.answer = await r.json(); } catch (e) { p.answer = null; } } } });
  const apiTexts = [];   // every answer the engine gave the page (state, saves, everything under /api/): none may hold a webhook address
  page.on('response', async (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) { try { apiTexts.push(await r.text()); } catch (e) { /* a body that is gone */ } } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  const last = (p) => posts.filter((x) => x.path === p).pop();
  const count = (p) => posts.filter((x) => x.path === p).length;
  const toast = async () => (await page.textContent('#toast')).trim();
  const openSettings = async () => { await page.click('#btn-settings'); await page.waitForSelector('#dlg[open]'); };
  const save = async () => { await page.click('#settings-form button[type=submit]'); await page.waitForTimeout(700); };
  const visible = (sel) => page.isVisible(sel);

  await page.goto(base + '/', { waitUntil: 'load' });
  await page.waitForFunction(() => window.TA && document.querySelector('#btn-settings') && !document.querySelector('#btn-settings').disabled, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2500);

  // ---------- 1. an unrelated save asks for nothing
  await openSettings();
  check('the OFF box is hidden when the dialog opens', !(await visible('#off-field')));
  check('the OFF box is empty', (await page.inputValue('#f-off-word')) === '');
  await page.fill('#f-dg-am-t', '07:45');
  await save();
  const p1 = last('/api/settings');
  check('an unrelated save (a new email time) is accepted', p1 && p1.status === 200 && !('confirm_off' in p1.body), p1);
  check('...and it reached the file, with no word in it', env().includes('DIGEST_MORNING=07:45') && !/confirm_off|OFF/.test(env().replace(/GROWW|AUTO_TRADE/g, '')), env());
  check('the dialog closed on success', !(await page.isVisible('#dlg[open]')));

  // ---------- 2. switching a safeguard off asks for OFF
  await openSettings();
  await page.uncheck('#f-bands');
  const before = env();
  await save();
  let p = last('/api/settings');
  check('a safeguard unticked: the server answered 400 with needs_word OFF', p.status === 400, p);
  check('...the first request carried no word', !('confirm_off' in p.body), p.body);
  check('...the OFF box appeared and has the focus', (await visible('#off-field')) && (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'f-off-word');
  check('...it says what the save would switch off', /price-band|price band/i.test(await page.textContent('#off-note')), await page.textContent('#off-note'));
  check('...the dialog is still open and the file is unchanged', (await page.isVisible('#dlg[open]')) && env() === before);
  await shot('1-off-asked');
  await page.fill('#f-off-word', 'off');
  await save();
  p = last('/api/settings');
  check('a lower-case "off" is refused by the server (and the box stays)', p.status === 400 && p.body.confirm_off === 'off' && (await visible('#off-field')), p);
  await page.fill('#f-off-word', ' OFF');
  await save();
  p = last('/api/settings');
  check('" OFF" with a space is refused (nothing is trimmed)', p.status === 400 && p.body.confirm_off === ' OFF', p);
  await page.fill('#f-off-word', 'OFF');
  await save();
  p = last('/api/settings');
  check('"OFF" is accepted', p.status === 200 && p.body.confirm_off === 'OFF', p);
  check('...the file says PRICE_BAND_FILTER=false and never the word', /PRICE_BAND_FILTER=false/.test(env()) && !/confirm|OFF\b/.test(env().replace(/PRICE_BAND_FILTER=false/, '')), env());
  await openSettings();
  check('reopened: the box is hidden and empty (no word is remembered)', !(await visible('#off-field')) && (await page.inputValue('#f-off-word')) === '');
  const n = count('/api/settings');
  await page.fill('#f-dg-am-t', '07:50');
  await save();
  check('another save with the filter left off needs no word', count('/api/settings') === n + 1 && last('/api/settings').status === 200 && !('confirm_off' in last('/api/settings').body), last('/api/settings'));
  await openSettings();
  await page.check('#f-bands');
  await save();
  check('switching the filter back on needs no word', last('/api/settings').status === 200 && /PRICE_BAND_FILTER=true/.test(env()), last('/api/settings'));

  // ---------- 3. the market switch to US also asks
  await openSettings();
  // (the old page's disclosure list only has India's names, so a market switch also needs a source both markets have: "insider")
  await page.selectOption('#f-source', 'insider');
  await page.selectOption('#f-market', 'us');
  await save();
  p = last('/api/settings');
  check('market India -> US: refused with needs_word OFF, box shown', p.status === 400 && (await visible('#off-field')) && /market/i.test(await page.textContent('#off-note')), { p, note: await page.textContent('#off-note') });
  await page.fill('#f-off-word', 'OFF');
  await save();
  p = last('/api/settings');
  check('...and accepted with OFF', p.status === 200 && /MARKET=us/.test(env()), p);
  await openSettings();
  await page.selectOption('#f-source', 'insider');
  await page.selectOption('#f-market', 'in');
  await save();
  check('US -> India needs no word', last('/api/settings').status === 200 && /MARKET=in/.test(env()), last('/api/settings'));

  // ---------- 3b. a typed OFF belongs to one request: after any failed save it is gone, and the server asks again
  await openSettings();
  await page.uncheck('#f-bands');
  await save();
  check('3b: untick price-band: the server asks for OFF', last('/api/settings').status === 400 && last('/api/settings').answer.needs_word === 'OFF' && (await visible('#off-field')), last('/api/settings'));
  await page.fill('#f-off-word', 'OFF');
  await page.fill('#f-webhook', 'http://hooks.example.invalid/x');
  await save();
  p = last('/api/settings');
  check('3b: OFF with a bad webhook: the server sent OFF and refused the webhook (400, no word asked)', p.status === 400 && p.body.confirm_off === 'OFF' && !(p.answer && p.answer.needs_word) && /NOTIFY_WEBHOOK_URL/.test((p.answer && p.answer.error) || ''), p);
  check('3b: ...the OFF box is empty and hidden now', (await page.inputValue('#f-off-word')) === '' && !(await visible('#off-field')), await page.inputValue('#f-off-word'));
  await page.fill('#f-webhook', '');
  await page.check('#f-bands');
  await page.uncheck('#f-pledge');
  await save();
  p = last('/api/settings');
  check('3b: a different safeguard off is asked for OFF again (no word is sent from before)', p.status === 400 && !('confirm_off' in p.body) && p.answer.needs_word === 'OFF', p);
  check('3b: ...the box is back, empty and focused, and the file is unchanged', (await visible('#off-field')) && (await page.inputValue('#f-off-word')) === '' && (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'f-off-word' && !/PLEDGE_FILTER=false/.test(env()), env());
  await page.check('#f-pledge');
  await save();
  check('3b: put back and saved without a word', last('/api/settings').status === 200 && !('confirm_off' in last('/api/settings').body), last('/api/settings'));

  // ---------- 4. stopped: a refused save says why and is not a dead end
  fs.writeFileSync(HALT, JSON.stringify({ at: '2026-12-19T04:00:00+00:00', by: 'check', cancel_gtt: false }));
  await openSettings();
  await page.uncheck('#f-pledge');
  const b4 = env();
  await save();
  p = last('/api/settings');
  check('stopped: unticking a safeguard is refused with 403', p.status === 403, p);
  const note = (await page.textContent('#set-stop-note')).trim();
  check('...the dialog shows the kill switch\'s sentence and what to do', (await visible('#set-stop-note')) && /^HALT is set/.test(note) && /Nothing was saved/.test(note), note);
  check('...no OFF box (the stop is not something a word lifts), dialog open, file unchanged', !(await visible('#off-field')) && (await page.isVisible('#dlg[open]')) && env() === b4);
  await shot('2-stopped');
  await page.check('#f-pledge');
  await page.fill('#f-dg-am-t', '07:55');
  await save();
  check('stopped: the rest of the dialog can still be saved', last('/api/settings').status === 200 && /DIGEST_MORNING=07:55/.test(env()), last('/api/settings'));
  fs.unlinkSync(HALT);

  // ---------- 5. the Approvals card: budget step, RAISE for the per-order limit, the waiting raise, its cancel
  await page.waitForSelector('#approvals-card:not([hidden])', { timeout: 15000 }).catch(() => {});
  check('the Approvals card is shown', await visible('#approvals-card') || await page.evaluate(() => !document.getElementById('approvals-card').hidden));
  // a user opens the quiet card with Show and then the "Budget and limits" fold; a refresh of the card closes the fold again
  const openCard = async () => {
    if ((await page.isVisible('#apr-toggle')) && (await page.getAttribute('#apr-toggle', 'aria-expanded')) === 'false') await page.click('#apr-toggle');
    const open = await page.evaluate(() => { const d = document.querySelector('#apr-body details.apr-settings'); return !!d && d.open; });
    if (!open) await page.click('#apr-body details.apr-settings > summary');
  };
  const fillApr = async (sel, v) => { await openCard(); await page.fill(sel, v); };
  await openCard();
  check('the budget box accepts round numbers (step 1)', (await page.getAttribute('#apr-budget', 'step')) === '1');
  await fillApr('#apr-budget', '123457');
  check('...1,23,457 is a valid entry', await page.evaluate(() => document.getElementById('apr-budget').checkValidity()));
  await fillApr('#apr-budget', '100000');
  const saveLimits = async () => { await openCard(); await page.click('#apr-form button[type=submit]'); await page.waitForTimeout(900); };
  await fillApr('#apr-pct', '10');
  await saveLimits();
  check('lowering the per-order limit needs no word and is applied at once', last('/api/approvals/max-order').status === 200 && last('/api/approvals/max-order').body.confirm === '', last('/api/approvals/max-order'));
  check('...the box for the word is empty after the Save', (await page.inputValue('#apr-confirm-pct')) === '');
  await fillApr('#apr-pct', '15');
  await saveLimits();
  p = last('/api/approvals/max-order');
  check('raising it without RAISE: the server says 400 and the toast says RAISE', p.status === 400 && /RAISE/.test(await toast()), { p, t: await toast() });
  await fillApr('#apr-pct', '15');
  await fillApr('#apr-confirm-pct', 'RAISE');
  await saveLimits();
  p = last('/api/approvals/max-order');
  check('raising it with RAISE: accepted, waits', p.status === 200 && p.body.confirm === 'RAISE' && /per-order limit takes effect after 10 minutes/.test(await toast()), { p, t: await toast() });
  const txt = await page.textContent('#apr-body');
  check('the card shows the waiting per-order raise with its time', /per-order raise to 15%/.test(txt) && /IST/.test(txt), txt.slice(0, 400));
  check('...and a Cancel button for it', (await page.locator('[data-apr="cancel-max"]').count()) === 1);
  await shot('3-waiting-raise');
  // a Save that leaves the per-order box alone must not cancel the waiting raise
  await fillApr('#apr-budget', '90000');
  const nmo = count('/api/approvals/max-order');
  await fillApr('#apr-pct', '10');
  await saveLimits();
  check('a Save of the budget that leaves the per-order box alone sends nothing for it', count('/api/approvals/max-order') === nmo && /per-order raise to 15%/.test(await page.textContent('#apr-body')), count('/api/approvals/max-order'));
  await openCard();
  await page.click('[data-apr="cancel-max"]');
  await page.waitForTimeout(900);
  check('Cancel removes the waiting raise (no word needed)', last('/api/approvals/max-order').status === 200 && !/per-order raise to/.test(await page.textContent('#apr-body')), last('/api/approvals/max-order'));
  // stopped: a raise is refused with the server's sentence, lowering still works
  fs.writeFileSync(HALT, JSON.stringify({ at: '2026-12-19T04:00:00+00:00', by: 'check', cancel_gtt: false }));
  await fillApr('#apr-pct', '15');
  await fillApr('#apr-confirm-pct', 'RAISE');
  await saveLimits();
  p = last('/api/approvals/max-order');
  check('stopped: raising the per-order limit is refused (403) and the toast says why', p.status === 403 && /HALT is set/.test(await toast()) && /raise the per-order limit/.test(await toast()), { p, t: await toast() });
  await fillApr('#apr-budget', '500000');
  await fillApr('#apr-confirm', 'RAISE');
  await fillApr('#apr-pct', '10');
  await saveLimits();
  p = last('/api/approvals/budget');
  check('stopped: raising the budget is refused (403)', p.status === 403 && /HALT is set/.test(await toast()), { p, t: await toast() });
  await fillApr('#apr-budget', '80000');
  await fillApr('#apr-confirm', '');
  await saveLimits();
  check('stopped: lowering the budget still works', last('/api/approvals/budget').status === 200, last('/api/approvals/budget'));
  fs.unlinkSync(HALT);

  // ---------- 6. the webhook box works like the token box: never shows the saved address, empty keeps it, "clear" removes it
  const HOOK = 'https://hooks.example.invalid/SECRET-PATH-123', NEWHOOK = 'https://hooks.example.invalid/NEW-PATH-789';
  const stateSettings = async () => (await (await fetch(base + '/api/state')).json()).settings;
  await openSettings();
  check('webhook: the box is empty and the hint says a webhook is saved', (await page.inputValue('#f-webhook')) === '' && /^A webhook is saved\. Leave empty to keep it\./.test((await page.textContent('#f-webhook-hint')).trim()), await page.textContent('#f-webhook-hint'));
  check('webhook: the box is a password box with the token box\'s placeholder', (await page.getAttribute('#f-webhook', 'type')) === 'password' && /leave blank to keep, type clear to remove/.test(await page.getAttribute('#f-webhook', 'placeholder')));
  check('webhook: the page was told only that one is saved (the state has no address)', await stateSettings().then((st) => st.notify_webhook_set === true && !('notify_webhook_url' in st)));
  await page.fill('#f-dg-am-t', '07:58');
  await save();
  p = last('/api/settings');
  check('webhook: a save with nothing typed sends no notify_webhook_url and the saved webhook stays', p.status === 200 && !('notify_webhook_url' in p.body) && env().includes(HOOK) && (await stateSettings()).notify_webhook_set === true, { p, env: env() });
  await openSettings();
  await page.fill('#f-webhook', NEWHOOK);
  await save();
  p = last('/api/settings');
  check('webhook: a typed address is sent, saved, and the answer says saved (never the address)', p.status === 200 && p.body.notify_webhook_url === NEWHOOK && env().includes(NEWHOOK) && p.answer.applied.NOTIFY_WEBHOOK_URL === 'saved' && !JSON.stringify(p.answer).includes('NEW-PATH'), p);
  await openSettings();
  check('webhook: reopened, the box is empty again (the new address is not drawn back)', (await page.inputValue('#f-webhook')) === '');
  await page.fill('#f-webhook', 'Clear');
  await save();
  p = last('/api/settings');
  check('webhook: typing clear removes it (an empty text is sent), the answer says removed', p.status === 200 && p.body.notify_webhook_url === '' && !/NOTIFY_WEBHOOK_URL=\S/.test(env()) && p.answer.applied.NOTIFY_WEBHOOK_URL === 'removed', { p, env: env() });
  await openSettings();
  check('webhook: the hint now says none is saved', (await page.textContent('#f-webhook-hint')).trim() === 'No webhook saved.' && (await stateSettings()).notify_webhook_set === false);
  await page.fill('#f-dg-am-t', '07:59');
  await save();
  check('webhook: a save with nothing typed does not bring one back', !('notify_webhook_url' in last('/api/settings').body) && !/NOTIFY_WEBHOOK_URL=\S/.test(env()));
  check('webhook: no answer the engine gave this page, in the whole run, holds a webhook address', apiTexts.length > 20 && !apiTexts.some((t) => /SECRET-PATH-123|NEW-PATH-789|hooks\.example\.invalid/.test(t)), apiTexts.filter((t) => /hooks\.example/.test(t)).map((t) => t.slice(0, 120)));

  check('no script error on the page', errors.length === 0, errors);
  await browser.close();
  console.log(failed ? `${failed} check(s) FAILED` : 'all checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL crashed: ' + (e && e.stack || e)); process.exit(1); });
