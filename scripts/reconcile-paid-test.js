/**
 * Paid-schedule alert: only confirmed payments, never Zelle "Payment Requested",
 * and never cancelled, refunded, or test orders (including a payer named TEST).
 *   node scripts/reconcile-paid-test.js
 * Does not read the Google Sheet and does not send mail.
 */
const sync = require('../lib/sheets-sync');
const corrections = require('../lib/order-corrections');

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  ok  :', m); }
  else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); }
};

const contact = (name) => ({ name, email: 'jane@charter.net', phone: '619-990-4587' });
const order = (id, extra) => ({ id, status: 'confirmed', contact: contact('Jane Client'), ...extra });

const e5 = order('CAD-E5Q8IE', { contact: contact('Jon weinberg'), payment: { method: 'stripe_card', status: 'paid', amount: 175 } });
const alyssa = order('CAD-CHXS4Y', { contact: contact('Alyssa Joy Ikaka'), payment: { method: 'zelle', status: 'zelle_requested', amount: 355 } });
const kaila = order('CAD-41BUWU', { contact: contact('Kaila Test'), payment: { method: 'zelle', status: 'zelle_requested', amount: 945 } });
const paid = order('CAD-PAID', { payment: { method: 'stripe_card', status: 'paid', amount: 400 } });
const zellePaid = order('CAD-ZPAID', { payment: { method: 'zelle', status: 'paid', amount: 200, verifiedAt: '2026-12-12T18:00:00.000Z', received: 200 } });

const before = sync.reconcileIds([e5, alyssa, kaila, paid]);
ok(before.includes('CAD-E5Q8IE') && before.includes('CAD-PAID'), 'before the marks, a confirmed Stripe payment is still checked', before);
ok(!before.includes('CAD-CHXS4Y') && !before.includes('CAD-41BUWU'), 'Zelle Payment Requested and a TEST name are not paid-missing candidates', before);

const stored = [e5, alyssa, kaila, paid, zellePaid];
ok(corrections.apply(stored) === true, 'corrections change the three stored orders');
ok(corrections.apply(stored) === false, 'applying the corrections again changes nothing');
ok(e5.status === 'cancelled' && e5.cancelled === true && e5.refunded === true && e5.refund.amount === 175 && e5.refund.method === 'zelle' && e5.payment.status === 'paid', 'CAD-E5Q8IE is cancelled and refunded; the Stripe payment record is kept', e5.refund);
ok(alyssa.test === true && alyssa.status === 'confirmed', 'CAD-CHXS4Y is flagged test and is not deleted');
ok(kaila.test === true && kaila.status === 'confirmed', 'CAD-41BUWU is flagged test and is not deleted');

const ids = sync.reconcileIds(stored);
ok(!ids.includes('CAD-E5Q8IE') && !ids.includes('CAD-CHXS4Y') && !ids.includes('CAD-41BUWU'), 'the three false positives are not missing-paid candidates', ids);
ok(ids.includes('CAD-PAID') && ids.includes('CAD-ZPAID'), 'a confirmed Stripe payment and a Zelle marked received are still checked', ids);

const onSheet = { 'CAD-PAID': true };
const missing = ids.filter((id) => !onSheet[id]);
ok(missing.length === 1 && missing[0] === 'CAD-ZPAID', 'a confirmed-paid order that is not on the schedule is still flagged', missing);
ok(ids.filter((id) => ['CAD-E5Q8IE', 'CAD-CHXS4Y', 'CAD-41BUWU'].includes(id) && !onSheet[id]).length === 0, 'the three orders are not reported missing');

ok(!sync.reconcileIds([order('CAD-ACH', { payment: { method: 'stripe_ach', status: 'ach_processing', amount: 100 } })]).length, 'ACH still processing is not paid');
ok(!sync.reconcileIds([order('CAD-LATER', { payment: { method: 'pay_later', status: 'pay_later', amount: 100 } })]).length, 'pay later is not paid');
ok(sync.reconcileIds([order('CAD-TESTA', { contact: contact('Testa'), payment: { method: 'stripe_card', status: 'paid', amount: 50 } })]).includes('CAD-TESTA'), 'the name Testa is not the word TEST, so a confirmed payment is still checked');
const savedZelle = order('CAD-SAVEDZ', { scheduleStatus: 'saved', payment: { method: 'zelle', status: 'zelle_requested', amount: 10 } });
e5.scheduleStatus = alyssa.scheduleStatus = kaila.scheduleStatus = 'saved';
ok(!sync.reconcileIds([savedZelle]).includes('CAD-SAVEDZ'), 'a saved Zelle request is still not a paid-missing id');
ok(sync.scheduleAnchorIds([savedZelle]).includes('CAD-SAVEDZ'), 'a written Zelle request stays in the anchor list so its row is not called an orphan');
ok(!sync.scheduleAnchorIds([e5, alyssa, kaila, savedZelle]).some((id) => ['CAD-E5Q8IE', 'CAD-CHXS4Y', 'CAD-41BUWU'].includes(id)), 'the three false positives are not anchors');

if (fail) { console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
