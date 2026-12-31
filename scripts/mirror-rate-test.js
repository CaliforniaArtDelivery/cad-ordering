#!/usr/bin/env node
// 2027 mirror totals by largest face dimension. Depth is ignored.
const { quote, mirrorFaceInches, mirrorInstallRate, mirrorTransportRate } = require('../lib/pricing');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const mirror = (w, h, d = 2) => ({ qty: 1, type: 'mirror', w, h, d, description: 'm' });
const service = (res) => (res.lines || []).filter((l) => l.kind !== 'protection').reduce((s, l) => s + Number(l.amount || 0), 0);

const delivery = [
  [49.9, 200], [50, 200], [50.1, 275], [59.9, 275], [60, 350], [64.9, 350], [65, 450], [69.9, 450], [70, 600], [96, 600],
];
const install = [
  [48, 75], [48.1, 150], [54, 150], [54.1, 275], [60, 275], [60.1, 425], [66, 425], [66.1, 600], [71.9, 600], [72, 825],
];
for (const [size, price] of delivery) {
  const res = quote({ service: 'pickup_delivery', items: [mirror(size, 20)] });
  ok(mirrorTransportRate(mirror(size, 20)) === price && service(res) === price, `delivery ${size}" is $${price}`, { total: res.total, lines: res.lines });
}
for (const [size, price] of install) {
  const res = quote({ service: 'install_only', items: [mirror(20, size)] });
  ok(mirrorInstallRate(mirror(20, size)) === price && service(res) === price, `install ${size}" is $${price}`, { total: res.total, lines: res.lines });
}
ok(mirrorFaceInches({ w: 40, h: 60, d: 90 }) === 60, 'the larger face dimension decides');
ok(mirrorTransportRate({ w: 40, h: 40, d: 96 }) === 200 && mirrorInstallRate({ w: 40, h: 40, d: 96 }) === 75, 'depth is ignored');
const tall = quote({ service: 'delivery_install', items: [mirror(40, 65, 90)] });
ok(service(tall) === 450 + 425, '65" height with 90" depth uses the 65" delivery and install rates', tall.lines);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all mirror rate checks passed');
