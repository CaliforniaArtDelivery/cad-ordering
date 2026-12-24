/**
 * Durable, idempotent hand-off of every online order to the CAD schedule Google Sheet.
 *
 * Transport: a Google Apps Script web app owned by the CAD account (apps-script/Code.gs). ONE TAB (Chad, Nov 25 2026): the
 * script puts every order straight onto SCHEDULE 2026, the way a team member adds a job: paid orders on their dates (in an
 * empty slot row of that date, or a new row under it), quote / review requests in the PENDING block at the top marked
 * PENDINGJOB / Pending Job, and mock-payment orders marked "TEST ORDER (not a real job)" in Update Notes. No other tabs, no logs.
 * It reads back what it wrote and answers with the row numbers. Idempotent by order ID, so any retry is safe.
 *
 * Env: SHEETS_WEBHOOK_URL, SHEETS_WEBHOOK_SECRET (both required; without them nothing is sent, the queue keeps every order
 * and /api/sync-status reports "not configured"). SHEETS_ALERT_EMAIL (default chadsbotchild@mail.grokbot.com).
 *
 * Queue file: <storage>/data/sheet-sync-queue.json. Retries with backoff forever (until the order is in the sheet);
 * an alert email goes out through the script after the 3rd failed attempt and then every 6 h while still failing.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const schedule = require('./schedule');

const URL_ = () => process.env.SHEETS_WEBHOOK_URL || '';
const SECRET = () => process.env.SHEETS_WEBHOOK_SECRET || '';
const CONTACT_ALERT = 'contact@californiaartdelivery.com';
const DEFAULT_ALERT_TO = 'contact@californiaartdelivery.com, chadsbotchild@mail.grokbot.com';
function alertRecipients() {
  const raw = process.env.SHEETS_ALERT_EMAIL || DEFAULT_ALERT_TO;
  const set = new Set();
  for (const part of String(raw).split(/[,;]+/)) {
    const e = part.trim().toLowerCase();
    if (e.includes('@')) set.add(e);
  }
  set.add(CONTACT_ALERT); // always include the CAD inbox, even when SHEETS_ALERT_EMAIL is overridden
  return [...set].join(', ');
}
const ALERT_TO = alertRecipients;
const QFILE = path.join(require('./storage').dir('data'), 'sheet-sync-queue.json');
const SCALE = Number(process.env.SHEETS_BACKOFF_SCALE || 1); // tests only
const BACKOFF = [0, 5e3, 15e3, 45e3, 120e3, 300e3, 900e3].map((x) => x * SCALE);
const TIMEOUT_MS = 45e3;

let queue = {}; // orderId -> { orderId, event, attempts, nextAt, lastError, doneAt, result, alertedAt }
try { queue = JSON.parse(fs.readFileSync(QFILE, 'utf8')); } catch { queue = {}; }
const persist = () => { try { fs.writeFileSync(QFILE, JSON.stringify(queue)); } catch (e) { console.error('sheet-sync: cannot persist queue', e.message); } };

let getOrder = () => null, listOrders = () => [], onSaved = () => {}, onException = () => {};
let timer = null, running = false;
const stats = { lastSuccessAt: null, lastError: null, lastErrorAt: null };

// ---------- photos (Chad t2122u) ----------
// Every photo the customer uploaded (pieces, hanging spots, stairs, doors, walls, outdoor path) goes to a per-order folder in the
// CAD Google Drive ("CAD Online Order Photos/<order id> <customer>") through the same Apps Script, and the pickup row gets a
// "Photos (N)" link. Render's disk is wiped on restart, so photos are sent with the first schedule write and remembered here.
function photoUrlsOf(o) {
  const out = [];
  const add = (xs) => (Array.isArray(xs) ? xs : []).forEach((u) => { const v = typeof u === 'string' ? u : u && (u.url || u.path); if (v && !out.includes(v)) out.push(v); });
  (o.items || []).forEach((it) => { add(it.photos); add(it.hangPhotos); add(it.wallPhotos); });
  ['pickup', 'dropoff'].forEach((k) => { const a = o[k] || {}; add(a.sitePhotos); add(a.stairPhotos); add(a.doorPhotos); add(a.wallPhotos); add(a.photos); });
  return out;
}
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif' };
async function syncPhotos(o, entry) {
  const urls = photoUrlsOf(o);
  if (!urls.length) return null;
  entry.photo = entry.photo || { sent: [], url: '', missing: [] };
  const dir = require('./storage').dir('uploads');
  for (const u of urls) {
    if (entry.photo.sent.includes(u)) continue;
    const name = path.basename(String(u).split('?')[0]);
    const file = path.join(dir, name);
    if (!/^[\w.-]+$/.test(name) || !fs.existsSync(file)) { if (!entry.photo.missing.includes(u)) entry.photo.missing.push(u); continue; }
    try {
      const j = await post({ action: 'photo', orderId: o.id, test: schedule.isTestOrder(o), customer: (o.contact && o.contact.name) || '', name, mime: MIME[path.extname(name).toLowerCase()] || 'image/jpeg', b64: fs.readFileSync(file).toString('base64') });
      if (j && j.ok) { entry.photo.sent.push(u); entry.photo.url = j.url || entry.photo.url; entry.photo.n = j.count || entry.photo.sent.length; }
      else log({ orderId: o.id, phase: 'photo-fail', error: (j && j.error) || 'not ok' });
    } catch (e) { log({ orderId: o.id, phase: 'photo-fail', error: e.message }); }
  }
  persist();
  return entry.photo.url ? { url: entry.photo.url, n: entry.photo.n || entry.photo.sent.length } : null;
}

function payloadFor(o, event) {
  // Confirmed orders AND quote/review requests both get schedule rows (requests land as PENDING rows on SCHEDULE 2026).
  let legs = [];
  try { legs = schedule.legsForOrder(o); } catch (e) { if (event === 'confirmed') throw e; console.error('sheet-sync: no rows for', o.id, event, e.message); }
  const rows = legs.map(({ row }) => schedule.COLUMNS.map((c) => (row[c] === undefined ? '' : row[c])));
  return {
    action: 'order', orderId: o.id, event, status: o.status, test: schedule.isTestOrder(o),
    columns: schedule.COLUMNS, legs: legs.map((l) => l.leg), rows,
    summary: { client: o.contact && o.contact.name, service: o.service, pickupDate: o.schedule && o.schedule.date, deliveryDate: (o.schedule && o.schedule.deliveryDate) || '', total: o.quote && o.quote.total, createdAt: o.createdAt },
    raw: JSON.stringify(o),
  };
}

// WB-44 (CAD-CHXS4Y): the live spreadsheet is reachable ONLY from the production host. A test order (body.test) never gets live:true even
// when LIVE_PAYMENTS=1, and a process that is not on Render (a local script, a test site) never does either unless its webhook is a
// local mock bridge (127.0.0.1 / localhost: the test suites) or SHEETS_ALLOW_LIVE_LOCAL=1 is set on purpose.
const ORIGIN = () => String(process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_BASE_URL || '').trim();
function liveAllowed(body, url) {
  if (body && body.test === true) return false;
  if (process.env.RENDER || /^1$/.test(String(process.env.SHEETS_ALLOW_LIVE_LOCAL || ''))) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(String(url || ''));
}
// Which apps-script/Code.gs is deployed (Dec 10 2026): a stamped Code.gs adds codeGsVersion to every answer; an older one sends none,
// which is reported as such and never treated as an error. EXPECTED is read from this repo's copy so a mismatch is easy to spot.
const EXPECTED_CODE_GS = (() => { try { const m = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8').match(/var CODE_GS_VERSION = '([^']+)'/); return m ? m[1] : null; } catch (_) { return null; } })();
let codeGs = { version: null, answered: false, seenAt: null };
function noteCodeGsVersion(j) {
  if (!j || typeof j !== 'object' || (j.ok === false && j.error === 'unauthorized')) return;
  const v = typeof j.codeGsVersion === 'string' ? j.codeGsVersion : (typeof j.version === 'string' && j.hello ? j.version : null);
  if (!codeGs.answered || v !== codeGs.version) console.log(`Schedule bridge Code.gs version: ${v || 'none reported (an older Code.gs without a version stamp)'}${EXPECTED_CODE_GS ? `; this site expects ${EXPECTED_CODE_GS}${v === EXPECTED_CODE_GS ? ' (match)' : ' (MISMATCH: paste and redeploy apps-script/Code.gs)'}` : ''}`);
  codeGs = { version: v, answered: true, seenAt: new Date().toISOString() };
}
function codeGsStatus() {
  return { version: codeGs.version || (codeGs.answered ? 'none (older Code.gs, no version stamp)' : 'unknown (bridge not contacted yet)'), expected: EXPECTED_CODE_GS, upToDate: !!codeGs.version && codeGs.version === EXPECTED_CODE_GS, lastSeenAt: codeGs.seenAt };
}
const HTML_RETRY_MS = () => Number(process.env.SHEETS_HTML_RETRY_MS || 3500);
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
function htmlTitleOf(text) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(text || ''));
  return m ? String(m[1]).replace(/\s+/g, ' ').trim().slice(0, 160) : '';
}
function looksLikeHtml(text) {
  const s = String(text || '').trim();
  return /^<!DOCTYPE html/i.test(s) || /^<html[\s>]/i.test(s);
}
function parseJsonBody(text) {
  try { return JSON.parse(text); } catch { return null; }
}
function nonJsonError(status, text) {
  const title = htmlTitleOf(text);
  return new Error(`non-JSON answer (HTTP ${status})${title ? ` title="${title}"` : ''}: ${String(text || '').slice(0, 160)}`);
}
async function readFetch(r) {
  return { status: r.status, text: await r.text(), location: r.headers.get('location'), url: r.url };
}
// Google Apps Script web apps answer POST /exec with HTTP 302 to a one-time
// script.googleusercontent.com URL. Issue 541915738: that echo URL can return
// HTML (HTTP 404 or 200) immediately, then the same URL serves JSON a few
// seconds later. Capture Location, GET it, and if the body is not JSON wait
// ~3.5 s and re-GET before treating the call as a failure. Local mock bridges
// answer JSON on the POST itself (no redirect) and skip this path.
async function post(body) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const live = liveAllowed(body, URL_()) && (require('./live-mode').on() || ((body.action === 'order' || body.action === 'photo') && body.test === false));
    const payload = JSON.stringify({ ...body, secret: SECRET(), origin: ORIGIN(), ...(live ? { live: true } : {}) });
    const headers = { 'Content-Type': 'text/plain;charset=utf-8' };
    const posted = await readFetch(await fetch(URL_(), { method: 'POST', body: payload, headers, redirect: 'manual', signal: ctl.signal }));
    let status = posted.status, text = posted.text, redirectUrl = null;
    if (status >= 300 && status < 400) {
      if (!posted.location) throw new Error(`sheet bridge redirect without Location (HTTP ${status})`);
      redirectUrl = new URL(posted.location, URL_()).href;
      const got = await readFetch(await fetch(redirectUrl, { method: 'GET', redirect: 'follow', signal: ctl.signal }));
      status = got.status; text = got.text;
    }
    let j = parseJsonBody(text);
    if (!j && redirectUrl) {
      const title = htmlTitleOf(text);
      const wait = HTML_RETRY_MS();
      console.error(`sheet-sync: redirect body was not JSON (HTTP ${status}${title ? `, title="${title}"` : ''}); re-GET in ${wait}ms`);
      if (wait > 0) await sleepMs(wait);
      const again = await readFetch(await fetch(redirectUrl, { method: 'GET', redirect: 'follow', signal: ctl.signal }));
      status = again.status; text = again.text;
      j = parseJsonBody(text);
    }
    if (!j) {
      const err = nonJsonError(status, text);
      if (looksLikeHtml(text) || htmlTitleOf(text)) console.error('sheet-sync:', err.message);
      throw err;
    }
    noteCodeGsVersion(j);
    return j;
  } finally { clearTimeout(t); }
}

// A write that already landed (or a PARTIAL ROWS refusal) must not be retried — retries insert more
// untagged stubs and fire another read-back alert each time. Mark the queue entry done and alert once.
function isNonRetryable(msg, j) {
  const m = String(msg || '');
  if (/PARTIAL ROWS/i.test(m)) return true;
  if (j && j.ok === true && j.verified === false && (j.rowsWritten || (j.rows && j.rows.length))) return true;
  return false;
}

// Every confirmed order must come back with exactly the number of rows we sent; anything else is a failure and is retried.
function checkResult(p, j) {
  if (!j || j.ok !== true) {
    const err = new Error('sheet script said: ' + ((j && j.error) || 'not ok'));
    err.nonRetryable = isNonRetryable(err.message, j);
    err.result = j || null;
    throw err;
  }
  if (p.event === 'confirmed' && !(j.rowsWritten === p.rows.length || (j.duplicate && j.rowCount === p.rows.length))) {
    const err = new Error(`row count mismatch: sent ${p.rows.length}, sheet reports ${j.rowsWritten}/${j.rowCount}`);
    err.nonRetryable = isNonRetryable(err.message, j);
    err.result = j;
    throw err;
  }
  if (p.event === 'confirmed' && j.verified !== true && !j.duplicate) {
    const err = new Error('read-back verification failed: ' + (j.verifyDetail || 'unknown'));
    err.nonRetryable = isNonRetryable(err.message, j);
    err.result = j;
    throw err;
  }
  if (p.event !== 'confirmed' && p.rows.length && j.verified === false && !j.duplicate) {
    const err = new Error('read-back verification failed: ' + (j.verifyDetail || 'unknown'));
    err.nonRetryable = isNonRetryable(err.message, j);
    err.result = j;
    throw err;
  }
  return j;
}

// Client email through the same Apps Script (MailApp, sent as the CAD Google account: contact@californiaartdelivery.com).
// html (optional): sent as the HTML part by bridge versions that support it; older bridges ignore it and send the plain text.
async function mail(to, subject, body, html) {
  if (!(URL_() && SECRET())) return { ok: false, error: 'sheet bridge not configured' };
  try { const j = await post({ action: 'alert', to, subject, body, ...(html ? { html, name: 'California Art Delivery' } : {}) });
    if (j && j.ok === true && j.sent === false) return { ok: false, error: j.rateLimited ? 'rate-limited' : (j.error || 'not sent') }; return j && j.ok === true ? { ok: true } : { ok: false, error: (j && j.error) || 'not ok' }; } catch (e) { return { ok: false, error: e.message }; }
}
async function alert(subject, body) {
  if (!(URL_() && SECRET())) return { ok: false, error: 'sheet bridge not configured' };
  try {
    const to = alertRecipients();
    const j = await post({ action: 'alert', to, subject, body });
    if (j && j.ok === true && j.sent === false) return { ok: false, error: j.rateLimited ? 'rate-limited' : (j.error || 'not sent'), to };
    if (j && j.ok === true) return { ok: true, to };
    return { ok: false, error: (j && j.error) || 'not ok', to };
  } catch (e) {
    console.error('sheet-sync: alert failed:', e.message);
    return { ok: false, error: e.message };
  }
}

// Everything the team needs to put an order on the schedule by hand, in plain text (used in the failure alert).
function orderDigest(o) {
  const sc = o.schedule || {}, c = o.contact || {}, q = o.quote || {};
  const addr = (a) => (a && a.street ? [a.street, a.unit, a.city, a.state, a.zip].filter(Boolean).join(', ') : '');
  const lines = [
    `Client: ${c.name || ''} | ${c.email || ''} | ${c.phone || ''}`,
    `Service: ${o.serviceLabel || o.service || ''}${o.partnerOrder ? ' (Paloma\u2019s partner order)' : ''}`,
    `Status: ${o.status || ''}${o.payment ? ` | payment ${o.payment.method || ''} ${o.payment.status || ''} $${Number(o.payment.amount || 0).toFixed(2)} ref ${o.payment.ref || ''}` : ''}`,
    `Date(s): ${sc.date || 'none'}${sc.deliveryDate ? ' / delivery ' + sc.deliveryDate : ''} | windows ${sc.timePref || ''}${sc.deliveryTimePref ? ' / ' + sc.deliveryTimePref : ''}`,
    `Pickup: ${addr(o.pickup)}`, `Delivery: ${addr(o.dropoff)}`,
    `Total: $${Number(q.total || 0).toFixed(2)} | due now $${Number(q.dueNow || 0).toFixed(2)}`,
  ];
  try { lines.push('Pieces:', ...(o.items || []).map((it, i) => `  ${i + 1}. ${require('./itemtypes').pieceDetail(it, i)}`)); } catch (_) {}
  if (o.notes) lines.push(`Notes: ${String(o.notes).slice(0, 800)}`);
  if (o.multiItemCheck && o.multiItemCheck.dismissed) lines.push(`CHECK PIECE COUNT: ${String(o.multiItemCheck.text || '').slice(0, 600)}`);
  return lines.join('\n');
}
async function attempt(entry) {
  const o = getOrder(entry.orderId);
  if (!o) { entry.doneAt = new Date().toISOString(); entry.result = { skipped: 'order no longer exists' }; return; }
  const p = payloadFor(o, entry.event);
  entry.attempts += 1;
  // Photos never block the schedule write: a failed upload is retried with the next attempt or the next event.
  if (entry.event !== 'payment') { try { const ph = await syncPhotos(o, entry); if (ph) p.photos = ph; } catch (e) { console.error('sheet-sync photos', e.message); } }
  try {
    log({ orderId: entry.orderId, event: entry.event, attempt: entry.attempts, phase: 'send', rows: p.rows.length });
    const j = checkResult(p, await post(p));
    log({ orderId: entry.orderId, attempt: entry.attempts, phase: 'ok', tab: j.tab, firstRow: j.firstRow, duplicate: !!j.duplicate });
    entry.doneAt = new Date().toISOString(); entry.result = { tab: j.tab, firstRow: j.firstRow, rows: j.rowsWritten ?? j.rowCount, duplicate: !!j.duplicate, test: !!j.test, rowNums: j.rows || null }; entry.lastError = null;
    stats.lastSuccessAt = entry.doneAt;
    if (entry.failAlerts && !entry.recoveredAlertAt) {
      entry.recoveredAlertAt = entry.doneAt;
      alert(`${schedule.isTestOrder(o) ? '[TEST] ' : ''}Resolved: online order ${entry.orderId} is now on the SCHEDULE`, `Order ${entry.orderId} reached the ${j.tab || 'SCHEDULE'} tab after ${entry.attempts} attempts (first row ${j.firstRow || '?'}). No hand entry is needed. If it was already added by hand, please delete one of the two copies.`);
    }
    try { if (entry.event === 'confirmed') { require('./holds').release(entry.orderId); onSaved(entry.orderId, entry.result); } /* a quote_request log entry must NOT free the date the team is holding */ } catch (e) { console.error('sheet-sync onSaved', e.message); }
  } catch (e) {
    log({ orderId: entry.orderId, attempt: entry.attempts, phase: 'fail', error: e.message });
    entry.lastError = e.message; stats.lastError = e.message; stats.lastErrorAt = new Date().toISOString();
    console.error(`sheet-sync: ${entry.orderId} attempt ${entry.attempts} failed: ${e.message}`);
    const stop = e.nonRetryable || isNonRetryable(e.message, e.result);
    if (stop) {
      entry.doneAt = new Date().toISOString();
      entry.result = { stopped: true, verified: false, error: e.message, tab: e.result && e.result.tab, firstRow: e.result && e.result.firstRow, rows: e.result && e.result.rows };
      if (!entry.alertedAt) {
        entry.alertedAt = new Date().toISOString();
        try { onException(entry.orderId, entry); } catch {}
        alert(`ALERT: online order ${entry.orderId} needs a hand fix on the schedule sheet`, `Order ${entry.orderId} (${entry.event}) wrote to the CAD schedule sheet but verification failed.\nLast error: ${e.message}\nThe server is NOT retrying, so it will not insert more blank rows or send repeated read-back alerts. Please fix the existing row(s) by hand (full order details: the admin page).`);
      }
      return;
    }
    entry.nextAt = Date.now() + (BACKOFF[Math.min(entry.attempts, BACKOFF.length - 1)] || 900e3);
    // Sheet-write failure recovery (round table, Nov 29 2026): a paid booking or a quote request that fails to reach the SCHEDULE alerts
    // the CAD inbox on the FIRST failure, with every detail needed to enter it by hand (Render's disk is not permanent, so the email is
    // the durable copy). Retries continue; a reminder goes every 6 h while it still fails, and a "now on the schedule" note when it lands.
    const important = entry.event === 'confirmed' || entry.event === 'quote_request';
    const firstAlert = important ? entry.attempts >= 1 : entry.attempts >= 3;
    if (firstAlert && (!entry.alertedAt || Date.now() - Date.parse(entry.alertedAt) > 6 * 3600e3 * (SCALE || 1))) {
      entry.alertedAt = new Date().toISOString();
      entry.failAlerts = (entry.failAlerts || 0) + 1;
      try { onException(entry.orderId, entry); } catch {}
      const what = entry.event === 'confirmed' ? 'PAID booking' : entry.event === 'quote_request' ? 'quote request' : 'payment update';
      alert(`${schedule.isTestOrder(o) ? '[TEST] ' : ''}ALERT: online ${what} ${entry.orderId} is NOT on the SCHEDULE yet`, `Order ${entry.orderId} (${what}) could not be written to the CAD SCHEDULE (attempt ${entry.attempts}).\nLast error: ${e.message}\n\nThe server keeps retrying automatically and will email "now on the SCHEDULE" when it lands. If that email has not arrived within 1 hour, please add the job by hand and put the order number ${entry.orderId} in Update Notes.\n\n${orderDigest(o)}`);
    }
  }
}

