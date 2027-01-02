#!/usr/bin/env node
// Install height surcharge (v36): top = hangBottomFt + h/12, greater of height tier and location charge.
// Upper-inclusive: up to 10 ft is $0; over 10 up to 12 is +$100; over 12 up to 14 is +$250.
const { quote, hangHeightTier } = require('../lib/pricing');
const { applyCustomerQuoteGates } = require('../lib/quote-validate');
const COPY = require('../public/copy');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? JSON.stringify(extra) : ''); } };
const paint = (extra = {}) => ({ qty: 1, type: 'painting', framed: 'yes', w: 40, h: 30, d: 2, value: 1000, description: 'Canvas', hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', ...extra });
const bottomFor = (top) => Math.round((top - 30 / 12) * 10) / 10;
const q = (extra, service = 'install_only') => quote({ service, items: [paint(extra)] });
const line = (res, re) => (res.lines || []).find((l) => re.test(l.label));
const heightFee = (top) => {
  const tier = hangHeightTier(top);
  return tier && !tier.custom ? tier.fee : 0;
};

const expectedFees = [
  [9, 0], [10, 0], [11, 100], [12, 100], [12.5, 250], [13, 250], [15, 400], [17, 550], [19, 700], [20, 700], [20.5, 850], [21, 850], [23, 1000],
];
for (const [top, fee] of expectedFees) {
  ok(heightFee(top) === fee, `hangHeightTier(${top}) is $${fee}`, hangHeightTier(top));
}
ok(heightFee(9.9) === 0 && heightFee(10) === 0, 'up to 10 ft inclusive has no height charge');
ok(heightFee(12) === 100 && hangHeightTier(12).fromFt === 10 && hangHeightTier(12).toFt === 12, 'exactly 12 ft stays on the over-10-to-12 tier');
ok(heightFee(18) === 550 && heightFee(20) === 700 && heightFee(20.5) === 850 && heightFee(22) === 850, '18 / 20 / 20.5 / 22 ft follow the upper-inclusive bands');
ok(!hangHeightTier(18).custom && !hangHeightTier(30).custom, '18 ft and above is priced, not a custom quote');

const expectHigh = [[9.9, 100], [10, 100], [11.9, 100], [12, 100], [12.5, 250], [14, 250], [16, 400], [18, 550], [19, 700], [20, 700], [21, 850], [23, 1000]];
for (const [top, fee] of expectHigh) {
  const res = q({ hangBottomFt: bottomFor(top) });
  const height = line(res, /Install height/);
  const loc = line(res, /High-wall install/);
  if (fee <= 100) ok(!height && loc && loc.amount === 100 && res.total === 210 && !res.hangTooHigh, `high wall top ${top} ft keeps the $100 location charge`, res.lines);
  else ok(height && height.amount === fee && !loc && res.total === 100 + fee + 10 && res.payable !== false, `high wall top ${top} ft charges $${fee}`, res.lines);
}

const priced18 = applyCustomerQuoteGates(
  { service: 'install_only', items: [paint({ hangBottomFt: bottomFor(18) })] },
  quote({ service: 'install_only', items: [paint({ hangBottomFt: bottomFor(18) })] }),
);
ok(!priced18.hangTooHigh && priced18.payable !== false && priced18.total === 100 + 550 + 10, 'high wall top 18 ft is priced at +$550, not a custom quote', { total: priced18.total, lines: priced18.lines });

const stair = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(11) });
ok(line(stair, /Stairwell install/) && line(stair, /Stairwell install/).amount === 150 && !line(stair, /Install height/) && stair.total === 260, 'stairwell at an 11 ft top keeps the $150 location charge because it is greater than +$100', stair.lines);
const stairHigh = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(12.5) });
ok(line(stairHigh, /Install height 12 to 14 ft/) && line(stairHigh, /Install height 12 to 14 ft/).amount === 250 && !line(stairHigh, /Stairwell install/) && stairHigh.total === 360, 'stairwell at a 12.5 ft top charges only the $250 height line', stairHigh.lines);

const mantel = q({ hangWhere: 'mantel', hangBottomFt: bottomFor(9) });
ok(line(mantel, /Install above a mantel/) && line(mantel, /Install above a mantel/).amount === 100 && !line(mantel, /Install height/) && mantel.total === 210, 'mantel under 10 ft is $100', mantel.lines);
const mantelOver = quote({ service: 'install_only', items: [paint({ hangWhere: 'mantel', hangBottomFt: bottomFor(5), w: 80, h: 40 })] });
ok(line(mantelOver, /Install above a mantel/) && line(mantelOver, /Install above a mantel/).amount === 100, 'mantel on an 80 in piece is still the $100 location charge', mantelOver.lines);
const stairLow = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(5) });
ok(line(stairLow, /Stairwell install/) && line(stairLow, /Stairwell install/).amount === 150 && stairLow.total === 260, 'stairwell under 10 ft stays $150', stairLow.lines);
const frameLarge = quote({ service: 'install_only', items: [{ qty: 1, type: 'painting', framed: 'yes', frameType: 'large', w: 60, h: 40, d: 2, value: 1000, description: 'Canvas', hardware: 'wire', hangHeight: 'standard', hangWhere: '' }] });
ok(line(frameLarge, /Painting installation/) && line(frameLarge, /Painting installation/).amount === 100 && line(frameLarge, /Framed installation surcharge \(added\): \+\$125/) && line(frameLarge, /Framed installation surcharge \(added\): \+\$125/).amount === 125 && frameLarge.total === 235, '60x40 large-frame install-only is $100 + $125 + $10', frameLarge.lines);

