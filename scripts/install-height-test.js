#!/usr/bin/env node
// Install height surcharge: top = hangBottomFt + h/12, greater of height tier and location charge.
const { quote } = require('../lib/pricing');
const { applyCustomerQuoteGates } = require('../lib/quote-validate');
const COPY = require('../public/copy');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? JSON.stringify(extra) : ''); } };
const paint = (extra = {}) => ({ qty: 1, type: 'painting', framed: 'yes', w: 40, h: 30, d: 2, value: 1000, description: 'Canvas', hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', ...extra });
const bottomFor = (top) => Math.round((top - 30 / 12) * 10) / 10;
const q = (extra, service = 'install_only') => quote({ service, items: [paint(extra)] });
const line = (res, re) => (res.lines || []).find((l) => re.test(l.label));

const expectHigh = [[9.9, 100], [10, 200], [11.9, 200], [12, 350], [14, 500], [16, 650]];
for (const [top, fee] of expectHigh) {
  const res = q({ hangBottomFt: bottomFor(top) });
  const height = line(res, /Install height/);
  const loc = line(res, /High-wall install/);
  if (fee === 100) ok(!height && loc && loc.amount === 100 && res.total === 195, `high wall top ${top} ft keeps the $100 location charge`, res.lines);
  else ok(height && height.amount === fee && height.label === `Install height ${fee === 200 ? '10 to 12' : fee === 350 ? '12 to 14' : fee === 500 ? '14 to 16' : '16 to 18'} ft — Piece 1` && !loc && res.total === 85 + fee + 10, `high wall top ${top} ft charges $${fee}`, res.lines);
}
const customOrder = { service: 'install_only', items: [paint({ hangBottomFt: bottomFor(18) })] };
const custom = applyCustomerQuoteGates(customOrder, quote(customOrder));
ok(custom.hangTooHigh && custom.customQuote && custom.total == null && custom.quoteNote === COPY.HANG_HEIGHT_NOTE, 'high wall top 18 ft is a custom quote with no price', { total: custom.total, note: custom.quoteNote, lines: custom.lines });

const stair = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(11) });
ok(line(stair, /Install height 10 to 12 ft/) && line(stair, /Install height 10 to 12 ft/).amount === 200 && !line(stair, /Stairwell install/) && stair.total === 295, 'stairwell at an 11 ft top charges only the $200 height line', stair.lines);

const mantel = q({ hangWhere: 'mantel', hangBottomFt: bottomFor(9) });
ok(line(mantel, /Install above a mantel/) && line(mantel, /Install above a mantel/).amount === 100 && !line(mantel, /Install height/) && mantel.total === 195, 'mantel under 10 ft is $100', mantel.lines);
const mantelOver = quote({ service: 'install_only', items: [paint({ hangWhere: 'mantel', hangBottomFt: bottomFor(5), w: 80, h: 40 })] });
ok(line(mantelOver, /Install above a mantel/) && line(mantelOver, /Install above a mantel/).amount === 100, 'mantel on an 80 in piece is still the $100 location charge', mantelOver.lines);
const stairLow = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(5) });
ok(line(stairLow, /Stairwell install/) && line(stairLow, /Stairwell install/).amount === 150 && stairLow.total === 245, 'stairwell under 10 ft stays $150', stairLow.lines);
const frameLarge = quote({ service: 'install_only', items: [{ qty: 1, type: 'painting', framed: 'yes', frameType: 'large', w: 60, h: 40, d: 2, value: 1000, description: 'Canvas', hardware: 'wire', hangHeight: 'standard', hangWhere: '' }] });
ok(line(frameLarge, /Painting installation/) && line(frameLarge, /Painting installation/).amount === 85 && line(frameLarge, /Framed installation surcharge \(added\): \+\$125/) && line(frameLarge, /Framed installation surcharge \(added\): \+\$125/).amount === 125 && frameLarge.total === 220, '60x40 large-frame install-only is $85 + $125 + $10', frameLarge.lines);

const standardHigh = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 14 - 2.5 })] });
ok(line(standardHigh, /Install height 14 to 16 ft/) && line(standardHigh, /Install height 14 to 16 ft/).amount === 500 && standardHigh.total === 595, 'standard with a 14 ft top charges $500', standardHigh.lines);
const standardLow = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 9 - 2.5 })] });
ok(!line(standardLow, /Install height/) && standardLow.total === 95, 'standard with a 9 ft top stays $95', standardLow.lines);
const standard = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: '' })] });
ok(!line(standard, /Install height/) && standard.total === 95, 'standard with no height stays $95', standard.lines);

// Standard location + entered height: greater of height tier and the $0 location charge.
// 40×30 piece, $1,000 declared value, $85 install + $10 protection. Top = hangBottomFt + 30/12.
const standardTops = [
  [9.9, 95, null],
  [10, 295, 200],
  [11, 295, 200],
  [12, 445, 350],
  [14, 595, 500],
  [16, 745, 650],
  [18, null, 'custom'],
];
const deliveryBase = 200; // first painting delivery
for (const service of ['install_only', 'delivery_install']) {
  for (const [top, installTotal, fee] of standardTops) {
    const items = [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: bottomFor(top) })];
    const order = { service, items };
    const raw = quote(order);
    const res = applyCustomerQuoteGates(order, quote(order));
    const height = line(raw, /Install height/);
    if (fee === 'custom') {
      ok(res.hangTooHigh && res.customQuote && res.total == null && res.payable === false, `${service} standard top ${top} ft is a custom quote`, { total: res.total, payable: res.payable, lines: res.lines });
    } else if (fee == null) {
      ok(!height && raw.total === installTotal + (service === 'delivery_install' ? deliveryBase : 0), `${service} standard top ${top} ft stays the location-only total`, raw.lines);
    } else {
      const expect = installTotal + (service === 'delivery_install' ? deliveryBase : 0);
      ok(height && height.amount === fee && raw.total === expect && res.payable !== false, `${service} standard top ${top} ft charges $${fee}`, { total: raw.total, lines: raw.lines, payable: res.payable });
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
  const multiExpect = (service === 'delivery_install' ? 300 + 160 : 160) + 500 + 20;
  ok(multiHeight && multiHeight.amount === 500 && multi.total === multiExpect, `${service} multi-item standard 14 ft charges the height line on piece 1`, { total: multi.total, lines: multi.lines });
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
  [/Install height 10 to 12 ft/, 200],
  [/Declared Value Protection/, 10],
];
for (const [re, amount] of need) ok(line(combo, re) && line(combo, re).amount === amount, `combo has ${re} $${amount}`, combo.lines);
ok(!line(combo, /High-wall install/) && combo.total === 820, 'combo install-only at an 11 ft top is $820', { total: combo.total, lines: combo.lines });

const PAL = require('../lib/palomas');
const pal = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', hangBottomFt: 11 - 2.5 }],
});
ok(pal && !pal.special && (pal.lines || []).some((l) => /Install height 10 to 12 ft/.test(l.label) && l.amount === 200) && !(pal.lines || []).some((l) => /High-wall install/.test(l.label)), 'Paloma high wall at an 11 ft top uses the $200 height line', pal && pal.lines);
const palStandard = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'standard', hangWhere: '', hangBottomFt: 11.5 }],
});
ok(palStandard && !palStandard.special && (palStandard.lines || []).some((l) => /Install height 14 to 16 ft/.test(l.label) && l.amount === 500), 'Paloma standard with a 14 ft top charges $500', palStandard && palStandard.lines);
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
