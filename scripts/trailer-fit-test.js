#!/usr/bin/env node
/**
 * Trailer-clearance custom-quote gate (Chad, Dec 2026).
 * Dimensions only: a piece that cannot fit upright in the 14-ft enclosed trailer is a custom quote.
 * Weight up to 1,000 lb stays auto-quoted. Declared value protection stays required.
 *   node scripts/trailer-fit-test.js
 */
if (!process.env.SHEET_DAYS_FIXTURE) process.env.SHEET_DAYS_FIXTURE = 'catalog';
if (!process.env.DAILY_JOB_CAP) process.env.DAILY_JOB_CAP = '500';

const fs = require('fs');
const os = require('os');
const path = require('path');
const FIT = require('../public/trailer-fit');
const { quote } = require('../lib/pricing');
const { wallArtTooHeavy } = require('../lib/pricing');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const hdr = (t) => console.log('\n[' + t + ']');

const paint = (o = {}) => ({ type: 'painting', framed: 'no', glazing: 'no', w: 30, h: 40, d: 2, weight: 20, value: 5000, description: 'Canvas', ...o });
const q = (service, items, extra = {}) => quote({ service, items, ...extra });

hdr('1. Trailer numbers and fit rules');
ok(FIT.TRAILER.interiorHeightIn === 90 && FIT.TRAILER.doorHeightIn === 86 && FIT.TRAILER.doorWidthIn === 75 && FIT.TRAILER.interiorWidthIn === 81 && FIT.TRAILER.interiorLengthIn === 167, '14-ft trailer envelope matches Chad’s measurements');
ok(FIT.pieceNeedsQuote(paint({ w: 104, h: 94, d: 8, weight: 400, description: 'Travel frame' })), '94" H × 104" L × 8" D travel frame cannot stand upright in the trailer');
ok(!FIT.pieceNeedsQuote(paint({ w: 95, h: 72, d: 2, weight: 150 })), '72" × 95" × 2" fits upright (72" ≤ 86" door / 90" interior, 95" ≤ 167" length)');
ok(!FIT.pieceNeedsQuote({ type: 'sculpture', w: 48, h: 36, d: 36, weight: 850, value: 8000, description: 'Bronze' }), '48" × 36" × 36" sculpture fits the trailer envelope');
ok(FIT.pieceNeedsQuote(paint({ w: 168, h: 40, d: 2 })), 'a piece over 167" long exceeds the trailer interior length');
ok(FIT.pieceNeedsQuote(paint({ w: 88, h: 88, d: 2 })), '88" × 88" cannot stand through the 86" door or inside 90"');
ok(!FIT.pieceNeedsQuote(paint({ w: 130, h: 40, d: 3 })), '130" × 40" still stands on the 40" side and is within 167"');
ok(!FIT.orderNeedsQuote({ service: 'install_only', items: [paint({ w: 104, h: 94, d: 8 })] }), 'install-only does not use the trailer');
ok(FIT.orderNeedsQuote({ service: 'pickup_delivery', items: [paint({ w: 104, h: 94, d: 8, weight: 400 })] }), 'pickup + delivery of the oversized travel frame needs a quote');
ok(FIT.pieceNeedsQuote(paint({ w: 104, h: 94, d: 8, weight: 10 })), 'weight is ignored: a light oversized piece still needs a quote');
ok(!FIT.orderNeedsQuote({ service: 'pickup_delivery', items: [{ type: 'sculpture', w: 48, h: 36, d: 36, weight: 850 }] }), '850 lb does not trip the dimension gate');

hdr('2. quote(): custom quote vs auto-quote');
const over = q('pickup_delivery', [paint({ w: 104, h: 94, d: 8, weight: 400, description: 'Travel frame', value: 12000 })]);
ok(over.paymentPlan === 'quote' && over.trailerFit === true && over.dueNow === 0, '94×104×8 (400 lb) is a custom quote, blocked from instant checkout', { plan: over.paymentPlan, trailerFit: over.trailerFit, due: over.dueNow });
ok(/exceeds our standard van and trailer dimensions/.test(over.quoteNote || '') && /custom quote/.test(over.quoteNote || ''), 'quote note is warm and honest about trailer size', over.quoteNote);
ok(over.protection && over.protection.amount > 0, 'oversized quote still includes declared value protection', over.protection);

