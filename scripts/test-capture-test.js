/**
 * Test capture (Chad t550u, Dec 10 2026; CAD-HEIGZL; Dot's review rules). Proves, on the real server code with live payments on:
 *   1. GUESSED markers (555 / repeated-digit phone, the word "test", example.com, notes text), on the payer or anyone else, NEVER switch a
 *      live order into test mode. Only the server-verified staff test link does (STAFF_TEST_TOKEN; a team email + "TEST ORDER" typed by
 *      a shopper is NOT enough, it goes to the real checkout with a "Likely team test" alert). A real payer with
 *      a placeholder recipient or pickup contact (CAD-HEIGZL) goes to the LIVE Stripe checkout, real SCHEDULE, no alert. Same on Paloma's.
 *   2. A payer phone that looks fake gets a soft inline check ("This is my real number") and continues to the real checkout; recorded.
 *   3. One POSSIBLE REAL CLIENT alert per flagged (explicit) or suspicious (guessed, still live) order, with the order reference, the
 *      client, dates, windows, addresses, items, would-be price, marker + field and the Logistics line; team / QA addresses add
 *      "Likely team test". Survives a failed first send (retry), never repeats.
 *   4. "Paid" / "Total paid" only for a verified payment. Explicit tests say "TEST – nothing charged"; an unverified paid-looking order
 *      says "Needs verification – nothing charged".
 *   5. scripts/list-test-flagged-orders.js is read-only and lists the right orders on fixtures.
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
  'payer 555 phone': [{ contact: { ...heigzl.contact, phone: '415-555-0199' } }, 'placeholder-looking phone', 'customer phone'],
  'payer repeated-digit phone': [{ contact: { ...heigzl.contact, phone: '333-333-3333' } }, 'placeholder-looking phone', 'customer phone'],
  'payer @example.com': [{ contact: { ...heigzl.contact, email: 'x@example.com' } }, 'test-looking email x@example.com', 'customer email'],
  'payer qa- email': [{ contact: { ...heigzl.contact, email: 'qa-run@gmail.com' } }, 'test-looking email qa-run@gmail.com', 'customer email'],
  'payer name "Kaila Test"': [{ contact: { ...heigzl.contact, name: 'Kaila Test' } }, 'the word "test" in the name', 'customer name'],
  'notes "TEST ORDER" alone': [{ notes: 'TEST ORDER please ignore' }, 'TEST ORDER note', 'notes'],
  'notes "not a real job"': [{ notes: 'this is not a real job' }, '"not a real job" note', 'notes'],
  'someone-else payer 555': [{ payer: 'other', payerOther: { name: 'Pat Payer', email: 'pat@gmail.com', phone: '310-555-0111' } }, 'placeholder-looking phone', 'payer phone'],
  "Paloma's raw client (delivery) 555": [{ delivery: { name: 'Pat', phone: '831-555-0123', email: 'pat@gmail.com' } }, 'placeholder-looking phone', 'customer phone'],
};
// RULE 1 (Dot): guessed markers, even on the payer, are only "suspicious": never test mode while live payments are on.
for (const [k, [v, marker, field]] of Object.entries(payerCases)) {
  const h = G.guessedMarkerHits(rec(k, v));
  ok(h.length >= 1 && h[0].marker === marker && h[0].field === field && G.testMarkers(rec(k, v)).length === 0 && !G.liveTestCheckout(rec(k, v), true) && !S.isTestOrder(rec(k, v)) && !G.isQa(rec(k, v)) && G.liveCheckoutBlock(rec(k, v), true) === '' && TC.classify(rec(k, v)) === 'suspicious', `guessed marker is only SUSPICIOUS, never test mode (live on): ${k} -> "${marker}" on the ${field}`, h);
}
// RULE 2 (Dot, second review): the explicit staff signal = order.staffTest, which only the server sets after checking STAFF_TEST_TOKEN.
const TOKEN = 'tc-staff-test-token-0123456789abcdef';
{
  const keep = process.env.STAFF_TEST_TOKEN;
  delete process.env.STAFF_TEST_TOKEN;
  ok(!G.staffTokenOk(TOKEN) && !G.staffTokenOk(''), 'STAFF_TEST_TOKEN unset: no token is accepted (fail closed)');
  process.env.STAFF_TEST_TOKEN = 'short-token';
  ok(!G.staffTokenOk('short-token'), 'STAFF_TEST_TOKEN shorter than 24 characters: refused (fail closed)');
  process.env.STAFF_TEST_TOKEN = TOKEN;
  ok(G.staffTokenOk(TOKEN) && G.staffTokenOk(' ' + TOKEN + ' ') && !G.staffTokenOk(TOKEN + 'x') && !G.staffTokenOk(TOKEN.slice(0, -1)) && !G.staffTokenOk(null) && !G.staffTokenOk({}), 'the right token is accepted; a wrong, partial or non-string token is not');
  if (keep === undefined) delete process.env.STAFF_TEST_TOKEN; else process.env.STAFF_TEST_TOKEN = keep;
}
const staff = (email, notes, over = {}) => ({ ...heigzl, contact: { ...heigzl.contact, email }, notes, ...over });
{
  const o = { ...heigzl, staffTest: true };
  ok(G.testMarkers(o).length === 1 && G.liveTestCheckout(o, true) && S.isTestOrder(o) && G.isQa(o) && G.liveCheckoutBlock(o, true) !== '' && TC.classify(o) === 'flagged', 'order.staffTest (set by the server after a valid token) is the explicit signal', G.qaMarkers(o));
}
// Regression (Dot): a shopper typing a team / QA email plus "TEST ORDER" never enters test mode.
for (const em of ['kaila@californiaartdelivery.com', 'chad@lockedinmethod.com', 'qa-run@gmail.com', 'smoke.a@gmail.com', 'test@gmail.com', 'dot-qa1@gmail.com', 'z@example.com']) {
  const o = staff(em, 'TEST ORDER kaila');
  ok(G.testMarkers(o).length === 0 && !G.liveTestCheckout(o, true) && !S.isTestOrder(o) && !G.isQa(o) && G.liveCheckoutBlock(o, true) === '' && TC.classify(o) === 'suspicious' && TC.likelyTeamTest(o), `typed ${em} + "TEST ORDER" (no staff link): NOT test mode, only a suspicious alert with "Likely team test"`, G.qaMarkers(o));
}
for (const [k, o] of Object.entries({
  'team email alone': staff('kaila@californiaartdelivery.com', 'Please call from the lobby.'),
  '"TEST ORDER" alone (real gmail)': staff('chad.real@gmail.com', 'TEST ORDER'),
  'team email + 555 phone': staff('kaila@californiaartdelivery.com', 'hi', { contact: { ...heigzl.contact, email: 'kaila@californiaartdelivery.com', phone: '415-555-0199' } }),
  'staffTest as a string "true"': { ...heigzl, staffTest: 'true' },
  "Paloma's raw client team email + TEST ORDER notes": { ...heigzl, contact: undefined, delivery: { name: 'Pat', phone: '831-624-1111', email: 'kaila@californiaartdelivery.com', notes: 'TEST ORDER pal' } },
})) ok(G.testMarkers(o).length === 0 && !G.liveTestCheckout(o, true) && !S.isTestOrder(o), `not the explicit signal: ${k}`, G.qaMarkers(o));
{
  // The legacy site (live payments OFF) still lets the payer's guessed markers route to the TEST copy so staging suites keep working.
  process.env.LIVE_PAYMENTS = '';
  ok(S.isTestOrder(rec('x', payerCases['payer 555 phone'][0])) && !S.isTestOrder(heigzl) && !S.isTestOrder(rec('x', notPayer['recipient 555 phone'])), 'live payments OFF (test site): payer guessed markers still route to the TEST copy; HEIGZL and recipient/pickup markers never do');
  process.env.LIVE_PAYMENTS = '1';
}
ok(G.testMarkers({ ...heigzl, payer: 'other', partnerOrder: true, payerOther: { name: 'Paloma', phone: '831-555-0100' } }).length === 0, "Paloma's own payer record (partner phone) never flags a client's order");
ok(!G.liveTestCheckout({ ...heigzl, qa: true }, true) && !G.liveTestCheckout({ ...heigzl, payment: { method: 'mock_card', ref: 'mock_x' } }, true), 'a qa flag or an earlier mock payment alone still gives no free test checkout (unchanged)');
{
  const V = require('../public/validate.js');
  ok(['(415) 555-0199', '333-333-3333', '1234567890', '+1 (831) 555-0100'].every(V.fakePhone) && !['(408) 221-4296', '831-624-1111', '12345', ''].some(V.fakePhone), 'CADValidate.fakePhone: placeholders yes, real numbers and short input no');
}

const listScriptChecks = async () => {
console.log('\n[A2] scripts/list-test-flagged-orders.js: read-only, on fixtures');
{
  const cp = require('child_process'); const crypto = require('crypto');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-listflag-')); fs.mkdirSync(path.join(dir, 'data'));
  const now = new Date().toISOString(), old = new Date(Date.now() - 90 * 86400e3).toISOString();
  const base = { ...heigzl, createdAt: now };
  const fx = [
    { ...base, id: 'CAD-REAL01', contact: { name: 'Real Payer', email: 'real@gmail.com', phone: '408-221-4296' }, dropoff: { ...heigzl.dropoff, contactPhone: '415-921-7731', contactName: 'Jane Rivera', contactEmail: 'jane@gmail.com' }, status: 'confirmed', payment: { method: 'stripe_card', status: 'paid', amount: 450 } },
    { ...base, id: 'CAD-TESTCO', status: 'confirmed', payment: { method: 'mock_card', status: 'paid', amount: 450, testOrder: true }, contact: { name: 'Sam', email: 'sam@californiaartdelivery.com', phone: '415-221-0000' }, notes: 'TEST ORDER' },
    { ...base, id: 'CAD-STAFF1', status: 'awaiting_payment', contact: { name: 'Kaila', email: 'kaila@lockedinmethod.com', phone: '415-221-0001' }, notes: 'staff link', staffTest: true, qa: true },
    { ...base, id: 'CAD-OLDRUL', status: 'pending_approval', contact: { name: 'Pat Real', email: 'pat@gmail.com', phone: '408-221-1111' }, dropoff: { ...heigzl.dropoff, contactPhone: '333-333-3333' } },
    { ...base, id: 'CAD-SUSPCT', status: 'confirmed', contact: { name: 'Pat Live', email: 'pat@gmail.com', phone: '415-555-0199' }, payment: { method: 'stripe_card', status: 'paid', amount: 450 }, testCaptureAlert: { ok: true } },
    { ...base, id: 'CAD-PAIDOLD', status: 'confirmed', contact: { name: 'Pat Paid', email: 'pat2@gmail.com', phone: '408-221-2222' }, dropoff: { ...heigzl.dropoff, contactPhone: '333-333-3333' }, payment: { method: 'stripe_card', status: 'paid', amount: 450 } },
    { ...base, id: 'CAD-ANCIENT', createdAt: old, status: 'confirmed', payment: { method: 'mock_card', status: 'paid', testOrder: true } },
  ];
  const file = path.join(dir, 'data', 'orders.json'); fs.writeFileSync(file, JSON.stringify(fx));
  const snap = () => { const h = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex'); return h + fs.statSync(file).mtimeMs + JSON.stringify(fs.readdirSync(dir).sort()) + JSON.stringify(fs.readdirSync(path.join(dir, 'data')).sort()); };
  const before = snap();
  const r = cp.spawnSync('node', ['scripts/list-test-flagged-orders.js', '--file', file, '--json', '--days', '30'], { cwd: ROOT, env: { ...process.env, STORAGE_DIR: path.join(dir, 'never-created') }, encoding: 'utf8' });
  let rows = []; try { rows = JSON.parse(r.stdout); } catch (e) { /* shown below */ }
  const ids = rows.map((x) => x.id), why = (id) => ((rows.find((x) => x.id === id) || {}).why || []).map((w) => w.why).join('|');
  ok(r.status === 0 && ids.includes('CAD-TESTCO') && ids.includes('CAD-STAFF1') && ids.includes('CAD-OLDRUL') && ids.includes('CAD-SUSPCT'), 'lists the test checkout, the staff-signal order, the old-rule (recipient marker) quote and the suspicious live order', [r.status, r.stderr, ids]);
  ok(!ids.includes('CAD-REAL01') && !ids.includes('CAD-PAIDOLD') && !ids.includes('CAD-ANCIENT'), 'does not list a clean real order, a real Stripe-paid order, or one older than --days', ids);
  ok(/test checkout/.test(why('CAD-TESTCO')) && /staff signal/.test(why('CAD-STAFF1')) && /OLD RULE/.test(why('CAD-OLDRUL')) && /suspicious \(live\)/.test(why('CAD-SUSPCT')), 'each row says why it was listed', rows.map((x) => [x.id, why(x.id)]));
  ok(rows.find((x) => x.id === 'CAD-SUSPCT').alerted === true && rows.find((x) => x.id === 'CAD-TESTCO').likelyTeamTest === true, 'rows show "alert sent" and "likely team test"');
  const t = cp.spawnSync('node', ['scripts/list-test-flagged-orders.js', '--file', file], { cwd: ROOT, env: { ...process.env, STORAGE_DIR: path.join(dir, 'never-created') }, encoding: 'utf8' });
  ok(t.status === 0 && /READ-ONLY/.test(t.stdout) && /CAD-OLDRUL/.test(t.stdout) && /call these clients/i.test(t.stdout), 'the plain-text list is readable and says READ-ONLY');
  ok(snap() === before && !fs.existsSync(path.join(dir, 'never-created')), 'READ-ONLY: orders file and folder byte-for-byte unchanged, nothing created (dry run)');
  ok(!/writeFile|appendFile|unlink|rename|mkdirSync|method: '(POST|PUT|DELETE|PATCH)'|https?\.request|nodemailer|require\('stripe|\.send\(/i.test(fs.readFileSync(path.join(ROOT, 'scripts/list-test-flagged-orders.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//, '')), 'the script contains no write, network or mail calls');
  // --stripe: read-only reconciliation against a local Stripe stand-in (never the real Stripe API)
  const http = require('http');
  const seen = [];
  const sv = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ has_more: false, data: [
      { id: 'cs_paid_1', metadata: { orderId: 'CAD-TESTCO' }, payment_status: 'paid', status: 'complete', amount_total: 45000, livemode: true },
      { id: 'cs_open_1', metadata: { orderId: 'CAD-STAFF1' }, payment_status: 'unpaid', status: 'expired', amount_total: 45000, livemode: true },
    ] }));
  });
  await new Promise((r) => sv.listen(0, '127.0.0.1', r));
  const sr = await new Promise((resolve) => { const ch = cp.spawn('node', ['scripts/list-test-flagged-orders.js', '--file', file, '--json', '--stripe'], { cwd: ROOT, env: { ...process.env, STRIPE_RECON_KEY: 'rk_test_FAKE_RECON', STRIPE_SECRET_KEY: '', STRIPE_API_BASE: 'http://127.0.0.1:' + sv.address().port } }); let o = ''; ch.stdout.on('data', (d) => { o += d; }); ch.on('close', (code) => resolve({ code, o })); });
  sv.close();
  let sj = {}; try { sj = JSON.parse(sr.o); } catch (_) { /* below */ }
  const vr = (id) => ((sj.rows || []).find((x) => x.id === id) || {}).stripe || '';
  ok(sr.code === 0 && /PAID IN STRIPE \$450 \(cs_paid_1\)/.test(vr('CAD-TESTCO')) && /not paid/.test(vr('CAD-STAFF1')) && /no Stripe Checkout Session/.test(vr('CAD-OLDRUL')), '--stripe: flags a no-charge order that Stripe shows as PAID, and confirms the others were not charged', [sr.code, sj.stripeNote, (sj.rows || []).map((x) => [x.id, x.stripe])]);
  ok(seen.length >= 1 && seen.every((x) => x.method === 'GET' && /^\/v1\/checkout\/sessions\?/.test(x.url) && x.auth === 'Bearer rk_test_FAKE_RECON'), '--stripe only sends read-only GET /v1/checkout/sessions with STRIPE_RECON_KEY', seen);
  const nk = cp.spawnSync('node', ['scripts/list-test-flagged-orders.js', '--file', file, '--stripe'], { cwd: ROOT, env: { ...process.env, STRIPE_RECON_KEY: '', STRIPE_SECRET_KEY: '' }, encoding: 'utf8' });
  ok(nk.status === 0 && /Stripe check skipped: no Stripe key/.test(nk.stdout), '--stripe without a key says so and still lists (no Stripe call)');
  ok(snap() === before, 'still READ-ONLY after the --stripe runs');
  fs.rmSync(dir, { recursive: true, force: true });
}
};

