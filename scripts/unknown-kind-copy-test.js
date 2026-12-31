#!/usr/bin/env node
// Unknown furniture kinds get the item-type custom-quote reason, and dedicated carts hide every price.
const fs = require('fs');
const path = require('path');
const { quote } = require('../lib/pricing');
const { applyCustomerQuoteGates } = require('../lib/quote-validate');
const Pal = require('../lib/palomas');
const COPY = require('../public/copy');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const pal = fs.readFileSync(path.join(root, 'public/palomas/palomas.js'), 'utf8');
const mainHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const palHtml = fs.readFileSync(path.join(root, 'public/palomas/index.html'), 'utf8');

ok(COPY.UNKNOWN_KIND_NOTE === 'We don’t have a set price for this item type yet, so it needs a custom quote. Nothing is charged until you authorize payment.', 'unknown-kind reason is the item-type sentence');
ok(/UNKNOWN_KIND_NOTE/.test(app) && /unknownFurnitureKind/.test(app), 'main UI shows the unknown-kind reason');
ok(/Due to its size, this piece requires a custom quote/.test(app), 'size-based custom quotes keep the size message');
ok(/copy\.js/.test(mainHtml) && /copy\.js/.test(palHtml), 'both pages load the shared copy');
ok(pal.includes('CADCopy.OUT_OF_STATE_NOTE') && app.includes('CADCopy.OUT_OF_STATE_NOTE'), 'Paloma summary and the main flow share the out-of-state wording');
ok(!/Delivery outside California is quoted as Shipping/.test(pal), 'Paloma summary no longer uses the old Shipping label');

const sf = { street: '341 Sutter St', city: 'San Francisco', state: 'CA', zip: '94108' };
const chair = { qty: 1, type: 'furniture', furnitureKind: 'Unknown Chair', sizeClass: 'medium', w: 30, h: 34, d: 30, value: 2000, description: 'Chair' };
const gated = (order) => applyCustomerQuoteGates(order, quote(order));
const noNumeric = (v) => v == null;
const noPrice = (q) => q && q.customQuote && q.paymentPlan === 'quote' && q.payable === false && noNumeric(q.total) && noNumeric(q.regularTotal) && noNumeric(q.dueNow) && noNumeric(q.balanceDue) && q.protectionOption == null && q.priceLabel === 'Custom quote' && (q.lines || []).every((l) => l.amount == null) && (!q.protection || q.protection.amount == null);

const alone = gated({ service: 'pickup_delivery', items: [chair], pickup: sf, dropoff: sf, schedule: { date: '2027-01-13', deliveryDate: '2027-01-13' } });
ok(noPrice(alone) && alone.quoteNote === COPY.UNKNOWN_KIND_NOTE && alone.unknownFurnitureKind, 'unknown type alone is a custom quote with the item-type reason and no price', { total: alone.total, note: alone.quoteNote });

const dedicated = gated({
  service: 'pickup_delivery', dedicated: true, dedicatedPickup: true, dedicatedDelivery: true,
  items: [chair], pickup: sf, dropoff: sf, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' },
});
ok(noPrice(dedicated) && dedicated.quoteNote === COPY.UNKNOWN_KIND_NOTE, 'off-week dedicated unknown chair is a custom quote with no numeric total', { total: dedicated.total, regular: dedicated.regularTotal, due: dedicated.dueNow, lines: dedicated.lines, note: dedicated.quoteNote });

const mixed = gated({
  service: 'pickup_delivery', dedicated: true, dedicatedPickup: true, dedicatedDelivery: true,
  items: [chair, { qty: 1, type: 'painting', framed: 'yes', w: 24, h: 36, d: 2, value: 800, description: 'Canvas' }],
  pickup: sf, dropoff: sf, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' },
});
ok(noPrice(mixed), 'dedicated cart with an unknown item and a painting shows no partial price', { total: mixed.total, lines: mixed.lines });

const size = gated({
  service: 'pickup_delivery',
  items: [{ qty: 1, type: 'painting', framed: 'yes', w: 104, h: 94, d: 8, value: 2000, description: 'Large' }],
  pickup: sf, dropoff: sf, schedule: { date: '2027-01-13', deliveryDate: '2027-01-13' },
});
ok(size.trailerClearance && /Due to its size, this piece requires a custom quote/.test(size.quoteNote || ''), 'oversize piece still uses the size custom-quote reason', size.quoteNote);
ok(noPrice(size) && size.protectionOption == null, 'oversize custom quote exposes no numeric price fields', { total: size.total, opt: size.protectionOption, lines: size.lines });

const withPaint = gated({
  service: 'pickup_delivery',
  items: [chair, { qty: 1, type: 'painting', framed: 'yes', w: 24, h: 36, d: 2, value: 800, description: 'Canvas' }],
  pickup: sf, dropoff: sf, schedule: { date: '2027-01-13', deliveryDate: '2027-01-13' },
});
ok(noPrice(withPaint), 'unknown item with a painting exposes no protection amount', { total: withPaint.total, opt: withPaint.protectionOption, lines: withPaint.lines });

const palBody = {
  items: [{ name: 'Unknown Chair', kind: 'Unknown Chair', size: 'medium', qty: 1, value: 2000 }],
  pickup: { street: '341 Sutter St', city: 'San Francisco', state: 'CA', zip: '94108', stairKind: 'none' },
  delivery: { street: '2324 Vallejo St', city: 'San Francisco', state: 'CA', zip: '94123', stairKind: 'none' },
  schedule: { date: '2027-01-13', deliveryDate: '2027-01-13' },
  service: 'pickup_delivery',
};
const palUnknown = Pal.partnerQuote(palBody);
ok(palUnknown.special && !palUnknown.shipping && palUnknown.quoteNote === COPY.UNKNOWN_KIND_NOTE && !/Shipping|outside California/i.test(palUnknown.quoteNote || ''), 'Paloma unknown chair in California uses the item-type reason, not shipping', palUnknown);
ok(/q\.shipping/.test(pal) && /UNKNOWN_KIND_NOTE/.test(pal) && !/S\.quote\.special\)\) \? 'Request shipping quote'/.test(pal), 'Paloma UI asks for a shipping quote only when the trip is shipping');

const palOut = Pal.partnerQuote({
  ...palBody,
  items: [{ name: 'Sofa', kind: 'Sofa', size: 'medium', qty: 1, value: 2000 }],
  delivery: { street: '1 Main St', city: 'Reno', state: 'NV', zip: '89501', stairKind: 'none' },
});
ok(palOut.special && palOut.shipping, 'Paloma out-of-state delivery stays a shipping quote', palOut);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all unknown-kind copy checks passed');
