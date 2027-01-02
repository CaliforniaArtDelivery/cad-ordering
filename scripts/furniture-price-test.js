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
  'Armchair / Accent Chair': [150, 200, 250],
  'Dining Table': [300, 450, 650],
  'Dining Chair (Single)': [50, 75, 100],
  'Coffee Table': [300, 400, 500],
  'Console Table': [300, 450, 600],
  'Side Table': [75, 100, 125],
  'Bench': [150, 175, 200],
  'Ottoman': [75, 100, 125],
  'Buffet / Hutch': [400, 500, 650],
  'Credenza / Sideboard': [300, 400, 550],
  'Recliner / Lounge Chair': [250, 300, 350],
  'Desk': [300, 450, 600],
  'Dresser': [300, 425, 550],
  'Armoire': [400, 500, 650],
  'Nightstand': [125, 150, 175],
};
const lamp = (size) => ({ qty: 1, type: 'decor', furnitureKind: 'Table Lamp', sizeClass: size, w: 12, h: 24, d: 12, description: 'Lamp' });
const sconce = (size) => ({ qty: 1, type: 'decor', furnitureKind: 'Sconces', sizeClass: size, w: 12, h: 18, d: 8, description: 'Sconce' });
for (const [kind, prices] of Object.entries(expected)) {
  ['small', 'medium', 'large'].forEach((size, i) => ok(price(furn(kind, size)) === prices[i], `${kind} ${size} is $${prices[i]}`, price(furn(kind, size))));
}
['small', 'medium', 'large'].forEach((size, i) => {
  ok(price(lamp(size)) === [125, 150, 175][i], `Table Lamp ${size} is $${[125, 150, 175][i]}`, price(lamp(size)));
  ok(price(sconce(size)) === [125, 150, 175][i], `Sconces ${size} price as Table Lamp at $${[125, 150, 175][i]}`, price(sconce(size)));
  ok(price({ qty: 1, type: 'decor', furnitureKind: 'Floor Lamp', sizeClass: size, w: 16, h: 60, d: 16, description: 'Floor Lamp' }) === [200, 250, 300][i], `Floor Lamp ${size} is $${[200, 250, 300][i]}`);
});
ok(price(furn('Dining Chair (Set of 4)', 'medium')) === 300, 'set of 4 medium dining chairs is $300');
ok(price(furn('Dining Chair (Set of 6)', 'medium')) === 450, 'set of 6 medium dining chairs is $450');
ok(price(furn('Dining Chair (Set of 8)', 'medium')) === 600, 'set of 8 medium dining chairs is $600');
['small', 'medium', 'large'].forEach((size, i) => ok(price(furn('Nightstand (Set of 2)', size)) === [190, 220, 245][i], `nightstand set of 2 ${size} stays $${[190, 220, 245][i]}`, price(furn('Nightstand (Set of 2)', size))));
['small', 'medium', 'large'].forEach((size, i) => ok(price({ qty: 1, type: 'decor', furnitureKind: 'Chandelier', sizeClass: size, w: 24, h: 30, d: 24, description: 'Chandelier' }) === [300, 450, 600][i], `Chandelier ${size} delivery is $${[300, 450, 600][i]}`));
ok(quote({ service: 'install_only', items: [{ qty: 1, type: 'decor', furnitureKind: 'Chandelier', sizeClass: 'medium', w: 24, h: 30, d: 24, value: 1000, description: 'Chandelier' }] }).customQuote === true, 'chandelier installation stays a custom quote');
ok(price(furn('Barstool (Set of 2)', 'medium')) === 160, 'barstool set of 2 stays $160');
for (const [size, amount] of [['xs', 50], ['small', 75], ['medium', 125], ['large', 300], ['xl', 600]]) {
  ok(price(accent(size)) === amount, `accent ${size} is $${amount}`, price(accent(size)));
}
const planterItem = (size, kind = 'Planters & pots') => ({ qty: 1, type: 'decor', furnitureKind: kind, sizeClass: size, w: 18, h: 18, d: 18, description: 'Planter' });
ok(price(planterItem('small')) === 75 && price(planterItem('medium')) === 150 && price(planterItem('large')) === 300, 'planter S/M/L is $75 / $150 / $300', [price(planterItem('small')), price(planterItem('medium')), price(planterItem('large'))]);
for (const alias of ['Planter', 'Planters', 'Pot', 'Pots', 'Large pots', 'Planters and pots']) {
  ok(price(planterItem('medium', alias)) === 150, `${alias} medium uses the $150 planter price`, price(planterItem('medium', alias)));
}
for (const kind of ['Vases', 'Figurines', 'Bowls & trays']) {
  ok(price({ qty: 1, type: 'decor', furnitureKind: kind, sizeClass: 'medium', w: 10, h: 10, d: 10, description: kind }) === 125, `${kind} medium stays $125`);
  ok(price({ qty: 1, type: 'decor', furnitureKind: kind, sizeClass: 'small', w: 10, h: 10, d: 10, description: kind }) === 75, `${kind} small stays $75`);
  ok(price({ qty: 1, type: 'decor', furnitureKind: kind, sizeClass: 'large', w: 10, h: 10, d: 10, description: kind }) === 300, `${kind} large stays $300`);
}