const fits = q('pickup_delivery', [paint({ w: 95, h: 72, d: 2, weight: 150, value: 8000 })]);
ok(fits.paymentPlan !== 'quote' && !fits.trailerFit && fits.dueNow > 0, '72×95×2 (150 lb) still quotes normally', { plan: fits.paymentPlan, due: fits.dueNow, total: fits.total });

const heavy = q('pickup_delivery', [{ type: 'sculpture', w: 48, h: 36, d: 36, weight: 850, value: 9000, description: 'Heavy sculpture' }]);
ok(heavy.paymentPlan !== 'quote' && !heavy.trailerFit && heavy.dueNow > 0, '48×36×36, 850 lb sculpture still auto-quotes', { plan: heavy.paymentPlan, due: heavy.dueNow, total: heavy.total });
ok(!wallArtTooHeavy({ type: 'sculpture', weight: 850 }) && !wallArtTooHeavy(paint({ weight: 850 })), '850 lb is under the 1,000 lb wall-piece cap');
ok(wallArtTooHeavy(paint({ weight: 1001 })) && !wallArtTooHeavy(paint({ weight: 1000 })), 'wall pieces over 1,000 lb still need a custom quote; 1,000 lb does not');

const tooLong = q('pickup_delivery', [paint({ w: 168, h: 36, d: 2, weight: 40, value: 4000 })]);
ok(tooLong.paymentPlan === 'quote' && tooLong.trailerFit === true, '168" long piece triggers Custom Quote', { plan: tooLong.paymentPlan, trailerFit: tooLong.trailerFit });

const installBig = q('install_only', [paint({ w: 104, h: 94, d: 8, weight: 400, value: 12000 })]);
ok(!installBig.trailerFit, 'install-only of an oversized piece is not gated on trailer fit', { plan: installBig.paymentPlan, trailerFit: installBig.trailerFit });

hdr('3. Declared value protection stays required');
const prot = q('pickup_delivery', [paint({ value: 20000 })]);
ok(prot.protection && Math.abs(prot.protection.amount - 200) < 0.006 && prot.protectionDeclined !== true, '1% protection on a $20,000 piece is included', prot.protection);
const declined = quote({ service: 'pickup_delivery', items: [paint({ value: 20000 })], protectionDeclined: true });
ok(declined.protection && Math.abs(declined.protection.amount - 200) < 0.006 && declined.protectionDeclined !== true, 'protectionDeclined is ignored; protection stays required');
const hv = q('pickup_delivery', [{ type: 'sculpture', weight: 120, value: 60000, description: 's', w: 20, h: 20, d: 20 }]);
ok(!hv.protection && hv.highValueItems && hv.highValueItems[0] && Math.abs(hv.highValueItems[0].rate - 0.0075) < 1e-9, 'over $50,000 uses the 0.75% high-value charge, never optional', hv.highValueItems);