async function pump() {
  if (running) return; running = true;
  try {
    if (!URL_() || !SECRET()) return;
    for (const entry of Object.values(queue)) {
      if (entry.doneAt || (entry.nextAt && entry.nextAt > Date.now())) continue;
      await attempt(entry); persist();
    }
  } finally { running = false; }
}

function enqueue(orderId, event = 'confirmed') {
  const k = event === 'confirmed' ? orderId : `${orderId}:${event}`;
  // A payment update can happen more than once (e.g. ACH processing -> paid): a finished one is replaced by a fresh entry.
  if (queue[k] && event === 'payment' && queue[k].doneAt) delete queue[k];
  if (!queue[k]) { queue[k] = { orderId, event, attempts: 0, nextAt: 0, createdAt: new Date().toISOString() }; persist(); }
  setImmediate(() => pump().catch((e) => console.error('sheet-sync pump', e.message)));
  return queue[k];
}

function start({ orders, find, saved, exception }) {
  listOrders = orders; getOrder = find; if (saved) onSaved = saved; if (exception) onException = exception;
  // Reconcile after a restart: every confirmed order must have a queue entry; every unfinished entry gets retried now.
  const recent = Date.now() - 7 * 864e5; // old test data in a fresh checkout is not replayed
  for (const o of listOrders()) if (o.status === 'confirmed' && !queue[o.id] && Date.parse(o.createdAt) >= recent) enqueue(o.id, 'confirmed');
  for (const e of Object.values(queue)) if (!e.doneAt) e.nextAt = 0;
  persist();
  if (!timer) { timer = setInterval(() => pump().catch(() => {}), Number(process.env.SHEETS_PUMP_MS || 20e3)); timer.unref(); }
  pump().catch(() => {});
}

