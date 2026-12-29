#!/usr/bin/env node
/**
 * Quote / pencil-in requests (Chad t2694u, Dec 5 2026): land on "ABANDONED CARTS (Schedule Format)"
 * with a clear CUSTOM QUOTE REQUIRED flag, and the team email leads with that phrase and has no /admin path.
 * Confirmed/paid orders still go to SCHEDULE 2026; quote requests do not.
 * Mock bridge only — never the live sheet, never a real inbox, never a charge.
 *   node scripts/quote-request-tab-test.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { startBridge } = require('./mock-bridge');
const AS = require('../lib/abandoned-sched');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m, extra != null ? extra : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4800 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`, ADMIN = 'quotetab-admin-key-0123456789';
const post = async (p, b, h = {}) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const get = async (p, h = {}) => { const r = await fetch(BASE + p, { headers: h }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j, text: !j ? await r.clone().text().catch(() => '') : '' }; };
const TAB = 'ABANDONED CARTS (Schedule Format)';
const SF = { street: '700 32nd Ave', city: 'San Francisco', state: 'CA', zip: '94121', contactName: 'Test Client', contactPhone: '415-555-0142', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' };
const TRUCKEE = { street: '10050 Rodeo Rd', city: 'Truckee', state: 'CA', zip: '96161', contactName: 'Test Client', contactPhone: '530-555-0188', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' };
const paint = (over = {}) => ({ type: 'painting', framed: 'no', packed: 'crate', w: 84, h: 84, d: 8, weight: 75, value: 40000, description: 'Large painting already crated', ...over });

function findJob(sf, id) {
  return sf.cells.map((row, i) => ({ row, n: i + 1 }))
    .filter((x) => x.n >= 3 && (String(x.row[9] || '').includes(id) || String(x.row[36] || '').includes(id)));
}

(async () => {
  console.log('\n[0] Pure row builder');
  const sample = {
    id: 'CAD-PURE1', createdAt: '2026-12-05T18:00:00Z', status: 'pending_approval',
    service: 'pickup_delivery', serviceLabel: 'Pickup + Delivery', quoteOnly: true,
    contact: { name: 'Test Client', email: 'quote.test@example.com', phone: '415-555-0142' },
    pickup: SF, dropoff: TRUCKEE, items: [paint()],
    schedule: { date: '', deliveryDate: '', timePref: 'none', deliveryTimePref: 'none' },
    quote: { paymentPlan: 'quote', total: 800, regularTotal: 800, quoteRange: null },
  };
  const built = AS.quoteRequestRows(sample, { draftId: 'CAD-PURE1', why: ['remote area', 'possible Level 2'] });
  ok(built.length === 2 && built[0][5] === 'PU' && built[1][5] === 'DEL', 'builder: PU row directly above DEL row');
  ok(String(built[0][9]).startsWith(AS.QUOTE_TAG) && /Draft ID CAD-PURE1/.test(String(built[0][9])), 'builder: notes start with CUSTOM QUOTE REQUIRED and include Draft ID');
  ok(/700 32nd/.test(String(built[0][13])) && /94121/.test(String(built[0][13])) && /Truckee/.test(String(built[0][20])) && /96161/.test(String(built[0][20])), 'builder: full pickup and delivery addresses with ZIPs');
  ok(/84/.test(String(built[0][12])) && /75/.test(String(built[0][12])) && /40,000|40000/.test(String(built[0][12])), 'builder: piece dimensions, weight and value');
  ok(/\$800/.test(String(built[0][30])) && !/Suggested range|–/.test(String(built[0][30])), 'builder: firm quoted total in Amount Due');
  ok(String(built[0][6]) === AS.QUOTE_TAG && String(built[0][8]) === AS.QUOTE_TAG && String(built[0][31]) === AS.QUOTE_TAG && String(built[1][6]) === AS.QUOTE_TAG && String(built[1][8]) === AS.QUOTE_TAG && String(built[1][31]) === AS.QUOTE_TAG, 'builder: Job Assignments, Update Status, and Payment Status are CUSTOM QUOTE REQUIRED on both rows');
  ok(/CUSTOM QUOTE REQUIRED/.test(String(built[0][36])) && !built[1][36], 'builder: journey on the first row only leads with CUSTOM QUOTE REQUIRED');

  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed: seed.map((r) => r.slice()) });
  const sfSeed = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'abandoned-schedfmt-seed.json'), 'utf8'));
  const sf = bridge.book._mk(TAB, sfSeed.slice(0, 2), 200, 37);
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-quotetab-'));
  const env = { ...process.env, PORT, STORAGE_DIR: storage, TEST_MODE: '1', ADMIN_KEY: ADMIN, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', HELPER_HOLD_ORDERS: '0',
    SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '200', SHEETS_BACKOFF_SCALE: '0.01' };
  delete env.STRIPE_SECRET_KEY; delete env.LIVE_PAYMENTS;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }

    const snap26 = JSON.stringify(bridge.sheet('SCHEDULE 2026').cells);

    console.log('\n[1] CAD quote request (no date, remote, large piece) lands on the abandoned-carts tab');
    const created = await post('/api/orders', {
      service: 'pickup_delivery', pickup: SF, dropoff: TRUCKEE,
      contact: { name: 'Test Quote', email: 'quote.flow.test@example.com', phone: '415-555-0142', clientType: 'Collector' },
      payer: 'me', notes: '', items: [paint()], quoteOnly: true,
      schedule: { date: '', deliveryDate: '', timePref: 'none', deliveryTimePref: 'none' },
    });
    ok(created.status === 200 && created.j.id && created.j.status === 'pending_approval', `quote request created (${created.status} ${created.j && (created.j.id || created.j.error)})`);
    ok(created.j && created.j.order && !created.j.order.payment, 'nothing was charged');
    const id = created.j.id;
    let rows = [];
    for (let i = 0; i < 25; i++) {
      rows = findJob(sf, id);
      if (rows.length) break;
      await sleep(150);
    }
    ok(rows.length === 2 && rows[0].row[5] === 'PU' && rows[1].row[5] === 'DEL' && rows[1].n === rows[0].n + 1, `PU above DEL on ${TAB} at rows ${rows.map((x) => x.n).join(', ')} (got ${rows.length})`);
    const notes = String((rows[0] && rows[0].row[9]) || '');
    const pay = String((rows[0] && rows[0].row[31]) || '');
    const items = String((rows[0] && rows[0].row[12]) || '');
    ok(notes.startsWith(AS.QUOTE_TAG) && pay === AS.QUOTE_TAG && String(rows[0].row[6]) === AS.QUOTE_TAG && String(rows[0].row[8]) === AS.QUOTE_TAG && String(rows[1].row[6]) === AS.QUOTE_TAG && String(rows[1].row[8]) === AS.QUOTE_TAG && String(rows[1].row[31]) === AS.QUOTE_TAG, 'status/tag reads CUSTOM QUOTE REQUIRED on both visible and payment columns');
    const r0 = (rows[0] && rows[0].row) || [];
    ok(/Test Quote/.test(notes) && /415-555-0142|4155550142|\(415\) 555-0142/.test(notes + String(r0[16] || '') + String(r0[23] || '')) && /quote\.flow\.test@example\.com/.test(notes), 'row has client name, phone and email');
    ok(/94121/.test(String(r0[13] || '')) && /96161/.test(String(r0[20] || '')) && /San Francisco/.test(String(r0[13] || '')) && /Truckee/.test(String(r0[20] || '')), 'row has addresses and ZIPs');
    ok(/84/.test(items) && /75/.test(items) && /40,000|40000/.test(items), 'row has piece dimensions, weight and value');
    ok(/CUSTOM QUOTE REQUIRED/.test(notes) && (/customer requested a quote|quote/i.test(notes)), 'row says why it is a quote');
    if (!(/Preferred dates: none/.test(notes) && notes.includes('Order ID ' + id) && /Draft ID /.test(notes))) {
      console.log('   NOTES:', JSON.stringify(notes));
    }
    ok(/Preferred dates/.test(notes) && notes.includes(id) && /Draft ID /.test(notes), 'row has preferred dates, order id and Draft ID');
    ok(/Estimate \$|\$[0-9]/.test(notes + String(rows[0].row[30])) && !/Suggested range/.test(notes + String(rows[0].row[30])), 'row has one firm estimate, not a range');
    ok(JSON.stringify(bridge.sheet('SCHEDULE 2026').cells) === snap26, 'SCHEDULE 2026 is unchanged (no pending quote row)');

    console.log('\n[2] Team email asks for a custom quote and has no admin path');
    const team = bridge.mails.find((m) => /CUSTOM QUOTE REQUIRED/.test(m.subject) && m.subject.includes(id));
    ok(!!team, `team quote-request alert was sent through the mock mail path: ${team && team.subject}`);
    ok(team && /CUSTOM QUOTE REQUIRED:/.test(team.subject) && /(?:^|\n)CUSTOM QUOTE REQUIRED(?:\n|$)/.test(team.body), 'email subject and body lead with CUSTOM QUOTE REQUIRED');
    ok(team && /contact@californiaartdelivery\.com/i.test(team.to), `recipients include contact@ (${team && team.to})`);
    ok(team && /Please provide a custom quote to the client/.test(team.body), 'email asks the team to provide a custom quote');
    ok(team && /ABANDONED CARTS \(Schedule Format\)/.test(team.body), 'email says the details are on the ABANDONED CARTS (Schedule Format) tab');
    ok(team && /Test Quote/.test(team.body) && /quote\.flow\.test@example\.com/.test(team.body) && /415-555-0142/.test(team.body), 'email has client name, phone and email');
    ok(team && /94121/.test(team.body) && /96161/.test(team.body) && /San Francisco/.test(team.body) && /Truckee/.test(team.body), 'email has addresses/ZIPs');
    ok(team && /Large painting already crated/.test(team.body) && /84/.test(team.body) && /40000|40,000/.test(team.body), 'email lists the piece with dimensions and value');
    ok(team && /Why it's a quote/.test(team.body) && /Preferred date/.test(team.body) && /Estimate:/.test(team.body), 'email has why, dates and estimate');
    ok(team && !/\/admin/.test(team.body) && !/admin key/i.test(team.body) && !/approve it so the client/.test(team.body), 'email has no admin link, admin-key mention or approve-in-admin instructions');
    ok(team && !/PENDING row on SCHEDULE/.test(team.body), 'email does not send the team to SCHEDULE 2026');

    console.log('\n[3] /admin still works for Botschild');
    const adm = await get('/api/admin/orders?key=' + ADMIN);
    ok(adm.status === 200 && Array.isArray(adm.j.orders) && adm.j.orders.some((o) => o.id === id), 'admin orders list includes the quote request');
    const page = await fetch(BASE + '/admin');
    ok(page.status === 200, 'GET /admin still serves the admin page');

    console.log('\n[4] Other quote kinds also skip SCHEDULE and use the tab');
    const kinds = [
      { name: 'custom date', body: { service: 'pickup_delivery', pickup: SF, dropoff: { ...SF, street: '100 Funston Ave', zip: '94118', city: 'San Francisco' }, contact: { name: 'Test Custom', email: 'custom.flow.test@example.com', phone: '415-555-0171' }, payer: 'me', items: [paint({ w: 24, h: 30, d: 2, weight: 15, value: 2000, description: 'Small canvas' })], customDate: true, schedule: { date: '', deliveryDate: '', customDateNote: 'Any week in January', timePref: 'none', deliveryTimePref: 'none' } } },
      { name: 'shipping', body: { service: 'crating_shipping', pickup: SF, dropoff: { street: '12 Main St', city: 'Portland', state: 'OR', zip: '97201', contactName: 'Test Ship', contactPhone: '503-555-0100', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' }, contact: { name: 'Test Ship', email: 'ship.flow.test@example.com', phone: '415-555-0190' }, payer: 'me', items: [paint({ w: 24, h: 30, d: 2, weight: 15, value: 2000, description: 'Ship canvas' })], shipping: { serviceLevel: 'standard', flexible: true, notes: 'test' }, schedule: { date: '', deliveryDate: '' } } },
    ];
    for (const k of kinds) {
      const r = await post('/api/orders', k.body);
      ok(r.status === 200 && r.j.status === 'pending_approval', `${k.name}: saved as quote request (${r.status} ${r.j && (r.j.id || r.j.error)})`);
      const kid = r.j && r.j.id;
      let kr = [];
      for (let i = 0; i < 20; i++) { kr = findJob(sf, kid); if (kr.length) break; await sleep(150); }
      ok(kr.length >= 1 && String(kr[0].row[9]).startsWith(AS.QUOTE_TAG), `${k.name}: flagged CUSTOM QUOTE REQUIRED on the abandoned-carts tab`);
      ok(!bridge.sheet('SCHEDULE 2026').cells.some((row) => String(row[9] || '').includes(kid)), `${k.name}: not written to SCHEDULE 2026`);
      const tm = bridge.mails.find((m) => /CUSTOM QUOTE REQUIRED/.test(m.subject) && kid && m.subject.includes(kid));
      ok(tm && /custom quote/.test(tm.body) && !/\/admin/.test(tm.body), `${k.name}: team email asks for a custom quote and has no /admin link`);
    }

    console.log('\n[5] Updating a draft already on the tab does not duplicate');
    const DID = 'dQuoteTabDraft1';
    await post('/api/drafts', { id: DID, flow: 'cad', name: 'Test Drafty', phone: '415-555-0166', email: 'drafty.quote@not-a-test-domain.com', city: 'San Francisco to Truckee', step: 'Review', rank: 800, pieces: '1 piece: Large painting already crated' });
    // Force it onto the tab as an abandoned draft (status stays open until we submit).
    const djPath = path.join(storage, 'data', 'drafts.json');
    const dj = JSON.parse(fs.readFileSync(djPath, 'utf8'));
    if (dj[DID]) { dj[DID].lastAt = new Date(Date.now() - 3600e3).toISOString(); fs.writeFileSync(djPath, JSON.stringify(dj)); }
    await post('/api/admin/abandoned/push?id=' + DID, {}, { 'x-admin-key': ADMIN });
    await sleep(400);
    const before = findJob(sf, DID);
    ok(before.length >= 1, `pre-existing draft is on the tab (${before.length} rows)`);
    const fromDraft = await post('/api/orders', {
      service: 'pickup_delivery', pickup: SF, dropoff: TRUCKEE,
      contact: { name: 'Test Drafty', email: 'drafty.quote@not-a-test-domain.com', phone: '415-555-0166' },
      payer: 'me', items: [paint()], quoteOnly: true, captureId: DID,
      schedule: { date: '', deliveryDate: '', timePref: 'none', deliveryTimePref: 'none' },
    });
    ok(fromDraft.status === 200 && fromDraft.j.id, `quote submitted from existing draft (${fromDraft.j && fromDraft.j.id})`);
    await sleep(500);
    const after = findJob(sf, DID);
    const alsoOrder = findJob(sf, fromDraft.j.id).filter((x) => !String(x.row[9] || '').includes('Draft ID ' + DID));
    ok(after.length === before.length && after[0].n === before[0].n, 'same draft rows updated in place, no duplicate job');
    ok(String(after[0].row[9]).startsWith(AS.QUOTE_TAG) && String(after[0].row[9]).includes(fromDraft.j.id), 'updated rows now carry the CUSTOM QUOTE REQUIRED flag and order id');
    ok(alsoOrder.length === 0, 'no second job was appended under the order id');

    console.log('\n[6] Admin approve still works (Botschild payment-link path)');
    const ap = await post(`/api/admin/orders/${id}/approve?key=${ADMIN}`, { price: 1500 });
    ok(ap.status === 200 && ap.j.order && ap.j.order.status === 'awaiting_payment' && ap.j.paymentUrl, 'admin approve sets the price and returns a payment URL');
  } catch (e) { fail++; console.log('  ERROR', e && e.stack || e); }
  child.kill();
  await bridge.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
