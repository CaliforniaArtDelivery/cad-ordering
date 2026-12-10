#!/usr/bin/env node
/**
 * READ-ONLY list of recent orders that were routed to the no-charge / TEST path (or would have been by the old "any contact" rule),
 * so the team can phone any that may be real clients. Chad t550u, Dec 10 2026 (CAD-HEIGZL).
 *
 *   node scripts/list-test-flagged-orders.js [--file path/orders.json | --dir STORAGE_DIR] [--days 30] [--all] [--json] [--stripe]
 *
 * --stripe: also check every listed order against Stripe, READ-ONLY (GET /v1/checkout/sessions only): was any money actually taken for
 *   an order that went down the no-charge path, or did a real client never pay? Needs a Stripe key in the environment:
 *   STRIPE_RECON_KEY (recommended: a RESTRICTED key, rk_live_..., with only "Checkout Sessions: Read" permission), else STRIPE_SECRET_KEY.
 *   STRIPE_API_BASE overrides https://api.stripe.com (tests use a local stand-in). Without a key, --stripe says so and lists anyway.
 *
 * Source: orders.json from --file, or <--dir | $STORAGE_DIR | repo root>/data/orders.json. It only READS that one file: it never
 * writes, never sends mail, never contacts the schedule bridge, and only talks to Stripe (GET, read-only) with --stripe, and does not require the server. A dry run by design.
 * Never point it at production data from a laptop; run it on the host that owns the disk (Render shell) when the team asks for it.
 *
 * Why an order is listed (column "Why"):
 *   test checkout      payment.testOrder / a mock payment: the no-charge checkout was used, nothing was charged
 *   staff signal       placed through the staff test link (order.staffTest, token checked by the server): TEST copy
 *   team code          a staff team code ($1 live charge to the TEST copy, or $0 booking)
 *   QA flag            order.qa was set at creation
 *   OLD RULE           a guessed marker (fake-looking phone, the word "test", example.com...) on ANY contact, including the recipient
 *                      or pickup contact: the pre-fix rule would have sent it to the TEST copy. Quote and unpaid orders show up here
 *   suspicious (live)  guessed marker on the payer only: stayed a normal live order, but the team was asked to verify
 * Without --all, orders that are clearly the team's own tests (team / QA payer email) are marked "likely team test" but still listed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
// Some lib modules create their working folders (data/, outbox/) under STORAGE_DIR when they are loaded. Point that at a throwaway OS temp
// folder BEFORE loading them, so this script can never create or touch anything on the real data disk. The orders file is read first.
const REAL_STORAGE = process.env.STORAGE_DIR || path.join(__dirname, '..');
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'list-flagged-scratch-'));
process.env.STORAGE_DIR = SCRATCH;
process.on('exit', () => { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_) { /* best effort */ } });
const G = require('../lib/golive-guards');
const S = require('../lib/schedule');

function parseArgs(argv) {
  const a = { days: 30, all: false, json: false, file: '', dir: '', stripe: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--file') a.file = argv[++i]; else if (k === '--dir') a.dir = argv[++i];
    else if (k === '--days') a.days = Number(argv[++i]); else if (k === '--all') a.all = true; else if (k === '--json') a.json = true; else if (k === '--stripe') a.stripe = true;
    else if (k === '-h' || k === '--help') a.help = true;
    else { console.error('Unknown option: ' + k); process.exit(2); }
  }
  return a;
}

/** The pre-fix rule: a guessed marker on ANY contact of the order. */
function legacyHits(o) {
  const hits = [];
  const chk = (field, who) => {
    if (!who || typeof who !== 'object') return;
    const name = who.name || who.contactName, phone = who.phone || who.contactPhone, email = who.email;
    if (email && S.isTestEmail(email)) hits.push(`${field} email ${email}`);
    if (phone && S.isTestPhone(phone)) hits.push(`${field} phone ${phone}`);
    if (name && S.isTestName(name)) hits.push(`${field} name ${name}`);
  };
  chk('customer', o.contact); chk('customer', o.delivery); chk('pickup contact', o.pickup); chk('recipient', o.dropoff);
  chk('payer', o.payerOther); chk('second client', o.contact2); chk('partner', o.partnerInfo);
  return hits;
}

/** [] when the order was never routed anywhere special; otherwise [{ why, detail }]. */
function reasons(o) {
  const out = [];
  const p = o.payment || {};
  if (p.testOrder === true || S.isMockPayment(o)) out.push({ why: 'test checkout', detail: `${p.method || 'mock'}, ${p.status || ''}, nothing charged` });
  const staff = G.staffTestHits(o);
  if (staff.length) out.push({ why: 'staff signal', detail: staff[0].value });
  let teamCode = !!p.teamFreeLive; try { teamCode = teamCode || !!(o.discountCode && require('../lib/discounts').isTeamLive(o.discountCode)); } catch (_) { /* codes unavailable: skip */ }
  if (teamCode) out.push({ why: 'team code', detail: String(o.discountCode || p.method || '') });
  if (o.qa === true) out.push({ why: 'QA flag', detail: '' });
  const legacy = legacyHits(o);
  const payerG = G.guessedMarkerHits(o);
  if (legacy.length && !out.length && !(p.status === 'paid' && /^stripe_/.test(String(p.method || '')))) out.push({ why: 'OLD RULE', detail: legacy.join('; ') });
  if (payerG.length && !out.length) out.push({ why: 'suspicious (live)', detail: payerG.map((h) => `${h.marker} on ${h.field}`).join('; ') });
  return out;
}

