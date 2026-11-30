/**
 * Paloma's pay-later backup (PALOMAS-PAYLATER-001, Chad t2265u/t2266u): staff code only, card/cash/check preference, booked now,
 * sheet AMT DUE / Amount Paid 0 / PAY LATER notes, client-only warm confirmation (HTML + text), one team alert, zero Paloma's mail,
 * pay now unchanged, checkers (scripts/verify-orders.js and Code.gs verifyAll) raise no CRITICAL.
 * Real server + unchanged Code.gs in the mock bridge (never the live sheet, no real email).   node scripts/palomas-paylater-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { startBridge } = require('./mock-bridge');
const PAL = require('../lib/palomas');
const { verifyOrder } = require('./verify-orders');
const failures = [], passes = [];
const ok = (c, m) => { (c ? passes : failures).push(m); console.log(c ? '  ok  :' : '  FAIL:', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4400 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`, ADMIN = 'paylater-admin-key-0123456789';
const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const get = async (p) => { const r = await fetch(BASE + p); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const RUN = Date.now().toString(36);
const it = (kind, size, value, qty = 1, name = kind) => ({ name, kind, size, value, qty });
const L = (c) => { let n = 0; for (const ch of c) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
const CODE = 'Palomas'; // the test default (lib/palomas.js); production overrides it with PALOMAS_STAFF_CODE_SHA256

(async () => {
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed: seed.map((r) => r.slice()) });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-paylater-'));
  const env = { ...process.env, PORT, STORAGE_DIR: storage, TEST_MODE: '1', ADMIN_KEY: ADMIN, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', HELPER_HOLD_ORDERS: '0',
    SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250', SHEETS_BACKOFF_SCALE: '0.01' };
  delete env.STRIPE_SECRET_KEY;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    await sleep(1200);
    const n = { i: 0 };
    const body = async (extra = {}, client = {}) => {
      n.i++;
      const b = { placedBy: { name: 'Arnie' }, pickupLocation: 'salinas', courtesy: false, items: [it('Dining Table', 'medium', 4500, 1, 'Pay later table ' + n.i)],
        delivery: { name: 'Pat Paylater' + n.i, phone: '(831) 555-01' + String(10 + n.i), email: `pat.paylater${n.i}.${RUN}@example.com`, street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921', notes: 'QA ' + RUN + ' ' + n.i, ...client },
        access: { mode: 'ground' }, ...extra };
      const a1 = await post('/api/palomas/availability', { ...b, leg: 'pickup' });
      const pu = a1.j.days[0].date;
      const a2 = await post('/api/palomas/availability', { ...b, leg: 'dropoff', pickupDate: pu });
      b.schedule = { date: pu, deliveryDate: a2.j.days[0].date };
      return b;
    };

    console.log('\n[1] Gate: staff code, method, combinations');
    let r = await post('/api/palomas/orders', await body({ payLater: { method: 'cash' } }));
    ok(r.status === 403, `pay later without the staff code is refused (${r.status})`);
    r = await post('/api/palomas/orders', await body({ payLater: { method: 'cash' }, pin: 'wrong' }));
    ok(r.status === 403, 'pay later with a wrong code is refused');
    r = await post('/api/palomas/orders', await body({ payLater: { method: 'zelle' }, pin: CODE }));
    ok(r.status === 400 && /Card, Cash or Check/.test(r.j.error), 'an unknown method is refused (400)');
    r = await post('/api/palomas/orders', await body({ payLater: { method: '' }, pin: CODE }));
    ok(r.status === 400, 'no method selected is refused (400)');
    r = await post('/api/palomas/orders', await body({ payLater: { method: 'cash' }, pin: CODE, payer: 'palomas' }));
    ok(r.status === 400, "pay later + Paloma's Pay is refused");
    r = await post('/api/palomas/orders', await body({ payLater: { method: 'cash' }, pin: CODE, payMode: 'link' }));
    ok(r.status === 400, 'pay later + payment link is refused');

    console.log('\n[2] Pay now is unchanged');
    const pn = await post('/api/palomas/orders', await body());
    ok(pn.status === 200 && pn.j.order.status === 'awaiting_payment' && !pn.j.payLater, 'pay now: order waits for payment as before');
    const pd = await post(`/api/orders/${pn.j.id}/pay`, { method: 'card', card: '4242 4242 4242 4242' });
    ok(pd.status === 200 && pd.j.order.status === 'confirmed' && pd.j.order.payment.status === 'paid', 'pay now: mock card pays and confirms as before');

    console.log('\n[3] Pay later: card, cash, check');
    const made = {};
    for (const m of ['card', 'cash', 'check']) {
      const b = await body({ payLater: { method: m }, pin: CODE, courtesy: true });
      const c = await post('/api/palomas/orders', b);
      const o = c.j && c.j.order;
      ok(c.status === 200 && o && o.status === 'confirmed' && o.payment.status === 'pay_later' && o.payment.preferred === m && o.payment.amount === 0 && o.partnerInfo.payLater === m, `${m}: booked now (confirmed, pay_later, prefers ${m})`);
      made[m] = { id: o && o.id, b, total: o && o.quote.total, o };
      const again = await post(`/api/orders/${o.id}/pay`, { method: 'card', card: '4242 4242 4242 4242' });
      ok(again.status === 409 && again.j.payLater, `${m}: a later /pay call cannot charge or overwrite the pay-later booking (409)`);
    }
    await sleep(4000);

    console.log('\n[4] Schedule rows (QA order -> TEST copy tab)');
    const tabs = bridge.book._sheets.map((s) => s.name);
    const findRows = (id) => { for (const s of bridge.book._sheets) { const rows = s.cells.filter((row) => String(row[L('J')] || '').includes('ONLINE ORDER ' + id)); if (rows.length) return { tab: s.name, rows }; } return { tab: '', rows: [] }; };
    for (const m of ['card', 'cash', 'check']) {
      const { tab, rows } = findRows(made[m].id);
      made[m].rows = rows;
      // The mock bridge has one book; a QA order is marked TEST ORDER there (the live bridge routes it to the TEST copy spreadsheet).
      ok(rows.length === 2 && rows.every((row) => /TEST ORDER \(not a real job\)/.test(String(row[L('J')]))), `${m}: 2 rows, both marked TEST ORDER (QA order; tab ${tab}; tabs ${tabs.join(', ')})`);
      const del = rows.find((row) => row[L('F')] === 'DEL') || [];
      const pu = rows.find((row) => row[L('F')] === 'PU') || [];
      ok(del[L('AF')] === 'AMT DUE', `${m}: Payment Status AMT DUE (got ${del[L('AF')]})`);
      ok(del[L('AG')] === 0, `${m}: Amount Paid 0 (got ${JSON.stringify(del[L('AG')])})`);
      ok(Number(del[L('AE')]) === made[m].total, `${m}: Amount Due = full total $${made[m].total} (got ${del[L('AE')]})`);
      ok(String(del[L('AI')]).startsWith(`PAY LATER: client prefers ${m}`), `${m}: Payment Notes start "PAY LATER: client prefers ${m}" (${String(del[L('AI')]).slice(0, 90)}...)`);
      ok(del[L('AH')] === '' || del[L('AH')] == null, `${m}: Pymnt method left blank for the team (got ${JSON.stringify(del[L('AH')])})`);
      ok([pu, del].every((row) => String(row[L('J')]).includes('PAY LATER: PAYMENT DUE, collect before or at delivery')), `${m}: both legs' Update Notes say PAY LATER: PAYMENT DUE, collect before or at delivery`);
      ok([pu, del].every((row) => row[L('I')] === 'Client confirmed day'), `${m}: Update Status follows the existing rule (Client confirmed day; got ${pu[L('I')]} / ${del[L('I')]})`);
      const probs = verifyOrder(made[m].o, [pu, del]);
      ok(!probs.some((p) => p.severity === 'CRITICAL'), `${m}: verify-orders.js raises no CRITICAL (${JSON.stringify(probs)})`);
    }
    const fake = JSON.parse(JSON.stringify(made.cash.o)); fake.payment = { method: 'mock_card', status: 'paid', amount: made.cash.total, ref: 'x' };
    ok(verifyOrder(fake, made.cash.rows).some((p) => p.severity === 'CRITICAL'), 'control: the same rows checked as a PAID order DO raise CRITICAL (checker still bites)');
    bridge.mails.length = bridge.mails.length; // keep
    const before = bridge.mails.length;
    const v = bridge.run('verifyAll');
    const newMails = bridge.mails.slice(before);
    const crit = newMails.filter((m) => /CRITICAL/.test(m.body || '') && ['card', 'cash', 'check'].some((k) => (m.body || '').includes(made[k].id)));
    ok(v && v.checked >= 3 && crit.length === 0, `Code.gs verifyAll (unchanged) checks the pay-later orders with no CRITICAL (checked ${v && v.checked}, alerts ${newMails.length})`);

    console.log('\n[5] Emails');
    const partnerDom = String(PAL.PARTNER_EMAIL).split('@')[1].toLowerCase();
    ok(!bridge.mails.some((m) => String(m.to || '').toLowerCase().includes(partnerDom)), `no email of any kind to a Paloma's address (${partnerDom})`);
    for (const m of ['card', 'cash', 'check']) {
      const o = made[m].o, to = o.contact.email.toLowerCase();
      const cm = bridge.mails.filter((x) => String(x.to).toLowerCase() === to);
      ok(cm.length === 1, `${m}: exactly one client email, to the client only (${cm.length})`);
      const e = cm[0] || {};
      const amt = '$' + Number(made[m].total).toLocaleString('en-US');
      ok(/^You’re booked, Pat: /.test(e.subject || '') && (e.subject || '').includes(o.id), `${m}: warm subject "${e.subject}"`);
      ok((e.body || '').includes(`Amount due: ${amt}. Our team will contact you to finalize the booking.`), `${m}: text has "Amount due: ${amt}. Our team will contact you to finalize the booking."`);
      ok((e.html || '').includes(`Amount due: ${amt}. Our team will contact you to finalize the booking.`) && e.name === 'California Art Delivery', `${m}: HTML part has the same line, sender name California Art Delivery`);
      ok(!/!|deadline|by \w+day|change (your|any)|re-?confirm|unpaid|payment pending|pay at delivery|cash|check\b/i.test((e.body || '').replace(/Questions\? Just reply to this email\./, '')), `${m}: no exclamation marks, deadlines, change invitations or method talk in the client email`);
      const tm = bridge.mails.filter((x) => (x.subject || '').includes(`PAYMENT STILL NEEDS TO BE COLLECTED: ${o.id} (client prefers ${m})`));
      ok(tm.length === 1 && /contact@californiaartdelivery\.com/.test(tm[0].to) && !String(tm[0].to).includes(partnerDom), `${m}: one team alert "${tm[0] && tm[0].subject}" to ${tm[0] && tm[0].to}`);
      const tb = (tm[0] && tm[0].body) || '';
      ok(tb.includes(o.contact.name) && /Phone: 831-555-01/.test(tb) && /Pickup: \w+day, /.test(tb) && /Delivery: \w+day, /.test(tb) && tb.includes('Amount due: $' + Number(made[m].total).toLocaleString('en-US', { minimumFractionDigits: 2 })), `${m}: alert has client, phone, dates and amount`);
      ok(/finalize the booking and collect payment: Zelle preferred/.test(tb) && /or card/.test(tb) && /Only if the client insists: cash or check at delivery/.test(tb) && /update Payment Status, Pymnt method and Payment Notes/.test(tb) && !tb.includes('!'), `${m}: alert says what to do (Zelle preferred, card; cash/check only if insisted; update the three columns), no exclamation marks`);
    }
    const allNew = bridge.mails.filter((x) => ['card', 'cash', 'check'].some((k) => (x.subject || '').includes(made[k].id)));
    ok(!allNew.some((x) => /CHECK PAID BOOKING/.test(x.subject)), 'no alert calls a pay-later booking PAID');
    ok(!allNew.some((x) => /was paid and its/.test(x.body || '')), 'no "was paid" wording in team alerts for pay-later orders');
  } catch (e) { ok(false, 'suite crashed: ' + (e && e.stack || e)); }
  finally { child.kill(); await bridge.close(); }
  console.log(`\n${passes.length} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
