#!/usr/bin/env node
// Install height surcharge (v36): top = hangBottomFt + h/12, greater of height tier and location charge.
// Boundaries take the higher tier: exactly 10 ft is +$100; exactly 12 ft is +$250.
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
  [9, 0], [10, 100], [11, 100], [12, 250], [13, 250], [15, 400], [17, 550], [19, 700], [21, 850], [23, 1000],
];
for (const [top, fee] of expectedFees) {
  ok(heightFee(top) === fee, `hangHeightTier(${top}) is $${fee}`, hangHeightTier(top));
}
ok(heightFee(9.9) === 0, '9.9 ft stays under the 10 ft start');
ok(heightFee(12) === 250 && hangHeightTier(12).fromFt === 12 && hangHeightTier(12).toFt === 14, 'exactly 12 ft takes the 12 to 14 ft tier');
ok(heightFee(18) === 700 && heightFee(20) === 850 && heightFee(22) === 1000, '18 / 20 / 22 ft keep rising $150 per 2 ft');
ok(!hangHeightTier(18).custom && !hangHeightTier(30).custom, '18 ft and above is priced, not a custom quote');

const expectHigh = [[9.9, 100], [10, 100], [11.9, 100], [12, 250], [14, 400], [16, 550], [18, 700], [19, 700], [21, 850], [23, 1000]];
for (const [top, fee] of expectHigh) {
  const res = q({ hangBottomFt: bottomFor(top) });
  const height = line(res, /Install height/);
  const loc = line(res, /High-wall install/);
  if (fee <= 100) ok(!height && loc && loc.amount === 100 && res.total === 195 && !res.hangTooHigh, `high wall top ${top} ft keeps the $100 location charge`, res.lines);
  else ok(height && height.amount === fee && !loc && res.total === 85 + fee + 10 && res.payable !== false, `high wall top ${top} ft charges $${fee}`, res.lines);
}

const priced18 = applyCustomerQuoteGates(
  { service: 'install_only', items: [paint({ hangBottomFt: bottomFor(18) })] },
  quote({ service: 'install_only', items: [paint({ hangBottomFt: bottomFor(18) })] }),
);
ok(!priced18.hangTooHigh && priced18.payable !== false && priced18.total === 85 + 700 + 10, 'high wall top 18 ft is priced at +$700, not a custom quote', { total: priced18.total, lines: priced18.lines });

const stair = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(11) });
ok(line(stair, /Stairwell install/) && line(stair, /Stairwell install/).amount === 150 && !line(stair, /Install height/) && stair.total === 245, 'stairwell at an 11 ft top keeps the $150 location charge because it is greater than +$100', stair.lines);
const stairHigh = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(12) });
ok(line(stairHigh, /Install height 12 to 14 ft/) && line(stairHigh, /Install height 12 to 14 ft/).amount === 250 && !line(stairHigh, /Stairwell install/) && stairHigh.total === 345, 'stairwell at a 12 ft top charges only the $250 height line', stairHigh.lines);

const mantel = q({ hangWhere: 'mantel', hangBottomFt: bottomFor(9) });
ok(line(mantel, /Install above a mantel/) && line(mantel, /Install above a mantel/).amount === 100 && !line(mantel, /Install height/) && mantel.total === 195, 'mantel under 10 ft is $100', mantel.lines);
const mantelOver = quote({ service: 'install_only', items: [paint({ hangWhere: 'mantel', hangBottomFt: bottomFor(5), w: 80, h: 40 })] });
ok(line(mantelOver, /Install above a mantel/) && line(mantelOver, /Install above a mantel/).amount === 100, 'mantel on an 80 in piece is still the $100 location charge', mantelOver.lines);
const stairLow = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(5) });
ok(line(stairLow, /Stairwell install/) && line(stairLow, /Stairwell install/).amount === 150 && stairLow.total === 245, 'stairwell under 10 ft stays $150', stairLow.lines);
const frameLarge = quote({ service: 'install_only', items: [{ qty: 1, type: 'painting', framed: 'yes', frameType: 'large', w: 60, h: 40, d: 2, value: 1000, description: 'Canvas', hardware: 'wire', hangHeight: 'standard', hangWhere: '' }] });
ok(line(frameLarge, /Painting installation/) && line(frameLarge, /Painting installation/).amount === 85 && line(frameLarge, /Framed installation surcharge \(added\): \+\$125/) && line(frameLarge, /Framed installation surcharge \(added\): \+\$125/).amount === 125 && frameLarge.total === 220, '60x40 large-frame install-only is $85 + $125 + $10', frameLarge.lines);

