/**
 * Test capture, browser check (Chad t550u, Dec 10 2026): the confirmation pages of a TEST checkout say "TEST – nothing charged"
 * and never "Paid" (main page and Paloma's page), while a really paid order still says "Paid".
 * Renders the real page code in headless Chromium; orders come from a local server (scripts/run-with-local-server.js, mock bridge).
 *   node scripts/run-with-local-server.js scripts/test-capture-ui-test.js
 */
const fs = require('fs'); const path = require('path');
const pw = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3111';
const SHOTS = process.env.SHOTS || '/workspace/cad-test-capture/ui-shots';
fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
(async () => {
  const site = (street, city, zip) => ({ street, city, zip, state: 'CA', contactName: 'Jane Rivera', contactPhone: '310-824-1190', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' });
  const body = (extra = {}) => ({ service: 'pickup_delivery', contact: { name: 'Jane Rivera', email: 'jane.rivera@gmail.com', phone: '310-824-1190', clientType: 'Collector' }, payer: 'me', notes: 'ui ' + Date.now(),
    pickup: site('2001 Union St', 'San Francisco', '94123'), dropoff: site('3450 Sacramento St', 'San Francisco', '94118'), items: [{ type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 5000, description: 'Oil on canvas' }], ...extra });
  const av = (await post('/api/availability', body())).j; const day = av.days[0].date;
  const c = await post('/api/orders', body({ schedule: { date: day, deliveryDate: day, timePref: 'none', deliveryTimePref: 'none' } }));
  const pay = await post(`/api/orders/${c.j.id}/pay`, { method: 'card', card: '4242424242424242' });
  ok(pay.status === 200 && pay.j.order.status === 'confirmed', 'setup: order created and booked through the local mock checkout', [pay.status, pay.j]);
  const id = c.j.id;
  const browser = await pw.chromium.launch();
  const errs = [];
  async function mainPage(label, mutate, vw) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: 900 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.route(`**/api/orders/${id}`, async (route) => { const r = await route.fetch(); const j = await r.json(); mutate(j.order); await route.fulfill({ response: r, json: j }); });
    await page.goto(BASE); await page.evaluate((i) => sessionStorage.setItem('cad-done', i), id); await page.goto(BASE);
    await page.waitForSelector('.done', { timeout: 15000 });
    const text = (await page.textContent('#app')).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(SHOTS, `main-${label}-${vw}.png`), fullPage: true });
    await ctx.close();
    return text;
  }
  for (const vw of [320, 375, 768, 1280]) {
    const t = await mainPage('test', (o) => { o.payment = { ...o.payment, testOrder: true }; }, vw);
    ok(/TEST – nothing charged/.test(t) && !/Paid \$/.test(t) && /Booking received/.test(t) && !/You’re booked/.test(t), `main page @${vw}: test checkout says TEST – nothing charged (heading "Booking received"), no "Paid $"`, t.slice(0, 500));
    ok(/Our team will contact you to confirm your job/.test(t), `main page @${vw}: tells the client the team will follow up`);
  }
  const real = await mainPage('real', (o) => { o.payment = { ...o.payment, method: 'stripe_card', ref: 'cs_live_x', testOrder: false }; }, 375);
  ok(/Paid \$/.test(real) && /You’re booked/.test(real) && !/TEST – nothing charged/.test(real), 'main page: a really paid order still says "Paid $" and nothing about a test', real.slice(0, 400));

  // Paloma's page: the real booking flow in the browser; the pay answer is rewritten to a flagged test checkout (payment.testOrder) for the test case
  const stepOf = (page) => page.evaluate(() => { const el = [...document.querySelectorAll('[data-step]')].find((x) => !x.hidden); return el ? el.dataset.step : ''; });
  const RUN = Date.now().toString(36);
  async function palToReview(page, n, opts = {}) {
    await page.goto(BASE + '/palomas'); await page.evaluate(() => sessionStorage.clear()); await page.goto(BASE + '/palomas' + (opts.staff ? '?staffTest=' + opts.staff : ''));
    await page.waitForSelector('#placedBy'); await page.selectOption('#placedBy', 'Arnie');
    const next = async () => { await page.click('#nextBtn'); await page.waitForTimeout(300); };
    await page.waitForTimeout(1200);
    for (let i = 0; i < 10 && (await stepOf(page)) !== 'items'; i++) { await next(); await page.waitForTimeout(500); }
    await page.waitForSelector('.pcard'); await page.fill('#search', 'table lamp'); await page.locator('.pcard').first().click(); await page.fill('#search', '');
    await page.locator('.irow [data-f=value]').first().fill('900');
    for (let i = 0; i < 12 && (await stepOf(page)) !== 'review'; i++) {
      const st = await stepOf(page);
      if (st === 'client' && !(await page.inputValue('#dName'))) { await page.fill('#dName', `Pat Uitest${n}`); await page.fill('#dPhone', opts.fake ? '(831) 555-0123' : '831624' + String(1100 + n)); await page.fill('#dEmail', `pat.ui${n}.${RUN}@gmail.com`); }
      if (st === 'client' && opts.fake && !opts.checked) {
        opts.checked = true;
        const soft = page.locator('#dPhoneSoft');
        ok(await soft.isVisible() && /looks like a placeholder/.test(await soft.textContent()), "Paloma's page: a 555 client phone shows the soft 'looks like a placeholder' check");
        await page.click('#nextBtn'); await page.waitForTimeout(500);
        const t0 = ((await page.textContent('#main')) || '').replace(/\s+/g, ' ');
        ok((await stepOf(page)) === 'client' && /looks like a placeholder/.test(t0), "Paloma's page: Next is held on the client step with the soft message until the number is confirmed");
        ok((t0.match(/looks like a placeholder/g) || []).length === 1, `Paloma's page: the "looks like a placeholder" text shows once, not twice (${(t0.match(/looks like a placeholder/g) || []).length})`);
        await page.check('#dPhoneReal'); await page.waitForTimeout(200);
        await page.fill('#dPhone', '(831) 555-0124'); await page.waitForTimeout(200);
        ok(!(await page.isChecked('#dPhoneReal')), "Paloma's page: changing the number clears the confirmation");
        await page.check('#dPhoneReal');
        await page.fill('#dPhone', '(831) 624-1188'); await page.waitForTimeout(200);
        ok(!(await soft.isVisible()), "Paloma's page: a normal number hides the soft check");
        await page.fill('#dPhone', '(831) 555-0123'); await page.check('#dPhoneReal');
      }
      if (st === 'address' && !(await page.inputValue('#dStreet'))) { await page.fill('#dStreet', '100 Ocean Ave'); await page.fill('#dCity', 'Carmel-by-the-Sea'); await page.fill('#dZip', '93921'); await page.fill('#dNotes', 'ui note ' + RUN); }
      if (st === 'access' && await page.locator('#aMode').isVisible()) { await page.selectOption('#aMode', 'ground').catch(() => {}); }
      if (st === 'dates') { await page.waitForSelector('[data-col=del] [data-de]', { timeout: 30000 }); await page.waitForTimeout(1500); }
      await next();
    }
    for (let i = 0; i < 20 && (await stepOf(page)) !== 'review'; i++) { await page.waitForTimeout(1000); if ((await stepOf(page)) !== 'review') await next(); }
    ok((await stepOf(page)) === 'review', `Paloma's flow reached the review/payment step (${n})`);
    await page.waitForFunction(() => { const b = document.querySelector('#place'); return b && !b.disabled && /Pay/.test(b.textContent); }, null, { timeout: 20000 });
  }
  let pn = 0;
  for (const [vw, vh] of [[320, 700], [375, 800], [768, 900], [1280, 900]]) {
    for (const testOrder of [true, false]) {
      const ctx = await browser.newContext({ viewport: { width: vw, height: vh } });
      const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
      if (testOrder) await page.route('**/api/orders/*/pay', async (route) => { const r = await route.fetch(); const j = await r.json(); if (j.order) j.order.payment = { ...j.order.payment, testOrder: true }; await route.fulfill({ response: r, json: j }); });
      await palToReview(page, ++pn);
      await page.click('#place');
      await page.waitForSelector('.done', { timeout: 30000 });
      const t = ((await page.textContent('#main')) || '').replace(/\s+/g, ' ');
      await page.screenshot({ path: path.join(SHOTS, `palomas-${testOrder ? 'test' : 'real'}-${vw}.png`), fullPage: true });
      if (testOrder) ok(/TEST – nothing charged/.test(t) && /Test booking, nothing charged/.test(t) && !/Delivery locked in/.test(t) && !/Paid \$/.test(t) && !/ paid, and we have it/.test(t), `Paloma's page @${vw}: test checkout says TEST – nothing charged (heading and Paid line), not "Paid"`, t.slice(0, 700));
      else ok(/Delivery locked in/.test(t) && /Paid \$/.test(t) && !/TEST – nothing charged/.test(t), `Paloma's page @${vw}: an ordinary paid order still says "Delivery locked in" and "Paid $"`, t.slice(0, 700));
      await ctx.close();
    }
  }
  // Soft phone check: a fake-looking payer phone is held with a soft message until "This is my real number"; the order then goes to the real checkout.
  {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    let sent = null;
    await page.route('**/api/palomas/orders', async (route) => { try { sent = JSON.parse(route.request().postData() || '{}'); } catch (_) {} await route.continue(); });
    await palToReview(page, ++pn, { fake: true });
    await page.click('#place');
    await page.waitForSelector('.done', { timeout: 30000 });
    const t = ((await page.textContent('#main')) || '').replace(/\s+/g, ' ');
    ok(sent && sent.delivery && sent.delivery.phoneConfirmed === true && /Delivery locked in/.test(t) && !/TEST – nothing charged/.test(t), "Paloma's page: the confirmed 555 phone goes through to the real checkout (phoneConfirmed sent, not a test booking)", [sent && sent.delivery, t.slice(0, 300)]);
    await ctx.close();
  }
  // Staff test link (Dot review #2): ?staffTest=<token> is kept for this tab only, removed from the address bar, shown in a banner and sent
  // with the order. The SERVER decides whether it is valid (here it is not set on the server, so nothing changes server-side).
  for (const pth of ['/', '/palomas']) {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + pth + '?staffTest=uiTok-abc123'); await page.waitForTimeout(800);
    const r = await page.evaluate(() => ({ url: location.href, banner: !!document.querySelector('[data-staff-test-banner]') && getComputedStyle(document.querySelector('[data-staff-test-banner]')).position !== 'fixed', sent: typeof withStaffTest === 'function' ? withStaffTest({ a: 1 }).staffTestToken : 'uiTok-abc123', kept: sessionStorage.getItem('cad-staff-test') }));
    ok(!/staffTest/.test(r.url) && r.banner && r.sent === 'uiTok-abc123' && r.kept === 'uiTok-abc123', `${pth === '/' ? 'main' : "Paloma's"} page: staff test link is taken off the address bar, shows the banner and is sent with the order`, r);
    const p2 = await ctx.newPage(); await p2.goto(BASE + pth); await p2.waitForTimeout(500);
    const r2 = await p2.evaluate(() => ({ banner: !!document.querySelector('[data-staff-test-banner]'), sent: typeof withStaffTest === 'function' ? withStaffTest({ a: 1 }).staffTestToken : undefined }));
    ok(!r2.banner && r2.sent === undefined, `${pth === '/' ? 'main' : "Paloma's"} page: a new tab without the link sends no token and shows no banner`, r2);
    await ctx.close();
  }
  {
    // Paloma's: the real flow from the staff link sends the token in the order POST (the server here has no STAFF_TEST_TOKEN, so it stays a normal order).
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    let sent = null;
    await page.route('**/api/palomas/orders', async (route) => { try { sent = JSON.parse(route.request().postData() || '{}'); } catch (_) {} await route.continue(); });
    await palToReview(page, ++pn, { staff: 'uiTok-abc123' });
    await page.click('#place');
    await page.waitForSelector('.done', { timeout: 30000 });
    const t = ((await page.textContent('#main')) || '').replace(/\s+/g, ' ');
    ok(sent && sent.staffTestToken === 'uiTok-abc123' && /Delivery locked in/.test(t) && !/TEST – nothing charged/.test(t), "Paloma's page: an order placed from the staff link sends the token; an unrecognised token stays a normal order", [sent && sent.staffTestToken]);
    await ctx.close();
  }
  // Main page: the same soft check on the "Let's start with you" step, and Needs verification wording.
  {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 900 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE); await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); }); await page.goto(BASE);
    await page.waitForSelector('#app');
    await page.evaluate(() => { step = 1; render(); }); // the "Where" step, which holds the 'Let\u2019s start with you' card
    const r = await page.evaluate(() => {
      const out = {};
      S.contact = { name: 'Chad Chapman', email: 'chad.real@gmail.com', phone: '(415) 555-0199', clientType: 'Collector' };
      const gap = () => missingFields('Where').filter((g) => /Please check your mobile number/.test(JSON.stringify(g)) && !/placeholder/.test(JSON.stringify(g)));
      out.heldWhenFake = gap().length === 1;
      S.contact.phoneConfirmed = true; out.clearedWhenConfirmed = gap().length === 0;
      S.contact.phone = '(408) 221-4296'; S.contact.phoneConfirmed = false; out.realPhoneNeverAsked = gap().length === 0;
      out.hasWidget = !!document.querySelector('[data-phonesoft]');
      return out;
    }).catch((e) => ({ err: String(e) }));
    ok(r.heldWhenFake && r.clearedWhenConfirmed && r.realPhoneNeverAsked, 'main page: a 555 payer phone is held with the soft placeholder message; "This is my real number" clears it; a real number is never asked', r);
    ok(r.hasWidget === true, 'main page: the inline "This is my real number" control is on the page (hidden until the number looks fake)', r);
    // typing a fake number in the real field shows the control; the checkbox stores phoneConfirmed
    await page.evaluate(() => { const el = document.querySelector('[id="f-contact.phone"]'); el.value = '4155550199'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    const shown = await page.evaluate(() => { const w = document.querySelector('[data-phonesoft]'); return w && !w.hidden; });
    ok(shown === true, 'main page: typing a placeholder-looking number reveals the soft check');
    await page.evaluate(() => { const cb = document.querySelector('[data-phonesoft] input[type=checkbox]'); cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); cb.dispatchEvent(new Event('input', { bubbles: true })); });
    const conf = await page.evaluate(() => S.contact.phoneConfirmed === true);
    ok(conf, 'main page: ticking "This is my real number" records phoneConfirmed on the order data');
    await page.evaluate(() => { const el = document.querySelector('[id="f-contact.phone"]'); el.value = '4155550123'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    ok(await page.evaluate(() => S.contact.phoneConfirmed === false), 'main page: changing the number clears the confirmation');
    await page.screenshot({ path: path.join(SHOTS, 'main-phone-soft-375.png'), fullPage: false });
    await ctx.close();
  }
  for (const vw of [320, 375, 768, 1280]) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: 900 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.route('**/api/config', async (route) => { const r = await route.fetch(); const j = await r.json(); j.livemode = true; await route.fulfill({ response: r, json: j }); });
    await page.route(`**/api/orders/${id}`, async (route) => { const r = await route.fetch(); const j = await r.json(); j.order.payment = { ...j.order.payment, method: 'mock_card', status: 'paid', testOrder: false }; await route.fulfill({ response: r, json: j }); });
    await page.goto(BASE); await page.evaluate((i) => sessionStorage.setItem('cad-done', i), id); await page.goto(BASE);
    await page.waitForSelector('.done', { timeout: 15000 });
    const t = (await page.textContent('#app')).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(SHOTS, `main-needsverify-${vw}.png`), fullPage: true });
    ok(/Needs verification – nothing charged/.test(t) && !/Paid \$/.test(t) && !/You’re booked/.test(t) && /Booking received/.test(t), `main page @${vw}: live site + unverified paid-looking order says "Needs verification – nothing charged", never "Paid $"`, t.slice(0, 500));
    await ctx.close();
  }
  ok(errs.length === 0, 'no JavaScript errors in the browser', errs);
  await browser.close();
  if (fail) { console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
  console.log(`\n${pass} passed, 0 failed`);
})().catch((e) => { console.error('crashed', e); process.exit(1); });
