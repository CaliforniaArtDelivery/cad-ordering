(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Date-column pill: the place's own city (never a generic area name); hidden when it would not fit.
const cityPill = (city) => { const c = String(city || '').trim().replace(/\s+/g, ' '); if (!c || c.length > 16) return ''; return `<div class="region">● ${esc(c.toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase()))}</div>`; };
const usd = (n) => { const x = Number(n || 0); const cents = Math.round(x * 100) % 100 !== 0; return '$' + x.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 }); };
const num = (v) => { const n = Number(String(v ?? '').replace(/[,$\s]/g, '')); return Number.isFinite(n) ? n : 0; };

let CFG = null;
const staffBlocked = (j) => { if (!(j && j.staffTestInvalid)) return false; STAFF.forceBlock(); return true; }; // server 403: block this tab (memory + storage), no reload needed

const STAFF = (() => {
  // Staff test link (Dec 10 2026, Dot's N10 review; QA B1/B2/N20/N21): <page>#staffTest=<token>. The token rides in the URL FRAGMENT, so
  // it never reaches the server in a request URL or hosting logs. The page reads it, clears the fragment, keeps it for this tab only, and
  // sends it only in POST bodies (the check endpoint and the order call). The SERVER decides. A wrong / expired link BLOCKS booking in this
  // tab ("Test link invalid or expired. No order was placed."); only the deliberate "Start a real booking instead" button leaves that state.
  // * Any address whose DECODED fragment or query mentions "staff test" (any case, any separator: staffTest, stafftest, staff-test,
  //   %73taffTest, " staffTest", "/staffTest", "!", "?", "&" prefixes...) that is not exactly #staffTest=<non-empty, decodable value>
  //   (and no staff marker in the query) is an invalid link and blocks. An old ?staffTest=<token> link is never accepted. Other fragments
  //   (#reviews, #Staffing-info) are left alone.
  // * A staff link pasted into a tab already on the page (same-document fragment change) reloads on hashchange / pageshow.
  // * B2: whether the address had a staff marker is decided BEFORE anything is cleared, and the state also lives in memory, so a browser
  //   whose sessionStorage throws (blocked site data, in-app browsers, full quota) still gets the block / staff mode, never a silent real
  //   booking. If storage can't hold the state, even a valid link fails closed (block), since staff mode could not be kept.
  const st = { token: '', valid: false, state: '', blocked: false, reblock: () => {} };
  const KEY = 'cad-staff-test', BLOCK = 'cad-staff-test-invalid';
  const ss = {
    get: (k) => { try { return window.sessionStorage.getItem(k); } catch (_) { return null; } },
    set: (k, v) => { try { window.sessionStorage.setItem(k, v); return window.sessionStorage.getItem(k) === v; } catch (_) { return false; } },
    del: (k) => { try { window.sessionStorage.removeItem(k); } catch (_) { /* ignore */ } },
  };
  const loose = (x) => { let v = String(x || ''); try { v = decodeURIComponent(v); } catch (_) { v = v.replace(/%([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))); } return v; };
  const STAFF_RE = /staff[\W_]*test/i;
  const staffish = (hash, search) => STAFF_RE.test(loose(hash)) || STAFF_RE.test(loose(search)) || STAFF_RE.test(String(hash || '')) || STAFF_RE.test(String(search || ''));
  let el = null, guard = null;
  const lockPage = (on) => {
    // N14: while blocked, everything except the block is inert (no Tab, click or screen reader focus behind it).
    for (const c of [...document.body.children]) if (c !== el && c.tagName !== 'SCRIPT') { if (on) { c.inert = true; c.setAttribute('aria-hidden', 'true'); } else { c.inert = false; c.removeAttribute('aria-hidden'); } }
    if (on && !guard) { guard = new MutationObserver(() => lockPage(true)); guard.observe(document.body, { childList: true }); }
  };
  const paint = () => {
    if (!document.body || !st.state) return;
    if (!el || !el.isConnected) { el = document.createElement('div'); el.setAttribute('data-staff-test-banner', ''); document.body.prepend(el); }
    el.dataset.state = st.state;
    const base = 'font:600 13px/1.4 system-ui;padding:8px 12px;text-align:center;';
    if (st.state === 'invalid') {
      // Covers the whole page: nothing behind it can be booked or paid in this tab state.
      el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'staffInvalidMsg');
      el.innerHTML = '<div style="max-width:420px;margin:0 auto"><p id="staffInvalidMsg" data-staff-invalid style="font:700 18px/1.35 system-ui;margin:0 0 14px">Test link invalid or expired. No order was placed.</p>'
        + '<p style="font:14px/1.4 system-ui;margin:0 0 18px">Nothing was booked or charged. Ask the team for a new staff test link, or start a normal booking.</p>'
        + '<button type="button" data-staff-real style="font:600 15px system-ui;padding:12px 18px;border-radius:10px;border:0;background:#fff;color:#7f1d17;cursor:pointer">Start a real booking instead</button></div>';
      el.style.cssText = base + 'position:fixed;inset:0;z-index:2147483647;background:#b3261e;color:#fff;display:flex;align-items:center;justify-content:center;padding:24px;overflow:auto';
      const btn = el.querySelector('[data-staff-real]');
      btn.addEventListener('click', () => { ss.del(KEY); ss.del(BLOCK); location.replace(location.pathname); });
      lockPage(true);
      try { btn.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    } else if (st.state === 'valid') { el.setAttribute('role', 'status'); el.textContent = 'Staff test link – nothing will be charged'; el.style.cssText = base + 'position:relative;background:#fff4e5;color:#5a3b00;border-bottom:1px solid #f0c890'; }
    else { el.setAttribute('role', 'status'); el.textContent = 'Checking staff test link…'; el.style.cssText = base + 'position:relative;background:#f1f1ee;color:#444;border-bottom:1px solid #ddd'; }
  };
  const block = () => { st.token = ''; st.valid = false; st.state = 'invalid'; st.blocked = true; ss.del(KEY); ss.set(BLOCK, '1'); };
  st.reblock = () => { if (st.blocked) paint(); };
  st.forceBlock = () => { block(); paint(); window.dispatchEvent(new Event('cad-staff-test')); };
  const show = () => { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint); else paint(); };
  // B1: a staff link pasted into a tab that is already on this page only changes the fragment (no reload); reload so it is parsed.
  window.addEventListener('hashchange', () => { if (staffish(location.hash, '')) location.reload(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted && staffish(location.hash, location.search)) location.reload(); });
  // Decide from the ORIGINAL address, before anything is cleared or stored (B2).
  const rawHash = location.hash, rawSearch = location.search;
  const hadStaff = staffish(rawHash, rawSearch);
  try {
    if (hadStaff) {
      let tok = '';
      const m = /^#staffTest=(.*)$/.exec(rawHash); // exact key, case-sensitive
      if (m && !STAFF_RE.test(loose(rawSearch))) { try { tok = decodeURIComponent(m[1]); } catch (_) { tok = ''; } } // undecodable => invalid
      if (!tok.trim()) tok = '';
      if (tok) { st.token = tok; st.state = 'checking'; } else { st.state = 'invalid'; st.blocked = true; }
      // Remember it for this tab. If this browser can't keep it (sessionStorage throws or drops it), staff mode can't be trusted
      // across steps or reloads, so it FAILS CLOSED: the block shows (kept in memory) and any order carries staffTestToken: '' (403).
      ss.del(KEY); ss.del(BLOCK);
      const kept = tok ? ss.set(KEY, tok) : ss.set(BLOCK, '1');
      if (!kept) { st.token = ''; st.state = 'invalid'; st.blocked = true; }
      try {
        const u = new URL(location.href);
        for (const k of [...u.searchParams.keys()]) if (STAFF_RE.test(loose(k)) || STAFF_RE.test(loose(u.searchParams.get(k)))) u.searchParams.delete(k);
        history.replaceState(history.state, '', u.pathname + u.search); // the fragment and any staff query are cleared either way
      } catch (_) { /* ignore */ }
    } else {
      st.token = ss.get(KEY) || '';
      if (ss.get(BLOCK)) { st.token = ''; st.state = 'invalid'; st.blocked = true; }
      else if (st.token) st.state = 'checking';
    }
  } catch (_) {
    if (hadStaff) { st.token = ''; st.state = 'invalid'; st.blocked = true; }
  }
  if (!st.state) return st;
  show();
  if (st.state === 'checking') {
    const done = (valid) => {
      if (valid === true) { st.valid = true; st.state = 'valid'; } else block();
      paint(); window.dispatchEvent(new Event('cad-staff-test'));
    };
    // POST only; the server compares in constant time and answers only { valid: true|false }. Any failure blocks (never a silent real order).
    try {
      fetch('/api/staff-test/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: st.token }), cache: 'no-store' })
        .then((r) => r.json()).then((j) => done(!!(j && j.valid === true))).catch(() => done(false));
    } catch (_) { done(false); }
  }
  return st;
})();
// While a staff link is pending or blocked, the token (or a blocked marker) still rides along, so the server refuses the order (403) if it fails.
const withStaffTest = (body) => (STAFF.token ? { ...body, staffTestToken: STAFF.token } : STAFF.blocked ? { ...body, staffTestToken: '' } : body);
window.addEventListener('cad-staff-test', () => { try { if (CFG && S.quote) renderSummary(); } catch (_) { /* not ready yet */ } });
const S = {
  placedBy: '', placedOther: '', pickup: 'salinas', items: [], courtesy: false, staffOpen: false, payOpen: false, unlocked: false, pin: '', pinFor: '', pinVal: '', puMore: false, deMore: false, undo: null, staffMsg: '', staffVal: '', puFrom: '', deFrom: '',
  payer: 'client', card: '', exp: '', cvc: '', payError: '', quoteBusy: false, payLaterOpen: false, payLaterMethod: '', payLaterTried: false,
  pickupDate: '', deliveryDate: '', puDays: [], deDays: [], quote: null, submitting: false, errors: [], showErrors: false,
  avail: null, quoteOnly: false,
  dedicatedPickup: false, dedicatedDelivery: false, customDate: false, customDateNote: '', dedicatedBlocked: null, dedicatedWhy: null, dedicatedNear: null,
  service: 'pickup_delivery', installUpsell: '', wallType: '', installFitMsg: '', installBaseTotal: 0, upsellShownTracked: false, showInstallErrors: false,
};
let uid = 1, cat = 'All', quoteTok = 0, availTok = 0, qTimer = 0, aTimer = 0, availPending = false;

