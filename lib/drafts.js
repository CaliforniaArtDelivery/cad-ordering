/**
 * Abandoned-order capture (Chad t2277u, Nov 30 2026).
 *
 * As soon as a client has typed their name plus a phone or an email, the ordering page (CAD and Paloma's) quietly saves a
 * draft here: who they are, the furthest step they reached, a short piece summary, the city, an optional ?src= tag and
 * timestamps. A draft with no order after ABANDON_MS (default 30 minutes of inactivity, Chad t2307u) is "abandoned" and goes to the ABANDONED CART tab (Chad
 * t2280u: right of SCHEDULE 2027 on the SCHEDULE file; Apps Script action "abandoned", which writes no other tab), where the team
 * follows up by phone or text themselves. Test drafts are tagged "(TEST)" in the Flow column.
 *
 * Strict rules: nothing here ever emails or texts a client, charges, holds a date or writes the SCHEDULE. A draft that later
 * becomes an order is marked "Submitted" (order created) or "Converted" (paid / booked) and the tab row is updated so the team
 * can skip it. The team's "Follow-up status" column is never written by the site. Paloma's drafts carry the client's details
 * only (never the staff member's). Test markers (TEST ORDER, 555 phone, QA test email) tag the row TEST.
 *
 * Storage: <STORAGE_DIR>/data/drafts.json (Render disk).
 */
const fs = require('fs');
const path = require('path');
const FILE = path.join(require('./storage').dir('data'), 'drafts.json');
const ABANDON_MS = () => Number(process.env.ABANDON_MS || 30 * 60e3); // 30 min without activity (Chad t2307u, was 1 h)
const KEEP_MS = 60 * 864e5; // drafts older than 60 days are dropped
const MAX_DRAFTS = 5000;
const ID_RE = /^[A-Za-z0-9_-]{12,48}$/;
const COLUMNS = ['Name', 'Phone', 'Email', 'Address city', 'Step reached', 'Pieces', 'Started', 'Last activity', 'Source', 'Follow-up status', 'Outcome', 'Flow', 'Draft ID'];

let drafts = {};
try { drafts = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { drafts = {}; }
const persist = () => { try { fs.writeFileSync(FILE, JSON.stringify(drafts)); } catch (e) { console.error('drafts: cannot persist', e.message); } };

const clip = (v, n = 120) => String(v == null ? '' : v).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);
const digits = (p) => String(p || '').replace(/\D/g, '');
const phoneOk = (p) => digits(p).length >= 7;
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());
const normEmail = (e) => String(e || '').trim().toLowerCase();
const normPhone = (p) => { let d = digits(p); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d; };

function isTest(d) {
  try {
    const S = require('./schedule');
    if (S.isTestEmail(d.email) || S.isTestPhone(d.phone)) return true;
  } catch (_) { /* fall back to the simple checks */ }
  if (/^\(?\d{3}\)?[\s.-]*555[\s.-]*\d{4}$/.test(String(d.phone || '').trim()) || /^555/.test(normPhone(d.phone).slice(3))) return true;
  return /\bTEST ORDER\b|\bnot a real job\b/i.test([d.name, d.notes].join(' '));
}

/** Save or update a draft from the page. Returns { ok, id } or { ok:false, error }. Never throws. */
function upsert(b, flow) {
  b = b && typeof b === 'object' ? b : {};
  const id = String(b.id || '');
  if (!ID_RE.test(id)) return { ok: false, error: 'bad draft id' };
  const name = clip(b.name, 120), phone = clip(b.phone, 40), email = clip(b.email, 160);
  if (!name || !(phoneOk(phone) || emailOk(email))) return { ok: false, error: 'name plus a phone or email needed' };
  const now = new Date().toISOString();
  const cur = drafts[id];
  if (!cur && Object.keys(drafts).length >= MAX_DRAFTS) prune(true);
  const d = cur || { id, flow: flow === 'palomas' ? 'palomas' : 'cad', startedAt: now, status: 'open', rank: -1 };
  if (d.status !== 'open' && d.status !== 'submitted') return { ok: true, id, status: d.status }; // converted: frozen
  Object.assign(d, { name, phone: phoneOk(phone) ? phone : '', email: emailOk(email) ? email : '', city: clip(b.city, 60), pieces: clip(b.pieces, 300), notes: clip(b.notes, 200), lastAt: now });
  const rank = Number(b.rank);
  if (Number.isFinite(rank) && rank >= (d.rank || -1)) { d.rank = rank; d.step = clip(b.step, 80); }
  if (!d.step) d.step = clip(b.step, 80);
  if (!d.src && b.src) d.src = clip(String(b.src).replace(/[^\w .:/-]/g, ''), 60);
  d.test = isTest(d);
  drafts[id] = d; persist();
  return { ok: true, id };
}

