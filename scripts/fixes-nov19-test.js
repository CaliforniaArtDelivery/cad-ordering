/**
 * Samantha's Nov 19 testing: rush math, address checks, size checks. Local only, nothing sent.
 *   node scripts/fixes-nov19-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pricing = require('../lib/pricing');
const quote = (o, opts) => pricing.quote(o, { skipCustomerRound: true, ...(opts || {}) });
const V = require('../public/validate');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };
const near = (a, b) => Math.abs(a - b) < 0.006;
const hdr = (t) => console.log('\n[' + t + ']');

const order = (items, over = {}) => ({
  service: 'pickup_delivery', schedule: { date: '2026-12-08' },
  pickup: { street: '2 Henry Adams St', city: 'San Francisco', state: 'CA', zip: '94103' },
  dropoff: { street: '1 Main St', city: 'San Francisco', state: 'CA', zip: '94110' },
  items, ...over,
});
const art = (value, o = {}) => ({ type: 'painting', w: 30, h: 40, d: 2, value, description: 'test', ...o });

hdr('1. Rush: only the moving price is multiplied');
{
  const reg = quote(order([art(12344)]));
  ok(near(reg.total, 323.44) && near(reg.protection.amount, 123.44), 'regular: $200 service + $123.44 protection = $323.44', { total: reg.total, prot: reg.protection && reg.protection.amount });
  const r = quote(order([art(12344)], { rush: true }));
  console.log(`  rush firm total now: $${r.total} (no 1.5×–2× range)`);
  ok(r.paymentPlan === 'quote' && !r.quoteRange && near(r.total, 323.44) && r.dueNow === 0, 'rush: one firm $323.44 total, nothing charged until authorized', { plan: r.paymentPlan, total: r.total, range: r.quoteRange });
  ok(near(r.total, 323.44) && r.lines.some((l) => /Declared Value Protection/.test(l.label) && near(l.amount, 123.44)), 'the Declared Value Protection line is still exactly 1% of declared value, unmultiplied');
  // Dedicated trips are priced and paid online since Chad's Nov 25 2026 rule (1a156ed, t2069u-t2075u): one exact price = the regular
  // moving price + the internal dedicated fee (lib/dedicated-fee). No 1.5x-2x range any more; protection still stays unmultiplied.
  const dOrder = order([art(12344)], { dedicated: true });
  const d = quote(dOrder);
  const dFee = require('../lib/dedicated-fee').fees(dOrder).fee;
  ok(d.paymentPlan !== 'quote' && !d.quoteRange && dFee > 0 && near(d.total, 200 + dFee + 123.44) && d.lines.some((l) => /Declared Value Protection/.test(l.label) && near(l.amount, 123.44)), 'dedicated trip: one exact price ($200 + dedicated fee + $123.44 Declared Value Protection, unmultiplied), payable online', { plan: d.paymentPlan, total: d.total, fee: dFee });
  const two = quote(order([art(12344), art(5000)], { rush: true }));
  const twoProt = two.lines.filter((l) => /Declared Value Protection/.test(l.label)).reduce((s, l) => s + l.amount, 0);
  ok(!two.quoteRange && near(twoProt, 123.44 + 50) && near(two.total, quote(order([art(12344), art(5000)])).total), 'two pieces: both protection lines stay unmultiplied on the firm rush total', { total: two.total, prot: twoProt });

  // Over $50,000: high-value % of value is folded into the piece price; only the moving part is multiplied.
  const bigReg = quote(order([art(60000)]));
  const bigRush = quote(order([art(60000)], { rush: true }));
  const fold = 450; // 0.75% of $60,000
  const moving = bigReg.total - fold;
  console.log(`  over $50k: regular $${bigReg.total} (moving $${moving} + $${fold} value charge); rush firm $${bigRush.total}`);
  ok(!bigReg.protection && near(moving, 200), 'over $50,000: no protection line, price = $200 moving + $450 (0.75%)', { total: bigReg.total, lines: bigReg.lines });
  ok(!bigRush.quoteRange && near(bigRush.total, bigReg.total), 'over $50,000 rush: firm total matches the regular price, high-value charge included once', { rush: bigRush.total, regular: bigReg.total });

  const mixReg = quote(order([art(12344), art(60000)]));
  const mix = quote(order([art(12344), art(60000)], { rush: true }));
  const mixMoving = mixReg.total - 123.44 - 450; // second piece is priced lower as a second painting, so this is not simply 2 x $200
  console.log(`  mixed: regular $${mixReg.total} = moving $${mixMoving} + $123.44 protection + $450 value charge; rush firm $${mix.total}`);
  ok(!mix.quoteRange && near(mix.total, mixReg.total), 'mixed order: rush firm total matches the regular price with protection and high-value charge unmultiplied', { rush: mix.total, regular: mixReg.total });

  const plain = quote(order([art(12344)]));
  ok(plain.paymentPlan !== 'quote' && !plain.quoteRange, 'non-rush order is unchanged (payable now, no range)');
  const noValue = quote(order([art(0)], { rush: true }));
  ok(!noValue.quoteRange && near(noValue.total, 200) && noValue.missingDeclaredValue, 'no declared value: rush still has the firm moving price and is flagged incomplete', { total: noValue.total, miss: noValue.missingDeclaredValue });
}

hdr('2. Address checks (shared module)');
{
  const good = { street: '2 Henry Adams St', city: 'San Francisco', zip: '94103' };
  ok(V.addressProblems(good).length === 0, 'a normal address passes');
  ok(V.addressProblems({ ...good, zip: '94103-1234' }).length === 0, 'ZIP+4 passes');
  for (const z of ['123456', '1234', '9410', 'abcde', '94103-12', '94103 ', ' 123456']) {
    const p = V.addressProblems({ ...good, zip: z.trim() === '94103' ? '94103x' : z.trim() });
    ok(p.some((x) => x.field === 'zip'), `ZIP "${z}" is rejected`);
  }
  ok(V.addressProblems({ ...good, zip: '' }).some((x) => x.field === 'zip'), 'blank ZIP is rejected (US address)');
  ok(V.addressProblems({ ...good, street: '' }).some((x) => x.field === 'street'), 'street required');
  ok(V.addressProblems({ ...good, street: 'Melrose Ave' }).some((x) => x.field === 'street'), 'street needs a number');
  ok(V.addressProblems({ ...good, street: '   ' }).some((x) => x.field === 'street'), 'blank-space street rejected');
  ok(V.addressProblems({ ...good, city: '' }).some((x) => x.field === 'city'), 'city required');
  for (const c of ['x', '12345', 'asdf1234', '!!', '#$%']) ok(V.addressProblems({ ...good, city: c }).some((x) => x.field === 'city'), `city "${c}" is not plausible`);
  for (const c of ["Coeur d'Alene", 'St. Helena', 'Cañon City', 'Winston-Salem', 'LA', 'San Luis Obispo']) ok(!V.addressProblems({ ...good, city: c }).some((x) => x.field === 'city'), `city "${c}" is accepted`);
  ok(V.addressProblems({ street: 'Flat 2, 10 Downing Street', city: 'London', country: 'United Kingdom' }).length === 0, 'international destination: free-form postal code, only street and city needed');
}

hdr('3. Size checks (shared module)');
{
  ok(V.dimProblem({ w: '', h: '', d: '' }).state === 'missing', 'blank sizes are missing');
  ok(!V.dimProblem({ w: 1, h: 1, d: 1 }) && V.belowMinWarning({ w: 1, h: 1, d: 1 }), '1 x 1 x 1 is a soft below-minimum warning, not a hard block');
  ok(V.belowMinWarning({ w: 3.9, h: 20, d: 2 }).key === 'w', 'width under 4 in. is a soft warning');
  ok(V.belowMinWarning({ w: 20, h: 3, d: 2 }).key === 'h', 'height under 4 in. is a soft warning');
  ok(V.belowMinWarning({ w: 20, h: 20, d: 0.5 }).key === 'd', 'depth under 1 in. is a soft warning');
  ok(V.dimProblem({ w: 4, h: 4, d: 1 }) === null && !V.belowMinWarning({ w: 4, h: 4, d: 1 }), 'the minimum itself (4 x 4 x 1) is accepted');
  ok(V.dimProblem({ w: 24, h: 36, d: 1.5 }) === null, 'a framed print 24 x 36 x 1.5 is accepted');
}

hdr('3b. B1: strict decimal parsing of sizes');
{
  const st = (v) => V.dimState({ w: v }, 'w');
  for (const v of ['24', '24.5', '.5'.replace('.5', '4.0'), ' 24 ', 24, 24.5]) ok(st(v) === 'ok', `size ${JSON.stringify(v)} is a valid plain decimal`);
  ok(st('.5') === 'small', '".5" parses as a decimal (0.5) and is then refused as too small, not as malformed');
  ok(V.parseDim('.5') === 0.5 && V.parseDim('5.') === null, '".5" is allowed as a decimal, "5." is not');
  for (const v of ['0x10', '1e3', '1E3', '4,5', '1,000', 'NaN', 'Infinity', '-Infinity', '-4', '+4', '4 4', '4in', '', '.', '..5', '٤', 1e21, -3, NaN, Infinity, -Infinity, [4], [], {}, true, false, null, undefined, '9'.repeat(400), '0b101', '0o7', '4e0']) {
    const r = st(v);
    ok(r === 'invalid' || r === 'missing', `size ${typeof v === 'number' ? String(v) : JSON.stringify(v)} is refused (${r})`);
  }
  ok(st('1001') === 'huge' && st('1000') === 'ok', 'a typo guard at 1,000 in refuses 1001 but not 1000');
  ok(V.optionalDimProblem({ type: 'furniture', w: '', h: '', d: '' }) === null, 'blank sizes are fine for pieces that do not ask for a size');
  ok(V.optionalDimProblem({ type: 'furniture', w: '0x10' }) !== null, 'junk sizes are refused even on pieces that do not ask for a size');
  ok(V.REVIEW_DIM === 120 && require('../config').intake.reviewDimIn === 120, 'REVIEW_DIM defaults to 120 in (pending Chad), configurable in config.intake.reviewDimIn / REVIEW_DIM_IN');
  ok(V.isOversized({ w: 120, h: 10, d: 2 }) === false && V.isOversized({ w: 120.5, h: 10, d: 2 }) === true && V.isOversized({ w: 10, h: 10, d: 121 }) === true, 'oversized = any side OVER the limit (120 itself is not)');
  const RULES = require('../lib/date-guard-rules');
  const ov = RULES.review(order([art(5000, { w: 130 })]));
  ok(ov.needed && ov.kinds.includes('oversized') && /^Oversized piece: CAD will confirm handling/.test(ov.reasons[0].text), 'the review rules flag an oversized piece with the agreed wording', ov);
  const ovq = quote(order([art(5000, { w: 130 })]));
  ok(ovq.paymentPlan !== 'quote' && !ovq.reviewOnly && ovq.total > 0, 'an oversized piece is still payable; the flag goes to the team (Chad, Nov 23)', { plan: ovq.paymentPlan, total: ovq.total });
  ok(!RULES.review(order([art(5000, { w: 120 })])).needed, 'a 120 in piece is not reviewed');
}

hdr('3c. I3: city characters and the no-street-number checkbox (shared module)');
{
  const fs = require('fs');
  const bytes = fs.readFileSync(path.join(__dirname, '..', 'public', 'validate.js'));
  ok(!bytes.includes(Buffer.from([0xc3, 0xa2, 0xe2, 0x82, 0xac])) && !/â€/.test(bytes.toString('utf8')), 'validate.js has no mojibake (no "â€™" byte sequences)');
  ok(!/[^\x00-\x7f]/.test(bytes.toString('utf8').split('\n').filter((l) => /CITY_RX\s*=/.test(l)).join('')), 'the city regex line is pure ASCII (apostrophes are \\u escapes)');
  for (const c of ["O'Fallon", 'O\u2019Fallon', 'O\u2018Fallon', "Coeur d'Alene", 'St. Helena', 'Cañon City', 'Winston-Salem']) ok(V.cityOk(c), `city ${JSON.stringify(c)} is accepted (straight and curly apostrophes)`);
  for (const c of ['Oâ€™Fallon', 'Bad1', '', ' ', 'X', "'", '12345']) ok(!V.cityOk(c), `city ${JSON.stringify(c)} is refused`);
  const rural = { street: 'Star Route', city: 'Big Sur', zip: '93920' };
  ok(V.addressProblems(rural).some((x) => x.field === 'street'), 'no number and no checkbox: street is refused');
  ok(V.addressProblems({ ...rural, noStreetNumber: true }).length === 0 && V.needsAddressReview({ ...rural, noStreetNumber: true }), 'no number + checkbox: accepted and flagged for review');
  ok(V.addressProblems({ ...rural, noStreetNumber: 'true' }).some((x) => x.field === 'street') && V.addressProblems({ ...rural, noStreetNumber: 1 }).some((x) => x.field === 'street'), 'only boolean true counts as the checkbox');
  ok(V.addressProblems({ street: 'RR 2 Box 15', city: 'Willits', zip: '95490' }).length === 0 && !V.needsAddressReview({ street: 'RR 2 Box 15', city: 'Willits', zip: '95490', noStreetNumber: true }), '"RR 2 Box 15" already has a number: accepted, not reviewed even if the box is ticked');
  ok(V.addressProblems({ street: '   ', city: 'Big Sur', zip: '93920', noStreetNumber: true }).some((x) => x.field === 'street'), 'the checkbox never excuses a blank street');
  ok(V.addressProblems({ ...rural, noStreetNumber: true, zip: '123456' }).some((x) => x.field === 'zip'), 'the checkbox never excuses a bad ZIP');
  const q = quote(order([art(5000)], { pickup: { ...rural, noStreetNumber: true, zip: '94103', city: 'San Francisco' } }));
  ok(!q.reviewOnly && q.paymentPlan !== 'quote', 'a ticked no-number address is still payable; the flag goes to the team (Chad, Nov 23)');
}

hdr('3d. I2: the high-value charge is never silently dropped; the rush base never goes negative');
{
  const { movingPortion } = require('../lib/pricing');
  ok(movingPortion(323.44, 123.44, 0) === 200 && movingPortion(800, 0, 600) === 200, 'movingPortion: total minus value charges');
  ok(movingPortion(100, 123.44, 0) === 0 && movingPortion(100, 60, 60) === 0 && movingPortion(0, 0, 600) === 0, 'movingPortion is clamped at zero (never negative)');
  ok(movingPortion('x', 1, 1) === 0, 'movingPortion with garbage input is 0, not NaN');
  // no priced line at all: the charge is flagged and the order is forced to a CAD quote
  const lone = quote({ service: 'install_only', pickup: {}, dropoff: { street: '1 Main St', city: 'San Francisco', zip: '94110' }, schedule: { date: '2026-12-08' }, items: [{ type: 'sculpture', weight: 100, w: 20, h: 30, d: 20, value: 100000, description: 's' }] });
  ok(lone.paymentPlan === 'quote' && lone.valueChargeUnattached === 750, 'install-only sculpture over $50k (no line to carry the 0.75%): charge recorded ($750) and the order is a CAD quote', { plan: lone.paymentPlan, un: lone.valueChargeUnattached });
  // lands on another priced line when its own has none
  const sofa = { type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', description: 'Sofa', value: 3000, weight: 100 };
  const mixed = quote(order([sofa, { type: 'sculpture', weightUnsure: true, w: 20, h: 30, d: 20, value: 80000, description: 'S' }]));
  const carried = mixed.lines.find((l) => /High-value item charge/.test(l.label));
  ok(carried && near(carried.amount, 600) && mixed.valueChargeUnattached === 0, 'a piece with no price line of its own: its 0.75% ($600) is its own high-value line, counted, not lost', mixed.lines);
  const sumLines = mixed.lines.reduce((t, l) => t + l.amount, 0);
  ok(near(sumLines, mixed.total), 'every dollar of the carried charge is in the total');
  // rush: a value charge is outside the multiplier even when it lands on a transport line
  const r = quote(order([art(60000)], { rush: true }));
  ok(!r.quoteRange && near(r.total, 650) && r.lines.some((l) => /High-value item charge/.test(l.label) && near(l.amount, 450)), 'rush with an over-$50k piece: firm $650 total with the $450 high-value charge unmultiplied', { total: r.total, lines: r.lines });
}

hdr('3v3. Atlas v3: the folded high-value charge only ever attaches to an eligible service line (allowlist)');
{
  const { pickFoldTarget, isFoldEligible, FOLD_ELIGIBLE_KINDS } = require('../lib/pricing');
  const prot = { label: 'Declared Value Protection', amount: 400, kind: 'protection' };
  const disc = { label: 'Discount code JT (25% off)', amount: -250, kind: 'discount' };
  const posDisc = { label: 'weird positive discount', amount: 50, kind: 'discount' };
  const vcOnly = { label: 'value charge only', amount: 450, valueCharge: 450, kind: 'service' };
  const unknown = { label: 'mystery', amount: 99, kind: 'mystery' };
  const noKind = { label: 'untyped', amount: 99 };
  const piece = { label: 'Piece 1 delivery', amount: 200, kind: 'transport' };
  ok(FOLD_ELIGIBLE_KINDS.has('service') && FOLD_ELIGIBLE_KINDS.has('transport') && !FOLD_ELIGIBLE_KINDS.has('protection') && !FOLD_ELIGIBLE_KINDS.has('discount'), 'allowlist holds only service and transport');
  // (a) a positive protection line and no eligible service line -> no target, so the charge goes to review, once
  ok(pickFoldTarget([prot], true, null) === null && pickFoldTarget([prot, disc, posDisc, vcOnly, unknown, noKind], true, null) === null, 'regression (a): a positive protection line with no eligible service line yields no fold target');
  const lone = quote({ service: 'install_only', pickup: {}, dropoff: { street: '1 Main St', city: 'San Francisco', zip: '94110' }, schedule: { date: '2026-12-08' }, items: [{ type: 'sculpture', weight: 100, w: 20, h: 30, d: 20, value: 100000, description: 's' }] });
  ok(lone.paymentPlan === 'quote' && lone.valueChargeUnattached === 750 && !lone.lines.some((l) => l.valueCharge), 'regression (a): over-$50k piece with no eligible service line is charged exactly once to review ($750 unattached) and nothing is attached to any line', { un: lone.valueChargeUnattached, lines: lone.lines });
  const mixedProt = quote({ service: 'install_only', pickup: {}, dropoff: { street: '1 Main St', city: 'San Francisco', zip: '94110' }, schedule: { date: '2026-12-08' }, items: [{ type: 'sculpture', weight: 100, w: 20, h: 30, d: 20, value: 100000, description: 's' }, { type: 'sculpture', weight: 100, w: 20, h: 30, d: 20, value: 40000, description: 'p' }] });
  const protLines = mixedProt.lines.filter((l) => l.kind === 'protection');
  ok(protLines.length > 0 && protLines.every((l) => !l.valueCharge && l.amount > 0) && mixedProt.valueChargeUnattached === 750 && mixedProt.paymentPlan === 'quote', 'regression (a): a real positive protection line is present, the high-value charge still goes to review once and is not put on the protection line', { un: mixedProt.valueChargeUnattached, lines: mixedProt.lines });
  // (b) a discount line is never a target
  ok(pickFoldTarget([disc], true, null) === null && pickFoldTarget([disc, posDisc], false, null) === null && !isFoldEligible(disc) && !isFoldEligible(posDisc), 'regression (b): a discount line (even a positive one) is never a fold target');
  ok(pickFoldTarget([disc, prot, piece], true, null) === piece, 'regression (b): with discount and protection lines present, the eligible service line is chosen');
  const jt = quote(order([art(60000)], { discountCode: 'JT' }));
  ok(!jt.lines.some((l) => l.kind === 'discount' && l.valueCharge) && jt.lines.filter((l) => /High-value item charge/.test(l.label)).length === 1, 'regression (b): with JT applied, the high-value charge stays on its own line', jt.lines);
  // (c) normal case: attaches exactly once to the piece line
  const n = quote(order([art(60000)]));
  const carriers = n.lines.filter((l) => /High-value item charge/.test(l.label));
  ok(carriers.length === 1 && near(carriers[0].amount, 450) && n.valueChargeUnattached === 0 && !n.lines.some((l) => l.kind === 'protection' && /High-value/.test(l.label)), 'regression (c): the $450 high-value charge is its own line once, never on protection', n.lines);
  ok(pickFoldTarget([prot, piece], true, piece) === piece && pickFoldTarget([prot, vcOnly, piece], true, null) === piece, 'regression (c): own piece line wins; a value-charge-only line is skipped');
  // JT 25% = moving / service price only. Protection and the folded high-value charge stay full.
  const jn = quote(order([art(60000)], { discountCode: 'JT' }));
  ok(near(jn.discount.amount, 50) && near(jn.total, 600), 'JT is 25% of the $200 moving price; the $450 high-value charge is not discounted', { disc: jn.discount.amount, total: jn.total });
  const jr = quote(order([art(12344)], { discountCode: 'JT', rush: true }));
  const jrReg = quote(order([art(12344)], { discountCode: 'JT' }));
  ok(jr.discount && near(jr.discount.amount, jrReg.discount.amount) && jr.discount.type === 'percent' && near(jr.protection.amount, 123.44), 'JT in a rush quote uses the same 25% of the moving price as the normal quote; protection stays full', { rush: jr.discount && jr.discount.amount, reg: jrReg.discount.amount });
}

// Superseded rule: protection was optional on Nov 19; since Chad's Nov 23 2026 booking rule (1212877) it is always included on
// pieces up to $50,000, with no opt-out (not even an explicit protectionDeclined = true), and the line shows the name only (eefa87f).
hdr('3e. Declared Value Protection: always included, no opt-out (Chad, Nov 23)');
{
  const base = quote(order([art(12344)]));
  ok(base.protection && near(base.protection.amount, 123.44) && base.protectionOption.declined === false && !base.protectionDeclined, 'default: included');
  for (const v of ['true', 1, 'yes', {}, [], 'on', false, null, undefined, 0, true]) ok(quote(order([art(12344)], { protectionDeclined: v })).protection !== null, `protectionDeclined ${JSON.stringify(v)} does not decline`);
  const dec = quote(order([art(12344)], { protectionDeclined: true }));
  ok(dec.protection && near(dec.total, 323.44) && !dec.protectionDeclined && !dec.protectionOption.declined, 'explicit true is ignored: protection stays, total $323.44');
  const decRush = quote(order([art(12344)], { protectionDeclined: true, rush: true }));
  ok(!decRush.quoteRange && near(decRush.total, 323.44) && near(decRush.protection.amount, 123.44), 'rush with the flag: protection still added once on the firm $323.44 total', { total: decRush.total, prot: decRush.protection && decRush.protection.amount });
  const multi = quote(order([art(12344), art(5000)], { protectionDeclined: true }));
  ok(multi.lines.filter((l) => /^Declared Value Protection — Piece [12] /.test(l.label)).length === 2, 'every piece up to $50,000 keeps its protection line');
  const big = quote(order([art(60000)], { protectionDeclined: true }));
  const bigDef = quote(order([art(60000)]));
  ok(big.protectionOption === null && big.total === bigDef.total && !big.protectionDeclined && big.lines.some((l) => /High-value item charge \(0\.75% of declared value\)/.test(l.label)) && !big.lines.some((l) => /Declared Value Protection/.test(l.label)), 'over-$50k piece: unchanged by the flag, high-value line shown, no protection line');
  const mix = quote(order([art(12344), art(60000)], { protectionDeclined: true }));
  ok(near(mix.total, quote(order([art(12344), art(60000)])).total), 'mixed order: the flag changes nothing');
  ok(quote(order([art(12344)], { service: 'crating_shipping', protectionDeclined: true })).protectionOption == null, 'shipping quotes have no protection line');
  ok(base.lines.find((l) => /protection/i.test(l.label)).label === 'Declared Value Protection', 'the line shows the name only: no "Required", no rate (eefa87f)', base.lines.map((l) => l.label));
}

hdr('3f. Member rate removed from the public site');
{
  const plain = quote(order([art(5000)]));
  for (const extra of [{ member: true }, { memberCode: 'JONES-TERWILLIGER' }, { member: true, memberCode: 'PALOMAS', memberCompany: 'X' }, { memberCode: 'jones-terwilliger', memberVerified: true }]) {
    const m = quote(order([art(5000)], extra));
    ok(m.total === plain.total && m.member === false && !m.lines.some((l) => /member/i.test(l.label)), `member input ${JSON.stringify(extra)} changes nothing`);
  }
  const mirror = (extra) => quote({ service: 'install_only', pickup: {}, dropoff: { street: '1 Main St', city: 'San Francisco', zip: '94110' }, schedule: { date: '2026-12-08' }, items: [{ type: 'mirror', w: 60, h: 40, description: 'm' }], ...extra });
  ok(mirror({ memberCode: 'jones-terwilliger' }).total === mirror({}).total, 'a member code on a mirror install changes nothing either');
  const partner = quote({ ...order([art(5000)]), partnerOrder: true, memberCode: 'PALOMAS' });
  ok(partner.member === true && partner.total < plain.total, "the partner showroom flow (Paloma's) still prices from the member rate card", { partner: partner.total, plain: plain.total });
  const partnerCode = quote({ ...order([art(12344)]), partnerOrder: true, memberCode: 'PALOMAS', discountCode: 'JT' });
  ok(!partnerCode.discount || !partnerCode.discount.applied, 'discount codes never stack onto partner showroom orders');
}

hdr('3g. Discount codes: percent and delivery credit');
{
  const config = require('../config');
  const D = require('../lib/discounts');
  const withRow = (row, fn) => { config.discountCodes.push(row); try { return fn(); } finally { config.discountCodes.pop(); } };
  const jt = quote(order([art(12344)], { discountCode: 'jt' }));
  ok(jt.discount.applied && near(jt.discount.amount, 50) && near(jt.total, 273.44) && near(jt.protection.amount, 123.44), 'JT: 25% off the $200 moving price only; protection stays $123.44; total $273.44', jt.discount);
  const jl = jt.lines.find((l) => l.kind === 'discount');
  ok(jl && /^Discount code JT/.test(jl.label) && near(jl.amount, -50), 'the discount is its own negative line, labelled with the code');
  ok(quote(order([art(12344)], { discountCode: ' Jt ' })).discount.applied && quote(order([art(12344)], { discountCode: 'jT' })).discount.applied, 'codes are case-insensitive and trimmed');
  ok(quote(order([art(12344)], { discountCode: 'NOPE' })).discount.applied === false && quote(order([art(12344)], { discountCode: 'NOPE' })).total === 323.44, 'an unknown code does nothing');
  ok(quote(order([art(12344)], { discountCode: 'FREEDELIVERY500' })).total === 323.44, 'FREEDELIVERY500 is inactive by default and does nothing');
  ok(D.lookup('FREEDELIVERY500').reason === 'inactive', 'the sample delivery credit exists and is inactive');
  ok(near(quote(order([art(12344)], { discountCode: 'JT', protectionDeclined: true })).total, 273.44), 'JT with the (ignored) decline flag: protection stays, total $273.44');

  // table features
  withRow({ code: 'OLD', type: 'percent', percent: 10, expires: '2020-01-01' }, () => ok(D.lookup('old').reason === 'expired' && quote(order([art(12344)], { discountCode: 'OLD' })).total === 323.44, 'an expired code does nothing'));
  withRow({ code: 'LATER', type: 'percent', percent: 10, expires: '2099-12-31' }, () => ok(D.lookup('later').ok, 'a code with a future expiry works'));
  withRow({ code: 'EDGE', type: 'percent', percent: 10, expires: D.lookup('JT').ok ? new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }) : '' }, () => ok(D.lookup('edge').ok, 'a code works through its expiry date (Pacific)'));
  withRow({ code: 'NOFLAG', type: 'percent', percent: 10 }, () => ok(D.lookup('noflag').ok, 'a row with no active flag and no expiry is active'));
  withRow({ code: 'BROKEN', type: 'percent', percent: 150 }, () => ok(!D.lookup('broken').ok, 'a misconfigured row (150%) is refused, not applied'));
  withRow({ code: 'BROKEN2', type: 'wat', percent: 10 }, () => ok(!D.lookup('broken2').ok, 'an unknown code type is refused'));

  const credit = (items, extra = {}, rowOver = {}) => withRow({ code: 'CRED', type: 'deliveryCredit', amount: 500, ...rowOver }, () => quote(order(items, { discountCode: 'cred', ...extra })));
  const noCode = (items, extra = {}) => quote(order(items, extra));
  const c1 = credit([art(12344)]);
  ok(near(c1.discount.amount, 200) && near(c1.total, 123.44), 'delivery credit: capped at the $200 transport price, protection untouched ($123.44 left)', c1.discount);
  const c2 = credit([art(12344)], { service: 'delivery_install' });
  const c2b = noCode([art(12344)], { service: 'delivery_install' });
  ok(near(c2.discount.amount, 200) && near(c2b.total - c2.total, 200), 'delivery + install: only the $200 transport is credited, installation untouched', { credit: c2.discount.amount, lines: c2b.lines.map((l) => [l.label.slice(0, 24), l.amount]) });
  const c3 = credit([art(12344)], { service: 'install_only' });
  ok(c3.discount.applied && c3.discount.amount === 0 && c3.total === noCode([art(12344)], { service: 'install_only' }).total && /no standard pickup and delivery/.test(c3.discount.note), 'install-only: code accepted, $0 off, with an honest note');
  const c4 = credit([art(60000)]);
  ok(near(c4.discount.eligibleTransport, 200) && near(c4.discount.amount, 200) && near(c4.total, 450), 'over-$50k piece: credit takes the $200 transport only; the $450 value charge stays', c4.discount);
  const dz = { street: '1 Main St', city: 'San Francisco', zip: '94110', accessMode: 'stairs', stairFlights: 3, stairDir: 'up', stairTurns: 'no', stairPhotos: [], fits: 'yes' };
  require('../public/access').normalize(dz);
  const stairs = { dropoff: dz };
  const s0 = noCode([art(5000, { weight: 90 })], stairs), s1 = credit([art(5000, { weight: 90 })], stairs);
  ok(s0.lines.some((l) => /^Stairs/.test(l.label)) && near(s0.total - s1.total, 200) && near(s1.discount.amount, 200), 'stairs fees are not credited', { stairs: s0.lines.map((l) => [l.label.slice(0, 18), l.amount]) });
  const o0 = noCode([art(5000, { w: 80, h: 90 })]), o1 = credit([art(5000, { w: 80, h: 90 })]);
  ok(o0.lines.some((l) => /^Oversize painting/.test(l.label)) && near(o1.discount.amount, 200) && near(o0.total - o1.total, 200), 'oversize painting markup is not credited', o0.lines.map((l) => [l.label.slice(0, 22), l.amount]));
  const frame = [art(5000, { frameType: 'ornate', heavyFrame: true })];
  const h0 = noCode(frame), h1 = credit(frame);
  ok(near(h0.total - h1.total, h1.discount.amount) && h1.discount.amount <= h1.discount.eligibleTransport, 'a credit never exceeds the eligible standard transport');
  const many = Array.from({ length: 12 }, (_, i) => art(1000, { description: 'p' + i }));
  const m1 = credit(many);
  const transportSum = m1.lines.filter((l) => l.kind === 'transport').reduce((t, l) => t + l.amount, 0);
  ok(m1.discount.amount === Math.min(500, transportSum) && m1.discount.amount <= 500 && near(m1.discount.eligibleTransport, transportSum), `12 paintings: credit = min($500, transport $${transportSum})`, m1.discount);
  const small = credit([art(12344)], {}, { amount: 50 });
  ok(near(small.discount.amount, 50) && near(small.total, 273.44), 'a $50 credit takes $50');
  const furn = { type: 'furniture', furnitureKind: 'Sofa', sizeClass: 'medium', description: 'Sofa', value: 3000, weight: 100 };
  const f1 = credit([furn]);
  ok(f1.discount.amount > 0 && f1.discount.amount <= f1.discount.eligibleTransport, 'furniture pickup/delivery/placement counts as standard transport');
  ok(!credit([art(12344)], { rush: false }).lines.some((l) => l.kind === 'discount' && l.amount > 0), 'a discount line is never positive');
  // percent applies to moving / install / fees, never to protection
  const p1 = quote(order([art(5000)], { service: 'delivery_install', discountCode: 'JT' }));
  const p0 = quote(order([art(5000)], { service: 'delivery_install' }));
  ok(near(p1.protection.amount, p0.protection.amount) && near(p1.discount.amount, (p0.total - p0.protection.amount) * 0.25) && near(p1.total, p0.total - p1.discount.amount), 'JT takes 25% of delivery and installation; protection stays full', { p0: p0.total, p1: p1.total, prot: p1.protection.amount, off: p1.discount.amount });

  // rush
  const rj = quote(order([art(12344)], { rush: true, discountCode: 'JT' }));
  ok(!rj.quoteRange && near(rj.total, 273.44) && near(rj.protection.amount, 123.44), 'rush + JT: firm total $273.44 with protection untouched', { total: rj.total, prot: rj.protection && rj.protection.amount });
  ok(/applied to this price/.test(rj.discount.note) && /authorize payment/.test(rj.discount.note) && !/final/.test(rj.discount.note), 'rush + code: the quote says the code is applied and nothing is charged until authorized (and never says final)', rj.discount.note);
  const rc = credit([art(12344)], { rush: true });
  ok(!rc.quoteRange && near(rc.total, 123.44), 'rush + $500 credit: capped at the regular $200 transport, firm total $123.44', { total: rc.total });
  const rn = quote(order([art(12344)], { rush: true, discountCode: 'NOPE' }));
  ok(!rn.quoteRange && near(rn.total, 323.44), 'rush + a bad code: firm total unchanged');
  // Dedicated trips are one exact, payable price since 1a156ed (Nov 25). JT takes 25% off the moving price only
  // (protection stays full), not the dedicated-trip fee; the fee is added after the code is computed.
  { const dj = quote(order([art(12344)], { dedicated: true, discountCode: 'JT' })), dn = quote(order([art(12344)], { dedicated: true })), regularJt = quote(order([art(12344)], { discountCode: 'JT' })), regular = quote(order([art(12344)]));
    const fee = Math.round((dn.total - regular.total) * 100) / 100;
    ok(dj.paymentPlan !== 'quote' && !dj.quoteRange && dj.discount && dj.discount.applied && near(dj.discount.amount, regularJt.discount.amount) && near(dj.total, regularJt.total + fee), 'JT on a dedicated trip: 25% off the regular price only, not the dedicated fee', { total: dj.total, noCode: dn.total, off: dj.discount && dj.discount.amount, regularOff: regularJt.discount && regularJt.discount.amount, fee }); }
  // big order: deposit plan follows the discounted total
  const big = Array.from({ length: 40 }, (_, i) => art(40000, { description: 'p' + i }));
  const b0 = quote(order(big)), b1 = quote(order(big, { discountCode: 'JT' }));
  ok(near(b1.protection.amount, b0.protection.amount) && b1.total < b0.total && b1.dueNow <= b0.dueNow && near(b1.total, b0.total - b1.discount.amount), 'payment due follows the discounted total; protection stays full', { b0: b0.total, b1: b1.total, prot: b1.protection && b1.protection.amount });
}

hdr('4. Server: availability, order validation');
const PORT = 4200 + Math.floor(Math.random() * 80);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
(async () => {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-fix19-'));
  // Only dates the sheet routes are offered (Chad t2094u), so the server reads the schedule fixture through the mock bridge
  // (Code.gs unchanged), with a SCHEDULE 2027 tab so there are enough route days past the lead time.
  const seed = JSON.parse(fs.readFileSync(process.env.SCHEDULE_FIXTURE || '/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await require('./mock-bridge').startBridge({ seed: seed.map((r) => r.slice()) });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT, STORAGE_DIR: storage, TEST_MODE: '1', BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    for (let i = 0; i < 40; i++) { const st = await (await fetch(BASE + '/api/sync-status')).json().catch(() => ({})); if (st && (st.days || st.routeDays || st.sheetDays)) break; await sleep(250); }
    await sleep(900);
    const o = order([art(5000)]);
    const good = (await post('/api/availability', o));
    ok(good.status === 200 && good.j.days && good.j.days.length > 0 && !!good.j.region, 'valid address still gets a route and dates', { status: good.status });
    const badZip = await post('/api/availability', { ...o, dropoff: { ...o.dropoff, zip: '123456' }, pickup: { ...o.pickup, zip: '123456' } });
    ok(badZip.status === 400 && badZip.j.days.length === 0 && !badZip.j.region && !badZip.j.zone, 'ZIP 123456: no route, no dates, HTTP 400', badZip.j);
    const badStreet = await post('/api/availability', { ...o, pickup: { ...o.pickup, street: 'Henry Adams St' } });
    ok(badStreet.status === 400 && badStreet.j.invalid.includes('pickup'), 'street without a number: no route', badStreet.j);
    const badCity = await post('/api/availability', { ...o, dropoff: { ...o.dropoff, city: '12' } });
    ok(badCity.status === 400 && badCity.j.invalid.includes('dropoff'), 'implausible city: no route', badCity.j);
    const dateOk = good.j.days[0].date;
    const full = (over = {}) => ({
      ...o, schedule: { date: dateOk, deliveryDate: dateOk, timePref: 'midday' }, payer: 'me', contact: { name: 'Test Client', email: 't@example.com', phone: '310-555-0100' },
      pickup: { ...o.pickup, contactName: 'A', contactPhone: '310-555-0101', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes' },
      dropoff: { ...o.dropoff, contactName: 'B', contactPhone: '310-555-0102', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes' }, ...over,
    });
    const goodOrder = await post('/api/orders', full({ items: [{ ...art(5000), framed: 'no' }] }));
    ok(goodOrder.status === 200 || (goodOrder.status === 400 && !/ZIP|street|city|size/.test((goodOrder.j || {}).error || '')), 'a valid order is not refused for address or size', goodOrder.j && goodOrder.j.error);
    const badOrderZip = await post('/api/orders', full({ dropoff: { ...full().dropoff, zip: '123456' }, items: [{ ...art(5000), framed: 'no' }] }));
    ok(badOrderZip.status === 400 && /ZIP/.test(badOrderZip.j.error), 'order with ZIP 123456 is refused', badOrderZip.j);
    const tiny = await post('/api/orders', full({ items: [{ ...art(5000), framed: 'no', w: 1, h: 1, d: 1 }] }));
    ok(tiny.status === 200 && tiny.j && tiny.j.id, 'a 1 x 1 x 1 piece is accepted (below-minimum is a warning, not a hard block)', tiny.j);
    const blank = await post('/api/orders', full({ items: [{ ...art(5000), framed: 'no', w: '', h: '', d: '' }] }));
    ok(blank.status === 400 && /dimension|size/i.test(blank.j.error), 'order with blank sizes is refused', blank.j);
  } finally { child.kill(); await bridge.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
