#!/usr/bin/env node
// Grouped painting rates keep the rate-card total when high-value pieces get their own lines.
// Furniture stays on the PR #22 per-line $5 rounding.
const { quote } = require('../lib/pricing');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const irvine = {
  pickup: { street: '1 Civic Center Plaza', city: 'Irvine', state: 'CA', zip: '92606' },
  dropoff: { street: '1 Civic Center Plaza', city: 'Irvine', state: 'CA', zip: '92606' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
};
const hv = (n) => Array.from({ length: n }, (_, i) => ({ qty: 1, type: 'painting', framed: 'yes', w: 40, h: 30, d: 2, value: 60000, description: 'Canvas ' + (i + 1) }));
const ordinary = (n, value) => Array.from({ length: n }, (_, i) => ({ qty: 1, type: 'painting', framed: 'yes', w: 40, h: 30, d: 2, value, description: 'Canvas ' + (i + 1) }));
const sofa = () => ({ qty: 1, type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', w: 60, h: 34, d: 34, value: 2000, description: 'Sofa' });
const paint = () => ({ qty: 1, type: 'painting', framed: 'yes', w: 24, h: 36, d: 2, value: 2000, description: 'Canvas' });
const q = (items, extra = {}) => quote({ service: 'pickup_delivery', items, ...irvine, ...extra });
const sumPaint = (res) => Math.round(res.lines.filter((l) => /Painting delivery/.test(l.label)).reduce((s, l) => s + l.amount, 0) * 100) / 100;

for (const [n, total] of [[4, 2225], [6, 3225], [7, 3725]]) {
  const res = q(hv(n));
  const hvSum = res.lines.filter((l) => /High-value item charge/.test(l.label)).reduce((s, l) => s + l.amount, 0);
  ok(res.total === total && sumPaint(res) + hvSum === total, `${n} paintings at $60,000 total $${total}`, { total: res.total, lines: res.lines });
  ok(res.lines.filter((l) => /High-value item charge \(0\.75% of declared value\)/.test(l.label)).length === n, `${n} high-value paintings show the labeled charge`, res.lines);
  ok((res.highValueItems || []).length === n && res.highValueItems.every((h) => h.perPiece === 450), `${n} high-value paintings keep $450 folded in each`, res.highValueItems);
}

const control = q(ordinary(4, 2000));
ok(control.total === 505 && control.protection && control.protection.amount === 80, 'ordinary 4-piece control is $505 with exact 1% protection', { total: control.total, prot: control.protection });

const twoSofaPaint = q([sofa(), sofa(), paint()]);
ok(twoSofaPaint.total === 1160, 'two medium sofas plus one painting total $1,160', { total: twoSofaPaint.total, lines: twoSofaPaint.lines });

const threeSofaPaint = q([sofa(), sofa(), sofa(), paint()]);
ok(threeSofaPaint.total === 1495 && threeSofaPaint.lines.some((l) => l.label === 'Furniture & décor 10% discount ($1,000+)' && l.amount === -135), 'three sofas plus one painting total $1,495 after the furniture discount', { total: threeSofaPaint.total, lines: threeSofaPaint.lines });

const threeSofa = q([sofa(), sofa(), sofa()]);
ok(threeSofa.total === 1275, 'three sofas alone total $1,275 after the 10% volume discount and protection', { total: threeSofa.total, lines: threeSofa.lines });

const alice = quote({
  service: 'pickup_delivery',
  items: [{ qty: 1, type: 'painting', framed: 'yes', w: 24, h: 36, d: 2, value: 800, description: 'Canvas' }],
  pickup: { street: '200 E Santa Clara St', city: 'San Jose', state: 'CA', zip: '95113' },
  dropoff: { street: '250 Hamilton Ave', city: 'Palo Alto', state: 'CA', zip: '94301' },
});
ok(alice.total === 208 && alice.protection && alice.protection.amount === 8, 'Alice Client painting quote stays $208', { total: alice.total, lines: alice.lines });

const sofaDining = quote({ service: 'pickup_delivery', items: [
  { qty: 1, type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', w: 60, h: 34, d: 34, description: 'Sofa' },
  { qty: 1, type: 'furniture', furnitureKind: 'Dining Table', sizeClass: 'medium', w: 60, h: 34, d: 34, description: 'Dining Table' },
] });
ok(sofaDining.total === 900, 'medium sofa plus medium dining table is $900', sofaDining.lines);

const twoSofas = quote({ service: 'pickup_delivery', items: [
  { qty: 1, type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', w: 60, h: 34, d: 34, description: 'Sofa' },
  { qty: 1, type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', w: 60, h: 34, d: 34, description: 'Sofa' },
] });
ok(twoSofas.total === 900, 'two medium sofas are $900', twoSofas.lines);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all painting group rounding checks passed');
