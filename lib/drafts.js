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
// Quote columns (Chad t2486u, Dec 3 2026): appended AFTER every existing column, never inserted or reordered.
const QUOTE_COLUMNS = ['Quoted total', 'Quote breakdown', 'Quote inputs', 'Quoted at'];
const COLUMNS = ['Name', 'Phone', 'Email', 'Address city', 'Step reached', 'Pieces', 'Started', 'Last activity', 'Source', 'Follow-up status', 'Outcome', 'Flow', 'Draft ID', ...QUOTE_COLUMNS];
// Latest quote per capture id that arrived before the draft itself (the page may price before the name is typed). Merged on upsert.
const PENDING_FILE = path.join(path.dirname(FILE), 'draft-quotes-pending.json');
let pending = {};
try { pending = JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8')) || {}; } catch { pending = {}; }
const persistPending = () => { try { fs.writeFileSync(PENDING_FILE, JSON.stringify(pending)); } catch (e) { console.error('drafts: cannot persist pending quotes', e.message); } };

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
    if (S.isTestEmail(d.email) || S.isTestPhone(d.phone) || S.isTestName(d.name)) return true;
  } catch (_) { /* fall back to the simple checks */ }
  if (/^\(?\d{3}\)?[\s.-]*555[\s.-]*\d{4}$/.test(String(d.phone || '').trim()) || /^555/.test(normPhone(d.phone).slice(3))) return true;
  return /\bTEST ORDER\b|\bnot a real job\b/i.test([d.name, d.notes].join(' '));
}

// Step timeline (Chad t2601u / t2603u / t2605u, Dec 4 2026): the page sends [{ s: screen name, t: browser ms }] for the first
// visit to each screen, for both the CAD and the Paloma's flow. Kept per label at its earliest time, max 40 entries. The browser
// clock can be off, so timeline entries are shifted to the server clock when the draft is saved (the offset is re-measured on each save from the browser's "now"). Entries from before the draft existed (before the name was typed) are kept.
function mergeSteps(d, steps, clientNow) {
  if (!Array.isArray(steps) || !steps.length) return;
  const nowMs = Date.now();
  const in0 = steps.slice(0, 60).map((e) => e && typeof e === 'object' ? { s: clip(e.s, 80), t: Number(e.t) } : null)
    .filter((e) => e && e.s && Number.isFinite(e.t) && e.t > 1577836800000 && e.t < nowMs + 864e5);
  if (!in0.length) return;
  // Browser clock offset: measured from the browser's "now" sent with the save; without it, assume network delay is small and use
  // the latest step time (never positive for a past screen). Only trust offsets under 12 h.
  const sent = Number(clientNow);
  const off = Number.isFinite(sent) && sent > 1577836800000 ? nowMs - sent : Math.max(0, nowMs - Math.max(...in0.map((e) => e.t)));
  if (Math.abs(off) < 12 * 36e5) d.clockOffset = off;
  const shift = d.clockOffset || 0;
  const have = Array.isArray(d.steps) ? d.steps : [];
  for (const e of in0) {
    const t = Math.round(e.t + shift);
    const ex = have.find((x) => x.s === e.s);
    if (ex) { if (t < ex.t) ex.t = t; } else if (have.length < 40) have.push({ s: e.s, t });
  }
  have.sort((a, b) => a.t - b.t);
  d.steps = have;
}