hdr('4. Customer copy and form wiring');
const appJs = fs.readFileSync(path.join(__dirname, '..', 'public/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'public/index.html'), 'utf8');
ok(/trailer-fit\.js/.test(html) && /CADTrailerFit/.test(appJs) && /trailerNeedsQuote/.test(appJs), 'the order form loads the shared trailer-fit check');
ok(/CLIENT_BODY/.test(appJs) && /data-trailerfit/.test(appJs), 'the form shows the custom-quote message when a piece does not fit');
ok(!/350 lb/.test(appJs) && /maxLb: 1000/.test(fs.readFileSync(path.join(__dirname, '..', 'config.js'), 'utf8')), 'weight is not capped at 350 lb; wall-piece max is 1,000 lb');

(async () => {
  const PORT = 4600 + Math.floor(Math.random() * 80);
  const BASE = `http://127.0.0.1:${PORT}`;
  const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-trailer-'));
  Object.assign(process.env, { PORT: String(PORT), STORAGE_DIR: STORAGE, TEST_MODE: '1', BASE_URL: BASE });
  delete process.env.ADMIN_KEY; delete process.env.STRIPE_SECRET_KEY; delete process.env.SHEETS_WEBHOOK_URL;
  require('../server');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
  await sleep(400);
  const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, j: await r.json().catch(() => null) }; };
  const stop = (street, city, zip) => ({ street, city, state: 'CA', zip, contactName: 'Pat', contactPhone: '310-555-0110', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes' });
  const order = (items) => ({
    service: 'pickup_delivery', payer: 'me', items,
    pickup: stop('2 Henry Adams St', 'San Francisco', '94103'),
    dropoff: stop('1 Main St', 'San Francisco', '94110'),
    contact: { name: 'Trailer Client', email: 'trailer@example.com', phone: '3105550100', clientType: 'Collector' },
  });

  hdr('5. Server: oversized piece becomes a quote request; fitting pieces still book');
  const av = await post('/api/availability', order([paint()]));
  const D = av.j && av.j.days && av.j.days[0] && av.j.days[0].date;
  ok(!!D, `a route day is available (${D})`);

  const qOver = await post('/api/quote', order([paint({ w: 104, h: 94, d: 8, weight: 400, description: 'Travel frame', value: 12000 })]));
  ok(qOver.j && qOver.j.paymentPlan === 'quote' && qOver.j.trailerFit, '/api/quote marks the 94×104 travel frame as a custom quote', qOver.j && { plan: qOver.j.paymentPlan, trailerFit: qOver.j.trailerFit });

  const bookedOver = await post('/api/orders', { ...order([paint({ w: 104, h: 94, d: 8, weight: 400, description: 'Travel frame', value: 12000 })]), quoteOnly: true, schedule: { date: D, deliveryDate: D, timePref: 'none' } });
  ok(bookedOver.status === 200 && bookedOver.j && bookedOver.j.status === 'pending_approval' && bookedOver.j.quote && bookedOver.j.quote.paymentPlan === 'quote', 'submitting the oversized piece creates a quote request, not a payable booking', bookedOver.j && { status: bookedOver.j.status, plan: bookedOver.j.quote && bookedOver.j.quote.paymentPlan, err: bookedOver.j.error });

  const payBlock = bookedOver.j && bookedOver.j.id ? await post(`/api/orders/${bookedOver.j.id}/pay`, { method: 'card', card: '4242424242424242' }) : { status: 0 };
  ok(payBlock.status === 400, 'the oversized quote request cannot be paid at instant checkout', payBlock.j || payBlock);

  const fitOrder = await post('/api/orders', { ...order([paint({ w: 95, h: 72, d: 2, weight: 150, value: 8000 })]), schedule: { date: D, deliveryDate: D, timePref: 'none' } });
  ok(fitOrder.status === 200 && fitOrder.j && fitOrder.j.status === 'awaiting_payment' && fitOrder.j.quote && fitOrder.j.quote.paymentPlan !== 'quote', '72×95×2 still books for instant checkout', fitOrder.j && { status: fitOrder.j.status, plan: fitOrder.j.quote && fitOrder.j.quote.paymentPlan, err: fitOrder.j.error });

  const sculpt = await post('/api/orders', { ...order([{ type: 'sculpture', w: 48, h: 36, d: 36, weight: 850, value: 9000, description: 'Heavy sculpture' }]), schedule: { date: D, deliveryDate: D, timePref: 'none' } });
  ok(sculpt.status === 200 && sculpt.j && sculpt.j.status === 'awaiting_payment' && sculpt.j.quote && sculpt.j.quote.paymentPlan !== 'quote', '850 lb sculpture still books for instant checkout', sculpt.j && { status: sculpt.j.status, plan: sculpt.j.quote && sculpt.j.quote.paymentPlan, err: sculpt.j.error });

  const long = await post('/api/quote', order([paint({ w: 168, h: 30, d: 2, weight: 25, value: 3000 })]));
  ok(long.j && long.j.paymentPlan === 'quote' && long.j.trailerFit, '168" piece is a custom quote on /api/quote', long.j && { plan: long.j.paymentPlan });

  const dvp = await post('/api/quote', { ...order([paint({ value: 20000 })]), protectionDeclined: true });
  ok(dvp.j && dvp.j.protection && dvp.j.protection.amount === 200 && dvp.j.protectionDeclined !== true, 'API quote keeps 1% declared value protection even if the client tries to decline', dvp.j && { prot: dvp.j.protection, declined: dvp.j.protectionDeclined });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