const hv = quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'yes', w: 40, h: 30, d: 2, value: 60000, description: 'Canvas' }] });
const hvLine = (hv.lines || []).find((l) => l.label === 'High-value item charge (0.75% of declared value)');
ok(hv.total === 650 && hvLine && hvLine.amount === 450 && !(hv.lines || []).some((l) => /Painting delivery/.test(l.label) && l.amount !== 200), 'a $60,000 painting shows the $450 high-value line and still totals $650', hv.lines);

const discLabel = 'Furniture & décor 10% discount ($1,000+)';
const disc = (items) => quote({ service: 'pickup_delivery', items });
const hasDisc = (res) => (res.lines || []).find((l) => l.label === discLabel);
const deskS = () => ({ qty: 1, type: 'furniture', furnitureKind: 'Desk', sizeClass: 'small', w: 40, h: 30, d: 24, description: 'Desk' });
const benchL = () => ({ qty: 1, type: 'furniture', furnitureKind: 'Bench', sizeClass: 'large', w: 48, h: 18, d: 16, description: 'Bench' });
const sofaM = () => ({ qty: 1, type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', w: 60, h: 34, d: 34, value: 2000, description: 'Sofa' });
const paint = () => ({ qty: 1, type: 'painting', framed: 'yes', w: 24, h: 36, d: 2, value: 2000, description: 'Canvas' });
// Current furniture list prices are multiples of $25, so $995 and $999 cannot be formed. $950 and $975 are the nearest checks under $1,000.
const under950 = disc([furn('Desk', 'large'), furn('Sofa', 'small')]);
ok(under950.total === 950 && !hasDisc(under950), 'furniture totaling $950 gets no discount', under950.lines);
const under975 = disc([furn('Armoire', 'large'), furn('Loveseat', 'medium')]);
ok(under975.total === 975 && !hasDisc(under975), 'furniture totaling $975 gets no discount', under975.lines);
const exact = disc([deskS(), deskS(), benchL(), benchL()]);
ok(hasDisc(exact) && hasDisc(exact).amount === -100 && exact.total === 900, 'furniture totaling exactly $1,000 gets a $100 discount', exact.lines);
const mixedUnder = disc([sofaM(), sofaM(), paint()]);
ok(!hasDisc(mixedUnder) && mixedUnder.total === 1160, 'furniture under $1,000 plus a painting gets no discount', mixedUnder.lines);
const mixedOver = disc([sofaM(), sofaM(), sofaM(), paint()]);
ok(hasDisc(mixedOver) && hasDisc(mixedOver).amount === -135 && mixedOver.total === 1495, 'furniture over $1,000 plus a painting discounts furniture only', mixedOver.lines);
const planter = disc([
  sofaM(), sofaM(),
  { qty: 1, type: 'decor', furnitureKind: 'Planters & pots', sizeClass: 'large', w: 18, h: 18, d: 18, description: 'Planter' },
]);
ok(hasDisc(planter) && hasDisc(planter).amount === -120, 'planters count toward the furniture and décor discount', planter.lines);
const mirrorMix = disc([
  sofaM(), sofaM(),
  { qty: 1, type: 'mirror', w: 40, h: 30, d: 2, value: 2000, description: 'Mirror' },
]);
ok(!hasDisc(mirrorMix), 'a mirror does not push furniture under $1,000 over the threshold', mirrorMix.lines);
const exact1000 = disc([furn('Desk', 'small'), furn('Desk', 'small'), furn('Bench', 'large'), furn('Bench', 'large')]);
ok(hasDisc(exact1000) && hasDisc(exact1000).amount === -100, '$1,000 of furniture discounts exactly $100', exact1000.lines);
const charges2460 = disc([
  furn('Armoire', 'large'), furn('Armoire', 'large'), furn('Sofa', 'large'), furn('Loveseat', 'medium'),
  furn('Barstool (Set of 2)', 'small'),
  { qty: 1, type: 'decor', furnitureKind: 'Vases', sizeClass: 'xs', w: 8, h: 8, d: 8, description: 'Vase' },
  { qty: 1, type: 'decor', furnitureKind: 'Vases', sizeClass: 'xs', w: 8, h: 8, d: 8, description: 'Vase' },
  { qty: 1, type: 'decor', furnitureKind: 'Vases', sizeClass: 'xs', w: 8, h: 8, d: 8, description: 'Vase' },
]);
const sum2460 = charges2460.lines.filter((l) => l.furnitureDecor).reduce((s, l) => s + l.amount, 0);
ok(sum2460 === 2460 && hasDisc(charges2460) && hasDisc(charges2460).amount === -246, '$2,460 of furniture discounts exactly $246, not $245', { sum2460, lines: charges2460.lines });
const charges1025 = disc([furn('Desk', 'large'), furn('Dresser', 'medium')]);
ok(charges1025.lines.filter((l) => l.furnitureDecor).reduce((s, l) => s + l.amount, 0) === 1025 && hasDisc(charges1025) && hasDisc(charges1025).amount === -102.5, '$1,025 of furniture discounts exactly $102.50', charges1025.lines);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all furniture price checks passed');
