/**
 * Implementation checks from Dot's review of the declared-value formula, kept after
 * Chad t2314u restored a flat 0.75% high-value charge on the full declared value of
 * pieces over $50,000 (no 1.25% tier). Protection on pieces $50,000 and under stays 1%.
 * Chad accepts that a $51,000 piece can cost less than a $50,000 piece.
 *
 *  (3) A cart line with quantity > 1 is priced as N individual pieces for
 *      per-piece value-charge rounding.
 *  (4) Paloma's high-value amount comes from the unrounded service component
 *      (never rounded-CAD-line minus rounded high-value). High-value enters
 *      the total once, rush/dedicated adjustments exclude it, and the Stripe
 *      amount equals the payable displayed total (due now + any balance).
 *
 * Usage: node scripts/dot-approval-qty-hv-test.js
 */
const fs = require('fs');
const path = require('path');
const { quote, roundToNearest5, applyCustomerLineRounding, paymentPlan } = require('../lib/pricing');
const { piecesOf } = require('../lib/itemtypes');
const PAL = require('../lib/palomas');
const { sessionParams } = require('../lib/stripe-checkout');

const errors = [];
const check = (cond, msg, extra) => {
  if (!cond) {
    errors.push(msg);
    console.error('FAIL:', msg, extra != null ? extra : '');
  }
};
const money = (n) => Math.round((Number(n) + 1e-9) * 100) / 100;
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.006;
const lineAmt = (l) => Number(l.after != null ? l.after : l.amount) || 0;
const lineSum = (q) => money((q.lines || []).reduce((s, l) => s + lineAmt(l), 0));
const payable = (q) => money(Number((q.payment && q.payment.dueNow) != null ? q.payment.dueNow : q.dueNow || 0) + Number((q.payment && q.payment.balanceDue) != null ? q.payment.balanceDue : q.balanceDue || 0));
const dueNowOf = (q) => Number((q.payment && q.payment.dueNow) != null ? q.payment.dueNow : q.dueNow || 0);

const cad = (items, extra = {}) => quote({
  service: 'pickup_delivery',
  items,
  pickup: { street: '1 Main', city: 'Los Angeles', state: 'CA', zip: '90012' },
  dropoff: { street: '2 Main', city: 'Los Angeles', state: 'CA', zip: '90036' },
  ...extra,
});
const sculpture = (value, extra = {}) => ({ qty: 1, type: 'sculpture', weight: 80, value, description: 'Bronze', ...extra });