function status() {
  const all = Object.values(queue);
  const pending = all.filter((e) => !e.doneAt);
  return {
    configured: !!(URL_() && SECRET()), total: all.length, synced: all.length - pending.length, pending: pending.length,
    pendingOrders: pending.map((e) => ({ orderId: e.orderId, event: e.event, attempts: e.attempts, lastError: e.lastError })),
    lastSuccessAt: stats.lastSuccessAt, lastError: stats.lastError, lastErrorAt: stats.lastErrorAt,
    codeGs: codeGsStatus(),
  };
}

// Pull-style helpers used by sheet-days and the verifier.
// Only confirmed money belongs in "paid orders missing from SCHEDULE 2026".
// Zelle "Payment Requested" (zelle_requested) and ACH still processing are not paid.
// A Zelle order is paid only after someone marks it received (status paid).
// Cancelled, refunded, test-flagged, and payer names with the word TEST are skipped.
function confirmedPaid(o) {
  const p = o && o.payment;
  if (!p || String(p.status || '') !== 'paid') return false;
  if (schedule.isMockPayment(o)) return false;
  const method = String(p.method || '');
  if (method === 'zelle') return true;
  return method === 'card' || method === 'ach' || /^stripe/.test(method) || /apple|google/i.test(method);
}
function reconcileSkip(o) {
  if (!o || o.status !== 'confirmed') return true;
  if (o.status === 'cancelled' || o.cancelled === true || o.refunded === true) return true;
  if (o.refund && (o.refund.amount != null || o.refund.at || o.refund.method)) return true;
  if (o.test === true || schedule.isTestOrder(o)) return true;
  if (schedule.isTestName((o.contact || {}).name)) return true;
  if (schedule.isMockPayment(o)) return true;
  return !confirmedPaid(o);
}
function reconcileIds(orders) {
  return (orders || []).filter((o) => !reconcileSkip(o)).map((o) => o.id);
}
// Ids the current schedule script must still be told about so a row it already
// has is not called "a row without an order". Unpaid Zelle requests that were
// never written are left out, so they are not "paid orders missing".
function scheduleAnchorIds(orders) {
  return (orders || []).filter((o) => {
    if (!o || o.status !== 'confirmed') return false;
    if (o.cancelled === true || o.refunded === true) return false;
    if (o.refund && (o.refund.amount != null || o.refund.at || o.refund.method)) return false;
    if (o.test === true || schedule.isTestOrder(o) || schedule.isTestName((o.contact || {}).name)) return false;
    if (schedule.isMockPayment(o)) return false;
    return confirmedPaid(o) || o.scheduleStatus === 'saved';
  }).map((o) => o.id);
}

