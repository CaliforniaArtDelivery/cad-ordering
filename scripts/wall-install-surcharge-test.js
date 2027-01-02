#!/usr/bin/env node
// Heavy-wall installation surcharges use the same lower-inclusive ranges as delivery.
const { quote, wallArtInstallFee, wallArtWeightFee } = require('../lib/pricing');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };
const art = (weight) => ({ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, weight, value: 1000, description: 'Canvas' });
const fees = [[49, 0], [50, 75], [99, 75], [100, 150], [101, 150], [149, 150], [150, 225], [151, 225], [199, 225], [200, 300], [201, 300], [249, 300], [250, 375], [251, 375], [299, 375]];
const delivery = [[49, 0], [50, 50], [99, 50], [100, 100], [150, 150], [200, 200], [250, 250], [299, 250]];

for (const [lb, fee] of fees) ok(wallArtInstallFee(art(lb)) === fee, `${lb} lb installation surcharge is +$${fee}`, wallArtInstallFee(art(lb)));
for (const [lb, fee] of delivery) ok(wallArtWeightFee(art(lb)) === fee, `${lb} lb delivery surcharge stays +$${fee}`, wallArtWeightFee(art(lb)));

const install = (lb) => quote({ service: 'install_only', items: [art(lb)] });
const both = (lb) => quote({ service: 'delivery_install', items: [art(lb)] });
const deliveryOnly = (lb) => quote({ service: 'pickup_delivery', items: [art(lb)] });

ok(install(49).total === 110 && !(install(49).lines || []).some((l) => /installation surcharge/.test(l.label)), '49 lb install-only stays $100 plus $10 protection');
const at50 = install(50);
ok(at50.lines.some((l) => /Painting installation/.test(l.label) && l.amount === 100) && at50.lines.some((l) => l.label === 'Heavy piece installation surcharge (added, 50 to 99 lb): +$75 — Piece 1' && l.amount === 75) && at50.total === 185, '50 lb install-only is $100 + $75 + $10 protection', at50.lines);
ok(!(deliveryOnly(50).lines || []).some((l) => /installation surcharge/.test(l.label)), 'delivery-only does not add the installation surcharge');
const combo = both(150);
ok(combo.lines.some((l) => /Heavy piece surcharge \(added, 150 to 199 lb\): \+\$150/.test(l.label)) && combo.lines.some((l) => /Heavy piece installation surcharge \(added, 150 to 199 lb\): \+\$225/.test(l.label)), 'delivery plus install keeps both weight surcharges', combo.lines);
ok(!/over|under|more than|[<>≤≥]/.test((combo.lines || []).map((l) => l.label).join(' ')), 'surcharge labels do not use over, under, or inequality signs', combo.lines);
const heavy = quote({ service: 'install_only', items: [art(301)] });
ok(heavy.customQuote && heavy.payable === false, '301 lb install-only is a custom quote', { plan: heavy.paymentPlan, payable: heavy.payable });
ok(quote({ service: 'install_only', items: [art(299)] }).payable !== false, '299 lb install-only stays payable');
ok(quote({ service: 'install_only', items: [art(300)] }).payable === false, '300 lb install-only is a custom quote');

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all wall installation surcharge checks passed');
