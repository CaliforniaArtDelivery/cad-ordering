/**
 * Go-live safeguards (Chad t2162u, round table CAD-GOLIVE-ROUNDTABLE-001):
 *  1. qaMarkers / liveCheckoutBlock: a QA-marked order can never create a LIVE Stripe Checkout Session. This check ignores
 *     TEST_ONLY_MOCK_AS_LIVE and every other test switch on purpose; it only looks at the order itself.
 *     After go-live (LIVE_PAYMENTS=1) a test order (testMarkers) is not refused: it gets the no-charge test checkout
 *     (liveTestCheckout) and goes to the TEST copy of the sheet. Only real orders reach Stripe.
 *  3. Stripe event ledger: each webhook event id is processed once (duplicate deliveries do nothing and send no alerts).
 *  2. freshSchedule: before a booking or a checkout, the schedule calendar is re-read from the real SCHEDULE when it is older than
 *     a minute, so a date Samantha closed after the customer opened the page is refused at submission.
 */
const fs = require('fs');
const path = require('path');

// ---------- 1. QA markers ----------
// RULES (Chad t550u, Dec 10 2026; CAD-HEIGZL; Dot's review):
//  1. GUESSED markers never switch a live order into test mode: a fake-looking phone (555, all-same digits, 1234567890), the word
//     "test" in a name, an example.com address or notes text on their own change nothing. They only raise a "suspicious order" alert.
//  2. Only an EXPLICIT, SERVER-VERIFIED staff signal does (Dot's second review, Dec 10 2026: a team email plus "TEST ORDER" typed into a
//     public form is not staff authentication). Staff open the site with a staff test link (#staffTest=<token>, URL fragment); the server compares
//     the token with the STAFF_TEST_TOKEN env var (constant time, 24+ characters) when the order is created and stores
//     order.staffTest = true. Unset, short or wrong token = a normal real order (fail closed). A client can never set staffTest itself.
//     (The team discount codes live in config.js in the repo and Paloma's staff code is a short shared word, so neither is used here.
//     The team codes keep their own existing behaviour: $1 real charge or $0 booking, both on the TEST copy.)
//     A team / QA email + "TEST ORDER" without the token is only "suspicious": real checkout, one alert with "Likely team test".
//  3. Only the paying customer's own fields count (name, email, phone, notes, and the separate payer's when someone else pays).
//     The recipient, pickup contact, second client and partner record never do. Paloma's raw request body keeps its client in
//     "delivery" (stored as order.contact).
const TEAM_DOMAIN_RE = /@(californiaartdelivery|lockedinmethod)\.(com|co)$/i;
/** A team or QA address: the two team domains plus every QA pattern lib/schedule knows (qa-, smoke., dot-qa, test@, example.com ...). */
function isTeamOrQaEmail(e) { const s = String(e || '').trim(); return !!s && (TEAM_DOMAIN_RE.test(s) || require('./schedule').isTestEmail(s)); }
/** Fields that belong to the paying customer: [{ field, kind: 'name'|'email'|'phone'|'notes', value }]. */
function payerFields(o) {
  const out = [];
  if (!o || typeof o !== 'object') return out;
  const add = (field, kind, value) => { if (typeof value === 'string' ? value.trim() : value) out.push({ field, kind, value: String(value) }); };
  const c = o.contact || {}, d = o.delivery || {};
  add('customer name', 'name', c.name); add('customer email', 'email', c.email); add('customer phone', 'phone', c.phone);
  add('customer name', 'name', d.name); add('customer email', 'email', d.email); add('customer phone', 'phone', d.phone);
  if (o.payer === 'other' && !o.partnerOrder && o.payerOther) {
    const p = o.payerOther;
    add('payer name', 'name', p.name); add('payer email', 'email', p.email); add('payer phone', 'phone', p.phone);
  }
  if (typeof o.notes === 'string') add('notes', 'notes', o.notes);
  if (o.customDate && typeof o.customDate.note === 'string') add('date request note', 'notes', o.customDate.note);
  if (o.schedule && typeof o.schedule.customDateNote === 'string') add('date request note', 'notes', o.schedule.customDateNote);
  if (typeof d.notes === 'string') add('notes', 'notes', d.notes);
  return out;
}
/** GUESSED markers on the payer's own fields: [{ marker, field, value }]. Never changes how an order is paid; used for the suspicious-order alert. */
function guessedMarkerHits(o) {
  const S = require('./schedule');
  const hits = [];
  for (const f of payerFields(o)) {
    if (f.kind === 'email' && S.isTestEmail(f.value)) hits.push({ marker: 'test-looking email ' + f.value.trim().toLowerCase(), field: f.field, value: f.value.trim() });
    else if (f.kind === 'phone' && S.isTestPhone(f.value)) hits.push({ marker: 'placeholder-looking phone', field: f.field, value: f.value.trim() });
    else if (f.kind === 'name' && S.isTestName(f.value)) hits.push({ marker: 'the word "test" in the name', field: f.field, value: f.value.trim() });
    if (f.kind === 'notes' || f.kind === 'name') {
      if (/\bnot a real job\b/i.test(f.value)) hits.push({ marker: '"not a real job" note', field: f.field, value: f.value.trim().slice(0, 120) });
      if (/\bTEST ORDER\b/i.test(f.value)) hits.push({ marker: 'TEST ORDER note', field: f.field, value: f.value.trim().slice(0, 120) });
    }
  }
  return hits;
}
const STAFF_MARKER = 'staff test link (server-verified STAFF_TEST_TOKEN)';
/** True only when STAFF_TEST_TOKEN is set (24+ characters) and the given token matches it. Constant time. Fails closed. */
function staffTokenOk(tok) {
  const want = String(process.env.STAFF_TEST_TOKEN || '').trim();
  if (want.length < 24 || typeof tok !== 'string' || !tok.trim()) return false;
  const crypto = require('crypto');
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(tok.trim()), h(want));
}
/** The explicit staff signal: order.staffTest, which only the server sets (after staffTokenOk at creation). [] otherwise. */
function staffTestHits(o) {
  return o && o.staffTest === true ? [{ marker: STAFF_MARKER, field: 'staff test link', value: 'token verified by the server when the order was created' }] : [];
}
function qaMarkers(o) {
  const out = [];
  if (!o || typeof o !== 'object') return out;
  if (o.qa === true || o.qaMarked === true) out.push('order flagged QA at creation');
  if (o.payment && (/^mock/.test(String(o.payment.method || '')) || /^mock_/.test(String(o.payment.ref || '')))) out.push('mock payment');
  staffTestHits(o).forEach((h) => out.push(h.marker));
  if (o.qaChecker === true) out.push(require('./qa-checker').MARKER);
  return [...new Set(out)];
}
const isQa = (o) => qaMarkers(o).length > 0;
// The explicit staff test signal only (see the RULES above): order.staffTest, set by the server after a valid staff test link token.
// A stored or client-sent qa flag and an earlier mock payment are NOT enough on their own, so nobody can get a free booking by
// sending a flag: an order flagged that way with no real marker still cannot open a live checkout (liveCheckoutBlock) and gets a 403.
const NON_DATA = new Set(['order flagged QA at creation', 'mock payment']);
function testMarkers(o) { return qaMarkers(o).filter((m) => !NON_DATA.has(m)); }
/** Live payments on + a test order (Chad, Nov 30 2026: the team keeps testing after go-live): the no-charge test checkout, never Stripe. */
function liveTestCheckout(o, live) { return (!!live && testMarkers(o).length > 0) || !!(o && o.qaChecker === true); }
const QA_PAY_MSG = 'This order is marked as a test, so it can’t be paid online. Nothing was charged.';
/** Reason string when a live Checkout Session must not be created for this order; '' when it may. */
function liveCheckoutBlock(o, live) {
  if (!live) return '';
  const m = qaMarkers(o);
  return m.length ? 'QA-marked order (' + m.join(', ') + ')' : '';
}

