#!/usr/bin/env node
// Jan 2 2027: CAD dining chairs $50/$75/$100; CAD wall pieces over 300 lb custom quote.
// Paloma's dining-chair and heavy-wall prices stay on the previous tables.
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
const palExpect = { small: [110, 100, 75], medium: [125, 115, 100], large: [140, 130, 150] };
for (const size of ['small', 'medium', 'large']) {
  const q = palChair(size);
  const line = (q.lines || []).find((l) => /Dining Chair/.test(l.label));
  const [total, amount, standard] = palExpect[size];
  ok(q.total === total && line && line.amount === amount && line.standard === standard, `Paloma dining chair ${size} stays $${amount} with standard $${standard}`, { total: q.total, line });
}
const pal325 = Pal.partnerQuote({
  service: 'pickup_delivery', pickup: 'carmel',
  delivery: { name: 'TEST-pal-wall', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Mirror', kind: 'Mirror', custom: true, qty: 1, w: 30, h: 40, d: 2, weight: 325, value: 1000 }],
});
ok(pal325 && !pal325.special && pal325.total === 510 && (pal325.lines || []).some((l) => /300 to 350 lb/.test(l.label) && l.amount === 300), 'Paloma 325 lb wall piece stays $510 with the +$300 surcharge', pal325 && { total: pal325.total, lines: pal325.lines });

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all chair and heavy-wall 2027 checks passed');