const ACC = () => new Set(CFG.kinds.accents);
const isMirror = (kind) => kind === 'Mirror';
const client2 = () => {
  if ($('#client2').hidden) return null;
  const c = { name: $('#c2Name').value.trim(), phone: $('#c2Phone').value.trim(), email: $('#c2Email').value.trim() };
  return c.name || c.phone || c.email ? c : null;
};
// A phone that looks like a placeholder only prompts a soft "this is the client's real number" check; it never stops payment or marks a test.
const fakePhoneNow = () => !!(window.CADValidate && CADValidate.fakePhone && CADValidate.fakePhone($('#dPhone').value));
function paintPhoneSoft(reset) {
  const w = $('#dPhoneSoft'); if (!w) return;
  if (reset && $('#dPhoneReal')) $('#dPhoneReal').checked = false;
  w.hidden = !fakePhoneNow();
}
const delivery = () => ({
  name: $('#dName').value.trim(), phone: $('#dPhone').value.trim(), email: $('#dEmail').value.trim(), street: $('#dStreet').value.trim(),
  unit: $('#dUnit').value.trim(), city: $('#dCity').value.trim(), state: ($('#dState').value.trim() || 'CA').toUpperCase(), zip: $('#dZip').value.trim(), notes: $('#dNotes').value.trim(), client2: client2(),
  ...($('#dPhoneReal') && $('#dPhoneReal').checked && fakePhoneNow() ? { phoneConfirmed: true } : {}),
});
const access = () => ({ shape: $('#aShape').value, tight: $('#aTight').value, mode: $('#aMode').value, flights: $('#aFlights').value, flightsCount: $('#aFlightsN').value.trim(), floor: $('#aFloor').value.trim(), elevatorType: $('#aElevType').value, elevatorReserve: $('#aElevRes').checked, elevSteps: $('#aElevSteps').value, elevStepsN: $('#aElevStepsN').value.trim(), hours: $('#aHours').value.trim() });
const outOfState = () => { const d = delivery(); const z = parseInt(d.zip.slice(0, 3), 10); return (d.state && d.state !== 'CA') || (/^\d{5}/.test(d.zip) && !(z >= 900 && z <= 961)); };
const HUNG_PAL = ['Wall Decor', 'Wall sculptures', 'Tapestries & textiles', 'Mirror'];
const isHungPal = (it) => !!(it && (HUNG_PAL.includes(it.kind) || /^(painting|photograph|print|drawing|canvas|poster|wall art)/i.test(String(it.kind || ''))));
const hungPalItems = () => S.items.filter(isHungPal);
const track = (name, extra) => { try { fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, ...(extra || {}) }) }); } catch (_) { /* ignore */ } };
// Multi-item check (custom item name only; catalog pieces are picked, not typed). A name that reads like several pieces gets a notice.
// A kept-as-one answer goes to the team as CHECK PIECE COUNT; a skipped notice sends the order down the quote-request path (the team confirms
// the count before anything is charged). Qty tops out at 99 PER LINE (client and server), not per order: more pieces simply take another line.
// Everything here is wrapped: a failure never blocks an order.
const MULTI_LINE_MAX = 99;
const multiGid = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const multiChecks = () => {
  try {
    const out = []; const groups = new Map();
    S.items.forEach((i, k) => {
      const mc0 = i.multiCheck; if (!mc0) return;
      const qn = Math.max(1, Number(i.qty) || 1); const mc = mc0.choice === 'ignored' && qn > 1 ? { ...mc0, choice: 'split' } : mc0; // the customer raised the Qty themselves: counted
      if (mc.choice === 'split') {
        let g = groups.get(mc.gid);
        if (!g) { g = { id: mc.gid, piece: k + 1, pieces: 0, choice: 'split', kind: mc.kind || '', n: mc.n, min: mc.min, cap: MULTI_LINE_MAX, included: 0, partial: !!mc.partial, desc: mc.desc, valueTbc: [] }; groups.set(mc.gid, g); out.push(g); }
        g.pieces++; g.included += qn; return;
      }
      out.push({ id: mc.gid, piece: k + 1, pieces: 1, choice: mc.choice, kind: mc.kind || '', n: mc.n, min: mc.min, included: qn, cap: MULTI_LINE_MAX, desc: mc.desc, valueTbc: [] });
    });
    return window.CADMulti ? window.CADMulti.normalize(out, null, { perLine: true }) : out; // 99 is a per-line Qty limit (customers add lines), so the order's total Qty is never compared to it // what the order holds decides: fewer pieces than the text says, or an unclear count with one piece, waits for the team
  } catch (_) { return []; }
};
const multiHold = () => { try { return !!(window.CADMulti && window.CADMulti.needsHold(multiChecks())); } catch (_) { return false; } };
const multiPayload = () => {
  try {
    const cs = multiChecks(); if (!cs.length) return {};
    const out = { multi_item_checks: cs };
    if (window.CADMulti.flagged(cs).length) { out.multi_item_dismissed = true; out.multi_item_text = window.CADMulti.flagLine(cs, { label: 'Item' }); }
    return out;
  } catch (_) { return {}; }
};
// Shown above the button while the order waits for the team (a skipped notice).
const multiHoldHtml = () => {
  try {
    const cs = multiChecks();
    let h = cs.filter((c) => c.choice === 'ignored').map((c) => {
      const sug = c.n ? `${c.n} pieces` : 'more than one piece';
      const canQty = c.n && c.n > 1 && c.n <= MULTI_LINE_MAX && /^(count|set|pair|times|qty)$/.test(c.kind);
      return `<div class="multi-note multi-hold" role="status" data-pmultihold="${esc(c.id)}"><b>Please confirm the piece count.</b> Item ${c.piece} says “${esc(String(c.desc).slice(0, 80))}”, which looks like ${esc(sug)}, but it’s entered as 1. Until you confirm, we’ll send this as a quote request so our team can check the count. Nothing is charged until it’s confirmed.
        <span class="multi-btns"><button type="button" class="btn ghost" data-pmultione="${esc(c.id)}">It’s just one item</button>${canQty ? `<button type="button" class="btn ghost" data-pmultiqty="${esc(c.id)}" data-n="${c.n}">Set Qty to ${c.n}</button>` : ''}<button type="button" class="btn ghost" data-pmultiedit="${esc(c.id)}">Edit this item</button></span></div>`;
    }).join('');
    // Fewer pieces than the description says (Qty lowered, or lines removed): held until the customer adds them back or books only those on purpose.
    // 99 is the limit PER LINE, so the way to add more is a higher Qty (up to 99) or another line for the rest.
    h += cs.filter((c) => c.choice !== 'ignored' && c.over > 0 && !c.partial && c.short).map((c) => {
      const rest = c.over - c.included;
      const fix = c.over <= MULTI_LINE_MAX ? `Raise the Qty to ${c.over} or add another line for the rest` : `One line holds up to ${MULTI_LINE_MAX}, so use a Qty of ${MULTI_LINE_MAX} and add another line for the rest`;
      return `<div class="multi-note multi-hold" role="status" data-pmultihold="${esc(c.id)}"><b>Your description says ${c.over} pieces, but this order has ${c.included}.</b> Item ${c.piece} says “${esc(String(c.desc).slice(0, 80))}”. ${fix}, or book just ${c.included === 1 ? 'this one' : `these ${c.included}`}. Until then we’ll send this as a quote request so our team can confirm all ${c.over} before anything is charged.
        <span class="multi-btns"><button type="button" class="btn ghost" data-pmultiqty="${esc(c.id)}" data-n="${c.over}">${c.over <= MULTI_LINE_MAX ? `Set Qty to ${c.over}` : `Make this ${c.over} pieces`}</button><button type="button" class="btn ghost" data-pmultipartial="${esc(c.id)}">Book only ${c.included === 1 ? 'this one' : `these ${c.included}`}</button><button type="button" class="btn ghost" data-pmultiedit="${esc(c.id)}">Edit this item</button></span></div>`;
    }).join('');
    // More pieces than the form can book online (not fixable here): always a quote request, so the order never sits held with no explanation.
    h += cs.filter((c) => c.choice !== 'ignored' && c.over > 0 && !c.partial && !c.short).map((c) => `<div class="multi-note multi-hold" role="status" data-pmultihold="${esc(c.id)}"><b>${c.over} pieces is more than we can book online.</b> Item ${c.piece} says “${esc(String(c.desc).slice(0, 80))}”. We’ll send this as a quote request so our team can confirm the full count and the price. Nothing is charged until it’s confirmed. You can also book just ${c.included === 1 ? 'the one' : `the ${c.included}`} in this order.
        <span class="multi-btns"><button type="button" class="btn ghost" data-pmultipartial="${esc(c.id)}">Book only ${c.included === 1 ? 'this one' : `these ${c.included}`}</button><button type="button" class="btn ghost" data-pmultiedit="${esc(c.id)}">Edit this item</button></span></div>`).join('');
    h += cs.filter((c) => c.over > 0 && c.partial).map((c) => `<div class="multi-note" role="status" data-pmultipartialnote="${esc(c.id)}"><b>Booking ${c.included} of ${c.over} pieces.</b> The other ${c.over - c.included} ${c.over - c.included === 1 ? 'isn’t' : 'aren’t'} included in this price. <button type="button" class="link" data-pmultiundo="${esc(c.id)}">Send all ${c.over} as a quote request instead</button></div>`).join('');
    return h;
  } catch (_) { return ''; }
};
const payload = (payMode = 'now') => ({
  ...multiPayload(),
  payer: S.payer, payMode: payMode === 'later' ? 'now' : payMode, ...(payMode === 'later' ? { payLater: { method: S.payLaterMethod } } : {}), service: (S.service === 'delivery_install' || S.installUpsell === 'ask') ? 'delivery_install' : 'pickup_delivery',
  placedBy: { name: S.placedBy, other: S.placedOther }, pickupLocation: S.pickup, courtesy: S.courtesy, ...(S.unlocked ? { pin: S.pin } : {}),
  items: S.items.map((i) => ({ name: i.name, kind: i.kind, qty: i.qty, catalogId: i.catalogId, custom: !!i.custom, w: i.w, h: i.h, value: i.value, ...(i.custom && i.multiCheck && i.multiCheck.gid && (i.multiCheck.choice === 'split' || (i.multiCheck.choice === 'ignored' && (Number(i.qty) || 1) > 1)) ? { splitGid: i.multiCheck.gid } : {}), ...(i.custom ? { d: i.d, weight: i.weight, weightUnsure: !!i.weightUnsure, photos: i.photos || [], photoLater: !!i.photoLater } : {}), ...(isHungPal(i) ? { hardware: i.hardware || '', hangHeight: i.hangHeight || '', hangWhere: i.hangWhere || '', hangWhereOther: i.hangWhereOther || '', centerHeight: i.centerHeight || '', hangBottomFt: i.hangBottomFt == null || i.hangBottomFt === '' ? '' : i.hangBottomFt } : {}) })),
  delivery: { ...delivery(), wallType: S.wallType || '' }, access: needsDeliveryAccess() ? access() : { mode: 'ground', hours: ($('#aHours') && $('#aHours').value.trim()) || '' },
  dedicatedPickup: !!S.dedicatedPickup, dedicatedDelivery: !!S.dedicatedDelivery, customDate: !!S.customDate,
  schedule: { date: S.pickupDate, deliveryDate: S.deliveryDate, customDateNote: S.customDateNote },
  ...(isQuoteRequest() ? { quoteOnly: true, unverifiedAddress: !!(S.avail && S.avail.unverified) } : {}),
  // Chad t2486u: create the capture id on the first priced quote so the latest price shown is kept with the abandoned draft.
  ...((() => { const name = (($('#dName') && $('#dName').value) || '').trim(); const phone = (($('#dPhone') && $('#dPhone').value) || '').trim(); const email = (($('#dEmail') && $('#dEmail').value) || '').trim(); const cid = palCapture.rotateIfNewClient(name, phone, email) || palCapture.id(true); return cid ? { captureId: cid, jobNonce: palCapture.jobNonce(), quoteSeq: palCapture.nextSeq() } : {}; })()),
});
// ---------- Abandoned-order capture (Chad t2277u, Nov 30 2026) ----------
// Once the CLIENT's name plus a mobile or email is typed (never the staff member's details), progress is saved on our server,
// tagged Paloma's, so the CAD team can follow up by phone or text. Nothing is ever sent to the client or to Paloma's staff.
const palCapture = (() => {
  const KEY = 'pal-cap-id', SRC = 'pal-cap-src', WHO = 'pal-cap-who', JOB = 'pal-cap-job', SEQ = 'pal-cap-seq';
  const get = (k) => { try { return sessionStorage.getItem(k); } catch (_) { return null; } };
  const set = (k, v) => { try { sessionStorage.setItem(k, v); } catch (_) { /* ignore */ } };
  try { const src = new URLSearchParams(location.search).get('src'); if (src && !get(SRC)) set(SRC, String(src).replace(/[^\w .:/-]/g, '').slice(0, 60)); } catch (_) { /* ignore */ }
  const mint = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  const mintJob = () => 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const id = (make) => { let v = get(KEY); if (!v && make) { v = mint(); set(KEY, v); } return v || ''; };
  const jobNonce = () => { let v = get(JOB); if (!v) { v = mintJob(); set(JOB, v); } return v; };
  const nextSeq = () => { const n = Number(get(SEQ) || 0) + 1; set(SEQ, String(n)); return n; };
  const reset = () => { try { sessionStorage.removeItem(KEY); sessionStorage.removeItem(TL); sessionStorage.removeItem(WHO); sessionStorage.removeItem(JOB); sessionStorage.removeItem(SEQ); } catch (_) { /* ignore */ } };
  const digits = (p) => String(p || '').replace(/\D/g, '');
  const identityChanged = (name, phone, email) => {
    const prev = String(get(WHO) || '');
    if (!prev) return false;
    const [pName, pPhone, pEmail] = prev.split('|');
    const nName = String(name || '').trim().toLowerCase(), nPhone = digits(phone), nEmail = String(email || '').trim().toLowerCase();
    if (pName && nName && pName !== nName) return true;
    if (pEmail && nEmail && pEmail !== nEmail) return true;
    if (pPhone && nPhone && pPhone.length >= 7 && nPhone.length >= 7 && pPhone !== nPhone) return true;
    return false;
  };
  const rememberWho = (name, phone, email) => set(WHO, [String(name || '').trim().toLowerCase(), digits(phone), String(email || '').trim().toLowerCase()].join('|'));
  const adopt = (next, expected) => { if (!/^[A-Za-z0-9_-]{12,48}$/.test(String(next || ''))) return; if (expected && get(KEY) && get(KEY) !== expected) return; set(KEY, next); };
  const rotateIfNewClient = (name, phone, email) => {
    if (!identityChanged(name, phone, email)) return id(true);
    reset();
    rememberWho(name, phone, email);
    return id(true);
  };
  // Step timeline (Chad t2601u / t2603u / t2605u, Dec 4 2026): first time each Paloma's screen is shown, remember the time, so the
  // abandoned-cart Checkout Journey can show how long it took to reach each step. Screen names and times only (no personal data).
  const TL = 'pal-cap-steps';
  const timeline = () => { try { const v = JSON.parse(get(TL) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
  const mark = (label) => {
    try {
      label = String(label || '').trim().slice(0, 80); if (!label) return;
      const tl = timeline();
      if (tl.some((e) => e && e.s === label)) return; // first visit to each screen only
      if (tl.length >= 40) return;
      tl.push({ s: label, t: Date.now() });
      set(TL, JSON.stringify(tl));
    } catch (_) { /* never block the order flow */ }
  };
  return { id, reset, src: () => get(SRC) || '', mark, timeline, rememberWho, rotateIfNewClient, adopt, jobNonce, nextSeq };
})();
const PAL_STEP_LABEL = (sid) => ({ start: 'Start', items: 'Items', client: 'Client details', address: 'Delivery address', access: 'Access', dates: 'Dates', review: 'Review & pay' })[sid] || sid;
let palCapTimer = 0, palCapLast = '';
function palCaptureSoon() { clearTimeout(palCapTimer); palCapTimer = setTimeout(palCaptureNow, 1500); }
function palCaptureNow() {
  try {
    const v = (id) => { const el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
    const name = v('dName'), phone = v('dPhone'), email = v('dEmail');
    if (!name || !(phone.replace(/\D/g, '').length >= 7 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return;
    const vis = visibleSteps(), sid = vis[stepI] || '';
    const label = PAL_STEP_LABEL(sid);
    palCapture.mark(label);
    const items = (S.items || []).filter(Boolean);
    const pieces = items.length ? items.map((i) => `${i.qty || 1} × ${String(i.name || i.kind || 'item')}`).join('; ') : '';
    const capId = palCapture.rotateIfNewClient(name, phone, email);
    palCapture.rememberWho(name, phone, email);
    const body = { id: capId, flow: 'palomas', name, phone, email, city: v('dCity'), step: label, rank: Math.max(0, ALL_STEPS.indexOf(sid)) * 100, pieces, src: palCapture.src(), notes: v('dNotes'), placedBy: (S.placedBy === 'Other' ? String(S.placedOther || '').trim() : S.placedBy) || '', steps: palCapture.timeline(), clientNow: Date.now(), saveSeq: palCapture.nextSeq(), jobNonce: palCapture.jobNonce(), items: (S.items || []).map((i) => ({ id: i.catalogId || i.name, type: i.kind, description: i.name, value: i.value })) };
    const sig = JSON.stringify(body);
    if (sig === palCapLast) return;
    palCapLast = sig;
    fetch('/api/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sig, keepalive: true }).then((r) => r.json()).then((j) => { if (j && j.id) palCapture.adopt(j.id, capId); }).catch(() => {});
  } catch (_) { /* never block the order flow */ }
}
async function api(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let j = {}; try { j = await r.json(); } catch (_) { /* ignore */ }
  return { ok: r.ok, j };
}

/* ---------- catalog ---------- */
function renderCats() {
  const groups = ['All', ...[...new Set(CFG.catalog.map((c) => c.group))]];
  $('#cats').innerHTML = groups.map((g) => `<button type="button" class="chip ${g === cat ? 'on' : ''}" data-cat="${esc(g)}" role="tab" aria-selected="${g === cat}">${esc(g)}</button>`).join('');
}
function renderCatalog() {
  const q = $('#search').value.trim().toLowerCase();
  const list = CFG.catalog.filter((c) => (cat === 'All' || c.group === cat) && (!q || (c.name + ' ' + c.kind + ' ' + c.group).toLowerCase().includes(q)));
  const added = (c) => S.items.find((i) => i.catalogId === (c.id || c.name));
  $('#catalog').innerHTML = list.length ? list.map((c) => {
    const a = added(c);
    return `<button type="button" class="pcard" data-add="${esc(c.id || c.name)}" aria-label="Add ${esc(c.name)}, ${esc(c.dims || c.kind)}">
      <div class="th">${c.id ? `<img src="/palomas/thumbs/${esc(c.id)}.jpg" alt="" loading="lazy" onerror="this.replaceWith(document.createTextNode('◇'))">` : '◇'}</div>
      <div class="pt"><b>${esc(c.name)}</b><span>${esc(c.kind)}${c.dims ? ' · ' + esc(c.dims) : ''}</span></div>${a ? `<i class="added">× ${a.qty}</i>` : ''}</button>`;
  }).join('') : `<div class="none">No match. Use “Add a custom item” below.</div>`;
  $('#catalogNote').textContent = `${CFG.catalog.length} pieces from palomascarmel.com. Don't see it? Add a custom item.`;
}
function addFromCatalog(key) {
  const c = CFG.catalog.find((x) => (x.id || x.name) === key); if (!c) return;
  S.undo = null;
  const ex = S.items.find((i) => i.catalogId === key);
  if (ex) ex.qty = Math.min(99, ex.qty + 1);
  else S.items.push({ uid: uid++, name: c.name, kind: c.kind, qty: 1, catalogId: key, thumb: c.id || '', dims: c.dims, w: '', h: '' });
  itemsChanged(true);
}
const VALUE_PROTECTION_LINE = "Declared Value Protection: 1% of this piece's declared value";
// Panels that travel and hang separately are one artwork: the customer gives its value once and each panel carries an even share (never the whole value times the count).
const panelTotal = (i) => !!(i && i.custom && i.multiCheck && i.multiCheck.kind === 'panels' && i.multiCheck.choice === 'split' && (i.qty || 1) > 1);
const syncPanelValue = (i) => { if (!panelTotal(i)) return; const t = num(i.valueTotal); i.value = t > 0 ? String(Math.round((t / i.qty) * 100) / 100) : ''; };
const panelHint = (i) => `Enter the value of the whole artwork once. We divide it across the ${i.qty} panels${num(i.value) > 0 ? ` ($${Math.round(num(i.value) * 100) / 100} each)` : ''}. ${VALUE_PROTECTION_LINE}`;
const valueHint = (it) => (num((it && it.value) || 0) > 50000 ? 'The value of this one piece.' : VALUE_PROTECTION_LINE);
function renderItems() {
  const box = $('#items');
  $('#itemCount').textContent = S.items.length ? `(${S.items.reduce((s, i) => s + i.qty, 0)})` : '';
  const undoBar = S.undo ? `<div class="undo" role="status"><span>Removed “${esc(S.undo.item.name)}”.</span> <button type="button" class="undo-btn" data-undo="1">Undo</button></div>` : '';
  if (!S.items.length) { box.innerHTML = `${undoBar}<p class="empty">Nothing added yet. Tap a piece above.</p>`; return; }
  box.innerHTML = undoBar + S.items.map((i) => {
    return `<div class="irow" data-uid="${i.uid}">
      <div class="th">${i.thumb ? `<img src="/palomas/thumbs/${esc(i.thumb)}.jpg" alt="" onerror="this.replaceWith(document.createTextNode('◇'))">` : '◇'}</div>
      <div><div class="nm">${esc(i.name)}</div><div class="ty">${esc(i.kind)}${i.dims ? ' · ' + esc(i.dims) : ''}${i.custom ? ' · custom' : ''}</div>
        <div class="ctl">
          <div><span class="lbl">Qty</span><div class="qty"><button type="button" data-q="-1" aria-label="Fewer">−</button><input data-f="qty" value="${i.qty}" inputmode="numeric" aria-label="Quantity"><button type="button" data-q="1" aria-label="More">+</button></div></div>
        </div>
        ${i.custom ? `<div class="cspec">${[i.w && i.d && i.h ? `<b>${esc(i.w)} × ${esc(i.d)} × ${esc(i.h)} in</b>` : '', i.weightUnsure ? 'weight not sure' : i.weight ? `<b>~${esc(i.weight)} lb</b>` : '', (i.photos || []).length ? `${i.photos.length} photo${i.photos.length > 1 ? 's' : ''}` : i.photoLater ? 'photo to follow' : ''].filter(Boolean).join(' · ')}</div>` : ''}
        ${isMirror(i.kind) && !i.custom ? `<div class="dims">Face size, optional: <input data-f="w" value="${esc(i.w)}" inputmode="numeric" placeholder="W"> × <input data-f="h" value="${esc(i.h)}" inputmode="numeric" placeholder="H"> in</div>` : ''}
        ${panelTotal(i) ? `<div class="dims">Declared value of the whole artwork $ <input data-f="valueTotal" value="${esc(i.valueTotal || '')}" inputmode="decimal" placeholder="e.g. 3000" aria-label="Declared value of the whole artwork, all ${i.qty} panels, for ${esc(i.name)}"></div>
        <p class="info-note" data-valhint>${esc(panelHint(i))}</p>`
        : `<div class="dims">Declared value $ <input data-f="value" value="${esc(i.value || '')}" inputmode="decimal" placeholder="e.g. 2500" aria-label="Declared value for ${esc(i.name)}"></div>
        <p class="info-note" data-valhint>${esc(valueHint(i))}</p>`}
        ${i.custom && i.weightUnsure ? `<p class="mini">Price may be adjusted once the actual weight is confirmed; we’ll get your approval before charging any additional fees.</p>` : ''}
        ${isMirror(i.kind) ? `<p class="mini">Mirrors and works on panel are often heavier than they look.</p>` : ''}
        <div class="rmrow"><button type="button" class="rm" data-rm="1" aria-label="Remove ${esc(i.name)}"><span aria-hidden="true">✕</span> Remove</button></div>
      </div></div>`;
  }).join('') + `<div data-multiholds>${itemsStepHolds()}</div>`;
}
// Round 3d: the hold cards live in the Items step; on Review & pay the same cards are drawn above the button, so the (hidden) Items copy is left empty there. Two copies of one card would answer to the same buttons.
const onReviewStep = () => { try { return visibleSteps()[stepI] === 'review'; } catch (_) { return false; } };
const itemsStepHolds = () => (onReviewStep() ? '' : multiHoldHtml());
const reviewStepHolds = () => (onReviewStep() ? multiHoldHtml() : '');
const refreshHolds = () => { try { const h = document.querySelector('#items [data-multiholds]'); if (h) h.innerHTML = itemsStepHolds(); const r = document.querySelector('[data-sumholds]'); if (r) r.innerHTML = reviewStepHolds(); } catch (_) { /* ignore */ } };
function itemsChanged(rerenderRows) {
  if (rerenderRows) renderItems();
  renderCatalog();
  tidyAccessIfSkipped();
  scheduleQuote(); scheduleAvail();
}

/* ---------- pricing + summary ---------- */
function scheduleQuote() { clearTimeout(qTimer); if (S.items.length && !S.quoteBusy) { S.quoteBusy = true; renderSummary(); } else S.quoteBusy = S.items.length ? true : false; qTimer = setTimeout(runQuote, 180); }
async function runQuote() {
  const tok = ++quoteTok;
  if (!S.items.length) { S.quote = null; S.quoteBusy = false; renderSummary(); return; }
  const { ok, j } = await api('/api/palomas/quote', payload());
  if (tok !== quoteTok) return;
  S.quote = ok ? j : null; S.quoteBusy = false; renderSummary(); renderDatesVisibility(); syncStairsQ(); if (visibleSteps()[stepI] === 'review') renderReview();
}
function problems() {
  const out = [];
  const add = (msg, sel, ask) => out.push({ msg, sel, ask: ask || `Please fill in: ${msg}.` });
  const q = S.quote || {};
  if (!S.placedBy) add('Choose who is placing the order', '#placedBy', 'Please choose who is placing the order.');
  else if (S.placedBy === 'Other' && !S.placedOther.trim()) add('Type the name of who is placing the order', '#placedOther', 'Please type your name.');
  if (!S.items.length) add('Add at least one item', '#sec-items', 'Please add at least one item.');
  S.items.forEach((i) => { if (!(num(i.value) > 0)) add('Declared value for ' + (i.name || 'item'), `[data-uid="${i.uid}"] [data-f="value"]`, 'Please enter a declared value.'); });
  const d = delivery();
  if (!d.name) add('Client name', '#dName', 'Please enter the client’s name.');
  if (d.phone.replace(/\D/g, '').length < 7) add('Client phone', '#dPhone', 'Please enter the client’s phone number.');
  else if (fakePhoneNow() && !d.phoneConfirmed) add('Client phone: please check it', '#dPhone', 'Please check the client’s phone number, or tick “This is the client’s real number” below.');
  { const em = (window.CADValidate && CADValidate.emailProblem) ? CADValidate.emailProblem(d.email) : (!/\S+@\S+\.\S+/.test(d.email) ? 'Please enter a valid email address.' : null); if (em) add('Client email', '#dEmail', em); }
  const c2 = d.client2;
  if (c2) {
    if (!c2.name) add('Second client name', '#c2Name', 'Please enter the second client’s name.');
    if (!c2.phone && !c2.email) add('Second client phone or email', '#c2Phone', 'Please add a phone or email for the second client.');
    else if (c2.phone && c2.phone.replace(/\D/g, '').length < 7) add('Second client phone', '#c2Phone', 'Please enter a full phone number.');
    else if (c2.email && !/\S+@\S+\.\S+/.test(c2.email)) add('Second client email', '#c2Email', 'Please enter a valid email address.');
  }
  if (!d.street) add('Delivery street address', '#dStreet', 'Please enter the street address.');
  if (!d.city) add('City', '#dCity', 'Please enter the city.');
  if (!/^\d{5}(-\d{4})?$/.test(d.zip)) add('ZIP code', '#dZip', 'Please enter a 5-digit ZIP code.');
  if (window.CADZones && d.city && d.zip) { const c = CADZones.routeConflict({ city: d.city, state: d.state || 'CA', zip: d.zip }, 'delivery'); if (c) add('City and ZIP', '#dZip', c.message); }
  if (needsDeliveryAccess()) {
    const a = access();
    if (needsPathAccess() && !a.mode) add('How we get in at delivery', '#aMode', 'Please tell us how we get in.');
    if (a.mode === 'stairs' && !a.flights) add('Flights of stairs', '#aFlights', 'Please choose how many flights of stairs.');
    if (a.mode === 'stairs' && a.flights === '4plus' && !(parseInt(a.flightsCount, 10) >= 4)) add('How many flights (4 or more)', '#aFlightsN', 'Please enter the number of flights (4 or more).');
    if (a.mode === 'stairs' && a.flights && needsDoorwayAccess()) { if (!a.shape) add('Are the stairs straight or do they turn', '#aShape', 'Please tell us if the stairs are straight or turn.'); if (!a.tight) add('Any tight turns or narrow doorways', '#aTight', 'Please tell us about tight turns or narrow doorways.'); }
    if (a.mode === 'elevator' && !a.floor) add('Elevator floor', '#aFloor', 'Please enter the floor.');
    if (a.mode === 'elevator' && !a.elevatorType) add('Which elevator (freight or passenger)', '#aElevType', 'Please choose which elevator.');
    if (a.mode === 'elevator' && !a.elevSteps) add('Any steps before or after the elevator', '#aElevSteps', 'Please tell us if there are steps before or after the elevator.');
    if (a.mode === 'elevator' && a.elevSteps === 'yes' && !(parseInt(a.elevStepsN, 10) >= 1)) add('How many steps', '#aElevStepsN', 'Please enter how many steps.');
  }
  if (!q.special && !outOfState() && /^\d{5}/.test(d.zip)) {
    if (S.customDate) {
      if (!String(S.customDateNote || '').trim()) add('Which dates would work', '#customDateNote', 'Please tell us which dates would work.');
      else if (customNoteProblem()) add('Which dates would work', '#customDateNote', customNoteProblem());
    } else {
      const puErr = S.dedicatedPickup ? dedDateProblem(S.pickupDate, 'pickup') : '';
      const deErr = S.dedicatedDelivery ? dedDateProblem(S.deliveryDate, 'delivery') : '';
      if (S.dedicatedPickup && !S.pickupDate) add('Dedicated pickup date', '#ded-pu-date', 'Please pick a pickup date for the dedicated trip.');
      else if (puErr) add(puErr, '#ded-pu-date', puErr);
      else if (!S.dedicatedPickup && !S.pickupDate) add('Pickup day', '#sec-dates', 'Please pick a pickup day.');
      if (S.dedicatedDelivery && !S.deliveryDate) add('Dedicated delivery date', '#ded-de-date', 'Please pick a delivery date for the dedicated trip.');
      else if (deErr) add(deErr, '#ded-de-date', deErr);
      else if (!S.dedicatedDelivery && !S.deliveryDate) add('Delivery day', '#sec-dates', 'Please pick a delivery day.');
      if (S.pickupDate && S.deliveryDate && S.deliveryDate < S.pickupDate) add('Delivery on or after pickup', '#sec-dates', 'Please pick a delivery day on or after the pickup day.');
    }
  }
  return out;
}

/* Staff code prompt: shared by the two unlabeled chevrons. Neutral on purpose (no wording about what it unlocks). */
const CHEV_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const pinHtml = (which) => (S.pinFor === which ? `<form class="pin" id="pinForm" data-for="${which}" autocomplete="off"><input type="password" id="pinInput" name="code" placeholder="Code" aria-label="Code" autocomplete="off" value="${esc(S.pinVal)}"><button type="submit" aria-label="Enter">→</button></form>` : '');
function openChevron(which) {
  // which: 'staffOpen' (courtesy) or 'payOpen' (second payer option)
  if (S.unlocked) { S[which] = !S[which]; S.pinFor = ''; renderSummary(); const c = $('#' + (which === 'staffOpen' ? 'more' : 'payMore')); if (c) c.focus({ preventScroll: true }); return; }
  S.pinFor = S.pinFor === which ? '' : which; S.pinVal = ''; renderSummary();
  const i = $('#pinInput'); if (i) i.focus({ preventScroll: true });
}
async function submitPin(e) {
  e.preventDefault();
  const which = S.pinFor, code = $('#pinInput').value;
  const { j } = await api('/api/palomas/unlock', { code });
  if (j && j.ok) { S.unlocked = true; S.pin = code; S[which] = true; S.pinFor = ''; S.pinVal = ''; renderSummary(); return; }
  S.pinVal = ''; renderSummary(); const i = $('#pinInput'); if (i) { i.classList.add('bad'); i.focus({ preventScroll: true }); }
}
/* Staff / employee discount code: a visible, labeled field in the order summary (before payment). A valid code applies the Manager's courtesy
   (an extra 15% off what is left, see lib/palomas.js applyExtras); the checkbox lets staff switch it off again. The server re-checks the code on every
   quote and order, so nothing here is trusted. */
function staffBlock(q) {
  const pct = q.rules.courtesyPct;
  if (S.unlocked) {
    return `<div class="staffcode ok" id="staffBox"><div class="sc-h">Staff / employee discount code</div>
      <p class="sc-ok" role="status">✓ Code accepted. Manager's courtesy (−${pct}%) ${S.courtesy ? 'is applied' : 'is available'}.</p>
      <label class="mc"><input type="checkbox" id="mc" ${S.courtesy ? 'checked' : ''}><span>Manager's courtesy (−${pct}%)</span></label>
      <button type="button" class="linkbtn" id="staffClear">Remove code</button></div>`;
  }
  return `<form class="staffcode" id="staffForm" autocomplete="off" novalidate><label class="sc-h" for="staffCode">Staff / employee discount code</label>
    <div class="sc-row"><input type="password" id="staffCode" name="staffcode" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Enter code" value="${esc(S.staffVal)}" ${S.staffMsg ? 'class="bad" aria-invalid="true"' : ''}>
    <button type="submit" class="btn primary sc-apply" id="staffApply">Apply</button></div>
    <p class="mini sc-msg" role="status">${esc(S.staffMsg)}</p></form>`;
}
async function submitStaff(e) {
  e.preventDefault();
  const code = ($('#staffCode') || {}).value || '';
  S.staffVal = code;
  if (!code.trim()) { S.staffMsg = 'Please enter the code.'; renderSummary(); const i = $('#staffCode'); if (i) i.focus({ preventScroll: true }); return; }
  const { ok, j } = await api('/api/palomas/unlock', { code });
  if (ok && j && j.ok) { S.unlocked = true; S.pin = code; S.courtesy = true; S.staffMsg = ''; S.staffVal = ''; renderSummary(); runQuote(); return; }
  S.staffMsg = ok ? 'That code isn’t valid. Please check it and try again.' : 'Too many tries. Please wait a minute and try again.';
  renderSummary(); const i = $('#staffCode'); if (i) i.focus({ preventScroll: true });
}
function clearStaff() {
  S.unlocked = false; S.pin = ''; S.courtesy = false; S.staffOpen = false; S.payOpen = false; S.pinFor = ''; S.staffMsg = ''; S.staffVal = '';
  S.payLaterOpen = false; S.payLaterMethod = ''; S.payLaterTried = false;
  if (S.payer === 'palomas') S.payer = 'client';
  renderSummary(); runQuote();
}
const payerInfo = () => (S.payer === 'palomas' ? { name: "Paloma's Home Furnishings", email: CFG.pay.partnerEmail } : { name: delivery().name, email: delivery().email });
function payerLineHtml() { const p = payerInfo(); return p.name || p.email ? `Payer: <b>${esc(p.name || '—')}</b>${p.email ? ' · ' + esc(p.email) : ''}` : 'Payer: fill in the client name and email above.'; }
const isHeavyReview = () => !!(S.quote && S.quote.special && S.quote.review === 'heavy');
const isQuoteRequest = () => !!(multiHold() || isHeavyReview() || outOfState() || (S.quote && S.quote.special) || S.customDate || S.quoteOnly || (S.avail && (S.avail.requestQuote || S.avail.unverified || S.avail.calendarUnavailable || S.avail.quote)));
function shippingButton() {
  const custom = !!S.customDate;
  const label = S.submitting ? 'Sending…' : isHeavyReview() ? 'Send for team review' : custom ? 'Send date request' : (outOfState() || (S.quote && S.quote.shipping)) ? 'Request shipping quote' : 'Send quote request';
  const bill = custom ? 'We’ll confirm the date with you before anything is charged.' : 'Nothing is charged until approved.';
  return `<button type="button" class="btn primary wide" id="place" ${S.submitting ? 'disabled' : ''}>${label}</button><p class="billing">${bill}</p>`;
}
function payBlock(q) {
  const pay = q.payment || {}; const deposit = pay.paymentPlan === 'deposit';
  const mock = !CFG.pay.stripe && CFG.pay.testMode, offline = !CFG.pay.stripe && !CFG.pay.testMode;
  let h = `<div class="payer" role="radiogroup" aria-label="Who is paying">
    <label class="prow ${S.payer === 'client' ? 'on' : ''}"><input type="radio" name="payer" value="client" ${S.payer === 'client' ? 'checked' : ''}><span><b>Client pays now</b><small>Card payment at checkout</small></span></label>
    ${S.payOpen ? `<label class="prow ${S.payer === 'palomas' ? 'on' : ''}"><input type="radio" name="payer" value="palomas" ${S.payer === 'palomas' ? 'checked' : ''}><span><b>Paloma's Pay</b><small>Same card checkout, billed to Paloma's</small></span></label>` : ''}
  </div>
  <div class="paymore"><button type="button" class="chev ${S.payOpen ? 'open' : ''}" id="payMore" aria-label="More (checkout)" aria-expanded="${S.payOpen ? 'true' : 'false'}">${CHEV_SVG}</button></div>${pinHtml('payOpen')}
  <p class="mini payerline" id="payerLine">${payerLineHtml()}</p>`;
  h += deposit
    ? `<div class="sl big rule due"><span>Due today<small>${esc(pay.paymentSummary || '')}</small></span><span class="a">${usd(pay.dueNow)}</span></div>`
    : `<div class="sl big rule due"><span>Due today<small>${esc(q.accessReview ? 'Estimated, before access check' : (pay.paymentSummary || 'Covers the delivery as quoted'))}</small></span><span class="a">${usd(pay.dueNow || q.total)}</span></div>`;
  if (q.accessReview) h += `<p class="mini access-note" data-access-review>${esc(q.accessFeeNote)}</p>`;
  if (mock) {
    h += `<div class="cardbox"><div class="wallets"><button type="button" class="btn ghost wal" data-wallet="apple_pay" ${S.quoteBusy ? 'disabled' : ''}>Apple Pay</button><button type="button" class="btn ghost wal" data-wallet="google_pay" ${S.quoteBusy ? 'disabled' : ''}>Google Pay</button></div>
      <div class="or">or pay by card <em>test mode, no real charge</em></div>
      <label class="field"><span class="lbl">Card number</span><input id="cardNum" type="text" inputmode="numeric" autocomplete="cc-number" maxlength="23" value="${esc(S.card)}" placeholder="4242 4242 4242 4242"></label>
      <div class="two"><label class="field"><span class="lbl">Expiry</span><input id="cardExp" type="text" inputmode="numeric" autocomplete="cc-exp" maxlength="7" value="${esc(S.exp)}" placeholder="MM / YY"></label>
      <label class="field"><span class="lbl">CVC</span><input id="cardCvc" type="text" inputmode="numeric" autocomplete="cc-csc" maxlength="4" value="${esc(S.cvc)}" placeholder="123"></label></div></div>`;
  } else if (!offline) h += `<p class="mini" style="margin:8px 0">You'll finish on our secure Stripe checkout page: card, Apple Pay, Google Pay, Link and more.</p>`;
  else h += `<p class="mini" style="margin:8px 0">Online payment isn't available right now. Please reach us through our <a href="https://californiaartdelivery.com/pages/contact">Contact Us page</a> at californiaartdelivery.com/pages/contact.</p>`;
  if (S.payError) h += `<div class="errs" role="alert"><b>Payment didn't go through.</b>${esc(S.payError)}</div>`;
  h += `<button type="button" class="btn primary wide" id="place" ${S.submitting || offline || S.quoteBusy ? 'disabled' : ''}>${S.submitting ? 'Processing…' : S.quoteBusy ? 'Updating estimate…' : STAFF.valid ? 'Book test (nothing charged)' : 'Pay &amp; lock in delivery'}</button>`;
  h += payLaterBlock();
  return h;
}
/* Pay-later backup (Chad t2265u/t2266u): only after a valid staff code, client payer only. A quiet text link, collapsed by default;
   paying now stays the big primary button above. The server re-checks the code, the payer and the method. */
const PAY_LATER_OPTS = [['card', 'Card'], ['cash', 'Cash'], ['check', 'Check']];
function payLaterBlock() {
  // One quiet exception link (Chad, Nov 30): it holds the payment-link option (client payer, same rule as before) and, with a valid staff
  // code, the pay-later choice. Without the code only the payment link is inside.
  if (S.payer !== 'client') return '';
  const later = S.unlocked;
  const st = S.payLaterMethod ? 'need-ok' : S.payLaterTried ? 'bad' : 'req-glow';
  return `<div class="paylater"><p class="linkrow"><button type="button" class="linkbtn" id="payLaterToggle" aria-expanded="${S.payLaterOpen ? 'true' : 'false'}" aria-controls="payLaterPanel" ${S.submitting ? 'disabled' : ''}>Client can't pay today?</button></p>
    ${S.payLaterOpen ? `<div class="pl-panel" id="payLaterPanel">
      ${later ? `<p class="mini pl-why">Paying now secures your client's delivery. If they truly can't, we'll book it now and our team will contact the client to finalize the booking.</p>` : ''}
      <p class="pl-linkrow"><button type="button" class="linkbtn pl-sendlink" id="sendLink" ${S.submitting ? 'disabled' : ''}>Email the client a secure payment link instead</button></p>
      <p class="mini linknote pl-linknote">We email the client a link. The delivery isn't scheduled until it's paid.</p>
      ${later ? `<fieldset class="pl-methods ${st}" ${S.payLaterTried && !S.payLaterMethod ? 'aria-invalid="true"' : ''}><legend>Select how the client prefers to pay:</legend>
        <div class="pl-opts">${PAY_LATER_OPTS.map(([v, l]) => `<label class="pl-opt ${S.payLaterMethod === v ? 'on' : ''}"><input type="radio" name="payLaterMethod" value="${v}" ${S.payLaterMethod === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
        ${S.payLaterTried && !S.payLaterMethod ? '<p class="mini pl-err" role="alert">Select how the client prefers to pay.</p>' : ''}
      </fieldset>
      <button type="button" class="btn ghost pl-book" id="payLaterBtn" ${S.submitting || S.quoteBusy ? 'disabled' : ''}>Book now, client pays later</button>
      <p class="mini pl-help">Our team will call the client to arrange payment.</p>` : ''}
    </div>` : ''}</div>`;
}
function renderSummary() {
  const box = $('#sumBody'); const q = S.quote;
  const barTotal = $('#barTotal');
  if (!S.items.length || !q || q.empty) {
    box.innerHTML = `<p class="empty">Add an item to see pricing.</p>`;
    $('#barTot').hidden = true; return;
  }
  let html = '';
  if (q.special) {
    html = isHeavyReview()
      ? `<div class="special"><b>A piece over 500 lb needs a quick team review.</b><br>${esc(q.quoteNote || 'Our team will email your quote. Nothing is charged until you authorize payment.')}</div>`
      : (outOfState() || q.shipping)
        ? `<div class="special"><b>${esc((window.CADCopy && window.CADCopy.OUT_OF_STATE_NOTE) || 'Pickups and deliveries outside California are custom quoted as Shipping. Within California we always provide white glove delivery. Our shipping team prices your job and emails you a quote; nothing is charged until you authorize payment.')}</b></div>`
        : `<div class="special"><b>${esc(q.quoteNote || ((window.CADCopy && window.CADCopy.UNKNOWN_KIND_NOTE) || 'We don’t have a set price for this item type yet, so it needs a custom quote. Nothing is charged until you authorize payment.'))}</b></div>`;
    barTotal.textContent = 'Quote';
  } else {
    const extras = q.volumeOff > 0 || q.courtesyOff > 0;
    const showAmt = (l, n) => usd(n);
    const each = (l) => (l.qty > 1 ? ` · ${Math.round(l.after * 100) % l.qty === 0 ? '' : 'about '}${usd(l.each)} each` : '');
    html += q.lines.map((l) => `<div class="li"><div class="li-l">${esc(l.label)}</div>
      <div class="li-p">${l.standard != null && l.standard !== l.amount ? `<s>${usd(l.standard)}</s> ` : ''}<b>${showAmt(l, l.amount)}</b>${l.standard != null && l.standard !== l.amount ? '<small> partnership price</small>' : ''}</div>
      ${extras ? `<div class="li-all"><span>After all discounts${esc(each(l))}</span><b>${showAmt(l, l.after)}</b></div>` : ''}</div>`).join('');
    html += `<div class="sl partner"><span>Paloma's Home Furnishings partnership pricing<small>${q.standard !== q.partner ? '25% off standard pickup, delivery and placement. ' : ''}Stairs or tight access may add to the total.</small></span><span class="a">${q.standard !== q.partner ? `<s>${usd(q.standard)}</s>` : ''}${usd(q.partner)}</span></div>`;
    if (q.volumeEligible) html += `<div class="sl disc"><span>Additional ${q.rules.volumePct}% off (delivery orders of $${q.rules.volumeThreshold.toLocaleString('en-US')}+ after partnership pricing)</span><span class="a">−${usd(q.volumeOff)}</span></div>`;
    html += `<div class="sum-note">${q.volumeEligible ? '✓ ' : ''}Delivery orders of $${q.rules.volumeThreshold.toLocaleString('en-US')} or more (after partnership pricing) get an additional ${q.rules.volumePct}% off the whole delivery price.</div>`;
    if (q.courtesy) html += `<div class="sl disc"><span>Manager's courtesy</span><span class="a">−${usd(q.courtesyOff)}</span></div>`;
    if (S.installUpsell !== 'ask') html += `<div class="sl big rule"><span>${esc(q.totalLabel || 'Total')}</span><span class="a">${q.standard !== q.partner ? `<s>${usd(q.standard)}</s>` : ''}${usd(q.total)}</span></div>`;
    html += staffBlock(q);
    if (q.notes && q.notes.length) html += q.notes.filter((n) => !/access/i.test(n)).map((n) => `<p class="mini">${esc(n)}</p>`).join('');
    barTotal.textContent = S.quoteBusy ? 'Updating…' : isQuoteRequest() ? usd(0) : usd(q.total); // a quote request charges nothing now: the bar says $0 due now, not the estimate
  }
  { const bl = $('#barTot .bar-l'); if (bl) bl.textContent = !q.special && isQuoteRequest() ? 'Due now' : 'Total'; }
  $('#barTot').hidden = false;
  const errs = S.showErrors ? problems() : [];
  if (errs.length) html += `<div class="errs" role="alert"><b>Still needed:</b>${errs.map((e) => esc(e.msg)).join(' · ')}</div>`;
  if (q.includesDedicated && !S.customDate) html += `<p class="mini">Includes a dedicated trip.</p>`;
  if (S.installUpsell !== 'ask') html += isQuoteRequest() ? `<div data-sumholds>${reviewStepHolds()}</div>` + shippingButton() : payBlock(q);
  box.innerHTML = html;
}

/* ---------- access + weight gates (parity with the main flow) ---------- */
function localNeedsPath(it) {
  const kind = String((it && it.kind) || '');
  if (/sofa|loveseat|sectional|bed|dresser|armoire|wardrobe|cabinet|credenza|sideboard|buffet|bookcase|dining table|piano|desk|hutch|chest|recliner/i.test(kind)) return true;
  if (/^(large|heavy|xl)$/i.test(String((it && it.size) || ''))) return true;
  const dim = Math.max(num(it && it.w), num(it && it.h), num(it && it.d), ...((String((it && it.dims) || '').match(/\d+(?:\.\d+)?/g) || []).map(Number)));
  if (kind === 'Mirror') return Math.max(num(it && it.w), num(it && it.h)) >= 60 || num(it && it.weight) > 150;
  if (dim > 72) return true;
  if (num(it && it.weight) >= 100 && /sculpt|statue|bust|urn/i.test(kind)) return true;
  return false;
}
function localNeedsDoorway(it) {
  const kind = String((it && it.kind) || '');
  if (/sofa|loveseat|sectional|dining table/i.test(kind)) return true;
  const dim = Math.max(num(it && it.w), num(it && it.h), num(it && it.d), ...((String((it && it.dims) || '').match(/\d+(?:\.\d+)?/g) || []).map(Number)));
  return dim >= 96;
}
function needsPathAccess() {
  if (S.quote && !S.quote.special && typeof S.quote.needsPathAccess === 'boolean') return S.quote.needsPathAccess;
  return (S.items || []).some(localNeedsPath);
}
function needsDoorwayAccess() {
  if (S.quote && !S.quote.special && typeof S.quote.needsDoorwayAccess === 'boolean') return S.quote.needsDoorwayAccess;
  return (S.items || []).some(localNeedsDoorway);
}
function needsDeliveryAccess() { return needsPathAccess() || needsDoorwayAccess(); }
function tidyAccessIfSkipped() {
  if (needsDeliveryAccess()) return;
  ['aMode', 'aFlights', 'aFlightsN', 'aFloor', 'aElevType', 'aElevSteps', 'aElevStepsN', 'aShape', 'aTight'].forEach((id) => { const el = $('#' + id); if (el) { el.value = ''; el.classList.remove('bad'); } });
  const res = $('#aElevRes'); if (res) res.checked = false;
}
function asksWeightDraft() {
  const kind = ($('#cKind') && $('#cKind').value) || '';
  if (!/^(painting|photograph|print|drawing|canvas|poster|wall art)/i.test(kind)) return true;
  const max = Math.max(num($('#cL') && $('#cL').value), num($('#cW') && $('#cW').value), num($('#cH') && $('#cH').value));
  return max > 72;
}
function syncCustomWeight() {
  const row = $('#cWtRow'); if (!row) return;
  const ask = asksWeightDraft();
  row.hidden = !ask;
  if (!ask) { $('#cWt').value = ''; $('#cWtUnsure').checked = false; $('#cWt').disabled = false; }
}

/* ---------- dates (split-screen + dedicated boxes, parity with main 483cf68) ---------- */
const dedOn = (side) => !!(side === 'pickup' ? S.dedicatedPickup : S.dedicatedDelivery);
function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}
function dedMin(side) {
  const R = (CFG && CFG.dedicated) || {};
  const floor = R.min || '';
  if (side === 'delivery' && S.pickupDate && S.pickupDate > floor) return S.pickupDate;
  return floor;
}
function dedDateProblem(iso, side) {
  const R = (CFG && CFG.dedicated) || {};
  if (!iso) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return 'Please pick a date.';
  const min = dedMin(side);
  if (min && iso < min) return side === 'delivery' && S.pickupDate && min === S.pickupDate ? 'Please pick a delivery date on or after your pickup date.' : `Please pick ${shortDate(min)} or later.`;
  if (R.max && iso > R.max) return `Please pick ${shortDate(R.max)} or earlier.`;
  if (!R.allowSundays && new Date(iso + 'T12:00:00Z').getUTCDay() === 0) return 'Please pick a day other than Sunday.';
  if ((R.blocked || []).includes(iso)) return 'We’re closed that day. Please pick another date.';
  const full = (S.dedicatedBlocked && S.dedicatedBlocked[side === 'pickup' ? 'pickup' : 'delivery']) || [];
  const why = (S.dedicatedWhy && S.dedicatedWhy[side === 'pickup' ? 'pickup' : 'delivery']) || {};
  if (why[iso]) return `${why[iso]} Please pick one of the dates listed below, or request a custom date.`;
  if (full.includes(iso)) return 'That date is fully booked. Please pick another date, or request a custom date below.';
  return '';
}
// Dates the team is near this address (Chad t2122u): one tap fills the date field.
function dedNearHtml(side, head) {
  const all = S.dedicatedNear && S.dedicatedNear[side === 'pickup' ? 'pickup' : 'delivery'];
  if (!all) return '';
  const min = dedMin(side), near = all.filter((x) => !min || x.date >= min);
  if (!near.length) return '<p class="mini ded-near">Our team’s schedule near you isn’t set yet. Request a custom date below and we’ll schedule it.</p>';
  return `<p class="mini ded-near">${head || 'Dates our team is near you'}: ${near.map((x) => `<button type="button" class="linkbtn" data-dedpick="${side}" data-iso="${esc(x.date)}">${esc(x.label)}</button>`).join(' · ')}</p>`;
}
const MONS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
function customNoteDates(note) {
  const txt = String(note || ''), out = [], now = new Date(), y0 = now.getFullYear();
  const today = `${y0}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const mk = (y, m, d) => { if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null; let yy = y || y0, iso = `${yy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; if (!y && iso < today) iso = `${yy + 1}-${iso.slice(5)}`; return iso; };
  const push = (iso, idx) => { if (iso && !out.some((x) => x.iso === iso)) out.push({ iso, week: /week of\s*$/i.test(txt.slice(Math.max(0, idx - 12), idx)) }); };
  let m;
  const a = /\b(20\d\d)-(\d\d)-(\d\d)\b/g; while ((m = a.exec(txt))) push(mk(+m[1], +m[2], +m[3]), m.index);
  const b = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g; while ((m = b.exec(txt))) push(mk(m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 0, +m[1], +m[2]), m.index);
  const c = /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d\d))?\b/gi; while ((m = c.exec(txt))) push(mk(m[3] ? +m[3] : 0, MONS[m[1].toLowerCase()], +m[2]), m.index);
  return out;
}
function customNoteProblem() {
  const ds = customNoteDates(S.customDateNote);
  if (!ds.length) return '';
  const sides = ['pickup', 'delivery'].filter((sd) => dedOn(sd));
  const use = sides.length ? sides : ['pickup', 'delivery'];
  const maps = use.map((sd) => S.dedicatedWhy && S.dedicatedWhy[sd]).filter(Boolean);
  for (const d of ds) {
    if (d.week || !maps.length || maps.some((mp) => !mp[d.iso])) continue;
    const near = [...new Set(use.flatMap((sd) => ((S.dedicatedNear && S.dedicatedNear[sd]) || []).map((x) => x.label)))].slice(0, 6);
    return `${maps.map((mp) => mp[d.iso]).find(Boolean)} ${near.length ? `Dates our team is near you: ${near.join(' · ')}.` : 'Please name a later date and we’ll schedule it.'}`;
  }
  return '';
}
const lastDedSide = () => (dedOn('delivery') ? 'delivery' : 'pickup');
const customDateBlock = (side) => `<div class="ded-custom">
    <label class="chk"><input type="checkbox" data-customdate="1" ${S.customDate ? 'checked' : ''}> Request a custom date</label>
    ${S.customDate && side === lastDedSide() ? `<label class="field"><span class="lbl">Which dates would work?</span><textarea id="customDateNote" rows="3" maxlength="500" placeholder="For example: any weekday the week of Dec 14">${esc(S.customDateNote)}</textarea><p class="mini">We’ll schedule it and confirm the date with you before anything is charged.</p></label>
      ${customNoteProblem() ? `<p class="mini ded-err" role="alert">${esc(customNoteProblem())}</p>` : ''}
      ${['pickup', 'delivery'].filter((sd) => dedOn(sd)).map((sd) => dedNearHtml(sd, dedOn('pickup') && dedOn('delivery') ? `${sd === 'pickup' ? 'Pickup' : 'Delivery'}: dates our team is near` : '')).join('')}` : ''}
  </div>`;
function dedBox(side) {
  const on = dedOn(side), R = (CFG && CFG.dedicated) || {};
  const v = side === 'pickup' ? S.pickupDate : S.deliveryDate;
  const prob = on && v && !S.customDate ? dedDateProblem(v, side) : '';
  const id = side === 'pickup' ? 'ded-pu-date' : 'ded-de-date';
  const lab = side === 'pickup' ? 'Pickup' : 'Delivery';
  return `<div class="ded-box${on ? ' on' : ''} in-col" data-ded="${side}">
    <p class="ded-q">None of these dates work for you?</p>
    <label class="ded-toggle"><span class="ded-lab">Select a dedicated trip</span><span class="sw"><input type="checkbox" data-dedtoggle="${side}" ${on ? 'checked' : ''} aria-label="Select a dedicated trip for the ${lab.toLowerCase()}"><i></i></span></label>
    <p class="ded-help">A van and crew just for your job. Dedicated trips run on days our team is already serving this area, so not every date is available.</p>
    ${on && !S.customDate ? `<div class="ded-date"><label class="field"><span class="lbl">${lab} date</span><input id="${id}" type="date" data-deddate="${side}" min="${esc(dedMin(side))}" max="${esc(R.max || '')}" value="${esc(v || '')}"></label>
      ${prob ? `<p class="mini ded-err" role="alert">${esc(prob)}</p>` : ''}${dedNearHtml(side)}</div>` : ''}
    ${on ? customDateBlock(side) : ''}
  </div>`;
}
function renderDatesVisibility() {
  const d = delivery();
  const el = $('#datesSub'); if (!el) return;
  el.textContent = isHeavyReview() ? 'This order goes to our team for review first, so no days are needed yet. We will email the quote.' : outOfState() || (S.quote && S.quote.shipping)
    ? ((window.CADCopy && window.CADCopy.OUT_OF_STATE_NOTE) || 'Pickups and deliveries outside California are custom quoted as Shipping. Within California we always provide white glove delivery. Our shipping team prices your job and emails you a quote; nothing is charged until you authorize payment.')
    : (S.avail && (S.avail.unverified || S.avail.requestQuote))
    ? (S.avail.error || 'We couldn’t fully verify this address. Pick preferred route days and send a quote request — nothing is charged until approved.')
    : /^\d{5}/.test(d.zip) ? (S.customDate ? 'Request a date that works for you. We’ll confirm it before anything is charged.' : 'Start with either side. We’ll gray out the days that don’t work together.') : 'Enter the delivery ZIP on the address step and the available days appear here.';
}
const SHOW_FIRST = 3;
const pairCard = (d, kind, st, i) => {
  const [w, m, n] = String(d.label).replace(',', '').split(' ');
  const why = st === 'off' ? offWhy(kind, d) : '';
  return `<button type="button" class="day ${st} ${i === 0 && !d.quickStop ? 'early' : ''}" data-${kind}="${d.date}" ${st === 'off' ? `aria-disabled="true" data-off="1" title="${esc(why)}"` : ''} aria-pressed="${st === 'on'}"><div class="dw">${esc(w)}</div><div class="dd">${esc(m)} ${esc(n)}</div><div class="rg">${esc(d.shortLabel || d.region || '')}</div>${why ? `<div class="off-why">${esc(why)}</div>` : ''}</button>`;
};
function offWhy(kind, d) {
  if (kind === 'pu') {
    const del = S.deliveryDate;
    if (del && d.date > del) return 'After your delivery date';
    return 'Doesn’t work with your delivery date';
  }
  const pu = S.pickupDate;
  if (pu && d.date < pu) return 'Before your pickup date';
  return 'Doesn’t work with your pickup date';
}
function offDatesNote(kind, days) {
  const offs = (days || []).filter((x) => (kind === 'pu' ? puState(x) : delState(x)) === 'off');
  if (!offs.length) return '';
  const whys = [...new Set(offs.map((x) => offWhy(kind, x)))];
  return `<p class="mini off-dates-why">${esc(whys.join(' · '))}.</p>`;
}
function dayCtl(days, sel, kind) {
  const more = kind === 'pu' ? S.puMore : S.deMore, from = kind === 'pu' ? S.puFrom : S.deFrom;
  const selIdx = days.findIndex((d) => d.date === sel);
  const hidden = days.length > SHOW_FIRST && !(more || selIdx >= SHOW_FIRST);
  const min = (days[0] || {}).date || '';
  return `${hidden ? `<button type="button" class="linkbtn" data-more="${kind}">Show more dates (${days.length - SHOW_FIRST} more)</button>` : ''}
    <label class="later"><span class="later-lab">Later date</span><input type="date" data-later="${kind}" min="${esc(from ? '' : min)}" value="${esc(from)}" aria-label="Choose a later ${kind === 'pu' ? 'pickup' : 'delivery'} date"></label>
    ${from ? `<button type="button" class="linkbtn" data-back="${kind}">Back to earliest dates</button>` : ''}`;
}
function puState(d) {
  const sel = S.pickupDate, del = S.deliveryDate;
  if (sel === d.date) return 'on';
  if (del && dedOn('delivery')) return d.date > del ? 'off' : (sel ? 'dim' : '');
  if (del && d.date > del) return 'off';
  return sel ? 'dim' : '';
}
function delState(d) {
  const sel = S.deliveryDate, pu = S.pickupDate;
  if (sel === d.date) return 'on';
  if (dedOn('pickup')) return pu && d.date < pu ? 'off' : (sel ? 'dim' : '');
  if (pu && d.date < pu) return 'off';
  return sel ? 'dim' : '';
}
function shownDays(days, stateOf, more, sel) {
  const selIdx = days.findIndex((d) => d.date === sel);
  const all = more || selIdx >= SHOW_FIRST;
  return all ? days : days.slice(0, SHOW_FIRST);
}
function renderDays() {
  const box = $('#datesPair'); if (!box) return;
  const d = delivery();
  const quoteHold = isHeavyReview() || outOfState() || (S.quote && S.quote.special);
  if (quoteHold) { box.innerHTML = ''; renderDatesVisibility(); return; }
  const hint = dedOn('pickup') && dedOn('delivery') ? 'Dedicated trip on both sides: pick the pickup and delivery dates that work for you.'
    : S.pickupDate && S.deliveryDate ? 'Both dates are set. Tap Clear on either one to change it.'
    : S.pickupDate ? 'Now pick a delivery day. Grayed-out days don’t work with that pickup.'
    : S.deliveryDate ? 'Now pick a pickup day. Grayed-out days are too late for that delivery.'
    : ''; // nothing picked yet: the step's own subtitle (#datesSub) already says "Start with either side…"
  const head = (label, iso, key) => `<div class="col-head"><span class="col-t">${label}</span>${iso ? `<span class="col-sel"><b>${esc(shortDate(iso))}</b><button type="button" class="linkbtn" data-clear="${key}" aria-label="Clear ${label.toLowerCase()} date">Clear</button></span>` : '<span class="col-sel mini">Not picked</span>'}</div>`;
  const puList = shownDays(S.puDays, puState, S.puMore, S.pickupDate);
  const deList = shownDays(S.deDays, delState, S.deMore, S.deliveryDate);
  const zipOk = /^\d{5}/.test(d.zip);
  box.innerHTML = `${zipOk ? (hint ? `<p class="pair-hint mini">${hint}</p>` : '') : '<p class="pair-hint mini">Enter the delivery ZIP on the address step and the available days appear here.</p>'}
    <div class="date-pair">
      <div class="date-col" data-col="pu">${head('Pickup', S.pickupDate, 'pu')}
        ${dedOn('pickup') ? '' : `${S.puDays.length ? `${cityPill(S.pickup === 'salinas' ? 'Salinas' : 'Carmel-by-the-Sea')}<div class="days col-days">${puList.map((x, i) => pairCard(x, 'pu', puState(x), i)).join('')}</div>${offDatesNote('pu', puList)}${dayCtl(S.puDays, S.pickupDate, 'pu')}` : (zipOk ? '<p class="mini no-route" data-noroute><b>No confirmed route dates for this address.</b> Select a dedicated trip below, or request a custom date once the trip is on.</p>' : '<p class="mini">Available pickup days appear after the delivery ZIP is entered.</p>')}`}
        ${dedBox('pickup')}
      </div>
      <div class="date-col" data-col="del">${head('Delivery', S.deliveryDate, 'del')}
        ${dedOn('delivery') ? '' : `${S.deDays.length ? `${cityPill(d.city)}<div class="days col-days">${deList.map((x, i) => pairCard(x, 'de', delState(x), i)).join('')}</div>${offDatesNote('de', deList)}${dayCtl(S.deDays, S.deliveryDate, 'de')}` : (zipOk ? '<p class="mini no-route" data-noroute><b>No confirmed route dates for this address.</b> Select a dedicated trip below, or request a custom date once the trip is on.</p>' : '<p class="mini">Available delivery days appear after the delivery ZIP is entered.</p>')}`}
        ${dedBox('delivery')}
      </div>
    </div>`;
  renderDatesVisibility();
}
function scheduleAvail() { availPending = true; clearTimeout(aTimer); aTimer = setTimeout(refreshDates, 250); }
async function palomasAvailability(body) {
  let r = await api('/api/palomas/availability', body);
  if (r.ok && r.j && r.j.calendarUnavailable) {
    for (const wait of [1500, 3000, 7000]) {
      await new Promise((res) => setTimeout(res, wait));
      const again = await api('/api/palomas/availability', body);
      if (again.ok && again.j && !again.j.calendarUnavailable) { r = again; break; }
      r = again;
    }
  }
  if (r.ok && r.j) {
    S.avail = { ...(S.avail || {}), ...r.j };
    if (S.avail.unverified || S.avail.requestQuote || S.avail.calendarUnavailable) S.quoteOnly = true;
  }
  return r;
}
async function refreshDates() {
  const tok = ++availTok; const d = delivery();
  if (!/^\d{5}/.test(d.zip) || outOfState()) {
    S.puDays = []; S.deDays = [];
    if (!dedOn('pickup')) S.pickupDate = '';
    if (!dedOn('delivery')) S.deliveryDate = '';
    renderDays(); availPending = false; return;
  }
  const { ok, j } = await palomasAvailability({ ...payload(), leg: 'pickup', from: S.puFrom });
  if (tok !== availTok) return;
  if (ok && j.dedicatedBlocked) { S.dedicatedBlocked = j.dedicatedBlocked; S.dedicatedWhy = j.dedicatedWhy || null; S.dedicatedNear = j.dedicatedNear || null; }
  S.puDays = ok ? (j.days || []) : [];
  if (!dedOn('pickup') && !S.puDays.some((x) => x.date === S.pickupDate)) S.pickupDate = (S.puDays.find((x) => !x.quickStop) || {}).date || ''; // a quick stop is never the default
  await refreshDelivery(tok);
}
async function refreshDelivery(tok = availTok) {
  const d = delivery();
  if (!/^\d{5}/.test(d.zip)) { if (!dedOn('delivery')) { S.deDays = []; if (!dedOn('delivery')) S.deliveryDate = ''; } renderDays(); availPending = false; return; }
  const puForDel = S.pickupDate || (S.puDays[0] || {}).date || '';
  if (!puForDel && !dedOn('delivery')) { S.deDays = []; if (!dedOn('delivery')) S.deliveryDate = ''; renderDays(); availPending = false; return; }
  const { ok, j } = await palomasAvailability({ ...payload(), leg: 'dropoff', pickupDate: puForDel || S.pickupDate, from: S.deFrom });
  if (tok !== availTok) return;
  if (ok && j.dedicatedBlocked) { S.dedicatedBlocked = j.dedicatedBlocked; S.dedicatedWhy = j.dedicatedWhy || null; S.dedicatedNear = j.dedicatedNear || null; }
  S.deDays = ok ? (j.days || []) : [];
  if (!dedOn('delivery') && !S.deDays.some((x) => x.date === S.deliveryDate)) S.deliveryDate = (S.deDays.find((x) => !x.quickStop) || {}).date || '';
  renderDays(); renderSummary(); availPending = false;
}
function toggleDedicated(side, on) {
  if (side === 'pickup') S.dedicatedPickup = on; else S.dedicatedDelivery = on;
  if (!S.dedicatedPickup && !S.dedicatedDelivery) { S.customDate = false; S.customDateNote = ''; }
  if (on) {
    if (side === 'pickup' && S.puDays.some((x) => x.date === S.pickupDate)) S.pickupDate = '';
    if (side === 'delivery' && S.deDays.some((x) => x.date === S.deliveryDate)) S.deliveryDate = '';
  } else if (!S.customDate) {
    if (side === 'pickup' && !S.puDays.some((x) => x.date === S.pickupDate)) S.pickupDate = (S.puDays.find((x) => !x.quickStop) || {}).date || ''; // a quick stop is never the default
    if (side === 'delivery' && !S.deDays.some((x) => x.date === S.deliveryDate)) S.deliveryDate = (S.deDays.find((x) => !x.quickStop) || {}).date || '';
  }
  scheduleQuote();
  if (side === 'pickup' && !on) refreshDelivery(); else { renderDays(); renderSummary(); }
}

/* ---------- submit ---------- */
async function place(mode = 'now', wallet = '') {
  if (S.quoteBusy) return; // wait for the latest estimate before anything is charged or sent
  S.showErrors = true; S.payError = '';
  const errs = problems();
  if (errs.length) {
    renderSummary(); renderItems();
    const sid = stepOfSel(errs[0].sel);
    if (sid !== visibleSteps()[stepI]) showStep(visibleSteps().indexOf(sid));
    showStepErrors(problemsFor(visibleSteps()[stepI]));
    markBad(errs); return;
  }
  const special = isQuoteRequest();
  if (mode === 'later' && (special || !S.unlocked || S.payer !== 'client')) return;
  if (mode === 'later' && !S.payLaterMethod) { S.payLaterTried = true; renderSummary(); const f = $('#payLaterPanel input'); if (f) f.focus({ preventScroll: false }); return; }
  const card = S.card.replace(/\s/g, '');
  if (!special && mode === 'now' && !wallet && !CFG.pay.stripe && CFG.pay.testMode && !/^\d{15,16}$/.test(card)) { S.payError = 'Enter a card number (test: 4242 4242 4242 4242), or use Apple Pay / Google Pay.'; renderSummary(); return; }
  S.submitting = true; renderSummary();
  const fail = (msg, title) => { S.submitting = false; renderSummary(); $('#sumBody').insertAdjacentHTML('afterbegin', `<div class="errs" role="alert"><b>${title}</b>${esc(msg || 'Please try again.')}</div>`); };
  if (STAFF.blocked) { STAFF.reblock(); return fail('Nothing was booked or charged. Use “Start a real booking instead” for a normal booking.', 'Test link invalid or expired. No order was placed.'); }
  const created = await api('/api/palomas/orders', withStaffTest(payload(special ? 'now' : mode)));
  if (!created.ok && staffBlocked(created.j)) return;
  if (!created.ok && created.j && created.j.installFit) {
    S.submitting = false;
    if (S.service === 'delivery_install') { S.service = 'pickup_delivery'; S.installUpsell = ''; }
    S.installFitMsg = created.j.error || 'Installation doesn’t fit this delivery day. Your pickup and delivery stay as they are.';
    scheduleQuote(); renderReview(); renderSummary();
    return;
  }
  if (!created.ok && created.j && (created.j.pickAgain || created.j.timeConflict)) return pickDatesAgain(created.j.error);
  if (!created.ok) return fail(created.j.error, "We couldn't place that order.");
  const j = created.j;
  if (special) { S.submitting = false; return showDone(j, S.customDate ? 'custom' : undefined); }
  if (j.order && j.order.status === 'pending_approval') { S.submitting = false; return showDone(j, 'review'); }
  if (mode === 'link') { S.submitting = false; return showDone(j, 'link'); }
  if (mode === 'later') { S.submitting = false; if (j.order && j.order.status === 'confirmed') return showDone(j, 'later'); return fail('Please try again.', "We couldn't place that order."); }
  if (j.order && j.order.status === 'confirmed') { S.submitting = false; return showDone(j, 'paid'); }
  const paid = await api(`/api/orders/${encodeURIComponent(j.id)}/pay`, wallet ? { method: wallet } : { method: 'card', card });
  if (!paid.ok && paid.j && (paid.j.pickAgain || paid.j.timeConflict)) return pickDatesAgain(paid.j.error);
  if (!paid.ok) { S.submitting = false; S.payError = paid.j.error || 'Please check the card and try again.'; renderSummary(); return; }
  if (paid.j.redirect) { location.href = paid.j.redirect; return; }
  S.submitting = false; showDone({ id: j.id, quote: j.quote, order: paid.j.order }, 'paid');
}
// The server re-checked the dates against the live schedule and they are no longer open (nothing was charged): back to the dates
// step with fresh dates and a short note; everything else typed is kept.
async function pickDatesAgain(msg) {
  S.submitting = false;
  if (!dedOn('pickup')) S.pickupDate = '';
  if (!dedOn('delivery')) S.deliveryDate = '';
  const i = visibleSteps().indexOf('dates');
  if (i >= 0) showStep(i);
  try { await refreshDates(); } catch (_) { /* the dates list shows its own message */ }
  const box = document.querySelector('[data-step="dates"]');
  if (box) {
    const old = box.querySelector('.pick-again'); if (old) old.remove();
    box.insertAdjacentHTML('afterbegin', `<div class="errs pick-again" role="alert">${esc(msg || 'That date or time is no longer open on our schedule. Nothing was charged. Please pick another date.')}</div>`);
  }
}
function markBad(errs) { document.querySelectorAll('.bad').forEach((e) => e.classList.remove('bad')); errs.forEach((e) => { const el = $(e.sel); if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el.classList.add('bad'); }); }
function showDone(j, how) {
  clearTimeout(palCapTimer); palCapture.reset();
  clearTimeout(draftTimer); try { sessionStorage.removeItem(DRAFT_KEY); } catch (_) { /* ignore */ }
  const o = j.order || {}; const q = j.quote || {}; const d = delivery();
  const customReq = how === 'custom' || !!(o.customDate) || !!S.customDate;
  const reviewHold = o.status === 'pending_approval' && !!(o.review && o.review.needed) && !customReq;
  const shipping = o.status === 'pending_approval' && !reviewHold && !customReq;
  const heavy = o.reviewReason === 'heavy';
  const paySt = (o.payment || {}).status;
  const reallyPaid = how === 'paid' && paySt === 'paid';
  const testPay = !!(o.payment || {}).testOrder; // a test checkout: nothing was charged, so never "Paid"
  const pm = o.payment || {};
  const needsVerify = !testPay && !pm.teamFreeLive && pm.status === 'paid' && /^mock/.test(String(pm.method || '')) && !!(CFG.pay && CFG.pay.livemode); // marked paid without a verified Stripe payment: never "Paid"
  const processing = how === 'paid' && paySt === 'ach_processing';
  const linkOk = !!(j.linkEmail && j.linkEmail.ok);
  const hasInvoice = !!(o.invoice && (o.invoice.issuedAt || o.invoice.number || o.invoice.id));
  const palomasPending = (S.payer === 'palomas' || (o.partnerInfo && o.partnerInfo.payer === 'palomas')) && !reallyPaid && !processing && how !== 'link' && !shipping && !reviewHold;
  const day = (s) => (s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : '');
  const later = how === 'later' || paySt === 'pay_later';
  const sub = later
    ? ''
    : customReq
    ? ` · We’ll schedule it and confirm the date with you before anything is charged. We’ll email ${esc(d.email)}.`
    : reviewHold
    ? ` · ${esc((o.quote || {}).quoteNote || 'Our team confirms the date within 1 business day.')} We’ll email ${esc(d.email)} a payment link once confirmed. No charge until then.`
    : shipping ? (heavy ? ' · Our team reviews the heavy piece and will email your quote within 1 business day. Nothing is charged until you authorize payment.' : ' · Our team will email your shipping quote within 1 business day. Nothing is charged until you authorize payment.')
    : how === 'link' && linkOk ? ` · we emailed ${esc(d.email)} a payment link. <b>Awaiting payment — not scheduled until paid.</b>`
    : how === 'link' ? ` · <b>The payment link email did not go through.</b> Nothing was sent to ${esc(d.email)}. Our team has been alerted and will send it.${j.linkEmail && j.linkEmail.payUrl ? ` You can also share this link with the client: <a href="${esc(j.linkEmail.payUrl)}">${esc(j.linkEmail.payUrl)}</a>` : ''} <b>Not scheduled until paid.</b>`
    : reallyPaid && needsVerify ? ' · <b>Needs verification – nothing charged.</b> We have the booking but have not verified a payment for it yet. Our team will contact the client to confirm the job and arrange payment.'
    : reallyPaid && testPay ? ' · <b>TEST – nothing charged.</b> This booking went through our test checkout, so no payment was taken. Our team will contact the client to confirm the job and arrange payment.'
    : reallyPaid ? ' · paid, and we have it from here.'
    : processing ? ' · payment processing. Your booking is confirmed.'
    : hasInvoice ? ' · invoiced. Payment is still pending.'
    : ' · booked, payment pending.';
  $('#main').innerHTML = `<div class="done"><div class="ck">✓</div>
    <h2>${later ? 'Booked.' : customReq ? 'Custom date requested' : reviewHold ? 'Date held, team confirming' : shipping ? (heavy ? 'Sent for team review' : 'Shipping quote requested') : how === 'link' ? (linkOk ? 'Payment link sent' : 'Payment link not sent') : reallyPaid && needsVerify ? 'Booking received, needs verification' : reallyPaid && testPay ? 'Test booking, nothing charged' : reallyPaid ? 'Delivery locked in' : processing ? 'Payment processing' : hasInvoice ? 'Invoiced' : 'Booked, payment pending'}</h2>
    ${later ? `<p class="sub">${esc(d.name)} is scheduled for ${esc(day(S.deliveryDate || S.pickupDate))}. Our team will contact them to finalize the booking.</p><p class="sub">Order <b>${esc(o.id || j.id)}</b></p>` : `<p class="sub">Order <b>${esc(o.id || j.id)}</b>${sub}</p>`}
    <div class="box">
      <p><b>Placed by</b> ${esc(S.placedBy === 'Other' ? S.placedOther : S.placedBy)}</p>
      <p><b>Pickup</b> ${esc(S.pickup === 'salinas' ? 'Salinas warehouse, 329 Rianda St' : 'Carmel-by-the-Sea showroom, Ocean Ave at Mission St')}${S.pickupDate && !shipping ? ' · ' + esc(day(S.pickupDate)) : ''}</p>
      <p><b>Deliver to</b> ${esc(d.name)} · ${esc(d.street)}${d.unit ? ', ' + esc(d.unit) : ''}, ${esc(d.city)} ${esc(d.state)} ${esc(d.zip)}${S.deliveryDate && !shipping ? ' · ' + esc(day(S.deliveryDate)) : ''}</p>
      <p><b>Items</b> ${S.items.map((i) => `${i.qty} × ${esc(i.name)}`).join('; ')}</p>
      ${shipping ? '' : (((j.order || {}).quote || {}).lines || []).filter((l) => l.label === "Manager's courtesy").map((l) => `<p><b>Manager's courtesy</b> −${usd(Math.abs(l.amount))}</p>`).join('')}
      ${shipping ? '' : `<p><b>${reviewHold || customReq ? 'Estimated total' : 'Total'}</b> ${usd(q.total)}${S.courtesy ? " (Manager's courtesy)" : ''}</p>`}
      ${shipping ? '' : `<p class="mini">${esc(q.accessFeeNote || (j.order && j.order.quote && j.order.quote.accessFeeNote) || '')}</p>`}
      ${later ? `<p><b>Amount due</b> ${usd(q.total)} · our team will call the client to arrange payment</p>` : shipping || reviewHold || how === 'link' ? '' : (reallyPaid && needsVerify ? `<p><b>Needs verification – nothing charged</b> · by ${S.payer === 'palomas' ? "Paloma's Home Furnishings" : esc(d.name)}</p>` : reallyPaid && testPay ? `<p><b>TEST – nothing charged</b> (${usd((o.payment && o.payment.amount) || q.dueNow || q.total)} would have been due) · by ${S.payer === 'palomas' ? "Paloma's Home Furnishings" : esc(d.name)}</p>` : reallyPaid ? `<p><b>Paid</b> ${usd((o.payment && o.payment.amount) || q.dueNow || q.total)}${o.quote && o.quote.balanceDue ? ' · balance ' + usd(o.quote.balanceDue) + ' due ' + esc(o.quote.balanceWhen || '') : ''} · by ${S.payer === 'palomas' ? "Paloma's Home Furnishings" : esc(d.name)}</p>` : processing ? `<p><b>Payment processing</b> ${usd((o.payment && o.payment.amount) || q.dueNow || q.total)}</p>` : `<p><b>${hasInvoice ? 'Invoiced' : 'Booked, payment pending'}</b> ${usd(q.dueNow || q.total)}</p>`)}
    </div>
    <button class="btn primary" id="again" type="button">Place another order</button></div>`;
  $('#bar').hidden = true; window.scrollTo({ top: 0, behavior: 'smooth' });
  $('#again').onclick = () => location.reload();
}

/* ---------- small steps (a few questions per screen, Next / Back) ---------- */
const ALL_STEPS = ['start', 'items', 'client', 'address', 'access', 'dates', 'review'];
const visibleSteps = () => ALL_STEPS.filter((id) => id !== 'access' || needsDeliveryAccess());
let stepI = 0, returnToReview = false, stepReady = false;
let stepAttempted = false;
const hintedSels = new Set();
const stepOfSel = (sel) => { const el = $(sel); const st = el && el.closest ? el.closest('[data-step]') : null; return st ? st.dataset.step : 'review'; };
const problemsFor = (id) => problems().filter((p) => stepOfSel(p.sel) === id);
const firstProblemStep = () => { const vis = visibleSteps(); const ps = problems(); if (!ps.length) return vis.length - 1; const idxs = ps.map((p) => vis.indexOf(stepOfSel(p.sel))).filter((i) => i >= 0); return idxs.length ? Math.min(...idxs) : vis.length - 1; };
function clearStepErrors() {
  document.querySelectorAll('[data-stepmsg]').forEach((e) => e.remove());
  document.querySelectorAll('#form .bad').forEach((e) => e.classList.remove('bad'));
}
function paintPalInstallHints() {
  if (S.installUpsell !== 'ask' || S.showInstallErrors) return;
  installMissingPal().forEach((m) => {
    const el = $(m.sel);
    const field = el && el.closest ? el.closest('.field') : null;
    if (field) field.classList.add('req-glow');
    else if (el) el.classList.add('req-glow');
  });
}
function paintHints() {

  const id = visibleSteps()[stepI];
  document.querySelectorAll('#form .req-glow, #form .need-ok').forEach((e) => e.classList.remove('req-glow', 'need-ok'));
  if (id === 'review') { paintPalInstallHints(); return; }
  const errs = problemsFor(id);
  const errSels = new Set(errs.map((e) => e.sel));
  const apply = (el, cls) => {
    if (!el || (el.closest && el.closest('[hidden]'))) return;
    el.classList.add(cls);
  };
  if (!stepAttempted) {
    document.querySelectorAll('#form .bad').forEach((e) => e.classList.remove('bad'));
    errs.forEach((e) => {
      hintedSels.add(e.sel);
      if (e.sel === '#sec-dates') {
        if (!S.pickupDate) apply(document.querySelector('[data-col="pu"]'), 'req-glow');
        if (!S.deliveryDate) apply(document.querySelector('[data-col="de"]'), 'req-glow');
        return;
      }
      if (e.sel === '#sec-items') return;
      apply($(e.sel), 'req-glow');
    });
  }
  hintedSels.forEach((sel) => {
    if (errSels.has(sel)) return;
    if (sel === '#sec-dates' || sel === '#sec-items') return;
    apply($(sel), 'need-ok');
  });
  if (stepAttempted && !errSels.has('#sec-dates')) {
    const pu = document.querySelector('[data-col="pu"]');
    const de = document.querySelector('[data-col="de"]');
    if (S.pickupDate) apply(pu, 'need-ok');
    if (S.deliveryDate) apply(de, 'need-ok');
  }
}
function showStepErrors(errs, { quiet = false } = {}) {
  clearStepErrors();
  if (!errs.length) return;
  const general = [];
  errs.forEach((e) => {
    const el = $(e.sel);
    if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !el.closest('[hidden]')) {
      el.classList.add('bad');
      const f = el.closest('.field') || el.parentElement;
      f.insertAdjacentHTML('beforeend', `<p class="req-msg" data-stepmsg>${esc(e.ask)}</p>`);
    } else general.push(e.ask);
  });
  if (general.length) {
    const secs = [...document.querySelectorAll(`#form [data-step="${visibleSteps()[stepI]}"]`)]; const last = secs[secs.length - 1];
    if (last) last.insertAdjacentHTML('beforeend', `<div class="errs" role="alert" data-stepmsg>${general.map(esc).join('<br>')}</div>`);
  }
  if (quiet) return;
  const first = document.querySelector('[data-stepmsg]'); const fel = $(errs[0].sel);
  const target = (fel && fel.closest && !fel.closest('[hidden]') && fel) || first;
  if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (fel && fel.focus && /^(INPUT|SELECT|TEXTAREA)$/.test(fel.tagName)) fel.focus({ preventScroll: true });
}
function refreshStepErrors() {
  if (stepAttempted) showStepErrors(problemsFor(visibleSteps()[stepI]), { quiet: true });
  paintHints();
}
function frontLoadedPct(index, total, atEnd) {
  if (atEnd || total <= 1) return 100;
  const i = Math.max(0, Math.min(index, total - 1));
  if (i >= total - 1) return 100;
  const ratio = (total - 1) / total;
  const k = Math.log(0.75) / Math.log(ratio || 0.5);
  const t = (i + 1) / total;
  return Math.max(1, Math.min(99, Math.round(100 * (1 - Math.pow(1 - t, k)))));
}
let palProgressHigh = 0, palLastIndex = -1;
function showStep(i, { push = true } = {}) {
  i = Math.max(0, Math.min(visibleSteps().length - 1, i));
  const first = !stepReady, changed = first || i !== stepI;
  const goingBack = palLastIndex >= 0 && i < palLastIndex;
  stepI = i; stepReady = true;
  const id = visibleSteps()[i], isLast = id === 'review';
  refreshHolds(); // the Items step shows its hold cards, Review & pay shows its own (never both)
  document.querySelectorAll('[data-step]').forEach((el) => { el.hidden = el.dataset.step !== id; });
  $('#main').classList.toggle('single', !isLast);
  document.body.classList.toggle('compact', i > 0);
  const asking = isLast && S.installUpsell === 'ask';
  $('#backBtn').hidden = i === 0 && !asking; $('#nextBtn').hidden = isLast && !asking;
  if (asking) $('#nextBtn').textContent = 'Add to order'; else $('#nextBtn').textContent = 'Next';
  document.body.classList.toggle('upsell-open', asking);
  let pct = frontLoadedPct(i, visibleSteps().length, isLast);
  if (goingBack) palProgressHigh = pct;
  else { pct = Math.max(pct, palProgressHigh); palProgressHigh = pct; }
  palLastIndex = i;
  $('#pbar i').style.width = pct + '%'; $('#pbar').setAttribute('aria-valuenow', String(pct));
  if (changed) { stepAttempted = false; hintedSels.clear(); palCaptureSoon(); }
  if (changed && id !== 'done') { try { palCapture.mark(PAL_STEP_LABEL(id)); } catch (_) { /* timeline only */ } }
  clearStepErrors();
  if (isLast) { returnToReview = false; renderReview(); renderSummary(); }
  if (changed) {
    try { if (push) history.pushState({ palStep: i }, ''); else history.replaceState({ palStep: i }, ''); } catch (_) { /* ignore */ }
    if (!first) window.scrollTo({ top: Math.max(0, $('#main').offsetTop - 12), behavior: 'auto' });
  }
  if (id === 'dates') renderDays();
  tidyAccessIfSkipped();
  saveDraft();
  paintHints();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitSettled() { for (let t = 0; t < 4000 && (S.quoteBusy || availPending); t += 60) await sleep(60); }
const customPending = () => !$('#customForm').hidden && ['#cName', '#cL', '#cW', '#cH'].concat(asksWeightDraft() ? ['#cWt'] : []).some((id) => $(id).value.trim());
async function goNext() {
  if (S.submitting) return;
  const id = visibleSteps()[stepI]; if (id === 'review' && S.installUpsell === 'ask') { await confirmPalInstall(); return; }
  if (id === 'review') return;
  await waitSettled();
  if (id === 'items' && customPending()) {
    const err = $('#cErr'); err.hidden = false; err.textContent = 'You started a custom item. Tap “Add item” to include it, or clear the form.'; $('#cAdd').focus({ preventScroll: false }); return;
  }
  const errs = problemsFor(id);
  if (errs.length) { stepAttempted = true; showStepErrors(errs); paintHints(); return; }
  if (returnToReview || stepI + 1 === visibleSteps().length - 1) {
    // Going to the review screen: make sure every screen is complete first.
    const all = problems();
    if (all.length) { const sid = stepOfSel(all[0].sel); showStep(visibleSteps().indexOf(sid)); stepAttempted = true; showStepErrors(problemsFor(sid)); paintHints(); return; }
    showStep(visibleSteps().length - 1); return;
  }
  showStep(stepI + 1);
}
function goBack() {
  if (visibleSteps()[stepI] === 'review' && S.installUpsell === 'ask') {
    S.installUpsell = S.service === 'delivery_install' ? 'done' : '';
    S.showInstallErrors = false;
    scheduleQuote(); renderReview(); renderSummary(); showStep(stepI, { push: false });
    return;
  }
  if (stepI > 0) showStep(stepI - 1);
}
function accessSummary() {
  if (!needsDeliveryAccess()) return 'No stairs or doorway questions needed for these pieces.';
  const a = access(); const lab = (list, k) => ((list || []).find(([v]) => v === k) || [k, k])[1];
  const parts = [lab(CFG.access, a.mode) || 'Not answered'];
  if (a.mode === 'stairs') {
    if (a.flights) parts.push(lab(CFG.flights, a.flights) + (a.flights === '4plus' && a.flightsCount ? ` (${a.flightsCount})` : ''));
    if (a.shape) parts.push(a.shape === 'turns' ? 'stairs turn' : 'straight stairs');
    if (a.tight) parts.push(a.tight === 'yes' ? 'tight turns or narrow doorways' : 'no tight spots');
  }
  if (a.mode === 'elevator') {
    if (a.floor) parts.push(`floor ${a.floor}`);
    if (a.elevatorType) parts.push(a.elevatorType === 'freight' ? 'freight elevator' : a.elevatorType === 'passenger' ? 'passenger elevator' : 'elevator type not sure');
    if (a.elevSteps) parts.push(a.elevSteps === 'yes' ? `${a.elevStepsN || ''} steps by the elevator`.trim() : a.elevSteps === 'no' ? 'no steps by the elevator' : 'steps by the elevator not sure');
    if (a.elevatorReserve) parts.push('elevator reserved in advance');
  }
  return parts.join(' · ');
}

const WALL_OPTS = ['Not sure', 'Drywall', 'Plaster', 'Concrete / brick', 'Wood', 'Tile / stone', 'Glass'];
const HANG_HEIGHTS_PAL = [['standard', 'Standard eye level (gallery height)'], ['higher', 'Higher than eye level']];
const HANG_WHERES_PAL = [['mantel', 'Above a mantel or fireplace (stool or ladder needed)'], ['high', 'Higher than eye level (stool or ladder needed)'], ['stairwell', 'In a stairwell (ladder needed)'], ['other', 'Other']];
function hwFeeTag(row) {
  if (!row || row.unsure) return '';
  const n = Number(row.fee) || 0;
  return n > 0 ? ` +${usd(n)}` : '';
}
function installMissingPal() {
  const out = [];
  hungPalItems().forEach((it) => {
    const n = it.name || 'this piece';
    if (!it.hardware) out.push({ msg: `Hanging hardware for ${n}`, sel: `[data-hw="${it.uid}"]` });
    if (!it.hangHeight) out.push({ msg: `Height and placement for ${n}`, sel: `[data-hh="${it.uid}"]` });
    if (it.hangHeight === 'higher' && !it.hangWhere) out.push({ msg: `Where ${n} will hang`, sel: `[data-hwere="${it.uid}"]` });
    if (it.hangHeight === 'higher' && it.hangWhere === 'other' && !String(it.hangWhereOther || '').trim()) out.push({ msg: `Where ${n} will hang`, sel: `[data-hwere-other="${it.uid}"]` });
    if (it.hangHeight === 'higher' && ['mantel', 'high', 'stairwell'].includes(it.hangWhere) && String(it.hangBottomFt == null ? '' : it.hangBottomFt).trim() === '') out.push({ msg: `Bottom height for ${n}`, sel: `[data-hang-bottom="${it.uid}"]` });
  });
  return out;
}
function palInstallStatus() {
  const q = S.quote || {};
  const hung = hungPalItems();
  const hwKnown = hung.length && hung.every((it) => it.hardware && it.hardware !== 'not_sure');
  const addOn = S.installBaseTotal ? (Number(q.total) - S.installBaseTotal) : 0;
  if (!hwKnown) return 'Estimated total with installation';
  if (addOn > 0) return `Installation adds ${usd(addOn)} · New order total ${usd(q.total)}`;
  return `New order total ${usd(q.total)}`;
}
function palUpsellCard() {
  const u = S.quote && S.quote.installUpsell;
  if (!(u && u.amount > 0) || !hungPalItems().length) return '';
  if (S.installUpsell === 'no' || S.installUpsell === 'ask' || S.service === 'delivery_install') return '';
  if (!S.upsellShownTracked) { S.upsellShownTracked = true; track('install_upsell_shown', { amount: u.amount, partner: 'palomas' }); }
  const x = usd(u.amount);
  const title = u.asLittle !== false ? `Add installation for <span class="upsell-aslittle">as little as ${x}</span>` : `Add installation for ${x}`;
  return `<div class="upsell-card" data-upsell>
    <p class="upsell-kicker">Optional add-on</p>
    <p class="upsell-title">${title}</p>
    <p class="upsell-copy">We hang it level and secure on the same visit.</p>
    ${u.asLittle !== false ? '<p class="upsell-may">Hardware or special placement may add cost.</p>' : ''}
    ${S.installFitMsg ? `<p class="upsell-fit">${esc(S.installFitMsg)}</p><p class="mini">You can continue with pickup and delivery as planned, or go back and choose a delivery day that can include hanging.</p>` : ''}
    ${S.installFitMsg ? '' : '<button type="button" class="btn primary" data-upsell-yes>Add installation</button>'}
    <button type="button" class="upsell-no" data-upsell-no>${S.installFitMsg ? 'Continue without installation' : 'No thanks'}</button>
  </div>`;
}
function palAddedCard() {
  if (S.service !== 'delivery_install' || S.installUpsell === 'ask' || !hungPalItems().length) return '';
  const hw = (CFG && CFG.hangHardware) || {};
  const bits = hungPalItems().map((it) => {
    const lab = (hw[it.hardware] && hw[it.hardware].label) || it.hardware || '';
    return `${esc(it.name)}${lab ? ': ' + esc(lab) : ''}`;
  }).join('<br>');
  const wall = S.wallType ? `Wall type: ${esc(S.wallType)}` : '';
  return `<div class="upsell-card install-added" data-install-added>
    <p class="install-added-head">Installation added</p>
    <p class="upsell-copy">${bits}${wall ? '<br>' + wall : ''}</p>
    <p><button type="button" class="linkbtn" data-upsell-edit>Edit</button> · <button type="button" class="linkbtn" data-upsell-remove>Remove</button></p>
  </div>`;
}
function palInstallStep() {
  const hw = (CFG && CFG.hangHardware) || {};
  const miss = S.showInstallErrors ? installMissingPal() : [];
  const glow = S.showInstallErrors ? '' : ' req-glow';
  const segs = (opts, cur, key, uid) => `<div class="seg hang-seg" data-${key}="${uid}">${opts.map(([v, lab]) => `<button type="button" class="${cur === v ? 'on' : ''}" data-set="${key}" data-uid="${uid}" data-val="${esc(v)}">${esc(lab)}</button>`).join('')}</div>`;
  const pieces = hungPalItems().map((it) => {
    const needHw = !it.hardware;
    const needHh = !it.hangHeight;
    const needWhere = it.hangHeight === 'higher' && !it.hangWhere;
    const needOther = it.hangHeight === 'higher' && it.hangWhere === 'other' && !String(it.hangWhereOther || '').trim();
    const hwBtns = Object.entries(hw).map(([k, row]) => {
      const note = (row && row.unsure) ? `<span class="mini">We’ll confirm on the visit. This may add to the total.</span>` : '';
      return `<button type="button" class="${it.hardware === k ? 'on' : ''}" data-set="hardware" data-uid="${it.uid}" data-val="${esc(k)}">${esc((row && row.label) || k)}${esc(hwFeeTag(row))}${note}</button>`;
    }).join('');
    return `<div class="hang-piece">
      <h3>${esc(it.name)}</h3>
      <div class="field ${needHw ? (S.showInstallErrors ? 'bad' : glow) : ''}"><span class="lbl">Hanging hardware for ${esc(it.name)}</span>
        <div class="seg hang-seg" data-hw="${it.uid}">${hwBtns}</div></div>
      <div class="field ${needHh ? (S.showInstallErrors ? 'bad' : glow) : ''}"><span class="lbl">Height and placement for ${esc(it.name)}</span>
        ${segs(HANG_HEIGHTS_PAL, it.hangHeight, 'hh', it.uid)}</div>
      ${it.hangHeight === 'higher' ? `<div class="field ${needWhere ? (S.showInstallErrors ? 'bad' : glow) : ''}"><span class="lbl">Where ${esc(it.name)} will hang</span>${segs(HANG_WHERES_PAL, it.hangWhere, 'hwere', it.uid)}</div>` : ''}
      ${it.hangHeight === 'higher' && it.hangWhere === 'other' ? `<label class="field ${needOther ? (S.showInstallErrors ? 'bad' : glow) : ''}"><span class="lbl">Where ${esc(it.name)} will hang</span><input data-hwere-other="${it.uid}" type="text" value="${esc(it.hangWhereOther || '')}" placeholder="Please describe the placement"></label>` : ''}
      ${it.hangHeight === 'standard' ? `<label class="field"><span class="lbl">Approx. height to the bottom of ${esc(it.name)} (ft), optional</span><input data-hang-bottom="${it.uid}" type="number" inputmode="decimal" value="${esc(it.hangBottomFt == null || it.hangBottomFt === '' ? '' : it.hangBottomFt)}" placeholder="e.g. 8"></label><p class="mini">Installation height (to top of piece). Up to 10 ft: No additional charge.</p>` : ''}
      ${it.hangHeight === 'higher' && it.hangWhere ? `<label class="field"><span class="lbl">Approx. height to the bottom of ${esc(it.name)} (ft)${['mantel', 'high', 'stairwell'].includes(it.hangWhere) ? '' : ', optional'}</span><input data-hang-bottom="${it.uid}" type="number" inputmode="decimal" value="${esc(it.hangBottomFt == null || it.hangBottomFt === '' ? '' : it.hangBottomFt)}" placeholder="e.g. 8"${['mantel', 'high', 'stairwell'].includes(it.hangWhere) ? ' required' : ''}></label><p class="mini">Installation height (to top of piece). Up to 10 ft: No additional charge.</p>` : ''}
    </div>`;
  }).join('');
  const missHtml = miss.length ? `<p class="upsell-fit" role="alert">${esc('Please fill in: ' + miss[0].msg + '.')}</p>` : '';
  return `<div class="install-step" data-install-step>
    <h2>Installation details</h2>
    <p class="upsell-copy">Tell us about the pieces being hung.</p>
    ${pieces}
    ${missHtml}
    <p class="upsell-status" data-upsell-status>${esc(palInstallStatus())}</p>
    <label class="field"><span class="lbl">Wall type (optional)</span>
      <select id="palWallType"><option value="">Please choose one</option>${WALL_OPTS.map((w) => `<option value="${esc(w)}"${S.wallType === w ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select>
    </label>
  </div>`;
}
async function checkPalInstallFit() {
  try {
    const { ok, j } = await api('/api/install-visit-fit', { ...payload(), service: 'delivery_install' });
    if (!ok) return { ok: true };
    return j || { ok: true };
  } catch (_) { return { ok: true }; }
}
async function startPalInstall() {
  track('install_upsell_add', { partner: 'palomas' });
  const fit = await checkPalInstallFit();
  if (fit && fit.ok === false) {
    S.installFitMsg = fit.message || 'Installation doesn’t fit this delivery day. Your pickup and delivery stay as they are.';
    renderReview(); return;
  }
  S.installUpsell = 'ask';
  S.installBaseTotal = (S.quote && S.quote.total) || 0;
  S.showInstallErrors = false;
  S.installFitMsg = '';
  scheduleQuote();
  renderReview(); renderSummary();
  showStep(stepI, { push: false });
  window.scrollTo({ top: Math.max(0, $('#main').offsetTop - 12), behavior: 'smooth' });
}
function dismissPalInstall() {
  track('install_upsell_no_thanks', { partner: 'palomas' });
  S.installUpsell = 'no';
  renderReview();
}
async function confirmPalInstall() {
  const miss = installMissingPal();
  if (miss.length) { S.showInstallErrors = true; renderReview(); return false; }
  const fit = await checkPalInstallFit();
  if (fit && fit.ok === false) {
    S.service = 'pickup_delivery';
    S.installUpsell = '';
    S.installFitMsg = fit.message || 'Installation doesn’t fit this delivery day. Your pickup and delivery stay as they are.';
    scheduleQuote(); renderReview(); renderSummary(); showStep(stepI, { push: false });
    return false;
  }
  S.service = 'delivery_install';
  S.installUpsell = 'done';
  S.showInstallErrors = false;
  track('install_upsell_confirm', { partner: 'palomas' });
  scheduleQuote(); renderReview(); renderSummary(); showStep(stepI, { push: false });
  return true;
}
function removePalInstall() {
  track('install_upsell_remove', { partner: 'palomas' });
  S.service = 'pickup_delivery';
  S.installUpsell = '';
  scheduleQuote(); renderReview(); renderSummary();
}
function editPalInstall() {
  S.installUpsell = 'ask';
  S.installBaseTotal = Math.max(0, Number((S.quote && S.quote.total) || 0) - Number(((S.quote && S.quote.lines) || []).filter((l) => l.install).reduce((s, l) => s + (l.amount || 0), 0)));
  S.showInstallErrors = false;
  scheduleQuote(); renderReview(); renderSummary(); showStep(stepI, { push: false });
}
function applyPalHangSet(uid, key, val) {
  const it = S.items.find((x) => String(x.uid) === String(uid));
  if (!it) return;
  if (key === 'hardware') it.hardware = val;
  if (key === 'hh') { it.hangHeight = val; if (val !== 'higher') { it.hangWhere = ''; it.hangWhereOther = ''; } }
  if (key === 'hwere') { it.hangWhere = val; if (val !== 'other') it.hangWhereOther = ''; }
  scheduleQuote(); renderReview();
}

function renderReview() {
  const d = delivery(), who = S.placedBy === 'Other' ? S.placedOther : S.placedBy;
  const row = (label, html, to) => `<div class="rv"><div class="rv-l">${label}</div><div class="rv-v">${html}</div><button type="button" class="linkbtn rv-e" data-edit="${to}" aria-label="Edit ${esc(label)}">Edit</button></div>`;
  const day = (arr, v) => {
    const lab = v && ((arr || []).find((x) => x.date === v) || {}).label;
    // Prefer a friendly weekday label; never fall back to a raw ISO date on Review.
    if (lab && !/^\d{4}-\d{2}-\d{2}$/.test(String(lab))) return lab;
    return shortDate(v) || '';
  };
  const noDates = outOfState() || (S.quote && S.quote.special);
  const items = S.items.map((i) => `${i.qty} × ${esc(i.name)}${i.custom ? ` <span class="muted">(custom${i.w && i.d && i.h ? `, ${esc(i.w)} × ${esc(i.d)} × ${esc(i.h)} in` : ''})</span>` : ''}`).join('<br>');
  const extra = [d.client2 ? `${esc(d.client2.name)}${d.client2.phone ? ' · ' + esc(d.client2.phone) : ''}${d.client2.email ? ' · ' + esc(d.client2.email) : ''}` : ''].filter(Boolean).join('<br>');
  const a = access();
  $('#reviewBody').innerHTML = [
    row('Placed by', `${esc(who || '—')}<br><span class="muted">Pickup: ${esc(S.pickup === 'salinas' ? 'Salinas warehouse' : 'Carmel-by-the-Sea showroom')}</span>`, 'start'),
    row('Items', items || '—', 'items'),
    row('Client', `${esc(d.name)}<br><span class="muted">${esc(d.phone)} · ${esc(d.email)}</span>${extra ? `<br><span class="muted">Second client: ${extra}</span>` : ''}`, 'client'),
    row('Address', `${esc(d.street)}${d.unit ? ', ' + esc(d.unit) : ''}<br>${esc(d.city)}, ${esc(d.state)} ${esc(d.zip)}`, 'address'),
    needsDeliveryAccess() ? row('Access', esc(accessSummary()) + (((S.quote && S.quote.accessReview) || (a => a.mode === 'not_sure' || (a.mode === 'elevator' && (a.elevatorType === 'not_sure' || a.elevSteps === 'not_sure')))(access())) ? '<br><span class="muted">Access still needs confirmation by our team. We’ll get your approval before charging any extra fee.</span>' : ''), 'access') : '',
    row('Notes', d.notes || a.hours ? `${a.hours ? 'Access hours: ' + esc(a.hours) + (d.notes ? '<br>' : '') : ''}${esc(d.notes)}` : '<span class="muted">None</span>', 'address'),
    row('Days', noDates ? `<span class="muted">${isHeavyReview() ? 'Team review first, no days to pick yet' : (outOfState() || (S.quote && S.quote.shipping)) ? 'Quoted as shipping, no days to pick' : 'Custom quote, no days to pick yet'}</span>`
      : S.customDate ? `Custom date request${S.customDateNote ? ': ' + esc(S.customDateNote) : ''}`
      : `Pickup ${esc(day(S.puDays, S.pickupDate) || shortDate(S.pickupDate) || '—')}${S.dedicatedPickup ? ' · dedicated trip' : ''}<br>Delivery ${esc(day(S.deDays, S.deliveryDate) || shortDate(S.deliveryDate) || '—')}${S.dedicatedDelivery ? ' · dedicated trip' : ''}`, 'dates'),
  ].filter(Boolean).join('');
  if (S.installUpsell === 'ask') { $('#reviewBody').innerHTML = palInstallStep(); paintPalInstallHints(); }
  else $('#reviewBody').innerHTML = palUpsellCard() + palAddedCard() + $('#reviewBody').innerHTML;
}

/* ---------- wiring ---------- */
function bind() {
  const sel = $('#placedBy');
  try { const saved = localStorage.getItem('palomasPlacedBy'); if (saved && [...sel.options].some((o) => o.value === saved || o.text === saved)) { sel.value = saved; S.placedBy = saved; } } catch (_) { /* ignore */ }
  const syncWho = () => { S.placedBy = sel.value; $('#otherWrap').hidden = S.placedBy !== 'Other'; try { localStorage.setItem('palomasPlacedBy', S.placedBy); } catch (_) { /* ignore */ } };
  syncWho();
  sel.addEventListener('change', () => { syncWho(); if (S.placedBy === 'Other') $('#placedOther').focus(); sel.classList.remove('bad'); });
  $('#placedOther').addEventListener('input', (e) => { S.placedOther = e.target.value; e.target.classList.remove('bad'); });
  document.querySelectorAll('input[name=pickup]').forEach((r) => r.addEventListener('change', () => {
    S.pickup = document.querySelector('input[name=pickup]:checked').value;
    document.querySelectorAll('.radio').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
    scheduleQuote(); scheduleAvail();
  }));
  $('#cats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (!b) return; cat = b.dataset.cat; renderCats(); renderCatalog(); });
  $('#search').addEventListener('input', renderCatalog);
  $('#catalog').addEventListener('click', (e) => { const b = e.target.closest('[data-add]'); if (b) addFromCatalog(b.dataset.add); });
  $('#customToggle').addEventListener('click', () => { const f = $('#customForm'); f.hidden = !f.hidden; $('#customToggle').setAttribute('aria-expanded', String(!f.hidden)); if (!f.hidden) $('#cName').focus(); });
  // custom item form
  const kind = $('#cKind');
  kind.innerHTML = `<optgroup label="Furniture">${CFG.kinds.furniture.map((k) => `<option>${esc(k)}</option>`).join('')}</optgroup>` +
    CFG.kinds.groups.map((g) => `<optgroup label="${esc(g.label === 'Wall' ? 'Wall décor & mirrors' : g.label === 'Lighting' ? 'Lighting' : 'Accents & objects')}">${g.items.map((k) => `<option>${esc(k)}</option>`).join('')}</optgroup>`).join('');
  const cNum = (id) => num($(id).value);
  const cHeavy = () => asksWeightDraft() && (cNum('#cWt') > 500 || $('#cWtUnsure').checked);
  const syncCustomPhoto = () => {
    const heavy = cHeavy(); $('#cLaterWrap').hidden = false;
    $('#cPhotoReq').textContent = heavy ? '(required: over 500 lb or weight not sure. Add one, or tick “I’ll send a photo”)' : '(optional)';
  };
  ['#cWt', '#cWtUnsure'].forEach((id) => $(id).addEventListener('input', syncCustomPhoto));
  $('#cWtUnsure').addEventListener('change', () => { $('#cWt').disabled = $('#cWtUnsure').checked; if ($('#cWtUnsure').checked) $('#cWt').value = ''; syncCustomPhoto(); });
  ['#cKind', '#cL', '#cW', '#cH'].forEach((id) => $(id).addEventListener('input', () => { syncCustomWeight(); syncCustomPhoto(); }));
  $('#cKind').addEventListener('change', () => { syncCustomWeight(); syncCustomPhoto(); });
  syncCustomWeight(); syncCustomPhoto();
  // ---- multi-item check on the custom item name (Dec 9 2026; round 2) ----
  const multi = { desc: '', choice: '', nudged: false, plan: null, n: null, kind: '' };
  const multiRaw = () => {
    try {
      const n = $('#cName').value.trim();
      if (!n || !window.CADMulti) return null;
      return window.CADMulti.detect(n, { skipSets: !isHungPal({ kind: $('#cKind').value }) }); // furniture and accents already take "set of" and pairs as one item
    } catch (_) { return null; }
  };
  const multiFor = () => { const n = $('#cName').value.trim(); if (multi.choice && multi.desc === n) return null; return multiRaw(); }; // already answered for this exact text
  const wordN = (n) => (['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'][n] || String(n));
  const lineSplit = (n) => { const out = []; for (let left = n; left > 0; left -= MULTI_LINE_MAX) out.push(Math.min(left, MULTI_LINE_MAX)); return out; };
  const paintMulti = () => {
    try {
      const box = $('#cMulti'); if (!box) return;
      const r = multiFor();
      if (!r) { box.innerHTML = ''; return; }
      let head, tail, go = '', extra = '', one = '<button type="button" class="btn ghost" data-multione>It’s just one piece</button>';
      if (r.kind === 'panels') {
        if (r.noun === 'pieces') { head = `This looks like a ${r.n}-piece item.`; tail = ` Do the ${wordN(r.n)} pieces stay joined together as one, or will we deliver and hang them separately?`; }
        else { head = `This looks like ${r.n} panels.`; tail = ` Are the ${wordN(r.n)} panels joined together, or will we deliver and hang them separately?`; }
        go = `Separate: ${r.n} pieces`; extra = '<button type="button" class="btn ghost" data-multijoined>Joined: 1 piece</button>'; one = '';
      } else if (r.kind === 'list') { // different items: never one Qty row with a shared size
        head = r.n ? `Looks like this may be ${r.n} different items.` : 'Looks like this may be more than one item.';
        tail = ' Each item needs its own size and weight, so please add them one at a time.'; go = 'I’ll add them one at a time';
      } else if (r.n && r.n >= 1000) { // too many for an online order: the team quotes it
        head = `Looks like this may be ${r.n} pieces.`; tail = ' That is more than we can add online, so we’ll send it as a quote request and our team will confirm the full count and the price.'; go = 'Send as a quote request';
      } else if (r.n && r.n > 1) {
        const lines = lineSplit(r.n);
        head = `Looks like this may be ${r.n} pieces.`;
        tail = lines.length > 1 ? ` One line holds up to ${MULTI_LINE_MAX}, so we’ll add them as ${lines.length} lines (${lines.join(' + ')}).` : ' Each piece needs its own entry so we can price and protect it correctly.';
        go = `Make this ${r.n} pieces`;
      } else { head = 'Looks like this may be more than one piece.'; tail = ' Each piece needs its own entry so we can price and protect it correctly.'; go = 'Add them one at a time'; }
      box.innerHTML = `<div class="multi-note${multi.nudged ? ' nudge' : ''}" role="status" data-multinote><b>${esc(head)}</b>${esc(tail)}
        <span class="multi-btns"><button type="button" class="btn ghost" data-multisplit>${esc(go)}</button>${extra}${one}</span></div>`;
    } catch (_) { /* ignore */ }
  };
  $('#cName').addEventListener('input', () => { if (multi.desc !== $('#cName').value.trim()) { multi.nudged = false; multi.plan = null; } paintMulti(); });
  $('#cKind').addEventListener('change', paintMulti);
  $('#cMulti').addEventListener('click', (e) => {
    try {
      const b = e.target.closest('[data-multisplit],[data-multione],[data-multijoined]'); if (!b) return;
      const n = $('#cName').value.trim(); const r = multiFor();
      if (b.hasAttribute('data-multione') || b.hasAttribute('data-multijoined')) { if (r) { multi.desc = n; multi.choice = b.hasAttribute('data-multijoined') ? 'joined' : 'one'; multi.n = r.n; multi.kind = r.kind; } multi.nudged = false; paintMulti(); return; }
      if (r && r.n && r.n >= 1000 && r.kind !== 'list') { multi.plan = { lines: [1], n: r.n, kind: r.kind, lead: 0, hold: true }; $('#cAdd').click(); return; }
      if (r && r.n && r.n > 1 && r.kind !== 'list') { multi.plan = { lines: r.kind === 'panels' ? [r.n] : lineSplit(r.n), n: r.n, kind: r.kind, lead: r.kind === 'count' ? r.n : 0 }; $('#cAdd').click(); return; } // Qty N lines; size, weight and type are shared by those pieces
      const f = $('#cName'); f.focus(); f.select(); // mixed list or unclear count: they add the pieces one at a time
    } catch (_) { /* fall back to the normal form */ }
  });
  // The held-for-the-team note above the quote button (a skipped notice): confirm one item, set the quantity, or edit the item.
  document.addEventListener('click', (e) => {
    try {
      const b = e.target.closest && e.target.closest('[data-pmultione],[data-pmultiqty],[data-pmultiedit],[data-pmultipartial],[data-pmultiundo]'); if (!b) return;
      const id = b.dataset.pmultione || b.dataset.pmultiqty || b.dataset.pmultiedit || b.dataset.pmultipartial || b.dataset.pmultiundo;
      const it = S.items.find((x) => x.multiCheck && x.multiCheck.gid === id); if (!it) return;
      if (b.dataset.pmultione) { it.multiCheck.choice = 'one'; renderItems(); scheduleQuote(); return; }
      if (b.dataset.pmultipartial || b.dataset.pmultiundo) { it.multiCheck.partial = !!b.dataset.pmultipartial; renderItems(); scheduleQuote(); return; }
      if (b.dataset.pmultiqty) {
        // Add the missing pieces: raise the Qty on the lines of this item (up to 99 each), then add extra lines for the rest (same details). Never removes anything.
        const want = Math.max(1, Number(b.dataset.n) || 1); it.multiCheck.choice = 'split';
        const grp = S.items.filter((x) => x.multiCheck && x.multiCheck.gid === id);
        let need = want - grp.reduce((a, x) => a + Math.max(1, Number(x.qty) || 1), 0);
        grp.forEach((x) => { const q = Math.max(1, Number(x.qty) || 1); const add = Math.max(0, Math.min(MULTI_LINE_MAX - q, need)); x.qty = q + add; need -= add; syncPanelValue(x); });
        const lastG = grp[grp.length - 1]; let at = S.items.indexOf(lastG);
        while (need > 0 && S.items.length < 60) { const q = Math.min(MULTI_LINE_MAX, need); need -= q; S.items.splice(++at, 0, { ...lastG, uid: uid++, qty: q, catalogId: 'custom-' + uid }); }
        itemsChanged(true); return;
      }
      S.items.splice(S.items.indexOf(it), 1); itemsChanged(true); const f = $('#cName'); if (f) { f.value = it.name; f.focus(); f.dispatchEvent(new Event('input')); f.scrollIntoView({ block: 'center' }); }
    } catch (_) { /* ignore */ }
  });
  $('#cAdd').addEventListener('click', async () => {
    const n = $('#cName').value.trim(); const err = $('#cErr'); const bad = [];
    const mark = (id, isBad) => { $(id).classList.toggle('bad', isBad); if (isBad) bad.push(id); };
    mark('#cName', !n); ['#cL', '#cW', '#cH'].forEach((id) => mark(id, !(cNum(id) > 0)));
    mark('#cWt', asksWeightDraft() && !$('#cWtUnsure').checked && !(cNum('#cWt') > 0));
    const files = [...($('#cPhoto').files || [])];
    const needPhoto = cHeavy() && !files.length && !$('#cLater').checked;
    if (needPhoto) bad.push('#cPhoto');
    if (bad.length) {
      err.hidden = false;
      err.textContent = needPhoto && bad.length === 1 ? 'Heavy or unknown-weight pieces need a photo. Add one, or tick “I’ll send a photo”.' : 'Please add the item name, length, width, height and approximate weight (or tick “Not sure of the weight”).';
      const f = $(bad[0]); if (f && f.focus) f.focus({ preventScroll: true }); return;
    }
    err.hidden = true;
    let mchk = null; let lines = [1];
    try {
      const r = multiFor();
      if (r && !multi.plan && !multi.nudged) { // first Add on a name that reads like several pieces: show the notice and hold once
        multi.nudged = true; paintMulti(); const nb = $('#cMulti [data-multinote]'); if (nb) { nb.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      }
      const gid = multiGid();
      if (r && multi.plan) { mchk = { gid, desc: n.slice(0, 200), text: r.text, n: r.n, min: r.min, kind: r.kind, choice: 'split' }; lines = multi.plan.lines; }
      else if (r) mchk = { gid, desc: n.slice(0, 200), text: r.text, n: r.n, min: r.min, kind: r.kind, choice: 'ignored' }; // a second Add without answering: the order waits for the team
      else if (multi.choice && multi.desc === n) mchk = { gid, desc: n.slice(0, 200), text: n, n: multi.n, kind: multi.kind, choice: multi.choice };
    } catch (_) { mchk = null; lines = [1]; }
    let photos = [];
    if (files.length) {
      const fd = new FormData(); files.slice(0, 10).forEach((f) => fd.append('photos', f));
      $('#cAdd').disabled = true; $('#cAdd').textContent = 'Uploading photo…';
      try { const r = await fetch('/api/upload', { method: 'POST', body: fd }); const j = await r.json(); photos = j.files || []; } catch (_) { photos = []; }
      $('#cAdd').disabled = false; $('#cAdd').textContent = 'Add item';
      if (!photos.length && !$('#cLater').checked) { err.hidden = false; err.textContent = 'The photo didn’t upload. Try again, or tick “I’ll send a photo”.'; return; }
    }
    S.undo = null;
    let nm = n;
    if (mchk && mchk.choice === 'split' && multi.plan && multi.plan.lead) { const lead = n.match(/^(\d{1,3})\s+(\S.*)$/); if (lead && Number(lead[1]) === multi.plan.lead) nm = lead[2]; } // "15 oil paintings" becomes "oil paintings" with Qty 15
    multi.plan = null; multi.n = null; multi.kind = ''; multi.desc = ''; multi.choice = ''; multi.nudged = false;
    lines.forEach((qty) => {
      S.items.push({ uid: uid++, name: nm, kind: kind.value, qty, ...(mchk ? { multiCheck: mchk } : {}), catalogId: 'custom-' + uid, custom: true, thumb: '', dims: '', w: String(cNum('#cL')), d: String(cNum('#cW')), h: String(cNum('#cH')), weight: $('#cWtUnsure').checked ? '' : String(cNum('#cWt')), weightUnsure: $('#cWtUnsure').checked, photos, photoLater: $('#cLater').checked && !photos.length });
    });
    ['#cName', '#cL', '#cW', '#cH', '#cWt', '#cPhoto'].forEach((id) => { $(id).value = ''; $(id).classList.remove('bad'); });
    $('#cWtUnsure').checked = false; $('#cWt').disabled = false; $('#cLater').checked = false; syncCustomWeight(); syncCustomPhoto(); paintMulti();
    itemsChanged(true);
  });
  // item rows
  const rowOf = (el) => { const r = el.closest('.irow'); return r && S.items.find((i) => String(i.uid) === r.dataset.uid); };
  $('#items').addEventListener('click', (e) => {
    if (e.target.closest('[data-undo]')) {
      const u = S.undo; S.undo = null;
      if (u && !S.items.includes(u.item)) S.items.splice(Math.min(u.index, S.items.length), 0, u.item);
      itemsChanged(true); return;
    }
    const it = rowOf(e.target); if (!it) return;
    // Remove takes the piece out at once (totals, dates and the estimate refresh) and offers Undo. Removing the last piece simply
    // empties the list: the order summary clears and Next stays blocked until a piece is added again.
    if (e.target.closest('[data-rm]')) { S.undo = { item: it, index: S.items.indexOf(it) }; S.items = S.items.filter((x) => x !== it); itemsChanged(true); return; }
    const q = e.target.closest('[data-q]'); if (q) { it.qty = Math.max(1, Math.min(99, it.qty + Number(q.dataset.q))); syncPanelValue(it); itemsChanged(true); refreshHolds(); }
  });
  $('#items').addEventListener('input', (e) => {
    const it = rowOf(e.target); const f = e.target.dataset.f; if (!it || !f) return;
    if (f === 'qty') { it.qty = Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)); }
    else it[f] = e.target.value;
    if (f === 'valueTotal' || f === 'qty') syncPanelValue(it);
    if (f === 'qty') { refreshHolds(); $('#itemCount').textContent = S.items.length ? `(${S.items.reduce((s, i) => s + i.qty, 0)})` : ''; } // typed Qty: keep the "Your items (N)" count in step
    if (f === 'value' || f === 'valueTotal') { const vh = e.target.closest('.irow') && e.target.closest('.irow').querySelector('[data-valhint]'); if (vh) vh.textContent = f === 'valueTotal' ? panelHint(it) : valueHint(it); }
    scheduleQuote(); if (f === 'qty') scheduleAvail(); renderCatalog();
  });
  // delivery fields
  ['dName', 'dPhone', 'dEmail', 'dStreet', 'dUnit', 'dCity', 'dState', 'dZip', 'dNotes', 'aFlightsN', 'aFloor', 'aHours', 'aElevStepsN', 'c2Name', 'c2Phone', 'c2Email'].forEach((id) => $('#' + id).addEventListener('input', (e) => {
    e.target.classList.remove('bad');
    if (id === 'dPhone') paintPhoneSoft(true);
    if (id === 'dName' || id === 'dEmail') { const pl = $('#payerLine'); if (pl) pl.innerHTML = payerLineHtml(); }
    if (id === 'dZip' || id === 'dState') { scheduleQuote(); scheduleAvail(); renderDatesVisibility(); }
  }));
  const am = $('#aMode');
  am.innerHTML = '<option value="">Choose…</option>' + CFG.access.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('');
  $('#aFlights').innerHTML = '<option value="">Choose…</option>' + CFG.flights.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('');
  window.syncStairsQ = () => {
    const show = am.value === 'stairs' && !!$('#aFlights').value && !!(S.quote && S.quote.stairsFollowUp);
    $('#aStairsQWrap').hidden = !show;
    if (show && S.draftStairs) { $('#aShape').value = S.draftStairs.shape || ''; $('#aTight').value = S.draftStairs.tight || ''; S.draftStairs = null; }
    else if (!show && S.quote) { $('#aShape').value = ''; $('#aTight').value = ''; }
  };
  const syncAccess = () => {
    const m = am.value; const fl = $('#aFlights').value;
    $('#aFlightsWrap').hidden = m !== 'stairs'; $('#aFlightsNWrap').hidden = !(m === 'stairs' && fl === '4plus'); $('#aFloorWrap').hidden = m !== 'elevator';
    $('#aElevTypeWrap').hidden = m !== 'elevator'; $('#aElevResWrap').hidden = m !== 'elevator';
    $('#aElevStepsWrap').hidden = m !== 'elevator'; $('#aElevStepsNWrap').hidden = !(m === 'elevator' && $('#aElevSteps').value === 'yes');
    syncStairsQ(); scheduleQuote();
  };
  am.addEventListener('change', () => { am.classList.remove('bad'); syncAccess(); });
  $('#aFlights').addEventListener('change', (e) => { e.target.classList.remove('bad'); syncAccess(); });
  $('#aFlightsN').addEventListener('input', scheduleQuote);
  $('#aElevType').addEventListener('change', (e) => e.target.classList.remove('bad'));
  ['aShape', 'aTight'].forEach((id) => $('#' + id).addEventListener('change', (e) => e.target.classList.remove('bad')));
  $('#aElevSteps').addEventListener('change', (e) => { e.target.classList.remove('bad'); syncAccess(); });
  // second client (optional)
  $('#addClient').addEventListener('click', () => { $('#client2').hidden = false; $('#addClient').hidden = true; $('#c2Name').focus(); });
  $('#c2Remove').addEventListener('click', () => { ['c2Name', 'c2Phone', 'c2Email'].forEach((id) => { $('#' + id).value = ''; $('#' + id).classList.remove('bad'); }); $('#client2').hidden = true; $('#addClient').hidden = false; scheduleQuote(); });
  // dates + dedicated boxes (event delegation on the split-screen pair)
  const datesRoot = $('#sec-dates');
  datesRoot.addEventListener('click', (e) => {
    if (e.target.closest('[data-off]')) { e.preventDefault(); return; }
    const dp = e.target.closest('[data-dedpick]');
    if (dp) { if (S.customDate) { S.customDate = false; S.customDateNote = ''; } if (dp.dataset.dedpick === 'pickup') S.pickupDate = dp.dataset.iso; else S.deliveryDate = dp.dataset.iso; S.installFitMsg = ''; scheduleQuote(); renderDays(); renderSummary(); return; }
    const pu = e.target.closest('[data-pu]');
    if (pu) { S.pickupDate = pu.dataset.pu; if (S.deliveryDate && S.deliveryDate < S.pickupDate) { S.deliveryDate = ''; S.deFrom = ''; S.deMore = false; } S.installFitMsg = ''; renderDays(); refreshDelivery(); scheduleQuote(); return; }
    const de = e.target.closest('[data-de]');
    if (de) { S.deliveryDate = de.dataset.de; S.installFitMsg = ''; renderDays(); scheduleQuote(); return; }
    const more = e.target.closest('[data-more]');
    if (more) { S[more.dataset.more + 'More'] = true; renderDays(); return; }
    const back = e.target.closest('[data-back]');
    if (back) { const k = back.dataset.back; S[k + 'From'] = ''; S[k + 'More'] = false; if (k === 'pu') { if (!dedOn('pickup')) S.pickupDate = ''; refreshDates(); } else { if (!dedOn('delivery')) S.deliveryDate = ''; refreshDelivery(); } return; }
    const clr = e.target.closest('[data-clear]');
    if (clr) { const k = clr.dataset.clear; if (k === 'pu') S.pickupDate = ''; else S.deliveryDate = ''; renderDays(); scheduleQuote(); if (k === 'pu' && !dedOn('delivery')) refreshDelivery(); return; }
  });
  datesRoot.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-later]') && t.value) {
      const k = t.getAttribute('data-later'); S[k + 'From'] = t.value; S[k + 'More'] = false;
      if (k === 'pu') { if (!dedOn('pickup')) S.pickupDate = ''; if (!dedOn('delivery')) { S.deliveryDate = ''; S.deFrom = ''; } refreshDates(); } else { if (!dedOn('delivery')) S.deliveryDate = ''; refreshDelivery(); }
      return;
    }
    if (t.matches('[data-dedtoggle]')) { toggleDedicated(t.getAttribute('data-dedtoggle'), t.checked); return; }
    if (t.matches('[data-deddate]')) {
      const side = t.getAttribute('data-deddate');
      if (side === 'pickup') S.pickupDate = t.value; else S.deliveryDate = t.value;
      scheduleQuote(); renderDays(); renderSummary(); return;
    }
    if (t.matches('[data-customdate]')) { S.customDate = t.checked; if (!S.customDate) S.customDateNote = ''; scheduleQuote(); renderDays(); renderSummary(); return; }
  });
  datesRoot.addEventListener('input', (e) => {
    if (e.target.id === 'customDateNote') { S.customDateNote = e.target.value; e.target.classList.remove('bad'); }
  });
  datesRoot.addEventListener('focusout', (e) => { if (e.target.id === 'customDateNote') renderDays(); });
  // summary
  $('#sumBody').addEventListener('change', (e) => { if (e.target.id === 'mc') { S.courtesy = e.target.checked; runQuote(); } });
  $('#sumBody').addEventListener('click', (e) => {
    if (S.submitting) return;
    if (e.target.closest('#staffClear')) { clearStaff(); return; }
    if (e.target.closest('#payMore')) { openChevron('payOpen'); return; }
    if (e.target.id === 'place') place();
    else if (e.target.id === 'sendLink') place('link');
    else if (e.target.closest('#payLaterToggle')) { S.payLaterOpen = !S.payLaterOpen; if (!S.payLaterOpen) { S.payLaterMethod = ''; S.payLaterTried = false; } renderSummary(); const t = $('#payLaterToggle'); if (t) t.focus({ preventScroll: true }); }
    else if (e.target.id === 'payLaterBtn') place('later');
    else if (e.target.closest('[data-wallet]')) place('now', e.target.closest('[data-wallet]').dataset.wallet);
  });
  $('#sumBody').addEventListener('change', (e) => {
    if (e.target.name === 'payer') { S.payer = e.target.value; S.payError = ''; if (S.payer !== 'client') { S.payLaterOpen = false; S.payLaterMethod = ''; S.payLaterTried = false; } renderSummary(); }
    if (e.target.name === 'payLaterMethod') { S.payLaterMethod = e.target.value; renderSummary(); const r = $(`#payLaterPanel input[value="${S.payLaterMethod}"]`); if (r) r.focus({ preventScroll: true }); }
  });
  $('#sumBody').addEventListener('submit', (e) => { if (e.target.id === 'pinForm') submitPin(e); else if (e.target.id === 'staffForm') submitStaff(e); });
  $('#sumBody').addEventListener('input', (e) => {
    if (e.target.id === 'staffCode') { S.staffVal = e.target.value; S.staffMsg = ''; e.target.classList.remove('bad'); const m = $('.sc-msg'); if (m) m.textContent = ''; return; }
    if (e.target.id === 'pinInput') { S.pinVal = e.target.value; e.target.classList.remove('bad'); return; }
    if (e.target.id === 'cardNum') { S.card = e.target.value.replace(/[^\d ]/g, ''); e.target.value = S.card; }
    else if (e.target.id === 'cardExp') S.exp = e.target.value;
    else if (e.target.id === 'cardCvc') S.cvc = e.target.value;
  });
  $('#form').addEventListener('submit', (e) => e.preventDefault());
  $('#form').addEventListener('keydown', (e) => {
    // Enter = Next (Add item inside the custom item form; nothing in the search box; never on the payment screen).
    if (e.key !== 'Enter' || e.isComposing) return;
    const t = e.target;
    if (!t || t.tagName !== 'INPUT' || /^(checkbox|radio|file|button)$/.test(t.type)) return;
    e.preventDefault();
    if (t.closest('#customForm')) { $('#cAdd').click(); return; }
    if (t.id === 'search' || visibleSteps()[stepI] === 'review') return;
    goNext();
  });
  $('#nextBtn').addEventListener('click', goNext);
  $('#backBtn').addEventListener('click', goBack);
  $('#skipLink').addEventListener('click', (e) => { e.preventDefault(); showStep(visibleSteps().indexOf('client')); });
  $('#reviewBody').addEventListener('click', (e) => {
    const yes = e.target.closest('[data-upsell-yes]'); if (yes) { startPalInstall(); return; }
    const no = e.target.closest('[data-upsell-no]'); if (no) { dismissPalInstall(); return; }
    const ed = e.target.closest('[data-upsell-edit]'); if (ed) { editPalInstall(); return; }
    const rm = e.target.closest('[data-upsell-remove]'); if (rm) { removePalInstall(); return; }
    const set = e.target.closest('[data-set]');
    if (set) { applyPalHangSet(set.dataset.uid, set.dataset.set, set.dataset.val); return; }
    const b = e.target.closest('[data-edit]'); if (!b) return; returnToReview = true; showStep(visibleSteps().indexOf(b.dataset.edit));
  });
  $('#reviewBody').addEventListener('change', (e) => {
    if (e.target && e.target.id === 'palWallType') { S.wallType = e.target.value === 'Not sure' ? 'Not sure' : e.target.value; }
    const other = e.target && e.target.getAttribute && e.target.getAttribute('data-hwere-other');
    if (other) { const it = S.items.find((x) => String(x.uid) === String(other)); if (it) it.hangWhereOther = e.target.value; }
    const bottom = e.target && e.target.getAttribute && e.target.getAttribute('data-hang-bottom');
    if (bottom) { const it = S.items.find((x) => String(x.uid) === String(bottom)); if (it) it.hangBottomFt = e.target.value; }
  });
  $('#reviewBody').addEventListener('input', (e) => {
    const other = e.target && e.target.getAttribute && e.target.getAttribute('data-hwere-other');
    if (other) { const it = S.items.find((x) => String(x.uid) === String(other)); if (it) it.hangWhereOther = e.target.value; }
    const bottom = e.target && e.target.getAttribute && e.target.getAttribute('data-hang-bottom');
    if (bottom) { const it = S.items.find((x) => String(x.uid) === String(bottom)); if (it) it.hangBottomFt = e.target.value; }
  });
  window.addEventListener('popstate', (e) => {
    const n = e.state && e.state.palStep; if (n == null || S.submitting) return;
    showStep(Math.min(n, firstProblemStep()), { push: false });
  });
  // Once a screen has shown what's missing, keep it honest as the customer fixes things.
  ['input', 'change', 'click'].forEach((ev) => $('#form').addEventListener(ev, () => setTimeout(refreshStepErrors, 0)));
}

/* ---------- keep the draft across a refresh / accidental back (sessionStorage, this tab only) ---------- */
const DRAFT_KEY = 'palomas-draft';
const DRAFT_FIELDS = ['placedOther', 'dName', 'dPhone', 'dEmail', 'dStreet', 'dUnit', 'dCity', 'dState', 'dZip', 'dNotes', 'aHours', 'aFloor', 'aFlightsN', 'aElevStepsN', 'c2Name', 'c2Phone', 'c2Email', 'aMode', 'aFlights', 'aElevType', 'aElevSteps', 'aShape', 'aTight'];
let draftTimer = 0;
function saveDraft() {
  palCaptureSoon();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    try {
      const f = {}; DRAFT_FIELDS.forEach((id) => { const el = $('#' + id); if (el) f[id] = el.value; });
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ items: S.items, pickup: S.pickup, client2: !$('#client2').hidden, f, uid, step: stepI }));
    } catch (_) { /* storage full or blocked: ignore */ }
  }, 250);
}
function restoreDraft() {
  let d = null; try { d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); } catch (_) { d = null; }
  if (!d || !Array.isArray(d.items)) return 0;
  S.items = d.items.filter((i) => i && typeof i === 'object'); uid = Math.max(uid, d.uid || 1, ...S.items.map((i) => (i.uid || 0) + 1));
  if (d.pickup) { const r = document.querySelector(`input[name=pickup][value="${d.pickup}"]`); if (r) { r.checked = true; S.pickup = d.pickup; document.querySelectorAll('.radio').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked)); } }
  if (d.client2) { $('#client2').hidden = false; $('#addClient').hidden = true; }
  Object.entries(d.f || {}).forEach(([id, v]) => { const el = $('#' + id); if (el && typeof v === 'string' && v) el.value = v; });
  if ($('#placedOther').value) S.placedOther = $('#placedOther').value;
  S.draftStairs = { shape: (d.f || {}).aShape || '', tight: (d.f || {}).aTight || '' };
  $('#aMode').dispatchEvent(new Event('change')); if ($('#aFlights').value) $('#aFlights').dispatchEvent(new Event('change'));
  ['aElevSteps'].forEach((id) => { if ($('#' + id).value) $('#' + id).dispatchEvent(new Event('change')); });
  if (S.items.length) itemsChanged(true); scheduleAvail();
  const old = ['start', 'items', 'client', 'address', 'access', 'notes', 'dates', 'review'];
  const raw = parseInt(d.step, 10) || 0;
  const id = old[raw] || 'start';
  const vis = visibleSteps();
  const mapped = id === 'notes' ? vis.indexOf('address') : vis.indexOf(id);
  return Math.max(0, Math.min(mapped >= 0 ? mapped : 0, vis.length - 2));
}

(async function init() {
  const r = await fetch('/api/palomas/config'); CFG = await r.json();
  if (CFG.pay.testMode) { S.card = '4242 4242 4242 4242'; S.exp = '12 / 34'; S.cvc = '123'; }
  bind(); renderCats(); renderCatalog(); renderItems(); renderSummary();
  const resume = restoreDraft() || 0;
  showStep(Math.min(resume, firstProblemStep()), { push: false });
  ['input', 'change', 'click'].forEach((ev) => document.addEventListener(ev, (e) => { if (e.target && e.target.closest && e.target.closest('#form')) saveDraft(); }));
  window.__CAD_PALOMAS__ = {
    bootReview(patch) {
      Object.assign(S, patch || {});
      const f = (patch && patch.fields) || {};
      Object.entries(f).forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.value = v; });
      if (S.placedBy) { const sel = document.getElementById('placedBy'); if (sel) { sel.value = S.placedBy; S.placedBy = sel.value; } }
      scheduleQuote();
      showStep(visibleSteps().indexOf('review'), { push: false });
    },
    confirm: () => confirmPalInstall(),
  };
})();
})();