// Known [TEST] bookings that still alert "Amount Due CHANGED after booking" even when they are gone from the stored
// orders file, or are stored without a test flag. Same idea as lib/order-corrections.js: a fixed id list, never a real order.
const KNOWN_TEST_VERIFY_IDS = ['CAD-WRL91G', 'CAD-WRL9RD', 'CAD-WRWJ6G'];

// The independent verifier (Apps Script verifyAll, every 30 min) emails "ALERT: online-order check found N problem(s) on the schedule"
// when an order it saved at booking time later has a missing or edited schedule row. It knows nothing about cancellations: when a
// cancelled or refunded booking's row is removed from SCHEDULE 2026 it screams MISSING every 12 h forever, and a TEST booking whose
// row is hand-repaired screams "CHANGED". Ids returned here are told to the script's existing forgetVerify action so it drops its
// saved booking for them. Real, confirmed-paid (or still-active unpaid) orders are never in this list.
function verifierForgetIds(orders) {
  const ids = (orders || []).filter((o) => {
    if (!o || !o.id) return false;
    if (!(o.status === 'confirmed' || o.status === 'cancelled' || o.cancelled === true || o.scheduleStatus)) return false;
    if (o.status === 'cancelled' || o.cancelled === true || o.refunded === true) return true;
    if (o.refund && (o.refund.amount != null || o.refund.at || o.refund.method)) return true;
    return o.test === true || schedule.isTestOrder(o) || schedule.isTestName((o.contact || {}).name);
  }).map((o) => o.id);
  for (const id of KNOWN_TEST_VERIFY_IDS) if (!ids.includes(id)) ids.push(id);
  return ids;
}
const forgetSentAt = {};
const FORGET_EVERY_MS = 6 * 3600e3, FORGET_CHUNK = 25;
// Sends each id at most once per FORGET_EVERY_MS (a later payment update can recreate the script's saved state). Never throws.
async function forgetVerifierState(orders, { callFn = call, now = Date.now(), everyMs = FORGET_EVERY_MS } = {}) {
  const ids = verifierForgetIds(orders).filter((id) => !(forgetSentAt[id] && now - forgetSentAt[id] < everyMs));
  const out = { ids: ids.length, removed: [], error: null };
  for (let i = 0; i < ids.length; i += FORGET_CHUNK) {
    const chunk = ids.slice(i, i + FORGET_CHUNK);
    try {
      const j = await callFn({ action: 'forgetVerify', orderIds: chunk });
      if (!j || j.ok !== true) throw new Error('sheet script said: ' + ((j && j.error) || 'not ok'));
      chunk.forEach((id) => { forgetSentAt[id] = now; });
      (j.results || []).forEach((r) => { if (/verifier state removed/.test(String(r))) out.removed.push(String(r)); });
    } catch (e) { out.error = e.message; break; }
  }
  return out;
}
const _resetForgetForTests = () => { for (const k of Object.keys(forgetSentAt)) delete forgetSentAt[k]; };

async function call(body) { if (!URL_() || !SECRET()) throw new Error('sheet webhook not configured'); return post(body); }
async function pumpNow() { return pump(); }
const configured = () => !!(URL_() && SECRET());
const log = (rec) => { try { fs.appendFileSync(path.join(path.dirname(QFILE), 'sheet-sync-attempts.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...rec }) + '\n'); } catch {} };
const _resetForTests = (q = {}) => { queue = q; };

module.exports = { codeGsStatus, noteCodeGsVersion, EXPECTED_CODE_GS, liveAllowed, orderDigest, photoUrlsOf, syncPhotos, configured, alert, mail, enqueue, start, status, call, pumpNow, payloadFor, checkResult, isNonRetryable, reconcileIds, scheduleAnchorIds, confirmedPaid, reconcileSkip, verifierForgetIds, forgetVerifierState, KNOWN_TEST_VERIFY_IDS, _resetForgetForTests, _resetForTests, QFILE, alertRecipients, CONTACT_ALERT, htmlTitleOf, looksLikeHtml };
