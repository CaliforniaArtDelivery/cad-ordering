/**
 * Go-live safeguards (Chad t2162u; round table CAD-GOLIVE-ROUNDTABLE-001, Nov 29 2026). Proves, on the real server code:
 *   1. A QA-marked order (the EXPLICIT staff signal: placed through the staff test link, whose STAFF_TEST_TOKEN the server checks;
 *      a typed team / QA email, a "TEST ORDER" note, a 555 phone or the word "test" never count, Dec 10 2026) can never create a LIVE Stripe Checkout Session.
 *      With live payments on, such a test order gets the no-charge test checkout instead (main site, Paloma's, dedicated trips,
 *      pay-later) and goes to the TEST copy with [TEST SITE] alerts; a client-sent qa flag alone is refused (Chad, Nov 30 2026).
 *   2. At final submission and again before checkout, the date / route day / time window is re-checked against the CURRENT schedule;
 *      a date closed after the customer picked it is refused with a prompt to pick again (main flow and Paloma's).
 *   3. Duplicate submissions, repeat taps on Pay and duplicate Stripe webhook events create one order, one Checkout Session,
 *      one set of SCHEDULE rows and one team alert.
 *   4. A failed SCHEDULE write after a paid order is retried, the CAD inbox is alerted on the first failure with the full order,
 *      and a "now on the SCHEDULE" note follows when the retry lands.
 * Offline: LIVE_PAYMENTS=1 with a fake live key and an in-process Stripe stand-in (scripts/fixtures/fake-stripe-preload.js), the
 * mock bridge running Code.gs unchanged on in-memory sheets. Never touches Stripe, Google or the real SCHEDULE.
 *   node scripts/golive-safeguards-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { startBridge } = require('./mock-bridge');
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(150); } return false; };

console.log('\n[A] Pure checks');
process.env.TEST_ONLY_MOCK_AS_LIVE = '1'; // the sheet-routing bypass must NOT weaken the payment guard
const G = require('../lib/golive-guards');
const SC = require('../lib/stripe-checkout');
const realO = { id: 'CAD-REAL1', service: 'pickup_delivery', contact: { name: 'Jane Rivera', email: 'jane.rivera@gmail.com', phone: '310-824-1190' }, pickup: { contactPhone: '310-824-1190' }, dropoff: { contactPhone: '424-208-7731' }, notes: 'Gate code at the side door.', quote: { dueNow: 425 }, serviceLabel: 'Pickup + Delivery' };
const variants = {
  'staff link (staffTest), real-looking details': { staffTest: true },
  'staff link + team email': { contact: { ...realO.contact, email: 'kaila@californiaartdelivery.com' }, notes: 'TEST ORDER kaila', staffTest: true },
  'staff link + lockedinmethod email': { contact: { ...realO.contact, email: 'chad@lockedinmethod.com' }, staffTest: true },
  'qa flag stored at creation': { qa: true },
  "Paloma's staff link": { partnerOrder: true, contact: { name: 'Pat Client', email: 'pat@example.com', phone: '831-624-1111' }, staffTest: true },
};
// GUESSED markers (Dot's review, Dec 10 2026): on their own they never mark an order or give the free test checkout, even on the payer.
const guessedVariants = {
  '@example.com email': { contact: { ...realO.contact, email: 'qa-golive@example.com' } },
  '555 phone': { contact: { ...realO.contact, phone: '(415) 555-0199' } },
  '"not a real job" note': { notes: 'QA check, not a real job.' },
  'TEST ORDER note alone': { notes: 'TEST ORDER please ignore' },
  // REGRESSION (Dot, Dec 10 2026): typed by a signed-out shopper, these are NOT staff authentication.
  'typed team email + TEST ORDER (no staff link)': { contact: { ...realO.contact, email: 'kaila@californiaartdelivery.com' }, notes: 'TEST ORDER kaila' },
  'typed qa email + TEST ORDER (no staff link)': { contact: { ...realO.contact, email: 'qa-golive@example.com' }, notes: 'TEST ORDER please ignore' },
  'typed staffTest:"true" string': { staffTest: 'true', notes: 'TEST ORDER' },
  '"Kaila Test" name': { contact: { ...realO.contact, name: 'Kaila Test' } },
  '"Test" name': { contact: { ...realO.contact, name: 'Test' } },
};
// A team member posing as a real client with her own phone / email (Kaila, Nov 30 6:20 PM PT, CAD-42KDCH) is NOT a test marker:
// pay-now must reach real Stripe Checkout. Only 555 phones, QA emails, a "Test" name, or a TEST ORDER / not a real job note are.
const teamOwn = { contact: { name: 'kaila', email: 'lhianngonzales@gmail.com', phone: '+639289035891' }, pickup: { contactName: 'kaila', contactPhone: '+639289035891' }, dropoff: { contactName: 'kaila', contactPhone: '+639289035891' } };
ok(G.qaMarkers(realO).length === 0, 'a real order has no QA markers', G.qaMarkers(realO));
// Test-capture fix (Chad t550u, Dec 10 2026; CAD-HEIGZL): recipient / pickup contact details are NOT the payer's, so they never mark an order as a test.
{
  const notPayer = { '555 site-contact phone': { dropoff: { contactPhone: '310-555-0110' } }, 'pickup name "Kaila Test"': { pickup: { contactName: 'Kaila Test', contactPhone: '310-824-1190' } } };
  for (const [k, v] of Object.entries(notPayer)) ok(G.qaMarkers({ ...realO, ...v }).length === 0 && G.liveCheckoutBlock({ ...realO, ...v }, true) === '', `not a test marker any more (recipient / pickup contact, not the payer): ${k}`, G.qaMarkers({ ...realO, ...v }));
}
for (const [k, v] of Object.entries(variants)) ok(G.qaMarkers({ ...realO, ...v }).length > 0, `QA marker found: ${k}`);
for (const [k, v] of Object.entries(guessedVariants)) ok(G.qaMarkers({ ...realO, ...v }).length === 0 && G.liveCheckoutBlock({ ...realO, ...v }, true) === '' && !G.liveTestCheckout({ ...realO, ...v }, true), `guessed marker is NOT a QA marker, never a free test checkout (live): ${k}`);
ok(G.liveCheckoutBlock({ ...realO, ...variants['staff link (staffTest), real-looking details'] }, true) !== '' && G.liveCheckoutBlock({ ...realO, ...variants['staff link (staffTest), real-looking details'] }, false) === '', 'the block applies to LIVE checkouts only (test-key checkouts are not real money)');
let threw = null; try { SC.sessionParams({ ...realO, ...variants['staff link (staffTest), real-looking details'] }, { baseUrl: 'https://x', currency: 'usd', companyName: 'CAD', live: true }); } catch (e) { threw = e; }
ok(threw && threw.qaBlocked, 'sessionParams itself refuses live params for a QA order (defence in depth), even with TEST_ONLY_MOCK_AS_LIVE set');
ok(!!SC.sessionParams(realO, { baseUrl: 'https://x', currency: 'usd', companyName: 'CAD', live: true }).line_items, 'sessionParams builds live params for a real order');
ok(G.staleDateError(['contact', 'another date (we don’t run routes on that holiday)']) && G.staleDateError(['FULL: that date just filled up']) && !G.staleDateError(['contact', 'pickup contact']), 'date errors are recognized as "pick again"; other missing fields are not');
ok(G.onlyDateErrors(['FULL: that date just filled up']) && !G.onlyDateErrors(['an available route day for that address', 'a wall piece over 400 lb']), '"pick again" only when the date is the whole problem (a weight limit keeps its own message)');
delete process.env.TEST_ONLY_MOCK_AS_LIVE;
// After go-live the team keeps testing (Chad, Nov 30 2026): test markers from the order's own details give the no-charge test checkout.
for (const k of ['staff link (staffTest), real-looking details', 'staff link + team email', 'staff link + lockedinmethod email', "Paloma's staff link"])
  ok(G.liveTestCheckout({ ...realO, ...variants[k] }, true) && !G.liveTestCheckout({ ...realO, ...variants[k] }, false), `live + ${k} => no-charge test checkout (live only)`);
ok(!G.liveTestCheckout(realO, true), 'live + real order => real Stripe checkout, never the test checkout');
ok(!G.liveTestCheckout({ ...realO, ...teamOwn }, true) && G.qaMarkers({ ...realO, ...teamOwn }).length === 0 && G.liveCheckoutBlock({ ...realO, ...teamOwn }, true) === '', 'live + a team member\'s own phone/email (no test marker) => real Stripe checkout, not the test checkout and not blocked');
ok(!G.liveTestCheckout({ ...realO, contact: { ...realO.contact, name: 'Testa' } }, true) && G.testMarkers({ ...realO, contact: { ...realO.contact, name: 'Testa' } }).length === 0, '"Testa" is not a test order and does not get the test checkout');
ok(G.guessedMarkerHits({ ...realO, contact: { ...realO.contact, name: 'Kaila Test' } })[0].marker === 'the word "test" in the name' && G.testMarkers({ ...realO, contact: { ...realO.contact, name: 'Kaila Test' } }).length === 0, '"Kaila Test" is only a guessed (suspicious) name marker, never test mode');
ok(G.guessedMarkerHits({ ...realO, contact: { ...realO.contact, name: 'Test' } }).length === 1 && G.testMarkers({ ...realO, contact: { ...realO.contact, name: 'Test' } }).length === 0, '"Test" is only a guessed (suspicious) name marker, never test mode');
ok(!G.liveTestCheckout({ ...realO, qa: true }, true) && !G.liveTestCheckout({ ...realO, qaMarked: true, payment: { method: 'mock_card', ref: 'mock_x' } }, true), 'a qa flag or an old mock payment alone (no 555 / test email / TEST ORDER) never gets the free test checkout');
{
  const S = require('../lib/schedule');
  const keepLive = process.env.LIVE_PAYMENTS;
  process.env.LIVE_PAYMENTS = '1';
  ok(S.isTestOrder({ ...realO, ...variants['staff link + team email'] }) && S.isTestOrder({ ...realO, payment: { method: 'mock_card', ref: 'mock_test_1' } }), 'live: the explicit staff signal (and any mock payment) sends the order to the TEST copy');
  ok(!S.isTestOrder({ ...realO, ...guessedVariants['555 phone'] }) && !S.isTestOrder({ ...realO, delivery: { phone: '831-555-0100' } }), 'live: a guessed marker (555 phone) never sends a real client to the TEST copy');
  ok(!S.isTestOrder(realO), 'live: a real order goes to the real SCHEDULE');
  if (keepLive === undefined) delete process.env.LIVE_PAYMENTS; else process.env.LIVE_PAYMENTS = keepLive;
  ok(!S.isTestOrder({ ...realO, payment: { method: 'mock_card', ref: 'mock_1' } }), 'not live: a real client on the test checkout stays a real job (unchanged)');
}
{
  const sp = SC.sessionParams(realO, { baseUrl: 'https://x', currency: 'usd', companyName: 'CAD', live: true });
  ok(JSON.stringify(sp.allowed_payment_method_types) === JSON.stringify(['card', 'us_bank_account']) && !('payment_method_types' in sp), 'main-site live Checkout offers card (Apple Pay / Google Pay come with card) and US bank account (ACH)');
  ok(sp.line_items.length === 1 && sp.line_items[0].price_data.unit_amount === 42500 && !sp.payment_intent_data?.application_fee_amount, 'one line item for the amount due, no surcharge or extra fee line');
}

(async () => {
  console.log('\n[2-fail-closed] No fresh schedule => no booking or charge');
  {
    const SD = require('../lib/sheet-days');
    const keep = { u: process.env.SHEETS_WEBHOOK_URL, s: process.env.SHEETS_WEBHOOK_SECRET };
    process.env.SHEETS_WEBHOOK_URL = 'http://127.0.0.1:9/exec'; process.env.SHEETS_WEBHOOK_SECRET = 'x'; process.env.SUBMIT_SCHEDULE_WAIT_MS = '3000';
    SD._setForTests({ '2026-12-02': { routes: ['SF'], jobRows: 0 } }, { fetchedAt: Date.now() - 3 * 3600e3 });
    const r = await G.freshSchedule();
    ok(r.refreshed === true && r.ok === false, `calendar 3 h old and the sheet unreachable => freshSchedule ok:false (the server answers 503 "${G.SCHEDULE_UNAVAILABLE_MSG}")`);
    SD._setForTests({ '2026-12-02': { routes: ['SF'], jobRows: 0 } }, { fetchedAt: Date.now() });
    const r2 = await G.freshSchedule();
    ok(r2.ok === true && r2.refreshed === false, 'calendar read seconds ago => no extra read, ok:true');
    process.env.SHEETS_WEBHOOK_URL = keep.u || ''; process.env.SHEETS_WEBHOOK_SECRET = keep.s || ''; delete process.env.SUBMIT_SCHEDULE_WAIT_MS;
    if (!keep.u) delete process.env.SHEETS_WEBHOOK_URL; if (!keep.s) delete process.env.SHEETS_WEBHOOK_SECRET;
  }
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed });
  const year2027 = require('./fixtures/schedule-2027-ext');
  year2027.addScheduleYear(bridge, seed, { cycles: 10 });
  const liveBookObj = bridge.addBook('LIVE-SCHEDULE-MOCK', seed);
  const live2027 = year2027.rows2027(seed, { cycles: 10 });
  liveBookObj._mk('SCHEDULE 2027', live2027, live2027.length + 200, 36);
  bridge.props.LIVE_SPREADSHEET_ID = 'LIVE-SCHEDULE-MOCK';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-golive-'));
  const daysFile = path.join(tmp, 'days.json');
  // Schedule calendar stand-in: the weekly route catalog as sheet data (every route day open), written to a file the test can edit
  // the way Samantha edits the SCHEDULE (marking a day off after a customer picked it). Keep 2027 days: late December has no
  // remaining 2026 route days after the holiday closure.
  process.env.SHEET_DAYS_FIXTURE = 'catalog'; process.env.NODE_ENV = 'test';
  const SDx = require('../lib/sheet-days'); SDx.loadFixture();
  const daysSrc = { days: JSON.parse(JSON.stringify(SDx.days())) };
  delete process.env.SHEET_DAYS_FIXTURE;
  const writeDays = (mut) => { const j = JSON.parse(JSON.stringify(daysSrc)); const d = j.days || j; if (mut) mut(d); fs.writeFileSync(daysFile, JSON.stringify(j)); };
  writeDays();
  const stripeLog = path.join(tmp, 'stripe.jsonl'); fs.writeFileSync(stripeLog, '');
  const stripeCalls = (k) => fs.readFileSync(stripeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => !k || x.k === k).map((x) => ({ k: x.k, ...x.a }));
  const GTOKEN = 'golive-staff-test-token-0123456789';
  const PORT = 4800 + Math.floor(Math.random() * 150), BASE = `http://127.0.0.1:${PORT}`;
  const post = async (p, b, h = {}) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: typeof b === 'string' ? b : JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  const child = spawn('node', ['-r', './scripts/fixtures/fake-stripe-preload.js', 'server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env,
    PORT, STORAGE_DIR: tmp, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', TEST_MODE: '1',
    LIVE_PAYMENTS: '1', STRIPE_SECRET_KEY: 'sk_live_FAKEFORTESTSONLY0000', STRIPE_WEBHOOK_SECRET: 'whsec_fake', FAKE_STRIPE_LOG: stripeLog,
    ADMIN_KEY: 'golive-admin-key-0123456789abcdef', SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '200', SHEETS_BACKOFF_SCALE: '0.01', HOLD_MS: '600000',
    SHEET_DAYS_FIXTURE: daysFile, STAFF_TEST_TOKEN: GTOKEN, SUBMIT_SCHEDULE_MAX_AGE_MS: '300', TEST_ONLY_MOCK_AS_LIVE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    await sleep(800);
    const cfg = (await (await fetch(BASE + '/api/config')).json());
    ok(cfg.stripe === true && cfg.livemode === true && cfg.testMode === false, 'server is in LIVE payment mode for this test (fake live key, offline Stripe stand-in)', cfg);

    const site = (street, city, zip, phone = '310-824-1190') => ({ street, city, zip, state: 'CA', contactName: 'Jane Rivera', contactPhone: phone, accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' });
    const paint = (d, v) => ({ type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: v, description: d });
    let seq = 0;
    const body = (extra = {}) => ({ service: 'pickup_delivery', contact: { name: 'Jane Rivera', email: 'jane.rivera@gmail.com', phone: '310-824-1190', clientType: 'Collector' }, payer: 'me', notes: 'golive ' + (++seq) + ' ' + Date.now(),
      pickup: site('2001 Union St', 'San Francisco', '94123'), dropoff: site('3450 Sacramento St', 'San Francisco', '94118', '415-921-7731'), items: [paint('Oil on canvas', 5000)], ...extra });
    const av = (await post('/api/availability', body())).j;
    const days = (av && av.days || []).map((d) => d.date);
    ok(days.length >= 2, `dates offered from the schedule data (${days.slice(0, 4).join(', ')})`, av);
    const at = (i, extra = {}) => body({ schedule: { date: days[i], deliveryDate: days[i], timePref: 'none', deliveryTimePref: 'none' }, ...extra });

    console.log('\n[1] Test orders never create a LIVE Checkout Session: they get the no-charge test checkout and the TEST copy');
    const rowsIn = (bk, id) => { let n = 0; for (const sh of bk._sheets) n += sh.cells.filter((r) => r.some((v) => String(v || '').includes(id))).length; return n; };
    const testIds = [];
    const qaDay = { 'staff link + qa email': 0, 'staff link + team email': 0, 'staff link + lockedinmethod email': 1 };
    const qaCases = {
      'staff link + qa email': { contact: { name: 'QA Tester', email: 'qa-golive@example.com', phone: '415-221-0199', clientType: 'Collector' }, notes: 'TEST ORDER qa ' + Date.now(), staffTestToken: GTOKEN },
      'staff link + team email': { contact: { name: 'Kaila Rivera', email: 'kaila@californiaartdelivery.com', phone: '415-221-0198', clientType: 'Collector' }, notes: 'TEST ORDER kaila ' + Date.now(), staffTestToken: GTOKEN },
      'staff link + lockedinmethod email': { contact: { name: 'Chad C', email: 'chad@lockedinmethod.com', phone: '415-221-0197', clientType: 'Collector' }, notes: 'chad ' + Date.now(), staffTestToken: GTOKEN },
    };
    for (const [k, v] of Object.entries(qaCases)) {
      const c = await post('/api/orders', at(qaDay[k] || 0, v));
      ok(c.status === 200 && c.j.order && c.j.order.qa === true, `${k}: order is accepted and flagged qa:true`, [c.status, c.j && (c.j.error || c.j.status)]);
      const before = stripeCalls().length;
      const p = await post(`/api/orders/${c.j.id}/pay`, { method: 'stripe' });
      ok(p.status === 200 && !p.j.redirect && p.j.order && p.j.order.status === 'confirmed' && /^mock_card$/.test(p.j.order.payment.method) && p.j.order.payment.testOrder === true, `${k}: Pay uses the no-charge test checkout and books the test (${p.status} ${p.j && (p.j.error || (p.j.order && p.j.order.payment && p.j.order.payment.method))})`);
      ok(stripeCalls().length === before, `${k}: no Stripe call at all (no session, no customer)`);
      testIds.push(c.j.id);
    }
    {
      const f = await post('/api/orders', at(1, { qa: true, notes: 'client-sent flag only ' + Date.now() }));
      const before = stripeCalls().length;
      const p = await post(`/api/orders/${f.j.id}/pay`, { method: 'stripe' });
      ok(f.j.order && f.j.order.qa === true && p.status === 403 && p.j.qaBlocked && stripeCalls().length === before, `a client-sent qa flag with no test marker gets no free booking and no live charge (403, ${p.status})`);
    }
    ok(await waitFor(() => testIds.every((id) => rowsIn(bridge.book, id) > 0), 15000), 'test orders reach the TEST copy of the schedule');
    ok(testIds.every((id) => rowsIn(liveBookObj, id) === 0), 'and never the real SCHEDULE');
    ok(await waitFor(() => testIds.every((id) => bridge.mails.some((m) => m.subject === 'POSSIBLE REAL CLIENT – please call to verify: ' + id)), 8000), 'team alert for each test order: "POSSIBLE REAL CLIENT – please call to verify" (test-capture fix; replaces the old [TEST SITE] TEST ORDER alert)');
    ok(!bridge.mails.some((m) => testIds.some((id) => m.subject.includes(id)) && /NEW ONLINE ORDER/.test(m.subject)), 'no "NEW ONLINE ORDER" (real job) alert for a test order');

    console.log('\n[3a] Duplicate submission => one order');
    const dupBody = at(1);
    const d1 = await post('/api/orders', dupBody), d2 = await post('/api/orders', dupBody);
    ok(d1.status === 200 && d2.status === 200 && d1.j.id === d2.j.id && d2.j.duplicate === true, `same body twice returns the same order (${d1.j.id}, duplicate:${d2.j.duplicate})`);

    console.log('\n[1b + 3b] Real order: one LIVE session; repeat or simultaneous taps reuse it');
    const realId = d1.j.id;
    const before = stripeCalls('sessions.create').length;
    const [p1, p2] = await Promise.all([post(`/api/orders/${realId}/pay`, { method: 'stripe' }), post(`/api/orders/${realId}/pay`, { method: 'stripe' })]);
    const p3 = await post(`/api/orders/${realId}/pay`, { method: 'stripe' });
    const created = stripeCalls('sessions.create').slice(before);
    ok(p1.status === 200 && /checkout\.stripe\.test/.test(p1.j.redirect || ''), 'real order gets a checkout redirect', p1);
    ok(created.length === 1 && created[0].livemode === true && created[0].orderId === realId, realId + ' ' + JSON.stringify(created) + ' ' + `exactly one LIVE Checkout Session for two simultaneous taps + one repeat (${created.length})`);
    ok(p1.j.redirect === p2.j.redirect && p2.j.redirect === p3.j.redirect && p3.j.reused === true, 'all three taps get the same payment page');

    console.log('\n[3c] Duplicate Stripe webhook events => one SCHEDULE entry, one alert');
    const sess = created[0];
    const evt = (id, type = 'checkout.session.completed') => JSON.stringify({ id, type, livemode: true, data: { object: { id: sess.id, metadata: { orderId: realId, saveMethod: '0' }, payment_status: 'paid', amount_total: sess.amount } } });
    bridge.mails.length = 0;
    const w1 = await post('/api/stripe/webhook', evt('evt_golive_1'), { 'stripe-signature': 'fake-sig' });
    const w2 = await post('/api/stripe/webhook', evt('evt_golive_1'), { 'stripe-signature': 'fake-sig' });
    const w3 = await post('/api/stripe/webhook', evt('evt_golive_2'), { 'stripe-signature': 'fake-sig' }); // Stripe retry with a new id
    ok(w1.status === 200 && w2.status === 200 && w2.j.duplicate === true, 'second delivery of the same event id is acknowledged and ignored');
    ok(w3.status === 200, 'a different event for the same paid session is accepted (settlement is idempotent by order)');
    const order = async (id) => (await (await fetch(`${BASE}/api/orders/${id}`)).json()).order;
    ok(await waitFor(async () => (await order(realId)).scheduleStatus === 'saved', 15000), 'order is paid, confirmed and saved on the schedule from the webhook alone (no browser return)', await (async () => { const o = await order(realId); return { status: o.status, payment: o.payment, scheduleStatus: o.scheduleStatus, sync: (await (await fetch(BASE + '/api/sync-status')).json()) }; })());
    await sleep(2500);
    const countAll = (id) => { let n = 0; for (const bk of [bridge.book, liveBookObj]) for (const sh of bk._sheets) n += sh.cells.filter((r) => r.some((v) => String(v || '').includes(id))).length; return n; };
    const n1 = countAll(realId);
    await post('/api/stripe/webhook', evt('evt_golive_1'), { 'stripe-signature': 'fake-sig' });
    await post('/api/stripe/webhook', evt('evt_golive_3', 'checkout.session.async_payment_succeeded'), { 'stripe-signature': 'fake-sig' });
    await sleep(2500);
    const n2 = countAll(realId);
    ok(n1 >= 1 && n2 === n1, `SCHEDULE rows for the order: ${n1} after settlement, still ${n2} after more duplicate events`);
    const newAlerts = bridge.mails.filter((m) => new RegExp('NEW ONLINE ORDER.*' + realId).test(m.subject));
    ok(newAlerts.length === 1, `exactly one "NEW ONLINE ORDER" team alert (${newAlerts.length})`);
    const confs = bridge.mails.filter((m) => /jane\.rivera@gmail\.com/.test(m.to));
    ok(confs.length === 1, `exactly one customer confirmation email (${confs.length})`);

    console.log('\n[2] Revalidation against the CURRENT schedule at submission and before checkout');
    const r2 = await post('/api/orders', at(0));
    ok(r2.status === 200 && r2.j.status === 'awaiting_payment', `order on ${days[0]} accepted while the date is open`, [r2.status, r2.j && r2.j.error]);
    // Samantha marks that day off on the schedule after the customer picked it.
    writeDays((d) => { d[days[0]] = { ...(d[days[0]] || {}), off: true, offWhy: 'team off' }; });
    await sleep(500);
    const cBefore = stripeCalls('sessions.create').length;
    const pay2 = await post(`/api/orders/${r2.j.id}/pay`, { method: 'stripe' });
    ok(pay2.status === 409 && pay2.j.pickAgain && pay2.j.timeConflict && /no longer open on our schedule/.test(pay2.j.error) && /Nothing was charged/.test(pay2.j.error), `Pay on a date closed after booking is refused before any charge: "${pay2.j && pay2.j.error}"`);
    ok(stripeCalls('sessions.create').length === cBefore, 'no Checkout Session was created for the stale date');
    const fresh = await post('/api/orders', at(0, { notes: 'fresh submit ' + Date.now() }));
    ok(fresh.status === 409 && fresh.j.pickAgain && /pick another date/.test(fresh.j.error), `a new submission on the closed date is refused with a prompt to pick again (${fresh.status})`);
    const av2 = (await post('/api/availability', body())).j;
    ok(!(av2.days || []).some((d) => d.date === days[0]), 'and the closed date is no longer offered');
    writeDays(); await sleep(400);
    // Time window: Morning (9-10:30) is not offered on a day with fewer than 5 stops (Chad, Nov 25 2026); a stale Morning choice is refused.
    const tw = await post('/api/time-windows', at(0));
    const offered = ((tw.j && tw.j.pickup && tw.j.pickup.windows) || []).filter((w) => w.ok).map((w) => w.v);
    ok(offered.length > 0 && !offered.includes('morning'), `windows offered for ${days[0]}: ${offered.join(', ')} (no Morning)`);
    const t = await post('/api/orders', at(0, { notes: 'tw ' + Date.now(), schedule: { date: days[0], deliveryDate: days[0], timePref: 'morning', deliveryTimePref: 'none' } }));
    ok(t.status === 409 && t.j.timeConflict && /no longer fits our route/.test(t.j.error) && /Nothing has been charged/.test(t.j.error), `a time window the schedule does not offer is refused at submission (${t.status} "${t.j && t.j.error}")`);
    const tOk = await post('/api/orders', at(0, { notes: 'tw ok ' + Date.now(), schedule: { date: days[0], deliveryDate: days[0], timePref: offered[0], deliveryTimePref: 'none' } }));
    ok(tOk.status === 200, `an offered window (${offered[0]}) is accepted (${tOk.status} ${tOk.j && (tOk.j.error || tOk.j.status)})`);

    console.log("\n[2P + 1P + 3P] Paloma's partner flow");
    const palItem = (name) => ({ name, kind: 'Table Lamp', size: 'medium', value: 2500, qty: 1 });
    const palBase = (delivery = {}, extra = {}) => ({ placedBy: { name: 'Arnie' }, pickupLocation: 'salinas', courtesy: false, items: [palItem('Lamp')], payer: 'client', payMode: 'now',
      delivery: { name: 'Pat Client', phone: '(831) 624-1111', email: 'pat.client@gmail.com', street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921', notes: 'pal ' + Date.now() + Math.random(), ...delivery }, access: { mode: 'ground' }, ...extra });
    const pav = async (b) => { const a = await post('/api/palomas/availability', { ...b, leg: 'pickup' }); const pu = a.j.days[0].date; const d2 = await post('/api/palomas/availability', { ...b, leg: 'dropoff', pickupDate: pu }); return { pu, de: d2.j.days[0].date }; };
    const pb = palBase(); const pd = await pav(pb);
    const pbody = { ...pb, schedule: { date: pd.pu, deliveryDate: pd.de } };
    const po1 = await post('/api/palomas/orders', pbody), po2 = await post('/api/palomas/orders', pbody);
    ok(po1.status === 200 && po2.j.id === po1.j.id && po2.j.duplicate, `Paloma's duplicate submission returns the same order (${po1.j && (po1.j.id || po1.j.error)})`);
    const pq = palBase({ email: 'qa-pal@example.com', phone: '(831) 624-0123', notes: 'TEST ORDER pal ' + Date.now() });
    const pqd = await pav(pq);
    const pqo = await post('/api/palomas/orders', { ...pq, staffTestToken: GTOKEN, schedule: { date: pqd.pu, deliveryDate: pqd.de } });
    const cb = stripeCalls().length;
    const pqp = await post(`/api/orders/${pqo.j.id}/pay`, { method: 'card', card: '' });
    ok(pqo.j.order && pqo.j.order.qa === true && pqp.status === 200 && pqp.j.order && pqp.j.order.status === 'confirmed' && pqp.j.order.payment.testOrder === true && stripeCalls().length === cb, "Paloma's test order gets the no-charge test checkout with no Stripe call", [pqp.status, pqp.j]);
    ok(await waitFor(() => rowsIn(bridge.book, pqo.j.id) > 0, 15000) && rowsIn(liveBookObj, pqo.j.id) === 0, "Paloma's test order goes to the TEST copy, not the real SCHEDULE");
    {
      const pdb = palBase({ email: 'qa-pal-ded@example.com', phone: '(831) 624-0155', notes: 'TEST ORDER pal-ded ' + Date.now() }, { dedicatedPickup: true, dedicatedDelivery: true }); const pdd = await pav(pdb);
      const cd = stripeCalls().length;
      const pdo = await post('/api/palomas/orders', { ...pdb, staffTestToken: GTOKEN, schedule: { date: pdd.pu, deliveryDate: pdd.de } });
      const pdp = pdo.j && pdo.j.id && pdo.j.order && pdo.j.order.status === 'awaiting_payment' ? await post(`/api/orders/${pdo.j.id}/pay`, { method: 'card', card: '' }) : null;
      ok(pdo.status === 200 && pdo.j.order && pdo.j.order.dedicated && (!pdp || (pdp.status === 200 && pdp.j.order.payment.testOrder === true)) && stripeCalls().length === cd, `Paloma's dedicated-trip test order: no Stripe call (${pdo.j && pdo.j.order && pdo.j.order.status}${pdp ? ', paid via test checkout' : ''})`, [pdo.status, pdo.j && pdo.j.error, pdp && pdp.j]);
    }
    {
      const pl = palBase({ email: 'qa-pal-later@example.com', phone: '(831) 624-0144', notes: 'TEST ORDER pal-later ' + Date.now() }, { payMode: 'now', payLater: { method: 'cash' }, pin: 'Palomas' }); const pld = await pav(pl);
      const cl = stripeCalls().length;
      const plo = await post('/api/palomas/orders', { ...pl, staffTestToken: GTOKEN, schedule: { date: pld.pu, deliveryDate: pld.de } });
      ok(plo.status === 200 && plo.j.order && plo.j.order.status === 'confirmed' && plo.j.order.payment.status === 'pay_later', "Paloma's pay-later test order is booked (live payments on)", [plo.status, plo.j && (plo.j.error || plo.j.order && plo.j.order.status)]);
      ok(stripeCalls().length === cl && await waitFor(() => rowsIn(bridge.book, plo.j.id) > 0, 15000) && rowsIn(liveBookObj, plo.j.id) === 0, "Paloma's pay-later test order: no Stripe call, TEST copy only");
      const plp = await post(`/api/orders/${plo.j.id}/pay`, { method: 'card' });
      ok(plp.status === 409 && stripeCalls().length === cl, 'a later Pay call on that pay-later test order cannot charge (409)');
    }
    const pr = await post(`/api/orders/${po1.j.id}/pay`, { method: 'card' });
    const pr2 = await post(`/api/orders/${po1.j.id}/pay`, { method: 'card' });
    ok(pr.status === 200 && /checkout\.stripe\.test/.test(pr.j.redirect || '') && pr2.j.redirect === pr.j.redirect && pr2.j.reused, "Paloma's real order gets one LIVE session, a repeat tap reuses it");
    const ps2 = palBase({ street: '300 Ocean Ave' }); const psd = await pav(ps2);
    writeDays((d) => { d[psd.pu] = { ...(d[psd.pu] || {}), off: true, offWhy: 'team off' }; }); await sleep(500);
    const pstale = await post('/api/palomas/orders', { ...ps2, schedule: { date: psd.pu, deliveryDate: psd.de } });
    ok(pstale.status === 409 && pstale.j.pickAgain && /pick another date/.test(pstale.j.error), `Paloma's submission on a date closed after it was offered is refused with a prompt to pick again (${pstale.status})`);
    writeDays(); await sleep(400);

    console.log('\n[4] SCHEDULE write failure after a paid order: retry + CAD inbox alert + recovery note');
    const r4 = await post('/api/orders', at(1, { contact: { name: 'Morgan Lee', email: 'morgan.lee@gmail.com', phone: '310-824-2200', clientType: 'Collector' } }));
    ok(r4.status === 200, 'order created', [r4.status, r4.j && r4.j.error]);
    const pay4 = await post(`/api/orders/${r4.j.id}/pay`, { method: 'stripe' });
    const s4 = stripeCalls('sessions.create').find((x) => x.orderId === r4.j.id);
    ok(pay4.status === 200 && !!s4, 'live session created');
    bridge.mails.length = 0;
    bridge.setFault({ mode: 'fail500', count: 1 }); // the first schedule write fails (500 from the script)
    await post('/api/stripe/webhook', JSON.stringify({ id: 'evt_golive_fail', type: 'checkout.session.completed', livemode: true, data: { object: { id: s4.id, metadata: { orderId: r4.j.id }, payment_status: 'paid', amount_total: s4.amount } } }), { 'stripe-signature': 'fake-sig' });
    const gotAlert = await waitFor(() => bridge.mails.some((m) => /NOT on the SCHEDULE yet/.test(m.subject) && m.subject.includes(r4.j.id)), 12000);
    const al = bridge.mails.find((m) => /NOT on the SCHEDULE yet/.test(m.subject));
    ok(gotAlert, `alert on the FIRST failed write: "${al && al.subject}"`);
    ok(al && /contact@californiaartdelivery\.com/.test(al.to), `alert goes to the CAD inbox (${al && al.to})`);
    ok(al && /Morgan Lee/.test(al.body) && /morgan\.lee@gmail\.com/.test(al.body) && al.body.includes(days[1]) && /Oil on canvas/.test(al.body) && /stripe_card paid/.test(al.body), 'alert carries everything needed to enter the job by hand (client, dates, pieces, payment)');
    ok(await waitFor(async () => (await order(r4.j.id)).scheduleStatus === 'saved', 15000), 'the retry lands: order saved on the schedule');
    ok(await waitFor(() => bridge.mails.some((m) => /^Resolved: online order/.test(m.subject) && m.subject.includes(r4.j.id)), 8000), 'a "now on the SCHEDULE" note follows, so the team does not enter it twice');
    await sleep(1500);
    const n4 = countAll(r4.j.id);
    ok(n4 >= 1 && n4 <= 3, `order rows on the schedule after the retry: ${n4} (one set, not doubled)`);
    ok(!/STRIPE_SECRET_KEY refused/.test(out), 'server accepted the live-mode configuration');

    console.log('\n[1D] Dedicated trips (priced online, or a quote the team approves): test order => test checkout; real order => live Stripe');
    {
      const A = { 'x-admin-key': 'golive-admin-key-0123456789abcdef' };
      const ded = async (extra) => {
        let c = null;
        for (const d of ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-15', '2026-12-17', ...days]) {
          c = await post('/api/orders', body({ dedicatedPickup: true, dedicatedDelivery: true, schedule: { date: d, deliveryDate: d, timePref: 'none', deliveryTimePref: 'none' }, ...extra }));
          if (c.status === 200) break;
        }
        const ap = c.j && c.j.status === 'pending_approval' ? await post(`/api/admin/orders/${c.j.id}/approve`, { price: 650 }, A) : null;
        return { c, ap };
      };
      const t = await ded({ contact: { name: 'Kaila Rivera', email: 'kaila@californiaartdelivery.com', phone: '415-221-0196', clientType: 'Collector' }, notes: 'TEST ORDER dedicated ' + Date.now(), staffTestToken: GTOKEN });
      ok(t.c.status === 200 && t.c.j.order && t.c.j.order.dedicated && (!t.ap || t.ap.status === 200), `dedicated test order accepted (${t.c.j.status}${t.ap ? ', approved by the team' : ''})`, [t.c.status, t.c.j && (t.c.j.error || t.c.j.status), t.ap && t.ap.status, t.ap && t.ap.j && t.ap.j.error]);
      const b0 = stripeCalls().length;
      const tp = await post(`/api/orders/${t.c.j.id}/pay`, { method: 'stripe' });
      ok(tp.status === 200 && tp.j.order && tp.j.order.payment.testOrder === true && stripeCalls().length === b0, 'dedicated test order: paid through the no-charge test checkout, no Stripe call', [tp.status, tp.j && tp.j.error]);
      ok(await waitFor(() => rowsIn(bridge.book, t.c.j.id) > 0, 15000) && rowsIn(liveBookObj, t.c.j.id) === 0, 'dedicated test order: TEST copy only');
      const r = await ded({ notes: 'dedicated real ' + Date.now() });
      const b1 = stripeCalls('sessions.create').length;
      const rp = await post(`/api/orders/${r.c.j.id}/pay`, { method: 'stripe' });
      const made = stripeCalls('sessions.create').slice(b1);
      ok(rp.status === 200 && /checkout\.stripe\.test/.test(rp.j.redirect || '') && made.length === 1 && made[0].livemode === true && made[0].orderId === r.c.j.id && made[0].amount === Math.round(Number((r.ap ? 650 : r.c.j.quote.dueNow)) * 100), 'dedicated real order: one LIVE Checkout Session for the amount due', [rp.status, rp.j, made]);
    }

  } catch (e) { fail++; console.log('  FAIL: exception', e.stack); }
  finally { child.kill(); await bridge.close(); }
  if (fail) { console.log(out.split('\n').filter((l) => /error|fail/i.test(l)).slice(-15).join('\n')); console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
  console.log(`\n${pass} passed, 0 failed`);
})();
