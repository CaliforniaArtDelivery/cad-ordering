// Customer-facing prices: nearest $5, no cents, half-up at $2.50. Usage: node scripts/price-round-test.js
const { quote, roundToNearest5, paymentPlan } = require('../lib/pricing');
const Pal = require('../lib/palomas');

const errors = [];
const ok = (c, msg, extra) => { if (!c) { errors.push(msg); console.error('FAIL:', msg, extra != null ? extra : ''); } else console.log('ok', msg); };
const sumLines = (q) => Math.round((q.lines || []).reduce((s, l) => s + Number(l.after != null ? l.after : l.amount), 0) * 100) / 100;
const noCents = (n) => Number.isFinite(n) && Math.abs(n * 100 - Math.round(n / 5) * 500) < 1e-6;

ok(roundToNearest5(273.75) === 275, '273.75 → 275');
ok(roundToNearest5(236.25) === 235, '236.25 → 235');
ok(roundToNearest5(272.50) === 275, '272.50 half-up → 275');

const chair = Pal.partnerQuote({
  items: [{ name: 'Armchair', kind: 'Armchair / Accent Chair', qty: 1, value: 2500 }],
  pickupLocation: 'salinas',
  access: { mode: 'ground' },
  delivery: { name: 'Test', phone: '8315550100', email: 'a@b.com', street: '1 Ocean', city: 'Carmel', state: 'CA', zip: '93921' },
});
ok(chair.total === 260, 'Paloma medium armchair + $2,500 declared value totals $260', chair.total);
ok(chair.protectionAmount === 25 && chair.delivery === 235, 'chair lines: delivery $235 + protection $25', { d: chair.delivery, p: chair.protectionAmount });
ok(sumLines(chair) === chair.total, 'chair line items sum to the rounded total');
ok(chair.payment && chair.payment.dueNow === 260, 'chair dueNow (Stripe charge) is $260', chair.payment);
ok(Math.round(chair.payment.dueNow * 100) === 26000, 'Stripe unit_amount cents would be 26000');

const paint = quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 12344, description: 'painting' }] });
ok(paint.total === 323.44 && paint.dueNow === 323.44 && paint.protection && paint.protection.amount === 123.44, 'CAD 30×40 painting + $12,344 DV totals $323.44 (exact 1% = $123.44)', { total: paint.total, dueNow: paint.dueNow, prot: paint.protection && paint.protection.amount });
ok(sumLines(paint) === 323.44, 'painting lines sum to $323.44');

const cadChair = quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Armchair / Accent Chair', sizeClass: 'medium', w: 32, h: 36, d: 32, value: 2500, description: 'armchair' }] });
ok(cadChair.total === 260 && cadChair.dueNow === 260, 'CAD medium armchair + $2,500 DV totals $260 (former member $236.25 → $235 + $25 protection)', cadChair.total);
ok(sumLines(cadChair) === 260, 'CAD chair lines sum to the rounded total');

const rawMember = quote(Pal.engineOrder({
  items: [{ name: 'Armchair', kind: 'Armchair / Accent Chair', qty: 1, value: 2500 }],
  pickupLocation: 'salinas', access: { mode: 'ground' },
  delivery: { name: 'Test', phone: '8315550100', email: 'a@b.com', street: '1 Ocean', city: 'Carmel', state: 'CA', zip: '93921' },
}, { member: true }), { skipCustomerRound: true });
ok(rawMember.total === 261.25, 'unrounded Paloma chair engine total is $261.25 (delivery + 1% of $2,500)', rawMember.total);

const plan = paymentPlan(273.75, 'pickup_delivery');
ok(plan.dueNow === 273.75, 'payment plan keeps a $273.75 total that includes exact Declared Value Protection cents', plan);
ok(paymentPlan(201, 'pickup_delivery').dueNow === 201, 'payment plan keeps a $201 total that includes $1 required protection');
ok(paymentPlan(201.5, 'pickup_delivery').dueNow === 201.5, 'payment plan keeps a $201.50 total that includes $1.50 required protection');

// Required protection never rounds to $0. $100 declared value is 1% = $1.
const lowCad = quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 100, description: 'small painting' }] });
const lowProt = (lowCad.lines || []).find((l) => l.kind === 'protection' || /^Declared Value Protection/.test(l.label));
ok(lowProt && !lowProt.included && lowProt.amount === 1 && lowCad.protection && lowCad.protection.amount === 1 && lowCad.total === 201 && lowCad.dueNow === 201, 'CAD $100 declared value: protection is $1 and the total/payment include it', { line: lowProt, total: lowCad.total, due: lowCad.dueNow });
const email = require('../lib/email');
const lowOrder = { id: 'CAD-TEST1', service: 'pickup_delivery', quote: lowCad, contact: { name: 'Pat', email: 'pat@example.com' }, status: 'awaiting_payment' };
const confBody = (email.confirmationText(lowOrder, false) || {}).body || '';
ok(/Declared Value Protection: \$1/.test(confBody) && !/Declared Value Protection: Included/.test(confBody) && !/Declared Value Protection: \$0/.test(confBody), 'confirmation email shows $1, not Included or $0, for a $100 declared value', confBody);
const lowPal = Pal.partnerQuote({
  items: [{ name: 'Table Lamp', kind: 'Table Lamp', qty: 1, value: 100 }],
  pickupLocation: 'salinas', access: { mode: 'ground' },
  delivery: { name: 'Test', phone: '8315550100', email: 'a@b.com', street: '1 Ocean', city: 'Carmel', state: 'CA', zip: '93921' },
});
const palProt = (lowPal.lines || []).find((l) => l.protection);
ok(palProt && !palProt.included && palProt.amount === 1 && lowPal.protectionAmount === 1, 'Paloma\'s $100 declared value: protection is $1', palProt);

if (errors.length) { console.error('\n' + errors.length + ' failed'); process.exit(1); }
console.log('\nAll price-round checks passed');
