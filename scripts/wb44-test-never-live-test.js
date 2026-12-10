/**
 * WB-44 (CAD-CHXS4Y, Dec 7 2026): a test order (Zelle requested, no payment, phone 333-333-3333, name "Alyssa Joy Ikaka") reached the
 * LIVE SCHEDULE 2026 because no test marker matched. Test orders and test sites must never write to the live spreadsheet.
 *   node scripts/wb44-test-never-live-test.js
 */
delete process.env.LIVE_PAYMENTS; delete process.env.TEST_ONLY_MOCK_AS_LIVE; delete process.env.RENDER; delete process.env.SHEETS_ALLOW_LIVE_LOCAL;
const fs = require('fs'); const path = require('path');
const S = require('../lib/schedule');
const sync = require('../lib/sheets-sync');
const { startBridge } = require('./mock-bridge');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m + (x !== undefined ? ' ' + JSON.stringify(x).slice(0, 300) : '')); } };
const base = (extra = {}) => ({ id: 'CAD-CHXS4Y', service: 'pickup_delivery', status: 'confirmed',
  contact: { name: 'Alyssa Joy Ikaka', email: 'alyssa.ikaka@gmail.com', phone: '3333333333' },
  pickup: { city: 'Los Angeles', contactName: 'Alyssa Joy Ikaka', contactPhone: '3333333333' }, dropoff: { city: 'San Francisco', contactName: 'Alyssa Joy Ikaka', contactPhone: '3333333333' },
  payment: { method: 'zelle', status: 'zelle_requested', amount: 355 }, quote: { total: 355, dueNow: 355, paymentPlan: 'full' }, schedule: { date: '2026-12-15', deliveryDate: '2026-12-16' }, items: [{ type: 'painting', description: 'canvas', w: 30, h: 40, d: 2, weight: 10, value: 500 }], notes: '', ...extra });
const real = () => base({ contact: { name: 'Jordan Real', email: 'jordan.real@gmail.com', phone: '916-441-2210' }, pickup: { contactName: 'Jordan Real', contactPhone: '916-441-2210' }, dropoff: { contactName: 'Ray R', contactPhone: '559-317-1188' } });