console.log('\n[B] Alert text');
const flagged = { ...heigzl, id: 'CAD-FLAG01', staffTest: true, notes: 'TEST ORDER kaila', contact: { name: 'Kaila Rivera', email: 'kaila@californiaartdelivery.com', phone: '415-221-0199' }, schedule: { date: '2026-12-16', deliveryDate: '2026-12-17', timePref: 'morning', deliveryTimePref: 'afternoon' } };
{
  const a = TC.buildAlert(flagged, { stage: 'order created (main page)' });
  ok(a.subject === 'POSSIBLE REAL CLIENT – please call to verify: CAD-FLAG01', `subject: "${a.subject}"`);
  ok(/Name: Kaila Rivera/.test(a.body) && /Phone: 415-221-0199/.test(a.body) && /Email: kaila@californiaartdelivery\.com/.test(a.body), 'body: customer name, phone, email');
  ok(/Pickup: .*December 16/.test(a.body) && /Delivery: .*December 17/.test(a.body) && /1 Main St/.test(a.body) && /333 Melrose Ave/.test(a.body), 'body: pickup and delivery dates and addresses');
  ok(/Morning|morning|AM/.test(a.body) && /PM/.test(a.body), 'body: pickup and delivery windows');
  ok(/Oil on canvas|painting|Painting/i.test(a.body) && /Would-be price: \$450/.test(a.body), 'body: items and the would-be price');
  ok(/staff test link \(server-verified STAFF_TEST_TOKEN\) \(on the staff test link: "token verified by the server/.test(a.body) && /placed through the staff test link/.test(a.body) && a.kind === 'flagged', 'body: which marker fired and on which field (the explicit staff signal)', a.body.split('\n').filter((l) => /staff test/.test(l)));
  ok(/ORDER REFERENCE\nOrder ID: CAD-FLAG01\nOrder details: .*\/admin/.test(a.body) && /ONLINE ORDER CAD-FLAG01/.test(a.body), 'body: order reference (id, admin link, how to find the schedule row)');
  { const w = TC.buildAlert({ ...flagged, scheduleRef: { tab: 'SCHEDULE 2026', rows: [412, 413] } }); ok(/Schedule row: tab "SCHEDULE 2026" row 412, 413/.test(w.body), 'body: schedule tab and rows when the order records them'); }
  ok(a.body.split('\n').includes('Logistics: call the client to confirm the job, or confirm it was a team member testing.'), 'body: the exact Logistics line');
  ok(/Likely team test: .*kaila@californiaartdelivery\.com/.test(a.body) && a.likelyTeam, 'team address => "Likely team test" line (alert still built)');
  const b = TC.buildAlert({ ...flagged, id: 'CAD-SUSP02', staffTest: false, notes: 'hi', contact: { name: 'Pat Real', email: 'pat.real@gmail.com', phone: '415-555-0199', phoneConfirmed: true } });
  ok(b.kind === 'suspicious' && !/Likely team test/.test(b.body) && !b.likelyTeam && /Logistics: call the client/.test(b.body), 'a suspicious (guessed marker) order with a normal address => alert, no "Likely team test" line');
  ok(/treated as a normal, REAL order/.test(b.body) && /placeholder-looking phone \(on the customer phone: "415-555-0199"\)/.test(b.body) && /confirmed 'this is my real number'/.test(b.body), 'suspicious alert: says it stayed a real order, names the marker and field, notes the customer confirmed the number');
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
  const unv = { ...flagged, status: 'confirmed', payment: { method: 'mock_card', status: 'paid', amount: 450, ref: 'mock_test_9' } };
  const ut = EM.confirmationText(unv, false), uh = EM.TEMPLATES.confirmation(unv), ur = EM.TEMPLATES.payment_received(unv);
  ok(/Needs verification – nothing charged/.test(ut.body) && !/Total paid|Paid today|Paid in full|Paid:/.test(ut.body) && /^Needs verification – nothing charged: /.test(ut.subject), 'live site, mock payment that is not an explicit test: "Needs verification – nothing charged", never "Paid"', ut.body.split('\n').filter((l) => /paid|verif/i.test(l)));
  ok(/Needs verification – nothing charged/.test(uh.subject + uh.html) && !/Total paid|Paid today|Paid in full/.test(uh.html) && /Needs verification – nothing charged/.test(ur.subject) && !/Payment received|Total paid|Paid today|We received your payment/.test(ur.subject + ur.html), 'its order-summary and payment_received emails say it too');
  process.env.LIVE_PAYMENTS = '';
  ok(/Total paid/.test(EM.confirmationText(unv, false).body) && !/Needs verification/.test(EM.confirmationText(unv, false).body), 'live payments OFF (test site): the mock stand-in still says "Total paid", so the staging suites keep working');
  process.env.LIVE_PAYMENTS = '1';
  ok(/Total paid: \$450/.test(EM.confirmationText(real, false).body) && !/TEST – nothing/.test(EM.confirmationText(real, false).body + EM.TEMPLATES.confirmation(real).html), 'a really paid order still says "Total paid" and nothing about a test');
}

(async () => {
  await listScriptChecks();
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed });
  const year2027 = require('./fixtures/schedule-2027-ext');
  year2027.addScheduleYear(bridge, seed, { cycles: 10 });
  const liveBookObj = bridge.addBook('LIVE-SCHEDULE-MOCK', seed);
  const live2027 = year2027.rows2027(seed, { cycles: 10 });
  liveBookObj._mk('SCHEDULE 2027', live2027, live2027.length + 200, 36);
  bridge.props.LIVE_SPREADSHEET_ID = 'LIVE-SCHEDULE-MOCK';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-testcap-'));
  const daysFile = path.join(tmp, 'days.json');
  process.env.SHEET_DAYS_FIXTURE = 'catalog'; process.env.NODE_ENV = 'test';
  const SDx = require('../lib/sheet-days'); SDx.loadFixture();
  const daysSrc = { days: JSON.parse(JSON.stringify(SDx.days())) };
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
    SHEET_DAYS_FIXTURE: daysFile, SUBMIT_SCHEDULE_MAX_AGE_MS: '300', TEST_ONLY_MOCK_AS_LIVE: '', TEST_CAPTURE_RETRY_MS: '300,600,900', STAFF_TEST_TOKEN: TOKEN, STAFF_CHECK_PER_MIN: '4' }, stdio: ['ignore', 'pipe', 'pipe'] });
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

    console.log('\n[1b] Guessed markers on the PAYER (555 phone + a QA-looking email + a typed "TEST ORDER", no staff link), live: stays a normal LIVE order, pays through real Stripe, one "suspicious" alert');
    {
      bridge.mails.length = 0;
      const gp = await post('/api/orders', at(1, { notes: 'TEST ORDER typed by a shopper ' + Date.now(), contact: { name: 'Pat Livepayer', email: 'qa-pat.live@gmail.com', phone: '(415) 555-0199', phoneConfirmed: true, clientType: 'Collector' } }));
      ok(gp.status === 200 && !gp.j.order.qa && gp.j.order.contact.phoneConfirmed === true, 'payer 555 phone: order NOT flagged qa, the "this is my real number" confirmation is stored', [gp.status, gp.j && gp.j.error]);
      const sg = sessionsBefore();
      const gpay = await post(`/api/orders/${gp.j.id}/pay`, { method: 'stripe' });
      const gm = stripeCalls('sessions.create').slice(sg);
      ok(gpay.status === 200 && /checkout\.stripe\.test/.test(gpay.j.redirect || '') && gm.length === 1 && gm[0].livemode === true, 'it goes to the LIVE Stripe checkout, not the free test checkout', [gpay.status, gpay.j && (gpay.j.error || gpay.j.redirect)]);
      ok(await waitFor(() => alertsFor(gp.j.id).length >= 1, 10000), 'a "suspicious order" POSSIBLE REAL CLIENT alert is mailed once');
      const ga = alertsFor(gp.j.id)[0] || {};
      ok(/treated as a normal, REAL order/.test(ga.body) && /placeholder-looking phone \(on the customer phone/.test(ga.body) && /confirmed 'this is my real number'/.test(ga.body) && /ORDER REFERENCE\nOrder ID: /.test(ga.body) && /Logistics: call the client to confirm the job/.test(ga.body) && /Likely team test/.test(ga.body), 'alert: real order, marker + field, customer confirmed the number, order reference, Logistics line, "Likely team test"', (ga.body || '').slice(0, 900));
      const gevt = JSON.stringify({ id: 'evt_tc_2', type: 'checkout.session.completed', livemode: true, data: { object: { id: gm[0].id, metadata: { orderId: gp.j.id, saveMethod: '0' }, payment_status: 'paid', amount_total: gm[0].amount } } });
      await post('/api/stripe/webhook', gevt, { 'stripe-signature': 'fake-sig' });
      ok(await waitFor(async () => (await order(gp.j.id)).scheduleStatus === 'saved', 15000) && rowsIn(liveBookObj, gp.j.id) > 0 && rowsIn(bridge.book, gp.j.id) === 0, 'after the Stripe payment it is on the REAL SCHEDULE, not the TEST copy');
      const gc = await waitFor(() => bridge.mails.some((m) => m.to === 'qa-pat.live@gmail.com' && /Total paid/.test(m.body || '')), 15000);
      ok(gc, 'its customer email says "Total paid" (verified Stripe payment)');
      await sleep(900);
      ok(alertsFor(gp.j.id).length === 1, 'still exactly one alert after payment');
    }

    console.log('\n[2] Staff test link (server-verified token), main page: flagged, alert sent, test checkout says TEST – nothing charged');
    bridge.mails.length = 0;
    const tp = await post('/api/orders', at(1, { staffTestToken: TOKEN, notes: 'TEST ORDER sam ' + Date.now(), contact: { name: 'Sam Wilder', email: 'sam.wilder@californiaartdelivery.com', phone: '415-221-0199', clientType: 'Collector' } }));
    ok(tp.status === 200 && tp.j.order.qa === true && tp.j.order.staffTest === true && !JSON.stringify(tp.j.order).includes(TOKEN), 'valid staff test link token: order flagged qa (and staffTest stored, the token is not)', [tp.status, tp.j && tp.j.error]);
    ok(await waitFor(() => alertsFor(tp.j.id).length >= 1, 10000), 'POSSIBLE REAL CLIENT alert is mailed as soon as the order is created (before any payment)');
    const al = alertsFor(tp.j.id)[0] || {};
    ok(al.subject === `POSSIBLE REAL CLIENT – please call to verify: ${tp.j.id}` && !/^\[TEST SITE\]/.test(al.subject), `subject exactly as specified, no [TEST SITE] prefix ("${al.subject}")`);
    ok(/contact@californiaartdelivery\.com/.test(al.to || ''), `goes to the CAD inbox the way other team alerts do (${al.to})`);
    ok(/Name: Sam Wilder/.test(al.body) && /Phone: 415-221-0199/.test(al.body) && /Email: sam\.wilder@californiaartdelivery\.com/.test(al.body), 'alert: customer name, phone and email');
    ok(new RegExp(days[1].replace(/-/g, '[^0-9]*') + '|January|December').test(al.body), 'alert: the dates');
    ok(/2001 Union St/.test(al.body) && /3450 Sacramento St/.test(al.body) && /Oil on canvas|painting/i.test(al.body), 'alert: pickup and delivery addresses, items');
    ok(/Would-be price: \$\d/.test(al.body), 'alert: would-be price', al.body.split('\n').filter((l) => /price|Total/i.test(l)));
    ok(/staff test link \(server-verified STAFF_TEST_TOKEN\)/.test(al.body), 'alert: marker and field');
    ok(new RegExp('Order ID: ' + tp.j.id).test(al.body) && /ONLINE ORDER /.test(al.body), 'alert: the order reference');
    ok(/\nLogistics: call the client to confirm the job, or confirm it was a team member testing\.\n/.test(al.body), 'alert: Logistics line');
    ok(/Likely team test: .*sam\.wilder@californiaartdelivery\.com/.test(al.body), 'team address => "Likely team test" line (alert still sent)');
    const s1 = sessionsBefore();
    const tpay = await post(`/api/orders/${tp.j.id}/pay`, { method: 'stripe' });
    ok(tpay.status === 200 && tpay.j.order && tpay.j.order.payment.testOrder === true && sessionsBefore() === s1, 'explicit test order uses the no-charge test checkout (no Stripe session)', [tpay.status, tpay.j && tpay.j.error]);
    ok(await waitFor(() => rowsIn(bridge.book, tp.j.id) > 0, 15000) && rowsIn(liveBookObj, tp.j.id) === 0, 'rows go to the TEST copy only');
    const tconf = await waitFor(() => bridge.mails.some((m) => m.to === 'sam.wilder@californiaartdelivery.com' && m.subject.includes(tp.j.id)), 15000);
    const tm = bridge.mails.find((m) => m.to === 'sam.wilder@californiaartdelivery.com' && m.subject.includes(tp.j.id)) || {};
    ok(tconf && /^TEST – nothing charged: /.test(tm.subject) && /TEST – nothing charged \(amount that would have been due today: \$/.test(tm.body) && !/Total paid|Paid today|Paid in full/.test(tm.body + (tm.html || '')), `customer email: TEST – nothing charged, not "Total paid" ("${tm.subject}")`, (tm.body || '').split('\n').filter((l) => /paid|TEST/i.test(l)));
    await sleep(1200);
    ok(alertsFor(tp.j.id).length === 1, `exactly one POSSIBLE REAL CLIENT alert across creation + payment (${alertsFor(tp.j.id).length})`);
    const dup = await post('/api/orders', at(1, { staffTestToken: TOKEN, quoteOnly: true, notes: 'TEST ORDER sam two ' + Date.now(), contact: { name: 'Sam Wilder', email: 'sam.wilder@californiaartdelivery.com', phone: '415-221-0199', clientType: 'Collector' } }));
    await sleep(900);
    ok(alertsFor(tp.j.id).length === 1 && alertsFor(dup.j.id || '').length === 1, 'a second order alerts once for itself; the first order is never alerted again');
    ok(!bridge.mails.some((m) => m.subject.includes(tp.j.id) && /TEST ORDER booked with the no-charge/.test(m.subject)), 'the old "TEST ORDER booked" alert is replaced by the new one (no double mail)');
    const stored = await order(tp.j.id);
    ok(stored.testCaptureAlert && stored.testCaptureAlert.ok === true && stored.testCaptureAlert.kind === 'flagged' && stored.testCaptureAlert.markers.some((m) => /^staff test/.test(m)), 'the order records the alert (ok, kind, marker) for follow-up', stored.testCaptureAlert);

    console.log('\n[2b] REGRESSION (Dot): team / QA email + TEST ORDER typed by a shopper WITHOUT a valid staff link => real checkout, "Likely team test" alert');
    for (const [k, em, extra] of [
      ['californiaartdelivery.com address + TEST ORDER note, no token', 'kaila@californiaartdelivery.com', { notes: 'TEST ORDER kaila ' + Date.now() }],
      ['lockedinmethod.com address + TEST ORDER note, no token', 'chad@lockedinmethod.com', { notes: 'TEST ORDER chad ' + Date.now() }],
      ['qa- address + TEST ORDER note + client-sent staffTest:true', 'qa-team-1@gmail.com', { notes: 'TEST ORDER qa ' + Date.now(), staffTest: true }],
    ]) {
      bridge.mails.length = 0;
      const c = await post('/api/orders', at(0, { quoteOnly: true, contact: { name: 'Team Tester', email: em, phone: '415-221-0000', clientType: 'Collector' }, ...extra }));
      ok(c.status === 200 && !c.j.order.qa && !c.j.order.staffTest, `${k}: NOT flagged, a normal real order`, [c.status, c.j && c.j.error, c.j && c.j.order && c.j.order.qa]);
      ok(await waitFor(() => alertsFor(c.j.id).length === 1, 10000), `${k}: one alert`);
      const a = alertsFor(c.j.id)[0] || {};
      ok(new RegExp('Likely team test: .*' + em.replace(/\./g, '\\.')).test(a.body || '') && /treated as a normal, REAL order/.test(a.body || ''), `${k}: alert says it stayed a REAL order, with the "Likely team test" line`, (a.body || '').split('\n').filter((l) => /Likely|REAL/.test(l)));
    }
    {
      bridge.mails.length = 0;
      const n1 = await post('/api/orders', at(0, { quoteOnly: true, contact: { name: 'Team Tester', email: 'kaila@californiaartdelivery.com', phone: '415-221-0000', clientType: 'Collector' } }));
      const n2 = await post('/api/orders', at(0, { quoteOnly: true, contact: { name: 'Plain Person', email: 'plain.person@gmail.com', phone: '415-221-0003', clientType: 'Collector' }, notes: 'TEST ORDER but a normal address ' + Date.now() }));
      await sleep(1200);
      ok(n1.status === 200 && !n1.j.order.qa && alertsFor(n1.j.id).length === 0, 'a team email WITHOUT the note: not flagged (stays a normal live order), no alert', [n1.status, n1.j && n1.j.error]);
      ok(n2.status === 200 && !n2.j.order.qa && alertsFor(n2.j.id).length === 1 && /treated as a normal, REAL order/.test((alertsFor(n2.j.id)[0] || {}).body), 'the TEST ORDER note WITHOUT a team/QA email: not flagged, stays live, only a "suspicious" alert', [n2.status, n2.j && n2.j.error]);
    }

    console.log('\n[2e] N10 (Dot): a WRONG / expired staff token is REFUSED (403, no order created), never turned into a real order');
    {
      const ordersNow = () => { try { return JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'orders.json'), 'utf8')).length; } catch (_) { return 0; } };
      const n0 = ordersNow(), sb0 = sessionsBefore();
      bridge.mails.length = 0;
      for (const [k, body, hdr] of [
        ['main, wrong token in the body', at(0, { staffTestToken: TOKEN + 'x', notes: 'TEST ORDER wrong ' + Date.now(), contact: { name: 'Wrong Tok', email: 'kaila@californiaartdelivery.com', phone: '415-221-0010', clientType: 'Collector' } }), {}],
        ['main, empty token field (blocked tab)', at(0, { staffTestToken: '', notes: 'blocked ' + Date.now(), contact: { name: 'Blocked Tab', email: 'blocked.tab@gmail.com', phone: '415-221-0011', clientType: 'Collector' } }), {}],
        ['main, wrong token in the x-cad-staff-test header', at(0, { notes: 'hdr ' + Date.now(), contact: { name: 'Hdr Tok', email: 'hdr.tok@gmail.com', phone: '415-221-0012', clientType: 'Collector' } }), { 'x-cad-staff-test': 'nope-nope-nope-nope-nope-nope' }],
        ['main, quote-only with a wrong token', at(0, { quoteOnly: true, staffTestToken: 'short', contact: { name: 'Quote Wrong', email: 'quote.wrong@gmail.com', phone: '415-221-0013', clientType: 'Collector' } }), {}],
      ]) {
        const r = await post('/api/orders', body, hdr);
        ok(r.status === 403 && r.j && r.j.staffTestInvalid === true && r.j.error === 'Test link invalid or expired. No order was placed.' && !r.j.id && !JSON.stringify(r.j).includes(TOKEN), `${k}: 403 "Test link invalid or expired. No order was placed.", no order id`, [r.status, r.j]);
      }
      await sleep(600);
      ok(n0 > 0 && ordersNow() === n0 && sessionsBefore() === sb0 && bridge.mails.length === 0, 'NO order saved, no Stripe session, no mail for any refused request', [ordersNow(), n0, sessionsBefore(), sb0, bridge.mails.length]);
      const pay = await post(`/api/orders/${h.j.id}/pay`, { method: 'stripe', staffTestToken: 'wrong-wrong-wrong-wrong-wrong' });
      ok(pay.status === 403 && pay.j.staffTestInvalid === true && sessionsBefore() === sb0, 'Pay carrying a wrong staff token: 403, no Stripe session', [pay.status, pay.j]);
      const good = await post('/api/orders/' + tp.j.id + '/pay', { method: 'stripe', staffTestToken: TOKEN });
      ok(good.status !== 403, 'Pay carrying the RIGHT token is not refused by the token check', [good.status, good.j && good.j.error]);
    }
    console.log('\n[2f] N10: POST /api/staff-test/check answers only { valid }, constant-time, never echoes, rate-limited; N9: no Referer');
    {
      const c1 = await post('/api/staff-test/check', { token: TOKEN });
      ok(c1.status === 200 && JSON.stringify(c1.j) === '{"valid":true}', 'right token: exactly {"valid":true}', c1);
      const c2 = await post('/api/staff-test/check', { token: TOKEN + 'x' });
      ok(c2.status === 200 && JSON.stringify(c2.j) === '{"valid":false}', 'wrong token: exactly {"valid":false} (token not echoed)', c2);
      const c3 = await post('/api/staff-test/check', { token: { $gt: '' } });
      ok(c3.j && c3.j.valid === false, 'non-string token: valid false');
      const g = await fetch(BASE + '/api/staff-test/check?token=' + TOKEN);
      const gt = await g.text();
      ok(!/"valid":true/.test(gt), 'GET (token in the URL) never answers valid', [g.status, gt.slice(0, 80)]);
      let last = null; for (let i = 0; i < 4; i++) last = await post('/api/staff-test/check', { token: 'guess-' + i });
      const after = await post('/api/staff-test/check', { token: TOKEN });
      ok(last.status === 429 && after.status === 429 && after.j.valid === false, 'after 4 wrong tries a minute (STAFF_CHECK_PER_MIN in this test) every check gets 429 {valid:false}, even the right token', [last.status, after.status]);
      ok(!/staff|token/i.test(JSON.stringify(c1.j).replace('valid', '')), 'answer carries nothing but valid');
      for (const pth of ['/', '/palomas/', '/index.html']) {
        const r = await fetch(BASE + pth);
        ok(r.headers.get('referrer-policy') === 'no-referrer', `N9: ${pth} sends Referrer-Policy: no-referrer`, r.headers.get('referrer-policy'));
      }
      for (const f of ['public/index.html', 'public/palomas/index.html']) ok(/<meta name="referrer" content="no-referrer">/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), `N9: ${f} has <meta name="referrer" content="no-referrer">`);
    }

    console.log('\n[2c] Flagged quote request and pay-later paths are alerted at creation too');
    {
      bridge.mails.length = 0;
      const q = await post('/api/orders', at(0, { staffTestToken: TOKEN, quoteOnly: true, notes: 'TEST ORDER quote ' + Date.now(), contact: { name: 'Quote Qa', email: 'qa-quote@gmail.com', phone: '415-221-0177', clientType: 'Collector' } }));
      ok(q.status === 200 && q.j.status === 'pending_approval' && q.j.order.qa === true, 'quote-only explicit staff test accepted and flagged', [q.status, q.j && q.j.error]);
      ok(await waitFor(() => alertsFor(q.j.id).length === 1, 10000), 'a flagged QUOTE request is alerted (it would otherwise sit on the TEST copy unseen)');
      bridge.mails.length = 0;
      const q2 = await post('/api/orders', at(0, { quoteOnly: true, contact: { name: 'Quote Real', email: 'quote.real@gmail.com', phone: '415-555-0177', clientType: 'Collector' } }));
      ok(q2.status === 200 && q2.j.status === 'pending_approval' && !q2.j.order.qa, 'quote request with a payer 555 phone is a normal live quote (not flagged)', [q2.status, q2.j && q2.j.error]);
      ok(await waitFor(() => alertsFor(q2.j.id).length === 1, 10000), '...and the team still gets the one "suspicious" alert for it');
    }

    console.log('\n[2d] A failed first send is retried until it goes out');
    {
      bridge.mails.length = 0;
      bridge.setFault({ mode: 'fail500', count: 2 }); // the next two bridge calls fail
      const f = await post('/api/orders', at(1, { staffTestToken: TOKEN, notes: 'TEST ORDER retry ' + Date.now(), contact: { name: 'Retry Case', email: 'retry.case@californiaartdelivery.com', phone: '415-221-0166', clientType: 'Collector' } }));
      const got = await waitFor(() => f.j && alertsFor(f.j.id).length >= 1, 15000);
      bridge.setFault({ mode: 'none', count: 0 });
      await sleep(500);
      const so = (await order(f.j.id)) || {};
      ok(got && alertsFor(f.j.id).length === 1 && so.testCaptureAlert && so.testCaptureAlert.ok === true && so.testCaptureAlert.attempts >= 2, `alert delivered once, after the first sends failed and were retried (attempts: ${so.testCaptureAlert && so.testCaptureAlert.attempts})`, [f.status, f.j && f.j.error, so.testCaptureAlert, alertsFor(f.j && f.j.id).length]);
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
      const pg = palBase({ phone: '(831) 555-0123', phoneConfirmed: true });
      const pgd = await pav(pg);
      bridge.mails.length = 0;
      const pgo = await post('/api/palomas/orders', { ...pg, schedule: { date: pgd.pu, deliveryDate: pgd.de } });
      const sb2 = sessionsBefore();
      const pgp = await post(`/api/orders/${pgo.j.id}/pay`, { method: 'card' });
      ok(pgo.status === 200 && !pgo.j.order.qa && pgo.j.order.contact.phoneConfirmed === true && pgp.status === 200 && /checkout\.stripe\.test/.test(pgp.j.redirect || '') && sessionsBefore() === sb2 + 1, "Paloma's client with a 555 phone (confirmed real): LIVE checkout, not flagged, confirmation stored", [pgo.status, pgp.status, pgp.j && pgp.j.error]);
      ok(await waitFor(() => alertsFor(pgo.j.id).length === 1, 10000) && /treated as a normal, REAL order/.test((alertsFor(pgo.j.id)[0] || {}).body) && /confirmed 'this is my real number'/.test((alertsFor(pgo.j.id)[0] || {}).body), "Paloma's suspicious order: one alert, real order, confirmation noted");
    }
    {
      const pq = palBase({ email: 'qa-pal@example.com', phone: '(831) 624-0123', notes: 'TEST ORDER pal ' + Date.now() });
      const pqd = await pav(pq);
      bridge.mails.length = 0;
      const pqo = await post('/api/palomas/orders', { ...pq, staffTestToken: TOKEN, schedule: { date: pqd.pu, deliveryDate: pqd.de } });
      ok(pqo.status === 200 && pqo.j.order.qa === true && pqo.j.order.staffTest === true, "Paloma's staff-link test (valid token): flagged", [pqo.status, pqo.j && pqo.j.error]);
      ok(await waitFor(() => alertsFor(pqo.j.id).length === 1, 10000), "Paloma's flagged order: POSSIBLE REAL CLIENT alert sent");
      const pa = alertsFor(pqo.j.id)[0] || {};
      ok(pa.subject === `POSSIBLE REAL CLIENT – please call to verify: ${pqo.j.id}` && /Name: Pat Client/.test(pa.body) && /Phone: \(831\) 624-0123/.test(pa.body) && /Email: qa-pal@example\.com/.test(pa.body) && /Logistics: call the client to confirm the job, or confirm it was a team member testing\./.test(pa.body) && /Likely team test/.test(pa.body) && /Paloma/.test(pa.body) && /Would-be price: \$\d/.test(pa.body), "Paloma's alert: same subject, client, price, Logistics line, team line (qa-pal@example.com), partner order mention", pa.body);
      const pqp = await post(`/api/orders/${pqo.j.id}/pay`, { method: 'card', card: '' });
      ok(pqp.status === 200 && pqp.j.order.payment.testOrder === true, "Paloma's test order uses the no-charge test checkout", [pqp.status, pqp.j && pqp.j.error]);
      const pm = await waitFor(() => bridge.mails.some((m) => m.to === 'qa-pal@example.com' && m.subject.includes(pqo.j.id)), 15000);
      const pmail = bridge.mails.find((m) => m.to === 'qa-pal@example.com' && m.subject.includes(pqo.j.id)) || {};
      ok(pm && /^TEST – nothing charged: /.test(pmail.subject) && !/Total paid|Paid today|Paid in full/.test((pmail.body || '') + (pmail.html || '')), "Paloma's customer email: TEST – nothing charged", pmail.subject);
      await sleep(900);
      ok(alertsFor(pqo.j.id).length === 1, "Paloma's: one alert only");
    }

    console.log('\n[S] Staging check: new Code.gs (mock bridge runs it unchanged): a paid real order is on SCHEDULE, a staff-link test on the TEST copy, no live charge');
    {
      ok(rowsIn(liveBookObj, h.j.id) > 0 && rowsIn(bridge.book, h.j.id) === 0, `paid-path order ${h.j.id} (fake live Stripe webhook, no real charge) is on the real SCHEDULE only`);
      ok(rowsIn(bridge.book, tp.j.id) > 0 && rowsIn(liveBookObj, tp.j.id) === 0, `staff-link test ${tp.j.id} is on the TEST copy only`);
      const ss = await (await fetch(BASE + '/api/sync-status')).json();
      const gsv = (fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8').match(/var CODE_GS_VERSION = '([^']+)'/) || [])[1];
      ok(gsv && ss.codeGs && ss.codeGs.version === gsv && ss.codeGs.expected === gsv && ss.codeGs.upToDate === true, `/api/sync-status shows the live Code.gs version (${ss.codeGs && ss.codeGs.version}) and that it matches this site`, ss.codeGs);
      ok(/Schedule bridge Code\.gs version: .*\(match\)/.test(out), 'the server log names the Code.gs version');
      const SY = require('../lib/sheets-sync');
      SY.noteCodeGsVersion({ ok: true, rows: [] });
      ok(/none \(older Code\.gs/.test(SY.codeGsStatus().version) && SY.codeGsStatus().upToDate === false, 'an older Code.gs that sends no stamp is reported as "none (older Code.gs...)", not an error');
    }

    {
      const pn = palBase({ email: 'kaila@californiaartdelivery.com', phone: '(831) 624-0177', notes: 'TEST ORDER pal no token ' + Date.now() });
      const pnd = await pav(pn);
      bridge.mails.length = 0;
      const pno = await post('/api/palomas/orders', { ...pn, staffTest: true, schedule: { date: pnd.pu, deliveryDate: pnd.de } });
      const sb3 = sessionsBefore();
      const pnp = await post(`/api/orders/${pno.j.id}/pay`, { method: 'card' });
      ok(pno.status === 200 && !pno.j.order.qa && pnp.status === 200 && /checkout\.stripe\.test/.test(pnp.j.redirect || '') && sessionsBefore() === sb3 + 1, "Paloma's REGRESSION: team email + TEST ORDER (+ client-sent staffTest:true) without a token => real live Stripe checkout", [pno.status, pnp.status, pnp.j && pnp.j.error]);
      ok(await waitFor(() => alertsFor(pno.j.id).length === 1, 10000) && /Likely team test/.test((alertsFor(pno.j.id)[0] || {}).body), "Paloma's: one alert with \"Likely team test\"");
    }
    {
      const nOrders = () => { try { return JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'orders.json'), 'utf8')).length; } catch (_) { return -1; } };
      const before = nOrders();
      const pw = palBase({ email: 'pat.wrong@gmail.com', phone: '(831) 624-0190', notes: 'pal wrong ' + Date.now() });
      const pwd = await pav(pw);
      const r = await post('/api/palomas/orders', { ...pw, staffTestToken: TOKEN.slice(0, -1) + 'Z', schedule: { date: pwd.pu, deliveryDate: pwd.de } });
      ok(r.status === 403 && r.j && r.j.staffTestInvalid === true && !r.j.id && before > 0 && nOrders() === before, "Paloma's N10: wrong staff token => 403, no order saved", [r.status, r.j && r.j.error, before, nOrders()]);
    }

    console.log('\n[4] Client pages say it (static check of both pages)');
    const app = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8'), pal = fs.readFileSync(path.join(ROOT, 'public/palomas/palomas.js'), 'utf8');
    ok(/testPay \? `<b>TEST – nothing charged<\/b>/.test(app) && /const testPay = !!p\.testOrder/.test(app) && /needsVerify \? `<b>Needs verification – nothing charged<\/b>`/.test(app), 'main page confirmation: TEST – nothing charged, and Needs verification – nothing charged');
    ok(/reallyPaid && testPay \? `<p><b>TEST – nothing charged<\/b>/.test(pal) && /reallyPaid && needsVerify \? `<p><b>Needs verification – nothing charged<\/b>/.test(pal), "Paloma's confirmation: Paid line says TEST / Needs verification instead of Paid");
    ok(/data-phonesoft/.test(app) && /This is my real number/.test(app) && /V\.fakePhone\(S\.contact\.phone\) && !S\.contact\.phoneConfirmed/.test(app), 'main page: inline fake-phone check with "This is my real number"');
    ok(/withStaffTest\(payload\(\)\)/.test(app) && /withStaffTest\(payload\(/.test(pal) && [app, pal].every((x) => /history\.replaceState\(history\.state, '', u\.pathname \+ u\.search\)/.test(x) && /const hadStaff = staffish\(rawHash, rawSearch\)/.test(x)), 'both pages send the staff test link token with the order and strip it from the address bar');
    ok(/id="dPhoneSoft"/.test(fs.readFileSync(path.join(ROOT, 'public/palomas/index.html'), 'utf8')) && /fakePhoneNow\(\) && !d\.phoneConfirmed/.test(pal), "Paloma's page: the same inline check, confirm box");
    ok(!/Test booking:<\/b> this order has a test marker/.test(app + pal), 'old "this order has a test marker" wording is gone from both pages');
    ok(/app\.js\?v=86/.test(fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8')) && /palomas\.js\?v=54/.test(fs.readFileSync(path.join(ROOT, 'public/palomas/index.html'), 'utf8')), 'cache stamps bumped (app.js v=86, palomas.js v=54)');
    ok(!/STRIPE_SECRET_KEY refused/.test(out), 'server accepted the live-mode configuration');
  } catch (e) { fail++; console.log('  FAIL: exception', e.stack); }
  finally { child.kill(); await bridge.close(); }
  if (fail) { console.log(out.split('\n').filter((l) => /error|fail/i.test(l)).slice(-15).join('\n')); console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
  console.log(`\n${pass} passed, 0 failed`);
})();
