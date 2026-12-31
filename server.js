const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { quote, isOutOfState, applyApprovedPrice, protectionLabel, SERVICES, OFFERED_SERVICES, displayFrom, FURNITURE_KINDS, DECOR_KINDS, needsStairwellFit, numVal, installUpsell } = require('./lib/pricing');
const { installVisitFit } = require('./lib/install-visit-fit');
const sched = require('./lib/scheduling');
const GEO = require('./lib/geo');
// A US address in California (state CA or a California ZIP). Unknown or blank addresses are never treated as California.
const inCaliforniaUS = (a) => {
  if (!a || typeof a !== 'object' || GEO.outsideCA(a)) return false;
  const zip = String(a.zip || '').match(/\b\d{5}\b/);
  return /^(ca|calif\.?|california)$/i.test(String(a.state || '').trim()) || !!(zip && GEO.isCaZip(zip[0]));
};

const schedule = require('./lib/schedule');
const sheetSync = require('./lib/sheets-sync');
const email = require('./lib/email');
const CADMulti = require('./public/multi-item.js'); // one detector and one flag wording for the browser, the server, the Schedule note and the team digest
const TRAILER = require('./public/trailer-fit');
// Multi-item check (Dec 9 2026): the browser sends one structured entry per notice. Sanitized here; the team line is built from the counts, so a
// long description can never push a count or a later piece out. A skipped notice, or pieces beyond the order limit, hold the order for the team (quote path).
// Round 3: the server does not rely on the browser having asked. Counts are re-derived from the pieces actually received (a split can't claim more pieces than were sent),
// and any piece whose own description signals several pieces with no check covering it (a stale tab, a custom client) is treated as an unanswered notice.
const multiChecksFrom = (b, label) => {
  const pal = label === 'Item';
  const items = Array.isArray(b && b.items) ? b.items.filter((x) => x && typeof x === 'object') : [];
  const arr = Array.isArray(b && b.multi_item_checks) ? b.multi_item_checks.slice(0, 40) : [];
  const int = (v, max = 100000) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0; };
  const qtyOf = (it) => Math.max(1, Math.min(99, parseInt(String((it && it.qty) ?? '1').replace(/,/g, ''), 10) || 1));
  let checks = arr.filter((c) => c && typeof c === 'object' && ['ignored', 'one', 'joined', 'split'].includes(c.choice)).map((c) => {
    const piece = int(c.piece, 99) || 1;
    let pieces = int(c.pieces, 99) || 1; let included = int(c.included, 99) || 1;
    if (items.length && c.choice === 'split') {
      pieces = Math.max(1, Math.min(pieces, items.length - piece + 1));
      included = pal ? items.slice(piece - 1, piece - 1 + pieces).reduce((a, it) => a + qtyOf(it), 0) : pieces; // what is really in the order, not what the browser says
    }
    return {
      id: String(c.id || '').slice(0, 40), piece, pieces, choice: c.choice, kind: String(c.kind || '').slice(0, 12),
      n: int(c.n) || null, min: int(c.min) || null, over: int(c.over) || 0, included, cap: int(c.cap, 99) || (pal ? 99 : 60), partial: c.partial === true,
      desc: String(c.desc || '').replace(/[\r\n]+/g, ' ').slice(0, 200), valueTbc: (Array.isArray(c.valueTbc) ? c.valueTbc : []).map((x) => int(x, 99)).filter(Boolean).slice(0, 60),
    };
  });
  checks = CADMulti.normalize(checks, items.length ? items.length : null, pal ? { perLine: true } : undefined); // main: the 60-piece cap is for the whole order; Paloma's: 99 is a per-line Qty limit (customers add lines), so no order-wide total
  // Round 3d: the lines of one genuine split (Paloma's "Make this 150 pieces" = 99 + 51) carry the same page-issued split id (splitGid) and are copies of each other (same name, kind and size).
  // Only those lines add up. Two lines that merely share a name ("3 framed prints" Qty 1 + Qty 2, or different sizes) are never combined, so an undercount can't look complete.
  const GID_OK = /^m[a-z0-9]{6,24}$/;
  const sameLine = (a, b) => String(a.name || '').trim().toLowerCase() === String(b.name || '').trim().toLowerCase() && String(a.kind || '') === String(b.kind || '') && ['w', 'd', 'h'].every((k) => String(a[k] ?? '') === String(b[k] ?? ''));
  const splitGroupQty = (it) => {
    const gid = it && typeof it.splitGid === 'string' && GID_OK.test(it.splitGid) ? it.splitGid : '';
    if (!gid) return qtyOf(it);
    return items.filter((x) => x && x.custom && x.splitGid === gid && sameLine(x, it)).reduce((a, x) => a + qtyOf(x), 0);
  };
  // Backstop: a piece whose description signals several pieces, and that no check covers, is an unanswered notice.
  try {
    items.slice(0, 100).forEach((it, i) => {
      if (checks.length >= 60) return;
      if (checks.some((c) => c.piece <= i + 1 && i + 1 < c.piece + c.pieces)) return;
      let desc, r;
      if (pal) { if (!it.custom) return; desc = String(it.name || '').trim(); r = desc && CADMulti.detect(desc, { skipSets: !(['Wall Decor', 'Wall sculptures', 'Tapestries & textiles', 'Mirror'].includes(it.kind) || /^(painting|photograph|print|drawing|canvas|poster|wall art)/i.test(String(it.kind || ''))) }); if (r && r.n && r.kind !== 'panels' && r.kind !== 'list' && (r.n === qtyOf(it) || r.n === splitGroupQty(it))) return; } // a count above one line's Qty is covered only when the page marked these lines as one split (99 + 51 = 150); two lines that merely share a name are judged one by one (round 3d)
      else { if (it.type === 'custom') return; desc = String(it.description || '').trim(); r = desc && CADMulti.detect(desc, { skipSets: it.type === 'furniture' || it.type === 'decor' }); if (r && r.n != null && /\(set of (\d+)\)/i.test(String(it.furnitureKind || '')) && it.type === 'furniture') r = null; }
      if (!r) return;
      checks.push({ id: 'srv' + (i + 1), piece: i + 1, pieces: 1, choice: 'ignored', kind: String(r.kind || '').slice(0, 12), n: r.n || null, min: r.min || null, over: 0, included: 1, cap: pal ? 99 : 60, partial: false, desc: desc.slice(0, 200), valueTbc: [], server: true });
    });
  } catch (_) { /* ignore */ }
  return checks;
};
const multiItemField = (b, label) => {
  const checks = multiChecksFrom(b, label);
  if (CADMulti.flagged(checks).length) return { multiItemCheck: { dismissed: true, text: CADMulti.flagLine(checks, { label }).slice(0, 600), checks, hold: CADMulti.needsHold(checks) } };
  if (b.multi_item_dismissed === true) return { multiItemCheck: { dismissed: true, text: String(b.multi_item_text || '').replace(/[\r\n]+/g, ' ').slice(0, 300), ...(checks.length ? { checks } : {}) } }; // old browser page
  return checks.length ? { multiItemCheck: { dismissed: false, text: '', checks, hold: false } } : {};
};
const DRAFTS = require('./lib/drafts');
// Abandoned-order capture (Chad t2277u): a new order marks the client's saved draft as submitted (never contacts anyone).
const draftSubmitted = (order, b) => { try { DRAFTS.markSubmitted({ ...order, captureId: b && typeof b.captureId === 'string' ? b.captureId : '' }); } catch (e) { console.error('drafts: submit mark failed', e.message); } };

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
// Admin access needs a strong ADMIN_KEY from the environment. No default: unset, short, or the old public
// 'cad-admin' value turns admin off entirely (orders, CSV, approvals, outbox).
const ADMIN_KEY = String(process.env.ADMIN_KEY || '');
const ADMIN_ON = ADMIN_KEY.length >= 16 && ADMIN_KEY !== 'cad-admin';
if (!ADMIN_ON) console.warn('Admin is OFF: set ADMIN_KEY to a long random value (16+ characters) to turn it on.');
// TEST_MODE=1 allows the mock card / ACH / Apple Pay / Google Pay path (no real money). Without it, and without
// Stripe, payments are refused instead of silently confirming jobs.
// LIVE_PAYMENTS=1 is the one-step go-live switch (Chad t2127u): real Stripe payments (live key required) and no mock payments for
// real orders even if TEST_MODE is still set. Test orders (GUARDS.liveTestCheckout: 555 phone, QA test emails, "TEST ORDER" /
// "not a real job") still get the no-charge test checkout and go to the TEST copy of the sheet (Chad, Nov 30 2026).
const LIVE = require('./lib/live-mode');
const GUARDS = require('./lib/golive-guards');
const TEST_MODE = !LIVE.on() && /^(1|true|yes)$/i.test(String(process.env.TEST_MODE || ''));
const storage = require('./lib/storage');
const { TYPES, framingErrors, itemLine, isHungItem, routeDecorMirror, expandPieces, hasMultiQty, legacyQtyRecord, legacyNote, piecesOf, pieceLabel, MAX_PIECES } = require('./lib/itemtypes');
const DISCOUNTS = require('./lib/discounts');
const ACCESS = require('./public/access');
const VALID = require('./public/validate');
const ORDERS = path.join(storage.dir('data'), 'orders.json');
const CUSTOMERS = path.join(storage.dir('data'), 'customers.json');

// Stripe: test keys only, unless LIVE_PAYMENTS=1, which accepts only live keys (sk_live_ / rk_live_) and refuses test keys.
let stripe = null;
const key = process.env.STRIPE_SECRET_KEY || '';
const keyProblem = LIVE.keyProblem(key);
if (key && !keyProblem) stripe = require('stripe')(key);
else if (key) console.warn('STRIPE_SECRET_KEY refused: ' + keyProblem);
if (LIVE.on()) LIVE.startupProblems(key).forEach((p) => console.error('LIVE_PAYMENTS=1 but ' + p));
console.log(stripe ? `Payments: Stripe Checkout (${LIVE.on() ? 'LIVE, real money' : 'TEST mode'}) — card + ACH` : TEST_MODE ? 'Payments: MOCK (TEST_MODE=1) — card + ACH' : 'Payments: OFF (no usable Stripe key and TEST_MODE is not set)');

// Older saved orders may carry a quantity on a piece. Reading them expands that into separate pieces (one entry = one piece), so nothing downstream ever sees qty > 1.
// A stored order is never silently converted: the original entry (with its quantity) is kept in order.legacyQty and the order is flagged
// "needs manual review" for the team. Its saved quote and payment are untouched.
const migratePieces = (o) => {
  if (o && !o.partnerOrder && hasMultiQty(o.items)) {
    if (!o.legacyQty) o.legacyQty = legacyQtyRecord(o.items);
    o.needsManualReview = true;
    o.manualReviewReason = o.manualReviewReason || 'Legacy quantity: ' + legacyNote(o.legacyQty) + '. Original entry kept in legacyQty. Please confirm each piece\u2019s details and value with the customer.';
    o.items = expandPieces(o.items);
  }
  return o;
};
const load = () => (fs.existsSync(ORDERS) ? JSON.parse(fs.readFileSync(ORDERS, 'utf8')).map(migratePieces) : []);
const save = (orders) => fs.writeFileSync(ORDERS, JSON.stringify(orders, null, 2));
const findOrder = (id) => load().find((o) => o.id === id);
const update = (id, fn) => { const all = load(); const o = all.find((x) => x.id === id); if (!o) return null; fn(o); save(all); return o; };

const loadCustomers = () => (fs.existsSync(CUSTOMERS) ? JSON.parse(fs.readFileSync(CUSTOMERS, 'utf8')) : {});
const saveCustomers = (c) => fs.writeFileSync(CUSTOMERS, JSON.stringify(c, null, 2));

const canonicalHost = require('./lib/canonical-host');
const app = express();
app.set('trust proxy', 1); // behind Render's proxy: req.ip is the real visitor IP (per-visitor staff-code rate limit)
// Keep this ordering app out of search results. Set on every response (HTML, static files, API, 404s).
// robots.txt still allows crawling so Google can see the noindex and drop the pages.
app.use((req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });
// Branded domain: inert until CANONICAL_HOST is set. Never redirects POST or /api/* (health check, Stripe webhook).
app.use((req, res, next) => {
  const to = canonicalHost.target(req, process.env.CANONICAL_HOST);
  if (!to) return next();
  res.redirect(301, to);
});
// Stripe webhook (raw body for the signature check). Marks the order paid and confirmed even if the customer never returns to the site.
app.use('/api/stripe/webhook', require('./lib/qa-sandbox-webhook'));
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET || '';
  if (!stripe || !secret) return res.status(503).json({ error: 'webhook not configured' });
  let evt;
  try { evt = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), secret); } catch (e) { return res.status(400).json({ error: 'bad signature' }); }
  // Live and test never mix (Chad t2127u): a test-mode event is ignored on the live site and a live event on the test site.
  if (typeof evt.livemode === 'boolean' && evt.livemode !== LIVE.on()) return res.json({ received: true, ignored: 'mode mismatch' });
  // Idempotency (round table): Stripe can deliver the same event more than once. Each event id is processed once; a repeat does
  // nothing (no second schedule row, no second alert or email).
  if (!GUARDS.claimEvent(evt)) return res.json({ received: true, duplicate: true });
  let result;
  try { result = stripeEventHandle(evt); } catch (e) { GUARDS.releaseEvent(evt); console.error('stripe webhook failed', evt.id, e.message); return res.status(500).json({ error: 'processing failed, Stripe will retry' }); }
  res.json({ received: true, ...(result || {}) });
});
function stripeEventHandle(evt) {
  const hit = STRIPE_CO.orderFromEvent(evt);
  const cur = hit && findOrder(hit.orderId);
  // A session that paid less than the amount due now never confirms the job; the team is alerted.
  if (cur && hit && hit.payment && !hit.failed && cur.quote && Number(hit.payment.amount || 0) + 0.005 < Number(cur.quote.dueNow || 0)) {
    if (cur.alerted && cur.alerted['mismatch:' + hit.payment.ref]) return { ignored: 'amount mismatch' };
    update(cur.id, (x) => { x.alerted = { ...(x.alerted || {}), ['mismatch:' + hit.payment.ref]: new Date().toISOString() }; });
    teamAlert(`PAYMENT AMOUNT MISMATCH: ${cur.id}`, `Stripe reports $${Number(hit.payment.amount).toFixed(2)} for order ${cur.id}, but $${Number(cur.quote.dueNow).toFixed(2)} is due. The job was NOT confirmed. Please check the payment in Stripe.`);
    return { ignored: 'amount mismatch' };
  }
  if (cur && hit.failed) {
    const fk = 'achfail:' + ((hit.session && hit.session.id) || '');
    if (cur.alerted && cur.alerted[fk]) return;
    update(cur.id, (x) => { x.alerted = { ...(x.alerted || {}), [fk]: new Date().toISOString() }; });
    // Bank payment failed after processing: never shown as paid; the team follows up.
    if (cur.payment && cur.payment.status === 'ach_processing') { update(cur.id, (x) => { x.payment = { ...x.payment, status: 'failed', failedAt: new Date().toISOString() }; x.statusNote = 'Bank payment failed after processing.'; }); sheetSync.enqueue(cur.id, 'payment'); }
    teamAlert(`BANK PAYMENT FAILED: ${cur.id}`, `Stripe reports the bank (ACH) payment for order ${cur.id} failed. The booking is not paid. Please contact the client.`);
  } else if (cur && cur.status === 'confirmed' && cur.payment && cur.payment.status === 'ach_processing' && hit.payment.status === 'paid') {
    // ACH cleared: only now does it become PAID (schedule row updated too).
    update(cur.id, (x) => { x.payment = { ...x.payment, status: 'paid', achPending: false, settledAt: new Date().toISOString() }; delete x.statusNote; });
    sheetSync.enqueue(cur.id, 'payment');
  } else if (cur) {
    if (evt.livemode === true && cur.status !== 'confirmed' && GUARDS.isQa(cur)) teamAlert(`CHECK: live payment on a QA-marked order ${cur.id}`, `Stripe reports a LIVE payment for order ${cur.id}, which looks like a QA order (${GUARDS.qaMarkers(cur).join(', ')}). The site never creates live checkouts for QA orders, so please check this payment in Stripe and refund it if it is not a real job.`);
    finalize(hit.orderId, hit.payment);
  }
}
app.use(express.json({ limit: '2mb' }));
// Defensive input hygiene (audit Nov 18): clamp any one text value to 5,000 characters and refuse a body that is not a JSON object,
// so a pasted novel or a stray null can never reach the pricing code or the stored order.
const clampText = (v, depth = 0) => {
  if (typeof v === 'string') { const t = v.trim(); return t.length > 5000 ? t.slice(0, 5000) : t; }
  if (depth > 8 || v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => clampText(x, depth + 1));
  const o = {}; Object.keys(v).forEach((k) => { if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') o[k] = clampText(v[k], depth + 1); }); return o;
};
app.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  if (req.is('application/json') && req.body !== undefined) {
    if (req.body === null || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    else req.body = clampText(req.body);
  }
  next();
});
// Access answers (ground / steps / stairs / elevator) are mapped onto the legacy stair fields before pricing or booking.
app.use((req, _res, next) => {
  const b = req.body;
  if (b && typeof b === 'object') ['pickup', 'dropoff'].forEach((k) => { if (b[k] && typeof b[k] === 'object') ACCESS.normalize(b[k]); });
  // "Same as me" contact: the role is the booker's own "I am a…" answer. Any role the client sent is ignored, and with
  // no "I am a…" answer the role stays empty so validation refuses it (no silent default).
  if (b && typeof b === 'object') ['pickup', 'dropoff'].forEach((k) => {
    const a = b[k];
    if (!a || typeof a !== 'object' || !a.sameAsMe) return;
    a.contactRole = String((b.contact && b.contact.clientType) || '').trim().slice(0, 60);
    a.contactRoleOther = '';
    a.contactRoleFrom = 'booker';
  });
  next();
});
// N9 (Dec 10 2026): a staff test link carries its token in the address (#staffTest=..., a fragment; old ?staffTest= links too); never send the address in a Referer header.
// Also set by <meta name="referrer" content="no-referrer"> on both pages (index.html, palomas/index.html).
// Authenticated checker requests run in a separate process before any live handler or upload.
if (process.env.CAD_QA_SANDBOX !== '1') app.use(require('./lib/qa-sandbox').createSandbox().middleware);

app.use((req, res, next) => { res.setHeader('Referrer-Policy', 'no-referrer'); next(); });
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(storage.dir('uploads')));

