/**
 * Multi-item check, server side (Dec 9 2026, round 2). The REAL server.js runs in this process with a temp STORAGE_DIR (nothing leaves the box).
 *   - an order whose piece-count notice was skipped (or that has pieces beyond the order limit) is held for the team even if the browser says quoteOnly=false
 *   - a held order can never be paid online
 *   - a confirmed single piece stays bookable and is flagged KEPT AS ONE
 *   - a quote request may leave the value of split pieces blank ("value to confirm"); a normal order may not
 *   - the team line is built from structured counts (a long description cannot push a count out; two "40 prints" notices stay separate)
 *   node scripts/multi-item-server-test.js
 */
if (!process.env.SHEET_DAYS_FIXTURE) process.env.SHEET_DAYS_FIXTURE = 'catalog';
if (!process.env.DAILY_JOB_CAP) process.env.DAILY_JOB_CAP = '500';
const fs = require('fs'); const os = require('os'); const path = require('path');
const PORT = 4600 + Math.floor(Math.random() * 90); const BASE = `http://127.0.0.1:${PORT}`;
const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-multi-server-'));
Object.assign(process.env, { PORT: String(PORT), STORAGE_DIR: STORAGE, TEST_MODE: '1', BASE_URL: BASE, STRIPE_SECRET_KEY: 'sk_test_stub_not_real', SHEETS_WEBHOOK_URL: 'http://127.0.0.1:9/stub', SHEETS_WEBHOOK_SECRET: 'stub' });
delete process.env.ADMIN_KEY;
const stripePath = require.resolve('stripe');
require.cache[stripePath] = { id: stripePath, filename: stripePath, loaded: true, exports: () => ({ customers: { create: async () => ({ id: 'cus_stub' }), retrieve: async () => ({ id: 'cus_stub' }) }, checkout: { sessions: { create: async () => ({ id: 'cs_stub', url: 'https://stripe.invalid/session' }), retrieve: async () => ({}) } }, webhooks: { constructEvent: () => { throw new Error('stub'); } } }), children: [], paths: [] };
const realFetch = global.fetch;
global.fetch = (url, opts) => (/stripe\.com|127\.0\.0\.1:9/.test(String(url)) ? Promise.resolve(new Response('{}', { status: 200 })) : realFetch(url, opts));
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, x !== undefined ? JSON.stringify(x).slice(0, 400) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (p, b) => { const r = await realFetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const art = (value, o = {}) => ({ type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value, description: 'Test canvas', ...o });
const stop = (street, city, zip) => ({ street, city, state: 'CA', zip, contactName: 'Pat', contactPhone: '310-555-0110', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes' });
let seq = 0;
const body = (date, over = {}) => ({ service: 'pickup_delivery', payer: 'me', notes: 'multi server test ' + (seq++), contact: { name: 'Multi Client', email: 'multi@example.com', phone: '310-555-0100', clientType: 'Collector' },
  pickup: stop('2 Henry Adams St', 'San Francisco', '94103'), dropoff: stop('1 Main St', 'San Francisco', '94110'), items: [art(5000)], schedule: { date, deliveryDate: date, timePref: 'midday' }, ...over });
const chk = (o = {}) => ({ id: 'g' + (seq++), piece: 1, pieces: 1, choice: 'ignored', kind: 'count', n: 15, over: 0, included: 1, cap: 60, partial: false, desc: '15 oil paintings', valueTbc: [], ...o });
(async () => {
  require('../server.js');
  for (let i = 0; i < 60; i++) { try { await realFetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
  await sleep(500);
  const av = (await post('/api/availability', body(''))).j; const D = av && av.days && av.days[0] && av.days[0].date; ok(!!D, 'a route date is offered (' + D + ')');

  console.log('\n[1. skipped notice is held, even if the browser says quoteOnly=false]');
  let r = await post('/api/orders', body(D, { quoteOnly: false, multi_item_checks: [chk()], multi_item_dismissed: true, multi_item_text: 'x' }));
  let o = (r.j && r.j.order) || {};
  ok(r.status === 200 && o.status === 'pending_approval', 'saved as pending_approval (quote), not awaiting_payment', [r.status, o.status, r.j && r.j.error]);
  ok(o.multiItemCheck && o.multiItemCheck.hold === true && /NOT ANSWERED/.test(o.multiItemCheck.text) && /15/.test(o.multiItemCheck.text), 'saved line says NOT ANSWERED with the count', o.multiItemCheck);
  const pay = await post('/api/orders/' + o.id + '/pay', {});
  ok(pay.status === 400 && /awaiting a CAD quote/.test(JSON.stringify(pay.j)), 'the held order cannot be paid online', [pay.status, pay.j]);

  console.log('\n[2. pieces beyond the order limit: held; an explicit partial booking is bookable]');
  r = await post('/api/orders', body(D, { quoteOnly: false, multi_item_checks: [chk({ choice: 'split', over: 100, n: 100, pieces: 1, included: 60 })] }));
  o = (r.j && r.j.order) || {}; ok(o.status === 'pending_approval' && /OVER LIMIT/.test((o.multiItemCheck || {}).text || '') && /100/.test((o.multiItemCheck || {}).text || ''), 'OVER LIMIT keeps the customer\u2019s 100 and is held', [o.status, o.multiItemCheck]);
  r = await post('/api/orders', body(D, { multi_item_checks: [chk({ choice: 'split', over: 100, n: 100, partial: true, included: 60 })] }));
  o = (r.j && r.j.order) || {}; ok(r.status === 200 && o.status === 'awaiting_payment' && /chose to book only these/.test((o.multiItemCheck || {}).text || ''), 'a customer-chosen partial booking is bookable and says so', [r.status, o.status, o.multiItemCheck]);

  console.log('\n[3. a confirmed single piece stays bookable and is flagged KEPT AS ONE]');
  r = await post('/api/orders', body(D, { multi_item_checks: [chk({ choice: 'one' })] })); o = (r.j && r.j.order) || {};
  ok(r.status === 200 && o.status === 'awaiting_payment' && /KEPT AS ONE/.test((o.multiItemCheck || {}).text || '') && o.multiItemCheck.hold === false, 'KEPT AS ONE, not held', [o.status, o.multiItemCheck]);

  console.log('\n[4. blank split values: only on a quote request]');
  const items3 = [art(1), art(0), art(0)];
  const tbc = [chk({ choice: 'split', pieces: 3, n: 3, valueTbc: [2, 3], desc: '3 framed prints' })];
  r = await post('/api/orders', body(D, { items: items3, quoteOnly: true, multi_item_checks: tbc })); o = (r.j && r.j.order) || {};
  ok(r.status === 200 && o.status === 'pending_approval' && /VALUE TBC: pieces 2, 3/.test((o.multiItemCheck || {}).text || ''), 'a quote request with value-to-confirm pieces is accepted and says VALUE TBC', [r.status, r.j && r.j.error, o.multiItemCheck]);
  r = await post('/api/orders', body(D, { items: items3, quoteOnly: false, multi_item_checks: tbc }));
  ok(r.status === 400 && /declared value/.test(JSON.stringify(r.j)), 'the same blank values on a normal order are refused', [r.status, r.j]);
  r = await post('/api/orders', body(D, { items: items3, quoteOnly: true, multi_item_checks: [chk({ choice: 'one', desc: 'x' })] }));
  ok(r.status === 400, 'blank values with no value-to-confirm entry are still refused', [r.status]);

  console.log('\n[5. the team line comes from structured counts]');
  const long = 'x'.repeat(190);
  r = await post('/api/orders', body(D, { multi_item_checks: [chk({ id: 'a', piece: 1, choice: 'ignored', n: 40, desc: '40 prints ' + long }), chk({ id: 'b', piece: 2, choice: 'ignored', n: 40, desc: '40 prints ' + long }), chk({ id: 'c', piece: 3, choice: 'split', over: 250, n: 250, desc: '250 lamps ' + long })], items: [art(5000), art(5000), art(5000)] }));
  o = (r.j && r.j.order) || {}; const t = (o.multiItemCheck || {}).text || '';
  ok(/Piece 1/.test(t) && /Piece 2/.test(t) && /250/.test(t) && t.length <= 600, 'two separate 40-print entries and the 250 survive a long description', [t.length, t]);
  ok((o.multiItemCheck.checks || []).length === 3 && new Set(o.multiItemCheck.checks.map((c) => c.id)).size === 3, 'three separate saved checks with unique ids', o.multiItemCheck.checks);
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