const standardHigh = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 14 - 2.5 })] });
ok(line(standardHigh, /Install height 12 to 14 ft/) && line(standardHigh, /Install height 12 to 14 ft/).amount === 250 && standardHigh.total === 360, 'standard with a 14 ft top charges $250', standardHigh.lines);
const bound10 = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 10 - 2.5 })] });
ok(!line(bound10, /Install height/) && bound10.total === 110, 'standard with a 10 ft top stays $110', bound10.lines);
const bound12 = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 12 - 2.5 })] });
ok(line(bound12, /Install height 10 to 12 ft/) && line(bound12, /Install height 10 to 12 ft/).amount === 100 && bound12.total === 210, 'standard with a 12 ft top charges $100', bound12.lines);
const bound125 = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 12.5 - 2.5 })] });
ok(line(bound125, /Install height 12 to 14 ft/) && line(bound125, /Install height 12 to 14 ft/).amount === 250 && bound125.total === 360, 'standard with a 12.5 ft top charges $250', bound125.lines);
const bound20 = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 20 - 2.5 })] });
ok(line(bound20, /Install height 18 to 20 ft/) && line(bound20, /Install height 18 to 20 ft/).amount === 700 && bound20.total === 810, 'standard with a 20 ft top charges $700', bound20.lines);
const bound21 = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 21 - 2.5 })] });
ok(line(bound21, /Install height 20 to 22 ft/) && line(bound21, /Install height 20 to 22 ft/).amount === 850 && bound21.total === 960, 'standard with a 21 ft top charges $850', bound21.lines);
const standardLow = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 9 - 2.5 })] });
ok(!line(standardLow, /Install height/) && standardLow.total === 110, 'standard with a 9 ft top stays $110', standardLow.lines);
const standard = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: '' })] });
ok(!line(standard, /Install height/) && standard.total === 110, 'standard with no height stays $110', standard.lines);

// Standard location + entered height: greater of height tier and the $0 location charge.
// 40×30 piece, $1,000 declared value, $100 install + $10 protection. Top = hangBottomFt + 30/12.
const standardTops = [
  [9, 110, null],
  [10, 110, null],
  [11, 210, 100],
  [12, 210, 100],
  [12.5, 360, 250],
  [13, 360, 250],
  [15, 510, 400],
  [17, 660, 550],
  [19, 810, 700],
  [20, 810, 700],
  [21, 960, 850],
  [23, 1110, 1000],
];
const deliveryBase = 200; // first painting delivery
for (const service of ['install_only', 'delivery_install']) {
  for (const [top, installTotal, fee] of standardTops) {
    const items = [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: bottomFor(top) })];
    const order = { service, items };
    const raw = quote(order);
    const res = applyCustomerQuoteGates(order, quote(order));
    const height = line(raw, /Install height/);
    if (fee == null) {
      ok(!height && raw.total === installTotal + (service === 'delivery_install' ? deliveryBase : 0) && !raw.hangTooHigh, `${service} standard top ${top} ft stays the location-only total`, raw.lines);
    } else {
      const expect = installTotal + (service === 'delivery_install' ? deliveryBase : 0);
      ok(height && height.amount === fee && raw.total === expect && res.payable !== false && !raw.hangTooHigh, `${service} standard top ${top} ft charges $${fee}`, { total: raw.total, lines: raw.lines, payable: res.payable });
    }
  }
  const multiOrder = {
    service,
    items: [
      paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: bottomFor(14.5), description: 'Canvas 1' }),
      paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: '', description: 'Canvas 2' }),
    ],
  };
  const multi = quote(multiOrder);
  const multiHeight = (multi.lines || []).find((l) => /Install height 14 to 16 ft/.test(l.label));
  const multiExpect = (service === 'delivery_install' ? 300 + 175 : 175) + 400 + 20;
  ok(multiHeight && multiHeight.amount === 400 && multi.total === multiExpect, `${service} multi-item standard 14.5 ft charges the height line on piece 1`, { total: multi.total, lines: multi.lines });
}

const noPieceH = { service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 11.5, h: '' })] };
const blocked = applyCustomerQuoteGates(noPieceH, quote(noPieceH));
ok(blocked.hangHeightMissing && blocked.customQuote && blocked.total == null && blocked.payable === false, 'standard height with no piece height is a custom review, not $110', { total: blocked.total, payable: blocked.payable, missing: blocked.hangHeightMissing });

