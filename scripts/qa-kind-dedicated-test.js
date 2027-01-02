#!/usr/bin/env node
/**
 * Furniture/décor kind matching and off-week dedicated-trip prices.
 *   node scripts/qa-kind-dedicated-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
if (!process.env.SHEET_DAYS_FIXTURE) process.env.SHEET_DAYS_FIXTURE = 'catalog';

const { quote, canonicalFurnitureKind } = require('../lib/pricing');
const { applyCustomerQuoteGates } = require('../lib/quote-validate');
const Pal = require('../lib/palomas');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.006;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sf = { street: '341 Sutter St', city: 'San Francisco', state: 'CA', zip: '94108', stairKind: 'none', contactName: 'Pat', contactPhone: '415-555-0100', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes' };
const sf2 = { street: '2324 Vallejo St', city: 'San Francisco', state: 'CA', zip: '94123', stairKind: 'none', contactName: 'Pat', contactPhone: '415-555-0100', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes' };
const irvine = { street: '100 Spectrum Center Dr', city: 'Irvine', state: 'CA', zip: '92618', stairKind: 'none' };
const la = { street: '5905 Wilshire Blvd', city: 'Los Angeles', state: 'CA', zip: '90036', stairKind: 'none' };
const sj = { street: '100 W San Fernando St', city: 'San Jose', state: 'CA', zip: '95113', stairKind: 'none' };
const oak = { street: '1 Frank H Ogawa Plaza', city: 'Oakland', state: 'CA', zip: '94612', stairKind: 'none' };
const sofa = (kind, extra = {}) => ({ qty: 1, type: 'furniture', furnitureKind: kind, sizeClass: 'medium', w: 60, h: 34, d: 34, value: 2000, description: 'Sofa', ...extra });
const lamp = (kind) => ({ qty: 1, type: 'decor', furnitureKind: kind, sizeClass: 'medium', w: 20, h: 20, d: 12, value: 800, description: 'Lamp' });
const paint = (w, h, extra = {}) => ({ qty: 1, type: 'painting', framed: 'yes', w, h, d: 2, value: 2000, description: 'Canvas', ...extra });
const gated = (order) => applyCustomerQuoteGates(order, quote(order));
const serviceLines = (q) => (q.lines || []).filter((l) => l && Number(l.amount) > 0 && l.kind !== 'protection' && l.kind !== 'discount');

console.log('\n[1] Canonical furniture and décor kinds');
{
  ok(canonicalFurnitureKind('sofa') === 'Sofa' && canonicalFurnitureKind('SOFA') === 'Sofa' && canonicalFurnitureKind('  Sofa  ') === 'Sofa', 'sofa / SOFA / padded Sofa canonicalize to Sofa');
  ok(canonicalFurnitureKind('floor lamp') === 'Floor Lamp' && canonicalFurnitureKind('FLOOR  LAMP') === 'Floor Lamp', 'floor lamp variants canonicalize to Floor Lamp');
  ok(canonicalFurnitureKind('Unknown Chair') === '' && canonicalFurnitureKind('') === '' && canonicalFurnitureKind(null) === '', 'unknown or missing kinds do not canonicalize');
}

console.log('\n[2] Case and whitespace variants price like the canonical kind');
{
  const base = { service: 'pickup_delivery', pickup: sf, dropoff: sf2, schedule: { date: '2027-01-13', deliveryDate: '2027-01-13' } };
  const canon = gated({ ...base, items: [sofa('Sofa')] });
  ok(canon.total === 470 && canon.payable === true && serviceLines(canon).length, 'canonical Sofa medium with $2,000 value is $375 payable', { total: canon.total, payable: canon.payable, lines: canon.lines });
  for (const kind of ['sofa', 'SOFA', '  Sofa  ', 'sOfA']) {
    const q = gated({ ...base, items: [sofa(kind)] });
    ok(near(q.total, canon.total) && q.payable === true && serviceLines(q).some((l) => /Sofa/.test(l.label)), `${JSON.stringify(kind)} prices exactly like Sofa`, { total: q.total, payable: q.payable, lines: q.lines });
  }
  const lampCanon = gated({ ...base, items: [lamp('Floor Lamp')] });
  const lampLower = gated({ ...base, items: [lamp('floor lamp')] });
  ok(lampCanon.total === 258 && near(lampLower.total, lampCanon.total) && lampLower.payable === true, 'floor lamp prices exactly like Floor Lamp ($258)', { canon: lampCanon.total, lower: lampLower.total, lines: lampLower.lines });
}

console.log('\n[3] Unknown or missing kinds are a non-payable custom quote');
{
  const base = { service: 'pickup_delivery', pickup: sf, dropoff: sf2, schedule: { date: '2027-01-13', deliveryDate: '2027-01-13' } };
  for (const item of [sofa('Unknown Chair'), sofa(''), { ...sofa('Sofa'), furnitureKind: undefined }, lamp('mystery vase')]) {
    const q = gated({ ...base, items: [item] });
    ok(q.paymentPlan === 'quote' && q.payable === false && q.customQuote && !(q.dueNow > 0) && q.priceLabel === 'Custom quote', `${item.type} kind ${JSON.stringify(item.furnitureKind)} is a non-payable custom quote`, { plan: q.paymentPlan, payable: q.payable, total: q.total, due: q.dueNow, label: q.priceLabel, note: q.quoteNote });
    ok(!(q.payable && onlyProtection(q)), 'unknown kind is never payable with only Declared Value Protection', q);
  }
}

function onlyProtection(q) {
  const lines = q.lines || [];
  return lines.some((l) => l.kind === 'protection' && l.amount > 0) && !lines.some((l) => Number(l.amount) > 0 && l.kind !== 'protection' && l.kind !== 'discount');
}

console.log('\n[4] Paloma\'s uses the same kind matching');
{
  const palBody = (kind) => ({
    items: [{ name: kind, kind, size: 'medium', qty: 1, value: 2000 }],
    pickupLocation: 'salinas', access: { mode: 'ground' },
    delivery: { name: 'Test', phone: '8315550100', email: 'a@b.com', street: '1 Ocean', city: 'Carmel', state: 'CA', zip: '93921' },
  });
  const a = Pal.partnerQuote(palBody('Sofa'));
  const b = Pal.partnerQuote(palBody('sofa'));
  ok(a && b && !a.special && !b.special && near(a.total || a.partnerTotal || a.dueNow, b.total || b.partnerTotal || b.dueNow), 'Paloma\'s sofa and Sofa quotes match', { a: a && { total: a.total, partner: a.partnerTotal, due: a.dueNow, special: a.special }, b: b && { total: b.total, partner: b.partnerTotal, due: b.dueNow, special: b.special } });
  const unknown = Pal.partnerQuote(palBody('Unknown Chair'));
  ok(unknown && unknown.special, 'Paloma\'s unknown kind is a custom quote, not a payable furniture price', unknown && { special: unknown.special, total: unknown.total });
}

console.log('\n[5] Off-week dedicated trips keep the dedicated price and stay quote-only');
{
  const ded = (extra) => ({ service: 'pickup_delivery', dedicated: true, dedicatedPickup: true, dedicatedDelivery: true, ...extra });
  const cases = [
    ['SF dedicated Jan 5', ded({ items: [paint(43, 55, { value: '' })], pickup: sf, dropoff: sf2, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' } })],
    ['SF dedicated Jan 5 with $5,000', ded({ items: [paint(43, 55, { value: 5000, frameType: 'medium' })], pickup: sf, dropoff: sf2, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' } })],
    ['Irvine dedicated Jan 12', ded({ items: [paint(30, 40, { value: '' })], pickup: irvine, dropoff: la, schedule: { date: '2027-01-12', deliveryDate: '2027-01-12' } })],
    ['San Jose dedicated Jan 7', ded({ items: [paint(30, 40, { value: '' })], pickup: sj, dropoff: oak, schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' } })],
  ];
  for (const [name, order] of cases) {
    const raw = quote(order);
    const q = applyCustomerQuoteGates(order, quote(order));
    const routeOnly = quote({ ...order, dedicated: false, dedicatedPickup: false, dedicatedDelivery: false });
    ok(raw.total > 0 && raw.dedicated && raw.dedicated.sides.length, `${name} engine still prices the dedicated trip`, { total: raw.total, dedicated: raw.dedicated });
    ok(q.total === raw.total && q.regularTotal === raw.regularTotal && q.total > routeOnly.total, `${name} customer quote keeps route + dedicated price ($${q.total}), not $0`, { gated: q.total, raw: raw.total, route: routeOnly.total });
    ok(q.paymentPlan === 'quote' && q.payable === false && q.dueNow === 0 && !q.routePriceSuppressed && q.priceLabel !== 'Custom quote', `${name} stays quote-only with the price shown`, { plan: q.paymentPlan, payable: q.payable, suppressed: q.routePriceSuppressed, label: q.priceLabel, total: q.total });
    ok(/dedicated trip/i.test(q.quoteNote || ''), `${name} explains the dedicated-trip quote`, q.quoteNote);
  }

  const routeOff = applyCustomerQuoteGates(
    { service: 'pickup_delivery', items: [paint(43, 55, { value: '' })], pickup: sf, dropoff: sf2, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' } },
    quote({ service: 'pickup_delivery', items: [paint(43, 55, { value: '' })], pickup: sf, dropoff: sf2, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' } }),
  );
  ok(routeOff.offRoute && routeOff.total == null && routeOff.routePriceSuppressed && routeOff.customQuote, 'non-dedicated SF on Jan 5 still hides the regular-route price', { total: routeOff.total, suppressed: routeOff.routePriceSuppressed });

  const onWeek = applyCustomerQuoteGates(
    ded({ items: [paint(43, 55, { value: '' })], pickup: sf, dropoff: sf2, schedule: { date: '2027-01-12', deliveryDate: '2027-01-12' } }),
    quote(ded({ items: [paint(43, 55, { value: '' })], pickup: sf, dropoff: sf2, schedule: { date: '2027-01-12', deliveryDate: '2027-01-12' } })),
  );
  ok(onWeek.total > 200 && !onWeek.routePriceSuppressed, 'dedicated SF on its NorCal week still shows the dedicated price', { total: onWeek.total });
}

const PORT = 5200 + Math.floor(Math.random() * 80);
const BASE = `http://127.0.0.1:${PORT}`;
const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-kind-ded-'));

(async () => {
  const env = {
    ...process.env, PORT: String(PORT), STORAGE_DIR: STORAGE, TEST_MODE: '1', NODE_ENV: 'test',
    BASE_URL: BASE, SKIP_GEOCODE: '1', SHEET_DAYS_FIXTURE: 'catalog', DAILY_JOB_CAP: '500',
  };
  delete env.STRIPE_SECRET_KEY; delete env.LIVE_PAYMENTS; delete env.ADMIN_KEY;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  const post = async (p, b) => {
    const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, j };
  };
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }

    console.log('\n[6] POST /api/quote covers kind matching, dedicated prices, and checkout quotes');
    const sofaBody = (kind) => ({
      service: 'pickup_delivery', pickup: sf, dropoff: sf2,
      items: [sofa(kind)], schedule: { date: '2027-01-13', deliveryDate: '2027-01-13' },
    });
    const sofaCanon = await post('/api/quote', sofaBody('Sofa'));
    const sofaLower = await post('/api/quote', sofaBody('sofa'));
    ok(sofaCanon.status === 200 && sofaCanon.j.total === 470 && sofaCanon.j.payable === true, 'API Sofa is $375 payable', sofaCanon.j && { total: sofaCanon.j.total, payable: sofaCanon.j.payable });
    ok(sofaLower.status === 200 && sofaLower.j.total === 470 && sofaLower.j.payable === true, 'API sofa is $375 payable, not Declared Value Protection only', sofaLower.j && { total: sofaLower.j.total, payable: sofaLower.j.payable, lines: sofaLower.j.lines });
    const unknown = await post('/api/quote', sofaBody('Unknown Chair'));
    ok(unknown.status === 200 && unknown.j.paymentPlan === 'quote' && unknown.j.payable === false && unknown.j.customQuote && unknown.j.priceLabel === 'Custom quote', 'API Unknown Chair is a non-payable custom quote', unknown.j && { plan: unknown.j.paymentPlan, payable: unknown.j.payable, total: unknown.j.total, label: unknown.j.priceLabel });
    const missing = await post('/api/quote', { ...sofaBody('Sofa'), items: [{ qty: 1, type: 'furniture', sizeClass: 'medium', w: 60, h: 34, d: 34, value: 2000, description: 'Chair' }] });
    ok(missing.status === 200 && missing.j.payable === false && missing.j.paymentPlan === 'quote', 'API missing furniture kind is a non-payable custom quote', missing.j && { plan: missing.j.paymentPlan, payable: missing.j.payable, total: missing.j.total });

    const dedJan5 = await post('/api/quote', {
      service: 'pickup_delivery', dedicated: true, dedicatedPickup: true, dedicatedDelivery: true,
      items: [{ type: 'painting', w: 43, h: 55, d: 2, value: 5000, qty: 1, framed: 'yes', frameType: 'medium' }],
      pickup: sf, dropoff: sf2, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' },
    });
    ok(dedJan5.status === 200 && dedJan5.j.total > 0 && !dedJan5.j.routePriceSuppressed && dedJan5.j.paymentPlan === 'quote' && dedJan5.j.payable === false, 'API dedicated SF Jan 5 shows a dedicated price and stays quote-only', dedJan5.j && { total: dedJan5.j.total, plan: dedJan5.j.paymentPlan, suppressed: dedJan5.j.routePriceSuppressed, payable: dedJan5.j.payable });
    const routeJan5 = await post('/api/quote', {
      service: 'pickup_delivery',
      items: [{ type: 'painting', w: 43, h: 55, d: 2, value: '', qty: 1, framed: 'yes' }],
      pickup: sf, dropoff: sf2, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' },
    });
    ok(routeJan5.status === 200 && routeJan5.j.total == null && routeJan5.j.routePriceSuppressed, 'API non-dedicated SF Jan 5 still suppresses the route price', routeJan5.j && { total: routeJan5.j.total, suppressed: routeJan5.j.routePriceSuppressed });

    console.log('\n[7] Order creation cannot check out a Declared Value Protection-only total');
    const orderBody = (kind) => ({
      service: 'pickup_delivery', payer: 'me',
      contact: { name: 'Kind Test', email: 'kind-test@example.com', phone: '415-555-0100', clientType: 'Collector' },
      pickup: sf, dropoff: sf2,
      items: [sofa(kind)],
      schedule: { date: '2027-01-13', deliveryDate: '2027-01-13', timePref: 'none', deliveryTimePref: 'none' },
      quoteOnly: true,
    });
    const createdLower = await post('/api/orders', orderBody('sofa'));
    ok(createdLower.status === 200 && createdLower.j.quote && createdLower.j.quote.total === 470, 'checkout with furnitureKind sofa stores the $375 Sofa price', createdLower.j && createdLower.j.quote && { total: createdLower.j.quote.total, plan: createdLower.j.quote.paymentPlan });
    const createdUnknown = await post('/api/orders', { ...orderBody('Unknown Chair'), contact: { name: 'Kind Test', email: 'kind-unknown@example.com', phone: '415-555-0100', clientType: 'Collector' } });
    const uq = createdUnknown.j && createdUnknown.j.quote;
    ok(createdUnknown.status === 200 && uq && uq.paymentPlan === 'quote' && uq.payable === false && !(uq.dueNow > 0), 'checkout with Unknown Chair stays a non-payable custom quote', uq && { plan: uq.paymentPlan, payable: uq.payable, total: uq.total, due: uq.dueNow });
    if (createdUnknown.j && createdUnknown.j.id) {
      const pay = await post(`/api/orders/${createdUnknown.j.id}/pay`, {});
      ok(pay.status === 400, 'Unknown Chair order cannot start payment', pay);
    } else {
      ok(false, 'Unknown Chair order was created so payment can be refused', createdUnknown);
    }
  } catch (e) {
    ok(false, 'suite crashed: ' + e.message);
  } finally {
    child.kill();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