const standardHigh = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 14 - 2.5 })] });
ok(line(standardHigh, /Install height 14 to 16 ft/) && line(standardHigh, /Install height 14 to 16 ft/).amount === 400 && standardHigh.total === 495, 'standard with a 14 ft top charges $400', standardHigh.lines);
const standardLow = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 9 - 2.5 })] });
ok(!line(standardLow, /Install height/) && standardLow.total === 95, 'standard with a 9 ft top stays $95', standardLow.lines);
const standard = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: '' })] });
ok(!line(standard, /Install height/) && standard.total === 95, 'standard with no height stays $95', standard.lines);

// Standard location + entered height: greater of height tier and the $0 location charge.
// 40×30 piece, $1,000 declared value, $85 install + $10 protection. Top = hangBottomFt + 30/12.
const standardTops = [
  [9, 95, null],
  [10, 195, 100],
  [11, 195, 100],
  [12, 345, 250],
  [13, 345, 250],
  [15, 495, 400],
  [17, 645, 550],
  [19, 795, 700],
  [21, 945, 850],
  [23, 1095, 1000],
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
      paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: bottomFor(14), description: 'Canvas 1' }),
      paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: '', description: 'Canvas 2' }),
    ],
  };
  const multi = quote(multiOrder);
  const multiHeight = (multi.lines || []).find((l) => /Install height 14 to 16 ft/.test(l.label));
  const multiExpect = (service === 'delivery_install' ? 300 + 160 : 160) + 400 + 20;
  ok(multiHeight && multiHeight.amount === 400 && multi.total === multiExpect, `${service} multi-item standard 14 ft charges the height line on piece 1`, { total: multi.total, lines: multi.lines });
}

const noPieceH = { service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 11.5, h: '' })] };
const blocked = applyCustomerQuoteGates(noPieceH, quote(noPieceH));
ok(blocked.hangHeightMissing && blocked.customQuote && blocked.total == null && blocked.payable === false, 'standard height with no piece height is a custom review, not $95', { total: blocked.total, payable: blocked.payable, missing: blocked.hangHeightMissing });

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
  [/Painting installation/, 85],
  [/Oversize painting \(72"\+\) install/, 200],
  [/Heavy piece installation surcharge \(added, 100 to 150 lb\)/, 150],
  [/Framed installation surcharge \(added\): \+\$175/, 175],
  [/High-wall install/, 100],
  [/Declared Value Protection/, 10],
];
for (const [re, amount] of need) ok(line(combo, re) && line(combo, re).amount === amount, `combo has ${re} $${amount}`, combo.lines);
ok(!line(combo, /Install height/) && combo.total === 720, 'combo install-only at an 11 ft top keeps the $100 high-wall charge and totals $720', { total: combo.total, lines: combo.lines });

const PAL = require('../lib/palomas');
const pal = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', hangBottomFt: 12 - 2.5 }],
});
ok(pal && !pal.special && (pal.lines || []).some((l) => /Install height 12 to 14 ft/.test(l.label) && l.amount === 250) && !(pal.lines || []).some((l) => /High-wall install/.test(l.label)), 'Paloma high wall at a 12 ft top uses the $250 height line', pal && pal.lines);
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
ok(palStandard && !palStandard.special && (palStandard.lines || []).some((l) => /Install height 14 to 16 ft/.test(l.label) && l.amount === 400), 'Paloma standard with a 14 ft top charges $400', palStandard && palStandard.lines);
const pal18 = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard', hangWhere: '', hangBottomFt: bottomFor(18) }],
});
ok(pal18 && !pal18.special && (pal18.lines || []).some((l) => /Install height 18 to 20 ft/.test(l.label) && l.amount === 700), 'Paloma 18 ft top is priced at +$700', pal18 && pal18.lines);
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
