#!/usr/bin/env node
// Jan 2 2027, 11:06 AM PT: Paloma's armchair, ottoman, and side table match CAD with no strike.
// Recliner, credenza, and floor lamp charges stay; strikes follow CAD. Equal or lower strikes are hidden.
const { quote } = require('../lib/pricing');
const Pal = require('../lib/palomas');
const fs = require('fs');
const path = require('path');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const svc = (res) => (res.lines || []).filter((l) => l.kind !== 'protection').reduce((s, l) => s + Number(l.amount || 0), 0);
const pal = (kind, size, dims) => Pal.partnerQuote({
  service: 'pickup_delivery', pickupLocation: 'carmel',
  delivery: { name: 'TEST-pal-match', phone: '3105550199', email: 't@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921' },
  items: [{ name: kind, kind, custom: true, qty: 1, w: dims[0], h: dims[1], d: dims[2], size, value: 1000 }],
});
const lineOf = (q, re) => (q.lines || []).find((l) => re.test(l.label));
const noStrike = (q, line) => line && line.standard === line.amount && q.standard === q.partner;

const matched = [
  ['Armchair / Accent Chair', /Armchair/, [150, 200, 250], [30, 34, 32]],
  ['Ottoman', /Ottoman/, [75, 100, 125], [24, 18, 24]],
  ['Side Table', /Side Table/, [75, 100, 125], [24, 24, 24]],
];
for (const [kind, re, prices, dims] of matched) {
  ['small', 'medium', 'large'].forEach((size, i) => {
    const q = pal(kind, size, dims);
    const line = lineOf(q, re);
    ok(noStrike(q, line) && line.amount === prices[i], `Paloma ${kind} ${size} charges $${prices[i]} with no strike`, { line, standard: q.standard, partner: q.partner });
  });
}

const struck = [
  ['Recliner / Lounge Chair', /Recliner/, [[225, 250], [265, 300], [300, 350]], [30, 40, 35]],
  ['Credenza / Sideboard', /Credenza/, [[255, 300], [300, 400], [345, 550]], [60, 32, 20]],
  ['Floor Lamp', /Floor Lamp/, [[135, 200], [160, 250], [180, 300]], [16, 60, 16]],
];
for (const [kind, re, prices, dims] of struck) {
  ['small', 'medium', 'large'].forEach((size, i) => {
    const q = pal(kind, size, dims);
    const line = lineOf(q, re);
    const [amount, standard] = prices[i];
    ok(line && line.amount === amount && line.standard === standard && q.standard > q.partner, `Paloma ${kind} ${size} charges $${amount} with strike $${standard}`, { line, standard: q.standard, partner: q.partner });
  });
}

const sofa = pal('Sofa', 'medium', [80, 34, 36]);
const sofaLine = lineOf(sofa, /Sofa/);
ok(sofaLine && sofaLine.amount === 355 && sofaLine.standard === 450, 'Paloma medium sofa stays $355 with strike $450', sofaLine);

const chair = pal('Dining Chair (Single)', 'medium', [20, 36, 20]);
const chairLine = lineOf(chair, /Dining Chair/);
ok(noStrike(chair, chairLine) && chairLine.amount === 75, 'Paloma medium dining chair stays $75 with no strike', chairLine);

const night = pal('Nightstand', 'medium', [24, 24, 20]);
const nightLine = lineOf(night, /Nightstand/);
ok(nightLine && nightLine.amount === 155 && nightLine.standard === 155 && night.standard === night.partner, 'Paloma medium nightstand hides a $150 standard that is lower than the $155 charge', { nightLine, standard: night.standard, partner: night.partner });

ok(svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Armchair / Accent Chair', sizeClass: 'medium', w: 30, h: 34, d: 32, value: 1000 }] })) === 200, 'CAD medium armchair stays $200');
ok(svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: 'Recliner / Lounge Chair', sizeClass: 'medium', w: 30, h: 40, d: 35, value: 1000 }] })) === 300, 'CAD medium recliner stays $300');

const palJs = fs.readFileSync(path.join(__dirname, '../public/palomas/palomas.js'), 'utf8');
ok(/l\.standard > l\.amount/.test(palJs) && /q\.standard > q\.partner/.test(palJs) && !/l\.standard !== l\.amount/.test(palJs), 'Paloma display strikes a standard only when it is higher than the charged price');

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all Paloma match-CAD checks passed');
