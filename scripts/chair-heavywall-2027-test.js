#!/usr/bin/env node
// Jan 2 2027: CAD dining chairs $50/$75/$100; CAD wall pieces over 300 lb custom quote.
// Paloma's dining chairs match CAD, with no separate struck-through chair standard.
// Paloma's heavy wall pieces use the same 300 lb rule as CAD.
const { quote } = require('../lib/pricing');
const Pal = require('../lib/palomas');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const svc = (res) => (res.lines || []).filter((l) => l.kind !== 'protection').reduce((s, l) => s + Number(l.amount || 0), 0);

['small', 'medium', 'large'].forEach((size, i) => {
  const total = svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Dining Chair (Single)', sizeClass: size, w: 20, h: 36, d: 20, value: 1000 }] }));
  ok(total === [50, 75, 100][i], `CAD dining chair ${size} is $${[50, 75, 100][i]}`, total);
});

const wall = (lb, service) => quote({ service, items: [{ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, weight: lb, value: 1000, hardware: 'wire', hangHeight: 'standard' }] });
ok((wall(275, 'pickup_delivery').lines || []).some((l) => /250 to 300 lb/.test(l.label) && l.amount === 250), 'CAD 275 lb delivery adds $250');
ok((wall(275, 'install_only').lines || []).some((l) => /installation surcharge/.test(l.label) && l.amount === 400), 'CAD 275 lb install adds $400');
ok((wall(300, 'pickup_delivery').lines || []).some((l) => /250 to 300 lb/.test(l.label) && l.amount === 250) && wall(300, 'pickup_delivery').payable !== false, 'CAD 300 lb stays in the 250-300 tier');
ok(wall(301, 'pickup_delivery').wallArtTooHeavy && wall(301, 'pickup_delivery').payable === false, 'CAD 301 lb is a custom quote');
ok(wall(350, 'pickup_delivery').wallArtTooHeavy && wall(350, 'pickup_delivery').payable === false, 'CAD 350 lb is a custom quote');

const palChair = (size) => Pal.partnerQuote({
  service: 'pickup_delivery', pickup: 'carmel',
  delivery: { name: 'TEST-pal-chair', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Dining chair', kind: 'Dining Chair (Single)', custom: true, qty: 1, w: 20, h: 36, d: 20, size, value: 1000 }],
});
const palExpect = { small: [60, 50], medium: [85, 75], large: [110, 100] };
for (const size of ['small', 'medium', 'large']) {
  const q = palChair(size);
  const line = (q.lines || []).find((l) => /Dining Chair/.test(l.label));
  const [total, amount] = palExpect[size];
  ok(q.total === total && line && line.amount === amount && (line.standard == null || line.standard === line.amount), `Paloma dining chair ${size} is $${amount} with no crossed-out standard`, { total: q.total, line });
}
const palWall = (lb) => Pal.partnerQuote({
  service: 'pickup_delivery', pickup: 'carmel',
  delivery: { name: 'TEST-pal-wall', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Mirror', kind: 'Mirror', custom: true, qty: 1, w: 30, h: 40, d: 2, weight: lb, value: 1000 }],
});
ok((palWall(275).lines || []).some((l) => /250 to 300 lb/.test(l.label) && l.amount === 250) && !palWall(275).special, 'Paloma 275 lb stays in the 250-300 tier');
ok((palWall(300).lines || []).some((l) => /250 to 300 lb/.test(l.label) && l.amount === 250) && !palWall(300).special, 'Paloma 300 lb stays in the 250-300 tier');
ok(palWall(301).special && palWall(301).wallArtTooHeavy && palWall(301).total == null, 'Paloma 301 lb is a custom quote with no price', palWall(301));
ok(palWall(325).special && palWall(325).wallArtTooHeavy && palWall(325).total == null, 'Paloma 325 lb is a custom quote with no price', palWall(325));
const palSet = Pal.partnerQuote({
  service: 'pickup_delivery', pickup: 'carmel',
  delivery: { name: 'TEST-pal-set', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Chairs', kind: 'Dining Chair (Set of 4)', custom: true, qty: 1, w: 20, h: 36, d: 20, size: 'medium', value: 1000 }],
});
const setLine = (palSet.lines || []).find((l) => /Dining Chair/.test(l.label));
ok(palSet.total === 275 && setLine && setLine.amount === 265 && setLine.standard === setLine.amount && palSet.standard === palSet.partner, 'Paloma set of 4 medium chairs keeps the $265 partnership price and shows no crossed-out standard', { total: palSet.total, setLine, standard: palSet.standard, partner: palSet.partner });
const palSofa = Pal.partnerQuote({
  service: 'pickup_delivery', pickup: 'carmel',
  delivery: { name: 'TEST-pal-sofa', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Sofa', kind: 'Sofa', custom: true, qty: 1, w: 80, h: 34, d: 36, size: 'medium', value: 2000 }],
});
const sofaLine = (palSofa.lines || []).find((l) => /Sofa/.test(l.label));
ok(palSofa.total === 375 && sofaLine && sofaLine.amount === 355 && sofaLine.standard === 450, 'Paloma medium sofa stays $355 with crossed-out standard $450', { total: palSofa.total, sofaLine });
const palJs = require('fs').readFileSync(require('path').join(__dirname, '../public/palomas/palomas.js'), 'utf8');
ok(/q\.standard !== q\.partner \? `<s>\$\{usd\(q\.standard\)\}<\/s>`/.test(palJs) && !/q\.standard !== q\.total \? `<s>/.test(palJs), 'Paloma total strikes the standard only when partnership pricing lowered it');
const chairMed = palChair('medium');
ok(chairMed.standard === chairMed.partner && chairMed.total !== chairMed.standard, 'Paloma medium chair standard matches the partnership price, so the total is not a struck standard', { standard: chairMed.standard, partner: chairMed.partner, total: chairMed.total });

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all chair and heavy-wall 2027 checks passed');