const isAbandoned = (d, now = Date.now()) => d.status === 'open' && now - Date.parse(d.lastAt) >= ABANDON_MS();
function list({ all = false } = {}) {
  const now = Date.now();
  return Object.values(drafts).filter((d) => all || isAbandoned(d, now) || (d.pushedAt && d.status !== 'open'))
    .map((d) => ({ ...d, abandoned: isAbandoned(d, now) })).sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
}

// An order was created (paid later or quote request) or paid. Match by the page's draft id first, then by the client's email
// or phone among open drafts of the same flow from the last 14 days.
function matches(order, flow) {
  const c = flow === 'palomas' ? (order.delivery || order.contact || {}) : (order.contact || {});
  const em = normEmail(c.email), ph = normPhone(c.phone);
  const since = Date.now() - 14 * 864e5;
  const out = new Set();
  if (order.captureId && drafts[order.captureId]) out.add(drafts[order.captureId]);
  for (const d of Object.values(drafts)) if (order.id && d.orderId === order.id) out.add(d);
  // Shared test contacts (555 numbers, @example.com and the other QA addresses) are used by many test orders, so they never
  // match by contact: a TEST draft only converts through its own page (captureId) or its own order id. Before this, any paid
  // test order with (415) 555-0199 silently marked an unrelated TEST draft "converted", so it never reached the tab.
  let S = null; try { S = require('./schedule'); } catch (_) { S = null; }
  const emOk = em && !(S && S.isTestEmail(em));
  const phOk = ph && ph.length >= 7 && !(S && S.isTestPhone(ph));
  for (const d of Object.values(drafts)) {
    if (d.flow !== flow || d.status === 'converted' || Date.parse(d.lastAt) < since) continue;
    if ((emOk && normEmail(d.email) === em) || (phOk && normPhone(d.phone) === ph)) out.add(d);
  }
  return [...out];
}
const flowOf = (o) => (o && o.partnerOrder ? 'palomas' : 'cad');
function markSubmitted(order) {
  if (!order) return 0;
  let n = 0;
  for (const d of matches(order, flowOf(order))) { if (d.status === 'open') { d.status = 'submitted'; d.orderId = order.id; d.doneAt = new Date().toISOString(); d.dirty = true; n++; } }
  if (n) persist();
  return n;
}
function markConverted(order) {
  if (!order) return 0;
  let n = 0;
  for (const d of matches(order, flowOf(order))) { if (d.status !== 'converted') { d.status = 'converted'; d.orderId = order.id; d.doneAt = new Date().toISOString(); d.dirty = true; n++; } }
  if (n) persist();
  return n;
}

const PT = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' PT' : '');
function outcome(d) {
  if (d.status === 'converted') return `Converted: order ${d.orderId || ''} paid / booked ${PT(d.doneAt)}`.trim();
  if (d.status === 'submitted') return `Submitted: order ${d.orderId || ''} created ${PT(d.doneAt)} (not paid yet)`.trim();
  return 'Abandoned (no order yet)';
}
// Phones on the tab read like the team writes them: (415) 555-0188 (10 digits, or 11 starting with 1); anything else as typed.
function fmtPhone(raw) {
  const s0 = String(raw || '').trim();
  let d = s0.replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : s0;
}
function rowOf(d) {
  const flow = (d.flow === 'palomas' ? "Paloma's" : 'CAD') + (d.test ? ' (TEST)' : '');
  return [d.name, fmtPhone(d.phone), d.email, d.city, d.step, d.pieces, PT(d.startedAt), PT(d.lastAt), d.src || 'direct', '', outcome(d), flow, d.id];
}

