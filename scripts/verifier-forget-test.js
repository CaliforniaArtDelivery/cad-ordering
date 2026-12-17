/**
 * The schedule script's independent verifier (verifyAll, "ALERT: online-order check found N problem(s) on the schedule") must stop
 * alerting on cancelled, refunded and test orders, and still alert on a real order whose row is missing.
 *   node scripts/verifier-forget-test.js
 * Runs Code.gs in the in-memory mock sheet. Never reads or writes the real SCHEDULE 2026 and sends no mail.
 */
const fs = require('fs');
const { startBridge } = require('./mock-bridge');
const sync = require('../lib/sheets-sync');
const corrections = require('../lib/order-corrections');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); } };
const contact = (name) => ({ name, email: 'jane@charter.net', phone: '619-990-4587' });
const order = (id, extra) => ({ id, status: 'confirmed', contact: contact('Jane Client'), ...extra });

(async () => {
  // 1. which orders the app tells the verifier to drop
  const e5 = order('CAD-E5Q8IE', { contact: contact('Jon weinberg'), scheduleStatus: 'saved', payment: { method: 'stripe_card', status: 'paid', amount: 175 } });
  const alyssa = order('CAD-CHXS4Y', { contact: contact('Alyssa Joy Ikaka'), scheduleStatus: 'saved', payment: { method: 'zelle', status: 'zelle_requested', amount: 355 } });
  const real = order('CAD-REALPD', { scheduleStatus: 'saved', payment: { method: 'stripe_card', status: 'paid', amount: 400 } });
  const zelleReq = order('CAD-ZELLEQ', { scheduleStatus: 'saved', payment: { method: 'zelle', status: 'zelle_requested', amount: 200 } });
  const later = order('CAD-LATER1', { scheduleStatus: 'saved', payment: { method: 'pay_later', status: 'pay_later', amount: 100 } });
  const qa = order('CAD-QAORD1', { contact: contact('Dot QA Test'), scheduleStatus: 'saved', payment: { method: 'stripe_card', status: 'paid', amount: 0 } });
  const flagged = order('CAD-FLAGT1', { test: true, scheduleStatus: 'saved', payment: { method: 'stripe_card', status: 'paid', amount: 10 } });
  const stored = [e5, alyssa, real, zelleReq, later, qa, flagged];
  corrections.apply(stored);
  const ids = sync.verifierForgetIds(stored);
  ok(ids.includes('CAD-E5Q8IE') && ids.includes('CAD-CHXS4Y') && ids.includes('CAD-QAORD1') && ids.includes('CAD-FLAGT1'), 'cancelled+refunded, test-flagged and TEST-named orders are dropped by the verifier', ids);
  ok(!ids.includes('CAD-REALPD') && !ids.includes('CAD-ZELLEQ') && !ids.includes('CAD-LATER1'), 'a real paid order, a Zelle request and a pay-later booking are still watched', ids);
  ok(e5.status === 'cancelled' && e5.refunded === true, 'CAD-E5Q8IE stays marked cancelled + refunded (correction re-applies on every boot)');

  // 2. end to end against Code.gs in the mock sheet
  const seed = JSON.parse(fs.readFileSync(process.env.SCHEDULE_FIXTURE || '/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed });
  process.env.SHEETS_WEBHOOK_URL = bridge.url; process.env.SHEETS_WEBHOOK_SECRET = bridge.secret;
  const saved = (id, name, t) => ({ e: 'confirmed', n: 1, t: !!t, at: Date.now() - 3600e3, c: name, d: '', s: ['x'.repeat(6 * 40)], rows: [999] });
  // booked once, then the team removed the rows (cancelled / test cleanup): the verifier's saved bookings are now "MISSING"
  bridge.props['O:CAD-E5Q8IE'] = JSON.stringify(saved('CAD-E5Q8IE', 'Jon weinberg'));
  bridge.props['O:CAD-CHXS4Y'] = JSON.stringify(saved('CAD-CHXS4Y', 'Alyssa Joy Ikaka', true));
  bridge.props['O:CAD-REALPD'] = JSON.stringify(saved('CAD-REALPD', 'Jane Client'));
  const before = bridge.mails.length;
  const v1 = bridge.run('verifyAll');
  const m1 = bridge.mails.slice(before);
  ok(v1.problems === 3 && m1.length === 1 && /E5Q8IE/.test(m1[0].body) && /REALPD/.test(m1[0].body), 'BEFORE the fix: the verifier alerts on the cancelled order, the test order and the real one', { v1, subj: m1.map((m) => m.subject) });

  // the app tells the script to forget cancelled/refunded/test orders; then simulate the 12 h repeat (clear the dedupe memory)
  sync._resetForgetForTests();
  const r = await sync.forgetVerifierState(stored);
  ok(!r.error && r.removed.length === 2, 'forgetVerify removed the verifier state for E5Q8IE and CHXS4Y only', r);
  ok(bridge.props['O:CAD-E5Q8IE'] === undefined && bridge.props['O:CAD-CHXS4Y'] === undefined && bridge.props['O:CAD-REALPD'] !== undefined, 'the real order keeps its saved booking');
  const r2 = await sync.forgetVerifierState(stored);
  ok(r2.ids === 0, 'the same ids are not re-sent within 6 hours', r2);
  bridge.props.VERIFY_STATE2 = '{}'; Object.keys(bridge.props).filter((k) => k.indexOf('AL:') === 0).forEach((k) => delete bridge.props[k]);
  const b2 = bridge.mails.length;
  const v2 = bridge.run('verifyAll');
  const m2 = bridge.mails.slice(b2);
  ok(v2.problems === 1 && m2.length === 1 && /REALPD/.test(m2[0].body) && !/E5Q8IE|CHXS4Y/.test(m2[0].body) && /found 1 problem/.test(m2[0].subject), 'AFTER the fix: only the real confirmed-paid order missing from the sheet is flagged; E5Q8IE and the test order are not', { v2, body: m2.map((m) => m.body.slice(0, 120)) });

  // a bridge error is reported, never thrown
  sync._resetForgetForTests();
  const bad = await sync.forgetVerifierState(stored, { callFn: async () => ({ ok: false, error: 'unauthorized' }) });
  ok(bad.error && /unauthorized/.test(bad.error), 'a bridge error is returned, not thrown', bad);
  await bridge.close();
  if (fail) { console.error('\n' + fail + ' failed, ' + pass + ' passed.'); process.exit(1); }
  console.log('\n' + pass + ' passed, 0 failed');
})().catch((e) => { console.error(e); process.exit(1); });