function summarize(o) {
  const c = o.contact || {}, q = o.quote || {}, s = o.schedule || {}, p = o.payment || {};
  const team = [c.email, (o.delivery || {}).email].some((e) => e && G.isTeamOrQaEmail(e));
  return {
    id: o.id, createdAt: o.createdAt || o.created || '', status: o.status || '', why: reasons(o),
    name: c.name || '', phone: c.phone || '', email: c.email || '',
    pickupDate: s.date || '', deliveryDate: s.deliveryDate || '', total: q.total, payment: [p.method, p.status].filter(Boolean).join(' / '),
    alerted: !!(o.testCaptureAlert && o.testCaptureAlert.ok), likelyTeamTest: team,
  };
}

/** READ-ONLY Stripe lookup: { orderId: [{ id, payment_status, status, amount }] } for Checkout Sessions created since `sinceSec`. GET only. */
async function stripeSessions(sinceSec) {
  const key = process.env.STRIPE_RECON_KEY || process.env.STRIPE_SECRET_KEY || '';
  if (!key) return { error: 'no Stripe key: set STRIPE_RECON_KEY (restricted, Checkout Sessions read) or STRIPE_SECRET_KEY' };
  const base = String(process.env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/$/, '');
  const byOrder = {}; let after = '', pages = 0;
  while (pages++ < 50) {
    const url = `${base}/v1/checkout/sessions?limit=100&created[gte]=${sinceSec}${after ? '&starting_after=' + encodeURIComponent(after) : ''}`;
    const r = await fetch(url, { method: 'GET', headers: { Authorization: 'Bearer ' + key } });
    if (!r.ok) return { error: `Stripe answered HTTP ${r.status}` };
    const j = await r.json();
    for (const x of j.data || []) { const id = x.metadata && x.metadata.orderId; if (id) (byOrder[id] = byOrder[id] || []).push({ id: x.id, payment_status: x.payment_status, status: x.status, amount: (x.amount_total || 0) / 100, livemode: x.livemode }); }
    if (!j.has_more || !(j.data || []).length) break;
    after = j.data[j.data.length - 1].id;
  }
  return { byOrder };
}
function stripeVerdict(sessions) {
  if (!sessions || !sessions.length) return 'no Stripe Checkout Session: nothing charged';
  const paid = sessions.filter((x) => x.payment_status === 'paid');
  if (paid.length) return `PAID IN STRIPE ${paid.map((x) => '$' + x.amount + ' (' + x.id + ')').join(', ')}: money was taken, reconcile this order`;
  return `Stripe session(s) not paid (${sessions.map((x) => x.status + '/' + x.payment_status).join(', ')}): nothing charged`;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*\*?|^ \* ?/gm, '')); return; }
  const file = a.file || path.join(a.dir || REAL_STORAGE, 'data', 'orders.json');
  if (!fs.existsSync(file)) { console.error('No orders file at ' + file); process.exit(1); }
  const orders = JSON.parse(fs.readFileSync(file, 'utf8'));
  const cutoff = Date.now() - a.days * 86400e3;
  const rows = (Array.isArray(orders) ? orders : [])
    .filter((o) => o && o.id && (!(o.createdAt || o.created) || Date.parse(o.createdAt || o.created) >= cutoff))
    .map(summarize).filter((r) => r.why.length)
    .sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
  let stripeNote = '';
  if (a.stripe) {
    const st = await stripeSessions(Math.floor(cutoff / 1000));
    if (st.error) stripeNote = 'Stripe check skipped: ' + st.error;
    else { stripeNote = 'Stripe check: read-only, Checkout Sessions since the cutoff.'; for (const r of rows) r.stripe = stripeVerdict(st.byOrder[r.id]); }
  }
  if (a.json) { console.log(JSON.stringify(a.stripe ? { stripeNote, rows } : rows, null, 2)); return; }
  if (stripeNote) console.log(stripeNote);
  console.log(`Orders routed to the no-charge / TEST path (or flagged), last ${a.days} days, from ${file}`);
  console.log('READ-ONLY: nothing was written, sent or charged. Call these clients to confirm the job, or confirm a team member was testing.\n');
  if (!rows.length) console.log('None found.');
  for (const r of rows) {
    console.log(`${r.id}  ${r.createdAt}  ${r.status}${r.likelyTeamTest ? '  [likely team test]' : ''}${r.alerted ? '  [team alert sent]' : ''}`);
    console.log(`  Why: ${r.why.map((w) => w.why + (w.detail ? ' (' + w.detail + ')' : '')).join(' | ')}`);
    console.log(`  Client: ${r.name} · ${r.phone} · ${r.email}`);
    if (r.stripe) console.log(`  Stripe: ${r.stripe}`);
    console.log(`  Dates: pickup ${r.pickupDate || '-'}${r.deliveryDate ? ', delivery ' + r.deliveryDate : ''} · total ${r.total != null ? '$' + r.total : '-'} · payment ${r.payment || '-'}\n`);
  }
  console.log(`${rows.length} order(s) listed.`);
}
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { reasons, legacyHits, summarize, stripeVerdict };
