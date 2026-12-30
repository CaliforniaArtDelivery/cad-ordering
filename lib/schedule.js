/**
 * Writes orders to a LOCAL schedule file using the exact columns of
 * CAD's Google Sheet tab "SCHEDULE 2026" (header row 2, columns A–AJ).
 * Nothing here touches the real Google Sheet.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { sheetDate, regionFor, zoneFor, dayInfo, availableDays } = require('./scheduling');
const { SERVICES } = require('./pricing');
const ACCESS = require('../public/access');
const { typeLabel, framingText, hangText, piecesOf, expandPieces, pieceLabel } = require('./itemtypes');

const COLUMNS = [
  'Job Completion', 'Date', 'Time Load: ) = 15 min driving, | = 15 min stop time, 10 hr max pr day', 'Driver', 'Route',
  'JOB TYPE', 'Job Assignments', 'TOWN REF', 'Update Status', 'Update Notes', 'Arrival Time Window', 'Arrival Time',
  'Item(s) and dimensions, weight, value, etc-', 'PU Address & City', 'PU Business Name', 'PU Contact Name', 'PU Contact Phone #',
  'PU Notes', 'Pickup Helper Status', 'PU Hired Help Notes', 'DE Address & City', 'DE Business Name', 'DE Contact Name',
  'DE Contact Phone #', 'DE Notes (stairs etc.)', 'Delivery Helper Status', 'DEL Hired Help Notes',
  'Delivery Confirmation Update (For Palomas, Caldwell Snyder, & Aerena)', 'Delivery Confirmation Notes',
  "Who's paying?", 'Amount Due', 'Payment Status', 'Amount Paid', 'Pymnt method', 'Payment Notes',
];
const LETTERS = COLUMNS.map((_, i) => (i < 26 ? '' : 'A') + String.fromCharCode(65 + (i % 26)));


// Team format (Chad t2122u): towns and streets in Title Case when typed all lower / all upper; US phones as 818-555-0142.
const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'of', 'and']);
function tidyCase(v) {
  const t = String(v || '').trim().replace(/\s+/g, ' ');
  if (!t || (t !== t.toLowerCase() && t !== t.toUpperCase())) return t;
  return t.toLowerCase().split(' ').map((w, i) => {
    if (i > 0 && SMALL.has(w)) return w;
    if (/^\d/.test(w)) return w; // 1st, 2nd, 101
    if (/^(ne|nw|se|sw|po)$/.test(w)) return w.toUpperCase();
    return w.replace(/(^|[-'.\/(])([a-z])/g, (_, a, b) => a + b.toUpperCase());
  }).join(' ');
}
function tidyPhone(v) {
  const raw = String(v || '').trim();
  let d = raw.replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : raw;
}
const addrLine = (a) => (a && a.street ? [tidyCase(a.street), tidyCase(a.city), [String(a.state || 'CA').toUpperCase(), a.zip].filter(Boolean).join(' '), a.country && !/^(us|usa|united states)/i.test(a.country) ? a.country : ''].filter(Boolean).join(', ') : '');
const formatAccessNotes = (a) => {
  if (!a || !a.street) return '';
  const bits = [];
  if (a.hours) bits.push(`Hours: ${a.hours}`);
  if (ACCESS.needsReview(a)) bits.push('ACCESS REVIEW: customer not sure, CAD to confirm access before the job');
  bits.push(...ACCESS.summary(a).filter((x) => !/^Access not sure/.test(x)));
  if (a.parkingRestricted) bits.push(`Parking/loading restrictions${a.parkingNote ? ': ' + a.parkingNote : ''}`);
  if (a.technicalCarry && !ACCESS.roughPath(a)) bits.push(`TECHNICAL CARRY (tight spaces/backyard)${(a.sitePhotos || []).length ? `, ${ACCESS.plural(a.sitePhotos.length, 'path photo')}` : ''}`);
  if (a.wallType || a.hardware) bits.push(`${a.wallType && a.wallType !== 'Not sure' ? a.wallType + ' wall' : 'wall type unknown'}${a.hardware ? ', hardware: ' + a.hardware : ''}${a.wallPhotos && a.wallPhotos.length ? `, ${ACCESS.plural(a.wallPhotos.length, 'wall photo')}` : ''}`);
  if (a.notes) bits.push(a.notes);
  return bits.join(' · ');
};
const accessNotes = formatAccessNotes;
// Neutralize a fragment that will sit in a sheet cell: collapse line breaks, and prefix a leading
// formula character (= + - @ or tab) with a single quote so Sheets will not execute it. Commas stay
// as-is (they are inside one cell, not a CSV split). Empty / missing values become ''.
function safeSheetText(s) {
  const t = String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!t) return '';
  if (/^[=+\-@\t]/.test(t)) return "'" + t;
  return t;
}
// One line per piece, each starting "Piece N — description" (one entry = one piece). Legacy quantities are expanded first.
const itemsText = (items = [], order = null) => {
  const fmtN = (s) => { const n = Number(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n.toLocaleString('en-US') : String(s ?? ''); };
  const list = order ? piecesOf(order) : expandPieces(items);
  return list.map((it, i) => {
    const dims = [it.w, it.h, it.d].filter(Boolean).join(' x ');
    const lead = (order && order.partnerOrder) ? `${fmtN(it.qty || 1)}x ${it.description || 'Item'}` : pieceLabel(it, i);
    const material = safeSheetText(it.materialNotes);
    return [lead, `type: ${typeLabel(it)}`, it.oversized && 'OVERSIZED / VERY HEAVY (150+ lb, marble or armoire class): bring extra help', framingText(it), dims && `${dims} in`, it.weightUnsure ? 'weight not sure' : (it.weight && `~${fmtN(it.weight)} lb`), material && material, it.fragile && 'SPECIAL HANDLING', it.value && `value $${fmtN(it.value)}`,
      hangText(it), it.photos && it.photos.length && ACCESS.plural(it.photos.length, 'photo')].filter(Boolean).join(', ');
  }).join('\n');
};

// ---------------------------------------------------------------------------------------------------------------
// Team format (learned from SCHEDULE 2026 history, Nov 18 2026):
//  * Every PU/DEL job is TWO rows: a PU row on the pickup day and a DEL (or DEL + INST) row on the delivery day.
//    BOTH rows carry the full pickup AND delivery address / business / contact / phone / item text.
//  * Price + payment go on the paying / requesting party's leg (paymentLeg): often PU, but DEL when the
//    delivery recipient or "someone else" is paying, and INST for install-only. The other row gets "X" / "...".
//  * Install-only is ONE row, "INST ONLY", with the install address in the PU columns.
//  * Dates are text like "Mon, Nov 16" ("Thur" for Thursday); Route = the day's route text; TOWN REF = that leg's city.
//  * Update Status "Client confirmed day" / "CONTACT THEM!!!"; Job Assignments "NEED HELPER" / "SEE NOTES!".
// ---------------------------------------------------------------------------------------------------------------
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thur', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "Mon, Nov 16" (the 2026 tab); other years get the year so a 2027 date can't be mistaken for 2026.
function teamDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return 'TBD';
  const d = new Date(iso + 'T12:00:00Z');
  return `${DOW[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}${d.getUTCFullYear() === 2026 ? '' : ', ' + d.getUTCFullYear()}`;
}
// The team's own route wording per week type + weekday (used when the live sheet can't be consulted; the Apps Script
// replaces it with the exact text already written on that date's rows).
const TEAM_ROUTE = {
  NorCal: {
    0: 'Central California: SLO/Pismo Beach → Santa Barbara OR Fresno → Santa Barbara',
    1: 'LA (all day)/SB (late afternoon/evening) stay night bet Central & Carmel',
    2: 'Carmel',
    3: 'Silicon Valley → SF → Marin → Healdsburg → San Jose',
    4: 'Sacramento & surrounding areas (priority) — East Bay only if quick / en route',
    5: 'San Jose → East Bay → Napa → SF/Silicon Valley (late & if quick) → San Jose',
    6: 'Carmel → stay the night in Central California or Santa Barbara → Central California',
  },
  SoCal: { 1: 'Los Angeles', 2: 'Coachella Valley', 3: 'San Diego County', 4: 'Orange County' },
};
// Internal only (team sheet): which sides are dedicated and how each fee was set (config.dedicatedTrip). Never in customer copy.
function dedicatedFlag(o) {
  const f = require('./dedicated-fee').fees(o);
  const seen = new Set();
  const parts = f.sides.map((x) => {
    const key = x.date || x.side;
    if (x.shared && seen.has(key)) return `${x.side.toUpperCase()} ${x.date || 'date TBD'} (same dedicated run)`;
    seen.add(key);
    return `${x.side.toUpperCase()} ${x.date || 'date TBD'} ${x.unknown ? '(location not found: default hours)' : `${x.hours} h added driving from ${x.from}`}`;
  });
  return `DEDICATED TRIP: ${parts.join('; ') || 'yes'}; fee $${f.fee}${f.weekend ? ' incl. weekend' : ''} (in the price; book a van and crew; do not displace existing jobs)`;
}
// Arrival Time Window (K) in the team's format ("10AM-10:30AM", "All day"), from the customer's window choices.
const hourText = (h) => { const hh = Math.floor(h), mm = Math.round((h - hh) * 60), ap = hh >= 12 ? 'PM' : 'AM', h12 = ((hh + 11) % 12) + 1; return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${ap}`; };
function arrivalWindow(pref) {
  const W = require('./route-windows').WINDOWS;
  const picked = ACCESS.timePrefList(pref).map((v) => W.find((w) => w.v === v)).filter(Boolean).sort((a, b) => a.s - b.s);
  if (!picked.length) return 'All day';
  const ranges = [];
  for (const w of picked) { const last = ranges[ranges.length - 1]; if (last && Math.abs(last.e - w.s) < 1e-9) last.e = w.e; else ranges.push({ s: w.s, e: w.e }); }
  return ranges.map((r) => `${hourText(r.s)}-${hourText(r.e)}`).join(' or ');
}
// Why a leg has no date yet (Chad t2122u): Route stays blank and the reason goes in Update Notes.
function undatedReason(o, leg, addr, puDate) {
  const city = tidyCase((addr && addr.city) || '') || 'this address';
  if (o.customDate) return 'DATE TBD: custom date request (see the dates the customer gave); team sets the date';
  if (o.quoteOnly || o.sizeCheckQuote || (o.quote && o.quote.paymentPlan === 'quote')) return 'DATE TBD: quote request; team sets the date with the client';
  if (o.unverifiedAddress) return 'DATE TBD: address not verified; team confirms the address and the date';
  if (!zoneFor(addr || {})) return `DATE TBD: no CAD route reaches ${city}; team sets the date with the client`;
  return `DATE TBD: no open route day for ${city}${leg === 'DEL' && puDate ? ` after the ${teamDate(puDate)} pickup` : ''}; team sets the date with the client`;
}
// The real payment state, for flags that used to say "paid online" on unpaid quotes (Chad t2122u, CAD-0XAAEY).
function payStateText(o) {
  if (isMockPayment(o) && !isTestOrder(o)) return 'NOT PAID: test checkout, nothing charged, collect payment';
  const st = PS.payStatus(o);
  if (st === 'paid') return PS.unpaidBalance(o) > 0 ? 'deposit paid online, balance due' : 'paid online';
  if (st === 'ach_processing') return 'bank payment processing (not cleared yet)';
  if (st === 'zelle_requested') return 'Zelle requested, not received yet';
  if (st === 'pay_later') return 'NOT PAID: pay later, team collects';
  return 'NOT PAID: quote pending, payment link to follow';
}
function teamRoute(iso, o, leg) {
  if (!iso) return o && o.service === 'crating_shipping' ? 'Shipping' : '';
  const d = new Date(iso + 'T12:00:00Z');
  const ds = o ? require('./dedicated-fee').sides(o) : {};
  if (o && ((leg === 'DEL' ? ds.delivery : leg === 'INST' ? ds.delivery : ds.pickup) || (!leg && o.dedicated))) return 'Dedicated trip (off the regular route)';
  if (o && o.rush) return 'Rush request (off the regular route)';
  const wk = require('./scheduling').regionForDate(d);
  return (TEAM_ROUTE[wk] || {})[d.getUTCDay()] || dayInfo(d).label || wk;
}

const money = (n) => {
  const x = Number(n);
  if (!Number.isFinite(x)) return n;
  return Math.round(x * 100) / 100;
};
const PS = require('./payment-status');
const LEVEL2 = require('./level2');
const HEAVY_LB = 150;
// NEED HELPER (Samantha, Nov 18 2026): over 150 lb, any sofa / heavy furniture at any weight, ladder/stairwell/custom installs (lib/date-guard-rules.js).
const isHeavy = (o) => (o.items || []).some((it) => Number(String(it.weight ?? '').replace(/,/g, '')) > HEAVY_LB || it.oversized) || require('./date-guard-rules').helperReasons(o).length > 0;
// Mock payments and explicit QA markers are never real jobs: marked "TEST ORDER (not a real job)" and written to the test sheet.
// TEST_MODE=1 alone is not enough (Chad t2160u / t2162u): the public site still has TEST_MODE=1, and real clients submit
// quotes and (soon) payments there. Those orders go to the real SCHEDULE. Do not use TEST_MODE as a test-order flag.
const digits = (p) => String(p || '').replace(/\D/g, '');
const isTestPhone = (p) => {
  const d = digits(p);
  if (d.length < 10) return false;
  const t = d.slice(-10);
  // 555-xxxx test exchange (e.g. 555-0199), a repeated-digit fake (333-333-3333, WB-44 CAD-CHXS4Y) or 123-456-7890
  return /555\d{4}$/.test(t) || /^(\d)\1{9}$/.test(t) || t === '1234567890';
};
const isTestEmail = (e) => {
  const s = String(e || '').trim().toLowerCase();
  if (!s) return false;
  if (/@example\.com$/.test(s)) return true;
  if (/@(californiaartdelivery\.co|calforniaartdelivery\.co)$/.test(s)) return true;
  if (s === 'chadsbotchild@mail.grokbot.com' || s === 'name@mail.com') return true;
  if (/^(qa[-.]|smoke[-.]|bugs002\.|dot-qa)/.test(s)) return true;
  if (/^(test|testing|tester)([._+\d-]|@)/.test(s)) return true;
  return false;
};
// A payment made through the site's test checkout (TEST_MODE=1 without live Stripe): no money moved.
function isMockPayment(o) {
  if (process.env.TEST_ONLY_MOCK_AS_LIVE) return false; // local suites: a mock payment stands in for a real one
  return !!(o && o.payment && (/^mock/.test(String(o.payment.method || '')) || /^mock_/.test(String(o.payment.ref || ''))));
}
// A pickup, delivery, or client contact name with the word "test" (e.g. "Kaila Test", "Test") is a test order.
// "Testa" and other names that only contain those letters are not.
const isTestName = (n) => /\btest\b/i.test(String(n || '').trim());
// Sheet destination (Chad, Nov 29 2026): only QA-marked orders go to the TEST COPY. A real client who goes through the test
// checkout while LIVE_PAYMENTS is off is still a real job: it goes on the real SCHEDULE, marked PAYMENT NOT COLLECTED (never PAID).
function isTestOrder(o) {
  if (process.env.TEST_ONLY_MOCK_AS_LIVE) return false;
  if (!o) return false;
  // Explicit flag set on a stored order (not a field the public form can send). Counts with live payments on.
  if (o.test === true) return true;
  if (o.qaChecker === true) return true;
  // Live payments on (Chad, Nov 30 2026): a mock payment can only come from the no-charge test checkout that test orders get,
  // and every test marker the payment guard knows (lib/golive-guards testMarkers) also sends the order to the TEST copy.
  if (require('./live-mode').on() && (isMockPayment(o) || require('./golive-guards').testMarkers(o).length)) return true;
  // TEAM LIVE $1 TEST (Chad t2466u, Dec 3 2026): a real $1 Stripe charge made with the team code is a test job: TEST copy, not the real SCHEDULE.
  if (o.discountCode && require('./discounts').isTeamLive(o.discountCode)) return true;
  // Test-capture fix (Chad t550u, Dec 10 2026; CAD-HEIGZL; Dot's review). An order is a test for the schedule when it carries the EXPLICIT
  // staff signal (team / QA email + "TEST ORDER" note together). Guessed markers on the paying customer (555 / repeated-digit phone, the
  // word "test" in a name, example.com, notes text) only count on a site with live payments OFF (the test site, which takes no real money
  // and whose suites rely on them). With live payments on they NEVER move a real client's job to the TEST copy. Recipient, pickup contact,
  // second client and partner record never count (lib/golive-guards payerFields).
  if (require('./golive-guards').testMarkers(o).length) return true;
  if (!require('./live-mode').on() && require('./golive-guards').guessedMarkerHits(o).length) return true;
  return false;
}

function ptStamp(iso) { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' PT'; }
const prefText = (pref, note) => [ACCESS.timePrefText(pref), note && String(note).trim()].filter(Boolean).join(' — ');
const normName = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
// Payment fields go on the leg of whoever is requesting or paying (Alyssa / live SCHEDULE 2026, Nov 25 2026).
function paymentLeg(o) {
  const svc = SERVICES[o.service] || {};
  if (o.service === 'crating_shipping') return 'SHIP';
  if (svc.install && !svc.needsPickup) return 'INST';
  const info = o.partnerInfo || {};
  if (o.partnerOrder && info.payer === 'palomas') return 'PU'; // invoiced to Paloma's at the origin
  if (o.partnerOrder && info.payer === 'client') return 'DEL'; // the delivery client is paying
  if (o.payer === 'pickup' || o.payer === 'pu') return 'PU';
  if (o.payer === 'dropoff' || o.payer === 'del' || o.payer === 'delivery' || o.payer === 'recipient') return 'DEL';
  if (o.payer === 'other') return 'DEL';
  const c = o.contact || {}, de = o.dropoff || {}, pu = o.pickup || {};
  const matches = (a) => a && (a.sameAsMe || (normName(c.name) && normName(c.name) === normName(a.contactName)));
  if (o.payer === 'me' && matches(de) && !matches(pu)) return 'DEL';
  if (o.payer === 'me' && de.sameAsMe) return 'DEL';
  return 'PU';
}

// Referral (Chad, Nov 21 2026): who referred them, plus the referrer's mobile or email when given, so CAD can thank them.
function referralNote(o) {
  if (!(o.partner && o.partner.name && o.partner.type !== 'Partner') && !(o.heard && o.heard.source === 'referral' && !o.heard.repeatClient)) return '';
  const h = o.heard || {};
  const name = (o.partner && o.partner.name) || String(h.referrerName || '').trim();
  const person = String(h.referrerName || '').trim();
  const reach = [person && person !== name ? person : '', String(h.referrerPhone || (o.partner && o.partner.phone) || '').trim(), String(h.referrerEmail || (o.partner && o.partner.email) || '').trim()].filter(Boolean).join(', ');
  if (!name && !reach) return 'referred (no name given)';
  return `referred by ${name || 'someone'}${reach ? ' (' + reach.replace(/[\r\n]+/g, ' ') + ')' : ''}`;
}
// Structured legs for one order: [{ leg:'PU'|'DEL'|'INST', row:{column:value}, ... }]. Pure function of the order JSON.
// Real client + test checkout: the sheet shows the job as unpaid (Amount Due = what the client still owes, AMT DUE, no Amount Paid).
function sheetView(o) {
  if (!isMockPayment(o) || isTestOrder(o)) return o;
  const { method, last4, bank, wallet } = o.payment;
  return { ...o, payment: { method: 'not_collected', status: 'not_collected', amount: 0, testCheckout: true, testMethod: method, ref: o.payment.ref, last4, bank, wallet }, _paymentNotCollected: true };
}
function legsForOrder(o) {
  o = sheetView(o);
  const svc = SERVICES[o.service] || SERVICES.pickup_delivery;
  const c = o.contact || {};
  const heavy = isHeavy(o);
  const level2 = LEVEL2.tag(o);
  const reviewNeeded = !!o.accessReview || ['pickup', 'dropoff'].some((k) => o[k] && o[k].street && ACCESS.needsReview(o[k]));
  const paid = PS.payStatus(o) === 'paid'; // money actually received
  // ACH still processing is NOT paid on the sheet (Chad, Nov 25 2026): the amount stays in Amount Due, Amount Paid stays empty,
  // Payment Status "Payment Requested", until Stripe confirms. Then a "payment" update moves it to PAID.
  const achPending = PS.payStatus(o) === 'ach_processing';
  const full = o.quote.paymentPlan !== 'deposit';
  const methodLabel = PS.methodLabel(o);
  const payer = PS.payerDisplay(o);
  const payerLine = (o.payer === 'me' || o.payer === 'pickup' || o.payer === 'dropoff') ? `${c.name || ''}${c.company ? ' / ' + c.company : ''}` : '';
  const pu = svc.needsPickup ? o.pickup : (svc.install && !svc.needsPickup ? o.dropoff : null); // install-only: install address lives in the PU columns
  const de = svc.needsPickup ? o.dropoff : null;
  const orderedBy = [`Ordered by: ${c.name || ''}`, c.company, c.phone && tidyPhone(c.phone), c.email, c.clientType && `(${c.clientType})`].filter(Boolean).join(' · ');
  const contact2 = o.contact2 && o.contact2.name ? `Second client: ${[o.contact2.name, o.contact2.phone && tidyPhone(o.contact2.phone), o.contact2.email].filter(Boolean).join(' · ')}` : '';
  // Business delivery whose delivery contact is just the customer again (Chad t2122u, M-8): leave the DE contact blank instead of
  // repeating the pickup contact, and flag that the on-site recipient is still needed.
  const sameP = (a) => !!(a && (a.sameAsMe || (normName(c.name) && normName(c.name) === normName(a.contactName))));
  const deDup = !!(svc.needsPickup && svc.needsDropoff && o.dropoff && String(o.dropoff.business || '').trim() && sameP(o.dropoff) && sameP(o.pickup) && !o.partnerOrder);
  const payLater = PS.payStatus(o) === 'pay_later';
  const flags = [
    payLater && 'PAY LATER: PAYMENT DUE, collect before or at delivery',
    o._paymentNotCollected && `PAYMENT NOT COLLECTED: the client used the site's test checkout (online payments are not live yet), nothing was charged; collect $${Number((o.quote && o.quote.dueNow) || 0).toFixed(2)} from the client`,
    o.needsManualReview && 'NEEDS MANUAL REVIEW: old quantity entry (see admin)', o.multiItemCheck && o.multiItemCheck.dismissed && `CHECK PIECE COUNT: ${String(o.multiItemCheck.text || '').replace(/[\r\n]+/g, ' ').slice(0, 600)}`, o.review && o.review.pencilIn && `REMOTE AREA: ${payStateText(o)}, confirm route day with client`, o.review && o.review.mondayOc && `MONDAY OC STOP: ${payStateText(o)}, confirm with client`, o.rush && 'RUSH', o.customDate && `CUSTOM DATE REQUEST (team schedules it): ${String(o.customDate.note || '').replace(/[\r\n]+/g, ' ').slice(0, 200)}`, o.dedicated && dedicatedFlag(o), o.crating && 'CRATING REQUESTED (outsourced)',
    deDup && `DEL CONTACT: on-site recipient at ${String(o.dropoff.business).trim()} not given (the customer, see Ordered by, is the contact); confirm who receives it`,
    c.clientType && `client type: ${c.clientType}`, o.member && `CAD member${o.memberCompany ? ': ' + o.memberCompany : ''}`, // partner (showroom) orders only
    o.protectionDeclined && 'DECLINED declared value protection (customer opted out)',
    o.discountCode && require('./discounts').isTeamFreeLive(o.discountCode) && 'TEAM LIVE TEST (FREE): $0, nothing charged, NOT a real job; no route slot held',
    o.discountCode && require('./discounts').isTeamLive(o.discountCode) && !require('./discounts').isTeamFreeLive(o.discountCode) && 'TEAM LIVE TEST ($1): real $1 card charge through Stripe, NOT a real job; refund it in Stripe and clear this row after the test',
    o.discountCode && `discount code ${o.discountCode}${o.quote && o.quote.discount && o.quote.discount.amount ? ' (−$' + Number(o.quote.discount.amount).toFixed(2) + ')' : ''}`,
    o.review && o.review.kinds && o.review.kinds.includes('oversized') && 'OVERSIZED PIECE: team confirms handling', o.review && o.review.kinds && o.review.kinds.includes('no_street_number') && 'NO STREET NUMBER: team confirms the location',
    o.heard && o.heard.repeatClient ? 'repeat client' : (o.heard && o.heard.source === 'other' && o.heard.sourceOther ? `heard: ${o.heard.sourceOther}` : (o.heard && o.heard.source && o.heard.source !== 'referral' ? `heard: ${o.heard.source}${String(o.heard.sourceDetail || '').trim() ? ' (' + String(o.heard.sourceDetail).trim().replace(/[\r\n]+/g, ' ') + ')' : ''}` : '')),
    referralNote(o),
    ACCESS.weightUnconfirmed(o.items) && (ACCESS.WEIGHT_DISPATCH_FLAG + ': one or more pieces was listed as Not sure (any item type, including furniture); price may be adjusted once the actual weight is confirmed (get approval before any additional fees)'),
    level2 && level2.note,
  ].filter(Boolean);
  const clientNotes = o.notes && String(o.notes).trim() ? `Client notes: ${String(o.notes).trim()}` : '';
  const shipLines = o.service === 'crating_shipping' ? 'SHIPPING: ' + require('./shiptext').lines(o).map(([k, v]) => k + ': ' + v).join(' | ') : '';
  // Do not start notes with "ONLINE ORDER <id>" — the schedule bridge prepends that tag (and TEST / PENDING marks).
  const baseNotes = (extra) => [`submitted ${ptStamp(o.createdAt)}`, ...flags, extra].filter(Boolean).join(' · ')
    + '\n' + [orderedBy, contact2, clientNotes, shipLines].filter(Boolean).join('\n');

  const puDate = o.schedule.date || '';
  const dels = [];
  let delDay = null;
  if (svc.needsPickup && svc.needsDropoff && o.service !== 'crating_shipping') {
    delDay = o.schedule.deliveryDate ? { date: o.schedule.deliveryDate } : !puDate ? null : (availableDays(o.dropoff, { from: new Date(puDate + 'T12:00:00Z'), count: 1, order: o, leadTime: 0 })[0] || null);
  }
  // A window was chosen for that date: the client already confirmed the day part (exact SCHEDULE dropdown value, Chad t2257u).
  const DAYPART = 'Client confirmed daypart (midday, late afternoon, etc)';
  const status = (needs, pref) => (needs ? 'CONTACT THEM!!!' : (ACCESS.timePrefList(pref).length ? DAYPART : 'Client confirmed day'));
  const assign = (notes, needs) => (needs === 'info' ? 'NEED INFO' : heavy ? 'NEED HELPER' : notes ? 'SEE NOTES!' : '');
  const common = {
    'Job Completion': false,
    'Item(s) and dimensions, weight, value, etc-': itemsText(o.items, o),
    'PU Address & City': pu ? addrLine(pu) : '', 'PU Business Name': pu ? pu.business || '' : '', 'PU Contact Name': pu ? pu.contactName || '' : '', 'PU Contact Phone #': pu ? tidyPhone(pu.contactPhone) : '',
    'PU Notes': pu ? [accessNotes(pu), clientNotes && clientNotes.replace('Client notes:', 'CLIENT NOTE:')].filter(Boolean).join(' · ') : '',
    'Pickup Helper Status': pu && heavy ? 'Need Helper' : '',
    'DE Address & City': de ? addrLine(de) : '', 'DE Business Name': de ? de.business || '' : '', 'DE Contact Name': de && !deDup ? de.contactName || '' : '', 'DE Contact Phone #': de && !deDup ? tidyPhone(de.contactPhone) : '',
    'DE Notes (stairs etc.)': de ? [accessNotes(de), clientNotes && clientNotes.replace('Client notes:', 'CLIENT NOTE:')].filter(Boolean).join(' · ') : '',
    'Delivery Helper Status': de && heavy ? 'Need Helper' : '',
  };
  const notesPresent = !!(common['PU Notes'] || common['DE Notes (stairs etc.)'] || clientNotes || (level2 && level2.note));
  const payment = {
    "Who's paying?": PS.sheetPayer(o),
    'Amount Due': achPending ? money(Number(PS.unpaidBalance(o) || 0) + Number((o.payment && o.payment.amount) || 0)) : PS.scheduleAmountDue(o),
    'Payment Status': PS.sheetPaymentStatus(o),
    'Amount Paid': paid ? money(o.payment.amount) : payLater ? 0 : '',
    'Pymnt method': methodLabel,
    'Payment Notes': [
      payLater && `PAY LATER: client prefers ${String(o.payment.preferred || 'card')}; team calls to finalize the booking and collect before delivery (Zelle preferred, else card); cash or check at delivery only if the client insists`,
      payerLine ? `Client: ${payerLine}` : (payer && `Payer: ${String(payer).replace(/(\d{3})\D?(\d{3})\D?(\d{4})/, '$1-$2-$3')}`),
      o.partnerOrder && `Partner order (${o.memberCompany}), placed by ${(o.partnerInfo || {}).placedBy || c.name}, pickup ${(o.partnerInfo || {}).pickupLocation || ''}; payer: ${(o.partnerInfo || {}).payer === 'palomas' ? o.memberCompany : 'client'}` + ((o.partnerInfo || {}).courtesy ? " · Manager's courtesy applied (extra 15% off)" : ''),
      achPending && `ACH processing (not yet cleared): $${Number(o.payment.amount || 0).toFixed(2)} pending; not paid until the bank transfer clears`,
      o.payment && o.payment.method === 'zelle' && o.payment.status === 'zelle_requested' && `ZELLE REQUESTED: $${Number(o.payment.amount || 0).toFixed(2)} due by ${new Date(o.payment.dueBy).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} PT; match by sender name and amount; verify by hand before marking PAID (split transfers OK)`,
      o.payment && o.payment.method === 'zelle' && o.payment.status === 'paid' && `Zelle verified by CAD${o.payment.verifiedAt ? ' ' + new Date(o.payment.verifiedAt).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles' }) : ''}`,
      paid && !full && `${config.payment.depositPercent}% ($${Number(o.payment.amount).toFixed(2)}) paid at booking; BALANCE $${Number(o.quote.balanceDue).toFixed(2)} DUE ${String(o.quote.balanceWhen || '').toUpperCase()}`,
      paid && full && (ACCESS.weightUnconfirmed(o.items) ? 'Paid at booking (online); weight unconfirmed — price may be adjusted once the actual weight is confirmed (approval required before any additional fees)' : 'Paid in full at booking (online)'),
      ACCESS.weightUnconfirmed(o.items) && !paid && 'Weight unconfirmed on one or more pieces; price may be adjusted once the actual weight is confirmed (approval required before any additional fees)',
      o.payment && o.payment.saved && 'payment method saved for future orders',
      o.payment && o.payment.last4 && `${o.payment.bank ? 'bank' : 'card'} ending ${o.payment.last4}`,
      o._paymentNotCollected && `NOT COLLECTED: test checkout (${String(o.payment.testMethod || '').replace(/^mock_?/, '') || 'card'}) while online payments are off; nothing charged`,
      o.payment && o.payment.ref && `ref ${o.payment.ref}`,
    ].filter(Boolean).join(' · '),
  };
  const noPay = { "Who's paying?": '', 'Amount Due': 'X', 'Payment Status': '...', 'Amount Paid': '', 'Pymnt method': '', 'Payment Notes': '' };

  const payOn = paymentLeg(o);
  if (o.service === 'crating_shipping') {
    dels.push({ leg: 'SHIP', row: { ...common, Date: 'TBD', Route: 'Shipping', 'JOB TYPE': 'PENDING JOB', 'Job Assignments': 'PENDINGJOB', 'TOWN REF': tidyCase((o.pickup && o.pickup.city) || ''), 'Update Status': 'CONTACT THEM!!!', 'Update Notes': baseNotes('SHIPPING quote: Samantha sets dates'), ...payment } });
  } else if (svc.install && !svc.needsPickup) {
    dels.push({ leg: 'INST', row: { ...common, Date: teamDate(puDate), Route: teamRoute(puDate, o, 'INST'), 'JOB TYPE': 'INST ONLY', 'Job Assignments': assign(notesPresent), 'TOWN REF': tidyCase((o.dropoff && o.dropoff.city) || ''), 'Update Status': status(reviewNeeded, puDate && o.schedule.timePref), 'Arrival Time Window': puDate ? arrivalWindow(o.schedule.timePref) : '', 'Update Notes': baseNotes([!puDate && undatedReason(o, 'INST', o.dropoff), prefText(o.schedule.timePref, o.schedule.timeNote) && `Client time preference: ${prefText(o.schedule.timePref, o.schedule.timeNote)}`].filter(Boolean).join(' · ')), ...payment } });
  } else {
    const puFields = payOn === 'PU' ? payment : noPay;
    const delFields = payOn === 'DEL' ? payment : noPay;
    const puRow = { ...common, Date: teamDate(puDate), Route: teamRoute(puDate, o, 'PU'), 'JOB TYPE': 'PU', 'Job Assignments': assign(notesPresent), 'TOWN REF': tidyCase((o.pickup && o.pickup.city) || ''), 'Update Status': status(reviewNeeded, puDate && o.schedule.timePref), 'Arrival Time Window': puDate ? arrivalWindow(o.schedule.timePref) : '', 'Update Notes': baseNotes([!puDate && undatedReason(o, 'PU', o.pickup), prefText(o.schedule.timePref, o.schedule.timeNote) && `Client PICKUP time preference: ${prefText(o.schedule.timePref, o.schedule.timeNote)}`].filter(Boolean).join(' · ')), ...puFields };
    const delDate = delDay ? delDay.date : '';
    const delRow = { ...common, Date: delDate ? teamDate(delDate) : 'TBD', Route: delDate ? teamRoute(delDate, o, 'DEL') : '', 'JOB TYPE': svc.install ? 'DEL + INST' : 'DEL', 'Job Assignments': delDate ? assign(notesPresent) : 'NEED INFO', 'TOWN REF': tidyCase((o.dropoff && o.dropoff.city) || ''),
      'Arrival Time Window': delDate ? arrivalWindow(o.schedule.deliveryTimePref) : '',
      'Update Status': delDate ? status(reviewNeeded, o.schedule.deliveryTimePref) : 'CONTACT THEM!!!',
      'Update Notes': baseNotes([delDate ? 'DELIVERY leg of the job picked up ' + teamDate(puDate) : undatedReason(o, 'DEL', o.dropoff, puDate), prefText(o.schedule.deliveryTimePref, o.schedule.deliveryTimeNote) && `Client DELIVERY time preference: ${prefText(o.schedule.deliveryTimePref, o.schedule.deliveryTimeNote)}`].filter(Boolean).join(' · ')), ...delFields };
    dels.push({ leg: 'PU', row: puRow }, { leg: 'DEL', row: delRow });
  }
  return dels;
}

function rowsForOrder(o) {
  return legsForOrder(o).map(({ row }) => COLUMNS.map((c) => row[c] ?? ''));
}

const csvCell = (v) => (/[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';

const FILE = path.join(require('./storage').dir('data'), 'schedule-2026.csv');
function appendOrder(o) {
  if (!fs.existsSync(FILE)) fs.writeFileSync(FILE, toCsv([COLUMNS]));
  fs.appendFileSync(FILE, toCsv(rowsForOrder(o)));
}
function rebuild(orders) { fs.writeFileSync(FILE, toCsv([COLUMNS, ...orders.flatMap(rowsForOrder)])); return FILE; }

module.exports = { isMockPayment, sheetView, isTestEmail, isTestPhone, isTestName, tidyCase, tidyPhone, arrivalWindow, undatedReason, payStateText, COLUMNS, LETTERS, legsForOrder, paymentLeg, teamDate, teamRoute, isTestOrder, rowsForOrder, appendOrder, rebuild, toCsv, FILE, formatAccessNotes, safeSheetText, itemsText };
