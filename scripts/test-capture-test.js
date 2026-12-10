/**
 * Test capture (Chad t550u, Dec 10 2026; CAD-HEIGZL). Proves, on the real server code with live payments on:
 *   1. Only the PAYING customer's own name / email / phone / notes can flag an order as a test. A real payer with a placeholder
 *      recipient or pickup contact ("John Doe", 333-333-3333, "Kaila Test", 555 numbers) goes to the LIVE Stripe checkout, is not
 *      flagged qa, is written to the real SCHEDULE, and sends no POSSIBLE REAL CLIENT alert. Same on the Paloma's page.
 *   2. Every flagged order sends the CAD inbox "POSSIBLE REAL CLIENT – please call to verify: <id>" with the client, dates, windows,
 *      addresses, items, would-be price, marker + field and the Logistics line; team / QA addresses add "Likely team test" (alert
 *      still sent). Alerts survive a failed first send (retry). One alert per order, even for duplicate submissions.
 *   3. Test confirmations and customer emails say "TEST – nothing charged", never "Paid" / "Total paid".
 * Offline: fake live Stripe key + in-process Stripe stand-in, the mock bridge (Code.gs unchanged) records every mail instead of
 * sending it. Never touches Stripe, Google or a real inbox.   node scripts/test-capture-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { startBridge } = require('./mock-bridge');
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(150); } return false; };
const ROOT = path.join(__dirname, '..');

console.log('\n[A] Pure checks: which fields can flag an order');
process.env.LIVE_PAYMENTS = '1'; // schedule.isTestOrder consults live mode
const G = require('../lib/golive-guards');
const S = require('../lib/schedule');
const EM = require('../lib/email');
const TC = require('../lib/test-capture');
// CAD-HEIGZL as it was stored: Chad's real cell (…4296) as the payer, a placeholder recipient at 333 Melrose.
const heigzl = { id: 'CAD-HEIGZL', service: 'pickup_delivery', serviceLabel: 'Pickup + Delivery', payer: 'me', status: 'awaiting_payment',
  contact: { name: 'Chad Chapman', email: 'chad.real@gmail.com', phone: '(408) 221-4296' },
  pickup: { street: '1 Main St', city: 'San Jose', state: 'CA', zip: '95112', contactName: 'Chad Chapman', contactPhone: '(408) 221-4296' },
  dropoff: { street: '333 Melrose Ave', city: 'San Francisco', state: 'CA', zip: '94118', contactName: 'John Doe', contactPhone: '(333) 333-3333', contactEmail: 'johndoe@example.com' },
  schedule: { date: '2026-12-16', deliveryDate: '2026-12-17', timePref: 'none', deliveryTimePref: 'none' },
  items: [{ type: 'painting', w: 30, h: 40, d: 2, value: 3000, description: 'Oil on canvas', qty: 1 }], notes: 'Please call from the lobby.', quote: { total: 450, dueNow: 450 } };
ok(G.testMarkers(heigzl).length === 0 && !G.isQa(heigzl) && !G.liveTestCheckout(heigzl, true) && G.liveCheckoutBlock(heigzl, true) === '', 'HEIGZL: real payer + placeholder recipient (333-333-3333, johndoe@example.com) => no marker, live checkout', G.qaMarkers(heigzl));
ok(!S.isTestOrder(heigzl), 'HEIGZL: not a test for the schedule routing either (real SCHEDULE)');
const rec = (k, v) => ({ ...heigzl, ...v });
const notPayer = {
  'recipient 555 phone': { dropoff: { ...heigzl.dropoff, contactPhone: '415-555-0199' } },
  'recipient name "Test"': { dropoff: { ...heigzl.dropoff, contactName: 'Test' } },
  'recipient @example.com email': { dropoff: { ...heigzl.dropoff, contactEmail: 'qa-x@example.com' } },
  'pickup contact name "Kaila Test"': { pickup: { ...heigzl.pickup, contactName: 'Kaila Test' } },
  'pickup contact 1234567890': { pickup: { ...heigzl.pickup, contactPhone: '123-456-7890' } },
  'second client (contact2) 555': { contact2: { name: 'Test Spouse', phone: '831-555-0100', email: 'test@example.com' } },
  'partner email test': { partnerInfo: { email: 'test@example.com' } },
  'recipient site note "TEST ORDER" in dropoff.notes': { dropoff: { ...heigzl.dropoff, notes: 'TEST ORDER' } },
};
for (const [k, v] of Object.entries(notPayer)) ok(G.testMarkers(rec(k, v)).length === 0 && !G.liveTestCheckout(rec(k, v), true) && !S.isTestOrder(rec(k, v)) && G.liveCheckoutBlock(rec(k, v), true) === '', `never a test marker: ${k}`, G.qaMarkers(rec(k, v)));
const payerCases = {
  'payer 555 phone': [{ contact: { ...heigzl.contact, phone: '415-555-0199' } }, 'test phone', 'customer phone'],
  'payer repeated-digit phone': [{ contact: { ...heigzl.contact, phone: '333-333-3333' } }, 'test phone', 'customer phone'],
  'payer @example.com': [{ contact: { ...heigzl.contact, email: 'x@example.com' } }, 'test email x@example.com', 'customer email'],
  'payer qa- email': [{ contact: { ...heigzl.contact, email: 'qa-run@gmail.com' } }, 'test email qa-run@gmail.com', 'customer email'],
  'payer name "Kaila Test"': [{ contact: { ...heigzl.contact, name: 'Kaila Test' } }, 'test name', 'customer name'],
  'notes "TEST ORDER"': [{ notes: 'TEST ORDER please ignore' }, 'TEST ORDER note', 'notes'],
  'notes "not a real job"': [{ notes: 'this is not a real job' }, '"not a real job" note', 'notes'],
  'someone-else payer 555': [{ payer: 'other', payerOther: { name: 'Pat Payer', email: 'pat@gmail.com', phone: '310-555-0111' } }, 'test phone', 'payer phone'],
  "Paloma's raw client (delivery) 555": [{ delivery: { name: 'Pat', phone: '831-555-0123', email: 'pat@gmail.com' } }, 'test phone', 'customer phone'],
};
for (const [k, [v, marker, field]] of Object.entries(payerCases)) {
  const h = G.testMarkerHits(rec(k, v));
  ok(h.length >= 1 && h[0].marker === marker && h[0].field === field && G.liveTestCheckout(rec(k, v), true) && S.isTestOrder(rec(k, v)), `payer marker flags: ${k} -> "${marker}" on the ${field}`, h);
}
ok(G.testMarkers({ ...heigzl, payer: 'other', partnerOrder: true, payerOther: { name: 'Paloma', phone: '831-555-0100' } }).length === 0, "Paloma's own payer record (partner phone) never flags a client's order");
ok(!G.liveTestCheckout({ ...heigzl, qa: true }, true) && !G.liveTestCheckout({ ...heigzl, payment: { method: 'mock_card', ref: 'mock_x' } }, true), 'a qa flag or an earlier mock payment alone still gives no free test checkout (unchanged)');

console.log('\n[B] Alert text');
const flagged = { ...heigzl, id: 'CAD-FLAG01', contact: { name: 'Kaila Rivera', email: 'kaila@californiaartdelivery.com', phone: '415-555-0199' }, schedule: { date: '2026-12-16', deliveryDate: '2026-12-17', timePref: 'morning', deliveryTimePref: 'afternoon' } };
{
  const a = TC.buildAlert(flagged, { stage: 'order created (main page)' });
  ok(a.subject === 'POSSIBLE REAL CLIENT – please call to verify: CAD-FLAG01', `subject: "${a.subject}"`);
  ok(/Name: Kaila Rivera/.test(a.body) && /Phone: 415-555-0199/.test(a.body) && /Email: kaila@californiaartdelivery\.com/.test(a.body), 'body: customer name, phone, email');
  ok(/Pickup: .*December 16/.test(a.body) && /Delivery: .*December 17/.test(a.body) && /1 Main St/.test(a.body) && /333 Melrose Ave/.test(a.body), 'body: pickup and delivery dates and addresses');
  ok(/Morning|morning|AM/.test(a.body) && /PM/.test(a.body), 'body: pickup and delivery windows');
  ok(/Oil on canvas|painting|Painting/i.test(a.body) && /Would-be price: \$450/.test(a.body), 'body: items and the would-be price');
  ok(/test phone \(on the customer phone: "415-555-0199"\)/.test(a.body), 'body: which marker fired and on which field');
  ok(a.body.split('\n').includes('Logistics: call the client to confirm the job, or confirm it was a team member testing.'), 'body: the exact Logistics line');
  ok(/Likely team test: .*kaila@californiaartdelivery\.com/.test(a.body) && a.likelyTeam, 'team address => "Likely team test" line (alert still built)');
  const b = TC.buildAlert({ ...flagged, id: 'CAD-FLAG02', contact: { name: 'Pat Real', email: 'pat.real@gmail.com', phone: '415-555-0199' } });
  ok(!/Likely team test/.test(b.body) && !b.likelyTeam && /Logistics: call the client/.test(b.body), 'a normal client address => no "Likely team test" line');
  for (const em of ['x@lockedinmethod.com', 'qa-1@gmail.com', 'smoke.a@gmail.com', 'z@example.com']) ok(/Likely team test/.test(TC.buildAlert({ ...flagged, contact: { ...flagged.contact, email: em } }).body), `"Likely team test" for ${em}`);
  console.log('\n----- sample alert -----\n' + a.subject + '\n\n' + a.body + '\n------------------------');
}

console.log('\n[C] Confirmation + customer emails never say "Paid" for a test checkout');
{
  const tp = { ...flagged, status: 'confirmed', payment: { method: 'mock_card', status: 'paid', amount: 450, ref: 'mock_test_1', testOrder: true } };
  const txt = EM.confirmationText(tp, false), html = EM.confirmationHtml(tp, false);
  ok(/TEST – nothing charged/.test(txt.body) && !/Total paid|Paid today|Paid in full|Paid:/.test(txt.body), 'confirmation text: "TEST – nothing charged", no "Total paid"', txt.body.split('\n').filter((l) => /paid|TEST/i.test(l)));
  ok(/TEST – nothing charged/.test(html.html) && !/Total paid|Paid today|Paid in full/.test(html.html), 'confirmation HTML says it too');
  ok(txt.subject.startsWith('TEST – nothing charged: '), `confirmation subject: "${txt.subject}"`);
  const rcpt = EM.TEMPLATES.payment_received(tp), conf = EM.TEMPLATES.confirmation(tp);
  ok(/TEST – nothing charged/.test(rcpt.subject + rcpt.html) && !/Payment received|Total paid|Paid today|Paid in full/.test(rcpt.html) && !/We received your payment/.test(rcpt.subject), 'payment_received template: no "payment received", says TEST – nothing charged');
  ok(/TEST – nothing charged/.test(conf.subject + conf.html) && !/Paid in full|Paid today|Total paid/.test(conf.html), 'confirmation template (order summary) says TEST – nothing charged');
  const dep = { ...tp, quote: { total: 4000, dueNow: 2000, paymentPlan: 'deposit', balanceDue: 2000, balanceWhen: 'at delivery' }, payment: { ...tp.payment, amount: 2000 } };
  ok(!/Paid today/.test(EM.confirmationText(dep, false).body) && !/Paid today/.test(EM.TEMPLATES.confirmation(dep).html), 'deposit plan test order: no "Paid today" either');
  const real = { ...flagged, contact: { ...flagged.contact, phone: '415-221-4296', email: 'real@gmail.com' }, status: 'confirmed', payment: { method: 'stripe_card', status: 'paid', amount: 450, ref: 'cs_live_1' } };
  ok(/Total paid: \$450/.test(EM.confirmationText(real, false).body) && !/TEST – nothing/.test(EM.confirmationText(real, false).body + EM.TEMPLATES.confirmation(real).html), 'a really paid order still says "Total paid" and nothing about a test');
}

(async () => {
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed });
  const liveBookObj = bridge.addBook('LIVE-SCHEDULE-MOCK', seed);
  bridge.props.LIVE_SPREADSHEET_ID = 'LIVE-SCHEDULE-MOCK';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-testcap-'));
  const daysFile = path.join(tmp, 'days.json');
  process.env.SHEET_DAYS_FIXTURE = 'catalog'; process.env.NODE_ENV = 'test';
  const SDx = require('../lib/sheet-days'); SDx.loadFixture();
  const daysSrc = { days: JSON.parse(JSON.stringify(SDx.days())) };
  for (const iso of Object.keys(daysSrc.days)) if (iso > '2026-12-31') delete daysSrc.days[iso];
  delete process.env.SHEET_DAYS_FIXTURE;
  fs.writeFileSync(daysFile, JSON.stringify(daysSrc));
  const stripeLog = path.join(tmp, 'stripe.jsonl'); fs.writeFileSync(stripeLog, '');
  const stripeCalls = (k) => fs.readFileSync(stripeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => !k || x.k === k).map((x) => ({ k: x.k, ...x.a }));
  const PORT = 5400 + Math.floor(Math.random() * 150), BASE = `http://127.0.0.1:${PORT}`; // never 4720
  const post = async (p, b, h = {}) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: typeof b === 'string' ? b : JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  const child = spawn('node', ['-r', './scripts/fixtures/fake-stripe-preload.js', 'server.js'], { cwd: ROOT, env: { ...process.env,
    PORT, STORAGE_DIR: tmp, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', TEST_MODE: '1',
    LIVE_PAYMENTS: '1', STRIPE_SECRET_KEY: 'sk_live_FAKEFORTESTSONLY0000', STRIPE_WEBHOOK_SECRET: 'whsec_fake', FAKE_STRIPE_LOG: stripeLog,
    ADMIN_KEY: 'testcap-admin-key-0123456789abcdef', SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '200', SHEETS_BACKOFF_SCALE: '0.01', HOLD_MS: '600000',
    SHEET_DAYS_FIXTURE: daysFile, SUBMIT_SCHEDULE_MAX_AGE_MS: '300', TEST_ONLY_MOCK_AS_LIVE: '', TEST_CAPTURE_RETRY_MS: '300,600,900' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  const order = async (id) => (await (await fetch(`${BASE}/api/orders/${id}`)).json()).order;
  const rowsIn = (bk, id) => { let n = 0; for (const sh of bk._sheets) n += sh.cells.filter((r) => r.some((v) => String(v || '').includes(id))).length; return n; };
  const alertsFor = (id) => bridge.mails.filter((m) => /^POSSIBLE REAL CLIENT/.test(m.subject) && m.subject.includes(id));
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    await sleep(800);
    const cfg = (await (await fetch(BASE + '/api/config')).json());
    ok(cfg.stripe === true && cfg.livemode === true && cfg.testMode === false, 'server is in LIVE payment mode (fake live key, offline Stripe stand-in, mock mailer)', cfg);

    const site = (street, city, zip, over = {}) => ({ street, city, zip, state: 'CA', contactName: 'Jane Rivera', contactPhone: '310-824-1190', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner', ...over });
    const paint = (d, v) => ({ type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: v, description: d });
    let seq = 0;
    const REAL = { name: 'Chad Chapman', email: 'chad.real@gmail.com', phone: '408-221-4296', clientType: 'Collector' };
    const body = (extra = {}) => ({ service: 'pickup_delivery', contact: REAL, payer: 'me', notes: 'tc ' + (++seq) + ' ' + Date.now(),
      pickup: site('2001 Union St', 'San Francisco', '94123', { contactName: 'Chad Chapman', contactPhone: '408-221-4296' }), dropoff: site('3450 Sacramento St', 'San Francisco', '94118', { contactName: 'John Doe', contactPhone: '415-921-7731' }), items: [paint('Oil on canvas', 5000)], ...extra });
    const av = (await post('/api/availability', body())).j;
    const days = (av && av.days || []).map((d) => d.date);
    ok(days.length >= 1, `dates offered (${days.slice(0, 3).join(', ')})`, av);
    const at = (i, extra = {}) => body({ schedule: { date: days[Math.min(i, days.length - 1)], deliveryDate: days[Math.min(i, days.length - 1)], timePref: 'none', deliveryTimePref: 'none' }, ...extra });
    const sessionsBefore = () => stripeCalls('sessions.create').length;
    const placeholder = { dropoff: site('333 Melrose Ave', 'San Francisco', '94118', { contactName: 'John Doe', contactPhone: '333-333-3333', contactEmail: 'johndoe@example.com' }) };

    console.log('\n[1] HEIGZL scenario, main page: real payer + placeholder recipient => live checkout, not flagged');
    const h = await post('/api/orders', at(0, placeholder));
    ok(h.status === 200 && h.j.order && !h.j.order.qa, 'order accepted and NOT flagged qa', [h.status, h.j && h.j.error, h.j && h.j.order && h.j.order.qa]);
    const s0 = sessionsBefore();
    const hp = await post(`/api/orders/${h.j.id}/pay`, { method: 'stripe' });
    const made = stripeCalls('sessions.create').slice(s0);
    ok(hp.status === 200 && /checkout\.stripe\.test/.test(hp.j.redirect || '') && made.length === 1 && made[0].livemode === true && made[0].orderId === h.j.id, 'Pay opens ONE live Stripe Checkout Session (not the free test checkout)', [hp.status, hp.j && (hp.j.error || hp.j.redirect)]);
    const sess = made[0];
    const evt = JSON.stringify({ id: 'evt_tc_1', type: 'checkout.session.completed', livemode: true, data: { object: { id: sess.id, metadata: { orderId: h.j.id, saveMethod: '0' }, payment_status: 'paid', amount_total: sess.amount } } });
    await post('/api/stripe/webhook', evt, { 'stripe-signature': 'fake-sig' });
    ok(await waitFor(async () => (await order(h.j.id)).scheduleStatus === 'saved', 15000), 'paid order saved on the schedule');
    ok(rowsIn(liveBookObj, h.j.id) > 0 && rowsIn(bridge.book, h.j.id) === 0, 'rows are on the REAL SCHEDULE (the schedule bridge no longer reroutes it to the TEST copy)');
    await sleep(800);
    ok(alertsFor(h.j.id).length === 0 && !bridge.mails.some((m) => m.subject.includes(h.j.id) && /^\[TEST SITE\]/.test(m.subject)), 'no POSSIBLE REAL CLIENT or [TEST SITE] alert for it');
    const hc = bridge.mails.find((m) => m.to === REAL.email && m.subject.includes(h.j.id));
    ok(hc && /Total paid: \$/.test(hc.body) && !/TEST – nothing charged/.test(hc.body + (hc.html || '')), 'its customer email says "Total paid" (a real payment)', hc && hc.body.split('\n').filter((l) => /paid|TEST/i.test(l)));
    {
      const o2 = await post('/api/orders', at(1, { dropoff: site('334 Melrose Ave', 'San Francisco', '94118', { contactName: 'Test Test', contactPhone: '555-555-5555' }), pickup: site('2001 Union St', 'San Francisco', '94123', { contactName: 'QA Kaila', contactPhone: '123-456-7890', contactEmail: 'qa-pickup@example.com' }), notes: 'placeholder recipient case ' + Date.now() }));
      const p2 = await post(`/api/orders/${o2.j.id}/pay`, { method: 'stripe' });
      ok(o2.status === 200 && !o2.j.order.qa && p2.status === 200 && /checkout\.stripe\.test/.test(p2.j.redirect || ''), 'recipient "Test Test" 555-555-5555 and pickup contact 123-456-7890 / qa-pickup@example.com => still a live checkout', [o2.status, o2.j && o2.j.order && o2.j.order.qa, p2.status, p2.j && (p2.j.error || p2.j.redirect)]);
    }

    console.log('\n[2] Test payer, main page: flagged, alert sent, test checkout says TEST – nothing charged');
    bridge.mails.length = 0;
    const tp = await post('/api/orders', at(1, { contact: { name: 'Sam Wilder', email: 'sam.wilder@gmail.com', phone: '415-555-0199', clientType: 'Collector' } }));
    ok(tp.status === 200 && tp.j.order.qa === true, 'payer with a 555 phone: order flagged qa', [tp.status, tp.j && tp.j.error]);
    ok(await waitFor(() => alertsFor(tp.j.id).length >= 1, 10000), 'POSSIBLE REAL CLIENT alert is mailed as soon as the order is created (before any payment)');
    const al = alertsFor(tp.j.id)[0] || {};
    ok(al.subject === `POSSIBLE REAL CLIENT – please call to verify: ${tp.j.id}` && !/^\[TEST SITE\]/.test(al.subject), `subject exactly as specified, no [TEST SITE] prefix ("${al.subject}")`);
    ok(/contact@californiaartdelivery\.com/.test(al.to || ''), `goes to the CAD inbox the way other team alerts do (${al.to})`);
    ok(/Name: Sam Wilder/.test(al.body) && /Phone: 415-555-0199/.test(al.body) && /Email: sam\.wilder@gmail\.com/.test(al.body), 'alert: customer name, phone and email');
    ok(/December/.test(al.body), 'alert: the dates');
    ok(/2001 Union St/.test(al.body) && /3450 Sacramento St/.test(al.body) && /Oil on canvas|painting/i.test(al.body), 'alert: pickup and delivery addresses, items');
    ok(/Would-be price: \$\d/.test(al.body), 'alert: would-be price', al.body.split('\n').filter((l) => /price|Total/i.test(l)));
    ok(/test phone \(on the customer phone: "415-555-0199"\)/.test(al.body), 'alert: marker and field');
    ok(/\nLogistics: call the client to confirm the job, or confirm it was a team member testing\.\n/.test(al.body), 'alert: Logistics line');
    ok(!/Likely team test/.test(al.body), 'no "Likely team test" for a normal client address');
    const dupB = at(1, { contact: { name: 'Sam Wilder', email: 'sam.wilder@gmail.com', phone: '415-555-0199', clientType: 'Collector' } });
    const s1 = sessionsBefore();
    const tpay = await post(`/api/orders/${tp.j.id}/pay`, { method: 'stripe' });
    ok(tpay.status === 200 && tpay.j.order && tpay.j.order.payment.testOrder === true && sessionsBefore() === s1, 'payer test order uses the no-charge test checkout (no Stripe session)', [tpay.status, tpay.j && tpay.j.error]);
    ok(await waitFor(() => rowsIn(bridge.book, tp.j.id) > 0, 15000) && rowsIn(liveBookObj, tp.j.id) === 0, 'rows go to the TEST copy only');
    const tconf = await waitFor(() => bridge.mails.some((m) => m.to === 'sam.wilder@gmail.com' && m.subject.includes(tp.j.id)), 15000);
    const tm = bridge.mails.find((m) => m.to === 'sam.wilder@gmail.com' && m.subject.includes(tp.j.id)) || {};
    ok(tconf && /^TEST – nothing charged: /.test(tm.subject) && /TEST – nothing charged \(amount that would have been due today: \$/.test(tm.body) && !/Total paid|Paid today|Paid in full/.test(tm.body + (tm.html || '')), `customer email: TEST – nothing charged, not "Total paid" ("${tm.subject}")`, (tm.body || '').split('\n').filter((l) => /paid|TEST/i.test(l)));
    await sleep(1200);
    ok(alertsFor(tp.j.id).length === 1, `exactly one POSSIBLE REAL CLIENT alert across creation + payment (${alertsFor(tp.j.id).length})`);
    const dup = await post('/api/orders', dupB);
    await sleep(900);
    ok(alertsFor(tp.j.id).length === 1 && alertsFor(dup.j.id || '').length === 1, 'a duplicate submission of the same order does not alert again');
    ok(!bridge.mails.some((m) => m.subject.includes(tp.j.id) && /TEST ORDER booked with the no-charge/.test(m.subject)), 'the old "TEST ORDER booked" alert is replaced by the new one (no double mail)');
    const stored = await order(tp.j.id);
    ok(stored.testCaptureAlert && stored.testCaptureAlert.ok === true && stored.testCaptureAlert.markers.includes('test phone'), 'the order records the alert (ok, markers) for follow-up', stored.testCaptureAlert);

    console.log('\n[2b] Team / QA payer addresses: still alerted, plus the "Likely team test" line');
    for (const [k, em, extra] of [
      ['californiaartdelivery.com address + TEST ORDER note', 'kaila@californiaartdelivery.com', { notes: 'TEST ORDER kaila ' + Date.now() }],
      ['lockedinmethod.com address + 555 phone', 'chad@lockedinmethod.com', { contact: { name: 'Chad C', email: 'chad@lockedinmethod.com', phone: '415-555-0100', clientType: 'Collector' } }],
      ['QA pattern (qa-…) address', 'qa-team-1@gmail.com', {}],
    ]) {
      bridge.mails.length = 0;
      const c = await post('/api/orders', at(0, { quoteOnly: true, contact: { name: 'Team Tester', email: em, phone: '415-221-0000', clientType: 'Collector' }, ...extra }));
      ok(c.status === 200 && c.j.order.qa === true, `${k}: flagged`, [c.status, c.j && c.j.error]);
      ok(await waitFor(() => alertsFor(c.j.id).length === 1, 10000), `${k}: alert still sent`);
      const a = alertsFor(c.j.id)[0] || {};
      ok(new RegExp('Likely team test: .*' + em.replace(/\./g, '\\.')).test(a.body || ''), `${k}: "Likely team test" line`, (a.body || '').split('\n').filter((l) => /Likely/.test(l)));
      ok(/Logistics: call the client to confirm the job, or confirm it was a team member testing\./.test(a.body || ''), `${k}: Logistics line still there`);
    }

    console.log('\n[2c] Flagged quote request and pay-later paths are alerted at creation too');
    {
      bridge.mails.length = 0;
      const q = await post('/api/orders', at(0, { quoteOnly: true, contact: { name: 'Quote Qa', email: 'quote.person@gmail.com', phone: '415-555-0177', clientType: 'Collector' } }));
      ok(q.status === 200 && q.j.status === 'pending_approval', 'quote-only order with a payer 555 phone accepted', [q.status, q.j && q.j.error]);
      ok(await waitFor(() => alertsFor(q.j.id).length === 1, 10000), 'a flagged QUOTE request is alerted (it would otherwise sit on the TEST copy unseen)');
    }

    console.log('\n[2d] A failed first send is retried until it goes out');
    {
      bridge.mails.length = 0;
      bridge.setFault({ mode: 'fail500', count: 2 }); // the next two bridge calls fail
      const f = await post('/api/orders', at(1, { contact: { name: 'Retry Case', email: 'retry.case@gmail.com', phone: '415-555-0166', clientType: 'Collector' } }));
      const got = await waitFor(() => f.j && alertsFor(f.j.id).length >= 1, 15000);
      bridge.setFault({ mode: 'none', count: 0 });
      await sleep(500);
      const so = (await order(f.j.id)) || {};
      ok(got && alertsFor(f.j.id).length === 1 && so.testCaptureAlert && so.testCaptureAlert.ok === true && so.testCaptureAlert.attempts >= 2, `alert delivered once, after the first sends failed and were retried (attempts: ${so.testCaptureAlert && so.testCaptureAlert.attempts})`, so.testCaptureAlert);
    }

    console.log("\n[3] Paloma's page behaves the same");
    const palItem = (name) => ({ name, kind: 'Table Lamp', size: 'medium', value: 2500, qty: 1 });
    const palBase = (delivery = {}, extra = {}) => ({ placedBy: { name: 'Arnie' }, pickupLocation: 'salinas', courtesy: false, items: [palItem('Lamp')], payer: 'client', payMode: 'now',
      delivery: { name: 'Pat Client', phone: '(831) 624-1111', email: 'pat.client@gmail.com', street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921', notes: 'pal ' + Date.now() + Math.random(), ...delivery }, access: { mode: 'ground' }, ...extra });
    const pav = async (b) => { const a = await post('/api/palomas/availability', { ...b, leg: 'pickup' }); const pu = a.j.days[0].date; const d2 = await post('/api/palomas/availability', { ...b, leg: 'dropoff', pickupDate: pu }); return { pu, de: d2.j.days[0].date }; };
    {
      const pr = palBase({ client2: { name: 'Test Spouse', phone: '831-555-0100', email: 'test@example.com' } });
      const prd = await pav(pr);
      bridge.mails.length = 0;
      const po = await post('/api/palomas/orders', { ...pr, schedule: { date: prd.pu, deliveryDate: prd.de } });
      const sb = sessionsBefore();
      const pp = await post(`/api/orders/${po.j.id}/pay`, { method: 'card' });
      ok(po.status === 200 && !po.j.order.qa && pp.status === 200 && /checkout\.stripe\.test/.test(pp.j.redirect || '') && sessionsBefore() === sb + 1, "Paloma's real client + second client with a test-looking phone/email => LIVE checkout, not flagged", [po.status, pp.status, pp.j && pp.j.error]);
      await sleep(800);
      ok(alertsFor(po.j.id).length === 0, "Paloma's real client: no POSSIBLE REAL CLIENT alert");
    }
    {
      const pq = palBase({ email: 'qa-pal@example.com', phone: '(831) 555-0123' });
      const pqd = await pav(pq);
      bridge.mails.length = 0;
      const pqo = await post('/api/palomas/orders', { ...pq, schedule: { date: pqd.pu, deliveryDate: pqd.de } });
      ok(pqo.status === 200 && pqo.j.order.qa === true, "Paloma's test client: flagged", [pqo.status, pqo.j && pqo.j.error]);
      ok(await waitFor(() => alertsFor(pqo.j.id).length === 1, 10000), "Paloma's flagged order: POSSIBLE REAL CLIENT alert sent");
      const pa = alertsFor(pqo.j.id)[0] || {};
      ok(pa.subject === `POSSIBLE REAL CLIENT – please call to verify: ${pqo.j.id}` && /Name: Pat Client/.test(pa.body) && /Phone: \(831\) 555-0123/.test(pa.body) && /Email: qa-pal@example\.com/.test(pa.body) && /Logistics: call the client to confirm the job, or confirm it was a team member testing\./.test(pa.body) && /Likely team test/.test(pa.body) && /Paloma/.test(pa.body) && /Would-be price: \$\d/.test(pa.body), "Paloma's alert: same subject, client, price, Logistics line, team line (qa-pal@example.com), partner order mention", pa.body);
      const pqp = await post(`/api/orders/${pqo.j.id}/pay`, { method: 'card', card: '' });
      ok(pqp.status === 200 && pqp.j.order.payment.testOrder === true, "Paloma's test order uses the no-charge test checkout", [pqp.status, pqp.j && pqp.j.error]);
      const pm = await waitFor(() => bridge.mails.some((m) => m.to === 'qa-pal@example.com' && m.subject.includes(pqo.j.id)), 15000);
      const pmail = bridge.mails.find((m) => m.to === 'qa-pal@example.com' && m.subject.includes(pqo.j.id)) || {};
      ok(pm && /^TEST – nothing charged: /.test(pmail.subject) && !/Total paid|Paid today|Paid in full/.test((pmail.body || '') + (pmail.html || '')), "Paloma's customer email: TEST – nothing charged", pmail.subject);
      await sleep(900);
      ok(alertsFor(pqo.j.id).length === 1, "Paloma's: one alert only");
    }

    console.log('\n[4] Client pages say it (static check of both pages)');
    const app = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8'), pal = fs.readFileSync(path.join(ROOT, 'public/palomas/palomas.js'), 'utf8');
    ok(/testPay \? `<b>TEST – nothing charged<\/b>/.test(app) && /const testPay = !!p\.testOrder/.test(app), 'main page confirmation: payment row says TEST – nothing charged');
    ok(/reallyPaid && testPay \? `<p><b>TEST – nothing charged<\/b>/.test(pal) && /reallyPaid && testPay \? 'Test booking, nothing charged'/.test(pal), "Paloma's confirmation: Paid line and heading say TEST – nothing charged");
    ok(!/Test booking:<\/b> this order has a test marker/.test(app + pal), 'old "this order has a test marker" wording is gone from both pages');
    ok(/app\.js\?v=74/.test(fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8')) && /palomas\.js\?v=45/.test(fs.readFileSync(path.join(ROOT, 'public/palomas/index.html'), 'utf8')), 'cache stamps bumped (app.js v=74, palomas.js v=45)');
    ok(!/STRIPE_SECRET_KEY refused/.test(out), 'server accepted the live-mode configuration');
  } catch (e) { fail++; console.log('  FAIL: exception', e.stack); }
  finally { child.kill(); await bridge.close(); }
  if (fail) { console.log(out.split('\n').filter((l) => /error|fail/i.test(l)).slice(-15).join('\n')); console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
  console.log(`\n${pass} passed, 0 failed`);
})();
