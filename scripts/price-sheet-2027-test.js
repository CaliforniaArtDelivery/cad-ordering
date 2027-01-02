#!/usr/bin/env node
// Lock Chad's 2027 price sheet (v35 rates + v36 height tiers) against quote().
const { quote, displayFrom, hangHeightTier } = require('../lib/pricing');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const svc = (res) => (res.lines || []).filter((l) => l.kind !== 'protection' && l.kind !== 'highvalue').reduce((s, l) => s + l.amount, 0);
const line = (res, re) => (res.lines || []).find((l) => re.test(l.label));
const paint = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ qty: 1, type: 'painting', framed: 'no', w: 40, h: 30, d: 2, value: 1000, description: 'P' + i, hardware: 'wire', hangHeight: 'standard', ...extra }));

ok(displayFrom.pickup_delivery === 200 && displayFrom.install_only === 100 && displayFrom.delivery_install === 300, 'headline minimums are $200 / $100 / $300');
[1, 2, 3, 4, 5].forEach((n, i) => {
  const del = [200, 300, 375, 425, 475][i];
  const inst = [100, 175, 225, 250, 275][i];
  ok(svc(quote({ service: 'pickup_delivery', items: paint(n) })) === del, `${n} painting delivery is $${del}`);
  ok(svc(quote({ service: 'install_only', items: paint(n) })) === inst, `${n} painting install is $${inst}`);
});
ok(line(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'no', w: 72, h: 40, d: 2, value: 1000 }] }), /Oversize painting/).amount === 100, '72 in+ delivery add-on is $100');
ok(line(quote({ service: 'install_only', items: [{ qty: 1, type: 'painting', framed: 'no', w: 72, h: 40, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard' }] }), /Oversize painting/).amount === 200, '72 in+ install add-on is $200');

[[50, 200], [50.1, 275], [60, 350], [65, 450], [70, 600]].forEach(([s, p]) => ok(svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'mirror', w: s, h: 20, d: 2, value: 1000 }] })) === p, `mirror delivery ${s} in is $${p}`));
[[48, 85], [48.1, 150], [54.1, 275], [60.1, 425], [66.1, 600], [72, 825]].forEach(([s, p]) => ok(svc(quote({ service: 'install_only', items: [{ qty: 1, type: 'mirror', w: s, h: 20, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard' }] })) === p, `mirror install ${s} in is $${p}`));

[[49, 200], [50, 300], [100, 400], [150, 500], [200, 600], [300, 800], [500, 1000]].forEach(([w, p]) => ok(svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'sculpture', weight: w, w: 20, h: 20, d: 20, value: 1000 }] })) === p, `sculpture ${w} lb is $${p}`));

const frame = (dim, type) => quote({ service: 'install_only', items: [{ qty: 1, type: 'painting', framed: 'yes', frameType: type, w: dim, h: 20, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard' }] });
ok(line(frame(48, 'small'), /Framed installation/).amount === 25 && line(frame(48, 'medium'), /Framed installation/).amount === 75 && line(frame(48, 'large'), /Framed installation/).amount === 125, '48-72 in frame install is $25/$75/$125');
ok(line(frame(72, 'small'), /Framed installation/).amount === 75 && line(frame(72, 'medium'), /Framed installation/).amount === 125 && line(frame(72, 'large'), /Framed installation/).amount === 175, '72 in+ frame install is $75/$125/$175');
ok(line(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'yes', frameType: 'large', w: 48, h: 20, d: 2, value: 1000 }] }), /Large\/ornate/).amount === 25, 'large frame 48 in+ delivery is +$25');

const furn = { Sofa: [350, 450, 550], Loveseat: [300, 325, 350], 'Dining Table': [300, 450, 650], Desk: [300, 450, 600] };
for (const [kind, prices] of Object.entries(furn)) {
  ['small', 'medium', 'large'].forEach((size, i) => ok(svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'furniture', furnitureKind: kind, sizeClass: size, w: 40, h: 34, d: 34, value: 1000 }] })) === prices[i], `${kind} ${size} is $${prices[i]}`));
}
ok(svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'decor', furnitureKind: 'Floor Lamp', sizeClass: 'medium', w: 12, h: 60, d: 12, value: 1000 }] })) === 160, 'Floor Lamp medium is $160');
ok(svc(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'decor', furnitureKind: 'Planters & pots', sizeClass: 'medium', w: 18, h: 18, d: 18, value: 1000 }] })) === 150, 'Planters medium is $150');

const sofas = Array.from({ length: 3 }, () => ({ qty: 1, type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', w: 60, h: 34, d: 34, value: 1000 }));
ok(line(quote({ service: 'pickup_delivery', items: sofas }), /10% discount/).amount === -135, 'furniture $1,350 gets 10% off');

ok(line(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'no', w: 40, h: 30, d: 2, value: 10000 }] }), /Declared Value Protection/).amount === 100, 'DVP is 1% of declared value');
ok(line(quote({ service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'no', w: 40, h: 30, d: 2, value: 60000 }] }), /High-value item charge/).amount === 450, 'over $50,000 uses the 0.75% high-value charge');

[[9, 0], [10, 0], [11, 100], [12, 100], [12.5, 250], [13, 250], [15, 400], [17, 550], [19, 700], [20, 700], [21, 850], [23, 1000]].forEach(([top, fee]) => {
  const tier = hangHeightTier(top);
  ok((fee === 0 && tier == null) || (tier && tier.fee === fee && !tier.custom), `v36 height ${top} ft is $${fee}`, tier);
});

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all 2027 price sheet checks passed');
