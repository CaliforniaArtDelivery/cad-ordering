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

const expectHigh = [[9.9, 125], [10, 200], [11.9, 200], [12, 350], [14, 500], [16, 650]];
for (const [top, fee] of expectHigh) {
  const res = q({ hangBottomFt: bottomFor(top) });
  const height = line(res, /Install height/);
  const loc = line(res, /High-wall install/);
  if (fee === 125) ok(!height && loc && loc.amount === 125 && res.total === 210, `high wall top ${top} ft keeps the $125 location charge`, res.lines);
  else ok(height && height.amount === fee && height.label === `Install height ${fee === 200 ? '10 to 12' : fee === 350 ? '12 to 14' : fee === 500 ? '14 to 16' : '16 to 18'} ft — Piece 1` && !loc && res.total === 75 + fee + 10, `high wall top ${top} ft charges $${fee}`, res.lines);
}
const customOrder = { service: 'install_only', items: [paint({ hangBottomFt: bottomFor(18) })] };
const custom = applyCustomerQuoteGates(customOrder, quote(customOrder));
ok(custom.hangTooHigh && custom.customQuote && custom.total == null && custom.quoteNote === COPY.HANG_HEIGHT_NOTE, 'high wall top 18 ft is a custom quote with no price', { total: custom.total, note: custom.quoteNote, lines: custom.lines });

const stair = q({ hangWhere: 'stairwell', hangBottomFt: bottomFor(11) });
ok(line(stair, /Install height 10 to 12 ft/) && line(stair, /Install height 10 to 12 ft/).amount === 200 && !line(stair, /Stairwell install/) && stair.total === 285, 'stairwell at an 11 ft top charges only the $200 height line', stair.lines);

const mantel = q({ hangWhere: 'mantel', hangBottomFt: bottomFor(9) });
ok(line(mantel, /Install above a mantel/) && line(mantel, /Install above a mantel/).amount === 50 && !line(mantel, /Install height/) && mantel.total === 135, 'mantel under 10 ft stays $50', mantel.lines);

const standardHigh = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 14 - 2.5 })] });
ok(line(standardHigh, /Install height 14 to 16 ft/) && line(standardHigh, /Install height 14 to 16 ft/).amount === 500 && standardHigh.total === 585, 'standard with a 14 ft top charges $500', standardHigh.lines);
const standardLow = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: 9 - 2.5 })] });
ok(!line(standardLow, /Install height/) && standardLow.total === 85, 'standard with a 9 ft top stays $85', standardLow.lines);
const standard = quote({ service: 'install_only', items: [paint({ hangHeight: 'standard', hangWhere: '', hangBottomFt: '' })] });
ok(!line(standard, /Install height/) && standard.total === 85, 'standard with no height stays $85', standard.lines);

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
  [/Painting installation/, 75],
  [/Oversize painting \(72"\+\) install/, 200],
  [/Heavy piece installation surcharge \(added, 100 to 150 lb\)/, 150],
  [/Framed installation surcharge \(added\): \+\$175/, 175],
  [/Install height 10 to 12 ft/, 200],
  [/Declared Value Protection/, 10],
];
for (const [re, amount] of need) ok(line(combo, re) && line(combo, re).amount === amount, `combo has ${re} $${amount}`, combo.lines);
ok(!line(combo, /High-wall install/) && combo.total === 810, 'combo install-only at an 11 ft top is $810', { total: combo.total, lines: combo.lines });

const PAL = require('../lib/palomas');
const pal = PAL.partnerQuote({
  service: 'delivery_install', pickup: 'carmel',
  delivery: { name: 'TEST-height-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
  items: [{ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 40, h: 30, d: 2, value: 1000, hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', hangBottomFt: 11 - 2.5 }],
});
ok(pal && !pal.special && (pal.lines || []).some((l) => /Install height 10 to 12 ft/.test(l.label) && l.amount === 200) && !(pal.lines || []).some((l) => /High-wall install/.test(l.label)), 'Paloma high wall at an 11 ft top uses the $200 height line', pal && pal.lines);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all install height checks passed');
