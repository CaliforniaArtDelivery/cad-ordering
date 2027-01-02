#!/usr/bin/env node
/**
 * Dimensions-only trailer clearance gate (Chad): pieces that cannot fit upright in the 14-ft enclosed trailer
 * go to Custom Quote. Weight is never part of this check. Declared Value Protection stays required.
 *   node scripts/trailer-fit-test.js
 */
if (!process.env.SHEET_DAYS_FIXTURE) process.env.SHEET_DAYS_FIXTURE = 'catalog';
if (!process.env.DAILY_JOB_CAP) process.env.DAILY_JOB_CAP = '500';

const fs = require('fs');
const os = require('os');
const path = require('path');
const TRAILER = require('../public/trailer-fit');
const { quote, wallArtTooHeavy } = require('../lib/pricing');
const config = require('../config');

const PORT = 4710 + Math.floor(Math.random() * 80);
const BASE = `http://127.0.0.1:${PORT}`;
const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-trailer-'));
Object.assign(process.env, { PORT: String(PORT), STORAGE_DIR: STORAGE, TEST_MODE: '1', BASE_URL: BASE });
delete process.env.ADMIN_KEY; delete process.env.STRIPE_SECRET_KEY; delete process.env.SHEETS_WEBHOOK_URL;

let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } };
const hdr = (t) => console.log('\n[' + t + ']');
const stop = (street, city, zip, extra = {}) => ({ street, city, state: 'CA', zip, contactName: 'Pat', contactPhone: '310-555-0110', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes', ...extra });
const order = (service, items, over = {}) => ({
  service, items,
  pickup: stop('2 Henry Adams St', 'San Francisco', '94103'),
  dropoff: stop('1 Main St', 'San Francisco', '94110'),
  contact: { name: 'T', email: 't@example.com', phone: '3105550100', clientType: 'Collector' },
  ...over,
});
const art = (o = {}) => ({ type: 'painting', framed: 'no', glazing: 'no', w: 30, h: 40, d: 2, value: 5000, description: 'Canvas', ...o });

hdr('1. Trailer numbers and fit rules');
ok(TRAILER.TRAILER.interiorHeightIn === 90 && TRAILER.TRAILER.doorHeightIn === 86 && TRAILER.TRAILER.doorWidthIn === 75 && TRAILER.TRAILER.interiorLengthIn === 167, '14-ft trailer: 90 in interior height, ~86 in door, 75 in door width, 167 in length');
ok(config.trailer && config.trailer.doorHeightIn === 86 && config.trailer.interiorLengthIn === 167, 'config.trailer matches Chad’s clearance numbers');
ok(!TRAILER.pieceFits({ type: 'painting', w: 104, h: 94, d: 8 }), '94" H x 104" L x 8" D travel-size painting cannot stand in the trailer');
ok(TRAILER.pieceFits({ type: 'painting', w: 95, h: 72, d: 2 }), '72" x 95" x 2" painting fits upright (72" <= 86" door, 95" <= 167" length)');
ok(TRAILER.pieceFits({ type: 'sculpture', w: 48, h: 36, d: 36 }), '48" x 36" x 36" sculpture fits the trailer envelope');
ok(!TRAILER.pieceFits({ type: 'painting', w: 168, h: 40, d: 2 }), 'a piece over 167" long exceeds the trailer interior length');
ok(!TRAILER.pieceFits({ type: 'furniture', furnitureKind: 'Sofa', w: 170, h: 36, d: 40 }), 'furniture over 167" long exceeds the trailer envelope');
ok(TRAILER.pieceFits({ type: 'painting', w: 130, h: 40, d: 3 }), 'a 130" x 40" painting still fits (40" upright, 130" along the length)');
ok(TRAILER.orderNeedsCustomQuote(order('pickup_delivery', [art({ w: 104, h: 94, d: 8, weight: 400 })])), 'order with the 94 x 104 piece needs a custom quote');
ok(!TRAILER.orderNeedsCustomQuote(order('install_only', [art({ w: 104, h: 94, d: 8 })])), 'install-only does not use the trailer gate');
ok(TRAILER.pieceNeedsCustomQuote({ type: 'painting', w: 104, h: 94, d: 8, weight: 10 }), 'a light 94 x 104 piece still trips the dimension gate (weight is ignored)');
ok(TRAILER.pieceNeedsCustomQuote({ type: 'sculpture', w: 48, h: 36, d: 36, weight: 850 }) === false, '850 lb does not trip the dimension gate');

hdr('2. Quote engine: dimensions gate, weight stays separate');
const tooBig = quote(order('pickup_delivery', [art({ w: 104, h: 94, d: 8, weight: 299, description: 'Travel frame' })]));
ok(tooBig.paymentPlan === 'quote' && tooBig.dueNow === 0 && tooBig.trailerClearance === true, '94" x 104" x 8" (299 lb) is a custom quote, blocked from instant checkout', { plan: tooBig.paymentPlan, due: tooBig.dueNow, kind: tooBig.quoteKind });
ok(/Due to its size, this piece requires a custom quote/.test(tooBig.quoteNote || '') && !/van|trailer|vehicle/i.test(tooBig.quoteNote || ''), 'quote note uses the vague custom-quote wording and does not mention vehicles', tooBig.quoteNote);
ok(TRAILER.CLIENT_NOTE === 'Due to its size, this piece requires a custom quote. Our team will review the details and send you a quote. Nothing is charged until you authorize payment.', 'client note is Chad’s singular wording');
ok(TRAILER.CLIENT_NOTE_PLURAL === 'Due to their size, one or more pieces require a custom quote. Our team will review the details and send you a quote. Nothing is charged until you authorize payment.', 'plural client note is Chad’s wording');
ok(tooBig.protection && tooBig.protection.amount > 0, 'oversized quote still carries required Declared Value Protection', tooBig.protection);

const fits = quote(order('pickup_delivery', [art({ w: 95, h: 72, d: 2, weight: 150 })]));
ok(fits.paymentPlan !== 'quote' && fits.total > 0 && fits.dueNow > 0 && !fits.trailerClearance, '72" x 95" x 2" (150 lb) still quotes normally', { plan: fits.paymentPlan, total: fits.total, due: fits.dueNow });

const heavy = quote(order('pickup_delivery', [{ type: 'sculpture', w: 48, h: 36, d: 36, weight: 850, value: 8000, description: 'Bronze' }]));
ok(heavy.paymentPlan !== 'quote' && heavy.total > 0 && heavy.dueNow > 0 && !heavy.trailerClearance, '850 lb sculpture that fits still auto-quotes', { plan: heavy.paymentPlan, total: heavy.total });
const kLb = quote(order('pickup_delivery', [{ type: 'sculpture', w: 48, h: 36, d: 36, weight: 1000, value: 8000, description: 'Marble' }]));
ok(kLb.paymentPlan !== 'quote' && kLb.dueNow > 0, '1,000 lb sculpture that fits still auto-quotes (no weight cap on this gate)', { plan: kLb.paymentPlan, total: kLb.total });
ok(!wallArtTooHeavy({ type: 'sculpture', weight: 1000 }), 'sculpture weight never uses the wall-art custom-quote cap');

const tooLong = quote(order('pickup_delivery', [art({ w: 168, h: 40, d: 2, weight: 40 })]));
ok(tooLong.paymentPlan === 'quote' && tooLong.trailerClearance === true, 'piece over 167" long triggers Custom Quote', { plan: tooLong.paymentPlan, kind: tooLong.quoteKind });

const wall299 = quote(order('pickup_delivery', [art({ w: 40, h: 50, d: 2, weight: 299 })]));
ok(wall299.paymentPlan !== 'quote' && wall299.dueNow > 0, '299 lb wall piece that fits still books (the trailer gate does not use weight)', { plan: wall299.paymentPlan });
const wall300 = quote(order('pickup_delivery', [art({ w: 40, h: 50, d: 2, weight: 300 })]));
ok(wall300.paymentPlan === 'quote' && wall300.wallArtTooHeavy, '300 lb wall piece is a custom quote under the wall-weight rule', { plan: wall300.paymentPlan, heavy: wall300.wallArtTooHeavy });

hdr('3. Declared Value Protection remains required');
ok(config.pricing.valuation.optional === false && config.pricing.valuation.rate === 0.01 && config.pricing.valuation.maxValue === 50000 && config.pricing.valuation.overRate === 0.0075, 'protection config: required, 1% up to $50,000, 0.75% unlabeled high-value charge above $50,000', config.pricing.valuation);
const prot = quote(order('pickup_delivery', [art({ value: 12344 })]));
ok(prot.protection && prot.protection.rate === 0.01 && prot.protection.eligibleValue === 12344 && prot.lines.some((l) => /^Declared Value Protection/.test(l.label)), 'in-CA quote includes required 1% protection', prot.protection);
const declined = quote(order('pickup_delivery', [art({ value: 12344 })], { protectionDeclined: true }));
ok(declined.protection && declined.protection.eligibleValue === 12344 && declined.protection.amount === prot.protection.amount, 'protectionDeclined is ignored; protection stays required');
const hv = quote(order('pickup_delivery', [art({ value: 60000 })]));
ok(!hv.protection && hv.highValueItems && hv.highValueItems[0] && Math.abs(hv.highValueItems[0].perPiece - 450) < 0.006, 'over $50,000 uses the unlabeled 0.75% high-value charge', hv.highValueItems);

(async () => {
  require('../server');
  await new Promise((r) => setTimeout(r, 600));
  const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, j: await r.json().catch(() => null) }; };

  hdr('4. Server refuses instant checkout for a piece that cannot fit');
  const bigBody = order('pickup_delivery', [art({ w: 104, h: 94, d: 8, weight: 299, description: 'Travel frame' })]);
  const av = await post('/api/availability', bigBody);
  const d0 = av.j && av.j.days && av.j.days[0] && av.j.days[0].date;
  ok(!!d0, 'availability still returns a route day for the oversized piece', av.j && av.j.error);
  const blocked = await post('/api/orders', { ...bigBody, payer: 'me', schedule: { date: d0, deliveryDate: d0 } });
  ok(blocked.status === 200 && blocked.j && blocked.j.status === 'pending_approval' && blocked.j.quote && blocked.j.quote.paymentPlan === 'quote' && !(blocked.j.quote.dueNow > 0), '94" x 104" x 8" order is saved as a custom quote, not instant checkout', blocked.j && { status: blocked.j.status, plan: blocked.j.quote && blocked.j.quote.paymentPlan, due: blocked.j.quote && blocked.j.quote.dueNow, err: blocked.j.error });
  if (blocked.j && blocked.j.id) {
    const pay = await post(`/api/orders/${blocked.j.id}/pay`, { method: 'card' });
    ok(pay.status === 400, 'the oversized quote request cannot be paid at booking', pay.j);
  } else ok(false, 'oversized order id missing, cannot check pay block');

  const fitBody = order('pickup_delivery', [art({ w: 95, h: 72, d: 2, weight: 150, description: 'Fits upright' })]);
  const av2 = await post('/api/availability', fitBody);
  const d1 = av2.j && av2.j.days && av2.j.days[0] && av2.j.days[0].date;
  const booked = await post('/api/orders', { ...fitBody, payer: 'me', schedule: { date: d1, deliveryDate: d1, timePref: 'none', deliveryTimePref: 'none' } });
  ok(booked.status === 200 && booked.j && booked.j.status === 'awaiting_payment' && booked.j.quote && booked.j.quote.paymentPlan !== 'quote' && booked.j.quote.dueNow > 0, '72" x 95" x 2" still books for instant checkout', booked.j);

  const sculptBody = order('pickup_delivery', [{ type: 'sculpture', w: 48, h: 36, d: 36, weight: 850, value: 8000, description: 'Heavy bronze' }]);
  const av3 = await post('/api/availability', sculptBody);
  const d2 = av3.j && av3.j.days && av3.j.days[0] && av3.j.days[0].date;
  const sculptOrd = await post('/api/orders', { ...sculptBody, payer: 'me', schedule: { date: d2, deliveryDate: d2, timePref: 'none', deliveryTimePref: 'none' } });
  ok(sculptOrd.status === 200 && sculptOrd.j && sculptOrd.j.status === 'awaiting_payment' && sculptOrd.j.quote && sculptOrd.j.quote.dueNow > 0, '850 lb sculpture that fits still books normally', sculptOrd.j);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
