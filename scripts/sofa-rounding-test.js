#!/usr/bin/env node
// Mixed furniture carts round each line to $5, matching a single sofa.
const { quote } = require('../lib/pricing');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const furn = (kind, size) => ({ qty: 1, type: 'furniture', furnitureKind: kind, sizeClass: size, w: 60, h: 34, d: 34, description: kind });
const paint = () => ({ qty: 1, type: 'painting', framed: 'yes', w: 24, h: 36, d: 2, description: 'Canvas' });
const q = (items, extra = {}) => quote({ service: 'pickup_delivery', items, ...extra });
const line = (res, re) => (res.lines || []).find((l) => re.test(l.label));

const sofa = q([furn('Sofa', 'medium')]);
ok(sofa.total === 450 && line(sofa, /Sofa/).amount === 450, 'single medium sofa is the $450 customer price', sofa.lines);

const mixed = q([furn('Sofa', 'medium'), furn('Dining Table', 'medium')]);
ok(line(mixed, /Sofa/).amount === 450 && line(mixed, /Dining Table/).amount === 450 && mixed.total === 900, 'sofa + dining table is $450 + $450', mixed.lines);

const two = q([furn('Sofa', 'medium'), furn('Sofa', 'medium')]);
ok(two.lines.filter((l) => /Sofa/.test(l.label)).every((l) => l.amount === 450) && two.total === 900, 'two medium sofas are $450 each, total $900', two.lines);

const withPaint = q([furn('Sofa', 'medium'), paint()]);
ok(line(withPaint, /Sofa/).amount === 450 && withPaint.total === 650, 'sofa + painting is $450 + $200', withPaint.lines);

const volume = q([furn('Sofa', 'large'), furn('Sofa', 'large'), furn('Armoire', 'large')]);
const volLines = volume.lines.filter((l) => l.kind === 'transport');
ok(volLines.every((l) => l.amount % 5 === 0) && volume.lines.some((l) => l.label === 'Furniture & décor 10% discount ($1,000+)' && l.amount < 0), 'furniture discount cart still rounds each furniture line to $5', volume.lines);
ok(volLines.find((l) => /Piece 1/.test(l.label)).amount === 550 && volLines.find((l) => /Piece 2/.test(l.label)).amount === 550, 'each large sofa stays $550 in the volume cart', volume.lines);

const jt = q([furn('Sofa', 'medium')], { discountCode: 'JT' });
ok(line(jt, /Sofa/).amount === 450 && jt.discount && jt.discount.applied && jt.total === 335, 'JT on a medium sofa keeps the $450 line and 25% off the moving price', { total: jt.total, lines: jt.lines, discount: jt.discount });

const dvp = q([furn('Sofa', 'medium')], { items: [{ ...furn('Sofa', 'medium'), value: 2000 }] });
ok(dvp.protection && dvp.protection.amount === 20 && dvp.total === 470, 'Declared Value Protection stays exact 1% on the $450 sofa', { total: dvp.total, prot: dvp.protection });

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all sofa rounding checks passed');