const palBase = (items, extra = {}) => ({
  placedBy: { name: 'Arnie' }, pickupLocation: 'salinas', courtesy: false, items,
  delivery: { name: 'Pat Client', phone: '(831) 555-0123', email: 'pat@example.com', street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921' },
  access: { mode: 'ground' }, ...extra,
});
const palItem = (kind, size, value, qty = 1, name = kind) => ({ name, kind, size, value, qty });

const stripeCents = (q, partner) => {
  const params = sessionParams({
    id: 'TEST-DOT-1', partnerOrder: !!partner, serviceLabel: 'Pickup & delivery',
    contact: { email: 'test@example.com' }, quote: { dueNow: dueNowOf(q), total: q.total },
  }, { baseUrl: 'https://example.com', currency: 'usd', companyName: 'CAD', live: false });
  return params.line_items[0].price_data.unit_amount;
};

console.log('\n(3) Quantity > 1 is normalized into individual pieces before value-charge rounding');

const expanded = piecesOf({ items: [{ qty: 2, type: 'sculpture', weight: 80, value: 250, description: 'Bronze' }] });
check(expanded.length === 2 && expanded.every((it) => !it.qty || it.qty === 1), 'CAD piecesOf expands a qty-2 entry into two pieces with no leftover quantity', expanded);

// Dot's example: two separate $250 pieces each have $2.50 protection, rounded to $5; total $10.
// A single $250 entry with qty = 2 must come out the same, not as one $5 line.
const qtyTwo250 = cad([sculpture(250, { qty: 2, description: 'Bronze' })]);
const two250 = cad([sculpture(250, { description: 'Bronze A' }), sculpture(250, { description: 'Bronze B' })]);
const protLines = (q) => (q.lines || []).filter((l) => l.kind === 'protection' || /Declared Value Protection/i.test(l.label));
check(protLines(qtyTwo250).length === 2 && protLines(qtyTwo250).every((l) => l.amount === 2.5), 'CAD qty=2 of $250: two Declared Value Protection lines at $2.50 each (not one combined line)', protLines(qtyTwo250));
check(qtyTwo250.protection && qtyTwo250.protection.amount === 5 && two250.protection.amount === 5, 'CAD qty=2 of $250 Declared Value Protection totals $5, same as two separate pieces', { qty: qtyTwo250.protection, two: two250.protection });
check(near(qtyTwo250.total, two250.total) && near(dueNowOf(qtyTwo250), dueNowOf(two250)), 'CAD qty=2 of $250 total and due-now equal two separate pieces', { qty: qtyTwo250.total, two: two250.total });

const qtyTwo60 = cad([sculpture(60000, { qty: 2, description: 'HV' })]);
const two60 = cad([sculpture(60000, { description: 'HV A' }), sculpture(60000, { description: 'HV B' })]);
const hvSum = (q) => money((q.highValueItems || []).reduce((s, h) => s + Number(h.perPiece || 0) * Number(h.qty || 1), 0));
check((qtyTwo60.highValueItems || []).length === 2 && (qtyTwo60.highValueItems || []).every((h) => h.qty === 1 && h.perPiece === 450), 'CAD qty=2 of $60,000 is expanded to two high-value pieces at $450 each (0.75%)', qtyTwo60.highValueItems);
check(near(hvSum(qtyTwo60), hvSum(two60)) && near(qtyTwo60.total, two60.total), 'CAD qty=2 of $60,000 high-value total equals two separate pieces', { qty: qtyTwo60.total, two: two60.total });

// Paloma's catalog lines may carry quantity. A qty=N line must equal N separate catalog lines.
for (const [label, value] of [['$250 protection', 250], ['$50,000 protection', 50000], ['$50,000.01 high-value', 50000.01], ['$60,000 high-value', 60000], ['$100,001 high-value', 100001]]) {
  const qtyQ = PAL.partnerQuote(palBase([palItem('Dining Table', 'medium', value, 2, 'Tables')]));
  const twoQ = PAL.partnerQuote(palBase([palItem('Dining Table', 'medium', value, 1, 'Table A'), palItem('Dining Table', 'medium', value, 1, 'Table B')]));
  check(near(qtyQ.protectionAmount, twoQ.protectionAmount) && near(qtyQ.highValueCharge, twoQ.highValueCharge) && near(qtyQ.partner, twoQ.partner) && near(qtyQ.total, twoQ.total),
    `Paloma's qty=2 ${label} equals two separate pieces (prot/hv/partner/total)`,
    { qty: { prot: qtyQ.protectionAmount, hv: qtyQ.highValueCharge, partner: qtyQ.partner, total: qtyQ.total }, two: { prot: twoQ.protectionAmount, hv: twoQ.highValueCharge, partner: twoQ.partner, total: twoQ.total } });
}

console.log('\n(4) Paloma\'s high-value extraction, single-count, rush/dedicated, Stripe = displayed lines');

// Dot's $997.49 example: subtracting a rounded high-value line from an already-rounded CAD
// combined line can flip $1,000-threshold status when only declared value changes. The
// closest catalog combo has an unrounded partnership delivery of $997.50 (2 medium dining
// tables + 3 medium vases). After delivery-line rounding the shown subtotal is $995.
const nearThresholdItems = (tableValue) => [
  palItem('Dining Table', 'medium', tableValue, 2),
  palItem('Vases', 'medium', 1000, 3, 'Vases 2'),
];
const unroundedMember = (items) => quote(PAL.engineOrder(palBase(items), { member: true }), { skipCustomerRound: true });
const deliveryOf = (q) => money((q.lines || []).filter((l) => !/^Declared Value Protection/i.test(l.label)).reduce((s, l) => s + money((Number(l.amount) || 0) - (Number(l.valueCharge) || 0)), 0));
const rawA = unroundedMember(nearThresholdItems(50000.01));
const rawB = unroundedMember(nearThresholdItems(50001));
check(near(deliveryOf(rawA), 997.5) && near(deliveryOf(rawB), 997.5), 'unrounded Paloma partnership delivery is $997.50 at both $50,000.01 and $50,001', { a: deliveryOf(rawA), b: deliveryOf(rawB) });

const palA = PAL.partnerQuote(palBase(nearThresholdItems(50000.01)));
const palB = PAL.partnerQuote(palBase(nearThresholdItems(50001)));
const palAt50 = PAL.partnerQuote(palBase(nearThresholdItems(50000)));
check(palA.partner === palB.partner && palA.partner === palAt50.partner && palA.partner === 995, 'changing only the high-value declared value leaves Paloma\'s eligible service subtotal at $995', { a: palA.partner, b: palB.partner, at50: palAt50.partner });
check(palA.volumeEligible === false && palB.volumeEligible === false && palAt50.volumeEligible === false && palA.volumeOff === 0 && palB.volumeOff === 0, 'changing only the high-value declared value leaves $1,000-threshold status unchanged (not eligible)', { a: palA.volumeEligible, b: palB.volumeEligible });

// The incorrect method (rounded combined CAD line minus separately rounded high-value) would
// reconstruct service as $1,000 and incorrectly grant the 10% at $50,000.01 and $50,001.
const wrongService = (v) => {
  const rounded = quote(PAL.engineOrder(palBase(nearThresholdItems(v)), { member: true }), { skipCustomerRound: false });
  const hv = money((rounded.lines || []).reduce((s, l) => s + (Number(l.valueCharge) || 0), 0));
  const combined = money((rounded.lines || []).filter((l) => !/^Declared Value Protection/i.test(l.label)).reduce((s, l) => s + (Number(l.amount) || 0), 0));
  return money(combined - roundToNearest5(hv));
};
check(wrongService(50000.01) !== palA.partner && wrongService(50001) !== palB.partner, 'precondition: rounded-subtraction would not match Paloma\'s unrounded partnership service', { a: wrongService(50000.01), b: wrongService(50001), partner: palA.partner });
check(palA.partner !== 1000 && palB.partner !== 1000, 'Paloma\'s does not use rounded-CAD-line minus rounded high-value (that would be $1,000)', { a: palA.partner, b: palB.partner });

// Protection-to-high-value classification at $50,000 must not add value charges to the partnership base.
check(palAt50.protectionAmount > 0 && palAt50.highValueCharge === 0 && palA.protectionAmount === 30 && palA.highValueCharge === 750, 'at $50,000 the tables are protection; just over $50,000 they become a high-value charge (0.75%), and vases stay protected', { at50: palAt50.protectionAmount, over: { prot: palA.protectionAmount, hv: palA.highValueCharge } });

// High-value amounts enter the total exactly once.
for (const q of [palA, palB, PAL.partnerQuote(palBase([palItem('Dining Table', 'medium', 75000, 1)]))]) {
  const hvLines = (q.lines || []).filter((l) => l.highValue || /^High-value charge$/.test(l.label));
  check(hvLines.length === 1, 'Paloma\'s shows exactly one high-value line', hvLines);
  check(near(q.total, money((q.delivery || 0) + (q.protectionAmount || 0) + (q.highValueCharge || 0))), 'Paloma\'s total = delivery + protection + high-value (HV once)', { total: q.total, delivery: q.delivery, prot: q.protectionAmount, hv: q.highValueCharge });
  const deliveryLines = (q.lines || []).filter((l) => !l.protection && !l.highValue && !l.install);
  check(!deliveryLines.some((l) => Number(l.valueCharge) > 0), 'Paloma\'s displayed delivery lines do not still carry a folded valueCharge', deliveryLines);
}

const cadHv = cad([sculpture(75000)]);
check((cadHv.lines || []).some((l) => l.kind === 'highvalue' && /High-value item charge/.test(l.label) && near(l.amount, 562.5)), 'CAD shows the $562.50 high-value charge as its own line', cadHv.lines);
const cadFolded = money((cadHv.lines || []).filter((l) => l.kind === 'highvalue').reduce((s, l) => s + (Number(l.amount) || 0), 0));
check(near(cadFolded, 562.5) && (cadHv.highValueItems || []).length === 1, 'CAD records the $562.50 high-value amount (0.75% of $75,000) once on its own line', { folded: cadFolded, items: cadHv.highValueItems });
check(near(cadHv.total, lineSum(cadHv)), 'CAD total equals the sum of displayed lines (HV not added again)', { total: cadHv.total, lines: lineSum(cadHv) });

// Rush / dedicated adjustments exclude the value charge.
const rushProt = cad([sculpture(40000)], { rush: true });
const rushHv = cad([sculpture(75000)], { rush: true });
check(rushProt.paymentPlan === 'quote' && rushHv.paymentPlan === 'quote' && !rushProt.quoteRange && !rushHv.quoteRange, 'CAD rush orders keep one firm total, not a range');
check(near(rushProt.total, cad([sculpture(40000)]).total) && near(rushHv.total, cad([sculpture(75000)]).total), 'CAD rush firm total matches the regular price whether the piece is protected or high-value', { prot: rushProt.total, hv: rushHv.total });
check((rushHv.highValueItems || []).some((x) => near(x.perPiece, 562.5)) && near(rushHv.total, cad([sculpture(75000)]).total), 'CAD rush keeps the $562.50 high-value charge unmultiplied on the firm total', { total: rushHv.total, items: rushHv.highValueItems });
check(near(rushProt.protection.amount, 400) && near(rushProt.total, cad([sculpture(40000)]).total), 'CAD rush also leaves Declared Value Protection unmultiplied', { total: rushProt.total, prot: rushProt.protection });

const palDed = (v) => PAL.partnerQuote(palBase([palItem('Dining Table', 'medium', v, 1)], { dedicatedPickup: true, dedicatedDelivery: true, schedule: { date: '2026-12-10', deliveryDate: '2026-12-11' } }));
const dLow = palDed(1000), d50 = palDed(50000), dHv = palDed(75000), dTop = palDed(100001);
check(dLow.dedicatedFee > 0 && dLow.dedicatedFee === d50.dedicatedFee && dLow.dedicatedFee === dHv.dedicatedFee && dLow.dedicatedFee === dTop.dedicatedFee, 'Paloma\'s dedicated fee does not change with declared value', { low: dLow.dedicatedFee, hv: dHv.dedicatedFee, top: dTop.dedicatedFee });
check(dLow.partner === dHv.partner && dLow.delivery === dHv.delivery, 'Paloma\'s dedicated delivery subtotal excludes the high-value charge', { low: { partner: dLow.partner, delivery: dLow.delivery }, hv: { partner: dHv.partner, delivery: dHv.delivery } });
check(near(dHv.total, money(dHv.delivery + dHv.highValueCharge)) && near(dHv.total, money(dLow.total - dLow.protectionAmount + dHv.highValueCharge)), 'Paloma\'s dedicated total adds the unmultiplied high-value charge once', { hv: dHv.total, low: dLow.total });

// Displayed lines reconcile to the payable total; Stripe charges dueNow (full or deposit).
const linesAndStripe = (q, partner, label) => {
  const sum = lineSum(q);
  const pay = payable(q);
  const due = dueNowOf(q);
  check(near(sum, q.total), `${label}: sum of displayed lines equals quoted total`, { sum, total: q.total, lines: q.lines });
  check(near(pay, q.total), `${label}: due now + balance equals quoted total`, { pay, total: q.total, plan: (q.payment && q.payment.paymentPlan) || q.paymentPlan });
  check(stripeCents(q, partner) === Math.round(due * 100), `${label}: Stripe unit_amount is dueNow in cents`, { cents: stripeCents(q, partner), due });
};

// Dot's mixed-rounding case: raw $102 service + $2 protection. Rounding the sum is $105;
// rounding the lines separately would show $100 + $0 = $100. Charged amount must follow the lines after they are reconciled to the rounded total.
{
  const lines = [
    { label: 'Service', amount: 102, kind: 'transport' },
    { label: 'Declared Value Protection', amount: 2, kind: 'protection' },
  ];
  const charged = applyCustomerLineRounding(lines, roundToNearest5(104));
  check(charged === 105, 'reconciled total of $102 + $2 is $105 (not $100 from rounding each line alone)', { charged, lines });
  check(money(lines.reduce((s, l) => s + l.amount, 0)) === 105, 'displayed lines are nudged to sum to the charged $105', lines);
}

const cadLow = cad([sculpture(250)]);
const cadDep = cad([sculpture(500000)]); // large total triggers the $3,000 deposit plan
linesAndStripe(cadLow, false, 'CAD full-pay $250 piece');
linesAndStripe(cadHv, false, 'CAD high-value $75,000 piece');
linesAndStripe(cadDep, false, 'CAD deposit-plan high-value piece');
linesAndStripe(qtyTwo250, false, 'CAD qty=2 $250');
linesAndStripe(palA, true, 'Paloma\'s $997.50 cart at $50,000.01');
linesAndStripe(palB, true, 'Paloma\'s $997.50 cart at $50,001');
linesAndStripe(dHv, true, 'Paloma\'s dedicated high-value');
const palBig = PAL.partnerQuote(palBase([palItem('Dining Table', 'medium', 250000, 1)]));
linesAndStripe(palBig, true, 'Paloma\'s deposit-plan $250,000 piece');
check(((cadDep.paymentPlan || (cadDep.payment && cadDep.payment.paymentPlan)) === 'deposit') || dueNowOf(cadDep) < cadDep.total, 'CAD $250,000 case is a deposit (Stripe charges dueNow, not the full line sum)', { plan: cadDep.paymentPlan, due: dueNowOf(cadDep), total: cadDep.total });

// Source lock: Paloma's must keep asking the engine for unrounded lines and subtracting valueCharge.
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib/palomas.js'), 'utf8');
  check(/skipCustomerRound:\s*true/.test(src) && /deliveryAmt[\s\S]{0,80}valueCharge/.test(src), 'Paloma\'s partnerQuote still extracts delivery from unrounded lines minus valueCharge');
}

console.log(JSON.stringify({ errors }, null, 2));
if (errors.length) {
  console.error('\n' + errors.length + ' Dot-approval test(s) failed.');
  process.exit(1);
}
console.log('All Dot-approval quantity and Paloma high-value tests passed.');
