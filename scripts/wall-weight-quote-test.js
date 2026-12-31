#!/usr/bin/env node
// Wall pieces over 400 lb are a custom quote with no amounts. Exactly 400 lb keeps the +$400 tier.
const { quote, wallArtWeightFee, wallArtTooHeavy } = require('../lib/pricing');
const { applyCustomerQuoteGates } = require('../lib/quote-validate');
const Pal = require('../lib/palomas');
const COPY = require('../public/copy');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const sf = { street: '341 Sutter St', city: 'San Francisco', state: 'CA', zip: '94108' };
const art = (weight, type = 'painting') => ({ qty: 1, type, framed: 'yes', w: 40, h: 30, d: 2, value: 2000, weight, description: 'Canvas' });
const gated = (weight, type) => {
  const order = { service: 'pickup_delivery', items: [art(weight, type)], pickup: sf, dropoff: sf };
  return applyCustomerQuoteGates(order, quote(order));
};
const noPrice = (q) => q && q.customQuote && q.paymentPlan === 'quote' && q.payable === false && q.total == null && q.regularTotal == null && q.dueNow == null && q.balanceDue == null && q.protectionOption == null && q.priceLabel === 'Custom quote' && (q.lines || []).every((l) => l.amount == null) && (!q.protection || q.protection.amount == null);

ok(wallArtWeightFee(art(399)) === 400 && !wallArtTooHeavy(art(399)), '399 lb stays on the 350 to 400 tier');
const at399 = gated(399, 'painting');
ok(at399.payable === true && (at399.lines || []).some((l) => /Heavy piece surcharge \(added, 350 to 400 lb\): \+\$400/.test(l.label) && l.amount === 400), '399 lb painting stays payable with the +$400 surcharge', { total: at399.total, lines: at399.lines });

for (const lb of [400, 401, 450]) {
  const q = gated(lb);
  ok(wallArtTooHeavy(art(lb)) && noPrice(q) && q.wallArtTooHeavy && q.quoteNote === COPY.HEAVY_WALL_NOTE, `${lb} lb painting is a custom quote with no amounts`, { total: q.total, dueNow: q.dueNow, lines: q.lines, note: q.quoteNote });
}

const mirror = gated(401, 'mirror');
ok(noPrice(mirror), '401 lb mirror is a custom quote with no amounts', { total: mirror.total, lines: mirror.lines });

const dedicated = (() => {
  const order = { service: 'pickup_delivery', dedicated: true, dedicatedPickup: true, dedicatedDelivery: true, items: [art(401)], pickup: sf, dropoff: sf, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' } };
  return applyCustomerQuoteGates(order, quote(order));
})();
ok(noPrice(dedicated), 'dedicated 401 lb painting shows no partial price', { total: dedicated.total, lines: dedicated.lines });

const pal = Pal.partnerQuote({
  items: [{ name: 'Wall mirror', kind: 'Mirror', custom: true, qty: 1, value: 2000, weight: 401, w: 40, h: 40, d: 2 }],
  pickupLocation: 'salinas', access: { mode: 'ground' },
  delivery: { name: 'Test', phone: '8315550100', email: 'a@b.com', street: '1 Ocean', city: 'Carmel', state: 'CA', zip: '93921' },
});
ok(pal.special && pal.customQuote && pal.wallArtTooHeavy && pal.quoteNote === COPY.HEAVY_WALL_NOTE && pal.total == null && pal.partner == null, 'Paloma 401 lb mirror is a custom quote with no amounts', pal);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all wall-weight quote checks passed');