// ---------- 3. Stripe webhook event ledger ----------
const LEDGER = () => path.join(require('./storage').dir('data'), 'stripe-events.json');
const KEEP_MS = 45 * 864e5;
let ledger = null;
function loadLedger() {
  if (ledger) return ledger;
  try { ledger = JSON.parse(fs.readFileSync(LEDGER(), 'utf8')) || {}; } catch { ledger = {}; }
  return ledger;
}
function saveLedger() {
  const now = Date.now();
  for (const [k, v] of Object.entries(ledger)) if (now - Date.parse(v.at) > KEEP_MS) delete ledger[k];
  try { fs.writeFileSync(LEDGER(), JSON.stringify(ledger)); } catch (e) { console.error('stripe event ledger: cannot save', e.message); }
}
/** true the first time an event id is seen (and records it); false for a duplicate delivery. */
function claimEvent(evt) {
  const id = evt && evt.id; if (!id) return true;
  const L = loadLedger();
  if (L[id]) return false;
  L[id] = { at: new Date().toISOString(), type: evt.type || '' };
  saveLedger();
  return true;
}
function releaseEvent(evt) { const L = loadLedger(); if (evt && evt.id && L[evt.id]) { delete L[evt.id]; saveLedger(); } }
const _resetLedgerForTests = () => { ledger = {}; try { fs.unlinkSync(LEDGER()); } catch {} };

