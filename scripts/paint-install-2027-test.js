#!/usr/bin/env node
// Jan 2 2027: CAD and Paloma's painting install is $100 / +$75 / +$50 / then +$25. Mirror install stays $85.
const { quote, displayFrom } = require('../lib/pricing');
const Pal = require('../lib/palomas');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const svc = (res) => (res.lines || []).filter((l) => l.kind !== 'protection').reduce((s, l) => s + Number(l.amount || 0), 0);
const paint = (n) => Array.from({ length: n }, (_, i) => ({ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard', description: 'P' + i }));

ok(displayFrom.install_only === 100 && displayFrom.delivery_install === 300 && displayFrom.pickup_delivery === 200, 'CAD from-prices are install $100, delivery+install $300, pickup and delivery $200');
[100, 175, 225, 250, 275].forEach((want, i) => {
  const n = i + 1;
  const got = svc(quote({ service: 'install_only', items: paint(n) }));
  ok(got === want, `CAD install-only ${n} painting${n > 1 ? 's' : ''} is $${want} before protection`, got);
});
ok(svc(quote({ service: 'delivery_install', items: paint(1) })) === 300, 'CAD delivery + install for 1 painting is $300 before protection');
ok(svc(quote({ service: 'install_only', items: [{ qty: 1, type: 'mirror', w: 40, h: 40, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard' }] })) === 85, 'CAD mirror up to 48 in install stays $85');

const palItems = (n) => Array.from({ length: n }, (_, i) => ({ name: 'Painting ' + (i + 1), kind: 'Wall Decor', custom: true, qty: 1, w: 30, h: 40, d: 2, weight: 20, value: 1000, hardware: 'wire', hangHeight: 'standard' }));
const palBody = (n) => ({
  service: 'delivery_install', pickupLocation: 'carmel',
  delivery: { name: 'TEST-pal-inst', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'Drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: palItems(n),
});
[100, 175, 225, 250, 275].forEach((want, i) => {
  const q = Pal.partnerQuote(palBody(i + 1));
  const line = (q.lines || []).find((l) => l.install && /Hanging/.test(l.label));
  ok(line && line.amount === want && !(line.standard != null && line.standard !== line.amount && line.standard <= line.amount), `Paloma install for ${i + 1} painting${i ? 's' : ''} is $${want} with no crossed-out price at or below the charge`, line);
});
const palMirror = Pal.partnerQuote({
  service: 'delivery_install', pickupLocation: 'carmel',
  delivery: { name: 'TEST-pal-mirror', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'Drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Mirror', kind: 'Mirror', custom: true, qty: 1, w: 40, h: 40, d: 2, weight: 20, value: 1000, hardware: 'wire', hangHeight: 'standard' }],
});
const mirrorLine = (palMirror.lines || []).find((l) => l.install && /Mirror|Hanging|install/i.test(l.label));
ok(mirrorLine && mirrorLine.amount === 85, 'Paloma mirror up to 48 in install stays $85', mirrorLine);
const palSofa = Pal.partnerQuote({
  service: 'pickup_delivery', pickupLocation: 'carmel',
  delivery: { name: 'TEST-pal-sofa', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Sofa', kind: 'Sofa', custom: true, qty: 1, w: 80, h: 34, d: 36, size: 'medium', value: 2000 }],
});
const sofaLine = (palSofa.lines || []).find((l) => /Sofa/.test(l.label));
ok(sofaLine && sofaLine.amount === 355 && sofaLine.standard === 450, 'Paloma medium sofa stays $355 with crossed-out standard $450', sofaLine);
const palUpsell = Pal.partnerQuote({
  service: 'pickup_delivery', pickupLocation: 'carmel',
  delivery: { name: 'TEST-pal-upsell', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Painting', kind: 'Wall Decor', custom: true, qty: 1, w: 30, h: 40, d: 2, weight: 20, value: 1000 }],
});
ok(palUpsell.installUpsell && palUpsell.installUpsell.amount === 100, 'Paloma one-painting install offer is $100', palUpsell.installUpsell);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all painting install 2027 checks passed');
