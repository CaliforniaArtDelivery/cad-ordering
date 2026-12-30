#!/usr/bin/env node
/**
 * Staff-entered vs customer-entered cart price controls (Dec 29 2026).
 * Every saved cart or quote has one firm, non-zero total that matches the on-screen quote,
 * including Declared Value Protection, with no ranges. Sequential clients in one browser
 * keep separate cart IDs. Discounts never reduce protection or the high-value charge.
 *   node scripts/cart-price-controls-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startBridge } = require('./mock-bridge');
const { quote } = require('../lib/pricing');
const AS = require('../lib/abandoned-sched');
const TRAILER = require('../public/trailer-fit');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.006;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4900 + Math.floor(Math.random() * 80);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = 'cart-price-admin-key-012345';
const post = async (p, b, h = {}) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const get = async (p, h = {}) => { const r = await fetch(BASE + p, { headers: h }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };

const stop = (street, city, zip, extra = {}) => ({ street, city, state: 'CA', zip, contactName: 'Pat', contactPhone: '310-555-0110', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes', ...extra });
const art = (o = {}) => ({ type: 'painting', framed: 'no', glazing: 'no', w: 30, h: 40, d: 2, value: 12344, description: 'Canvas', ...o });
const job = (over = {}) => ({
  service: 'pickup_delivery',
  items: [art()],
  pickup: stop('2 Henry Adams St', 'San Francisco', '94103'),
  dropoff: stop('1 Main St', 'San Francisco', '94110'),
  contact: { name: 'Casey Customer', email: 'casey.customer@example.com', phone: '310-555-0144', clientType: 'Collector' },
  ...over,
});

(async () => {
  console.log('\n[1] Pricing: firm totals, protection never discounted');
  const customer = quote(job());
  ok(customer.total === 323.44 && customer.protection && customer.protection.amount === 123.44 && !customer.quoteRange, 'customer painting quote is one firm $323.44 including $123.44 Declared Value Protection', customer);
  const staff = quote(job({ contact: { name: 'Staff Entry', email: 'staff.entry@example.com', phone: '415-555-0199' } }));
  ok(staff.total === customer.total && staff.protection.amount === customer.protection.amount, 'staff-entered and customer-entered quotes match for the same scope', { staff: staff.total, customer: customer.total });

  const jt = quote(job({ discountCode: 'JT' }));
  ok(jt.discount && jt.discount.applied && jt.protection.amount === 123.44 && near(jt.discount.amount, 50) && jt.total === 273.44, 'JT 25% comes off the $200 moving price only; Declared Value Protection stays $123.44; total $273.44', { total: jt.total, prot: jt.protection && jt.protection.amount, off: jt.discount && jt.discount.amount });
  const hv = quote(job({ items: [art({ value: 60000 })] }));
  const hvJt = quote(job({ items: [art({ value: 60000 })], discountCode: 'JT' }));
  ok(hv.total === 650 && hvJt.total === 600 && hvJt.discount.amount === 50, 'over $50,000: JT does not reduce the $450 high-value charge ($650 → $600)', { hv: hv.total, hvJt: hvJt.total, off: hvJt.discount && hvJt.discount.amount });

  const rush = quote(job({ rush: true }));
  ok(rush.paymentPlan === 'quote' && rush.total === 323.44 && rush.dueNow === 0 && !rush.quoteRange, 'rush quote keeps one firm $323.44 total, not a 1.5×–2× range', rush);
  const missing = quote(job({ items: [art({ value: '' })] }));
  ok(missing.missingDeclaredValue === true && !missing.protection, 'a missing declared value is flagged and does not invent a protection amount', missing);

  const oversize = quote(job({ items: [art({ w: 104, h: 94, d: 8, value: 5000 })] }));
  ok(oversize.paymentPlan === 'quote' && oversize.total === 350 && oversize.protection.amount === 50 && !oversize.quoteRange, 'oversize piece still carries one firm total including protection', oversize);
  ok(oversize.quoteNote.includes(TRAILER.CLIENT_NOTE) && !/van|trailer|vehicle/i.test(oversize.quoteNote), 'single oversize piece uses Chad’s vague custom-quote wording', oversize.quoteNote);
  const two = quote(job({ items: [art({ w: 104, h: 94, d: 8, value: 5000 }), art({ value: 2000 })] }));
  ok(two.quoteNote.includes(TRAILER.CLIENT_NOTE_PLURAL) && !/van|trailer|vehicle/i.test(two.quoteNote), 'multiple pieces use the plural custom-quote wording', two.quoteNote);
  ok(TRAILER.CLIENT_NOTE === 'Due to its size, this piece requires a custom quote. Our team will review the details and send you a quote. Nothing is charged until you authorize payment.', 'singular client note is exact');
  ok(TRAILER.CLIENT_NOTE_PLURAL === 'Due to their size, one or more pieces require a custom quote. Our team will review the details and send you a quote. Nothing is charged until you authorize payment.', 'plural client note is exact');

  console.log('\n[2] Saved carts, sequential clients, sheet and email totals');
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed: seed.map((r) => r.slice()) });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  const sfSeed = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'abandoned-schedfmt-seed.json'), 'utf8'));
  const TAB = 'ABANDONED CARTS (Schedule Format)';
  bridge.book._mk(TAB, sfSeed.slice(0, 2), 200, 37);
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-cartprice-'));
  const env = { ...process.env, PORT: String(PORT), STORAGE_DIR: storage, TEST_MODE: '1', ADMIN_KEY: ADMIN, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1',
    SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250', SHEETS_BACKOFF_SCALE: '0.01', ABANDON_MS: '1500', DRAFTS_PUMP_MS: '400', SHEET_DAYS_FIXTURE: 'catalog' };
  delete env.STRIPE_SECRET_KEY; delete env.LIVE_PAYMENTS;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }

    const saveCart = async (id, body, who) => {
      const q = await post('/api/quote', { ...body, captureId: id });
      const d = await post('/api/drafts', { id, flow: 'cad', name: who.name, phone: who.phone, email: who.email, city: 'San Francisco to San Francisco', step: 'Review & pay', rank: 800, pieces: '1 piece: Canvas 30×40' });
      return { q, d };
    };

    const C1 = 'dcartpriceclientone1';
    const cust = await saveCart(C1, job(), { name: 'Casey Customer', phone: '310-555-0144', email: 'casey.customer@example.com' });
    ok(cust.q.j.total === 323.44 && cust.d.j.ok, 'customer cart quoted and saved', { total: cust.q.j && cust.q.j.total, draft: cust.d.j });
    let L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    let d1 = (L.j.drafts || []).find((x) => x.id === C1);
    ok(d1 && d1.quote && d1.quote.total === 323.44 && d1.quote.totalText === '$323.44' && !d1.quote.quoteRange, 'saved customer cart has one firm $323.44 total, no range', d1 && d1.quote);
    ok(d1 && /Declared Value Protection \$123.44/.test(d1.quote.breakdown) && /Total \$323.44/.test(d1.quote.breakdown), 'saved breakdown includes protection and the firm total', d1 && d1.quote && d1.quote.breakdown);

    const staffBody = job({ contact: { name: 'Riley Staffcart', email: 'riley.staffcart@example.com', phone: '415-555-0166', clientType: 'Gallery' }, discountCode: 'JT' });
    const S1 = 'dcartpriceclienttwo2';
    const st = await saveCart(S1, staffBody, { name: 'Riley Staffcart', phone: '415-555-0166', email: 'riley.staffcart@example.com' });
    ok(st.q.j.total === 273.44 && st.q.j.protection.amount === 123.44, 'staff-entered JT cart stays $273.44 with $123.44 protection', { total: st.q.j.total, prot: st.q.j.protection });
    L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    const dStaff = (L.j.drafts || []).find((x) => x.id === S1);
    ok(dStaff && dStaff.quote && dStaff.quote.total === 273.44 && dStaff.quote.totalText === '$273.44', 'staff cart saved total matches the on-screen $273.44', dStaff && dStaff.quote);

    // Same browser, second client reuses the first capture id: the first cart must survive.
    const overwrite = await post('/api/drafts', { id: C1, flow: 'cad', name: 'Riley Staffcart', phone: '415-555-0166', email: 'riley.staffcart@example.com', city: 'Oakland to Berkeley', step: 'Review & pay', rank: 800, pieces: '1 piece: Canvas' });
    ok(overwrite.j && overwrite.j.ok && overwrite.j.id && overwrite.j.id !== C1, 'a second client on the same capture id gets a new stable ID', overwrite.j);
    L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    d1 = (L.j.drafts || []).find((x) => x.id === C1);
    const d2 = (L.j.drafts || []).find((x) => x.id === overwrite.j.id);
    ok(d1 && d1.name === 'Casey Customer' && d1.quote && d1.quote.total === 323.44, 'first client cart is not overwritten', d1 && { name: d1.name, total: d1.quote && d1.quote.total });
    ok(d2 && d2.name === 'Riley Staffcart', 'second client cart is stored under its own ID', d2 && d2.name);

    const rushId = 'dcartpricerushquote3';
    const rq = await saveCart(rushId, job({ rush: true, contact: { name: 'Rush Client', email: 'rush.client@example.com', phone: '510-555-0133' } }), { name: 'Rush Client', phone: '510-555-0133', email: 'rush.client@example.com' });
    L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    const dRush = (L.j.drafts || []).find((x) => x.id === rushId);
    ok(rq.q.j.total === 323.44 && dRush && dRush.quote.total === 323.44 && !/–/.test(dRush.quote.totalText || ''), 'rush cart saves the firm $323.44 total, not a range', dRush && dRush.quote);

    const missId = 'dcartpricemissingval';
    await post('/api/quote', { ...job({ items: [art({ value: '' })], contact: { name: 'No Value', email: 'novalue.client@example.com', phone: '650-555-0122' } }), captureId: missId });
    await post('/api/drafts', { id: missId, flow: 'cad', name: 'No Value', phone: '650-555-0122', email: 'novalue.client@example.com', city: 'San Francisco to San Francisco', step: 'What', rank: 100, pieces: '1 piece: Canvas' });
    L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    const dMiss = (L.j.drafts || []).find((x) => x.id === missId);
    ok(!dMiss || !dMiss.quote || !(dMiss.quote.total > 0) || dMiss.quote.missingDeclaredValue, 'a cart with a missing piece value does not save a priced total that dropped protection', dMiss && dMiss.quote);

    const created = await post('/api/orders', {
      ...job({ quoteOnly: true, contact: { name: 'Quote Request', email: 'quote.request@example.com', phone: '415-555-0188' } }),
      payer: 'me', schedule: { date: '', deliveryDate: '', timePref: 'none', deliveryTimePref: 'none' },
    });
    ok(created.status === 200 && created.j.quote && created.j.quote.total === 323.44 && created.j.quote.dueNow === 0, 'quote request keeps the firm $323.44 total and charges nothing now', created.j && created.j.quote);
    const qid = created.j && created.j.id;
    let rows = [];
    for (let i = 0; i < 30; i++) {
      const sh = bridge.sheet(TAB);
      rows = (sh && sh.cells || []).map((row, n) => ({ row, n })).filter((x) => x.n >= 2 && (String(x.row[9] || '').includes(qid) || String(x.row[36] || '').includes(qid)));
      if (rows.length) break;
      await sleep(150);
    }
    const amt = String((rows[0] && rows[0].row[30]) || '');
    const notes = String((rows[0] && rows[0].row[9]) || '');
    ok(rows.length >= 1 && /\$323.44/.test(amt) && !/Suggested range|–/.test(amt + notes) && !/\$0/.test(amt), 'ABANDONED CARTS Amount Due is the firm $323.44, not $0 or a range', { amt, notes: notes.slice(0, 240) });
    ok(/CUSTOM QUOTE REQUIRED/.test(notes), 'team-facing CUSTOM QUOTE REQUIRED label is unchanged');
    const team = bridge.mails.find((m) => /CUSTOM QUOTE REQUIRED/.test(m.subject) && qid && m.subject.includes(qid));
    ok(team && /Estimate \$323.44/.test(team.body) && !/Suggested range/.test(team.body) && !/\$0\.00/.test(team.body), 'team email estimate matches the firm $323.44 total', team && team.body.slice(0, 400));
    ok(AS.estimateText({ quote: created.j.quote, items: job().items }) === 'Estimate $323.44', 'estimateText is the firm total');

    const html = await (await fetch(BASE + '/trailer-fit.js')).text();
    ok(html.includes(TRAILER.CLIENT_NOTE) && html.includes(TRAILER.CLIENT_NOTE_PLURAL) && !/standard van and enclosed trailer/.test(html), 'served trailer-fit.js uses the vague client wording');
  } finally {
    child.kill();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