const normName = (n) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
const seqOf = (b) => {
  const n = Number(b && (b.saveSeq != null ? b.saveSeq : b.quoteSeq != null ? b.quoteSeq : b.clientNow));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
function pieceKeysFromText(pieces) {
  return String(pieces || '').toLowerCase().replace(/^\d+\s+pieces?:\s*/, '').split(/\s*;\s*/).map((p) => p.replace(/\s+\d+(?:\.\d+)?(?:×\d+(?:\.\d+)?){1,2}\s*$/, '').trim()).filter(Boolean);
}
function pieceKeysFromBody(b) {
  if (Array.isArray(b && b.items) && b.items.length) {
    return b.items.filter((it) => it && typeof it === 'object').map((it) => [String(it.id || ''), String(it.type || it.kind || ''), String(it.description || it.name || '').trim().toLowerCase()].join('|'));
  }
  return pieceKeysFromText(b && b.pieces);
}
function scopeOf(b, flow) {
  b = b && typeof b === 'object' ? b : {};
  const svc = flow === 'palomas' ? 'palomas' : String(b.service || '');
  const city = clip(b.city, 60) || [b.pickup && b.pickup.city, (b.dropoff && b.dropoff.city) || (b.delivery && b.delivery.city)].filter(Boolean).join(' to ');
  return [svc, city, pieceKeysFromBody(b).join(';'), clip(b.jobNonce, 48)].join('||');
}
function jobsDisjoint(prevKeys, nextKeys) {
  if (!prevKeys.length || !nextKeys.length) return false;
  return !prevKeys.some((k) => nextKeys.includes(k));
}
/** Save or update a draft from the page. Returns { ok, id } or { ok:false, error }. Never throws. */
function identityChanged(d, name, phone, email) {
  if (!d) return false;
  const nm1 = normName(d.name), nm2 = normName(name);
  if (nm1 && nm2 && nm1 !== nm2) return true;
  const em1 = normEmail(d.email), em2 = emailOk(email) ? normEmail(email) : '';
  const ph1 = normPhone(d.phone), ph2 = phoneOk(phone) ? normPhone(phone) : '';
  if (em1 && em2 && em1 !== em2) return true;
  if (ph1 && ph2 && ph1.length >= 7 && ph2.length >= 7 && ph1 !== ph2) return true;
  return false;
}
function jobChanged(d, b) {
  if (!d) return false;
  if (b && b.newJob === true) return true;
  const prevNonce = clip(d.jobNonce, 48), nextNonce = clip(b && b.jobNonce, 48);
  if (prevNonce && nextNonce && prevNonce !== nextNonce) return true;
  const priced = !!(d.quote && Number(d.quote.total) > 0);
  if (!priced) return false;
  const prevItems = Array.isArray(d.items) ? d.items : [];
  const nextItems = Array.isArray(b && b.items) ? b.items : [];
  if (prevItems.length && nextItems.length) {
    const prevIds = prevItems.map((it) => String((it && it.id) || '')).filter(Boolean);
    const nextIds = nextItems.map((it) => String((it && it.id) || '')).filter(Boolean);
    if (prevIds.length && nextIds.length) return !prevIds.some((id) => nextIds.includes(id));
    return jobsDisjoint(pieceKeysFromBody({ items: prevItems }), pieceKeysFromBody({ items: nextItems }));
  }
  const nextText = String((b && b.pieces) || '').toLowerCase();
  const prevKeys = pieceKeysFromText(d.pieces);
  return !!(nextText && prevKeys.length && !prevKeys.some((k) => nextText.includes(k)));
}
function newDraftId(flow) {
  const prefix = flow === 'palomas' ? 'p' : 'd';
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}
function contactMatchesDraft(d, b) {
  if (!d || !b) return true;
  const c = b.contact && typeof b.contact === 'object' ? b.contact : b;
  const name = c.name || b.name, phone = c.phone || b.phone, email = c.email || b.email;
  if (identityChanged(d, name, phone, email)) return false;
  return true;
}
function upsert(b, flow) {
  b = b && typeof b === 'object' ? b : {};
  let id = String(b.id || '');
  if (!ID_RE.test(id)) return { ok: false, error: 'bad draft id' };
  const name = clip(b.name, 120), phone = clip(b.phone, 40), email = clip(b.email, 160);
  if (!name || !(phoneOk(phone) || emailOk(email))) return { ok: false, error: 'name plus a phone or email needed' };
  const now = new Date().toISOString();
  const incomingSeq = seqOf(b);
  if (drafts[id] && incomingSeq && drafts[id].saveSeq && incomingSeq < drafts[id].saveSeq) return { ok: true, id, stale: true };
  if (drafts[id] && (identityChanged(drafts[id], name, phone, email) || jobChanged(drafts[id], b))) {
    // Same contact can have two jobs; a different name, phone, email, or job gets its own stable ID.
    id = newDraftId(flow);
    while (drafts[id]) id = newDraftId(flow);
  }
  const cur = drafts[id];
  if (!cur && Object.keys(drafts).length >= MAX_DRAFTS) prune(true);
  const d = cur || { id, flow: flow === 'palomas' ? 'palomas' : 'cad', startedAt: now, status: 'open', rank: -1 };
  if (d.status !== 'open' && d.status !== 'submitted') return { ok: true, id, status: d.status }; // converted: frozen
  const beforeSig = JSON.stringify([d.name, d.phone, d.email, d.city, d.pieces, d.step]);
  Object.assign(d, { name, phone: phoneOk(phone) ? phone : '', email: emailOk(email) ? email : '', city: clip(b.city, 60), pieces: clip(b.pieces, 300), notes: clip(b.notes, 200), lastAt: now });
  if (b.jobNonce) d.jobNonce = clip(b.jobNonce, 48);
  d.scope = scopeOf({ ...b, name, phone, email, pieces: d.pieces }, flow);
  if (incomingSeq) d.saveSeq = incomingSeq;
  if (Array.isArray(b.items)) d.items = b.items.slice(0, 20).map((it) => ({ id: it && it.id, type: it && (it.type || it.kind), description: it && (it.description || it.name), w: it && it.w, h: it && it.h, d: it && it.d, value: it && it.value }));
  const rank = Number(b.rank);
  if (Number.isFinite(rank) && rank >= (d.rank || -1)) { d.rank = rank; d.step = clip(b.step, 80); }
  if (!d.step) d.step = clip(b.step, 80);
  if (!d.src && b.src) d.src = clip(String(b.src).replace(/[^\w .:/-]/g, ''), 60);
  mergeSteps(d, b.steps, b.clientNow);
  if (!d.device && b.device) d.device = clip(b.device, 40);
  // Paloma's staff member who placed it (Chad, Dec 4 2026): shown as 'Placed by' in Update Notes and the Checkout Journey.
  if (d.flow === 'palomas' && b.placedBy) { const pb = clip(String(b.placedBy).replace(/[^\w .'-]/g, ''), 40); if (pb && pb !== d.placedBy) { d.placedBy = pb; if (d.schedPushedAt) d.schedDirty = true; } }
  d.test = isTest(d);
  if (pending[id]) {
    const pend = pending[id];
    if (!d.quote || Date.parse(pend.at) >= Date.parse(d.quote.at || 0)) d.quote = pend;
    delete pending[id]; persistPending();
  }
  if (d.schedPushedAt && beforeSig !== JSON.stringify([d.name, d.phone, d.email, d.city, d.pieces, d.step])) d.schedDirty = true;
  drafts[id] = d; persist();
  return { ok: true, id };
}

// ---------- latest quote shown (Chad t2486u, Dec 3 2026) ----------
// /api/quote and /api/palomas/quote hand their response here with the page's capture id. Only the computed price and the
// inputs that drive it are kept: never a street address, never contact details, never photos.
const money0 = (n) => { const v = Number(n) || 0; return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); };
const SERVICE_LABELS = { pickup_delivery: 'Pickup + Delivery', delivery: 'Pickup + Delivery', pickup: 'Pickup + Delivery', delivery_install: 'Pickup, Delivery + Install', install_only: 'Install only', crating_shipping: 'Shipping' };
const zip5 = (z) => (String(z || '').match(/\d{5}/) || [''])[0];
const place = (a) => { if (!a || typeof a !== 'object') return ''; return [clip(a.city, 60), zip5(a.zip)].filter(Boolean).join(' '); };
function accessText(a) {
  if (!a || typeof a !== 'object') return '';
  const bits = [];
  const mode = String(a.accessMode || a.mode || '').trim();
  if (mode) bits.push(({ ground: 'ground level', steps: 'a few steps', stairs: 'stairs', elevator: 'elevator', not_sure: 'not sure' })[mode] || mode);
  try { const sl = require('./pricing').stairsLabel(a); if (sl && !bits.some((b) => sl.toLowerCase().includes(b))) bits.push(sl.toLowerCase()); } catch (_) { /* label optional */ }
  if (a.stairFlights && !bits.some((b) => /flight|step/.test(b))) bits.push(`${clip(a.stairFlights, 10)} flight(s)`);
  if (a.flights && !bits.some((b) => /flight/.test(b))) bits.push(`${clip(a.flights, 10)} flight(s)`);
  if (a.elevator === true && !bits.includes('elevator')) bits.push('elevator');
  if (a.elevatorType) bits.push(`${clip(a.elevatorType, 20)} elevator`);
  if (a.floor) bits.push(`floor ${clip(a.floor, 10)}`);
  return bits.join(', ');
}
function inputsOf(b, flow) {
  b = b && typeof b === 'object' ? b : {};
  const out = [];
  if (flow === 'palomas') {
    out.push("Flow: Paloma's");
    let pu = '';
    try { const PAL = require('./palomas'); const k = String(b.pickupLocation || ''); pu = (PAL.PICKUPS && PAL.PICKUPS[k] && PAL.PICKUPS[k].city) || k; } catch (_) { pu = String(b.pickupLocation || ''); }
    if (pu) out.push(`Pickup: Paloma's ${clip(pu, 60)}`);
    const d = place(b.delivery); if (d) out.push(`Delivery: ${d}`);
  } else {
    const svc = String(b.service || 'pickup_delivery');
    out.push(`Service: ${SERVICE_LABELS[svc] || svc}`);
    const pu = place(b.pickup); if (pu) out.push(`Pickup: ${pu}`);
    const d = place(b.dropoff); if (d) out.push(`Delivery: ${d}`);
  }
  const items = (Array.isArray(b.items) ? b.items : []).filter((x) => x && typeof x === 'object').slice(0, 20);
  items.forEach((it, i) => {
    const qty = Number(it.qty) > 1 ? `${Number(it.qty)} × ` : '';
    const name = clip(it.description || it.name || it.furnitureKind || it.kind || it.type || 'piece', 80);
    const dims = [it.w, it.h, it.d].filter((x) => x !== '' && x != null).join('×');
    const val = Number(it.value) > 0 ? `value ${money0(it.value)}` : '';
    const wt = Number(it.weight) > 0 ? `~${Number(it.weight)} lb` : (it.weightUnsure ? 'weight not sure' : '');
    const hang = it.hangHeight === 'higher' ? `hang: higher${it.hangWhere ? ' (' + clip(it.hangWhere, 30) + ')' : ''}` : '';
    out.push(`Piece ${i + 1}: ${qty}${name}${dims ? ' ' + dims + ' in' : ''}${[val, wt, hang].filter(Boolean).length ? ' · ' + [val, wt, hang].filter(Boolean).join(' · ') : ''}`);
  });
  const ap = accessText(b.pickup), ad = accessText(flow === 'palomas' ? b.access : b.dropoff);
  if (ap && flow !== 'palomas') out.push(`Pickup access: ${ap}`);
  if (ad) out.push(`Delivery access: ${ad}`);
  const sc = b.schedule || {};
  const dates = [sc.date && `pickup/first ${clip(sc.date, 12)}`, sc.deliveryDate && `delivery ${clip(sc.deliveryDate, 12)}`].filter(Boolean);
  out.push(dates.length ? `Date picked: ${dates.join(', ')}` : 'Date picked: none yet');
  if (b.rush) out.push('Rush: yes');
  if (b.dedicatedPickup || b.dedicatedDelivery || b.dedicated) out.push(`Dedicated trip: ${[b.dedicatedPickup && 'pickup', b.dedicatedDelivery && 'delivery'].filter(Boolean).join(' + ') || 'yes'}`);
  if (b.customDate) out.push('Custom date request: yes');
  if (b.discountCode) out.push(`Discount code: ${clip(b.discountCode, 40)}`);
  if (flow === 'palomas' && b.courtesy) out.push("Manager's courtesy: applied");
  return out.join(' | ').slice(0, 1500);
}
function missingDeclaredValue(b, q, flow) {
  if (q && q.missingDeclaredValue) return true;
  if (flow === 'palomas' || (q && q.shipping)) return false;
  const items = Array.isArray(b && b.items) ? b.items : [];
  return items.some((it) => it && typeof it === 'object' && it.type !== 'custom' && !(Number(String(it.value ?? '').replace(/,/g, '')) > 0));
}
function firmSavedTotal(q, b, flow) {
  if (!q || q.empty || q.shipping) return null;
  if (missingDeclaredValue(b, q, flow)) return null;
  const t = Number(q.approvedPrice != null ? q.approvedPrice : (q.total != null ? q.total : q.regularTotal));
  return Number.isFinite(t) && t > 0 ? t : null;
}
function snapshot(q, b, flow) {
  q = q && typeof q === 'object' ? q : {};
  const at = new Date().toISOString();
  const pay = (flow === 'palomas' && q.payment && typeof q.payment === 'object') ? q.payment : q;
  const lines = (Array.isArray(q.lines) ? q.lines : []).filter((l) => l && typeof l === 'object').slice(0, 60)
    .map((l) => ({ label: clip(l.label, 200), amount: Number(l.after != null && flow === 'palomas' ? l.after : l.amount) || 0, kind: l.kind || (l.protection ? 'protection' : l.install ? 'install' : '') }));
  const special = !!(q.special || pay.paymentPlan === 'quote' || q.shipping);
  const total = firmSavedTotal(q, b, flow);
  const totalText = q.empty || total == null ? '' : money0(total);
  const parts = lines.map((l) => `${l.label} ${money0(l.amount)}`);
  if (flow === 'palomas' && q.standard != null && q.partner != null && Number(q.standard) !== Number(q.partner)) parts.push(`(standard rate ${money0(q.standard)}, Paloma's partnership rate ${money0(q.partner)})`);
  if (total != null && !q.empty) parts.push(`Total ${money0(total)}`);
  const dueNow = pay.dueNow == null ? null : Number(pay.dueNow);
  if (pay.paymentPlan === 'deposit' && dueNow != null) parts.push(`Due now ${money0(dueNow)} (50% deposit; balance ${money0(pay.balanceDue)}${pay.balanceWhen ? ' ' + clip(pay.balanceWhen, 30) : ''})`);
  else if (pay.paymentPlan === 'full' && dueNow != null && !special) parts.push(`Due now ${money0(dueNow)} (paid in full at booking)`);
  else if (special && total != null) parts.push(`Quoted total ${money0(total)} (nothing charged until the client authorizes payment)`);
  return {
    at, flow: flow === 'palomas' ? 'palomas' : 'cad', totalText,
    total, dueNow, paymentPlan: pay.paymentPlan || (special ? 'quote' : ''), quoteRange: null,
    lines, breakdown: parts.join(' | ').slice(0, 2500), inputs: inputsOf(b, flow),
    missingDeclaredValue: missingDeclaredValue(b, q, flow),
  };
}
function quoteMatchesDraft(d, b, flow) {
  if (!d) return true;
  if (!contactMatchesDraft(d, b)) return false;
  if (b && b.jobNonce && d.jobNonce && clip(b.jobNonce, 48) !== d.jobNonce) return false;
  if (jobChanged(d, b)) return false;
  return true;
}
function invalidateQuote(prev, snap) {
  const history = [];
  if (prev && Number(prev.total) > 0) history.push({ at: prev.at, total: prev.total, totalText: prev.totalText, breakdown: prev.breakdown });
  if (prev && Array.isArray(prev.history)) history.push(...prev.history);
  return {
    ...snap,
    total: null,
    totalText: '',
    invalidated: true,
    missingDeclaredValue: true,
    history: history.slice(0, 8),
  };
}
/** Remember the latest quote computed for a capture id. Never throws, never changes the draft's activity time. */
function recordQuote(captureId, b, q, flow) {
  try {
    const id = String(captureId || '');
    if (!ID_RE.test(id) || !q || typeof q !== 'object' || q.error || q.empty) return false;
    const snap = snapshot(q, b, flow);
    snap.scope = scopeOf(b, flow);
    snap.seq = seqOf(b);
    if (!snap.totalText && !snap.lines.length && !snap.missingDeclaredValue) return false;
    const d = drafts[id];
    if (d) {
      if (d.status === 'converted') return false;
      if (!quoteMatchesDraft(d, b, flow)) return false;
      if (snap.seq && d.quoteSeq && snap.seq < d.quoteSeq) return false;
      let next = snap;
      if (snap.missingDeclaredValue && !(snap.total > 0)) next = invalidateQuote(d.quote, snap);
      const changed = !d.quote || d.quote.totalText !== next.totalText || d.quote.breakdown !== next.breakdown || d.quote.inputs !== next.inputs || !!d.quote.invalidated !== !!next.invalidated;
      d.quote = next;
      if (snap.seq) d.quoteSeq = snap.seq;
      if (b && b.jobNonce) d.jobNonce = clip(b.jobNonce, 48);
      if (changed && d.pushedAt) d.dirty = true; d.schedDirty = true; // re-push the quote columns for a row already on the tab
      persist();
    } else {
      let next = snap;
      if (snap.missingDeclaredValue && !(snap.total > 0)) next = invalidateQuote(pending[id], snap);
      if (pending[id] && snap.seq && pending[id].seq && snap.seq < pending[id].seq) return false;
      pending[id] = next;
      const cut = Date.now() - 2 * 864e5;
      for (const [k, v] of Object.entries(pending)) if (Date.parse(v.at) < cut) delete pending[k];
      persistPending();
    }
    return true;
  } catch (e) { console.error('drafts: quote record failed', e.message); return false; }
}
function quoteCells(d) {
  const q = d && d.quote;
  if (!q) return ['', '', '', ''];
  if (q.invalidated) return ['Price invalidated — declared value missing', q.breakdown || '', q.inputs || '', PT(q.at)];
  return [q.totalText || '', q.breakdown || '', q.inputs || '', PT(q.at)];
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
  // Exact job first: the capture ID or an already-linked order ID. Never convert a second job just because the contact matches.
  if (order.captureId && drafts[order.captureId]) out.add(drafts[order.captureId]);
  for (const d of Object.values(drafts)) if (order.id && d.orderId === order.id) out.add(d);
  if (out.size) return [...out];
  // Contact-only fallback only when there is exactly one unambiguous open draft for this contact.
  let S = null; try { S = require('./schedule'); } catch (_) { S = null; }
  const emOk = em && !(S && S.isTestEmail(em));
  const phOk = ph && ph.length >= 7 && !(S && S.isTestPhone(ph));
  const contactHits = [];
  for (const d of Object.values(drafts)) {
    if (d.flow !== flow || d.status === 'converted' || Date.parse(d.lastAt) < since) continue;
    if ((emOk && normEmail(d.email) === em) || (phOk && normPhone(d.phone) === ph)) contactHits.push(d);
  }
  if (contactHits.length === 1) out.add(contactHits[0]);
  return [...out];
}
const flowOf = (o) => (o && o.partnerOrder ? 'palomas' : 'cad');
function markSubmitted(order) {
  if (!order) return 0;
  let n = 0;
  for (const d of matches(order, flowOf(order))) { if (d.status === 'open') { d.status = 'submitted'; d.orderId = order.id; d.doneAt = new Date().toISOString(); d.dirty = true; d.schedDirty = true; n++; } }
  if (n) persist();
  return n;
}
function markConverted(order) {
  if (!order) return 0;
  let n = 0;
  for (const d of matches(order, flowOf(order))) { if (d.status !== 'converted') { d.status = 'converted'; d.orderId = order.id; d.doneAt = new Date().toISOString(); d.dirty = true; d.schedDirty = true; n++; } }
  if (n) persist();
  return n;
}

function deviceOf(ua) {
  ua = String(ua || ''); if (!ua) return '';
  const kind = /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|iPhone|Android/i.test(ua) ? 'Mobile' : 'Desktop';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : '';
  return [kind, [os, br].filter(Boolean).join(' ')].filter(Boolean).join(', ');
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
  return [d.name, fmtPhone(d.phone), d.email, d.city, d.step, d.pieces, PT(d.startedAt), PT(d.lastAt), d.src || 'direct', '', outcome(d), flow, d.id, ...quoteCells(d)];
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
  // Chad t2603u (Dec 4 2026): the new "ABANDONED CARTS (Schedule Format)" tab is now the ONLY destination. The old ABANDONED CART
  // tab is hidden as an archived backup and gets no new copies (set OLD_ABANDONED_TAB=1 to turn the old writer back on).
  if (process.env.OLD_ABANDONED_TAB !== '1') return pushSchedule({ ids });
  if (running) return { skipped: true };
  const sync = require('./sheets-sync');
  if (!sync.configured()) return { ok: false, error: 'sheet webhook not configured' };
  const list0 = Array.isArray(ids) && ids.length ? ids.map((k) => drafts[k]).filter(Boolean) : due();
  if (!list0.length) return { ok: true, sent: 0 };
  running = true;
  try {
    const j = await sync.call({ action: 'abandoned', columns: COLUMNS, rows: list0.slice(0, 50).map(rowOf), test: true, tab: 'ABANDONED CART' });
    if (!j || j.ok !== true) throw new Error((j && j.error) || 'not ok');
    const at = new Date().toISOString();
    list0.slice(0, 50).forEach((d) => { d.pushedAt = at; d.pushedLastAt = d.lastAt; d.dirty = false; const w = (j.written || []).find((x) => x.id === d.id); if (w) d.sheetRow = w.row; });
    persist(); stats.lastPushAt = at; stats.lastError = null;
    const sched = await pushSchedule({ ids: list0.slice(0, 50).map((d) => d.id) }).catch((e) => ({ ok: false, error: e.message }));
    return { ok: true, sent: Math.min(50, list0.length), written: j.written || [], scheduleFormat: sched };
  } catch (e) {
    stats.lastError = e.message; stats.lastErrorAt = new Date().toISOString();
    return { ok: false, error: e.message };
  } finally { running = false; }
}
// ---------- NEW: schedule-format tab (Chad t2603u / t2605u) ----------
// Until the Apps Script bridge has the "abandonedSchedule" action (manual browser deploy), the bridge answers "unknown action":
// that is remembered and retried at most every 6 h, so the old tab keeps working and nothing is lost.
const AS = () => require('./abandoned-sched');
function schedDue() {
  const now = Date.now();
  if (stats.schedUnsupportedUntil && now < stats.schedUnsupportedUntil) return [];
  // Quote requests are written immediately via pushQuoteRequest with the full order. Do not let the
  // abandon pump overwrite those rows with thinner draft-only "abandoned cart" notes.
  return Object.values(drafts).filter((d) => {
    if (d.quoteRequest) return false;
    return (isAbandoned(d, now) && (!d.schedPushedAt || d.schedPushedLastAt !== d.lastAt || d.schedDirty)) || (d.schedPushedAt && d.dirty);
  });
}
async function pushSchedule({ ids } = {}) {
  const sync = require('./sheets-sync');
  if (!sync.configured()) return { ok: false, error: 'sheet webhook not configured' };
  const list0 = (Array.isArray(ids) && ids.length ? ids.map((k) => drafts[k]).filter(Boolean) : schedDue())
    .sort((a, b) => Date.parse(a.lastAt) - Date.parse(b.lastAt));
  if (!list0.length) return { ok: true, sent: 0 };
  const jobs = list0.slice(0, 50).map((d) => ({ id: d.id, lastAt: d.lastAt, site: d.flow === 'palomas' ? "Paloma's" : 'CAD', rows: AS().schedRows(d), test: isTest(d) }));
  try {
    const j = await sync.call({ action: 'abandonedSchedule', tab: 'ABANDONED CARTS (Schedule Format)', jobs });
    if (!j || j.ok !== true) {
      const err = (j && j.error) || 'not ok';
      if (/unknown action/i.test(err)) stats.schedUnsupportedUntil = Date.now() + 6 * 36e5;
      throw new Error(err);
    }
    const at = new Date().toISOString();
    list0.slice(0, 50).forEach((d) => { d.schedPushedAt = at; d.schedPushedLastAt = d.lastAt; d.schedDirty = false; if (process.env.OLD_ABANDONED_TAB !== '1') d.dirty = false; const w = (j.written || []).find((x) => x.id === d.id); if (w) d.schedRows = w.rows; });
    persist(); stats.schedLastPushAt = at; stats.schedLastError = null; stats.schedUnsupportedUntil = null;
    return { ok: true, sent: jobs.length, written: j.written || [] };
  } catch (e) {
    stats.schedLastError = e.message; stats.schedLastErrorAt = new Date().toISOString();
    return { ok: false, error: e.message };
  }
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

// Quote requests (Chad t2694u, Dec 5 2026): write immediately to "ABANDONED CARTS (Schedule Format)"
// with the full order (not a thin abandoned-cart draft), and never to SCHEDULE. Keyed by Draft ID when
// a matching draft already exists (so an abandoned row is updated in place), otherwise by the order id.
const QUOTE_QFILE = path.join(path.dirname(FILE), 'quote-request-sheet-queue.json');
let quoteQueue = [];
try { quoteQueue = JSON.parse(fs.readFileSync(QUOTE_QFILE, 'utf8')); if (!Array.isArray(quoteQueue)) quoteQueue = []; } catch { quoteQueue = []; }
const persistQuoteQ = () => { try { fs.writeFileSync(QUOTE_QFILE, JSON.stringify(quoteQueue)); } catch (e) { console.error('drafts: cannot persist quote queue', e.message); } };

function quoteDraftId(order) {
  const ms = matches(order, flowOf(order));
  const onTab = ms.find((d) => d.schedPushedAt) || ms[0];
  return (onTab && onTab.id) || order.id;
}

const QUOTE_SCALE = () => Number(process.env.SHEETS_BACKOFF_SCALE || 1);
const QUOTE_TRY_DELAYS = [0, 2e3, 5e3, 10e3];
const QUOTE_QUEUE_BACKOFF = [5e3, 15e3, 45e3, 120e3, 300e3, 900e3];
const quoteSleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms) * QUOTE_SCALE()));
let listOrders = () => [];
let onQuoteSaved = () => {};

function quoteWhyOf(order, opts = {}) {
  if (Array.isArray(opts.why) && opts.why.length) return opts.why;
  const why = [];
  ((order && order.review && order.review.reasons) || []).forEach((r) => { if (r && r.text) why.push(r.text); });
  return why;
}
function quoteJobFromOrder(order, opts = {}) {
  const draftId = quoteDraftId(order);
  const rows = AS().quoteRequestRows(order, { draftId, why: quoteWhyOf(order, opts) });
  return {
    id: draftId,
    lastAt: order.createdAt || new Date().toISOString(),
    site: flowOf(order) === 'palomas' ? "Paloma's" : 'CAD',
    rows,
    test: require('./schedule').isTestOrder(order),
    orderId: order.id,
  };
}
function markQuoteWritten(order, draftId, written) {
  const at = new Date().toISOString();
  const id = draftId || (order && order.id);
  if (order) {
    for (const d of matches(order, flowOf(order))) {
      if (d.status !== 'converted') { d.status = 'submitted'; d.orderId = order.id; d.doneAt = d.doneAt || at; }
      d.quoteRequest = true;
      d.schedPushedAt = at;
      d.schedPushedLastAt = d.lastAt;
      d.schedDirty = false;
      d.dirty = false;
      const w = (written || []).find((x) => x.id === d.id || x.id === id);
      if (w) d.schedRows = w.rows;
    }
    persist();
  } else if (id && drafts[id]) {
    const d = drafts[id];
    d.quoteRequest = true;
    d.schedPushedAt = at;
    d.schedDirty = false;
    d.dirty = false;
    persist();
  }
  try { if (order && order.id) onQuoteSaved(order.id, { draftId: id, written: written || [] }); } catch (_) {}
}
function dequeueQuote(draftId, orderId) {
  quoteQueue = quoteQueue.filter((q) => q.id !== draftId && q.orderId !== orderId);
  persistQuoteQ();
}
function enqueueQuote(job, extra = {}) {
  quoteQueue = quoteQueue.filter((q) => q.id !== job.id && q.orderId !== job.orderId);
  quoteQueue.push({
    ...job,
    attempts: extra.attempts || 0,
    lastError: extra.lastError || '',
    queuedAt: extra.queuedAt || new Date().toISOString(),
    nextAt: extra.nextAt || 0,
    alertedAt: extra.alertedAt || null,
  });
  persistQuoteQ();
}
// Read-only Draft ID lookup. Older Code.gs answers "unknown action": treat as "could not verify"
// and fall through to the idempotent write (keyed by Draft ID) rather than blocking the retry.
async function quoteDraftOnSheet(draftId, test) {
  const sync = require('./sheets-sync');
  if (!draftId || !sync.configured()) return null;
  try {
    const j = await sync.call({ action: 'abandonedScheduleFind', tab: 'ABANDONED CARTS (Schedule Format)', draftIds: [String(draftId)], test: test === true });
    if (!j || j.ok !== true) return null;
    const hit = j.found && (j.found[draftId] || j.found[String(draftId)]);
    return hit || null;
  } catch (_) { return null; }
}
async function sendQuoteJob(job) {
  const sync = require('./sheets-sync');
  const j = await sync.call({ action: 'abandonedSchedule', tab: 'ABANDONED CARTS (Schedule Format)', jobs: [{ id: job.id, lastAt: job.lastAt, site: job.site, rows: job.rows, test: job.test === true }] });
  if (!j || j.ok !== true) throw new Error((j && j.error) || 'not ok');
  return j;
}
async function resolvedQuoteAlert(job) {
  const sync = require('./sheets-sync');
  const orderId = job.orderId || job.id;
  const test = job.test === true;
  try {
    await sync.alert(
      `${test ? '[TEST] ' : ''}RESOLVED: quote request ${orderId} is now on the ABANDONED CARTS tab`,
      `Quote request ${orderId} reached the ABANDONED CARTS (Schedule Format) tab after ${job.attempts || '?'} attempts (Draft ID ${job.id}). No hand entry is needed. If it was already added by hand, please delete one of the two copies.`
    );
  } catch (e) { console.error('drafts: RESOLVED quote alert failed', e.message); }
}
function queueBackoffMs(attempts) {
  const i = Math.min(Math.max(0, (attempts || 1) - 1), QUOTE_QUEUE_BACKOFF.length - 1);
  return QUOTE_QUEUE_BACKOFF[i] * QUOTE_SCALE();
}

async function pushQuoteRequest(order, opts = {}) {
  const sync = require('./sheets-sync');
  if (!order || !order.id) return { ok: false, error: 'no order' };
  if (!sync.configured()) return { ok: false, error: 'sheet webhook not configured' };
  const job = quoteJobFromOrder(order, opts);
  const draftId = job.id;
  let lastErr = null;
  for (let i = 0; i < QUOTE_TRY_DELAYS.length; i++) {
    if (i) {
      await quoteSleep(QUOTE_TRY_DELAYS[i]);
      const already = await quoteDraftOnSheet(draftId, job.test);
      if (already) {
        markQuoteWritten(order, draftId, [{ id: draftId, rows: already.rows }]);
        dequeueQuote(draftId, order.id);
        return { ok: true, draftId, written: [{ id: draftId, rows: already.rows }], alreadyOnSheet: true };
      }
    }
    try {
      const j = await sendQuoteJob(job);
      markQuoteWritten(order, draftId, j.written || []);
      dequeueQuote(draftId, order.id);
      return { ok: true, draftId, written: j.written || [] };
    } catch (e) { lastErr = e; }
  }
  const landed = await quoteDraftOnSheet(draftId, job.test);
  if (landed) {
    markQuoteWritten(order, draftId, [{ id: draftId, rows: landed.rows }]);
    dequeueQuote(draftId, order.id);
    return { ok: true, draftId, written: [{ id: draftId, rows: landed.rows }], alreadyOnSheet: true };
  }
  enqueueQuote(job, { attempts: QUOTE_TRY_DELAYS.length, lastError: (lastErr && lastErr.message) || 'not ok' });
  return { ok: false, error: (lastErr && lastErr.message) || 'not ok', draftId, queued: true };
}

function markQuoteAlerted(orderId, draftId) {
  let changed = false;
  for (const job of quoteQueue) {
    if ((orderId && job.orderId === orderId) || (draftId && job.id === draftId)) {
      if (!job.alertedAt) { job.alertedAt = new Date().toISOString(); changed = true; }
    }
  }
  if (changed) persistQuoteQ();
}

async function flushQuoteQueue() {
  if (!quoteQueue.length) return { ok: true, sent: 0 };
  const sync = require('./sheets-sync');
  if (!sync.configured()) return { ok: false, error: 'sheet webhook not configured' };
  const left = [];
  let sent = 0;
  const now = Date.now();
  for (const job of quoteQueue) {
    if (job.nextAt && job.nextAt > now) { left.push(job); continue; }
    const order = (listOrders() || []).find((o) => o && o.id === job.orderId) || null;
    try {
      const already = await quoteDraftOnSheet(job.id, job.test === true);
      if (already) {
        markQuoteWritten(order, job.id, [{ id: job.id, rows: already.rows }]);
        if (job.alertedAt) await resolvedQuoteAlert(job);
        sent += 1;
        continue;
      }
      const j = await sendQuoteJob(job);
      markQuoteWritten(order, job.id, j.written || []);
      if (job.alertedAt) await resolvedQuoteAlert(job);
      sent += 1;
    } catch (e) {
      const landed = await quoteDraftOnSheet(job.id, job.test === true);
      if (landed) {
        markQuoteWritten(order, job.id, [{ id: job.id, rows: landed.rows }]);
        if (job.alertedAt) await resolvedQuoteAlert(job);
        sent += 1;
        continue;
      }
      job.attempts = (job.attempts || 0) + 1;
      job.lastError = e.message;
      job.nextAt = Date.now() + queueBackoffMs(job.attempts);
      left.push(job); // never drop: keep retrying with backoff until the Draft ID lands
    }
  }
  quoteQueue = left;
  persistQuoteQ();
  return { ok: left.length === 0, sent, pending: left.length };
}

function recoverQuoteQueue() {
  const orders = listOrders() || [];
  const recent = Date.now() - 7 * 864e5;
  let added = 0;
  for (const o of orders) {
    if (!o || !o.id || o.status !== 'pending_approval') continue;
    if (o.quoteSheet && o.quoteSheet.ok === true) continue;
    if (Date.parse(o.createdAt || 0) < recent && !(o.quoteSheet && o.quoteSheet.ok === false)) continue;
    if (quoteQueue.some((q) => q.orderId === o.id || q.id === o.id)) continue;
    try {
      const job = quoteJobFromOrder(o, { why: quoteWhyOf(o) });
      enqueueQuote(job, {
        attempts: 0,
        lastError: (o.quoteSheet && o.quoteSheet.error) || 'recovered after restart',
        alertedAt: (o.quoteSheet && o.quoteSheet.alertedAt) || (o.quoteSheet && o.quoteSheet.ok === false ? (o.quoteSheet.at || new Date().toISOString()) : null),
      });
      added += 1;
    } catch (e) { console.error('drafts: cannot recover quote request', o.id, e.message); }
  }
  return added;
}

function start(opts = {}) {
  if (opts && typeof opts.orders === 'function') listOrders = opts.orders;
  if (opts && typeof opts.saved === 'function') onQuoteSaved = opts.saved;
  recoverQuoteQueue();
  flushQuoteQueue().catch(() => {});
  if (timer) return;
  timer = setInterval(() => { prune(); if (process.env.OLD_ABANDONED_TAB === '1') push().catch(() => {}); pushSchedule().catch(() => {}); flushQuoteQueue().catch(() => {}); }, Number(process.env.DRAFTS_PUMP_MS || 5 * 60e3));
  timer.unref();
}
// Public, no personal data: where one draft stands (the id is a random value only that browser knows).
function brief(id) {
  const d = drafts[String(id || '')];
  if (!d) return { found: false };
  const abandonsAt = new Date(Date.parse(d.lastAt) + ABANDON_MS()).toISOString();
  return { found: true, status: d.status, test: !!d.test, flow: d.flow, abandoned: isAbandoned(d), abandonsAt, ...(process.env.OLD_ABANDONED_TAB === '1' ? { onSheet: !!d.pushedAt, pushedAt: d.pushedAt || null, sheetRow: d.sheetRow || null } : { onSheet: !!d.schedPushedAt, pushedAt: d.schedPushedAt || null, sheetRow: (d.schedRows && d.schedRows[0]) || null }), oldTab: !!d.pushedAt, nextPushEveryMinutes: Math.round(Number(process.env.DRAFTS_PUMP_MS || 5 * 60e3) / 60e3), ...(process.env.OLD_ABANDONED_TAB === '1' ? { lastError: stats.lastError, lastErrorAt: stats.lastErrorAt } : { lastError: stats.schedLastError || null, lastErrorAt: stats.schedLastErrorAt || null }) };
}
const status = () => ({ total: Object.keys(drafts).length, abandoned: Object.values(drafts).filter((d) => isAbandoned(d)).length, waitingForSheet: due().length, abandonAfterMinutes: Math.round(ABANDON_MS() / 60e3), ...stats });
const _reset = (x = {}) => { drafts = x; persist(); };
const _get = (id) => drafts[id];

const _resetQuoteQueue = (q = []) => { quoteQueue = Array.isArray(q) ? q : []; persistQuoteQ(); };
const _getQuoteQueue = () => quoteQueue.slice();
module.exports = { pushSchedule, pushQuoteRequest, flushQuoteQueue, quoteDraftOnSheet, markQuoteAlerted, recoverQuoteQueue, deviceOf, recordQuote, snapshot, QUOTE_COLUMNS, fmtPhone, upsert, brief, list, markSubmitted, markConverted, push, start, status, rowOf, COLUMNS, isTest, _reset, _get, _resetQuoteQueue, _getQuoteQueue, FILE, QUOTE_QFILE };
