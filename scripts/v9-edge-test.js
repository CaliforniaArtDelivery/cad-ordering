#!/usr/bin/env node
// V9 sheet edges: heavy-wall ranges, frame inches, and wall-décor kinds on the painting card.
const { quote, wallArtWeightFee, wallArtTooHeavy } = require('../lib/pricing');
const { applyCustomerQuoteGates } = require('../lib/quote-validate');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const sf = { street: '341 Sutter St', city: 'San Francisco', state: 'CA', zip: '94108' };
const gated = (body) => applyCustomerQuoteGates({ pickup: sf, dropoff: sf, ...body }, quote({ pickup: sf, dropoff: sf, ...body }));
const paint = (extra) => ({ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, description: 'Canvas', ...extra });
const noPrice = (q) => q && q.customQuote && q.payable === false && q.total == null && q.dueNow == null && q.protectionOption == null && (q.lines || []).every((l) => l.amount == null);

const fees = [[49, 0], [50, 50], [99, 50], [100, 100], [149, 100], [150, 150], [199, 150], [200, 200], [249, 200], [250, 250], [299, 250], [300, 300], [349, 300], [350, 400], [399, 400]];
for (const [lb, fee] of fees) ok(wallArtWeightFee(paint({ weight: lb })) === fee && !wallArtTooHeavy(paint({ weight: lb })), `${lb} lb wall piece surcharge is +$${fee}`, wallArtWeightFee(paint({ weight: lb })));
for (const lb of [400, 401]) ok(wallArtTooHeavy(paint({ weight: lb })) && noPrice(gated({ service: 'pickup_delivery', items: [paint({ weight: lb, value: 2000 })] })), `${lb} lb is a custom quote with no amounts`);

for (const side of [47, 48, 71, 72]) {
  const del = gated({ service: 'pickup_delivery', items: [paint({ framed: 'yes', frameType: 'large', w: side, h: 30 })] });
  const frameFee = side >= 48 ? 25 : 0;
  const oversize = side >= 72 ? 100 : 0;
  ok(del.total === 200 + frameFee + oversize, `${side} in large-frame delivery is $${200 + frameFee + oversize}`, del.lines);
  if (frameFee) ok((del.lines || []).some((l) => /Large\/ornate frame \(added\): \+\$25/.test(l.label) && l.amount === 25) && (del.lines || []).some((l) => /Painting delivery/.test(l.label) && l.amount === 200), `${side} in shows the base delivery and the added frame line`, del.lines);
  const inst = gated({ service: 'install_only', items: [paint({ framed: 'yes', frameType: 'medium', w: side, h: 30 })] });
  const instFee = side >= 72 ? 125 : side >= 48 ? 75 : 0;
  const instOver = side >= 72 ? 200 : 0;
  ok(inst.total === 85 + instFee + instOver, `${side} in medium framed install is $${85 + instFee + instOver}`, inst.lines);
}

for (const kind of ['Wall Decor', 'Wall sculptures', 'Tapestries & textiles']) {
  const item = (w, extra = {}) => ({ qty: 1, type: 'decor', furnitureKind: kind, sizeClass: 'medium', w, h: 30, d: 2, description: kind, ...extra });
  ok(gated({ service: 'pickup_delivery', items: [item(40)] }).total === 200, `${kind} medium is $200`);
  ok(gated({ service: 'pickup_delivery', items: [item(50)] }).total === 200, `${kind} at 50 in is $200`);
  const big = gated({ service: 'pickup_delivery', items: [item(72)] });
  ok(big.total === 300 && (big.lines || []).some((l) => /Oversize painting/.test(l.label) && l.amount === 100), `${kind} at 72 in is $200 + $100`, big.lines);
  ok(noPrice(gated({ service: 'pickup_delivery', items: [item(40, { weight: 400, value: 2000 })] })), `${kind} at 400 lb is a custom quote with no amounts`);
}

const heavy = gated({ service: 'pickup_delivery', items: [paint({ w: 24, h: 36, weight: 175 })] });
ok(heavy.total === 350 && (heavy.lines || []).some((l) => /Painting delivery/.test(l.label) && l.amount === 200) && (heavy.lines || []).some((l) => l.label.includes('Heavy piece surcharge (added, 150 to 200 lb): +$150') && l.amount === 150), '175 lb delivery shows base $200 plus the added $150 surcharge', heavy.lines);
const framed = gated({ service: 'delivery_install', items: [paint({ framed: 'yes', frameType: 'medium', w: 60, h: 40 })] });
ok(framed.total === 360 && (framed.lines || []).some((l) => /Painting delivery/.test(l.label) && l.amount === 200) && (framed.lines || []).some((l) => /Painting installation/.test(l.label) && l.amount === 85) && (framed.lines || []).some((l) => /Framed installation surcharge \(added\): \+\$75/.test(l.label) && l.amount === 75), '60x40 medium framed delivery+install shows base prices plus the added $75', framed.lines);
const frameLine = (w, frameType) => gated({ service: 'install_only', items: [paint({ framed: 'yes', frameType, w, h: 40 })] });
const bigLarge = frameLine(80, 'large');
ok((bigLarge.lines || []).some((l) => l.label === 'Framed installation surcharge (added): +$175 — Piece 1 (large/heavy)' && l.amount === 175), '80 in large-frame install adds +$175', bigLarge.lines);
const midLarge = frameLine(60, 'large');
ok((midLarge.lines || []).some((l) => /Framed installation surcharge \(added\): \+\$100/.test(l.label) && l.amount === 100), '60 in large-frame install still adds +$100', midLarge.lines);
const bigMedium = frameLine(80, 'medium');
ok((bigMedium.lines || []).some((l) => /Framed installation surcharge \(added\): \+\$125/.test(l.label) && l.amount === 125), '80 in medium-frame install still adds +$125', bigMedium.lines);
const bigSmall = frameLine(80, 'small');
ok((bigSmall.lines || []).some((l) => /Framed installation surcharge \(added\): \+\$75/.test(l.label) && l.amount === 75), '80 in small-frame install still adds +$75', bigSmall.lines);
const deliveryLarge = gated({ service: 'pickup_delivery', items: [paint({ framed: 'yes', frameType: 'large', w: 80, h: 40 })] });
ok((deliveryLarge.lines || []).some((l) => /Large\/ornate frame \(added\): \+\$25/.test(l.label) && l.amount === 25), '80 in large-frame delivery still adds +$25', deliveryLarge.lines);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all v9 edge checks passed');
