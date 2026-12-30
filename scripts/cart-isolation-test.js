#!/usr/bin/env node
/**
 * Cart isolation after PR #9 (Dec 29 2026).
 * Same gallery contact can hold two different jobs. Cross-tab / out-of-order saves
 * cannot attach one job to another. A blank declared value invalidates the current
 * price and keeps the old price only as history. Conversion uses the exact cart ID.
 * Isolated local data only: no real bookings, payments, emails, or schedule writes.
 *   node scripts/cart-isolation-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-cartiso-'));
process.env.STORAGE_DIR = STORAGE;
const DRAFTS = require('../lib/drafts');
const { quote } = require('../lib/pricing');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const gallery = { name: 'Jones Gallery', phone: '415-555-0140', email: 'gallery.iso@example.com' };
const jobA = {
  id: 'dcartiso-gallery-job-a', flow: 'cad', ...gallery,
  city: 'San Francisco to Oakland', step: 'Review & pay', rank: 800,
  pieces: '1 piece: Harbor canvas 30×40', jobNonce: 'job-a-nonce-001', saveSeq: 1,
  items: [{ id: 'pc-a', type: 'painting', description: 'Harbor canvas', w: 30, h: 40, d: 2, value: 12344 }],
};
const jobB = {
  id: 'dcartiso-gallery-job-a', flow: 'cad', ...gallery,
  city: 'San Francisco to Berkeley', step: 'Review & pay', rank: 800,
  pieces: '1 piece: Bronze study 20×20', jobNonce: 'job-b-nonce-002', saveSeq: 1,
  items: [{ id: 'pc-b', type: 'sculpture', description: 'Bronze study', w: 20, h: 20, d: 20, value: 8000 }],
};

const stop = (street, city, zip) => ({ street, city, state: 'CA', zip });
const priced = (items, over = {}) => quote({
  service: 'pickup_delivery', items,
  pickup: stop('2 Henry Adams St', 'San Francisco', '94103'),
  dropoff: stop('1 Main St', 'Oakland', '94607'),
  contact: gallery, ...over,
});

(async () => {
  DRAFTS._reset({});
  console.log('\n[1] Same gallery contact, two different jobs');
  let r = DRAFTS.upsert(jobA, 'cad');
  ok(r.ok && r.id === jobA.id, 'first gallery job keeps its ID', r);
  const qA = priced([{ type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 12344, description: 'Harbor canvas' }]);
  ok(qA.total === 323.44 && qA.protection && qA.protection.amount === 123.44, 'job A prices $323.44 with $123.44 protection', { total: qA.total, prot: qA.protection && qA.protection.amount });
  DRAFTS.recordQuote(jobA.id, { ...jobA, captureId: jobA.id, contact: gallery, service: 'pickup_delivery', quoteSeq: 2 }, qA, 'cad');
  r = DRAFTS.upsert(jobB, 'cad');
  ok(r.ok && r.id && r.id !== jobA.id, 'second gallery job with the same contact gets a new stable ID', r);
  const idB = r.id;
  const qB = priced([{ type: 'sculpture', w: 20, h: 20, d: 20, weight: 40, value: 8000, description: 'Bronze study' }], { dropoff: stop('1 Main St', 'Berkeley', '94704') });
  DRAFTS.recordQuote(idB, { ...jobB, id: idB, captureId: idB, contact: gallery, service: 'pickup_delivery', quoteSeq: 2 }, qB, 'cad');
  const a = DRAFTS._get(jobA.id), b = DRAFTS._get(idB);
  ok(a && a.pieces.includes('Harbor canvas') && a.quote && a.quote.total === 323.44, 'job A cart is not overwritten', a && { pieces: a.pieces, total: a.quote && a.quote.total });
  ok(b && b.pieces.includes('Bronze study') && b.quote && b.quote.total === qB.total, 'job B cart is stored separately', b && { pieces: b.pieces, total: b.quote && b.quote.total });

  const edit = DRAFTS.upsert({ ...jobA, pieces: '1 piece: Harbor canvas 32×40', saveSeq: 3, items: [{ ...jobA.items[0], w: 32 }] }, 'cad');
  ok(edit.ok && edit.id === jobA.id && DRAFTS._get(jobA.id).pieces.includes('32×40'), 'normal edit of the same unfinished job keeps the same ID', edit);

  const renamed = DRAFTS.upsert({ ...jobA, name: 'Other Gallery', saveSeq: 4 }, 'cad');
  ok(renamed.ok && renamed.id !== jobA.id, 'a different client name on the same capture ID opens a new cart', renamed);
  ok(DRAFTS._get(jobA.id).name === 'Jones Gallery', 'original gallery cart keeps its name');

  console.log('\n[2] Cross-tab and out-of-order requests');
  const tab1 = 'dcartisocrosstab0001';
  const tab2 = 'dcartisocrosstab0002';
  DRAFTS.upsert({ id: tab1, flow: 'cad', ...gallery, city: 'SF to Oakland', pieces: '1 piece: Tab one canvas', jobNonce: 'tab-1', saveSeq: 5, items: [{ id: 't1', type: 'painting', description: 'Tab one canvas', value: 5000 }] }, 'cad');
  DRAFTS.upsert({ id: tab2, flow: 'cad', ...gallery, city: 'SF to Berkeley', pieces: '1 piece: Tab two bronze', jobNonce: 'tab-2', saveSeq: 5, items: [{ id: 't2', type: 'sculpture', description: 'Tab two bronze', value: 8000 }] }, 'cad');
  DRAFTS.recordQuote(tab1, { captureId: tab1, contact: gallery, jobNonce: 'tab-1', quoteSeq: 6, service: 'pickup_delivery', items: [{ type: 'painting', description: 'Tab one canvas', value: 5000, w: 30, h: 40, d: 2 }] }, priced([{ type: 'painting', w: 30, h: 40, d: 2, value: 5000, description: 'Tab one canvas' }]), 'cad');
  DRAFTS.recordQuote(tab2, { captureId: tab2, contact: gallery, jobNonce: 'tab-2', quoteSeq: 6, service: 'pickup_delivery', items: [{ type: 'sculpture', description: 'Tab two bronze', value: 8000, w: 20, h: 20, d: 20, weight: 40 }] }, priced([{ type: 'sculpture', w: 20, h: 20, d: 20, weight: 40, value: 8000, description: 'Tab two bronze' }]), 'cad');
  ok(DRAFTS._get(tab1).quote.total !== DRAFTS._get(tab2).quote.total || DRAFTS._get(tab1).pieces !== DRAFTS._get(tab2).pieces, 'two tabs keep separate carts for the same gallery contact');

  const newer = DRAFTS.upsert({ id: tab1, flow: 'cad', ...gallery, city: 'SF to Oakland', pieces: '1 piece: Tab one canvas edited', jobNonce: 'tab-1', saveSeq: 9 }, 'cad');
  const stale = DRAFTS.upsert({ id: tab1, flow: 'cad', ...gallery, city: 'SF to Oakland', pieces: '1 piece: STALE TAB WRITE', jobNonce: 'tab-1', saveSeq: 4 }, 'cad');
  ok(newer.ok && stale.stale === true && DRAFTS._get(tab1).pieces.includes('edited') && !/STALE/.test(DRAFTS._get(tab1).pieces), 'out-of-order draft save cannot overwrite a newer save', { newer, stale, pieces: DRAFTS._get(tab1).pieces });

  const beforeQuote = DRAFTS._get(tab1).quote.total;
  DRAFTS.recordQuote(tab1, { captureId: tab1, contact: gallery, jobNonce: 'tab-2', quoteSeq: 10, items: jobB.items, pieces: jobB.pieces }, qB, 'cad');
  ok(DRAFTS._get(tab1).quote.total === beforeQuote, 'a quote for a different job nonce cannot attach to this cart', DRAFTS._get(tab1).quote);
  DRAFTS.recordQuote(tab1, { captureId: tab1, contact: { name: 'Someone Else', phone: '510-555-0199', email: 'other.iso@example.com' }, jobNonce: 'tab-1', quoteSeq: 11, items: jobA.items }, qA, 'cad');
  ok(DRAFTS._get(tab1).quote.total === beforeQuote, 'a quote for a different contact cannot attach to this cart');

  console.log('\n[3] Blank declared value invalidates the current price');
  const blankId = 'dcartisoblankvalue01';
  DRAFTS.upsert({ id: blankId, flow: 'cad', name: 'Value Client', phone: '650-555-0166', email: 'value.iso@example.com', pieces: '1 piece: Canvas', jobNonce: 'blank-1', saveSeq: 1 }, 'cad');
  const full = priced([{ type: 'painting', w: 30, h: 40, d: 2, value: 12344, description: 'Canvas' }]);
  DRAFTS.recordQuote(blankId, { captureId: blankId, contact: { name: 'Value Client', phone: '650-555-0166', email: 'value.iso@example.com' }, jobNonce: 'blank-1', quoteSeq: 2, items: [{ type: 'painting', description: 'Canvas', value: 12344, w: 30, h: 40, d: 2 }] }, full, 'cad');
  ok(DRAFTS._get(blankId).quote.total === 323.44, 'priced cart starts at $323.44');
  const blankQ = priced([{ type: 'painting', w: 30, h: 40, d: 2, value: '', description: 'Canvas' }]);
  DRAFTS.recordQuote(blankId, { captureId: blankId, contact: { name: 'Value Client', phone: '650-555-0166', email: 'value.iso@example.com' }, jobNonce: 'blank-1', quoteSeq: 3, items: [{ type: 'painting', description: 'Canvas', value: '', w: 30, h: 40, d: 2 }] }, blankQ, 'cad');
  const blanked = DRAFTS._get(blankId).quote;
  ok(blanked && blanked.invalidated && !(blanked.total > 0) && !blanked.totalText, 'blank value invalidates the current price', blanked);
  ok(blanked && Array.isArray(blanked.history) && blanked.history[0] && blanked.history[0].total === 323.44, 'old $323.44 price is kept only as history', blanked && blanked.history);
  ok(DRAFTS.rowOf(DRAFTS._get(blankId))[13] === 'Price invalidated — declared value missing', 'abandoned-cart quoted total no longer shows the stale price');

  console.log('\n[4] Exact-ID conversion');
  DRAFTS.markConverted({ id: 'CAD-ISO-A', captureId: jobA.id, contact: gallery });
  ok(DRAFTS._get(jobA.id).status === 'converted' && DRAFTS._get(jobA.id).orderId === 'CAD-ISO-A', 'paying job A converts only job A');
  ok(DRAFTS._get(idB).status === 'open', 'job B stays open when job A is paid');
  DRAFTS.markConverted({ id: 'CAD-ISO-NONE', contact: gallery });
  ok(DRAFTS._get(idB).status === 'open' && DRAFTS._get(tab1).status === 'open' && DRAFTS._get(tab2).status === 'open', 'contact-only conversion stays unresolved when more than one job shares the contact');

  const uniqueId = 'dcartisouniquecontact';
  DRAFTS.upsert({ id: uniqueId, flow: 'cad', name: 'Unique Client', phone: '415-624-0188', email: 'unique.iso@gallerymail.test', pieces: '1 piece: Solo', saveSeq: 1 }, 'cad');
  DRAFTS.markConverted({ id: 'CAD-ISO-U', contact: { name: 'Unique Client', phone: '415-624-0188', email: 'unique.iso@gallerymail.test' } });
  ok(DRAFTS._get(uniqueId).status === 'converted', 'contact-only fallback converts when exactly one open draft matches');

  console.log('\n[5] Local API: quote recording stays bound to the job');
  const PORT = 5010 + Math.floor(Math.random() * 70);
  const BASE = `http://127.0.0.1:${PORT}`;
  const ADMIN = 'cart-iso-admin-key-012345';
  const apiStore = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-cartiso-api-'));
  const env = { ...process.env, PORT: String(PORT), STORAGE_DIR: apiStore, TEST_MODE: '1', ADMIN_KEY: ADMIN, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1' };
  delete env.STRIPE_SECRET_KEY; delete env.SHEETS_WEBHOOK_URL; delete env.LIVE_PAYMENTS;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(200); } }
    const post = async (p, body) => { const res = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, j: await res.json().catch(() => null) }; };
    const list = async () => (await fetch(BASE + '/api/admin/abandoned?all=1', { headers: { 'x-admin-key': ADMIN } })).json();
    const apiA = 'dcartisoapijoba0001';
    await post('/api/drafts', { ...jobA, id: apiA, jobNonce: 'api-a', saveSeq: 1 });
    await post('/api/quote', {
      captureId: apiA, jobNonce: 'api-a', quoteSeq: 2, service: 'pickup_delivery', contact: gallery,
      items: [{ type: 'painting', w: 30, h: 40, d: 2, value: 12344, description: 'Harbor canvas' }],
      pickup: stop('2 Henry Adams St', 'San Francisco', '94103'), dropoff: stop('1 Main St', 'Oakland', '94607'),
    });
    let L = await list();
    let draftA = (L.drafts || []).find((d) => d.id === apiA);
    ok(draftA && draftA.quote && draftA.quote.total === 323.44, 'API quote records the firm total on the matching job', draftA && draftA.quote);
    await post('/api/quote', {
      captureId: apiA, jobNonce: 'api-b', quoteSeq: 3, service: 'pickup_delivery', contact: gallery,
      items: [{ type: 'sculpture', w: 20, h: 20, d: 20, weight: 40, value: 8000, description: 'Bronze study' }],
      pickup: stop('2 Henry Adams St', 'San Francisco', '94103'), dropoff: stop('1 Main St', 'Berkeley', '94704'),
    });
    L = await list();
    draftA = (L.drafts || []).find((d) => d.id === apiA);
    ok(draftA && draftA.quote && draftA.quote.total === 323.44, 'API quote for a different job nonce does not overwrite this cart', draftA && draftA.quote);
    const second = await post('/api/drafts', { ...jobB, id: apiA, jobNonce: 'api-b', saveSeq: 1 });
    ok(second.j && second.j.id && second.j.id !== apiA, 'API save of a second gallery job forks a new ID', second.j);
  } finally {
    child.kill();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
