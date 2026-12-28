/**
 * Payments round (Chad, Nov 25 2026): Pay by Zelle (books now, "Payment Requested", 24 h hold, flag never delete, never auto-PAID),
 * ACH shown as processing until Stripe confirms, itemized confirmation email for every order, no check / cash, no surcharge.
 * Real server + unchanged Code.gs in the mock bridge (never the live sheet, no real email).
 *   node scripts/zelle-payments-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { startBridge } = require('./mock-bridge');
const failures = [], passes = [];
const ok = (c, m) => { (c ? passes : failures).push(m); console.log(c ? '  ok  :' : '  FAIL:', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4300 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`, ADMIN = 'zelle-admin-key-0123456789';
const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const get = async (p) => { const r = await fetch(BASE + p); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const addr = (street, city, zip, extra = {}) => ({ street, city, zip, state: 'CA', contactName: 'Pat Contact', contactPhone: '310-555-0110', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner', ...extra });
const paint = (d, v, o = {}) => ({ type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: v, description: d, ...o });

(async () => {
  console.log('\n[1] Stripe ACH is processing until Stripe confirms (pure)');
  const SC = require('../lib/stripe-checkout');
  const sess = (st, types) => ({ id: 'cs_x', metadata: { orderId: 'CAD-1' }, payment_status: st, payment_method_types: types, amount_total: 100000 });
  ok(SC.paymentFromSession(sess('processing', ['card', 'us_bank_account']), 'CAD-1').status === 'ach_processing', 'bank payment still processing => "ach_processing" (shown as Payment processing, sheet "Payment Requested")');
  ok(SC.paymentFromSession(sess('paid', ['us_bank_account', 'card']), 'CAD-1').status === 'paid', 'a card payment is not mislabeled ACH just because bank is listed first');
  ok(SC.orderFromEvent({ type: 'checkout.session.async_payment_succeeded', data: { object: sess('paid', ['us_bank_account']) } }).payment.status === 'paid', 'async_payment_succeeded => paid (the only way ACH becomes PAID)');
  ok(SC.orderFromEvent({ type: 'checkout.session.async_payment_failed', data: { object: sess('unpaid', ['us_bank_account']) } }).failed === true, 'async_payment_failed is recognized (never shown as paid)');
  const PS = require('../lib/payment-status');
  const zo = { payment: { method: 'zelle', status: 'zelle_requested', amount: 500 }, quote: { dueNow: 500, total: 500 } };
  ok(PS.sheetPaymentStatus(zo) === 'Payment Requested' && PS.onePaymentRecord(zo)['Amount Paid'] === '' && PS.methodLabel(zo) === 'Zelle', 'Zelle order: AF "Payment Requested", no Amount Paid, method Zelle');
  ok(PS.sheetPaymentStatus({ payment: { method: 'stripe_ach', status: 'ach_processing', amount: 500 }, quote: { dueNow: 500, total: 500 } }) === 'Payment Requested', 'ACH processing is never PAID on the sheet');
  ok(PS.paymentStatusLabel(zo) === 'Pay by Zelle', 'client-facing status label is Pay by Zelle, not "requested"');

  console.log('\n[1b] Client Zelle wording (Chad t2288u)');
  const emailLib = require('../lib/email');
  const PAYEE = 'California Art Delivery LLC';
  const smallLines = emailLib.zelleLines({ id: 'CAD-S', payment: { amount: 750, status: 'zelle_requested', method: 'zelle' }, quote: { dueNow: 750 } });
  const largeLines = emailLib.zelleLines({ id: 'CAD-L', payment: { amount: 751, status: 'zelle_requested', method: 'zelle' }, quote: { dueNow: 751 } });
  ok(smallLines[0] === 'How to pay by Zelle' && largeLines[0] === 'How to pay by Zelle', 'heading is "How to pay by Zelle"');
  ok(smallLines[1] === `Send $750 by Zelle to ${PAYEE} at contact@californiaartdelivery.com.`, '<= $750 send line uses payee with no comma');
  ok(largeLines[1] === `Send $751 by Zelle to ${PAYEE} at contact@californiaartdelivery.com.`, '>$750 send line uses payee with no comma');
  ok(smallLines[2] === 'Your time slot is held for 24 hours while your payment comes in.' && smallLines[2] === largeLines[2], 'hold line is the same for both amounts');
  ok(smallLines[3] === 'Split payments are fine as long as the full amount arrives within 24 hours.', '<= $750 split line');
  ok(largeLines[3] === 'Zelle may limit how much you can send per day. If so, you can split your payment over a few days. Please send the first payment within 24 hours and the full amount before your delivery date.', '>$750 split line');
  ok([...smallLines, ...largeLines].every((l) => !/requested|not yet received|Zelle memo|order number/i.test(l)), 'client lines never say requested, not yet received, or memo');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  ok(/How to pay by Zelle/.test(appSrc) && /Split payments are fine as long as the full amount arrives within 24 hours/.test(appSrc) && /Zelle may limit how much you can send per day/.test(appSrc) && !/Put your order number/.test(appSrc) && !/Zelle payment due within 24 hours/.test(appSrc) && !/California Art Delivery, LLC/.test(appSrc), 'app.js Zelle box matches the new wording');

  console.log('\n[2] Real server: Pay by Zelle');
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-zelle-'));
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT, STORAGE_DIR: storage, TEST_MODE: '1', ADMIN_KEY: ADMIN, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250', SHEETS_BACKOFF_SCALE: '0.01', HOLD_MS: '60000', ZELLE_HOLD_HOURS: '0.0008', ZELLE_SWEEP_MS: '700' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', () => {});
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    await sleep(900);
    const cfg = (await get('/api/config')).j;
    ok(cfg.payment.zelle && cfg.payment.zelle.enabled && cfg.payment.zelle.email === 'contact@californiaartdelivery.com' && cfg.payment.zelle.payee === 'California Art Delivery LLC' && cfg.payment.zelle.splitThreshold === 750, 'site offers Pay by Zelle to California Art Delivery LLC at contact@californiaartdelivery.com (no comma; split threshold $750)');
    ok(!/check|cash/i.test(JSON.stringify(cfg.payment.methods)) && !/surcharge/i.test(JSON.stringify(cfg.payment)), 'no public check or cash option and no card surcharge in the payment settings');
    const base = { service: 'pickup_delivery', contact: { name: 'Zelle Tester', email: 'zelle.tester@example.com', phone: '310-555-0100' }, payer: 'me', notes: '',
      pickup: addr('8678 Melrose Ave', 'West Hollywood', '90069'), dropoff: addr('1200 Summit Ridge Dr', 'Beverly Hills', '90210'),
      items: [paint('Oil on canvas by J. Smith', 5000), paint('Watercolor study', 1200)] };
    const av = (await post('/api/availability', base)).j;
    const D = av.days && av.days[0] && av.days[0].date;
    ok(!!D, `a date is offered (${D})`);
    const c = await post('/api/orders', { ...base, schedule: { date: D, deliveryDate: D, timePref: 'none', deliveryTimePref: 'none' } });
    ok(c.status === 200 && c.j.id, `order created (${c.status} ${c.j && (c.j.id || c.j.error)})`);
    const id = c.j.id;
    const z = await post(`/api/orders/${id}/pay`, { method: 'zelle' });
    const o = z.j && z.j.order;
    ok(z.status === 200 && o && o.status === 'confirmed' && o.payment.method === 'zelle' && o.payment.status === 'zelle_requested', 'Pay by Zelle books the order at once, payment "zelle_requested" (not paid)');
    ok(o && Math.abs(Date.parse(o.payment.dueBy) - Date.parse(o.payment.requestedAt) - 0.0008 * 3600e3) < 2000, 'payment due-by = request time + the hold window (24 h in production)');
    await sleep(1500);
    const year = String(D).startsWith('2027') ? '2027' : '2026';
    const tabNames = ['TEST SCHEDULE ' + year, 'SCHEDULE ' + year, 'TEST SCHEDULE 2026', 'SCHEDULE 2026', 'TEST SCHEDULE 2027', 'SCHEDULE 2027'];
    const rows = tabNames.map((n) => bridge.sheet(n)).find((sh) => sh && sh.cells.some((r) => String(r[9] || '').includes(id))) || bridge.sheet('SCHEDULE ' + year) || bridge.sheet('SCHEDULE 2026');
    const mine = rows.cells.filter((r) => String(r[9] || '').includes(id));
    ok(mine.length >= 1 && mine.filter((r) => r[31] === 'Payment Requested').length === 1 && mine.every((r) => ['Payment Requested', '...'].includes(r[31])), `schedule rows written; the payment leg has AF = "Payment Requested", never PAID (${mine.map((r) => r[31]).join(', ')})`);
    ok(mine.some((r) => /ZELLE REQUESTED/.test(String(r[34] || ''))) && mine.every((r) => r[32] === '' || r[32] == null), 'Payment Notes say ZELLE REQUESTED; Amount Paid stays empty');
    const conf = bridge.mails.find((m) => /zelle\.tester@example\.com/.test(m.to) && /booked/i.test(m.subject));
    ok(!!conf, `confirmation email delivered through the bridge (mock): "${conf && conf.subject}"`);
    const expectZelleCopy = (body, amt, label) => {
      const send = `Send $${Number(amt).toLocaleString('en-US', { maximumFractionDigits: 0 })} by Zelle to California Art Delivery LLC at contact@californiaartdelivery.com.`;
      const hold = 'Your time slot is held for 24 hours while your payment comes in.';
      const split = Number(amt) > 750
        ? 'Zelle may limit how much you can send per day. If so, you can split your payment over a few days. Please send the first payment within 24 hours and the full amount before your delivery date.'
        : 'Split payments are fine as long as the full amount arrives within 24 hours.';
      ok(!!body && body.includes('How to pay by Zelle') && body.includes(send) && body.includes(hold) && body.includes(split) && !/California Art Delivery, LLC/.test(body) && !/Zelle requested/i.test(body) && !/not yet received/i.test(body) && !/Zelle memo/i.test(body), label);
    };
    expectZelleCopy(conf && conf.body, o.payment.amount, 'confirmation email has the <=$750 Zelle instructions (payee with no comma, no memo, 24 h split line)');
    ok(Number(o.payment.amount) <= 750, `baseline Zelle test order is <= $750 so the small-order alert applies ($${Number(o.payment.amount)})`);
    ok(conf && /Your pieces:/.test(conf.body) && /Oil on canvas by J\. Smith/.test(conf.body) && /Watercolor study/.test(conf.body) && /Price details:/.test(conf.body) && /Total: \$/.test(conf.body), 'confirmation email is itemized (each piece, each price line, total)');
    ok(conf && !/\(\d{3}\)\s?\d{3}-\d{4}|\bcall us\b/i.test(conf.body), 'no phone number or call-us prompt in the email');
    const teamReq = bridge.mails.find((m) => /ZELLE REQUESTED/.test(m.subject) && (m.subject.includes(id) || (m.body || '').includes(id)));
    ok(!!teamReq, `team heads-up sent: "${teamReq && teamReq.subject}"`);

    const bigBase = { service: 'pickup_delivery', contact: { name: 'Zelle Large', email: 'zelle.large@example.com', phone: '310-555-0101' }, payer: 'me', notes: '',
      pickup: addr('8678 Melrose Ave', 'West Hollywood', '90069'), dropoff: addr('1200 Summit Ridge Dr', 'Beverly Hills', '90210'),
      items: Array.from({ length: 16 }, (_, i) => paint('Study ' + (i + 1), 50)) };
    const cB = await post('/api/orders', { ...bigBase, schedule: { date: D, deliveryDate: D, timePref: 'none', deliveryTimePref: 'none' } });
    ok(cB.status === 200 && cB.j.id && Number((cB.j.quote || {}).dueNow) > 750, `large order created, dueNow > $750 (${cB.status} ${cB.j && cB.j.quote && cB.j.quote.dueNow} ${cB.j && (cB.j.id || cB.j.error)})`);
    const idB = cB.j.id;
    const zB = await post(`/api/orders/${idB}/pay`, { method: 'zelle' });
    const oB = zB.j && zB.j.order;
    ok(zB.status === 200 && oB && oB.status === 'confirmed' && oB.payment.status === 'zelle_requested' && Number(oB.payment.amount) > 750, 'large Pay by Zelle books at once as zelle_requested');
    await sleep(1500);
    const confB = bridge.mails.find((m) => /zelle\.large@example\.com/.test(m.to) && /booked/i.test(m.subject));
    ok(!!confB, `large confirmation email delivered ("${confB && confB.subject}")`);
    expectZelleCopy(confB && confB.body, oB.payment.amount, 'large confirmation email has the >$750 Zelle instructions (split over a few days)');
    // Snapshot the sheet only after both Zelle orders have been written, so the later payment-update
    // check on the first order is not thrown off by the large order's new rows.
    const beforeAll = rows.cells.map((r) => r.slice()); const mineIdx = rows.cells.map((r, i) => (String(r[9] || '').includes(id) ? i : -1)).filter((i) => i >= 0);
    const mineB = rows.cells.filter((r) => String(r[9] || '').includes(idB));
    ok(mineB.length >= 1, `large Zelle order is on the schedule (${mineB.length} row(s))`);

    const again = await post(`/api/orders/${id}/pay`, { method: 'card', card: '4242424242424242' });
    ok(again.j && again.j.order && again.j.order.payment.status === 'zelle_requested', 'paying again does not silently flip a Zelle order to paid');
    // 24 h passes (shortened for the test): flagged, alerted, nothing deleted.
    await sleep(3500);
    const flagged = (await get(`/api/admin/zelle?key=${ADMIN}`)).j;
    ok(flagged && flagged.overdue.some((r) => r.id === id), 'after the hold window the small order is on the admin "overdue" Zelle list');
    ok(flagged && flagged.overdue.some((r) => r.id === idB), 'after the hold window the large order is also listed (team still checks at 24 h)');
    ok(bridge.mails.some((m) => /ZELLE NOT VERIFIED IN 24 H/.test(m.subject) && m.subject.includes(id)), 'small order: team alert "ZELLE NOT VERIFIED IN 24 H … release the slot?" sent once');
    ok(bridge.mails.some((m) => /Large Zelle order: confirm the first payment arrived; full amount due before the job date/.test(m.subject) && (m.subject.includes(idB) || (m.body || '').includes(idB))), 'large order: 24 h alert asks the team to confirm the first payment, full amount due before the job date');
    ok(!bridge.mails.some((m) => /ZELLE NOT VERIFIED IN 24 H/.test(m.subject) && m.subject.includes(idB)), 'large order is not flagged as unpaid / release the slot at 24 h');
    ok(rows.cells.filter((r) => String(r[9] || '').includes(id)).length === mine.length, 'no schedule rows were deleted automatically');
    ok(rows.cells.filter((r) => String(r[9] || '').includes(idB)).length === mineB.length, 'large Zelle order stays on the schedule after 24 h (slot is not auto-released)');
    const still = (await get(`/api/orders/${id}`)).j.order;
    ok(still.payment.status === 'zelle_requested', 'still not PAID (the site never marks Zelle paid on its own)');
    ok((await get('/api/admin/zelle')).status === 401, 'the Zelle list needs the admin key');
    const v = await post(`/api/admin/orders/${id}/zelle-received?key=${ADMIN}`, { by: 'test' });
    ok(v.j && v.j.order && v.j.order.payment.status === 'paid' && v.j.order.payment.verifiedBy === 'test', 'only a person marking it received (admin) makes it PAID');
    await sleep(1500);
    { const now = rows.cells; const AD = 29;
      ok(now.length === beforeAll.length, `payment update added/removed no rows (${beforeAll.length} -> ${now.length})`);
      const outside = []; now.forEach((r, i) => { const b = beforeAll[i] || []; const lim = mineIdx.includes(i) ? AD : Math.max(r.length, b.length); for (let c = 0; c < lim; c++) if (String(r[c] == null ? '' : r[c]) !== String(b[c] == null ? '' : b[c])) outside.push(`row ${i + 3} col ${c + 1}`); });
      ok(!outside.length, `payment update (Code.gs v5 event "payment") changed only AD..AI on this order's rows; every other cell identical (${outside.slice(0, 5).join(', ') || 'none'})`);
      const changedPay = mineIdx.some((i) => beforeAll[i].slice(AD).join('|') !== now[i].slice(AD).join('|')); ok(changedPay, 'and AD..AI did change on the order rows'); }
    { const before = bridge.mails.length; const res = bridge.run('verifyAll'); const flag = bridge.mails.slice(before).filter((m) => m.body.includes(id));
      const ae = mineIdx.map((i) => `${beforeAll[i][30]} -> ${rows.cells[i][30]}`).join(', ');
      ok(!flag.length, `verifier (verifyAll trigger) does not report the site's own payment update as "CHANGED after booking" (Amount Due ${ae}; checked ${res && res.checked})`); }
    { const after = rows.cells.filter((r) => String(r[9] || '').includes(id)); ok(after.length === mine.length && after.some((r) => r[31] === 'PAID') && !after.some((r) => r[31] === 'Payment Requested'), `after manual verification the payment leg shows PAID, same rows, nothing added (${after.map((r) => r[31]).join(', ')})`); }

    console.log('\n[3] Every order gets an itemized email (requests our team prices too)');
    const dd = await post('/api/orders', { ...base, contact: { ...base.contact, email: 'request.tester@example.com' }, dedicated: true, dedicatedPickup: true, customDate: true, schedule: { date: '', deliveryDate: '', customDateNote: 'Any weekday next month', timePref: 'none', deliveryTimePref: 'none' } });
    ok(dd.status === 200 && dd.j.status === 'pending_approval', 'custom date request created (team schedules it)');
    await sleep(800);
    const rq = bridge.mails.find((m) => /request\.tester@example\.com/.test(m.to));
    ok(rq && /We received your request/.test(rq.subject) && /Your pieces:/.test(rq.body) && /Watercolor study/.test(rq.body), `request-received email is itemized ("${rq && rq.subject}")`);

    console.log('\n[4] Bank payment shown as processing (mock checkout)');
    const a = await post('/api/orders', { ...base, contact: { ...base.contact, email: 'ach.tester@example.com' }, items: [paint('Big canvas', 9000)], schedule: { date: D, deliveryDate: D, timePref: 'none', deliveryTimePref: 'none' } });
    const ap = await post(`/api/orders/${a.j.id}/pay`, { method: 'ach', routing: '110000000', account: '000123456789' });
    ok(ap.j && ap.j.order && ap.j.order.payment.status === 'ach_processing', 'bank payment books the job and shows "processing", not paid');
    await sleep(1500);
    const aid = a.j.id, achRows = () => rows.cells.filter((r) => String(r[9] || '').includes(aid)), payLeg = () => achRows().find((r) => r[31] !== '...');
    { const r = payLeg(); ok(r && r[31] === 'Payment Requested' && Number(r[30]) > 0 && (r[32] === '' || r[32] == null) && /ACH processing \(not yet cleared\)/.test(r[34]) && !/Paid in full/.test(r[34]), `sheet: ACH processing keeps the amount in Amount Due, Amount Paid empty, no "Paid in full" (AE ${r && r[30]}, AF ${r && r[31]}, AG ${r && r[32]})`); }
    const settle = await post(`/api/orders/${aid}/mock-payment-update`, { result: 'paid' });
    ok(settle.j && settle.j.order && settle.j.order.payment.status === 'paid', 'Stripe confirms the bank payment => paid');
    await sleep(1500);
    { const r = payLeg(); ok(r && r[31] === 'PAID' && Number(r[30]) === Number(String(r[32]).replace(/[$,]/g, '')) && Number(String(r[32]).replace(/[$,]/g, '')) > 0, `sheet after the payment update: PAID, Amount Due equals Amount Paid, Amount Paid set (AE ${r && r[30]}, AG ${r && r[32]})`); }
    { const before = bridge.mails.length; bridge.run('verifyAll'); ok(!bridge.mails.slice(before).some((m) => m.body.includes(aid)), 'verifier: Amount Due going to 0 by the site\'s own payment update is not reported as CHANGED'); }
    // A hand repair of Amount Due IS reported; rebaselineTestOrders (run by hand in the editor) stops the repeats for TEST orders.
    { const r = payLeg(); r[30] = 123; const before = bridge.mails.length; bridge.run('verifyAll');
      ok(bridge.mails.slice(before).some((m) => m.body.includes(aid) && /Amount Due CHANGED/.test(m.body)), 'a hand edit of Amount Due is still reported by the verifier');
    }
    { const out = bridge.runWith('rebaselineTestOrders', [[aid]]); ok(Array.isArray(out) && (/re-baselined/.test(out[0]) || (/has 0 rows/.test(out[0]) && String(D).startsWith('2027'))), `rebaselineTestOrders: ${out && out[0]}`);
      const before = bridge.mails.length; bridge.run('verifyAll'); ok(!bridge.mails.slice(before).some((m) => m.body.includes(aid)), 'after rebaselineTestOrders the verifier stops reporting it'); }
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    ok(/bankFirst\(q\)/.test(src) && /Pay by bank/.test(src) && /Recommended for larger orders/.test(src), 'larger orders open on "Pay by bank" with a "Recommended for larger orders" note');
  } finally { child.kill('SIGKILL'); await bridge.close(); }
  console.log(`\n${passes.length} passed, ${failures.length} failed`);
  if (failures.length) { console.log('FAILURES:\n - ' + failures.join('\n - ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