const upload = multer({
  storage: multer.diskStorage({
    destination: storage.dir('uploads'),
    filename: (_, f, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${path.extname(f.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 12 * 1024 * 1024, files: 10 },
  fileFilter: (_, f, cb) => cb(null, /^image\//.test(f.mimetype)),
});

app.get('/api/config', (_, res) => res.json({
  // phone, phoneNorth, and phoneSouth stay in config.js for internal use only and are not sent to the browser.
  company: (({ phone, phoneNorth, phoneSouth, ...pub }) => pub)(config.company), services: OFFERED_SERVICES, timePrefs: config.scheduling.timePrefs,
  payment: config.payment,
  dedicated: DEDICATED.publicRules(), // dates only; the fee rules stay on the server
  pricing: {
    quoteMultiplierMin: config.pricing.quoteMultiplierMin,
    quoteMultiplierMax: config.pricing.quoteMultiplierMax,
    displayFrom, furnitureKinds: FURNITURE_KINDS, decorKinds: DECOR_KINDS,
    decorKindGroups: config.pricing.furniture.decorKindGroups,
    accentsKind: config.pricing.furniture.accents.label,
    accentsKinds: config.pricing.furniture.accents.kinds,
    hungDecor: config.pricing.furniture.hungDecor,
    quoteHang: config.pricing.furniture.quoteHang,
    wallDecorKinds: config.pricing.furniture.wallDecorKinds,
    sizeLabels: config.pricing.furniture.sizeLabels,
    valuationRate: config.pricing.valuation.rate,
    wallArtWeight: config.pricing.wallArtWeight, hangHardware: config.pricing.hangHardware, hangInstall: config.pricing.hangInstall, hangHeightTiers: config.pricing.hangHeightTiers,
    trailer: config.trailer,
  },
  stripe: !!stripe, livemode: !!stripe && LIVE.on(), stripeTestMode: !!stripe && key.startsWith('sk_test_'), testMode: !stripe && TEST_MODE, notice: config.pricing.exampleRatesNotice,
}));
app.post('/api/upload', upload.array('photos', 10), (req, res) => res.json({ files: (req.files || []).map((f) => `/uploads/${f.filename}`) }));
app.post('/api/quote', async (req, res) => {
  try {
    const problem = require('./lib/quote-validate').quoteRequestProblem(req.body);
    if (problem) return res.status(400).json({ error: problem, validation: true });
    try { await require('./lib/dedicated-fee').prefetch(req.body); } catch (_) { /* dedicated fallback estimate */ }
    const q = quote(req.body);
    require('./lib/quote-validate').applyCustomerQuoteGates(req.body, q);
    const u = installUpsell(req.body);
    if (u && u.show) q.installUpsell = { amount: u.amount, asLittle: !!u.asLittle };
    // Chad t2486u: remember the latest price this draft was shown, for the ABANDONED CART tab.
    try { if (req.body && typeof req.body.captureId === 'string') DRAFTS.recordQuote(req.body.captureId, req.body, q, 'cad'); } catch (e) { console.error('drafts: quote capture failed', e.message); }
    res.json(q);
  } catch (e) {
    console.error('quote failed', e && e.message);
    if (!res.headersSent) res.status(400).json({ error: 'We couldn’t price that quote. Check the hanging height, or leave it blank, and try again.', validation: true });
  }
});
const eventLog = [];
app.post('/api/events', (req, res) => {
  const name = String((req.body && req.body.name) || '').slice(0, 80);
  if (!name) return res.status(400).json({ ok: false });
  const ev = { name, at: new Date().toISOString() };
  if (TEST_MODE) ev.meta = (req.body && req.body.meta) || {};
  eventLog.push(ev);
  if (eventLog.length > 500) eventLog.shift();
  res.json({ ok: true });
});
app.get('/api/events', (req, res) => {
  if (!TEST_MODE) return res.status(404).end();
  res.json({ events: eventLog });
});
app.post('/api/install-visit-fit', (req, res) => {
  try { res.json(installVisitFit(req.body || {})); }
  catch (e) { res.json({ ok: true }); } // never block the booking on a checker failure
});
// The public site has no member rate any more (Chad, Nov 19 2026), so there is no member-code endpoint, and any member flag or code
// sent with an order is ignored by the pricing engine. Discount codes are checked here, on the server only.
const discountTries = new Map(); // ip -> recent misses (guessing guard: 12 wrong codes per 10 minutes)
app.post('/api/discount-code', async (req, res) => {
  const b = req.body || {};
  const ip = req.ip || 'x', now = Date.now();
  const hits = (discountTries.get(ip) || []).filter((t) => now - t < 600000);
  if (hits.length >= 12) return res.status(429).json({ valid: false, message: 'Too many tries. Please wait a few minutes, or reach us through our Contact Us page at californiaartdelivery.com/pages/contact.' });
  const code = DISCOUNTS.norm(b.code);
  if (!code) return res.status(400).json({ valid: false, message: 'Enter a discount code.' });
  const hit = DISCOUNTS.lookup(code);
  if (!hit.ok) { hits.push(now); discountTries.set(ip, hits); return res.json({ valid: false, code, message: 'That code isn’t valid. Please check it and try again.' }); }
  // Price the order with the code, so the customer sees exactly what it does (the amount itself always comes from the server).
  const order = (b.order && typeof b.order === 'object') ? { ...b.order, discountCode: hit.code } : null;
  if (order) { try { await require('./lib/dedicated-fee').prefetch(order); } catch (_) { /* dedicated fallback estimate */ } }
  const q = order ? require('./lib/quote-validate').applyCustomerQuoteGates(order, quote(order)) : null;
  const d = q && q.discount;
  res.json({
    valid: true, code: hit.code, type: hit.row.type, description: DISCOUNTS.describe(hit.row),
    amount: d ? d.amount : 0, note: d ? (d.note === 'invalid' ? '' : d.note) : '',
    message: d && d.amount > 0 ? `Code ${hit.code} applied: −$${d.amount.toFixed(2)}.` : `Code ${hit.code} accepted. ${d && d.note && d.note !== 'invalid' ? d.note : DISCOUNTS.describe(hit.row) + '.'}`,
  });
});
app.post('/api/verify-address', async (req, res) => {
  const b = req.body || {};
  const out = await require('./lib/address-verify').verifyAddress(b.address || b, { skipGeocode: process.env.SKIP_GEOCODE === '1' });
  res.json(out);
});
app.post('/api/availability', async (req, res) => {
  const o = req.body;
  const svc = SERVICES[o.service] || SERVICES.pickup_delivery;
  const badAddr = badAddresses(o, svc);
  if (badAddr.length) return res.status(400).json({ error: 'Please check the ' + badAddr.join(' and ') + ' address: a street number, a city and a 5-digit ZIP code are required. No route was assigned.', invalid: badAddr, days: [], rush: [] });
  const conflicts = [];
  if (svc.needsPickup && sched.routeConflict(o.pickup)) conflicts.push({ where: 'pickup', ...sched.routeConflict(o.pickup, 'pickup') });
  if (svc.needsDropoff && sched.routeConflict(o.dropoff)) conflicts.push({ where: 'dropoff', ...sched.routeConflict(o.dropoff, svc.needsPickup ? 'delivery' : null) });
  if (conflicts.length) return res.status(400).json({ error: conflicts[0].message, invalid: conflicts.map((c) => c.where), conflict: true, days: [], rush: [], requestQuote: true, prompt: 'Request a quote' });
  const verify = await require('./lib/address-verify').verifyLegs(o.pickup, o.dropoff, !!svc.needsPickup, { skipGeocode: process.env.SKIP_GEOCODE === '1' });
  const quoteBy = require('./lib/business-days').quoteReplyBy();
  const verifyMeta = (extra = {}) => {
    if (!(verify.quote || !verify.ok)) return extra;
    return {
      quote: true, requestQuote: true, unverified: true, prompt: 'Send quote request', legs: verify.legs, quoteBy,
      error: verify.message || 'We couldn’t fully verify this address. You can still pick preferred route days; this will be a quote request and nothing is charged until approved.',
      ...extra,
    };
  };
  if (!verify.offerDates) {
    return res.json({ days: [], rush: [], ...verifyMeta({ error: verify.message || 'We couldn’t verify this address. Request a quote and we’ll confirm it by hand.' }) });
  }
  if (sched.calendarUnavailable()) {
    return res.json({ days: [], rush: [], quote: true, requestQuote: true, prompt: 'Send quote request', calendarUnavailable: true, quoteBy, error: 'Live schedule data isn’t available right now. Request a quote and we’ll confirm dates by hand.' });
  }
  // leg=dropoff: delivery dates for the delivery address, on or after the pickup date (same-day only when both zones are served that day).
  if (o.leg === 'dropoff' && o.dropoff && o.schedule && o.schedule.date) {
    const pu = o.pickup || {};
    const days = sched.availableDeliveryDays(o.dropoff, pu, o.schedule.date, o, config.scheduling.browseCount);
    return res.json(verifyMeta({ region: sched.regionFor(o.dropoff), zone: sched.zoneFor(o.dropoff), area: sched.customerAreaName(sched.zoneFor(o.dropoff), sched.regionFor(o.dropoff)), days, rush: [] }));
  }
  const first = svc.needsPickup ? o.pickup : o.dropoff;
  const addr = first && (first.zip || first.city) ? first : o.dropoff;
  const region = sched.regionFor(addr);
  const zone = sched.zoneFor(addr);
  // leg=pairs (Chad, Nov 21 2026): pickup AND delivery days on one screen. Nothing new is decided here: pickup days are the normal
  // list above, and the delivery days valid for a pickup P are exactly what leg=dropoff returns for P (and what scheduleErrors
  // accepts): route days for the delivery address on or after P. `pairs` lists them per pickup, so either date can be picked first.
  if (o.leg === 'pairs' && svc.needsPickup && svc.needsDropoff && o.dropoff) {
    const puDays = sched.availablePickupDays(addr, o.dropoff, { order: o, count: config.scheduling.browseCount });
    const rush = (config.scheduling.rushEnabled ? sched.rushDays(addr, new Date(), 7, o) : []).filter((d) => sched.canPairPickupDelivery(d.date, addr, o.dropoff, o));
    const all = [...puDays, ...rush].map((d) => d.date).sort();
    const dRegion = sched.regionFor(o.dropoff), dZone = sched.zoneFor(o.dropoff);
    const out = { region, zone, area: sched.customerAreaName(zone, region), days: puDays, rush, delivery: { region: dRegion, zone: dZone, area: sched.customerAreaName(dZone, dRegion), days: [] }, pairs: {} };
    // Dedicated on one side (Chad, Nov 25 2026): the other side picks from its plain route days (scheduleErrors checks the same lists).
    out.pickupAny = sched.availableDays(addr, { order: o, count: config.scheduling.browseCount });
    out.deliveryAny = sched.availableDays(o.dropoff, { order: o, count: config.scheduling.browseCount });
    Object.assign(out, dedicatedView(addr, o.dropoff));
    if (!all.length) { out.delivery.days = out.deliveryAny; return res.json(verifyMeta(out)); }
    // One scan of the delivery address's route days from the first pickup; each later pickup starts further down the same list.
    const baseDel = sched.availableDays(o.dropoff, { from: new Date(all[0] + 'T12:00:00Z'), leadTime: 0, count: config.scheduling.browseCount, order: o });
    const delFrom = (iso) => sched.availableDeliveryDays(o.dropoff, addr, iso, o, config.scheduling.browseCount, { base: baseDel });
    const fromFirst = delFrom(all[0]);
    // The column runs from the first pickup through every delivery day in the browse range (each pickup keeps the same
    // choices leg=dropoff would show it).
    out.delivery.days = fromFirst;
    const col = new Set(out.delivery.days.map((d) => d.date));
    all.forEach((p) => { out.pairs[p] = delFrom(p).map((d) => d.date).filter((d) => col.has(d)); });
    return res.json(verifyMeta(out));
  }
  const pairWith = svc.needsPickup && svc.needsDropoff ? o.dropoff : null;
  res.json(verifyMeta({
    region, zone, area: sched.customerAreaName(zone, region),
    days: pairWith ? sched.availablePickupDays(addr, pairWith, { order: o, count: config.scheduling.browseCount }) : sched.availableDays(addr, { order: o, count: config.scheduling.browseCount }),
    rush: (config.scheduling.rushEnabled ? sched.rushDays(addr, new Date(), 7, o) : []).filter((d) => !pairWith || sched.canPairPickupDelivery(d.date, addr, pairWith, o)),
    ...(svc.needsPickup ? dedicatedView(addr, o.dropoff) : dedicatedView(null, addr)),
  }));
});

// Route-aware time windows for the chosen date(s) (lib/route-windows.js). Read-only; the browser grays the windows that don't fit.
app.post('/api/time-windows', (req, res) => {
  const o = req.body || {};
  const svc = SERVICES[o.service] || SERVICES.pickup_delivery;
  const RW = require('./lib/route-windows');
  const sc = o.schedule || {};
  const iso = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? String(x) : '');
  const pu = iso(sc.date), de = iso(sc.deliveryDate);
  const opts = { order: o, puPref: RW.prefList(sc.timePref), delPref: RW.prefList(sc.deliveryTimePref) };
  if (svc.needsPickup && svc.needsDropoff) {
    if (pu && de) { const r = RW.pair(o.pickup, o.dropoff, pu, de, opts); return res.json({ pickup: { date: pu, ...RW.publicView(r.pickup) }, delivery: { date: de, ...RW.publicView(r.delivery) }, sameDay: r.sameDay }); }
    return res.json({ pickup: pu ? { date: pu, ...RW.publicView(RW.evaluate(o.pickup, pu, opts)) } : null, delivery: de ? { date: de, ...RW.publicView(RW.evaluate(o.dropoff, de, opts)) } : null, sameDay: false });
  }
  const addr = svc.needsPickup ? o.pickup : o.dropoff;
  res.json({ pickup: pu ? { date: pu, ...RW.publicView(RW.evaluate(addr, pu, opts)) } : null, delivery: null, sameDay: false });
});
// Atomic slot hold (lib/holds.js): the date(s) are reserved while the client pays; an uncertain/full date refuses cleanly.
// TEAM LIVE FREE TEST (Chad t2481u): an order with the free team code never takes a route slot (it goes to the TEST copy only).
const teamFreeLive = (o) => !!(o && o.discountCode && DISCOUNTS.isTeamFreeLive(o.discountCode));
function holdSlots(order, link) {
  if (teamFreeLive(order)) return { ok: true, teamFreeLive: true };
  if (order && order.qaChecker === true) return { ok: true, qaChecker: true };
  const svc = SERVICES[order.service] || {};
  const need = {};
  const add = (iso) => { if (iso) need[iso] = (need[iso] || 0) + 1; };
  if (svc.shipping || !order.schedule || !order.schedule.date) return { ok: true };
  // Dedicated sides run on their own van, so they don't take a route slot.
  const ds = DEDICATED.sides(order);
  if (!(svc.needsPickup ? ds.pickup : ds.delivery)) add(order.schedule.date);
  if (svc.needsPickup && svc.needsDropoff && !ds.delivery) add(order.schedule.deliveryDate || order.schedule.date);
  if (!Object.keys(need).length) return { ok: true };
  // En-route East Bay stops (Chad t2096u) also take one of that date's en-route slots; checked in the same atomic reserve.
  const enNeed = {}, enRule = {};
  for (const [iso, addr] of sched.orderLegs(order)) { const r = sched.isEnRouteStop(addr, iso); if (r) { enNeed[iso] = (enNeed[iso] || 0) + 1; enRule[iso] = r; } }
  const tags = Object.keys(enNeed).length ? { enroute: { need: enNeed, remainingFor: (iso) => sched.enRouteLeft(iso, order.id, enRule[iso]) } } : null;
  return require('./lib/holds').reserve(order.id, need, (iso, heldOthers) => require('./lib/sheet-days').capacityLeft(iso, heldOthers), { link, tags });
}

const RULES = require('./lib/date-guard-rules');
const DEDICATED = require('./lib/dedicated-fee');
// Instant heads-up to the CAD inbox (through the schedule bridge). Never blocks or fails an order.
const teamAlert = async (subject, body, o, opts = {}) => {
  if (o && o.qaChecker === true) return { ok: true, skipped: 'qa-checker' };
  const testAlert = o ? require('./lib/schedule').isTestOrder(o) : TEST_MODE;
  const subj = (testAlert && !opts.noPrefix ? '[TEST SITE] ' : '') + subject; // opts.noPrefix: the subject must read exactly as written (POSSIBLE REAL CLIENT alerts)
  try {
    const r = await sheetSync.alert(subj, body);
    if (o && o.id) {
      try { update(o.id, (x) => { x.teamAlert = { ok: !!(r && r.ok), at: new Date().toISOString(), error: (r && r.error) || '', to: require('./lib/sheets-sync').CONTACT_ALERT }; }); } catch (_) {}
    }
    if (!(r && r.ok)) console.error('teamAlert failed:', subj, r && r.error);
    return r || { ok: false, error: 'no result' };
  } catch (e) {
    console.error('teamAlert failed:', subj, e.message);
    if (o && o.id) {
      try { update(o.id, (x) => { x.teamAlert = { ok: false, at: new Date().toISOString(), error: e.message }; }); } catch (_) {}
    }
    return { ok: false, error: e.message };
  }
};
const PAY_LATER_METHODS = ['card', 'cash', 'check'];
const PAY_LATER_WORD = { card: 'card', cash: 'cash', check: 'check' };
const longDayPT = (iso) => (iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : 'date to be set');
function payLaterAlertText(o) {
  const c = o.contact || {}, sc = o.schedule || {}, info = o.partnerInfo || {}, q = o.quote || {};
  const m = PAY_LATER_WORD[(o.payment || {}).preferred] || 'card';
  const Z = (config.payment && config.payment.zelle) || {};
  const amt = Number(q.total || 0);
  const subject = `PAYMENT STILL NEEDS TO BE COLLECTED: ${o.id} (client prefers ${m})`;
  const body = [
    `${o.id} was booked through the Paloma's link without payment. The client was told they are booked, and they are.`,
    '',
    `Client: ${c.name || ''}`,
    `Phone: ${schedule.tidyPhone(c.phone || '') || c.phone || ''}`,
    `Email: ${c.email || ''}`,
    `Pickup: ${longDayPT(sc.date)} (${info.pickupLocation || 'Paloma\'s'})`,
    `Delivery: ${longDayPT(sc.deliveryDate || sc.date)} (${[(o.dropoff || {}).city, (o.dropoff || {}).zip].filter(Boolean).join(' ')})`,
    `Amount due: $${amt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    `Client prefers: ${m}`,
    `Placed by: ${info.placedBy || ''} (Paloma's)`,
    '',
    'What to do:',
    `1. Call the client to finalize the booking and collect payment: Zelle preferred (${Z.email || 'contact@californiaartdelivery.com'}; match by the sender's name and amount), or card.`,
    '2. Only if the client insists: cash or check at delivery. Note it in Payment Notes so the driver collects it.',
    '3. Then update Payment Status, Pymnt method and Payment Notes on the schedule.',
  ].join('\n');
  return { subject, body };
}
function payLaterAlert(o) {
  if (!o) return;
  const { subject, body } = payLaterAlertText(o);
  update(o.id, (x) => { x.payLaterAlert = { subject, at: new Date().toISOString() }; });
  return teamAlert(subject, body, o);
}
function quoteAlertWhy(o) {
  const why = [];
  if (o.unverifiedAddress) why.push('unverified address');
  if (o.quoteOnly && !o.unverifiedAddress) why.push('customer requested a quote');
  if (o.customDate) why.push('custom date / off the regular route');
  if (o.rush) why.push('rush');
  if (o.dedicated) why.push('dedicated trip');
  if (o.sizeCheckQuote) why.push('size check');
  if ((o.quote && o.quote.trailerClearance) || TRAILER.orderNeedsCustomQuote(o)) why.push('piece requires a custom quote');
  ((o.review || {}).reasons || []).forEach((r) => { if (r && r.text && !why.includes(r.text)) why.push(r.text); });
  if (!why.length) why.push('team quote');
  return why;
}
const reviewAlert = (o) => {
  const pu = o.pickup || {}, de = o.dropoff || {};
  const cities = [pu.city && ('pickup ' + pu.city), de.city && ('delivery ' + de.city)].filter(Boolean).join(' → ') || 'cities not given';
  const why = quoteAlertWhy(o);
  const level2 = require('./lib/level2').tag(o);
  const addr = (a) => (a && (a.street || a.city || a.zip) ? [a.street, a.unit, a.city, a.state, a.zip].filter(Boolean).join(', ') : '');
  const subject = `CUSTOM QUOTE REQUIRED: ${o.id} (${((o.review || {}).kinds || []).join(', ') || why[0] || 'quote'})`;
  const body = [
    'CUSTOM QUOTE REQUIRED',
    `Order ${o.id} is a quote request, not a confirmed job. Nothing has been charged.`,
    'Please provide a custom quote to the client.',
    'The details are on the ABANDONED CARTS (Schedule Format) tab, flagged CUSTOM QUOTE REQUIRED in ALL CAPS.',
    `Pickup / delivery: ${cities}`,
    addr(pu) ? `Pickup address: ${addr(pu)}` : '',
    addr(de) ? `Delivery address: ${addr(de)}` : '',
    (pu.zip || de.zip) ? `ZIPs: ${[pu.zip, de.zip].filter(Boolean).join(' → ')}` : '',
    `Client: ${(o.contact || {}).name || ''} ${(o.contact || {}).phone || ''} ${(o.contact || {}).email || ''}`,
    `Service: ${o.serviceLabel || o.service || ''}`,
    `Preferred date(s): ${(o.schedule || {}).date || 'none'}${(o.schedule || {}).deliveryDate ? ' / delivery ' + o.schedule.deliveryDate : ''}`,
    `Why it's a quote: ${why.join('; ')}`,
    level2 ? `Install level: ${level2.note}` : '',
    `Estimate: ${require('./lib/abandoned-sched').estimateText(o)}`,
    'Pieces:',
    ...piecesOf(o).map((it, i) => '  ' + require('./lib/itemtypes').pieceDetail(it, i)),
    o.needsManualReview ? `NEEDS MANUAL REVIEW: ${o.manualReviewReason}` : '',
    o.discountCode ? `Discount code: ${o.discountCode}${(o.quote && o.quote.discount && o.quote.discount.amount) ? ' (−$' + o.quote.discount.amount.toFixed(2) + ' at the regular price)' : ''}` : '',
    o.protectionDeclined ? 'Customer DECLINED declared value protection.' : '',
  ].filter((line) => line !== '').join('\n');
  return teamAlert(subject, body, o);
};

// Quote / pencil-in requests (Chad t2694u): team email + ABANDONED CARTS (Schedule Format) tab. No /admin
// link and no PENDING row on SCHEDULE 2026 — confirmed/paid orders stay on the SCHEDULE; quotes do not.
async function acceptQuoteRequest(order, b) {
  draftSubmitted(order, b);
  await reviewAlert(order);
  const tagged = { ...order, captureId: b && typeof b.captureId === 'string' ? b.captureId : (order.captureId || '') };
  try {
    const r = await DRAFTS.pushQuoteRequest(tagged, { why: quoteAlertWhy(order) });
    if (order && order.id) {
      try { update(order.id, (x) => { x.quoteSheet = { ok: !!(r && r.ok), at: new Date().toISOString(), error: (r && r.error) || '', tab: 'ABANDONED CARTS (Schedule Format)', draftId: (r && r.draftId) || '', rows: (r && r.written) || null }; }); } catch (_) {}
    }
    if (!(r && r.ok)) {
      const draftId = (r && r.draftId) || order.id;
      let onSheet = null;
      try { onSheet = await DRAFTS.quoteDraftOnSheet(draftId, schedule.isTestOrder(order)); } catch (_) { onSheet = null; }
      if (onSheet) {
        try { update(order.id, (x) => { x.quoteSheet = { ok: true, at: new Date().toISOString(), error: '', tab: 'ABANDONED CARTS (Schedule Format)', draftId, rows: onSheet.rows || null, alreadyOnSheet: true }; }); } catch (_) {}
        return { ok: true, draftId, written: [{ id: draftId, rows: onSheet.rows }], alreadyOnSheet: true };
      }
      await teamAlert(
        `ALERT: quote request ${order.id} is NOT on the ABANDONED CARTS tab yet`,
        `Order ${order.id} could not be written to the ABANDONED CARTS (Schedule Format) tab.\nLast error: ${(r && r.error) || 'not ok'}\nThe server will keep retrying. If it does not appear, please add it by hand on that tab (not on SCHEDULE 2026 until it is confirmed and paid).\n\nClient: ${(order.contact || {}).name || ''} | ${(order.contact || {}).phone || ''} | ${(order.contact || {}).email || ''}\nWhy it's a quote: ${quoteAlertWhy(order).join('; ')}`,
        order
      );
      try { DRAFTS.markQuoteAlerted(order.id, draftId); } catch (_) {}
      try { update(order.id, (x) => { if (x.quoteSheet) x.quoteSheet.alertedAt = new Date().toISOString(); }); } catch (_) {}
    }
    return r;
  } catch (e) {
    try { update(order.id, (x) => { x.quoteSheet = { ok: false, at: new Date().toISOString(), error: e.message, tab: 'ABANDONED CARTS (Schedule Format)' }; }); } catch (_) {}
    let onSheet = null;
    try { onSheet = await DRAFTS.quoteDraftOnSheet(order.id, schedule.isTestOrder(order)); } catch (_) { onSheet = null; }
    if (onSheet) {
      try { update(order.id, (x) => { x.quoteSheet = { ok: true, at: new Date().toISOString(), error: '', tab: 'ABANDONED CARTS (Schedule Format)', draftId: order.id, rows: onSheet.rows || null, alreadyOnSheet: true }; }); } catch (_) {}
      return { ok: true, draftId: order.id, written: [{ id: order.id, rows: onSheet.rows }], alreadyOnSheet: true };
    }
    await teamAlert(`ALERT: quote request ${order.id} is NOT on the ABANDONED CARTS tab yet`, `Order ${order.id} could not be written to the ABANDONED CARTS (Schedule Format) tab.\nLast error: ${e.message}`, order);
    try { DRAFTS.markQuoteAlerted(order.id, order.id); } catch (_) {}
    try { update(order.id, (x) => { if (x.quoteSheet) x.quoteSheet.alertedAt = new Date().toISOString(); }); } catch (_) {}
    return { ok: false, error: e.message };
  }
};

// Short "Missing: ..." phrases for an address that fails the shared checks (public/validate.js). The street-required case is
// already reported as 'pickup' / 'dropoff', so only the other problems are named here.
function addressErrors(a, where) {
  const word = { street: 'a street number in the street address', city: 'a valid city', zip: 'a valid 5-digit ZIP code', state: 'a state that matches the ZIP code' };
  const say = (p) => (p.field === 'zip' && /California/.test(p.message) ? 'a ZIP code that matches the state' : word[p.field]);
  const out = VALID.addressProblems(a).filter((p) => !(p.field === 'street' && !String((a || {}).street || '').trim())).map((p) => `${where} ${say(p)}`);
  const conflict = sched.routeConflict(a, /pickup/i.test(where) ? 'pickup' : /deliver|drop/i.test(where) ? 'delivery' : null);
  if (conflict) out.push(conflict.message);
  return out;
}
// An address that fails the checks never gets a route or dates (Samantha, Nov 19: 123456 as a ZIP still returned a route).
const badAddresses = (o, svc) => {
  const bad = [];
  if (svc.needsPickup && VALID.addressProblems(o.pickup).length) bad.push('pickup');
  if (svc.needsDropoff && VALID.addressProblems(o.dropoff).length) bad.push('dropoff');
  return bad;
};
const addressConflicts = (o, svc) => {
  const bad = [];
  if (svc.needsPickup && sched.routeConflict(o.pickup)) bad.push('pickup');
  if (svc.needsDropoff && sched.routeConflict(o.dropoff)) bad.push('dropoff');
  return bad;
};

function validate(o) {
  const errs = [];
  if (!Array.isArray(o.items)) o.items = [];
  // One authoritative piece model: every entry is exactly ONE piece with its own id. A legacy quantity (qty > 1) is expanded into
  // separate pieces here, before anything is validated, priced, stored, emailed or written to the schedule.
  const rawItems = o.items.filter((it) => it && typeof it === 'object');
  if (!o.partnerOrder && hasMultiQty(rawItems)) o._legacyQty = legacyQtyRecord(rawItems); // an old page or API caller sent a quantity: keep the original, flag for review
  o.items = expandPieces(rawItems);
  // Copied values must be confirmed before payment (Dot): an order is never accepted while a piece still says "check value".
  const unconfirmed = o.items.map((it, i) => (it.checkValue ? pieceLabel(it, i) : null)).filter(Boolean);
  if (unconfirmed.length) errs.push(`please confirm the declared value for ${unconfirmed.slice(0, 4).join('; ')}${unconfirmed.length > 4 ? ` and ${unconfirmed.length - 4} more` : ''}`);
  if (o.items.length > MAX_PIECES) errs.push(`no more than ${MAX_PIECES} pieces per order`);
  // Name the piece in each error ("Piece 3 — Canvas"), so a long order says exactly which piece is incomplete.
  const forPieces = (what, pred) => { const bad = o.items.map((it, i) => (pred(it, i) ? pieceLabel(it, i) : null)).filter(Boolean); if (bad.length) errs.push(`${what} for ${bad.slice(0, 4).join('; ')}${bad.length > 4 ? ` and ${bad.length - 4} more` : ''}`); };
  if (o.contact && typeof o.contact !== 'object') o.contact = null;
  if (!SERVICES[o.service] || SERVICES[o.service].legacy) errs.push('service');
  if (!o.items || !o.items.length) errs.push('items');
  else forPieces('a description', (it) => !String(it.description || '').trim());
  forPieces('a valid item type', (it) => !TYPES[it.type || 'painting']);
  forPieces('Framed? (and Glass? / Frame type when they apply)', (it) => framingErrors([it]));
  // Wall pieces over 400 lb (Chad, Nov 21 2026) can't be booked online: the form sends the customer to Request a custom quote.
  if (o.service !== 'crating_shipping') forPieces('a custom quote: wall pieces of 400 lb and up can’t be booked online. Please request a custom quote at contact@californiaartdelivery.com', (it) => require('./lib/pricing').wallArtTooHeavy(it));
  if (o.service !== 'crating_shipping') forPieces('a custom quote: a hanging top of 18 ft and up can’t be booked online. Please request a custom quote at contact@californiaartdelivery.com', (it) => require('./lib/pricing').hangTooHigh(it, o.service));
  if (o.service !== 'crating_shipping') forPieces('Install height needed for an exact quote.', (it) => require('./lib/pricing').hangHeightMissing(it, o.service));
  const siteContact = (a) => a && String(a.contactName || '').trim() && String(a.contactPhone || '').trim();
  // Address checks (Samantha, Nov 19): street (with a number), a plausible city and a 5-digit ZIP (or ZIP+4) at every stop.
  if (SERVICES[o.service]?.needsPickup) {
    if (!o.pickup?.street) errs.push('pickup');
    errs.push(...addressErrors(o.pickup, 'pickup'));
    if (!siteContact(o.pickup)) errs.push('pickup contact');
  }
  if (SERVICES[o.service]?.needsDropoff) {
    if (!o.dropoff?.street) errs.push('dropoff');
    errs.push(...addressErrors(o.dropoff, 'dropoff'));
    if (!siteContact(o.dropoff)) errs.push(o.service === 'install_only' ? 'install contact' : o.service === 'crating_shipping' ? 'destination contact' : 'delivery contact');
  }
  // Access (Chad): path / stairs questions are required only for heavy or big pieces; doorway only for truly giant ones.
  const ACCESS_ERR = {
    accessMode: 'access (how do we get in?)', stairFlights: 'number of flights', stairs: 'number of flights (4 or more)', stairDir: 'stairs up or down',
    stairTurns: 'tight turns on the stairs', stairPhotos: 'photos of the stairs and path', floor: 'elevator floor', elevatorStairs: 'stairs on the way to the elevator',
    fits: 'will everything fit easily', doorPhotos: 'photos of the tight spot and the way in',
    elevatorType: 'regular or service elevator', elevatorFit: 'will it fit in the elevator', elevatorAck: 'elevator acknowledgment', sitePhotos: 'photos of the outdoor path',
  };
  const accessStops = [];
  if (SERVICES[o.service]?.needsPickup) accessStops.push(['pickup', o.pickup]);
  if (SERVICES[o.service]?.needsDropoff) accessStops.push([SERVICES[o.service]?.install && !SERVICES[o.service]?.needsPickup ? 'install' : 'delivery', o.dropoff]);
  accessStops.forEach(([name, a]) => { if (a && a.street) ACCESS.gaps(a, o.items).forEach((g) => errs.push(`${name} ${ACCESS_ERR[g] || g}`)); });
  if (!o.contact?.name || !o.contact?.email) errs.push('contact');
  if (o.payer === 'other') {
    if (!String(o.payerOther?.name || '').trim()) errs.push('payer name');
    if (!/\S+@\S+\.\S+/.test(o.payerOther?.email || '')) errs.push('payer email');
    if (String(o.payerOther?.phone || '').replace(/\D/g, '').length < 7) errs.push('payer phone');
  }
  // Photo rules (Chad, Nov 19): required only when special handling is on. Weight "Not sure" never requires a photo.
  const numVal = (s) => { const n = Number(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
  const needsPhoto = (it) => !!it.fragile;
  forPieces('photos (special handling)', (it) => needsPhoto(it) && !(it.photos || []).length);
  if (SERVICES[o.service]?.install) {
    (o.items || []).forEach((it) => {
      if (isHungItem(it) && it.hangHeight === 'higher' && it.hangWhere === 'stairwell' && !((it.hangPhotos || []).length)) errs.push('photos of the stairwell');
    });
  }
  const ship = SERVICES[o.service]?.shipping || isOutOfState(o);
  if (ship) {
    // Samantha prices shipping without follow-up, so collect what she needs.
    if (!String(o.dropoff?.country || 'United States').trim()) errs.push('destination country');
    forPieces('dimensions and weight (all three dimensions, plus a weight or Not sure)', (it) => {
      const missingWeight = !(it.weightUnsure || numVal(it.weight) > 0);
      const partner = !!(o.partnerOrder || o.skipVolumeDiscount);
      const skipDims = (it.type === 'custom') || (partner && (it.type === 'furniture' || it.type === 'decor'));
      return missingWeight || (!skipDims && !!VALID.dimProblem(it));
    });
    forPieces('a declared value (for the shipping insurance)', (it) => !(numVal(it.value) > 0));
    if (!o.shipping?.serviceLevel) errs.push('destination service level');
    if (!o.shipping?.shipBy && !o.shipping?.flexible) errs.push('ship date or flexibility');
  } else {
    const skipDates = !!(o.quoteOnly || o.customDate || o.unverifiedAddress || (o.sizeCheckQuote && !(o.schedule && o.schedule.date)));
    if (!skipDates && !o.schedule?.date) errs.push('schedule');
    if (o.customDate && !String((o.schedule && o.schedule.customDateNote) || '').trim()) errs.push('the dates that would work (custom date request)');
    else if (o.customDate) { const cp = DEDICATED.customNoteProblem(o); if (cp) errs.push(`other dates for your custom date request (${cp.replace(/\.$/, '')})`); }
    // In-California white glove jobs: every piece needs a declared value (protection / high-value handling depend on it).
    // $0 (or blank) is never accepted as a declared value; only a custom request, which CAD always quotes itself, has none.
    // Exception: a quote request whose pieces the customer marked "value to confirm" (a split of a total they only know as a total). The team sets those values; nothing is charged.
    const valueTbc = new Set(); if (o.quoteOnly) { try { multiChecksFrom(o, 'Piece').forEach((c) => c.valueTbc.forEach((n) => valueTbc.add(n))); } catch (_) { /* ignore */ } }
    forPieces('a declared value above $0', (it, i) => it.type !== 'custom' && !(numVal(it.value) > 0) && !valueTbc.has(i + 1));
    if (!skipDates) {
      const twoDates = SERVICES[o.service]?.needsPickup && SERVICES[o.service]?.needsDropoff;
      if (twoDates && (!o.schedule?.deliveryDate || o.schedule.deliveryDate < o.schedule.date)) errs.push('delivery date');
      else errs.push(...scheduleErrors(o));
    }
    // Same item rules as the order form (public/app.js missingFields).
    const items = o.items || [];
    // Paloma's / partner catalog pieces are priced from a catalog size tier and may not have a full W×H×D.
    // CAD online orders now always collect inches (except a free-text custom request).
    const partner = !!(o.partnerOrder || o.skipVolumeDiscount);
    const needsDims = (it) => (it.type || 'painting') !== 'custom' && !(partner && (it.type === 'furniture' || it.type === 'decor'));
    forPieces('all three dimensions (width, height and depth)', (it) => needsDims(it) && !!VALID.dimProblem(it));
    forPieces('a complete size (width, height and depth, if any size is entered)', (it) => !needsDims(it) && !!VALID.optionalDimProblem(it));
    forPieces('a weight (or “Not sure”)', (it) => ['sculpture', 'other'].includes(it.type) && !(it.weightUnsure || numVal(it.weight) > 0));
    forPieces('a stairwell fit confirmation (pieces over 80 inches)', (it) => needsStairwellFit(it, o) && !it.fitsStairwell);
  }
  // On-site contact role at every stop, worded for the person on site (it may or may not be the booker).
  const stops = [];
  if (SERVICES[o.service]?.needsPickup) stops.push(['pickup', o.pickup]);
  if (SERVICES[o.service]?.needsDropoff) stops.push([SERVICES[o.service]?.install && !SERVICES[o.service]?.needsPickup ? 'install' : (SERVICES[o.service]?.shipping ? 'destination' : 'delivery'), o.dropoff]);
  stops.forEach(([name, a]) => {
    if (!a || !a.street) return;
    if (a.sameAsMe && !String(a.contactRole || '').trim()) errs.push(`your “I am a…” answer (used as the ${name} contact role)`);
    else if (!String(a.contactRole || '').trim()) errs.push(`${name} contact role`);
    else if (!a.sameAsMe && a.contactRole === 'Other' && !String(a.contactRoleOther || '').trim()) errs.push(`${name} contact role (describe it)`);
  });
  if (o.contact) {
    const em = VALID.emailProblem(o.contact.email);
    if (em) errs.push(em);
  }
  if (o.contact && String(o.contact.phone || '').replace(/\D/g, '').length < 7) errs.push('your mobile number');
  return errs;
}

// The date must be one the booking form could offer: a route day for that address (or a rush weekday when rush is
// chosen), not a holiday, not in the past, not inside the lead time. Delivery must be a route day for the delivery
// address on or after pickup. The browser enforces this too; the server is the one that counts.
// Dedicated-trip picker data for the browser (Chad t2122u): blocked dates, a friendly reason for each date the team is too far
// away, and the dates when the team is near each address.
function dedicatedView(puAddr, deAddr) {
  const P = DEDICATED.pickerInfo(puAddr), Q = DEDICATED.pickerInfo(deAddr);
  return { dedicatedBlocked: { pickup: P.blocked, delivery: Q.blocked }, dedicatedWhy: { pickup: P.why, delivery: Q.why }, dedicatedNear: { pickup: P.near, delivery: Q.near } };
}
// Dates re-checked for an existing order never count that order's own slot hold (see lib/holds.js asOrder).
function scheduleErrors(o) { return require('./lib/holds').asOrder(o && o.id, () => scheduleErrors0(o)); }
function scheduleErrors0(o) {
  const errs = [];
  const svc = SERVICES[o.service] || {};
  const d = String((o.schedule && o.schedule.date) || '');
  if (!d) return [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return ['a date'];
  const blackout = { includes: (x) => sched.isClosed(x) };
  if (d < sched.ptYmd()) return ['a date in the future (that date has passed)'];
  if (blackout.includes(d)) {
    const why = require('./lib/sheet-days').reason(d, null, 1) || '';
    return [/^full/.test(why) ? 'FULL: that date just filled up' : 'another date (we don’t run routes on that holiday)'];
  }
  const first = svc.needsPickup ? o.pickup : o.dropoff;
  const addr = first && (first.zip || first.city) ? first : o.dropoff;
  // Dedicated sides (Chad, Nov 25 2026): any date that works for the customer (config.dedicatedTrip rules), not a route day.
  const DS = DEDICATED.sides(o);
  const firstDed = svc.needsPickup ? DS.pickup : DS.delivery;
  const dd0 = String((o.schedule && o.schedule.deliveryDate) || '');
  if (firstDed || (svc.needsPickup && svc.needsDropoff && DS.delivery)) {
    if (firstDed) { const p = DEDICATED.dateProblem(d, new Date(), addr); if (p) errs.push(`${svc.needsPickup ? 'pickup' : 'install'} date: ${p}`); }
    else if (!sched.availableDays(addr, { order: o, count: 400, quickStops: 'all' }).some((x) => x.date === d)) errs.push('an available route day for that address (please go back and pick a date from the list)');
    if (svc.needsPickup && svc.needsDropoff && dd0) {
      if (dd0 < d) errs.push('a delivery date on or after the pickup date');
      else if (DS.delivery) { const p = DEDICATED.dateProblem(dd0, new Date(), o.dropoff); if (p) errs.push(`delivery date: ${p}`); }
      else if (!sched.availableDays(o.dropoff, { from: new Date(d + 'T12:00:00Z'), leadTime: 0, order: o, count: 400, quickStops: 'all' }).some((x) => x.date === dd0))
        errs.push('an available delivery route day on or after the pickup date');
    }
    if (!errs.length) errs.push(...require('./lib/route-windows').selectionErrors(o, SERVICES));
    return errs;
  }
  const ok = o.rush
    ? sched.rushDays(addr, new Date(), 7, o).some((x) => x.date === d) || sched.availableDays(addr, { order: o, count: 400, quickStops: 'all' }).some((x) => x.date === d)
    : sched.availableDays(addr, { order: o, count: 400, quickStops: 'all' }).some((x) => x.date === d);
  if (!ok) {
    const why = require('./lib/sheet-days').reason(d, sched.zoneFor(addr), 1) || '';
    errs.push(/^full/.test(why) ? 'FULL: that date just filled up' : 'an available route day for that address (please go back and pick a date from the list)');
  }
  const dd = String((o.schedule && o.schedule.deliveryDate) || '');
  if (ok && svc.needsPickup && svc.needsDropoff && dd) {
    if (blackout.includes(dd)) errs.push('another delivery date (we don’t run routes on that holiday)');
    else if (!sched.canPairPickupDelivery(d, o.pickup, o.dropoff, o) || !sched.availableDeliveryDays(o.dropoff, o.pickup, d, o, 400, { quickStops: 'all' }).some((x) => x.date === dd))
      errs.push('a delivery day that matches the pickup route (the van can’t pick up after it has already served the delivery area that week)');
  }
  // Route-aware time windows: the chosen windows must still fit the day's planned route (re-checked at submit and again at pay).
  if (!errs.length) errs.push(...require('./lib/route-windows').selectionErrors(o, SERVICES));
  if (!errs.length && svc.install && !o.rush && !o.dedicated && !o.customDate) {
    const fit = installVisitFit(o);
    if (!fit.ok) errs.push('INSTALL_FIT: ' + (fit.message || 'Installation doesn’t fit this delivery day. Your pickup and delivery stay as they are.'));
  }
  return errs;
}

// Idempotency: the same order body twice within a day (double tap, retry, refresh after paying) returns the
// order that already exists instead of creating a second job or a second payment.
const DEDUPE_MS = 24 * 3600 * 1000;
const fingerprint = (b) => crypto.createHash('sha256').update(JSON.stringify(b)).digest('hex');
const newOrderId = (all) => {
  let id;
  do { id = (process.env.CAD_QA_SANDBOX === '1' ? 'TEST-' : '') + 'CAD-' + Date.now().toString(36).toUpperCase().slice(-6) + (id ? crypto.randomBytes(1).toString('hex').toUpperCase() : ''); } while (all.some((o) => o.id === id));
  return id;
};
// Partner orders (Paloma's): the partner's staff get NO emails at all, not even a payer copy (Chad, t2264u). Client only.
const payerCopy = (o) => (!o.partnerOrder && o.payer === 'other' && o.payerOther && /\S+@\S+\.\S+/.test(o.payerOther.email || '')
  && String(o.payerOther.email).trim().toLowerCase() !== String((o.contact && o.contact.email) || '').trim().toLowerCase()
  ? { to: String(o.payerOther.email).trim(), name: o.payerOther.name || '' } : null);

app.post('/api/orders', alertFlaggedOrders, async (req, res) => {
  const b = req.body;
  if (staffTestFrom(req, b) === 'invalid') return refuseStaffInvalid(res);
  if (QA_CHECKER.fromRequest(req, b) === 'invalid') return res.status(403).json({ error: QA_CHECKER.INVALID_MSG, qaCheckerInvalid: true });
  try { if (b && CADMulti.needsHold(multiChecksFrom(b, 'Piece'))) b.quoteOnly = true; } catch (_) { /* ignore */ } // never charged for an unconfirmed piece count
  try { if (b && TRAILER.orderNeedsCustomQuote(b)) b.quoteOnly = true; } catch (_) { /* ignore */ } // trailer clearance: custom quote, never instant checkout
  // Shipping is for destinations outside California (QA audit Nov 22): a CA-to-CA job booked as Shipping is refused with a clear way forward.
  if (b && SERVICES[b.service] && SERVICES[b.service].shipping && !b.partnerOrder && inCaliforniaUS(b.pickup) && inCaliforniaUS(b.dropoff))
    return res.status(400).json({ error: 'Shipping is for destinations outside California. For a delivery within California, choose Pickup + Delivery.', caToCa: true });
  // Duplicate submission (double tap, retry, refresh): checked BEFORE the date checks, so the repeat gets the order that already
  // exists instead of a second job, a second schedule row, or a "date just filled up" caused by its own hold.
  const fp = fingerprint(b);
  { const dup = load().find((x) => x.fingerprint === fp && Date.now() - Date.parse(x.createdAt) < DEDUPE_MS); if (dup) return res.json({ id: dup.id, quote: dup.quote, status: dup.status, order: dup, duplicate: true }); }
  // Final-submission revalidation (round table): re-read the real schedule calendar if it is over a minute old, then check the date,
  // the area's route day and the time window against it. A stale or closed choice is refused with a prompt to pick again.
  const datedBooking = !!(b.schedule && b.schedule.date) && !(SERVICES[b.service] && SERVICES[b.service].shipping);
  if (datedBooking) {
    const fresh = await GUARDS.freshSchedule();
    let willCharge = false; try { willCharge = !(quote(b).paymentPlan === 'quote' || b.quoteOnly || b.customDate || b.unverifiedAddress || b.sizeCheckQuote); } catch (_) { willCharge = true; }
    if (!fresh.ok && willCharge) return res.status(503).json({ error: GUARDS.SCHEDULE_UNAVAILABLE_MSG, scheduleUnavailable: true });
  }
  try { await DEDICATED.prefetch(b); } catch (_) { /* dedicated fallback estimate */ }
  const errs = validate(b);
  if (errs.some((e) => /^FULL:/.test(e))) return res.status(409).json({ error: 'That date just filled up. Please pick another date.', full: [String((b.schedule || {}).date || '')], timeConflict: true, pickAgain: true });
  { const t = errs.find((e) => /^TIME:/.test(e)); if (t) return res.status(409).json({ error: t.replace(/^TIME:\s*/, ''), timeConflict: true }); }
  { const f = errs.find((e) => /^INSTALL_FIT:/.test(e)); if (f) return res.status(409).json({ error: f.replace(/^INSTALL_FIT:\s*/, ''), installFit: true }); }
  if (GUARDS.onlyDateErrors(errs)) return res.status(409).json({ error: GUARDS.PICK_AGAIN_MSG, timeConflict: true, pickAgain: true, detail: GUARDS.staleDateError(errs) });
  if (errs.length) return res.status(400).json({ error: 'Missing: ' + errs.join(', ') });
  const sizeWarn = (b.items || []).map((it) => VALID.belowMinWarning(it)).filter(Boolean);
  const special = quote(b).paymentPlan === 'quote' || !!b.quoteOnly || !!b.customDate || !!b.unverifiedAddress || !!b.sizeCheckQuote || sizeWarn.length; // rush, dedicated, shipping, quote-only, or below-minimum size review
  const outOfState = !SERVICES[b.service].shipping && isOutOfState(b);
  const shipping = !!SERVICES[b.service].shipping || outOfState;
  const svcKey = shipping ? 'crating_shipping' : b.service;
  const rv = shipping ? { needed: false, kinds: [], reasons: [] } : RULES.review(b);
  const order = {
    id: newOrderId(load()),
    createdAt: new Date().toISOString(),
    fingerprint: fp,
    ...(GUARDS.isQa(b) ? { qa: true } : {}), // QA marker kept on the order: it can never be paid through a LIVE checkout
    ...(b.staffTest === true ? { staffTest: true } : {}), // server-verified staff test link only (staffTestFrom)
    ...(b.qaChecker === true ? { qaChecker: true, test: true } : {}), // server-verified QA checker token only
    status: special ? 'pending_approval' : 'awaiting_payment',
    service: svcKey, serviceLabel: SERVICES[svcKey].label,
    ...(outOfState ? { requestedService: b.service, outOfState: true } : {}),
    ...(shipping ? { shipping: b.shipping || {} } : {}),
    crating: false, rush: !!b.rush,
    quoteOnly: !!b.quoteOnly,
    unverifiedAddress: !!b.unverifiedAddress,
    ...(b.sizeCheckQuote ? { sizeCheckQuote: true } : {}),
    ...(b.customDate ? { customDate: { note: String((b.schedule && b.schedule.customDateNote) || '').trim().slice(0, 500) } } : {}),
    ...(() => { const ds = DEDICATED.sides(b); return { dedicated: ds.pickup || ds.delivery, dedicatedPickup: ds.pickup, dedicatedDelivery: ds.delivery }; })(),
    // Access “Not sure” at any stop: CAD confirms access with the customer before the job (not priced as ground level silently).
    accessReview: ['pickup', 'dropoff'].some((k) => b[k] && b[k].street && ACCESS.needsReview(b[k])),
    // No member rate on the public site (Chad, Nov 19 2026): never stored from the request.
    member: false, memberCode: '', memberCompany: '',
    // Declared value protection is included unless the customer explicitly declined it; the choice is kept for CAD's records.
    // Declared value protection is always included on eligible pieces (Chad, Nov 23 2026): there is no opt-out to record.
    // Only the code text is kept; the server re-prices with it (quote.discount holds the amount actually taken off).
    ...(b.discountCode && DISCOUNTS.lookup(b.discountCode).ok ? { discountCode: DISCOUNTS.norm(b.discountCode) } : {}),
    heard: b.heard || {},
    referral: !!b.referral,
    // In-CA: mandatory on pieces valued $50K or less (none offered above). Shipping quotes: the customer's choice.
    declaredValueProtection: shipping ? false : ((b.items || []).some((it) => numVal(it.value) > 0 && numVal(it.value) <= 50000)),
    ...(b._legacyQty ? { legacyQty: b._legacyQty, needsManualReview: true, manualReviewReason: 'Legacy quantity: ' + legacyNote(b._legacyQty) + '. Original entry kept in legacyQty. Please confirm each piece\u2019s details and value with the customer.' } : {}),
    items: (b.items || []).map(routeDecorMirror), pickup: b.pickup || {}, dropoff: b.dropoff || {},
    contact: b.contact, partner: b.partner || {}, payer: b.payer || 'me', payerOther: b.payerOther || {},
    schedule: shipping
      ? { date: '', region: 'Shipping', deliveryLater: false, deliveryDate: '', timePref: 'none', timeNote: '', deliveryTimePref: 'none', deliveryTimeNote: '' }
      : (b.schedule && b.schedule.date)
      ? { ...b.schedule, timePref: ACCESS.timePrefList(b.schedule.timePref).join(',') || 'none', deliveryTimePref: ACCESS.timePrefList(b.schedule.deliveryTimePref).join(',') || 'none', region: sched.regionForDate(new Date(b.schedule.date + 'T12:00:00Z')) }
      : { date: '', region: 'Quote', deliveryLater: false, deliveryDate: '', timePref: 'none', timeNote: '', deliveryTimePref: 'none', deliveryTimeNote: '' },
    notes: b.notes || '',
    // Multi-item check (Dec 9 2026): the description named several items and the customer chose "It's just one piece".
    ...multiItemField(b, 'Piece'),
    ...((rv.kinds.length || sizeWarn.length) ? { review: sizeWarn.length ? { needed: true, kinds: [...(rv.kinds || []), 'size_check'], reasons: [...(rv.reasons || []), { kind: 'size_check', text: sizeWarn[0].message }] } : rv } : {}),
    emails: [],
  };
  order.quote = quote(order);  // server-side price is authoritative
  require('./lib/quote-validate').applyCustomerQuoteGates(order, order.quote);
  // The opt-out is only recorded when there was protection to decline (an eligible piece up to $50,000, in-California white glove job).
  if (order.needsManualReview) teamAlert(`NEEDS MANUAL REVIEW: order ${order.id} was submitted with an old quantity entry`, `Order ${order.id}: ${order.manualReviewReason}\nPieces:\n${piecesOf(order).map((it, i) => '  ' + require('./lib/itemtypes').pieceDetail(it, i)).join('\n')}`);
  // Normal orders hold their date while the client pays. Review orders (pencil-in, helper, Monday OC) hold it while the team decides.
  if (!special || (rv.needed && !order.rush)) { const held = holdSlots(order, special); if (!held.ok) return res.status(409).json({ error: 'That date just filled up. Please pick another date.', full: held.full, timeConflict: true, pickAgain: true }); }
  const all = load(); all.unshift(order); save(all);
  if (special) {
    await acceptQuoteRequest(order, b);
    const sent = email.send('quote_received', order);
    update(order.id, (x) => x.emails.push(sent));
    const pc = payerCopy(order);
    if (pc) { const s2 = email.send('payer_quote', order, pc); update(order.id, (x) => x.emails.push(s2)); }
    // Every order gets an itemized email (Chad, Nov 25 2026): requests our team prices get the plain-text "request received" one.
    const deliverReq = async (to, forPayer) => {
      const cur = findOrder(order.id), pn = forPayer && pc ? pc.name : '';
      const { subject, body } = email.requestText(cur, forPayer, pn);
      const r = await sheetSync.mail(to, subject, body, email.requestHtml(cur, forPayer, pn).html);
      update(order.id, (x) => { x.emailDelivery = [...(x.emailDelivery || []), { to, kind: 'request_received', ok: !!r.ok, error: r.ok ? undefined : r.error, at: new Date().toISOString() }]; });
      if (!r.ok && sheetSync.configured()) teamAlert(`REQUEST EMAIL FAILED for ${order.id}`, `The request-received email to ${to} did not send: ${r.error}. Please send it by hand.`);
    };
    if (order.qaChecker !== true && /\S+@\S+\.\S+/.test((order.contact && order.contact.email) || '') && !(order.partnerOrder && isPartnerAddress(order.contact.email))) deliverReq(String(order.contact.email).trim(), false).catch(() => {});
    if (order.qaChecker !== true && pc) deliverReq(pc.to, true).catch(() => {});
  } else {
    draftSubmitted(order, b);
  }
  res.json({ id: order.id, quote: order.quote, status: order.status, order: findOrder(order.id) });
});

app.get('/api/orders/:id', (req, res) => {
  const o = findOrder(req.params.id);
  if (!o) return res.status(404).json({ error: 'not found' });
  res.json({ order: o });
});

// Paloma's stored order lines: each piece at its partnership price (the dedicated-trip fee, internal, folded into the first piece so
// the customer still sees one price), protection, then the 10% and courtesy lines; they add up to q.total.
function palReceiptLines(q) {
  let ded = Number(q.dedicatedFee) || 0;
  return (q.lines || []).map(({ label, amount, protection, install, highValue, included }) => {
    let a = Number(amount) || 0;
    if (ded && !protection && !install && !highValue) { a += ded; ded = 0; }
    return { label, amount: a, ...(included ? { included: true } : {}), ...(protection ? { protection: true } : {}) };
  });
}
function sendConfirmationEmails(id) {
  const o = findOrder(id);
  if (!o || o.emails.find((e) => e.kind === 'confirmation')) return;
  if (o.qaChecker === true) return;
  const sent = email.send('confirmation', o);
  update(id, (x) => x.emails.push(sent));
  const pc = payerCopy(o);
  if (pc) { const s2 = email.send('payer_receipt', findOrder(id), pc); update(id, (x) => x.emails.push(s2)); }
  // Real delivery (Nov 23 2026): plain-text confirmation sent by the CAD Google account through the schedule bridge.
  const deliver = async (to, forPayer) => {
    const cur = findOrder(id), pn = forPayer && pc ? pc.name : '';
    const { subject, body } = email.confirmationText(cur, forPayer, pn);
    const r = await sheetSync.mail(to, subject, body, email.confirmationHtml(cur, forPayer, pn).html);
    update(id, (x) => { x.emailDelivery = [...(x.emailDelivery || []), { to, ok: !!r.ok, error: r.ok ? undefined : r.error, at: new Date().toISOString() }]; });
    if (!r.ok) teamAlert(`CONFIRMATION EMAIL FAILED for ${id}`, `The booking confirmation to ${to} did not send: ${r.error}. Please send it by hand.`);
  };
  // The client confirmation goes to the client only. Paloma's (partner) addresses never get the client version (Chad, t2259u).
  if (/\S+@\S+\.\S+/.test((o.contact && o.contact.email) || '') && !(o.partnerOrder && isPartnerAddress(o.contact.email))) deliver(String(o.contact.email).trim(), false).catch(() => {});
  if (pc) deliver(pc.to, true).catch(() => {});
}
// A partner's own inbox (Paloma's): any address on the partner's email domain or the partner contact email.
function isPartnerAddress(addr) {
  const e = String(addr || '').trim().toLowerCase();
  if (!e) return false;
  let pal = '';
  try { pal = String(require('./lib/palomas').PARTNER_EMAIL || '').trim().toLowerCase(); } catch (_) {}
  if (pal && e === pal) return true;
  const dom = pal.split('@')[1] || '';
  return !!dom && !/^(gmail|yahoo|icloud|outlook|hotmail|aol|me|mac|comcast|sbcglobal)\./.test(dom) && e.endsWith('@' + dom);
}
// Payment is confirmed server-side (webhook or pay call). The booking is only CONFIRMED to the customer once the schedule row is
// durably saved: until then the order shows scheduleStatus "pending" (exception queue + alert to Samantha if it keeps failing).
function finalize(id, payment) {
  const before = findOrder(id);
  const firstConfirm = !!(before && before.status !== 'confirmed');
  const o = update(id, (ord) => { if (ord.status === 'confirmed') return; ord.status = 'confirmed'; ord.payment = payment; delete ord.statusNote; ord.scheduleStatus = sheetSync.configured() ? 'pending' : 'not_configured'; });
  if (!o) return null;
  const cur = findOrder(id);
  if (firstConfirm) { try { DRAFTS.markConverted(cur); } catch (e) { console.error('drafts: convert mark failed', e.message); } }
  // Paid bookings that trip a Date Guard rule (remote area, Monday OC, NEED HELPER, oversized, no street number): the team checks them.
  const later = !!(cur.payment && cur.payment.status === 'pay_later');
  if (firstConfirm && cur.review && (cur.review.reasons || []).length && !cur.rush) teamAlert(`CHECK ${later ? 'BOOKING' : 'PAID BOOKING'} ${cur.id} (${(cur.review.kinds || []).join(', ')})`,
    `Order ${cur.id} is ${later ? 'booked online WITHOUT payment (PAY LATER, see the PAYMENT STILL NEEDS TO BE COLLECTED alert)' : 'PAID and booked online'}. Call the client to confirm the date and arrival window.\n`
    + `Client: ${(cur.contact || {}).name || ''} ${(cur.contact || {}).phone || ''} ${(cur.contact || {}).email || ''}\n`
    + `Date(s): ${(cur.schedule || {}).date || 'none'}${(cur.schedule || {}).deliveryDate ? ' / delivery ' + cur.schedule.deliveryDate : ''}\n`
    + `Check: ${(cur.review.reasons || []).map((r) => r.text).join(' | ')}`
    + (schedule.isMockPayment(cur) ? '\nPAYMENT NOT COLLECTED: the client used the test checkout (online payments are off); nothing was charged.' : ''), { ...cur, id: undefined });
  if (!cur.emails.find((e) => e.kind === 'confirmation' || e.kind === 'payment_received')) {
    if (sheetSync.configured()) {
      const sent = email.send('payment_received', cur);
      update(id, (x) => x.emails.push(sent));
    } else sendConfirmationEmails(id);
    schedule.appendOrder(findOrder(id));
  }
  if (!teamFreeLive(cur)) require('./lib/holds').extend(id, 24 * 3600 * 1000); // keep the slots reserved until the sheet row exists (team free live tests hold none)
  if (findOrder(id).status === 'confirmed') sheetSync.enqueue(id, 'confirmed'); // idempotent by order id; retried until saved
  if (!sheetSync.configured()) require('./lib/holds').release(id);
  return findOrder(id);
}

async function stripeCustomerFor(order, saveMethod) {
  const emailKey = (order.contact.email || '').toLowerCase();
  const book = loadCustomers();
  let entry = book[emailKey];
  if (entry && entry.stripeCustomerId && stripe) {
    try {
      const c = await stripe.customers.retrieve(entry.stripeCustomerId);
      if (!c.deleted) return { customerId: c.id, entry };
    } catch (_) { /* stale id, make a new one */ }
  }
  if (!saveMethod && !entry) return { customerId: null, entry: null };
  const customer = await stripe.customers.create({
    email: order.contact.email,
    name: order.contact.name,
    metadata: { orderId: order.id },
  });
  entry = { email: emailKey, name: order.contact.name, stripeCustomerId: customer.id, savedMethods: (entry && entry.savedMethods) || [] };
  book[emailKey] = entry;
  saveCustomers(book);
  return { customerId: customer.id, entry };
}

app.post('/api/orders/:id/pay', async (req, res) => {
  if (carriesStaffToken(req, req.body) && !GUARDS.staffTokenOk(String((req.body || {}).staffTestToken != null ? req.body.staffTestToken : req.get('x-cad-staff-test') || ''))) return refuseStaffInvalid(res);
  if (QA_CHECKER.carriesToken(req, req.body || {}) && !QA_CHECKER.tokenOk(String((req.body || {}).qaCheckerToken != null ? req.body.qaCheckerToken : req.get('x-cad-qa-checker') || ''))) return res.status(403).json({ error: QA_CHECKER.INVALID_MSG, qaCheckerInvalid: true });
  const o = findOrder(req.params.id);
  if (!o) return res.status(404).json({ error: 'not found' });
  if (o.status === 'pending_approval') return res.status(400).json({ error: 'This order is awaiting a CAD quote. Payment opens after approval.' });
  const PS = require('./lib/payment-status');
  const st = PS.payStatus(o);
  if (o.status === 'confirmed' && st === 'paid' && PS.unpaidBalance(o) <= 0) return res.json({ order: o });
  if (o.status === 'confirmed' && st === 'ach_processing') return res.json({ order: o, paymentStatus: 'Payment processing' });
  if (o.status === 'confirmed' && st === 'zelle_requested') return res.json({ order: o, paymentStatus: 'Pay by Zelle' });
  // Pay later: already booked; the team collects by phone and updates the schedule by hand (finalize() would not record a payment).
  if (o.status === 'confirmed' && st === 'pay_later') return res.status(409).json({ error: 'This booking is already on our schedule. Our team will contact the client to arrange payment.', payLater: true });
  // TEAM LIVE FREE TEST (Chad t2481u, Dec 3 2026): the free team code books the order through the normal confirmation path (sheet
  // rows on the TEST copy, confirmation email) with $0 due. Stripe Checkout cannot charge $0, so Stripe is never opened for it.
  if (teamFreeLive(o) && o.quote.paymentPlan !== 'quote' && !(o.status === 'confirmed')) {
    if (o.schedule && o.schedule.date) {
      const fresh = await GUARDS.freshSchedule();
      if (!fresh.ok) return res.status(503).json({ error: GUARDS.SCHEDULE_UNAVAILABLE_MSG, scheduleUnavailable: true });
      const errs = scheduleErrors(o);
      if (GUARDS.onlyDateErrors(errs)) return res.status(409).json({ error: GUARDS.PICK_AGAIN_MSG, timeConflict: true, pickAgain: true, detail: GUARDS.staleDateError(errs) });
      if (errs.length) return res.status(400).json({ error: 'Please go back and pick dates that work together on the route: ' + errs[0] });
    }
    const payment = { method: 'team_free_live', status: 'paid', amount: 0, ref: 'team_free_' + crypto.randomBytes(4).toString('hex'), saved: false, teamFreeLive: true };
    const done = finalize(o.id, payment);
    require('./lib/holds').release(o.id);
    return res.json({ order: findOrder(o.id) || done });
  }
  if (o.quote.paymentPlan === 'quote' || !o.quote.dueNow) return res.status(400).json({ error: 'No amount is due until CAD approves a price.' });
  // 1. QA guard (round table): a QA-marked order never reaches a LIVE Stripe checkout (no session, no Stripe customer).
  //    After go-live a test order (555 phone, QA test email, TEST ORDER / not a real job) gets the no-charge test checkout instead
  //    (decided here on the server from the order's own details; no client flag is trusted). Anything else QA-flagged is refused.
  const liveTest = GUARDS.liveTestCheckout(o, LIVE.on());
  if (!liveTest) { const block = GUARDS.liveCheckoutBlock(o, !!stripe && LIVE.on()); if (block) { qaBlockedAlert(o, block); return res.status(403).json({ error: GUARDS.QA_PAY_MSG, qaBlocked: true }); } }
  // 2. Revalidate against the CURRENT schedule right before any charge: fresh calendar, date, route day, time window.
  if (o.schedule && o.schedule.date) {
    const fresh = await GUARDS.freshSchedule();
    if (!fresh.ok) return res.status(503).json({ error: GUARDS.SCHEDULE_UNAVAILABLE_MSG, scheduleUnavailable: true });
  }
  const pairErrs = scheduleErrors(o);
  { const t = pairErrs.find((e) => /^TIME:/.test(e)); if (t) return res.status(409).json({ error: t.replace(/^TIME:\s*/, ''), timeConflict: true }); }
  { const f = pairErrs.find((e) => /^INSTALL_FIT:/.test(e)); if (f) return res.status(409).json({ error: f.replace(/^INSTALL_FIT:\s*/, ''), installFit: true }); }
  if (GUARDS.onlyDateErrors(pairErrs)) return res.status(409).json({ error: GUARDS.PICK_AGAIN_MSG, timeConflict: true, pickAgain: true, detail: GUARDS.staleDateError(pairErrs) });
  if (pairErrs.length) return res.status(400).json({ error: 'Please go back and pick dates that work together on the route: ' + pairErrs[0] });
  { const held = holdSlots(o, false); if (!held.ok) return res.status(409).json({ error: 'That date just filled up. Please pick another date.', full: held.full, timeConflict: true, pickAgain: true }); }

  const method = req.body.method;
  // Pay by Zelle: books now (AF "Payment Requested"), slot held 24 h, CAD verifies by hand. Never marked paid here.
  if (method === 'zelle') {
    const Z = config.payment.zelle || {};
    if (!Z.enabled) return res.status(400).json({ error: 'Zelle isn’t available right now. Please pay by bank or card.' });
    const now = Date.now();
    const payment = { method: 'zelle', status: 'zelle_requested', amount: o.quote.dueNow, requestedAt: new Date(now).toISOString(), dueBy: new Date(now + (Z.holdHours || 24) * 3600 * 1000).toISOString(), payee: Z.payee, zelleTo: Z.email };
    const done = finalize(o.id, payment);
    const booked = done || findOrder(o.id);
    require('./lib/holds').extend(o.id, zelleSlotHoldMs(booked, now));
    const large = isLargeZelle(booked);
    const amt = Number(payment.amount).toFixed(2);
    const body = large
      ? `Order ${o.id} is booked with Pay by Zelle (Payment Status: Payment Requested).
Expected: $${amt} to ${Z.email}. Match by the sender's name and amount (Zelle may arrive in parts).
First payment is due by: ${ptTime(payment.dueBy)} PT. The full amount is due before the job date.
When a payment arrives, mark it received in the admin page (Zelle list) or set PAID on the schedule by hand once the full amount is in. The site never marks Zelle paid on its own.
The slot is held until the job date. Nothing is deleted automatically.`
      : `Order ${o.id} is booked with Pay by Zelle (Payment Status: Payment Requested).
Expected: $${amt} to ${Z.email}. Match by the sender's name and amount (split transfers are OK if the total arrives on time).
Due by: ${ptTime(payment.dueBy)} PT.
When it arrives, mark it received in the admin page (Zelle list) or set PAID on the schedule by hand. The site never marks Zelle paid on its own.
If it is not verified by then, the order is flagged for the team to release the slot. Nothing is deleted automatically.`;
    teamAlert(`ZELLE REQUESTED: ${o.id} $${amt} due by ${ptTime(payment.dueBy)} PT`, body);
    return res.json({ order: booked });
  }
  if (method === 'invoice') return res.status(400).json({ error: 'There are no trade accounts. Payment is due up front by card or bank transfer.' });

  const saveMethod = !!(req.body.save && config.payment.savePaymentMethod);

  if (stripe && !liveTest) {
    // 3. Idempotent checkout: a repeat tap or a second tab reuses the order's open Checkout Session (same amount) instead of
    // opening a second one; two calls at the same moment share one creation.
    if (checkoutInFlight.has(o.id)) { const r = await checkoutInFlight.get(o.id).catch((e) => ({ status: 500, body: { error: e.message } })); return res.status(r.status || 200).json(r.body); }
    const job = (async () => {
      const cents = Math.round(Number(o.quote.dueNow) * 100);
      const prev = o.checkout;
      if (prev && prev.id && prev.amount === cents && prev.live === LIVE.on()) {
        try {
          const s0 = await stripe.checkout.sessions.retrieve(prev.id);
          if (s0 && s0.status === 'open' && s0.url) return { body: { redirect: s0.url, reused: true } };
          if (s0 && s0.status === 'complete') { const pay = STRIPE_CO.paymentFromSession(s0, o.id); if (pay) return { body: { order: finalize(o.id, pay) } }; }
        } catch (_) { /* expired or unknown: make a fresh one */ }
      }
      const { customerId } = await stripeCustomerFor(o, saveMethod);
      const session = await stripe.checkout.sessions.create(STRIPE_CO.sessionParams(o, { baseUrl: BASE_URL, currency: config.pricing.currency, companyName: config.company.name, customerId, saveMethod, live: LIVE.on() }));
      update(o.id, (x) => { x.savePaymentMethod = saveMethod; if (customerId) x.stripeCustomerId = customerId; x.checkout = { id: session.id, amount: cents, live: LIVE.on(), createdAt: new Date().toISOString() }; });
      return { body: { redirect: session.url } };
    })();
    checkoutInFlight.set(o.id, job);
    try { const r = await job; return res.status(r.status || 200).json(r.body); }
    catch (e) { if (e.qaBlocked) { qaBlockedAlert(o, e.message); return res.status(403).json({ error: GUARDS.QA_PAY_MSG, qaBlocked: true }); } console.error('checkout failed', o.id, e.message); noteCheckoutError(o, e); return res.status(502).json({ error: 'We couldn’t open the secure payment page. Nothing was charged. Please try again.' }); }
    finally { checkoutInFlight.delete(o.id); }
  }

  // MOCK payment (no Stripe key): card or ACH test details. Only with TEST_MODE=1, or for a test order once live payments are on.
  if (!TEST_MODE && !liveTest) return res.status(503).json({ error: 'Online payment isn’t available right now. Please reach us through our Contact Us page at californiaartdelivery.com/pages/contact.' });
  const payMethod = method === 'ach' || method === 'us_bank_account' || method === 'mock_ach' ? 'ach' : 'card';
  if (payMethod === 'ach') {
    const routing = String(req.body.routing || '').replace(/\D/g, '');
    const account = String(req.body.account || '').replace(/\D/g, '');
    if (!/^\d{9}$/.test(routing) || !/^\d{4,17}$/.test(account))
      return res.status(400).json({ error: 'Enter a 9-digit routing number and an account number (test: 110000000 / 000123456789).' });
    const payment = {
      // Job confirms on submission (Chad's rule); the money itself is labeled as still processing.
      method: 'mock_ach', status: 'ach_processing', amount: o.quote.dueNow,
      ref: 'mock_ach_' + crypto.randomBytes(4).toString('hex'),
      last4: account.slice(-4), bank: true, saved: saveMethod,
    };
    if (liveTest) { payment.testOrder = true; payment.saved = false; } else if (saveMethod) rememberMockMethod(o, payment);
    const done = finalize(o.id, payment);
    return res.json({ order: liveTest ? liveTestDone(done) : done });
  }
  if (method === 'apple_pay' || method === 'google_pay') {
    const payment = {
      method: 'mock_' + method, status: 'paid', amount: o.quote.dueNow,
      ref: 'mock_' + method + '_' + crypto.randomBytes(4).toString('hex'), wallet: true, saved: false, ...(liveTest ? { testOrder: true } : {}),
    };
    const done = finalize(o.id, payment);
    return res.json({ order: liveTest ? liveTestDone(done) : done });
  }
  const card = String(req.body.card || '').replace(/\s/g, '');
  // Live site: the pay screen shows the secure-checkout button (no card box), so a test order needs no card number.
  if (liveTest && !/^\d{15,16}$/.test(card)) {
    const payment = { method: 'mock_card', status: 'paid', amount: o.quote.dueNow, ref: 'mock_test_' + crypto.randomBytes(4).toString('hex'), saved: false, testOrder: true };
    return res.json({ order: liveTestDone(finalize(o.id, payment)) });
  }
  if (!/^\d{15,16}$/.test(card)) return res.status(400).json({ error: 'Enter a test card number (e.g. 4242 4242 4242 4242).' });
  const payment = {
    method: 'mock_card', status: 'paid', amount: o.quote.dueNow,
    ref: 'mock_' + crypto.randomBytes(4).toString('hex'),
    last4: card.slice(-4), saved: saveMethod && !liveTest, ...(liveTest ? { testOrder: true } : {}),
  };
  if (saveMethod && !liveTest) rememberMockMethod(o, payment);
  const done = finalize(o.id, payment);
  res.json({ order: liveTest ? liveTestDone(done) : done });
});
// N10 (Dec 10 2026): the page asks whether its staff test link is valid, so it can say "nothing will be charged" or warn in red that
// it is a REAL order. POST only, constant-time compare (GUARDS.staffTokenOk), answers only { valid: true|false }, never echoes or logs
// the token, and wrong tokens are rate-limited per visitor (STAFF_CHECK_PER_MIN, default 10 a minute). The order routes re-check anyway.
const staffCheckHits = new Map();
const STAFF_CHECK_MAX = Math.max(3, parseInt(process.env.STAFF_CHECK_PER_MIN, 10) || 10);
app.post('/api/staff-test/check', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now(), ip = req.ip || 'x';
  const hits = (staffCheckHits.get(ip) || []).filter((t) => now - t < 60000);
  if (hits.length >= STAFF_CHECK_MAX) return res.status(429).json({ valid: false });
  const tok = (req.body || {}).token;
  const valid = GUARDS.staffTokenOk(typeof tok === 'string' ? tok : '');
  if (!valid) { hits.push(now); staffCheckHits.set(ip, hits); }
  if (staffCheckHits.size > 5000) staffCheckHits.clear();
  res.json({ valid });
});
// Staff test link (Dot's second review, Dec 10 2026): the ONLY way into the no-charge test checkout on a live site. Staff open
// <site>/#staffTest=<STAFF_TEST_TOKEN> (or /palomas#staffTest=...); the page sends the token with the order and the server checks it here.
// Whatever the client sent as staffTest is overwritten; the token itself is never stored. Unset STAFF_TEST_TOKEN = no staff tests.
// Dot's N10 review: a request that CARRIES a staff token (body staffTestToken, or header x-cad-staff-test) that fails the check is
// refused (403, nothing created or charged); it is never quietly turned into a real order. No token at all = a normal real order.
const QA_CHECKER = require('./lib/qa-checker');
const STAFF_INVALID_MSG = 'Test link invalid or expired. No order was placed.';
const carriesStaffToken = (req, b) => (b && typeof b === 'object' && Object.prototype.hasOwnProperty.call(b, 'staffTestToken')) || req.get('x-cad-staff-test') != null;
function staffTestFrom(req, b) {
  if (!b || typeof b !== 'object') return false;
  const carried = carriesStaffToken(req, b);
  const tok = b.staffTestToken != null ? b.staffTestToken : req.get('x-cad-staff-test');
  b.staffTest = carried && GUARDS.staffTokenOk(typeof tok === 'string' ? tok : '');
  delete b.staffTestToken;
  if (carried && !b.staffTest) { console.warn('staff test link: token wrong or expired (request refused, nothing created)'); return 'invalid'; }
  return b.staffTest;
}
const refuseStaffInvalid = (res) => res.status(403).json({ error: STAFF_INVALID_MSG, staffTestInvalid: true });
// Test capture (Chad t550u, Dec 10 2026; CAD-HEIGZL; Dot's review): with live payments on, EVERY order the site flags as a test (the
// explicit staff signal, lib/golive-guards staffTestHits) AND every order that only looks suspicious (guessed markers on the payer, which
// stay normal live orders) sends the CAD inbox "POSSIBLE REAL CLIENT – please call to verify: <order id>" once, at the moment
// the order is created (quote, pay-now, pay-later, Zelle, review or Paloma's), so a real client caught by mistake is never silently lost.
// If the mail fails it is retried (30 s, 2 min, 10 min) and again on every server start until it goes out.
const TESTCAP = require('./lib/test-capture');
const TESTCAP_RETRY_MS = (process.env.TEST_CAPTURE_RETRY_MS ? process.env.TEST_CAPTURE_RETRY_MS.split(',').map(Number) : [30e3, 120e3, 600e3]);
async function possibleRealClientAlert(ord, stage, attempt = 0) {
  try {
    if (!LIVE.on() || !ord || !ord.id) return;
    const cur = findOrder(ord.id);
    const kind = cur && TESTCAP.classify(cur);
    if (cur && cur.qaChecker === true) return; // automated QA checker: no team alerts
    if (!kind) return; // nothing flagged, nothing suspicious
    if (attempt === 0 && cur.testCaptureAlert) return; // already sent, or already being retried: one alert per order
    const a = TESTCAP.buildAlert(cur, { stage, kind });
    if (attempt === 0) update(cur.id, (x) => { x.testCaptureAlert = { at: new Date().toISOString(), ok: false, attempts: 0, kind, stage: stage || '', markers: (kind === 'flagged' ? GUARDS.staffTestHits(cur) : GUARDS.guessedMarkerHits(cur)).map((h) => h.marker), likelyTeam: !!a.likelyTeam }; });
    const r = await teamAlert(a.subject, a.body, cur, { noPrefix: true });
    update(cur.id, (x) => { x.testCaptureAlert = { ...(x.testCaptureAlert || {}), ok: !!(r && r.ok), attempts: attempt + 1, lastError: (r && r.error) || '', lastAt: new Date().toISOString() }; });
    if (!(r && r.ok) && attempt < TESTCAP_RETRY_MS.length) setTimeout(() => possibleRealClientAlert(cur, stage, attempt + 1), TESTCAP_RETRY_MS[attempt]).unref();
    else if (!(r && r.ok)) console.error('test-capture alert gave up for', cur.id, r && r.error);
  } catch (e) { console.error('test-capture alert failed:', e.message); }
}
// After either order-creation route answers, check what it created (also covers duplicate submissions: alerted once per order).
function alertFlaggedOrders(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => { const r = json(body); try { const id = body && (body.id || (body.order && body.order.id)); if (id) setImmediate(() => possibleRealClientAlert({ id }, req.path === '/api/palomas/orders' ? 'order created (Paloma\u2019s page)' : 'order created (main page)')); } catch (_) {} return r; };
  next();
}
// Safety net: a flagged order created before this check existed, or whose first alert never went out, is alerted at the no-charge test checkout.
function liveTestDone(ord) {
  const cur = ord && findOrder(ord.id);
  if (cur) possibleRealClientAlert(cur, 'no-charge test checkout');
  return (cur && findOrder(cur.id)) || ord;
}
// On start, retry any POSSIBLE REAL CLIENT alert that never went out (server restarted before the retry).
setTimeout(() => { try { for (const o of load()) if (o.testCaptureAlert && o.testCaptureAlert.ok === false) possibleRealClientAlert(o, o.testCaptureAlert.stage, 1); } catch (_) {} }, Number(process.env.TEST_CAPTURE_STARTUP_MS || 20e3)).unref();

const checkoutInFlight = new Map();
// Last Stripe Checkout creation failure (no client data, keys masked), shown on /api/sync-status so the team can see why pay-now
// could not open Stripe (Nov 30 2026: real orders got 502 with nothing in view but the server log).
let lastCheckoutError = null;
const maskKeys = (t) => String(t || '').replace(/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9*]+/g, '$1_$2_***').slice(0, 300);
function noteCheckoutError(o, e) {
  lastCheckoutError = { at: new Date().toISOString(), orderId: o && o.id, partner: !!(o && o.partnerOrder), type: e && e.type, code: e && e.code, param: e && e.param, statusCode: e && e.statusCode, message: maskKeys(e && e.message) };
}
// A real client could carry a marker by accident (for example a 555 number): the team hears about every blocked order once.
function qaBlockedAlert(o, why) {
  const cur = findOrder(o.id); if (!cur || cur.qaBlockAlertedAt) return;
  update(o.id, (x) => { x.qaBlockAlertedAt = new Date().toISOString(); });
  if (!LIVE.on()) return;
  teamAlert(`QA-marked order kept out of live payment: ${o.id}`, `Order ${o.id} could not open a live card payment because it is marked as a test (${why}). Nothing was charged.\nIf this is a real client, the team can take payment another way and enter the job on the schedule.`);
}
function rememberMockMethod(order, payment) {
  const emailKey = (order.contact.email || '').toLowerCase();
  const book = loadCustomers();
  const entry = book[emailKey] || { email: emailKey, name: order.contact.name, savedMethods: [] };
  entry.savedMethods = entry.savedMethods || [];
  entry.savedMethods.push({
    type: payment.method, last4: payment.last4, bank: !!payment.bank,
    savedAt: new Date().toISOString(), orderId: order.id,
  });
  book[emailKey] = entry;
  saveCustomers(book);
}

// ---------- Zelle: 24-hour verification window (flag, never auto-delete) ----------
const ptTime = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const zelleSplitThreshold = () => {
  const n = Number((config.payment && config.payment.zelle && config.payment.zelle.splitThreshold));
  return n > 0 ? n : 750;
};
const zelleAmountOf = (o) => Number((o && o.payment && o.payment.amount) || (o && o.quote && o.quote.dueNow) || 0);
const isLargeZelle = (o) => zelleAmountOf(o) > zelleSplitThreshold();
// End of a YYYY-MM-DD calendar day in America/Los_Angeles.
function endOfPtDay(isoDate) {
  for (const off of ['-08:00', '-07:00']) {
    const ms = Date.parse(`${isoDate}T23:59:59.999${off}`);
    if (!Number.isFinite(ms)) continue;
    const ymd = new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    const hm = new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour12: false });
    if (ymd === isoDate && String(hm).startsWith('23:59')) return ms;
  }
  return Date.parse(`${isoDate}T23:59:59-08:00`);
}
// Small Zelle orders: hold the slot for the 24 h window. Orders over $750 keep the hold until the job date (not auto-released at 24 h).
function zelleSlotHoldMs(o, now = Date.now()) {
  const hours = (config.payment && config.payment.zelle && config.payment.zelle.holdHours) || 24;
  const base = hours * 3600 * 1000;
  if (!isLargeZelle(o)) return base;
  const iso = (o.schedule && (o.schedule.deliveryDate || o.schedule.date)) || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return base;
  const until = endOfPtDay(iso);
  return Number.isFinite(until) ? Math.max(base, until - now) : base;
}
const zelleOrders = () => load().filter((o) => o.payment && o.payment.method === 'zelle');
function zelleSweep(now = Date.now()) {
  const flagged = [];
  zelleOrders().filter((o) => o.payment.status === 'zelle_requested' && Date.parse(o.payment.dueBy) <= now && !o.payment.overdueFlaggedAt).forEach((o) => {
    update(o.id, (x) => { x.payment.overdueFlaggedAt = new Date(now).toISOString(); x.zelleOverdue = true; });
    const who = `${(o.contact || {}).name || ''}, ${(o.schedule || {}).date || ''}${(o.schedule || {}).deliveryDate ? ' / ' + o.schedule.deliveryDate : ''}`;
    const amt = Number(o.payment.amount).toFixed(2);
    if (isLargeZelle(o)) {
      // Temporary checkout hold is released once the sheet row is saved (that row is the slot).
      // If the write never landed, keep the hold until the job date so the slot is not dropped at 24 h.
      if (o.scheduleStatus !== 'saved') require('./lib/holds').extend(o.id, zelleSlotHoldMs(o, now));
      teamAlert('Large Zelle order: confirm the first payment arrived; full amount due before the job date', `Order ${o.id} (${who}) chose Pay by Zelle for $${amt}. It has been 24 hours. Please confirm whether the first payment arrived (match by the sender's name and amount). The full amount is due before the job date. The slot is still held. The site has not deleted anything.`);
    } else {
      teamAlert(`ZELLE NOT VERIFIED IN 24 H: ${o.id} — release the slot?`, `Order ${o.id} (${who}) chose Pay by Zelle and $${amt} has not been marked received by ${ptTime(o.payment.dueBy)} PT.
Check the CAD Zelle account for a transfer matching the sender's name and $${amt}. If it arrived, mark it received. If not, contact the client and, if you release the slot, clear its schedule rows by hand. The site has not deleted anything.`);
    }
    flagged.push(o.id);
  });
  return flagged;
}
setInterval(() => { try { zelleSweep(); } catch (e) { console.error('zelle sweep', e.message); } }, Number(process.env.ZELLE_SWEEP_MS) || 15 * 60 * 1000).unref();
setTimeout(() => { try { zelleSweep(); } catch {} }, 5000).unref();
const zelleAdminOk = (req) => typeof adminKeyOk === 'function' && adminKeyOk(req.query.key || req.get('x-admin-key'));
// Flagged list for the team: every Zelle order still waiting, and the ones past 24 h.
app.get('/api/admin/zelle', (req, res) => {
  if (!zelleAdminOk(req)) return res.status(401).json({ error: 'admin key required' });
  zelleSweep();
  const rows = zelleOrders().map((o) => ({ id: o.id, client: (o.contact || {}).name, email: (o.contact || {}).email, dates: [(o.schedule || {}).date, (o.schedule || {}).deliveryDate].filter(Boolean), amount: o.payment.amount, status: o.payment.status, requestedAt: o.payment.requestedAt, dueBy: o.payment.dueBy, overdue: o.payment.status === 'zelle_requested' && Date.parse(o.payment.dueBy) <= Date.now(), flaggedAt: o.payment.overdueFlaggedAt || null }));
  res.json({ waiting: rows.filter((r) => r.status === 'zelle_requested' && !r.overdue), overdue: rows.filter((r) => r.overdue), verified: rows.filter((r) => r.status === 'paid') });
});
// A person on the CAD team confirms the money arrived (the only way a Zelle order becomes PAID).
app.post('/api/admin/orders/:id/zelle-received', (req, res) => {
  if (!zelleAdminOk(req)) return res.status(401).json({ error: 'admin key required' });
  const o = findOrder(req.params.id);
  if (!o || !o.payment || o.payment.method !== 'zelle') return res.status(404).json({ error: 'not a Zelle order' });
  const by = String((req.body && req.body.by) || 'CAD team').slice(0, 60);
  update(o.id, (x) => { x.payment = { ...x.payment, status: 'paid', verifiedAt: new Date().toISOString(), verifiedBy: by, received: Number((req.body && req.body.amount) || x.payment.amount) }; delete x.zelleOverdue; });
  sheetSync.enqueue(o.id, 'payment');
  res.json({ order: findOrder(o.id) });
});

// Return from Stripe Checkout
app.get('/api/orders/:id/verify', async (req, res) => {
  const o = findOrder(req.params.id);
  if (!o) return res.status(404).json({ error: 'not found' });
  if (o.status === 'confirmed') return res.json({ order: o });
  if (stripe && req.query.session_id) {
    const s = await stripe.checkout.sessions.retrieve(req.query.session_id);
    // Confirm the job on submission, including ACH that is still processing / has not cleared (Chad, Nov 14 2026).
    const payment = STRIPE_CO.paymentFromSession(s, o.id);
    if (payment) {
      const method = payment.method;
      if (payment.saved && s.customer) {
        const book = loadCustomers();
        const emailKey = (o.contact.email || '').toLowerCase();
        const entry = book[emailKey] || { email: emailKey, name: o.contact.name, savedMethods: [] };
        entry.stripeCustomerId = typeof s.customer === 'string' ? s.customer : s.customer.id;
        entry.savedMethods = entry.savedMethods || [];
        entry.savedMethods.push({ type: method, savedAt: new Date().toISOString(), orderId: o.id, ref: s.id });
        book[emailKey] = entry;
        saveCustomers(book);
      }
      return res.json({ order: finalize(o.id, payment) });
    }
  }
  res.json({ order: o });
});


// TEST_MODE only: mock a later ACH settlement or a failed-after-processing path, then the customer can retry without a second amount due.
app.post('/api/orders/:id/mock-payment-update', (req, res) => {
  if (!TEST_MODE && !GUARDS.liveTestCheckout(findOrder(req.params.id), LIVE.on())) return res.status(404).json({ error: 'not found' });
  const o = findOrder(req.params.id);
  if (!o) return res.status(404).json({ error: 'not found' });
  const result = String((req.body && req.body.result) || '');
  if (result === 'fail' || result === 'failed') {
    const updated = update(o.id, (ord) => {
      ord.payment = { ...(ord.payment || {}), status: 'failed', failedAt: new Date().toISOString(), failReason: (req.body && req.body.reason) || 'mock_fail_after_processing' };
      ord.status = 'awaiting_payment';
      ord.statusNote = 'Payment failed after processing. The customer can retry. One amount is due; nothing was duplicated.';
    });
    return res.json({ order: findOrder(o.id), paymentStatus: require('./lib/payment-status').paymentStatusLabel(findOrder(o.id)) });
  }
  if (result === 'paid' || result === 'settle') {
    const pay = { ...(o.payment || {}), status: 'paid', settledAt: new Date().toISOString() };
    const cur = findOrder(o.id);
    if (cur.status !== 'confirmed') return res.json({ order: finalize(o.id, pay) });
    update(o.id, (ord) => { ord.payment = pay; delete ord.statusNote; });
    sheetSync.enqueue(o.id, 'payment');
    return res.json({ order: findOrder(o.id), paymentStatus: 'Paid' });
  }
  return res.status(400).json({ error: 'result must be fail or paid' });
});

// ---------- Paloma's Home Furnishings partner flow (/palomas) ----------
// A dedicated, streamlined order page for the showroom. Prices come from the same engine (member code PALOMAS = the 25% member
// rates), then the partner rules in lib/palomas.js. Orders go into the same store, emails, admin and schedule CSV as every other order.
const PAL = require('./lib/palomas');
const STRIPE_CO = require('./lib/stripe-checkout');
const ACCESS_PAL = require('./public/access');
app.get('/palomas', (_, res) => res.sendFile(path.join(__dirname, 'public', 'palomas', 'index.html')));
app.get('/api/palomas/config', (_, res) => res.json({
  partner: PAL.PARTNER_NAME, placedBy: PAL.PLACED_BY, pickups: Object.values(PAL.PICKUPS).map(({ key, label, detail }) => ({ key, label, detail })),
  rules: PAL.RULES, catalog: PAL.catalog, pay: { stripe: !!stripe, livemode: !!stripe && LIVE.on(), testMode: !stripe && TEST_MODE, partnerEmail: PAL.PARTNER_EMAIL },
  kinds: {
    furniture: FURNITURE_KINDS, groups: config.pricing.furniture.decorKindGroups,
    accents: config.pricing.furniture.accents.kinds,
  },
  access: ACCESS.MODES, flights: ACCESS.FLIGHTS,
  dedicated: DEDICATED.publicRules(), // dates only; the fee rules stay on the server
  hangHardware: (config.pricing && config.pricing.hangHardware) || {},
}));
function palomasPublicQuote(q) {
  if (q.special) return { special: true, shipping: q.shipping, review: q.review || '', quoteNote: q.quoteNote, notes: q.notes, unknownFurnitureKind: !!q.unknownFurnitureKind, wallArtTooHeavy: !!q.wallArtTooHeavy, hangTooHigh: !!q.hangTooHigh, hangHeightMissing: !!q.hangHeightMissing, customQuote: !!q.customQuote };
  const { engine, ...rest } = q;
  return rest;
}
// Staff code for the two hidden controls. Neutral wording on purpose: nothing here says what the controls do.
const unlockHits = new Map();
// Every way of guessing the code (unlock, quote with courtesy, order with courtesy / Paloma's Pay) shares one per-visitor limit
// on WRONG guesses, so the quote and order endpoints can't be used to brute-force it (audit Nov 18).
const codeTries = (req) => { const now = Date.now(); const ip = req.ip || 'x'; return { ip, now, hits: (unlockHits.get(ip) || []).filter((t) => now - t < 60000) }; };
const CODE_TRIES = Math.max(3, parseInt(process.env.CODE_TRIES_PER_MIN, 10) || 10); // tests raise it; production keeps 10 wrong guesses a minute
const codeBlocked = (req) => codeTries(req).hits.length >= CODE_TRIES;
const codeMiss = (req) => { const { ip, now, hits } = codeTries(req); hits.push(now); unlockHits.set(ip, hits); };
app.post('/api/palomas/unlock', (req, res) => {
  if (codeBlocked(req)) return res.status(429).json({ ok: false });
  const ok = PAL.staffCodeOk(String((req.body || {}).code || ''));
  if (!ok) codeMiss(req);
  res.json({ ok });
});
app.post('/api/palomas/quote', async (req, res) => {
  const b = req.body || {};
  if (b.courtesy) {
    if (codeBlocked(req)) b.courtesy = false;
    else if (!PAL.staffCodeOk(b.pin)) { b.courtesy = false; codeMiss(req); } // never applied without the staff code
  }
  b.items = (Array.isArray(b.items) ? b.items : []).filter((x) => x && typeof x === 'object').slice(0, 60);
  if (!b.items.length) return res.json({ empty: true });
  try {
    try { await require('./lib/dedicated-fee').prefetch(PAL.engineOrder(b, { member: true })); } catch (_) { /* dedicated fallback estimate */ }
    const pq = palomasPublicQuote(PAL.partnerQuote(b));
    try { if (typeof b.captureId === 'string') DRAFTS.recordQuote(b.captureId, b, pq, 'palomas'); } catch (e) { console.error('drafts: quote capture failed', e.message); }
    res.json(pq);
  } catch (e) { res.status(400).json({ error: 'Could not price that yet.' }); }
});
app.post('/api/palomas/availability', async (req, res) => {
  const b = req.body || {};
  if (!b.delivery || typeof b.delivery !== 'object') b.delivery = {};
  b.items = (Array.isArray(b.items) ? b.items : []).filter((x) => x && typeof x === 'object').slice(0, 60);
  const o = PAL.engineOrder(b, { member: true });
  const zip = String(o.dropoff.zip || '');
  if (!/^\d{5}/.test(zip)) return res.json({ days: [] });
  const conflict = sched.routeConflict(o.dropoff, 'delivery') || sched.routeConflict(o.pickup, 'pickup');
  if (conflict) return res.status(400).json({ error: conflict.message, conflict: true, days: [], requestQuote: true, prompt: 'Send quote request' });
  const verify = await require('./lib/address-verify').verifyLegs(o.pickup, o.dropoff, true, { skipGeocode: process.env.SKIP_GEOCODE === '1' });
  const quoteBy = require('./lib/business-days').quoteReplyBy();
  const verifyMeta = (extra = {}) => {
    if (!(verify.quote || !verify.ok)) return extra;
    return {
      quote: true, requestQuote: true, unverified: true, prompt: 'Send quote request', legs: verify.legs, quoteBy,
      error: verify.message || 'We couldn’t fully verify this address. You can still pick preferred route days; this will be a quote request and nothing is charged until approved.',
      ...extra,
    };
  };
  if (!verify.offerDates) {
    return res.json(verifyMeta({ days: [], error: verify.message || 'We couldn’t verify this address. Request a quote and we’ll confirm it by hand.' }));
  }
  if (sched.calendarUnavailable()) {
    return res.json({ days: [], quote: true, requestQuote: true, prompt: 'Send quote request', calendarUnavailable: true, quoteBy, error: 'Live schedule data isn’t available right now. Request a quote and we’ll confirm dates by hand.' });
  }
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(String(b.pickupDate || ''));
  const COUNT = 14; // next 14 available days; "Later date" asks for days from a chosen date (same scheduling rules)
  const laterOk = /^\d{4}-\d{2}-\d{2}$/.test(String(b.from || '')) && b.from >= sched.ptYmd();
  const dv = dedicatedView(o.pickup, o.dropoff), dedicatedBlocked = dv.dedicatedBlocked, ded = { dedicatedWhy: dv.dedicatedWhy, dedicatedNear: dv.dedicatedNear };
  if (b.leg === 'dropoff' && dateOk) {
    const start = laterOk && b.from > b.pickupDate ? b.from : b.pickupDate;
    return res.json(verifyMeta({ days: sched.availableDeliveryDays(o.dropoff, o.pickup, start, o, COUNT, laterOk ? { quickStops: 'all' } : {}), dedicatedBlocked, ...ded }));
  }
  const earliest = sched.availablePickupDays(o.pickup, o.dropoff, { order: o, count: COUNT });
  if (laterOk && earliest.length && b.from > earliest[0].date) return res.json(verifyMeta({ days: sched.availablePickupDays(o.pickup, o.dropoff, { from: new Date(b.from + 'T12:00:00Z'), count: COUNT, order: o, leadTime: 0, quickStops: 'all' }), earliest: earliest[0].date, dedicatedBlocked, ...ded }));
  res.json(verifyMeta({ days: earliest, earliest: (earliest[0] || {}).date, dedicatedBlocked, ...ded }));
});
app.post('/api/palomas/orders', alertFlaggedOrders, async (req, res) => {
  const b = req.body || {};
  if (staffTestFrom(req, b) === 'invalid') return refuseStaffInvalid(res);
  if (QA_CHECKER.fromRequest(req, b) === 'invalid') return res.status(403).json({ error: QA_CHECKER.INVALID_MSG, qaCheckerInvalid: true });
  try { if (CADMulti.needsHold(multiChecksFrom(b, 'Item'))) b.quoteOnly = true; } catch (_) { /* ignore */ }
  if (!b.delivery || typeof b.delivery !== 'object') b.delivery = {};
  b.items = (Array.isArray(b.items) ? b.items : []).filter((x) => x && typeof x === 'object');
  if ((b.courtesy || b.payer === 'palomas' || b.payLater) && (codeBlocked(req) || !PAL.staffCodeOk(b.pin))) { codeMiss(req); return res.status(403).json({ error: 'That option isn’t available.' }); }
  // Pay-later backup (Chad t2265u/t2266u, PALOMAS-PAYLATER-001): staff code only, client pays (never Paloma's Pay, never the payment
  // link), and the client's preferred method must be one of card / cash / check. Paying now stays the normal path.
  const payLater = b.payLater ? String((b.payLater && b.payLater.method) || '').trim().toLowerCase() : '';
  if (b.payLater && !PAY_LATER_METHODS.includes(payLater)) return res.status(400).json({ error: 'Select how the client prefers to pay: Card, Cash or Check.', payLaterMethod: true });
  if (payLater && (b.payer === 'palomas' || b.payMode === 'link')) return res.status(400).json({ error: 'Book now, client pays later can’t be combined with Paloma’s Pay or a payment link.' });
  // Same safeguards as the main flow: a repeat submission returns the existing order (before any date check), and the calendar is
  // re-read from the real schedule before the dates are checked.
  const fp = fingerprint(b);
  { const dup = load().find((x) => x.fingerprint === fp && Date.now() - Date.parse(x.createdAt) < DEDUPE_MS); if (dup) return res.json({ id: dup.id, status: dup.status, order: dup, duplicate: true }); }
  if (b.schedule && (b.schedule.date || b.schedule.deliveryDate) && !b.customDate) {
    const fresh = await GUARDS.freshSchedule();
    if (!fresh.ok && !(b.unverifiedAddress || b.quoteOnly)) return res.status(503).json({ error: GUARDS.SCHEDULE_UNAVAILABLE_MSG, scheduleUnavailable: true });
  }
  const errs = PAL.validate(b);
  const eo = PAL.engineOrder(b, { member: true });
  try { await DEDICATED.prefetch(eo); } catch (_) { /* dedicated fallback estimate */ }
  const q = errs.length ? null : PAL.partnerQuote(b);
  const sc = b.schedule || {};
  const customDate = !!b.customDate;
  if (!errs.length && customDate && !String(sc.customDateNote || '').trim()) errs.push('which dates would work (custom date request)');
  if (!errs.length && customDate) { const cp = DEDICATED.customNoteProblem({ ...eo, schedule: { customDateNote: sc.customDateNote }, dedicatedPickup: !!b.dedicatedPickup, dedicatedDelivery: !!b.dedicatedDelivery }); if (cp) errs.push(`other dates for your custom date request (${cp.replace(/\.$/, '')})`); }
  if (!errs.length && !q.special && !customDate) {
    const quoteReq = !!(b.unverifiedAddress || b.quoteOnly);
    const ordForDates = { ...eo, schedule: { date: sc.date, deliveryDate: sc.deliveryDate, customDateNote: sc.customDateNote || '' } };
    if (quoteReq) {
      if (sc.date && sc.deliveryDate && sc.deliveryDate >= sc.date) errs.push(...scheduleErrors(ordForDates));
    } else if (!sc.date || !sc.deliveryDate || sc.deliveryDate < sc.date) errs.push('pickup and delivery days');
    else errs.push(...scheduleErrors(ordForDates));
  }
  if (errs.length) {
    const f = errs.find((e) => /^INSTALL_FIT:/.test(e));
    if (f) return res.status(409).json({ error: f.replace(/^INSTALL_FIT:\s*/, ''), installFit: true });
    const t = errs.find((e) => /^TIME:/.test(e));
    if (t) return res.status(409).json({ error: t.replace(/^TIME:\s*/, ''), timeConflict: true });
    if (GUARDS.onlyDateErrors(errs)) return res.status(409).json({ error: GUARDS.PICK_AGAIN_MSG, timeConflict: true, pickAgain: true, detail: GUARDS.staleDateError(errs) });
    return res.status(400).json({ error: 'Missing: ' + errs.join(', ') });
  }
  const placedName = b.placedBy.name === 'Other' ? String(b.placedBy.other).trim() : b.placedBy.name;
  const pickup = PAL.pickupAddress(b.pickupLocation);
  const dropoff = eo.dropoff;
  const items = eo.items.map(routeDecorMirror);
  const outOfState = isOutOfState({ service: 'pickup_delivery', pickup, dropoff });
  const palomasPays = b.payer === 'palomas';
  const partnerInfo = {
    payer: palomasPays ? 'palomas' : 'client', payMode: b.payMode === 'link' ? 'link' : payLater ? 'later' : 'now',
    placedBy: placedName, pickupLocation: PAL.PICKUPS[b.pickupLocation].label, courtesy: !!b.courtesy,
    standard: q.standard, partnerPrice: q.partner, volumeOff: q.volumeOff, courtesyOff: q.courtesyOff,
  };
  const base = {
    id: newOrderId(load()), createdAt: new Date().toISOString(), fingerprint: fp,
    ...(GUARDS.isQa(b) ? { qa: true } : {}), // QA marker kept on the order: never paid through a LIVE checkout
    ...(b.staffTest === true ? { staffTest: true } : {}), // server-verified staff test link only (staffTestFrom)
    ...(b.qaChecker === true ? { qaChecker: true, test: true } : {}),
    crating: false, rush: false,
    dedicated: !customDate && !!(b.dedicatedPickup || b.dedicatedDelivery),
    dedicatedPickup: !customDate && !!b.dedicatedPickup,
    dedicatedDelivery: !customDate && !!b.dedicatedDelivery,
    customDate: customDate ? { note: String(sc.customDateNote || '').trim().slice(0, 500) } : false,
    // "Not sure": CAD confirms access with the client before the job. Stairs are priced up front (per flight, large pieces).
    accessReview: dropoff.accessMode === 'not_sure' || ACCESS_PAL.needsReview(dropoff) || PAL.accessUnsure(b.access),
    member: true, memberCode: PAL.PARTNER_CODE, memberCompany: PAL.PARTNER_NAME, heard: { repeatClient: true }, referral: false,
    declaredValueProtection: (items || []).some((it) => { const v = Number(it.value) || 0; return v > 0 && v <= 50000; }),
    items, pickup, dropoff,
    // The client is the booker (confirmation and payment link go to them). The payer is the client, or Paloma's when they choose to pay.
    contact: { name: b.delivery.name.trim(), email: b.delivery.email.trim(), phone: b.delivery.phone.trim(), company: '', clientType: `Partner: ${PAL.PARTNER_NAME}`, ...(b.delivery.phoneConfirmed === true ? { phoneConfirmed: true } : {}) },
    partner: { type: 'Partner', name: PAL.PARTNER_NAME, email: PAL.PARTNER_EMAIL, phone: PAL.PARTNER_PHONE },
    contact2: (b.delivery.client2 && String(b.delivery.client2.name || '').trim()) ? { name: String(b.delivery.client2.name).trim(), phone: String(b.delivery.client2.phone || '').trim(), email: String(b.delivery.client2.email || '').trim() } : null,
    // Multi-item check (Dec 9 2026): a custom item name read like several pieces and the client confirmed one piece -> CHECK PIECE COUNT on the SCHEDULE row.
    ...multiItemField(b, 'Item'),
    partnerOrder: true, partnerInfo, payer: palomasPays ? 'other' : 'me', payerOther: palomasPays ? { name: PAL.PARTNER_NAME, email: PAL.PARTNER_EMAIL, phone: PAL.PARTNER_PHONE } : {},
    notes: [`Partner order placed by ${placedName} (${PAL.PARTNER_NAME}); pickup: ${partnerInfo.pickupLocation}.`, (dropoff.accessMode === 'not_sure' || PAL.accessUnsure(b.access)) ? 'TEAM REVIEW: access is NOT CONFIRMED (customer was not sure). Confirm access with the client before the job; any extra fee needs their approval first.' : '', String(b.delivery.notes || '').trim()].filter(Boolean).join(' '),
    emails: [],
  };
  if (q.review === 'heavy' || outOfState || q.shipping) {
    const order = {
      ...base, status: 'pending_approval', service: 'crating_shipping', serviceLabel: q.review === 'heavy' ? 'Heavy-item review (pickup + delivery)' : SERVICES.crating_shipping.label, requestedService: 'pickup_delivery', outOfState: q.review !== 'heavy',
      ...(q.review === 'heavy' ? { reviewReason: 'heavy', notes: `TEAM REVIEW: a piece over ${PAL.HEAVY_REVIEW_LB} lb (weight given or stated in the item name). Confirm weight, dimensions, crew and price before quoting. ` + base.notes } : {}),
      shipping: { flexible: true, notes: 'Partner order from the Paloma’s flow; confirm destination service level and dates.' },
      schedule: { date: '', region: 'Shipping', deliveryLater: false, deliveryDate: '', timePref: 'none', timeNote: '', deliveryTimePref: 'none', deliveryTimeNote: '' },
    };
    order.quote = quote({ ...order, memberCode: PAL.PARTNER_CODE });
    const all = load(); all.unshift(order); save(all);
    await acceptQuoteRequest(order, b);
    const sent = email.send('quote_received', order);
    update(order.id, (x) => x.emails.push(sent));
    return res.json({ id: order.id, status: order.status, quote: { special: true }, order: findOrder(order.id) });
  }
  if (customDate) {
    const note = String((sc.customDateNote || '')).trim().slice(0, 500);
    const order = {
      ...base, status: 'pending_approval', service: 'pickup_delivery', serviceLabel: SERVICES.pickup_delivery.label,
      schedule: { date: sc.date || '', deliveryDate: sc.deliveryDate || '', deliveryLater: !!(sc.deliveryDate && sc.date && sc.deliveryDate > sc.date), region: sc.date ? (sched.regionForDate(new Date(sc.date + 'T12:00:00Z')) || '') : '', timePref: 'none', timeNote: '', deliveryTimePref: 'none', deliveryTimeNote: '', customDateNote: note },
      notes: `CUSTOM DATE REQUEST: ${note}. Nothing is charged until we confirm the date. ` + base.notes,
    };
    const lines = [
      ...palReceiptLines(q),
      ...(q.volumeOff ? [{ label: `Partnership volume discount: additional ${PAL.RULES.volumePct}% off (delivery orders of $${PAL.RULES.volumeThreshold.toLocaleString('en-US')}+ after partnership pricing)`, amount: -q.volumeOff }] : []),
      ...(q.courtesyOff ? [{ label: "Manager's courtesy", amount: -q.courtesyOff }] : []),
    ];
    order.quote = {
      ...q.engine, notes: (q.engine.notes || []).filter((n) => n !== ACCESS_PAL.PRICE_NOTE), accessFeeNote: q.accessFeeNote, accessReview: !!q.accessReview, totalLabel: q.totalLabel, lines, total: q.total, regularTotal: q.total, protection: q.protection, protectionAmount: q.protectionAmount || 0, member: true, memberCompany: PAL.PARTNER_NAME,
      ...q.payment,
      partnerPricing: { standard: q.standard, partnerPrice: q.partner, partnerSavings: q.partnerSavings, volumeOff: q.volumeOff, courtesyOff: q.courtesyOff, delivery: q.delivery, items: q.lines.map(({ label, standard, amount, after, qty }) => ({ label, standard, partner: amount, allIn: after, qty })) },
      reviewOnly: true, quoteNote: 'We’ll schedule it and confirm the date with you before anything is charged.',
    };
    const allC = load(); allC.unshift(order); save(allC);
    await acceptQuoteRequest(order, b);
    const sentC = email.send('quote_received', order);
    update(order.id, (x) => x.emails.push(sentC));
    return res.json({ id: order.id, status: order.status, quote: { total: q.total, dueNow: 0, review: true, customDate: true }, order: findOrder(order.id) });
  }
  if (b.unverifiedAddress || b.quoteOnly) {
    const palSvcQ = (b.service === 'delivery_install') ? 'delivery_install' : 'pickup_delivery';
    const order = {
      ...base, status: 'pending_approval', service: palSvcQ, serviceLabel: SERVICES[palSvcQ].label,
      unverifiedAddress: !!b.unverifiedAddress, quoteOnly: true,
      schedule: { date: sc.date || '', deliveryDate: sc.deliveryDate || '', deliveryLater: !!(sc.deliveryDate && sc.date && sc.deliveryDate > sc.date), region: sc.date ? (sched.regionForDate(new Date(sc.date + 'T12:00:00Z')) || '') : '', timePref: 'none', timeNote: '', deliveryTimePref: 'none', deliveryTimeNote: '' },
    };
    const linesQ = [
      ...palReceiptLines(q),
      ...(q.volumeOff ? [{ label: `Partnership volume discount: additional ${PAL.RULES.volumePct}% off (delivery orders of $${PAL.RULES.volumeThreshold.toLocaleString('en-US')}+ after partnership pricing)`, amount: -q.volumeOff }] : []),
      ...(q.courtesyOff ? [{ label: "Manager's courtesy", amount: -q.courtesyOff }] : []),
    ];
    order.quote = {
      ...q.engine, notes: (q.engine.notes || []).filter((n) => n !== ACCESS_PAL.PRICE_NOTE), accessFeeNote: q.accessFeeNote, accessReview: !!q.accessReview, totalLabel: q.totalLabel, lines: linesQ, total: q.total, regularTotal: q.total, protection: q.protection, protectionAmount: q.protectionAmount || 0, member: true, memberCompany: PAL.PARTNER_NAME,
      ...q.payment, dueNow: 0,
      partnerPricing: { standard: q.standard, partnerPrice: q.partner, partnerSavings: q.partnerSavings, volumeOff: q.volumeOff, courtesyOff: q.courtesyOff, delivery: q.delivery, items: q.lines.map(({ label, standard, amount, after, qty }) => ({ label, standard, partner: amount, allIn: after, qty })) },
      reviewOnly: true, quoteNote: 'We’ll confirm the address and dates with you. Nothing is charged until approved.',
    };
    const allQ = load(); allQ.unshift(order); save(allQ);
    await acceptQuoteRequest(order, b);
    const sentQ = email.send('quote_received', order);
    update(order.id, (x) => x.emails.push(sentQ));
    return res.json({ id: order.id, status: order.status, quote: { total: q.total, dueNow: 0, review: true, quoteRequest: true }, order: findOrder(order.id) });
  }
  if (q.special && (q.hangHeightMissing || q.hangTooHigh)) {
    return res.status(400).json({ error: q.quoteNote || (q.hangHeightMissing ? 'Install height needed for an exact quote.' : 'A piece whose top is 18 ft and up needs a custom quote.'), customQuote: true, payable: false });
  }
  if (q.special && q.unknownFurnitureKind) {
    const palSvcU = (b.service === 'delivery_install') ? 'delivery_install' : 'pickup_delivery';
    const order = {
      ...base, status: 'pending_approval', service: palSvcU, serviceLabel: SERVICES[palSvcU].label, quoteOnly: true,
      schedule: { date: sc.date || '', deliveryDate: sc.deliveryDate || '', deliveryLater: !!(sc.deliveryDate && sc.date && sc.deliveryDate > sc.date), region: sc.date ? (sched.regionForDate(new Date(sc.date + 'T12:00:00Z')) || '') : '', timePref: 'none', timeNote: '', deliveryTimePref: 'none', deliveryTimeNote: '' },
    };
    order.quote = { paymentPlan: 'quote', payable: false, dueNow: null, total: null, customQuote: true, unknownFurnitureKind: true, quoteNote: q.quoteNote, lines: [], member: true, memberCompany: PAL.PARTNER_NAME };
    const allU = load(); allU.unshift(order); save(allU);
    await acceptQuoteRequest(order, b);
    const sentU = email.send('quote_received', order);
    update(order.id, (x) => x.emails.push(sentU));
    return res.json({ id: order.id, status: order.status, quote: { total: null, dueNow: null, review: true, quoteRequest: true, customQuote: true }, order: findOrder(order.id) });
  }
  const palSvc = (b.service === 'delivery_install') ? 'delivery_install' : 'pickup_delivery';
  const order = {
    ...base, status: 'awaiting_payment', service: palSvc, serviceLabel: SERVICES[palSvc].label,
    schedule: { date: sc.date, deliveryDate: sc.deliveryDate, deliveryLater: sc.deliveryDate > sc.date, region: sched.regionForDate(new Date(sc.date + 'T12:00:00Z')), timePref: 'none', timeNote: '', deliveryTimePref: 'none', deliveryTimeNote: '' },
  };
  const lines = [
    ...palReceiptLines(q),
    ...(q.volumeOff ? [{ label: `Partnership volume discount: additional ${PAL.RULES.volumePct}% off (delivery orders of $${PAL.RULES.volumeThreshold.toLocaleString('en-US')}+ after partnership pricing)`, amount: -q.volumeOff }] : []),
    ...(q.courtesyOff ? [{ label: "Manager's courtesy", amount: -q.courtesyOff }] : []),
  ];
  order.quote = {
    ...q.engine, notes: (q.engine.notes || []).filter((n) => n !== ACCESS_PAL.PRICE_NOTE), accessFeeNote: q.accessFeeNote, accessReview: !!q.accessReview, totalLabel: q.totalLabel, lines, total: q.total, regularTotal: q.total, protection: q.protection, protectionAmount: q.protectionAmount || 0, member: true, memberCompany: PAL.PARTNER_NAME,
    ...q.payment, // same payment plan as the main site (paid in full; 50% at booking from $3,000)
    partnerPricing: { standard: q.standard, partnerPrice: q.partner, partnerSavings: q.partnerSavings, volumeOff: q.volumeOff, courtesyOff: q.courtesyOff, delivery: q.delivery, items: q.lines.map(({ label, standard, amount, after, qty }) => ({ label, standard, partner: amount, allIn: after, qty })) },
  };
  // Pay-by-link: the client can't pay at the showroom. Nothing is scheduled (no CSV row) until the link is paid.
  if (b.payMode === 'link') {
    order.statusNote = 'Awaiting payment — not scheduled until paid';
    order.paymentLink = { sentAt: new Date().toISOString(), lastEmailAt: new Date().toISOString(), reminders: 0 };
  }
  // Date Guard rules (remote area, NEED HELPER, Monday OC, oversized, no street number): booking, not a request (Chad, Nov 23 2026,
  // same as the general flow since 1212877). The order books and pays now at the shown price; the review is kept on the order so
  // the schedule row is flagged (REMOTE AREA / NEED HELPER ...) and finalize() sends the team a CHECK PAID BOOKING alert.
  const rvp = RULES.review(order);
  if (rvp.kinds.length) order.review = rvp;
  { const held = holdSlots(order, b.payMode === 'link'); if (!held.ok) return res.status(409).json({ error: 'That date just filled up. Please pick another date.', full: held.full, timeConflict: true, pickAgain: true }); }
  if (payLater) order.partnerInfo = { ...order.partnerInfo, payLater };
  const all = load(); all.unshift(order); save(all); draftSubmitted(order, b);
  if (payLater) {
    // Booked now without payment: same checks, holds and schedule write as a paid booking; the sheet says AMT DUE / PAY LATER and
    // the team gets one "PAYMENT STILL NEEDS TO BE COLLECTED" alert. The client gets the normal warm confirmation (client only).
    const payment = { method: 'pay_later', status: 'pay_later', preferred: payLater, amount: 0, requestedAt: new Date().toISOString() };
    const done = finalize(order.id, payment) || findOrder(order.id);
    payLaterAlert(done);
    return res.json({ id: order.id, status: done.status, quote: { total: q.total, dueNow: q.payment.dueNow }, order: done, payLater: true });
  }
  let linkEmail;
  if (b.payMode === 'link') {
    const sent = email.send('payment_link', order);
    update(order.id, (x) => x.emails.push(sent));
    // Really send it (Chad t2257u), to the client only, through the CAD Google account. The staff screen says "emailed" only on success.
    const to = String((order.contact && order.contact.email) || '').trim();
    if (order.qaChecker === true) linkEmail = { ok: true, skipped: 'qa-checker' };
    else if (!/\S+@\S+\.\S+/.test(to) || isPartnerAddress(to)) linkEmail = { ok: false, error: 'no client email' };
    else {
      const cur = findOrder(order.id);
      const { subject, body } = email.paymentLinkText(cur);
      linkEmail = await Promise.race([
        sheetSync.mail(to, subject, body, email.paymentLinkHtml(cur).html),
        new Promise((r) => setTimeout(() => r({ ok: false, error: 'timed out' }), 25000)),
      ]).catch((e) => ({ ok: false, error: e.message }));
    }
    update(order.id, (x) => { x.emailDelivery = [...(x.emailDelivery || []), { to, kind: 'payment_link', ok: !!linkEmail.ok, error: linkEmail.ok ? undefined : linkEmail.error, at: new Date().toISOString() }]; if (x.paymentLink) x.paymentLink.emailed = !!linkEmail.ok; });
    if (!linkEmail.ok) teamAlert(`PAYMENT LINK EMAIL FAILED for ${order.id}`, `The Paloma's payment link to ${to || '(no email)'} did not send: ${linkEmail.error}. Please send the client this link: ${email.payUrl(order)}`);
  }
  res.json({ id: order.id, status: order.status, quote: { total: q.total, dueNow: q.payment.dueNow }, order: findOrder(order.id), ...(linkEmail ? { linkEmail: { ok: !!linkEmail.ok, payUrl: linkEmail.ok ? undefined : email.payUrl(order) } } : {}) });
});

// One payment reminder per day until a payment-link order is paid (simple in-process timer; Render restarts clear test data anyway).
const REMINDER_MS = 24 * 3600 * 1000, REMINDER_MAX = 30;
function runPaymentReminders(now = Date.now()) {
  const sent = [];
  load().filter((o) => o.status === 'awaiting_payment' && o.paymentLink && (o.paymentLink.reminders || 0) < REMINDER_MAX).forEach((o) => {
    if (now - Date.parse(o.paymentLink.lastEmailAt) < REMINDER_MS) return;
    const e = email.send('payment_reminder', o);
    update(o.id, (x) => { x.emails.push(e); x.paymentLink.reminders = (x.paymentLink.reminders || 0) + 1; x.paymentLink.lastEmailAt = new Date(now).toISOString(); });
    sent.push(o.id);
  });
  return sent;
}
setInterval(() => { try { runPaymentReminders(); } catch (e) { console.error('reminder run failed', e.message); } }, 15 * 60 * 1000).unref();
app.post('/api/admin/payment-reminders/run', (req, res, next) => (ADMIN_ON && adminKeyOk(req.query.key || req.get('x-admin-key')) ? next() : res.status(401).json({ error: 'admin key required' })),
  (req, res) => { const t = Date.parse((req.body || {}).asOf); res.json({ sent: runPaymentReminders(Number.isFinite(t) ? t : Date.now()) }); });

// ---------- Admin (prototype: simple shared key) ----------
const adminKeyOk = (k) => ADMIN_ON && typeof k === 'string' && k.length === ADMIN_KEY.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(ADMIN_KEY));
const admin = (req, res, next) => {
  if (!ADMIN_ON) return res.status(503).json({ error: 'Admin is turned off on this server (ADMIN_KEY is not set).' });
  return adminKeyOk(req.query.key || req.get('x-admin-key')) ? next() : res.status(401).json({ error: 'admin key required' });
};
// ---------- Abandoned-order capture (Chad t2277u) ----------
// The page saves who the client is once a name plus a phone or email is typed, and how far they got. Nothing here contacts the
// client, charges, holds a date or writes the SCHEDULE; abandoned drafts go only to the ABANDONED CART tab (right of SCHEDULE 2027).
const draftHits = new Map();
app.post('/api/drafts', (req, res) => {
  const ip = req.ip || '?', now = Date.now();
  const h = (draftHits.get(ip) || []).filter((t) => now - t < 60e3); h.push(now); draftHits.set(ip, h);
  if (draftHits.size > 5000) draftHits.clear();
  if (h.length > 60) return res.status(429).json({ ok: false });
  const b = req.body || {};
  // Coarse device for the Checkout Journey (Mobile / Tablet / Desktop + browser family). No IP, no fingerprint.
  if (b && typeof b === 'object' && !b.device) b.device = DRAFTS.deviceOf(req.get('user-agent'));
  const r = DRAFTS.upsert(b, b.flow === 'palomas' ? 'palomas' : 'cad');
  res.status(r.ok ? 200 : 400).json(r.ok ? { ok: true, id: r.id } : { ok: false, error: r.error });
});
app.get('/api/drafts/:id', (req, res) => res.json(DRAFTS.brief(req.params.id)));
app.get('/api/admin/abandoned', admin, (req, res) => res.json({ status: DRAFTS.status(), columns: DRAFTS.COLUMNS, drafts: DRAFTS.list({ all: req.query.all === '1' }) }));
app.post('/api/admin/abandoned/push', admin, async (req, res) => res.json(await DRAFTS.push({ ids: req.query.id ? String(req.query.id).split(',') : null })));
app.get('/api/admin/orders', admin, (_, res) => res.json({ orders: load().map((o) => ({ ...o, itemLines: piecesOf(o).map((it, i) => (o.partnerOrder ? itemLine(it) : require('./lib/itemtypes').pieceDetail(it, i))), ...(o.service === 'crating_shipping' ? { shippingLines: require('./lib/shiptext').lines(o) } : {}) })), columns: schedule.COLUMNS, letters: schedule.LETTERS }));
app.get('/api/admin/schedule.csv', admin, (_, res) => {
  const rows = [schedule.COLUMNS, ...load().filter((o) => o.status === 'confirmed').flatMap(schedule.rowsForOrder)];
  res.type('text/csv').set('Content-Disposition', 'attachment; filename="cad-schedule-2026-online-orders.csv"').send(schedule.toCsv(rows));
});
app.get('/api/admin/orders/:id/rows', admin, (req, res) => { const o = findOrder(req.params.id); res.json({ rows: o && o.status === 'confirmed' ? schedule.rowsForOrder(o) : [] }); });
app.post('/api/admin/orders/:id/email/:kind', admin, (req, res) => {
  const o = findOrder(req.params.id);
  if (!o || !email.TEMPLATES[req.params.kind]) return res.status(404).json({ error: 'not found' });
  const sent = email.send(req.params.kind, o, req.body || {});
  update(o.id, (x) => x.emails.push(sent));
  res.json(sent);
});

// Approve a rush / dedicated quote, set the final price, and write a payment-link email to outbox (not sent).
app.post('/api/admin/orders/:id/approve', admin, (req, res) => {
  const o = findOrder(req.params.id);
  if (!o) return res.status(404).json({ error: 'not found' });
  if (o.status !== 'pending_approval') return res.status(400).json({ error: 'Only pending quote requests can be approved.' });
  // A date-review request (pencil-in, helper, Monday OC) is regular-rate priced: approving without a price confirms the shown total.
  const reviewOnly = !!(o.quote && o.quote.reviewOnly);
  const price = Number(req.body.price != null && req.body.price !== '' ? req.body.price : (reviewOnly ? o.quote.total : NaN));
  if (!Number.isFinite(price) || price <= 0) return res.status(400).json({ error: 'Enter an approved price greater than 0.' });
  // Re-check the held date(s) before the client gets a payment link: the hold may have expired while the team decided.
  if (o.review && o.review.needed && o.schedule && o.schedule.date && !o.rush && !o.dedicated) {
    const held = holdSlots(o, true);
    if (!held.ok) return res.status(409).json({ error: 'That date is no longer free (full or held). Pick another date with the client before approving.', full: held.full });
  }
  const low = o.quote.quoteRange && o.quote.quoteRange.low;
  const high = o.quote.quoteRange && o.quote.quoteRange.high;
  const updated = update(o.id, (ord) => {
    ord.quote = applyApprovedPrice(ord.quote, price, ord.service);
    ord.status = 'awaiting_payment';
    ord.approvedAt = new Date().toISOString();
    ord.approvedNote = req.body.note || '';
    if (low && high && (price < low || price > high)) {
      ord.approvedNote = [ord.approvedNote, `Price $${price} is outside the estimated range $${low}–$${high}.`].filter(Boolean).join(' ');
    }
  });
  const sent = email.send('quote_approved', findOrder(o.id));
  update(o.id, (x) => x.emails.push(sent));
  const pc = payerCopy(findOrder(o.id));
  if (pc) { const s2 = email.send('quote_approved', findOrder(o.id), pc); update(o.id, (x) => x.emails.push(s2)); }
  res.json({ order: findOrder(o.id), paymentUrl: email.payUrl(updated), email: sent });
});

app.get('/api/admin/date-guard', admin, (_, res) => res.json({ guard: require('./lib/sheet-days').snapshot(), holds: require('./lib/holds').snapshot(), sync: sheetSync.status() }));
app.post('/api/admin/date-guard/refresh', admin, async (_, res) => res.json(await require('./lib/sheet-days').refresh()));
app.use('/outbox', (req, res, next) => (adminKeyOk(req.query.key) ? next() : res.status(401).end()), express.static(storage.dir('outbox')));
app.get('/admin', (_, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.use((err, req, res, next) => {
  // Bad JSON, too-large bodies and other client mistakes are a 4xx with a plain message, never a 500.
  if (err && (err.type === 'entity.parse.failed' || err.status === 400)) return res.status(400).json({ error: 'That request couldn’t be read. Please refresh the page and try again.' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That request is too large. Please shorten the notes or remove photos and try again.' });
  console.error(err); res.status(500).json({ error: 'Something went wrong on our side. Please try again, or reach us through our Contact Us page at californiaartdelivery.com/pages/contact.' });
});
// Schedule-sheet hand-off: status (no personal data) and the start-up reconcile.
// The paid-order check runs 30 minutes after this process starts, then every 30 minutes. It is not on the clock.
const RECONCILE_MS = 30 * 60 * 1000;
const reconcileArmedAt = Date.now();
let reconcileNextAt = reconcileArmedAt + RECONCILE_MS;
try {
  const all = load();
  if (require('./lib/order-corrections').apply(all)) save(all);
} catch (e) { console.error('order corrections', e.message); }
app.get('/api/sync-status', (_, res) => res.json({
  ...sheetSync.status(), lastCheckoutError, abandonedCart: DRAFTS.status(),
  dayCheck: (({ fetchedAt, stale, error }) => ({ fetchedAt, stale, error }))(require('./lib/sheet-days').snapshot()),
  paidReconcile: (() => { const orders = load(); const ids = sheetSync.reconcileIds(orders); return { everyMs: RECONCILE_MS, armedAt: new Date(reconcileArmedAt).toISOString(), nextAt: new Date(reconcileNextAt).toISOString(), ids, anchorIds: sheetSync.scheduleAnchorIds(orders) }; })(),
}));
sheetSync.start({
  orders: () => load(), find: (id) => findOrder(id),
  saved: (id, result) => { try { require('./lib/sheet-days').bump(findOrder(id)); } catch {} update(id, (x) => { x.scheduleStatus = 'saved'; x.scheduleSavedAt = new Date().toISOString(); x.scheduleRef = result; }); if (sheetSync.configured()) sendConfirmationEmails(id);
    try { const o = findOrder(id); if (o && !schedule.isTestOrder(o) && !(result && result.test)) teamAlert(`NEW ONLINE ORDER on the schedule: ${id}`, `Order ${id} ${schedule.isMockPayment(o) ? 'went through the test checkout (online payments are off): PAYMENT NOT COLLECTED, nothing was charged. Its' : (o.payment && o.payment.status === 'pay_later') ? 'was booked WITHOUT payment (PAY LATER: payment still needs to be collected) and its' : (o.payment && o.payment.status === 'zelle_requested') ? 'was booked with PAY BY ZELLE: NOT PAID YET, the Zelle transfer still has to be verified, and its' : 'was paid and its'} rows are saved on the ${(result && result.tab) || 'SCHEDULE 2026'} tab (first row ${(result && result.firstRow) || '?'}).\nClient: ${(o.contact || {}).name || ''} ${(o.contact || {}).phone || ''}\nDate(s): ${(o.schedule || {}).date || ''}${(o.schedule || {}).deliveryDate ? ' / delivery ' + o.schedule.deliveryDate : ''}\nService: ${o.serviceLabel || o.service}\nThe independent checker re-reads the rows every 30 minutes and alerts on any mismatch.`, { ...o, id: undefined }); } catch {}
  },
  exception: (id) => update(id, (x) => { x.scheduleStatus = 'exception'; }),
});
// Two-way reconciliation every 30 min: confirmed payments missing from the schedule tab, and schedule rows without an order.
// Zelle "Payment Requested", cancelled, refunded and test orders are not in this list.
setInterval(async () => {
  reconcileNextAt = Date.now() + RECONCILE_MS;
  try {
    if (sheetSync.configured()) {
      const orders = load();
      const paidIds = sheetSync.reconcileIds(orders);
      const anchorIds = sheetSync.scheduleAnchorIds(orders);
      // orderIds stays the anchor list so a schedule script that has not yet been updated
      // does not call every existing row "a row without an order". paidIds is the missing-payment list.
      await sheetSync.call({ action: 'reconcile', orderIds: anchorIds, paidIds, anchorIds });
    }
  } catch (e) { console.error('reconcile failed', e.message); }
  await forgetCancelledAndTestInVerifier();
}, RECONCILE_MS).unref();
// The hourly-ish "ALERT: online-order check found N problem(s)" comes from the schedule script's verifier (verifyAll). Tell it to stop
// watching cancelled, refunded and test orders (see sheetSync.verifierForgetIds). Runs with every reconcile and once shortly after boot.
async function forgetCancelledAndTestInVerifier() {
  try {
    if (!sheetSync.configured()) return;
    const r = await sheetSync.forgetVerifierState(load());
    if (r.removed.length) console.log('verifier: stopped watching ' + r.removed.join('; '));
    if (r.error) console.error('verifier forget failed', r.error);
  } catch (e) { console.error('verifier forget failed', e.message); }
}
setTimeout(forgetCancelledAndTestInVerifier, 90 * 1000).unref();
require('./lib/sheet-days').start();
DRAFTS.start({
  orders: () => load(),
  saved: (id, result) => { try { update(id, (x) => { x.quoteSheet = { ok: true, at: new Date().toISOString(), error: '', tab: 'ABANDONED CARTS (Schedule Format)', draftId: (result && result.draftId) || '', rows: (result && result.written) || null }; }); } catch (_) {} },
});
app.listen(PORT, () => console.log(`CAD ordering prototype → ${BASE_URL}  (admin: ${ADMIN_ON ? BASE_URL + '/admin?key=<ADMIN_KEY>' : 'off'})`));