const missingWhere = (where) => {
  const order = { service: 'install_only', items: [paint({ hangWhere: where, hangBottomFt: '' })] };
  return applyCustomerQuoteGates(order, quote(order));
};
const blank = missingWhere('high');
ok(blank.hangHeightMissing && blank.customQuote && blank.total == null && blank.payable === false && blank.quoteNote === COPY.HANG_HEIGHT_NEEDED_NOTE, 'high wall with no height is a custom review', { total: blank.total, note: blank.quoteNote, payable: blank.payable });
const stairBlank = missingWhere('stairwell');
ok(stairBlank.hangHeightMissing && stairBlank.total == null && stairBlank.payable === false, 'stairwell with no height is a custom review', { total: stairBlank.total, payable: stairBlank.payable });
const mantelBlank = missingWhere('mantel');
ok(mantelBlank.hangHeightMissing && mantelBlank.total == null && mantelBlank.payable === false, 'mantel with no height is a custom review', { total: mantelBlank.total, payable: mantelBlank.payable });
const badOrder = { service: 'install_only', items: [paint({ hangBottomFt: 'abc' })] };
const bad = applyCustomerQuoteGates(badOrder, quote(badOrder));
ok(bad.hangHeightMissing && bad.total == null, 'invalid height on a high wall is a custom review', bad.total);

const combo = quote({
  service: 'install_only',
  items: [{ qty: 1, type: 'painting', framed: 'yes', frameType: 'large', w: 80, h: 30, d: 2, weight: 120, value: 1000, description: 'Canvas', hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', hangBottomFt: 11 - 2.5 }],
});
const need = [
  [/Painting installation/, 100],
  [/Oversize painting \(72"\+\) install/, 200],
  [/Heavy piece installation surcharge \(added, 100 to 149 lb\)/, 150],
  [/Framed installation surcharge \(added\): \+\$175/, 175],
  [/High-wall install/, 100],
  [/Declared Value Protection/, 10],
];
for (const [re, amount] of need) ok(line(combo, re) && line(combo, re).amount === amount, `combo has ${re} $${amount}`, combo.lines);
ok(!line(combo, /Install height/) && combo.total === 735, 'combo install-only at an 11 ft top keeps the $100 high-wall charge and totals $735', { total: combo.total, lines: combo.lines });

const PAL = require('../lib/palomas');
const pal = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', hangBottomFt: 12.5 - 2.5 }],
});
ok(pal && !pal.special && (pal.lines || []).some((l) => /Install height 12 to 14 ft/.test(l.label) && l.amount === 250) && !(pal.lines || []).some((l) => /High-wall install/.test(l.label)), 'Paloma high wall at a 12.5 ft top uses the $250 height line', pal && pal.lines);
const pal12 = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', hangBottomFt: 12 - 2.5 }],
});
ok(pal12 && !pal12.special && (pal12.lines || []).some((l) => /High-wall install/.test(l.label) && l.amount === 100) && !(pal12.lines || []).some((l) => /Install height/.test(l.label)), 'Paloma high wall at a 12 ft top keeps the $100 location charge', pal12 && pal12.lines);
const pal11 = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', hangBottomFt: 11 - 2.5 }],
});
ok(pal11 && !pal11.special && (pal11.lines || []).some((l) => /High-wall install/.test(l.label) && l.amount === 100) && !(pal11.lines || []).some((l) => /Install height/.test(l.label)), 'Paloma high wall at an 11 ft top keeps the $100 location charge', pal11 && pal11.lines);
const palStandard = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard', hangWhere: '', hangBottomFt: 11.5 }],
});
ok(palStandard && !palStandard.special && (palStandard.lines || []).some((l) => /Install height 12 to 14 ft/.test(l.label) && l.amount === 250), 'Paloma standard with a 14 ft top charges $250', palStandard && palStandard.lines);
const pal18 = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard', hangWhere: '', hangBottomFt: bottomFor(18) }],
});
ok(pal18 && !pal18.special && (pal18.lines || []).some((l) => /Install height 16 to 18 ft/.test(l.label) && l.amount === 550), 'Paloma 18 ft top is priced at +$550', pal18 && pal18.lines);
const palMantel = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'higher', hangWhere: 'mantel', hangBottomFt: bottomFor(5) }],
});
ok(palMantel && !palMantel.special && (palMantel.lines || []).some((l) => /Install above a mantel/.test(l.label) && l.amount === 100), "Paloma's uses the same $100 mantel location charge", palMantel && palMantel.lines);
const palNoH = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Dove Wall Art - Facing Left', kind: 'Wall Decor', catalogId: '315', custom: false, qty: 1, value: 1000, hardware: 'wire', hangHeight: 'standard', hangWhere: '', hangBottomFt: 11.5 }],
});
ok(palNoH && palNoH.special && palNoH.customQuote && palNoH.quoteNote === COPY.HANG_HEIGHT_NEEDED_NOTE, 'Paloma catalog piece with a hanging height but no piece height is a custom review', palNoH && { special: palNoH.special, total: palNoH.total, note: palNoH.quoteNote });

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all install height checks passed');