// ---------- sheet push (ABANDONED CART tab only, via the Apps Script bridge) ----------
let timer = null, running = false;
const stats = { lastPushAt: null, lastError: null, lastErrorAt: null };
function due() {
  const now = Date.now();
  // Abandoned and not on the tab yet (or changed since); or already on the tab and now submitted / converted.
  return Object.values(drafts).filter((d) => (isAbandoned(d, now) && (!d.pushedAt || d.pushedLastAt !== d.lastAt)) || (d.pushedAt && d.dirty));
}
async function push({ ids } = {}) {
  if (running) return { skipped: true };
  const sync = require('./sheets-sync');
  if (!sync.configured()) return { ok: false, error: 'sheet webhook not configured' };
  // ids: the team (admin key) can push named drafts now, before the 30 minutes are up (used to check the tab end to end).
  const list0 = Array.isArray(ids) && ids.length ? ids.map((k) => drafts[k]).filter(Boolean) : due();
  if (!list0.length) return { ok: true, sent: 0 };
  running = true;
  try {
    const j = await sync.call({ action: 'abandoned', columns: COLUMNS, rows: list0.slice(0, 50).map(rowOf), test: true, tab: 'ABANDONED CART' });
    if (!j || j.ok !== true) throw new Error((j && j.error) || 'not ok');
    const at = new Date().toISOString();
    list0.slice(0, 50).forEach((d) => { d.pushedAt = at; d.pushedLastAt = d.lastAt; d.dirty = false; const w = (j.written || []).find((x) => x.id === d.id); if (w) d.sheetRow = w.row; });
    persist(); stats.lastPushAt = at; stats.lastError = null;
    return { ok: true, sent: Math.min(50, list0.length), written: j.written || [] };
  } catch (e) {
    stats.lastError = e.message; stats.lastErrorAt = new Date().toISOString();
    return { ok: false, error: e.message };
  } finally { running = false; }
}
function prune(force) {
  const cut = Date.now() - KEEP_MS;
  let changed = false;
  for (const [k, d] of Object.entries(drafts)) if (Date.parse(d.lastAt) < cut) { delete drafts[k]; changed = true; }
  if (force && Object.keys(drafts).length >= MAX_DRAFTS) {
    Object.values(drafts).sort((a, b) => Date.parse(a.lastAt) - Date.parse(b.lastAt)).slice(0, 500).forEach((d) => { delete drafts[d.id]; changed = true; });
  }
  if (changed) persist();
}
function start() {
  if (timer) return;
  timer = setInterval(() => { prune(); push().catch(() => {}); }, Number(process.env.DRAFTS_PUMP_MS || 5 * 60e3));
  timer.unref();
}
// Public, no personal data: where one draft stands (the id is a random value only that browser knows).
function brief(id) {
  const d = drafts[String(id || '')];
  if (!d) return { found: false };
  const abandonsAt = new Date(Date.parse(d.lastAt) + ABANDON_MS()).toISOString();
  return { found: true, status: d.status, test: !!d.test, flow: d.flow, abandoned: isAbandoned(d), abandonsAt, onSheet: !!d.pushedAt, pushedAt: d.pushedAt || null, sheetRow: d.sheetRow || null, nextPushEveryMinutes: Math.round(Number(process.env.DRAFTS_PUMP_MS || 5 * 60e3) / 60e3), lastError: stats.lastError, lastErrorAt: stats.lastErrorAt };
}
const status = () => ({ total: Object.keys(drafts).length, abandoned: Object.values(drafts).filter((d) => isAbandoned(d)).length, waitingForSheet: due().length, abandonAfterMinutes: Math.round(ABANDON_MS() / 60e3), ...stats });
const _reset = (x = {}) => { drafts = x; persist(); };
const _get = (id) => drafts[id];

module.exports = { fmtPhone, upsert, brief, list, markSubmitted, markConverted, push, start, status, rowOf, COLUMNS, isTest, _reset, _get, FILE };
