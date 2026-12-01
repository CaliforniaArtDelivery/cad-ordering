/**
 * Chad t2145u (Nov 29 2026): never flag or hold orders over $50,000.
 * They book and pay like any other order. The high-value charge is a flat 0.75% of full declared value (Chad t2314u).
 * No insurance-limit or coverage-confirmation wording in customer or team-facing copy.
 *   node scripts/high-value-no-flag-test.js
 */
const fs = require('fs');
const path = require('path');
const { quote, roundToNearest5 } = require('../lib/pricing');
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const { rowsForOrder, COLUMNS } = require('../lib/schedule');
const PAL = require('../lib/palomas');

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  ok  :', m); }
  else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); }
};

const stop = (x = {}) => ({
  street: '1 Main St', city: 'San Francisco', state: 'CA', zip: '94110', country: 'United States',
  contactName: 'Jordan Lee', contactPhone: '5555550199', sameAsMe: true,
  accessMode: 'ground', pathPick: 'ground', fits: 'yes', ...x,
});
const art = (value, extra = {}) => ({
  type: 'painting', description: 'Oil on canvas', w: 40, h: 30, d: 2, framed: 'no', glazing: 'no',
  value, qty: 1, ...extra,
});
const order = (value, extra = {}) => {
  const o = {
    id: 'CAD-TEST-HV',
    service: 'pickup_delivery',
    items: [art(value)],
    pickup: stop(),
    dropoff: stop(),
    contact: { name: 'Jordan Lee', email: 'jordan@example.com', phone: '5555550199', clientType: 'Collector' },
    schedule: { date: '2026-12-02', deliveryDate: '2026-12-02', timePref: 'none', deliveryTimePref: 'none' },
    status: 'confirmed',
    createdAt: '2026-11-29T12:00:00-08:00',
    ...extra,
  };
  o.quote = quote(o);
  o.payment = { status: 'paid', amount: o.quote.dueNow, method: 'card' };
  return o;
};

const FLAG_RE = /pending coverage|coverage confirmation|insurance limit|flagged|HIGH VALUE|OVER \$50|over-\$50k|valued up to \$50,000/i;

console.log('\n[pricing: high-value % stays; no quote hold]');
const low = order(10000);
const high = order(75000);
ok(low.quote.paymentPlan === 'full' && high.quote.paymentPlan === 'full', 'a $75,000 piece pays in full at booking, same plan as a $10,000 piece', { low: low.quote.paymentPlan, high: high.quote.paymentPlan, lowTotal: low.quote.total, highTotal: high.quote.total });
ok(high.quote.valueChargeUnattached === 0, 'the high-value charge is attached to a priced line, not sent to review', high.quote.valueChargeUnattached);
ok((high.quote.highValueItems || []).length === 1 && high.quote.highValueItems[0].perPiece === 562.5, '0.75% of $75,000 ($562.50) is still applied', high.quote.highValueItems);
const lowMove = money((low.quote.total - (low.quote.protection && low.quote.protection.amount || 0)));
ok(high.quote.total === roundToNearest5(lowMove + 562.5), 'high-value total is the moving price plus 0.75%, with no protection line', { high: high.quote.total, lowMove });
ok(!(high.quote.notes || []).length || !(high.quote.notes || []).some((n) => FLAG_RE.test(n)), 'quote notes have no coverage flag', high.quote.notes);
ok(!high.quote.reviewOnly && high.quote.paymentPlan !== 'quote', 'over-$50k is not forced onto a team quote');

console.log('\n[schedule notes: no over-$50k flag or hold]');
const rows = rowsForOrder(high);
ok(rows.length >= 1, 'schedule rows are written for a paid over-$50k order');
const notesIdx = COLUMNS.indexOf('Update Notes');
const assignIdx = COLUMNS.indexOf('Job Assignments');
const payIdx = COLUMNS.indexOf('Payment Status');
const payNotesIdx = COLUMNS.indexOf('Payment Notes');
const jobTypeIdx = COLUMNS.indexOf('JOB TYPE');
const blob = rows.map((r) => {
  const notes = r[notesIdx];
  const assign = r[assignIdx];
  const pay = r[payIdx];
  const payNotes = r[payNotesIdx];
  const job = r[jobTypeIdx];
  return [notes, assign, pay, payNotes, job].filter(Boolean).join(' · ');
}).join('\n');
ok(!FLAG_RE.test(blob), 'Update Notes, Job Assignments, payment fields have no coverage/flag/hold marker', blob);
ok(rows.every((r) => String(r[payIdx] || '') !== 'Pending Job' && !/PENDING COVERAGE/i.test(String(r[payIdx] || ''))), 'payment status is not a coverage hold', rows.map((r) => r[payIdx]));
ok(rows.some((r) => String(r[payIdx]) === 'PAID'), 'a paid over-$50k order is marked PAID like any other', rows.map((r) => r[payIdx]));

console.log('\n[Paloma\'s: high-value line stays; no flag]');
const palBody = {
  items: [{ catalogId: '15', custom: false, qty: 1, value: 75000, hardware: '' }],
  pickupLocation: 'showroom',
  delivery: { street: '1 Main St', city: 'San Francisco', state: 'CA', zip: '94110', name: 'Jordan Lee', email: 'jordan@example.com', phone: '5555550199' },
  schedule: { date: '2026-12-02', deliveryDate: '2026-12-02' },
  payer: 'client', payMode: 'now',
  placedBy: { name: 'Heather' },
  service: 'pickup_delivery',
};
const palQ = PAL.partnerQuote(palBody);
const hv = (palQ.lines || []).find((l) => l.highValue || /^High-value charge$/.test(l.label));
ok(hv && hv.amount > 0, 'Paloma\'s still shows the high-value charge as its own line', hv);
ok(Math.abs(hv.amount - 565) < 0.01 || hv.amount === 565, 'Paloma\'s high-value charge is 0.75% of $75,000 ($562.50 → $565 on the $5 step)', hv);
ok(palQ.paymentPlan !== 'quote' && !palQ.special && !palQ.reviewOnly, 'Paloma\'s over-$50k quote is bookable, not a hold or review', { plan: palQ.paymentPlan, special: palQ.special, review: palQ.reviewOnly, total: palQ.total });
ok(!(palQ.notes || []).some((n) => FLAG_RE.test(n)), 'Paloma\'s quote notes have no coverage flag', palQ.notes);
ok(!/valued up to \$50,000|coverage confirmation|insurance limit/i.test(JSON.stringify(palQ.lines)), 'Paloma\'s price lines do not mention a coverage limit');

console.log('\n[copy: no insurance limits or coverage confirmation]');
const files = [
  'public/app.js', 'public/index.html', 'public/admin.html',
  'public/palomas/palomas.js', 'public/palomas/index.html',
  'lib/email.js', 'lib/schedule.js', 'lib/pricing.js', 'lib/palomas.js', 'server.js',
];
for (const f of files) {
  const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  ok(!/pending coverage|coverage confirmation|insurance limit|valued up to \$50,000|Covers each piece valued up to/i.test(src), `${f} has no coverage-limit or confirmation wording`);
}

if (fail) {
  console.error(`\n${fail} failed, ${pass} passed.`);
  process.exit(1);
}
console.log(`\n${pass} passed, 0 failed`);
