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

  console.log('\n[6. stale tab / custom client that sends NO checks: the server runs the detector on the description itself]');
  for (const [d, what] of [['15 oil paintings', 'a count'], ['1000 prints', 'a four-digit count'], ['2 mirrors and several chairs', 'a mixed list with an unknown count'], ['1 painting 1 mirror', 'a one-by-one list'], ['Sofa and 2 pillows', 'a sofa and pillows'], ['Triptych 24x36', 'a bare triptych'], ['2-piece mirror set', 'an N-piece item'], ['several paintings', 'a vague count']]) {
    r = await post('/api/orders', body(D, { quoteOnly: false, items: [art(5000, { description: d })] })); o = (r.j && r.j.order) || {};
    ok(r.status === 200 && o.status === 'pending_approval' && o.multiItemCheck && o.multiItemCheck.hold === true && /NOT ANSWERED/.test(o.multiItemCheck.text || ''), `${what} ("${d}") sent with no checks is held as a quote and flagged`, [r.status, o.status, o.multiItemCheck && o.multiItemCheck.text, r.j && r.j.error]);
    if (o.id) { const p = await post('/api/orders/' + o.id + '/pay', {}); ok(p.status === 400, `  and /pay is refused (${d})`, [p.status]); }
  }
  r = await post('/api/orders', body(D, { items: [art(5000, { description: 'Oil on canvas 36x48' })] })); o = (r.j && r.j.order) || {};
  ok(r.status === 200 && o.status === 'awaiting_payment' && !o.multiItemCheck, 'a plain one-piece order is untouched (still payable, no flag)', [r.status, o.status, o.multiItemCheck]);

  console.log('\n[7. a split that holds fewer pieces than the text says, or one that cannot be trusted]');
  r = await post('/api/orders', body(D, { quoteOnly: false, items: [art(1000, { description: 'framed prints (1 of 3)' }), art(1000, { description: 'framed prints (2 of 3)' })], multi_item_checks: [chk({ choice: 'split', pieces: 2, included: 2, n: 3, desc: '3 framed prints' })] })); o = (r.j && r.j.order) || {};
  ok(o.status === 'pending_approval' && /COUNT SHORT/.test((o.multiItemCheck || {}).text || '') && /text says 3, order has 2/.test((o.multiItemCheck || {}).text || ''), 'pieces removed after a split of 3: COUNT SHORT and held', [o.status, (o.multiItemCheck || {}).text]);
  r = await post('/api/orders', body(D, { items: [art(1000, { description: 'framed prints (1 of 3)' }), art(1000, { description: 'framed prints (2 of 3)' })], multi_item_checks: [chk({ choice: 'split', pieces: 2, included: 2, n: 3, partial: true, desc: '3 framed prints' })] })); o = (r.j && r.j.order) || {};
  ok(r.status === 200 && o.status === 'awaiting_payment' && /customer chose to book only these/.test((o.multiItemCheck || {}).text || ''), '"book only these 2" chosen explicitly: bookable, flagged', [o.status, (o.multiItemCheck || {}).text]);
  r = await post('/api/orders', body(D, { quoteOnly: false, items: [art(5000, { description: '2 mirrors and several chairs' })], multi_item_checks: [chk({ choice: 'split', pieces: 1, included: 1, n: null, min: 2, kind: 'list', desc: '2 mirrors and several chairs' })] })); o = (r.j && r.j.order) || {};
  ok(o.status === 'pending_approval' && /NOT ANSWERED/.test((o.multiItemCheck || {}).text || ''), 'QA3 bug A: "Add the other pieces" tapped but nothing added = unanswered, held', [o.status, (o.multiItemCheck || {}).text]);
  r = await post('/api/orders', body(D, { quoteOnly: false, items: [art(5000, { description: 'prints' })], multi_item_checks: [chk({ choice: 'split', pieces: 60, included: 60, n: 60, desc: '60 prints' })] })); o = (r.j && r.j.order) || {};
  ok(o.status === 'pending_approval', 'a split claiming 60 pieces with 1 piece actually sent is held (the server counts what it received)', [o.status, (o.multiItemCheck || {}).text]);

  console.log('\n[8. the 60-piece cap is enforced by the server whatever the flags say]');
  const many = Array.from({ length: 61 }, (_, k) => art(100, { description: 'piece ' + k }));
  for (const [what, ov] of [['no flags', {}], ['quoteOnly', { quoteOnly: true }], ['a partial-booking check', { multi_item_checks: [chk({ choice: 'split', pieces: 61, included: 61, n: 100, over: 100, partial: true, cap: 60 })] }]]) {
    r = await post('/api/orders', body(D, { items: many, ...ov }));
    ok(r.status === 400 && /60 pieces/.test(JSON.stringify(r.j)), `61 pieces with ${what}: refused (400, "no more than 60 pieces")`, [r.status, r.j]);
  }

  console.log('\n[9. many notices: the last critical flag survives into the Schedule line and the team digest]');
  { const sched = require('../lib/schedule'); const sync = require('../lib/sheets-sync');
    const checks = []; const its = [];
    for (let k = 1; k <= 40; k++) { its.push(art(100, { description: `${k + 10} oil paintings ${'z'.repeat(150)}` })); checks.push(chk({ id: 'n' + k, piece: k, choice: k % 2 ? 'one' : 'ignored', n: k + 10, desc: `${k + 10} oil paintings ${'z'.repeat(150)}` })); }
    checks[39] = chk({ id: 'n40', piece: 40, choice: 'split', pieces: 1, included: 1, n: 250, over: 250, cap: 60, desc: '250 lamps ' + 'z'.repeat(150) });
    r = await post('/api/orders', body(D, { items: its, multi_item_checks: checks })); o = (r.j && r.j.order) || {};
    const t = (o.multiItemCheck || {}).text || ''; const row = JSON.stringify(sched.rowsForOrder(o)); const dg = sync.orderDigest(o);
    ok(r.status === 200 && t.length <= 600, 'saved line within the limit', [r.status, t.length, r.j && r.j.error]);
    ok(/OVER LIMIT/.test(t) && /40/.test(t) && /NOT ANSWERED/.test(t), 'the line keeps NOT ANSWERED and the OVER LIMIT for piece 40 (kind and piece number)', t);
    ok(row.includes('OVER LIMIT') && row.includes('NOT ANSWERED') && dg.includes('OVER LIMIT') && dg.includes('NOT ANSWERED'), 'Schedule row and team digest both carry them', [row.slice(0, 200)]);
    ok((o.multiItemCheck.checks || []).length === 40 && o.multiItemCheck.checks.some((c) => c.piece === 40 && c.over === 250), 'all 40 structured checks are saved on the order', (o.multiItemCheck.checks || []).length); }

  console.log('\n[10. round 3c: the COUNT SHORT / OVER LIMIT label depends on the cap and the order total, with and without a prefilled `over`, and matches the client]');
  { const CADMulti = require('../public/multi-item.js');
    const itemsN = (group, others) => [...Array.from({ length: group }, (_, i) => art(1000, { description: `framed prints (${i + 1} of ${group})` })), ...Array.from({ length: others }, (_, i) => art(500, { description: 'other ' + i }))];
    const lab = (o) => { const t = (o && o.multiItemCheck && o.multiItemCheck.text) || ''; return /COUNT SHORT/.test(t) ? 'COUNT SHORT' : /OVER LIMIT/.test(t) ? 'OVER LIMIT' : /NOT ANSWERED/.test(t) ? 'NOT ANSWERED' : t ? 'other' : 'none'; };
    const cases = [ // [group pieces, other pieces, check overrides, expected label]
      [2, 57, { n: 3 }, 'COUNT SHORT'], [2, 58, { n: 3 }, 'OVER LIMIT'], [2, 57, { n: 3, over: 3, short: true }, 'COUNT SHORT'], [2, 58, { n: 3, over: 3, short: true }, 'OVER LIMIT'],
      [1, 0, { n: 100, pieces: 1, desc: '100 prints' }, 'OVER LIMIT'], [1, 0, { n: 100, over: 100, pieces: 1, desc: '100 prints' }, 'OVER LIMIT'], [1, 0, { n: 100, over: 100, short: true, pieces: 1 }, 'OVER LIMIT'],
      [60, 0, { n: 61, pieces: 60, desc: '61 prints' }, 'OVER LIMIT'], [59, 0, { n: 60, pieces: 59, desc: '60 prints' }, 'COUNT SHORT'], [59, 1, { n: 60, pieces: 59, desc: '60 prints' }, 'OVER LIMIT'],
      [2, 0, { n: 3 }, 'COUNT SHORT'] ]; // (an order of 61+ pieces is refused outright, section 8)
    for (const [g, others, over, want] of cases) {
      const c = chk({ choice: 'split', pieces: g, included: g, n: 3, ...over, desc: over.desc || '3 framed prints' });
      r = await post('/api/orders', body(D, { items: itemsN(g, others), multi_item_checks: [c] })); o = (r.j && r.j.order) || {};
      const clientLabel = (() => { const [n1] = CADMulti.normalize([{ ...c, included: g }], g + others); return /COUNT SHORT/.test(CADMulti.flagLine([n1])) ? 'COUNT SHORT' : /OVER LIMIT/.test(CADMulti.flagLine([n1])) ? 'OVER LIMIT' : 'none'; })();
      ok(r.status === 200 && lab(o) === want && clientLabel === want && o.status === 'pending_approval', `main: group ${g} + ${others} other = ${g + others} pieces, ${JSON.stringify(over).slice(0, 60)} => ${want} (server ${lab(o)}, client ${clientLabel}), held`, [r.status, o.status, lab(o), clientLabel, (o.multiItemCheck || {}).text]);
    }
    // an unresolved shortfall can never be paid; a normal one-piece order is not held and keeps its price
    r = await post('/api/orders', body(D, { quoteOnly: false, items: itemsN(2, 0), multi_item_checks: [chk({ choice: 'split', pieces: 2, included: 2, n: 3, desc: '3 framed prints' })] })); o = (r.j && r.j.order) || {};
    const pay2 = await post('/api/orders/' + o.id + '/pay', {}); ok(o.status === 'pending_approval' && pay2.status === 400, 'an unresolved shortfall goes to a quote and cannot be paid', [o.status, pay2.status]);
    r = await post('/api/orders', body(D, { quoteOnly: false })); o = (r.j && r.j.order) || {};
    ok(r.status === 200 && o.status === 'awaiting_payment' && !o.multiItemCheck && o.quote && o.quote.total === 250, 'a normal one-piece order is not held and checks out at the same price as 9ff6248 (want 250, total ' + (o.quote && o.quote.total) + ')', [r.status, o.status]); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
