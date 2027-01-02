#!/usr/bin/env node
// Jan 2 2027: heavy-wall tiers are lower-inclusive through 299 lb. 300 lb and over is a custom quote.
// Paloma's uses the same fees, with no partner discount.
const { quote, wallArtWeightFee, wallArtInstallFee, wallArtTooHeavy } = require('../lib/pricing');
const Pal = require('../lib/palomas');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const art = (weight) => ({ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, weight, value: 1000, hardware: 'wire', hangHeight: 'standard' });
const expect = {
  49: [0, 0], 50: [50, 75], 99: [50, 75], 100: [100, 150], 149: [100, 150],
  150: [150, 225], 250: [250, 375], 299: [250, 375],
};

for (const lb of [49, 50, 99, 100, 149, 150, 250, 299]) {
  const [del, inst] = expect[lb];
  ok(wallArtWeightFee(art(lb)) === del && wallArtInstallFee(art(lb)) === inst && !wallArtTooHeavy(art(lb)), `CAD ${lb} lb is delivery +$${del} / install +$${inst}`, { del: wallArtWeightFee(art(lb)), inst: wallArtInstallFee(art(lb)) });
}
ok(wallArtTooHeavy(art(300)) && wallArtTooHeavy(art(299.5)) === false, 'CAD 299.5 lb stays priced and 300 lb is a custom quote');
const cad300 = quote({ service: 'pickup_delivery', items: [art(300)] });
ok(cad300.wallArtTooHeavy && cad300.payable === false, 'CAD 300 lb delivery is a custom quote', { payable: cad300.payable, total: cad300.total });

const pal = (lb, service) => Pal.partnerQuote({
  service, pickupLocation: 'carmel',
  delivery: { name: 'TEST-pal-wall', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'Drywall' },
  items: [{ name: 'Painting', kind: 'Wall Decor', custom: true, qty: 1, w: 30, h: 40, d: 2, weight: lb, value: 1000, hardware: 'wire', hangHeight: 'standard' }],
});
for (const lb of [49, 50, 99, 100, 149, 150, 250, 299]) {
  const [del, inst] = expect[lb];
  const d = pal(lb, 'pickup_delivery');
  const i = pal(lb, 'delivery_install');
  const dLine = (d.lines || []).find((l) => /Heavy piece surcharge/.test(l.label));
  const iLine = (i.lines || []).find((l) => /installation surcharge/.test(l.label));
  const dAmt = dLine ? dLine.amount : 0;
  const iAmt = iLine ? iLine.amount : 0;
  ok(!d.special && dAmt === del && (dLine == null || dLine.standard === dLine.amount), `Paloma ${lb} lb delivery surcharge is +$${del}`, dLine || dAmt);
  ok(!i.special && iAmt === inst && (iLine == null || iLine.standard === iLine.amount), `Paloma ${lb} lb install surcharge is +$${inst}`, iLine || iAmt);
}
ok(pal(300, 'pickup_delivery').special && pal(300, 'pickup_delivery').total == null, 'Paloma 300 lb is a custom quote with no price', pal(300, 'pickup_delivery'));

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all heavy-wall 2027 checks passed');