// ---------- 2. fresh schedule before booking / checkout ----------
const SUBMIT_MAX_AGE_MS = () => Number(process.env.SUBMIT_SCHEDULE_MAX_AGE_MS || 60e3);
const REFRESH_WAIT_MS = () => Number(process.env.SUBMIT_SCHEDULE_WAIT_MS || 12e3);
let inflight = null;
/**
 * Re-reads the schedule calendar when it is older than a minute. Answers { ok, refreshed, ageMs }.
 * ok=false only when a bridge (or local fixture) exists but no calendar younger than 30 minutes could be read: the caller refuses
 * to book or charge (fail closed). With no bridge at all (local dev, unit tests) there is nothing to re-read and ok=true.
 */
async function freshSchedule() {
  const SD = require('./sheet-days');
  const sync = require('./sheets-sync');
  const hasSource = process.env.CAD_QA_SANDBOX === '1'
    ? require('./sheet-days')._sandboxCalendarConfigured()
    : sync.configured() || (process.env.SHEET_DAYS_FIXTURE && process.env.NODE_ENV !== 'production');
  if (!hasSource) return { ok: true, refreshed: false, ageMs: SD.ageMs(), source: 'none' };
  let refreshed = false;
  if (SD.ageMs() > SUBMIT_MAX_AGE_MS()) {
    if (!inflight) inflight = Promise.resolve().then(() => SD.refresh()).finally(() => { inflight = null; });
    await Promise.race([inflight.catch(() => {}), new Promise((r) => setTimeout(r, REFRESH_WAIT_MS()).unref())]);
    refreshed = true;
  }
  const age = SD.ageMs();
  return { ok: age <= SD.FRESH_MS, refreshed, ageMs: age };
}
const SCHEDULE_UNAVAILABLE_MSG = 'We couldn’t confirm that date against our live schedule just now. Nothing was charged. Please try again in a minute.';
const PICK_AGAIN_MSG = 'That date or time is no longer open on our schedule. Nothing was charged. Please pick another date.';
// Date / route-day / window errors from scheduleErrors that mean "this choice is no longer valid on the schedule".
const STALE_RE = /^(FULL:|an available route day|an available delivery route day|a date in the future|another date|another delivery date|a delivery day that matches|a delivery date on or after|pickup date:|delivery date:|install date:)/;
const staleDateError = (errs) => (errs || []).find((e) => STALE_RE.test(String(e)));
// "Pick again" only when the date is the whole problem; anything else (a weight limit, a missing field) keeps its own message.
const onlyDateErrors = (errs) => !!(errs && errs.length) && errs.every((e) => STALE_RE.test(String(e)));

module.exports = { staffTokenOk, qaMarkers, isQa, testMarkers, guessedMarkerHits, staffTestHits, payerFields, isTeamOrQaEmail, TEAM_DOMAIN_RE, STAFF_MARKER, liveTestCheckout, liveCheckoutBlock, QA_PAY_MSG, claimEvent, releaseEvent, _resetLedgerForTests, freshSchedule, SCHEDULE_UNAVAILABLE_MSG, PICK_AGAIN_MSG, staleDateError, onlyDateErrors, STALE_RE };
