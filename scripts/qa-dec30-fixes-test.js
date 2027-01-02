#!/usr/bin/env node
/**
 * Dec 30, 2026 QA checker fixes: exact Declared Value Protection, wording, custom-quote UI,
 * /api/quote validation, Eureka / SoCal-week routing, and the secret QA checker path.
 *   node scripts/qa-dec30-fixes-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
if (!process.env.SHEET_DAYS_FIXTURE) process.env.SHEET_DAYS_FIXTURE = 'catalog';
const { quote } = require('../lib/pricing');
const sched = require('../lib/scheduling');
const zones = require('../public/zones');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.006;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const paint = (value, extra = {}) => ({ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value, description: 'Canvas', ...extra });
const stop = (city, zip, street = '1 Main St') => ({ street, city, state: 'CA', zip, contactName: 'Pat', contactPhone: '415-555-0100', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes' });

console.log('\n[1] Declared Value Protection is exact 1% of each piece');
{
  const a = quote({ service: 'pickup_delivery', items: [paint(250)] });
  ok(a.protection && a.protection.amount === 2.5 && a.lines.some((l) => l.kind === 'protection' && l.amount === 2.5) && a.total === 202.5, '$250 → $2.50 Declared Value Protection, total $202.50', { prot: a.protection, total: a.total });
  const b = quote({ service: 'pickup_delivery', items: [paint(749)] });
  ok(b.protection && b.protection.amount === 7.49 && b.total === 207.49, '$749 → $7.49 Declared Value Protection, total $207.49', { prot: b.protection, total: b.total });
  const ten = quote({ service: 'pickup_delivery', items: Array.from({ length: 10 }, (_, i) => paint(40000, { description: 'P' + (i + 1) })) });
  ok(ten.protection && ten.protection.amount === 4000 && ten.protection.pieces.length === 10 && ten.protection.pieces.every((p) => p.amount === 400), 'ten $40,000 pieces: 1% on each, not 1% of the $400,000 order total', ten.protection);
  const at = quote({ service: 'pickup_delivery', items: [paint(50000)] });
  ok(at.protection && at.protection.amount === 500 && at.total === 700, '$50,000 stays on the 1% Declared Value Protection line', { total: at.total, prot: at.protection && at.protection.amount });
  const over = quote({ service: 'pickup_delivery', items: [paint(50001)] });
  ok(!over.protection && over.highValueItems && over.highValueItems[0].perPiece === 375.01 && over.total === 575.01, '$50,001 keeps the unlabeled 0.75% high-value charge per piece', { total: over.total, hv: over.highValueItems });
}

console.log('\n[2] User-facing wording');
{
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const email = fs.readFileSync(path.join(__dirname, '../lib/email.js'), 'utf8');
  const pricing = fs.readFileSync(path.join(__dirname, '../lib/pricing.js'), 'utf8');
  ok(/Declared Value Protection: 1% of this piece's declared value/.test(app), 'value step uses Declared Value Protection in full');
  ok(/Includes Declared Value Protection/.test(app), 'total bar uses Declared Value Protection in full');
  ok(/Required Declared Value Protection is 1% of each piece valued at \$50,000 or less/.test(app) && /high-value item charge of 0\.75% of the declared value applies/.test(app), 'landing copy states per-piece 1% Declared Value Protection and the 0.75% high-value charge');
  ok(!/declined at your request/.test(email), 'emails no longer say Declined at your request');
  ok(/Declared Value Protection/.test(email) && /const protectionLabel = \(eligible, piece\) => `Declared Value Protection/.test(pricing), 'price lines and emails use Declared Value Protection');
  ok(!/Includes declared value protection/.test(app) && !/Includes protection/.test(app), 'total bar never says protection alone');
}

console.log('\n[3] Custom-quote warning stays visible');
{
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  ok(/data-trailerfit-banner/.test(app) && /trailerNoteHtml\(item\)/.test(app), 'Value and care and later steps keep the custom-quote warning');
  ok(/Custom quote/.test(app) && /trailerMissOrder\(\)/.test(app), 'oversized pieces do not show a payable subtotal in the dock');
  ok(/hideRoutePrice/.test(app) && /q\.offRoute/.test(app) && /Custom quote/.test(app), 'off-route quotes hide the route price and show Custom quote');
}

console.log('\n[4] Eureka is not a Bay Area route stop');
{
  const eureka = stop('Eureka', '95501', '531 2nd St');
  const redding = stop('Redding', '96001', '777 Cypress Ave');
  const sf = stop('San Francisco', '94105', '1 Market St');
  ok(sched.zoneFor(eureka) == null && zones.zipZone(eureka) == null, 'Eureka 95501 is not mapped to the SF Bay Area', { z: sched.zoneFor(eureka) });
  ok(sched.zoneFor(redding) == null, 'Redding 96001 is not mapped to the SF Bay Area');
  ok(sched.zoneFor(sf) === 'BayWest', 'San Francisco stays on the Bay Area route');
}

const PORT = 5100 + Math.floor(Math.random() * 80);
const BASE = `http://127.0.0.1:${PORT}`;
const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-qa30-'));
const TOKEN = 'qa-checker-token-0123456789abcdef';
const STAFF = 'staff-test-token-0123456789abcdef';

(async () => {
  const env = {
    ...process.env, PORT: String(PORT), STORAGE_DIR: STORAGE, TEST_MODE: '1', NODE_ENV: 'test',
    BASE_URL: BASE, SKIP_GEOCODE: '1', QA_CHECKER_TOKEN: TOKEN, STAFF_TEST_TOKEN: STAFF,
    SHEET_DAYS_FIXTURE: 'catalog', DAILY_JOB_CAP: '500',
  };
  delete env.STRIPE_SECRET_KEY; delete env.LIVE_PAYMENTS; delete env.ADMIN_KEY;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  const post = async (p, b, h = {}) => {
    const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b || {}) });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, j };
  };
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }

    console.log('\n[5] POST /api/quote validation');
    const good = {
      service: 'pickup_delivery',
      items: [paint(1000)],
      pickup: stop('San Francisco', '94105', '1 Market St'),
      dropoff: stop('San Francisco', '94105', '2 Market St'),
    };
    const empty = await post('/api/quote', {});
    ok(empty.status === 400 && empty.j && empty.j.validation, 'empty body is 400', empty);
    const noItems = await post('/api/quote', { service: 'pickup_delivery', pickup: good.pickup, dropoff: good.dropoff });
    ok(noItems.status === 400, 'no items is 400', noItems);
    const noDims = await post('/api/quote', { ...good, items: [{ type: 'painting', framed: 'no', value: 1000 }] });
    ok(noDims.status === 400, 'no dimensions is 400', noDims);
    const neg = await post('/api/quote', { ...good, items: [paint(1000, { w: -30 })] });
    ok(neg.status === 400, 'negative dimensions are 400', neg);
    const noDrop = await post('/api/quote', { service: 'pickup_delivery', items: [paint(1000)], pickup: good.pickup });
    ok(noDrop.status === 400, 'pickup without dropoff is 400', noDrop);
    const valid = await post('/api/quote', good);
    ok(valid.status === 200 && valid.j && valid.j.total === 210, 'a valid website quote still returns 200', valid.j && valid.j.total);
    const progressive = await post('/api/quote', { service: 'pickup_delivery', items: [paint(1000)], pickup: {}, dropoff: {} });
    ok(progressive.status === 200 && progressive.j && progressive.j.total === 210, 'website What-step quote with empty addresses still works', progressive.j && progressive.j.total);
    const bogus = await post('/api/quote', { ...good, items: [paint(1000, { type: 'bogus' })] });
    ok(bogus.status === 400 && bogus.j && bogus.j.validation, 'unknown item type bogus is 400', bogus);
    const negVal = await post('/api/quote', { ...good, items: [paint(-100)] });
    ok(negVal.status === 400 && negVal.j && /negative/i.test(negVal.j.error || ''), 'negative declared value is 400', negVal);
    const abcVal = await post('/api/quote', { ...good, items: [paint('abc')] });
    ok(abcVal.status === 400 && abcVal.j && abcVal.j.validation, 'non-numeric declared value is 400', abcVal);
    const noVal = await post('/api/quote', { service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, description: 'Canvas' }], pickup: {}, dropoff: {} });
    ok(noVal.status === 200 && noVal.j && noVal.j.missingDeclaredValue && noVal.j.total === 200 && noVal.j.dueNow === 0 && noVal.j.paymentPlan !== 'full' && noVal.j.payable === false, 'blank declared value stays a What-step estimate and is not a payable quote', noVal.j && { total: noVal.j.total, due: noVal.j.dueNow, plan: noVal.j.paymentPlan, payable: noVal.j.payable });

    console.log('\n[6] Eureka and NorCal on a SoCal week');
    const eurekaQ = await post('/api/quote', { ...good, dropoff: stop('Eureka', '95501', '531 2nd St') });
    ok(eurekaQ.status === 200 && eurekaQ.j.paymentPlan === 'quote' && eurekaQ.j.offRoute && eurekaQ.j.total == null && eurekaQ.j.regularTotal == null && eurekaQ.j.customQuote, 'Eureka delivery suppresses the $210 route price and is a custom quote', eurekaQ.j && { plan: eurekaQ.j.paymentPlan, off: eurekaQ.j.offRoute, total: eurekaQ.j.total, regular: eurekaQ.j.regularTotal });
    const sfOff = await post('/api/quote', { ...good, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' } });
    ok(sfOff.status === 200 && sfOff.j.offRoute && sfOff.j.total == null && sfOff.j.regularTotal == null && !(sfOff.j.lines || []).some((l) => Number(l.amount) > 0), 'SF on a SoCal week (Jan 5) suppresses the regular-route estimate', sfOff.j && { total: sfOff.j.total, regular: sfOff.j.regularTotal, lines: sfOff.j.lines });
    const oversizeQ = await post('/api/quote', { ...good, items: [paint(5000, { w: 104, h: 94, d: 8, weight: 299, framed: 'yes', description: 'Travel frame' })] });
    ok(oversizeQ.status === 200 && oversizeQ.j.trailerClearance && oversizeQ.j.total == null && oversizeQ.j.regularTotal == null, 'oversized custom quote suppresses the route price in the API', oversizeQ.j && { total: oversizeQ.j.total, trailer: oversizeQ.j.trailerClearance });
    const eurekaAv = await post('/api/availability', { ...good, dropoff: stop('Eureka', '95501', '531 2nd St') });
    const eurekaDays = ((eurekaAv.j && eurekaAv.j.days) || []).map((d) => d.routeLabel || d.date);
    ok(eurekaAv.status === 200 && !eurekaDays.some((x) => /SF Bay Area|Silicon Valley, SF/.test(String(x))), 'Eureka is not offered SF Bay Area route days', eurekaDays.slice(0, 6));

    console.log('\n[7] QA checker secret path');
    const orderBody = {
      ...good,
      contact: { name: 'QA Checker', email: 'qa-checker@example.com', phone: '415-555-0100', clientType: 'Collector' },
      payer: 'me',
      schedule: { date: '', deliveryDate: '', timePref: 'none', deliveryTimePref: 'none' },
      quoteOnly: true,
    };
    const pub = await post('/api/orders', { ...orderBody, contact: { ...orderBody.contact, name: 'TEST Public' } });
    ok(pub.status === 200 && pub.j.order && !pub.j.order.qaChecker, 'TEST in the name alone is still a normal order path (not checker mode)', pub.j && pub.j.order && { qa: pub.j.order.qaChecker, test: pub.j.order.test });
    const testDash = await post('/api/orders', { ...orderBody, contact: { ...orderBody.contact, name: 'TEST-QA Public', email: 'qa-test-public@example.com' } });
    ok(testDash.status === 200 && testDash.j && testDash.j.qaIsolated && /^TEST-CAD-/.test(testDash.j.id || ''), 'a TEST- name is sandboxed even without a checker token', testDash.j && { id: testDash.j.id, isolated: testDash.j.qaIsolated });
    const badTok = await post('/api/orders', { ...orderBody, qaCheckerToken: 'wrong-token-value-xxxxxxxxxxxx' });
    ok(badTok.status === 403 && badTok.j && badTok.j.qaCheckerInvalid, 'a wrong checker token is refused', badTok);
    const goodTok = await post('/api/orders', { ...orderBody, contact: { ...orderBody.contact, name: 'TEST-QA Checker' }, qaCheckerToken: TOKEN, notes: 'qa checker ' + Date.now() });
    ok(goodTok.status === 200 && goodTok.j.order && goodTok.j.order.qaChecker === true && goodTok.j.order.test === true && !JSON.stringify(goodTok.j).includes(TOKEN), 'valid checker token marks a test order and never echoes the secret', goodTok.j && goodTok.j.order && { qa: goodTok.j.order.qaChecker, test: goodTok.j.order.test });
    const staff = await post('/api/orders', { ...orderBody, staffTestToken: STAFF, notes: 'staff still works ' + Date.now(), contact: { ...orderBody.contact, email: 'staff.checker@example.com' } });
    ok(staff.status === 200 && staff.j.order && staff.j.order.staffTest === true, 'existing staff token path still works', staff.j && staff.j.order && staff.j.order.staffTest);

    console.log('\n[8] Cents stay exact on receipts, payment links, Stripe, and the schedule');
    const EM = require('../lib/email');
    const SCH = require('../lib/schedule');
    const STRIPE_CO = require('../lib/stripe-checkout');
    const centsOrder = {
      id: 'CAD-CENTS',
      service: 'pickup_delivery',
      serviceLabel: 'Pickup + Delivery',
      contact: { name: 'Pat', email: 'pat.cents@example.com', phone: '415-555-0100' },
      items: [paint(250)],
      pickup: stop('San Francisco', '94105', '1 Market St'),
      dropoff: stop('San Francisco', '94105', '2 Market St'),
      schedule: { date: '2027-01-12', deliveryDate: '2027-01-12', timePref: 'none', deliveryTimePref: 'none' },
      quote: {
        total: 202.5, dueNow: 202.5, regularTotal: 202.5, paymentPlan: 'full',
        lines: [{ label: 'Painting delivery × 1 (Piece 1)', amount: 200 }, { label: 'Declared Value Protection', amount: 2.5, kind: 'protection' }],
        protection: { amount: 2.5, eligibleValue: 250, pieces: [{ amount: 2.5, value: 250 }] },
      },
      payment: { status: 'paid', amount: 202.5, method: 'stripe_card', ref: 'cs_test_cents' },
      payer: 'me',
      status: 'confirmed',
    };
    const conf = EM.confirmationText(centsOrder, false);
    ok(/Total: \$202\.50/.test(conf.body) && /Total paid: \$202\.50/.test(conf.body) && !/Total paid: \$203\b/.test(conf.body), 'confirmation email keeps $202.50 on Total and Total paid', conf.body.split('\n').filter((l) => /Total/.test(l)));
    const confHtml = EM.confirmationHtml(centsOrder, false);
    ok(/\$202\.50/.test(confHtml.html) && !/\$203\b/.test(confHtml.html), 'confirmation HTML keeps $202.50', (confHtml.html.match(/\$20[23](?:\.\d+)?/g) || []));
    const link = EM.paymentLinkText(centsOrder);
    const linkHtml = EM.paymentLinkHtml(centsOrder);
    ok(/\$202\.50/.test(link.body) && /Pay \$202\.50/.test(linkHtml.html) && !/\$203\b/.test(link.body + linkHtml.html), 'payment link keeps $202.50', { text: link.body.split('\n').filter((l) => /\$/.test(l)), htmlPay: (linkHtml.html.match(/Pay \$[^<]+/) || [])[0] });
    const stripe = STRIPE_CO.sessionParams(centsOrder, { baseUrl: BASE, currency: 'usd', companyName: 'CAD', live: false });
    ok(stripe.line_items[0].price_data.unit_amount === 20250, 'Stripe unit_amount is 20250 integer cents for $202.50', stripe.line_items[0].price_data.unit_amount);
    const dueIdx = SCH.COLUMNS.indexOf('Amount Due');
    const paidIdx = SCH.COLUMNS.indexOf('Amount Paid');
    const paidRow = SCH.rowsForOrder(centsOrder).find((r) => r[paidIdx] !== '' && r[paidIdx] !== 'X');
    ok(paidRow && Number(paidRow[dueIdx]) === 202.5 && Number(paidRow[paidIdx]) === 202.5, 'schedule Amount Due and Amount Paid keep 202.50', paidRow && { due: paidRow[dueIdx], paid: paidRow[paidIdx] });
  } catch (e) {
    ok(false, 'suite crashed: ' + e.message);
  } finally {
    child.kill();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
