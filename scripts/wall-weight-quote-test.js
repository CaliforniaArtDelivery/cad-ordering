#!/usr/bin/env node
// CAD: wall pieces over 300 lb are a custom quote. Exactly 300 lb stays in the 250-300 tier.
// Paloma's keeps the old 400 lb gate and the 300-350 / 350-400 prices.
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

ok(wallArtWeightFee(art(300)) === 250 && !wallArtTooHeavy(art(300)), '300 lb stays on the 250 to 300 tier');
const at300 = gated(300, 'painting');
ok(at300.payable === true && (at300.lines || []).some((l) => /Heavy piece surcharge \(added, 250 to 300 lb\): \+\$250/.test(l.label) && l.amount === 250), '300 lb painting stays payable with the +$250 surcharge', { total: at300.total, lines: at300.lines });

for (const lb of [301, 350, 400, 401, 450]) {
  const q = gated(lb);
  ok(wallArtTooHeavy(art(lb)) && noPrice(q) && q.wallArtTooHeavy && q.quoteNote === COPY.HEAVY_WALL_NOTE_CAD, `${lb} lb painting is a custom quote with no amounts`, { total: q.total, dueNow: q.dueNow, lines: q.lines, note: q.quoteNote });
}

const mirror = gated(301, 'mirror');
ok(noPrice(mirror), '301 lb mirror is a custom quote with no amounts', { total: mirror.total, lines: mirror.lines });

const dedicated = (() => {
  const order = { service: 'pickup_delivery', dedicated: true, dedicatedPickup: true, dedicatedDelivery: true, items: [art(301)], pickup: sf, dropoff: sf, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' } };
  return applyCustomerQuoteGates(order, quote(order));
})();
ok(noPrice(dedicated), 'dedicated 301 lb painting shows no partial price', { total: dedicated.total, lines: dedicated.lines });

const palBody = (weight) => ({
  items: [{ name: 'Wall mirror', kind: 'Mirror', custom: true, qty: 1, value: 2000, weight, w: 40, h: 40, d: 2 }],
  pickupLocation: 'salinas', access: { mode: 'ground' },
  delivery: { name: 'Test', phone: '8315550100', email: 'a@b.com', street: '1 Ocean', city: 'Carmel', state: 'CA', zip: '93921' },
});
const pal325 = Pal.partnerQuote(palBody(325));
ok(pal325 && !pal325.special && (pal325.lines || []).some((l) => /Heavy piece surcharge \(added, 300 to 350 lb\): \+\$300/.test(l.label) && l.amount === 300), 'Paloma 325 lb mirror keeps the +$300 surcharge', pal325 && pal325.lines);
const pal = Pal.partnerQuote(palBody(401));
ok(pal.special && pal.customQuote && pal.wallArtTooHeavy && pal.quoteNote === COPY.HEAVY_WALL_NOTE && pal.total == null && pal.partner == null, 'Paloma 401 lb mirror is a custom quote with no amounts', pal);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all wall-weight quote checks passed');
