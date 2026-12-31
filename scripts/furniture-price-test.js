#!/usr/bin/env node
// Chad's Dec 30 2026 customer furniture prices, chair sets, accents, and the visible high-value line.
const { quote } = require('../lib/pricing');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const furn = (kind, size) => ({ qty: 1, type: 'furniture', furnitureKind: kind, sizeClass: size, w: 40, h: 34, d: 34, description: kind });
const accent = (size) => ({ qty: 1, type: 'decor', furnitureKind: 'Vases', sizeClass: size, w: 10, h: 10, d: 10, description: 'Vase' });
const price = (item) => quote({ service: 'pickup_delivery', items: [item] }).total;

const expected = {
  Sofa: [350, 450, 550],
  Loveseat: [300, 325, 350],
  'Armchair / Accent Chair': [200, 250, 300],
  'Dining Table': [300, 450, 650],
  'Dining Chair (Single)': [75, 100, 150],
  'Coffee Table': [300, 400, 500],
};
for (const [kind, prices] of Object.entries(expected)) {
  ['small', 'medium', 'large'].forEach((size, i) => ok(price(furn(kind, size)) === prices[i], `${kind} ${size} is $${prices[i]}`, price(furn(kind, size))));
}
ok(price(furn('Dining Chair (Set of 4)', 'medium')) === 400, 'set of 4 medium dining chairs is $400');
ok(price(furn('Dining Chair (Set of 6)', 'medium')) === 600, 'set of 6 medium dining chairs is $600');
ok(price(furn('Dining Chair (Set of 8)', 'medium')) === 800, 'set of 8 medium dining chairs is $800');
for (const [size, amount] of [['xs', 50], ['small', 75], ['medium', 125], ['large', 300], ['xl', 600]]) {
  ok(price(accent(size)) === amount, `accent ${size} is $${amount}`, price(accent(size)));
}

const hv = quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'yes', w: 40, h: 30, d: 2, value: 60000, description: 'Canvas' }] });
const hvLine = (hv.lines || []).find((l) => l.label === 'High-value item charge (0.75% of declared value)');
ok(hv.total === 650 && hvLine && hvLine.amount === 450 && !(hv.lines || []).some((l) => /Painting delivery/.test(l.label) && l.amount !== 200), 'a $60,000 painting shows the $450 high-value line and still totals $650', hv.lines);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all furniture price checks passed');