(async () => {
  console.log('\n[1] markers: the CHXS4Y shape is a test order; real orders are not');
  ok(S.isTestOrder(base()) === true, 'CAD-CHXS4Y shape (333-333-3333, Zelle requested) is a test order');
  ok(S.isTestPhone('(333) 333-3333') && S.isTestPhone('5555555555') && S.isTestPhone('1234567890') && S.isTestPhone('415-555-0199'), 'repeated-digit, 1234567890 and 555 phones are test phones');
  ok(!S.isTestPhone('916-441-2210') && !S.isTestPhone('818-522-1960') && !S.isTestPhone('619-990-4587'), 'real phones are not test phones');
  ok(S.isTestEmail('test@gmail.com') && S.isTestEmail('testing.cad@gmail.com') && S.isTestEmail('x@example.com'), 'test@ / testing. / example.com emails are test emails');
  ok(!S.isTestEmail('contestant@gmail.com') && !S.isTestEmail('jordan.real@gmail.com') && !S.isTestEmail('attest.x@gmail.com'), 'real emails are not test emails');
  ok(S.isTestOrder(real()) === false, 'a real Zelle order is not a test order (still goes to the live SCHEDULE)');

  console.log('\n[2] the site never sends live:true for a test order, or from a non-production host');
  ok(sync.liveAllowed({ action: 'order', test: true }, 'https://script.google.com/macros/s/x/exec') === false, 'test:true is never live');
  ok(sync.liveAllowed({ action: 'order', test: false }, 'https://script.google.com/macros/s/x/exec') === false, 'a local process (no RENDER) posting to the real /exec is never live');
  ok(sync.liveAllowed({ action: 'order', test: false }, 'http://127.0.0.1:8788/exec') === true, 'a local mock bridge may still test the live path');
  process.env.RENDER = 'true';
  ok(sync.liveAllowed({ action: 'order', test: false }, 'https://script.google.com/macros/s/x/exec') === true, 'on Render a real order is live');
  ok(sync.liveAllowed({ action: 'order', test: true }, 'https://script.google.com/macros/s/x/exec') === false, 'on Render a test order is still not live');
  delete process.env.RENDER;
  ok(sync.payloadFor(base(), 'confirmed').test === true && sync.payloadFor(real(), 'confirmed').test === false, 'payload test flag: CHXS4Y true, real false');

  console.log('\n[3] Code.gs refuses the live file even if the server says live:true');
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'real-schedule-2026-dec.json'), 'utf8')).rows;
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const bridge = await startBridge({ seed: copy(seed) });
  bridge.book.getSheetByName('SCHEDULE 2026').name = 'TEST SCHEDULE 2026';
  const live = bridge.addBook('LIVE-ID', copy(seed)); bridge.props.LIVE_SPREADSHEET_ID = 'LIVE-ID'; bridge.props.LIVE_TAB_NAME = 'SCHEDULE 2026';
  const rowsOf = (bk, tab, id) => { const sh = bk.getSheetByName(tab); return sh ? sh.cells.filter((r) => String(r[9] || '').includes(`ONLINE ORDER ${id} `)).length : 0; };
  const post = async (b) => { const r = await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ secret: bridge.secret, ...b }) }); return r.json(); };
  const days = (await post({ action: 'days' })); const day = ((days.days || []).find((d) => d.date >= '2027-01-01') || (days.days || [])[0] || {}).date || '2026-12-22';
  const order = (o) => { const legs = S.legsForOrder({ ...o, schedule: { date: day, deliveryDate: day } }); return { action: 'order', orderId: o.id, event: 'confirmed', status: 'confirmed', columns: S.COLUMNS, legs: legs.map((l) => l.leg), rows: legs.map(({ row }) => S.COLUMNS.map((c) => (row[c] === undefined ? '' : row[c]))), raw: JSON.stringify(o), live: true }; };
  // Even with a (buggy) test:false and live:true, the order itself says it is a test.
  // (Dec 10 2026, Dot's review: the bridge reroutes only the EXPLICIT staff signal: staffTest, set by the server only after the staff test link's
  // STAFF_TEST_TOKEN checked out. A typed team email or "TEST ORDER" note is not staff authentication. A guessed marker
  // such as 333-333-3333 or example.com is caught on the TEST site by lib/schedule.isTestOrder, and never moves a live client's job.)
  const t = await post({ ...order(base({ contact: { name: 'Alyssa Joy Ikaka', email: 'alyssa@californiaartdelivery.com', phone: '3333333333' }, notes: 'TEST ORDER', staffTest: true })), test: false });
  ok(t.ok === true, 'bridge accepted the CHXS4Y-shaped order', t);
  ok(rowsOf(live, 'SCHEDULE 2026', 'CAD-CHXS4Y') === 0 && rowsOf(live, 'SCHEDULE 2027', 'CAD-CHXS4Y') === 0, 'CAD-CHXS4Y: ZERO rows on the live SCHEDULE');
  ok(rowsOf(bridge.book, 'TEST SCHEDULE 2026', 'CAD-CHXS4Y') > 0, 'CAD-CHXS4Y: rows are on the TEST copy');
  const t2 = await post({ ...order(base({ id: 'CAD-QAMAIL', contact: { name: 'Pat Q', email: 'qa-pat@example.com', phone: '916-441-2210' }, notes: 'TEST ORDER', staffTest: true, pickup: {}, dropoff: {} })), test: false });
  ok(t2.ok && rowsOf(live, 'SCHEDULE 2026', 'CAD-QAMAIL') === 0 && rowsOf(live, 'SCHEDULE 2027', 'CAD-QAMAIL') === 0, 'a staff-link test (staffTest) with test:false never reaches the live file');
  const t2b = await post({ ...order(base({ id: 'CAD-TYPEDT', contact: { name: 'Kaila R', email: 'kaila@californiaartdelivery.com', phone: '916-441-2211' }, notes: 'TEST ORDER', pickup: {}, dropoff: {} })), test: false });
  ok(t2b.ok && rowsOf(live, 'SCHEDULE 2026', 'CAD-TYPEDT') + rowsOf(live, 'SCHEDULE 2027', 'CAD-TYPEDT') > 0 && rowsOf(bridge.book, 'TEST SCHEDULE 2026', 'CAD-TYPEDT') === 0, 'REGRESSION (Dot): a typed team email + TEST ORDER note WITHOUT the staff link is a real order and reaches the live SCHEDULE');
  const t3 = await post({ ...order(base({ id: 'CAD-GUESSD', contact: { name: 'Pat G', email: 'pat.g@example.com', phone: '(415) 555-0199' }, pickup: {}, dropoff: {} })), test: false });
  ok(t3.ok && rowsOf(live, 'SCHEDULE 2026', 'CAD-GUESSD') + rowsOf(live, 'SCHEDULE 2027', 'CAD-GUESSD') > 0 && rowsOf(bridge.book, 'TEST SCHEDULE 2026', 'CAD-GUESSD') === 0, 'a GUESSED marker only (example.com + 555 phone) with test:false is NOT rerouted by the bridge: a real client is never silently moved to the TEST copy');
  const r1 = await post({ ...order({ ...real(), id: 'CAD-REAL1' }), test: false });
  ok(r1.ok === true && rowsOf(live, 'SCHEDULE 2026', 'CAD-REAL1') + rowsOf(live, 'SCHEDULE 2027', 'CAD-REAL1') > 0 && rowsOf(bridge.book, 'TEST SCHEDULE 2026', 'CAD-REAL1') === 0, 'a real order still goes to the live SCHEDULE', r1);
  bridge.props.LIVE_ALLOWED_ORIGIN = 'https://cad-ordering-test.onrender.com';
  await post({ ...order({ ...real(), id: 'CAD-REAL2' }), test: false, origin: 'http://localhost:3000' });
  ok(rowsOf(live, 'SCHEDULE 2026', 'CAD-REAL2') + rowsOf(live, 'SCHEDULE 2027', 'CAD-REAL2') === 0 && rowsOf(bridge.book, 'TEST SCHEDULE 2026', 'CAD-REAL2') > 0, 'LIVE_ALLOWED_ORIGIN set: a post from another origin reaches only the TEST copy');
  await post({ ...order({ ...real(), id: 'CAD-REAL3' }), test: false, origin: 'https://cad-ordering-test.onrender.com/' });
  ok(rowsOf(live, 'SCHEDULE 2026', 'CAD-REAL3') + rowsOf(live, 'SCHEDULE 2027', 'CAD-REAL3') > 0, 'LIVE_ALLOWED_ORIGIN set: the production origin is still live');
  await bridge.close();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
