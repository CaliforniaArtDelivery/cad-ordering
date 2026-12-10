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
  async function palToReview(page, n) {
    await page.goto(BASE + '/palomas'); await page.evaluate(() => sessionStorage.clear()); await page.goto(BASE + '/palomas');
    await page.waitForSelector('#placedBy'); await page.selectOption('#placedBy', 'Arnie');
    const next = async () => { await page.click('#nextBtn'); await page.waitForTimeout(300); };
    await page.waitForTimeout(1200);
    for (let i = 0; i < 10 && (await stepOf(page)) !== 'items'; i++) { await next(); await page.waitForTimeout(500); }
    await page.waitForSelector('.pcard'); await page.fill('#search', 'table lamp'); await page.locator('.pcard').first().click(); await page.fill('#search', '');
    await page.locator('.irow [data-f=value]').first().fill('900');
    for (let i = 0; i < 12 && (await stepOf(page)) !== 'review'; i++) {
      const st = await stepOf(page);
      if (st === 'client' && !(await page.inputValue('#dName'))) { await page.fill('#dName', `Pat Uitest${n}`); await page.fill('#dPhone', '83155501' + String(20 + n)); await page.fill('#dEmail', `pat.ui${n}.${RUN}@gmail.com`); }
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
  ok(errs.length === 0, 'no JavaScript errors in the browser', errs);
  await browser.close();
  if (fail) { console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
  console.log(`\n${pass} passed, 0 failed`);
})().catch((e) => { console.error('crashed', e); process.exit(1); });
