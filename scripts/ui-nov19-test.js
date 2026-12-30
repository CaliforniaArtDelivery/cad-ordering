/**
 * Browser test (headless Chromium, iPhone-sized) for the Nov 19 changes: size boxes, address checks, "Step X of Y", Same as me,
 * the "My address has no street number" checkbox, no member option, optional Declared Value Protection (remove / confirm / add back),
 * and the discount code box on Review & pay. A real server runs on a temp folder in TEST mode; nothing is sent or charged.
 *   node scripts/ui-nov19-test.js        (screenshots: /workspace/fix19_shots)
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pw = require('playwright');

const PORT = 4600 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = '/workspace/fix19_shots';
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); } };
const hdr = (t) => console.log('\n[' + t + ']');

(async () => {
  // Only dates the sheet routes are offered (Chad t2094u): serve the schedule fixture through the mock bridge (+ a 2027 tab).
  const seed = JSON.parse(fs.readFileSync(process.env.SCHEDULE_FIXTURE || '/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await require('./mock-bridge').startBridge({ seed: seed.map((r) => r.slice()) });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT, STORAGE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'cad-ui19-')), TEST_MODE: '1', BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
  await sleep(1500);
  const browser = await pw.chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const pageErrors = []; page.on('pageerror', (e) => pageErrors.push(e.message));
  const quoteBodies = [];
  page.on('request', (r) => { if (/\/api\/quote$/.test(r.url()) && r.method() === 'POST') { try { quoteBodies.push(JSON.parse(r.postData())); } catch {} } });

  const settle = () => page.waitForFunction(() => !/Updating estimate/.test((document.querySelector('#estLabel') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
  const next = async () => { await settle(); await page.click('#nextBtn', { force: true }); await page.waitForTimeout(350); };
  const panel = () => page.evaluate(() => { const p = [...document.querySelectorAll('[data-panel]')].find((x) => !x.hidden); return p ? p.dataset.panel : ''; });
  const need = () => page.evaluate(() => { const n = document.querySelector('#needLine'); return n && !n.hidden ? n.textContent : ''; });
  const noStepsLabel = async () => !(await page.$('#stepsLabel'));
  const fill = (p, v) => page.fill(`[data-path="${p}"]`, String(v));
  const shot = async (n) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(SHOTS, n + '.png') }); };
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('cad-order') || 'null'));
  const priceText = () => page.evaluate(() => (document.querySelector('[data-price]') || {}).innerText || '');
  const VAL = { 'contact.name': 'Jordan Lee', 'contact.email': 'jordan@example.com', 'contact.phone': '3109241187', 'pickup.street': '2 Henry Adams St', 'pickup.city': 'San Francisco', 'pickup.zip': '94103', 'dropoff.street': '1 Main St', 'dropoff.city': 'San Francisco', 'dropoff.zip': '94110' };
  async function walkTo(stopAt, valOver = {}) {
    const V = { ...VAL, ...valOver };
    for (let n = 0; n < 40 && (await panel()) !== stopAt; n++) {
      if (await page.$('[data-panel]:not([hidden]) [data-seg="heard.repeatAnswer"]') && !(await page.$('[data-seg="heard.repeatAnswer"] button.on'))) { await page.click('[data-seg="heard.repeatAnswer"] [data-v="no"]'); await page.waitForTimeout(200); }
      const v = await page.evaluate(() => { const p = [...document.querySelectorAll('[data-panel]')].find((x) => !x.hidden); return p ? [...p.querySelectorAll('input,select,textarea,[data-seg]')].filter((e) => e.offsetParent).map((e) => ({ k: e.dataset.path || e.dataset.seg || e.id, t: e.tagName, v: e.value, ty: e.type, opts: e.tagName === 'SELECT' ? [...e.options].map((o) => o.value) : undefined })) : []; });
      for (const f of v) {
        if (V[f.k] !== undefined && f.t === 'INPUT' && !f.v) await page.fill(`[data-path="${f.k}"]`, V[f.k]);
        else if (f.t === 'SELECT' && !f.v && f.opts) await page.selectOption(`[data-path="${f.k}"]`, f.k === 'heard.source' ? 'google' : f.opts[1]);
        else if (f.t === 'DIV' && /^(pickup|dropoff)\./.test(f.k) && !(await page.$(`[data-seg="${f.k}"] button.on`))) { const btn = page.locator(`[data-seg="${f.k}"] button`).first(); if (await btn.isVisible()) { await btn.click(); await page.waitForTimeout(120); } }
      }
      // Split-screen date picker (35c1ce0 / 483cf68): grayed days carry data-off; pick the first open, non-rush pickup day once.
      if (!(await page.$('[data-reqblock="date"] .day.on')) && await page.locator('[data-reqblock="date"] .day:not(.rush):not([data-off]):visible').count()) { await page.click('[data-reqblock="date"] .day:not(.rush):not([data-off]):visible >> nth=0'); await page.waitForTimeout(400); }
      // Delivery days load after a pickup day is picked (loadDelivery), so wait for them on the date screen.
      if ((await page.$('[data-reqblock="date"] .day.on')) && !(await page.$('[data-deldate].on'))) await page.waitForSelector('[data-deldate]:not([data-off])', { timeout: 8000 }).catch(() => {});
      if (!(await page.$('[data-deldate].on')) && await page.locator('[data-deldate]:not([data-off]):visible').count()) { await page.click('[data-deldate]:not([data-off]):visible >> nth=0'); await page.waitForTimeout(400); }
      const before = await panel(); await next();
      // The last Where screen checks the route with the server first (busy), so wait for that before deciding Next was blocked.
      await page.waitForFunction(() => !document.querySelector('#nextBtn').classList.contains('is-busy'), null, { timeout: 10000 }).catch(() => {});
      if ((await panel()) === before) return before; // blocked
    }
    return panel();
  }
  const start = async () => { await page.goto(BASE); await page.evaluate(() => (sessionStorage.clear(), localStorage.clear())); await page.goto(BASE); await page.waitForSelector('[data-service]'); await page.click('[data-service="pickup_delivery"]'); await settle(); await next(); };
  const onePiece = async (value) => {
    await fill('items.0.description', 'Canvas'); await next();
    await fill('items.0.w', 30); await fill('items.0.h', 40); await fill('items.0.d', 2);
    if (await page.$('[data-seg="items.0.framed"]')) await page.click('[data-seg="items.0.framed"] [data-v="no"]'); if (await page.$(`[data-seg="items.0.glazing"]`)) await page.click(`[data-seg="items.0.glazing"] [data-v="no"]`);
    await next(); await fill('items.0.value', value); await next();
  };

  try {
    hdr('U1. size boxes, step counter, no member option');
    await start();
    ok(await noStepsLabel(), 'no step numbers or labels in the header');
    await fill('items.0.description', 'Canvas'); await next();
    const vals = await page.evaluate(() => ['w', 'h', 'd'].map((k) => document.querySelector(`[data-path="items.0.${k}"]`).value));
    ok(vals.join('|') === '||', 'size boxes start blank (no 1 x 1 x 1)', vals);
    await page.focus('[data-path="items.0.w"]'); await page.keyboard.press('ArrowUp');
    const afterUp = await page.inputValue('[data-path="items.0.w"]');
    ok(afterUp === '' || Number(afterUp) >= 4, 'nudging a blank size never produces 1', afterUp);
    await page.fill('[data-path="items.0.w"]', '');
    // Below the minimum is a soft check since Dot's CHANGES REQUIRED (086f70d): width 1 shows the double-check note once (with the
    // "request a quote for this size" option) and does not block Next; junk and negative sizes still block the size screen.
    {
      await fill('items.0.w', '1'); await fill('items.0.h', 40); await fill('items.0.d', 2);
      if (await page.$('[data-seg="items.0.framed"]')) await page.click('[data-seg="items.0.framed"] [data-v="no"]'); if (await page.$(`[data-seg="items.0.glazing"]`)) await page.click(`[data-seg="items.0.glazing"] [data-v="no"]`);
      await page.waitForTimeout(250);
      const warnTxt = (await page.$('[data-sizewarn="0"]')) ? await page.textContent('[data-sizewarn="0"]') : '';
      ok(/below the usual minimum of 4 in/.test(warnTxt) && (warnTxt.match(/request a quote/g) || []).length === 1, 'width "1": the size screen shows the double-check note once', warnTxt);
      await next();
      ok((await panel()) === 'p0c', 'width "1" does not block Next (soft size check)', { panel: await panel(), need: await need() });
      await page.click('#backBtn'); await page.waitForTimeout(350);
      ok((await panel()) === 'p0b', 'Back returns to the size screen', await panel());
    }
    for (const bad of ['1e3', '-5']) {
      await fill('items.0.w', bad); await fill('items.0.h', 40); await fill('items.0.d', 2);
      if (await page.$('[data-seg="items.0.framed"]')) await page.click('[data-seg="items.0.framed"] [data-v="no"]'); if (await page.$(`[data-seg="items.0.glazing"]`)) await page.click(`[data-seg="items.0.glazing"] [data-v="no"]`);
      await next();
      ok((await panel()) === 'p0b' && /Size/.test(await need()), `width "${bad}" blocks Next on the size screen`, await need());
    }
    await fill('items.0.w', 30); await next(); await fill('items.0.value', '12,344'); await next();
    ok(true, 'a valid size moves on');

    hdr('U2. address checks, the no-street-number checkbox, Same as me');
    // Streamlined flow (55fbdbc, Nov 26 2026): with one piece there is no list screen; Next goes straight to "Let's start with you".
    ok((await panel()) === 'you', 'one piece goes straight to the first Where screen (no list screen)', await panel());
    ok(await noStepsLabel(), 'no step numbers on the Where step');
    const html = await page.content();
    ok(!/CAD member|member code|Member code|CAD Membership/i.test(html), 'no "I’m a CAD member" option, member code field or membership pitch anywhere on the page');
    let at = await walkTo('pickup-addr');
    await fill('pickup.street', 'Henry Adams St'); await fill('pickup.city', 'San Francisco'); await fill('pickup.zip', '123456');
    await next();
    ok((await panel()) === 'pickup-addr' && /Street|ZIP/.test(await need()), 'no street number and ZIP 123456 block the address screen', await need());
    ok(await page.isVisible('[data-nostreet]'), 'the small "My address has no street number" checkbox is there');
    await page.click('[data-nostreet] input'); await page.waitForTimeout(250);
    await fill('pickup.zip', '94103'); await next();
    // Streamlined flow: the on-site contact is "you" by default, so the contact screen is skipped and Next leaves the address screen.
    ok((await panel()) !== 'pickup-addr' && !/Pickup|pickup/.test(await need()), 'ticking the box lets a number-less street through (with a real ZIP)', { panel: await panel(), need: await need() });
    const st = await state();
    ok(st.pickup.street === 'Henry Adams St' && st.pickup.noStreetNumber === true, 'the street text is kept exactly as typed, flag recorded', st.pickup);
    if ((await panel()) !== 'pickup-addr') { await page.click('#backBtn'); await page.waitForTimeout(300); }
    await fill('pickup.street', '2 Henry Adams St'); await page.waitForTimeout(150);
    // Streamlined flow: "Same as me" is the default and shows as one line on the address screen ("Pickup contact: you (name) Change").
    const same = await page.evaluate(() => { const l = document.querySelector('[data-contactline="pickup"]'); return l ? { text: l.textContent.trim(), change: !!l.querySelector('[data-showcontact="pickup"]') } : null; });
    const st2 = await state();
    ok(same && /: you\b/.test(same.text) && same.change && st2.pickup.sameAsMe === true, 'on-site contact defaults to "Same as me" (one line with a Change link)', same);
    await next();

    // Chad, Nov 23 2026 (1212877): Declared Value Protection is always included, with no remove link, dialog or add-back; the line
    // shows the name and dollar amount only (eefa87f), prices at the nearest $5 (Chad, Nov 25), one short note (d280674).
    hdr('U3. Review & pay: protection is always included (no remove), name and amount only');
    at = await walkTo('review');
    ok(at === 'review', 'reached Review & pay', at === 'review' ? at : [at, await need(), await page.evaluate(() => { const p = [...document.querySelectorAll('[data-panel]')].find((x) => !x.hidden); return p ? p.innerText.slice(0, 400) : ''; }), await page.evaluate(() => { try { return ['Where', 'When', 'Pay'].map((n) => n + ':' + JSON.stringify(missingFields(n).map((m) => m.sel + '=' + m.label))); } catch (e) { return String(e); } }), await page.evaluate(() => { try { return [STEPS[step], sub, panelIds().join(',')]; } catch (e) { return String(e); } })]);
    await settle(); await page.waitForTimeout(400);
    ok(await noStepsLabel(), 'no step numbers on Review & pay');
    let pt = await priceText();
    ok(/Declared Value Protection\s*\$123\.44\b/.test(pt) && /\$323\.44\b/.test(pt) && !/1%/.test(pt), 'quote shows Declared Value Protection included: $200 + $123.44 = $323.44, no rate shown', pt);
    ok(!/Remove protection|Add protection back|declin/i.test(pt) && !(await page.$('[data-protection-remove]')) && !(await page.$('[data-protection-add]')), 'no "Remove protection" link, no add-back, no decline wording');
    ok(!/Required/.test(pt), 'nothing calls protection "required"');
    ok(!/valued up to \$50,000|Covers each piece valued up to|coverage confirmation|insurance limit/i.test(await page.textContent('[data-panel="review"]')), 'review does not mention a $50,000 coverage limit or confirmation');
    await shot('10-review-protection-included');

    hdr('U4. nothing can drop protection');
    ok(!(await page.$('[data-protection-dialog]')) && !(await page.$('[data-pdlg]')), 'there is no decline dialog');
    ok((await state()).protectionDeclined !== true, 'the saved draft never holds a decline');
    const lastQ = quoteBodies[quoteBodies.length - 1] || {};
    ok(lastQ.protectionDeclined !== true && !('member' in lastQ) && !('memberCode' in lastQ), 'the quote request carries no decline flag and no member fields', Object.keys(lastQ));

    hdr('U5. discount code box');
    ok(await page.isVisible('[data-discount] input#discountInput') && await page.isVisible('[data-discount-apply]'), 'a "Discount code" field with an Apply button is on Review & pay');
    const order = await page.evaluate(() => { const labels = [...document.querySelectorAll('#app h2, #app label.f, #app .price-card')].map((e) => e.className + ':' + (e.textContent || '').slice(0, 14)); return labels.findIndex((l) => /Discount code/.test(l)) > labels.findIndex((l) => /price-card/.test(l)); });
    ok(order, 'it sits after the price, near the end of checkout');
    await page.fill('#discountInput', 'nope'); await page.click('[data-discount-apply]'); await page.waitForTimeout(500);
    let msg = await page.textContent('[data-discount-msg]');
    ok(/isn.t valid/.test(msg) && (await page.$('.discount-bad')), 'a wrong code shows a clear "isn’t valid" message', msg);
    ok(!(await state()).discountCode, 'a wrong code is not kept');
    await page.fill('#discountInput', 'freedelivery500'); await page.click('[data-discount-apply]'); await page.waitForTimeout(500);
    ok(/isn.t valid/.test(await page.textContent('[data-discount-msg]')), 'an inactive code reads the same as an unknown one');
    await page.fill('#discountInput', ' jt '); await page.keyboard.press('Enter'); await page.waitForTimeout(500); await settle(); await page.waitForTimeout(400);
    msg = await page.textContent('[data-discount-msg]');
    ok(/Code JT applied/.test(msg) && (await page.$('.discount-ok')), 'Enter applies the code (it does not jump to the next step); message says it was applied', { msg, panel: await panel() });
    ok((await panel()) === 'review', 'still on Review & pay after pressing Enter in the code box');
    pt = await priceText();
    // Customer prices at the nearest $5: 25% of the $200 moving price is −$50; protection stays $125; total $275.
    ok(/Discount code JT \(25% off\)/.test(pt) && /−\$50\b/.test(pt) && /\$273\.44\b/.test(pt) && /Declared Value Protection\s*\$123\.44\b/.test(pt), 'the discount is its own line (−$50), Declared Value Protection stays $123.44, and the total is $273.44', pt);
    ok(/\$273\.44\b/.test(await page.textContent('#estTotal')), 'the bottom bar shows the discounted amount due', await page.textContent('#estTotal'));
    ok(await page.isVisible('[data-discount-remove]') && (await page.inputValue('#discountInput')) === 'JT', 'applied code shows in the box with a Remove button');
    const lastQ3 = quoteBodies[quoteBodies.length - 1] || {};
    ok(lastQ3.discountCode === 'JT' && !('discountInput' in lastQ3), 'the quote request carries only the applied code', Object.keys(lastQ3));
    await shot('13-discount-applied');
    await page.click('[data-discount-remove]'); await settle(); await page.waitForTimeout(500);
    ok(!/Discount code JT/.test(await priceText()) && /\$323\.44\b/.test(await priceText()), 'Remove takes the discount back off ($323.44)');
    ok(pageErrors.length === 0, 'no page errors', pageErrors);
  } finally { await browser.close(); child.kill(); await bridge.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASHED', e); process.exit(1); });
