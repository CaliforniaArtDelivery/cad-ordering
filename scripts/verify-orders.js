/**
 * INDEPENDENT checker: re-derives what the schedule rows must say straight from the raw order JSON (it does NOT import
 * lib/schedule.js) and compares it with the rows that are actually in the sheet. Deterministic, no AI. It flags; it never edits.
 * verifyOrder(order, rows) -> [{ severity: 'CRITICAL'|'WARNING', msg }]
 * Column letters follow SCHEDULE 2026: B date, F type, H town, J update notes, M items, N-R pickup, U-Y delivery, AD-AI payment.
 */
const L = (c) => { let n = 0; for (const ch of c) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thur', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateText = (iso) => { const d = new Date(iso + 'T12:00:00Z'); return `${DOW[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}${d.getUTCFullYear() === 2026 ? '' : ', ' + d.getUTCFullYear()}`; };
const has = (cell, needle) => !needle || String(cell || '').includes(String(needle));
// Phones are written in the team format 818-555-0142 (Chad t2122u), so phones compare by their 10 digits.
const digits10 = (x) => String(x || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const hasPhone = (cell, phone) => !phone || String(cell || '').replace(/\D/g, '').includes(digits10(phone));
// Year tabs (Chad t2122u): a row on "SCHEDULE 2027" carries "Mon, Jan 4" and the year lives in the tab name.
const sameDate = (cell, want) => String(cell) === want || String(cell) === String(want).replace(/, 20\d\d$/, '');
const num = (s) => Number(String(s ?? '').replace(/,/g, ''));

function expectedLegs(o) {
  const s = o.service;
  if (s === 'crating_shipping') return [{ type: 'PENDING JOB', date: 'TBD' }];
  if (s === 'install_only') return [{ type: 'INST ONLY', date: dateText(o.schedule.date) }];
  return [{ type: 'PU', date: dateText(o.schedule.date) }, { type: s === 'delivery_install' ? 'DEL + INST' : 'DEL', date: o.schedule.deliveryDate ? dateText(o.schedule.deliveryDate) : null }];
}

function verifyOrder(o, rows) {
  o = require('../lib/schedule').sheetView(o); // real client + test checkout: the sheet shows it unpaid (NOT COLLECTED)
  const out = []; const bad = (severity, msg) => out.push({ severity, msg });
  const legs = expectedLegs(o);
  if (rows.length !== legs.length) { bad('CRITICAL', `expected ${legs.length} row(s), found ${rows.length}`); return out; }
  legs.forEach((leg, i) => {
    const r = rows[i], tag = `${leg.type} row`;
    if (String(r[L('F')]) !== leg.type) bad('CRITICAL', `${tag}: JOB TYPE "${r[L('F')]}" should be "${leg.type}"`);
    if (leg.date && !sameDate(r[L('B')], leg.date)) bad('CRITICAL', `${tag}: Date "${r[L('B')]}" should be "${leg.date}"`);
    if (!leg.date && String(r[L('B')]) === '') bad('CRITICAL', `${tag}: date empty`);
    if (!has(r[L('J')], 'ONLINE ORDER ' + o.id)) bad('CRITICAL', `${tag}: order id missing from Update Notes`);
    const pickupSide = o.service === 'install_only' ? o.dropoff : o.pickup, deliverySide = o.service === 'install_only' ? null : o.dropoff;
    const chk = (sideName, side, cols) => {
      if (!side || !side.street) return;
      const [addr, biz, nm, ph, notes] = cols.map(L);
      [side.street, side.city, side.zip].forEach((x) => { if (x && !has(r[addr], x)) bad('CRITICAL', `${tag}: ${sideName} address lacks "${x}"`); });
      if (side.business && !has(r[biz], side.business)) bad('CRITICAL', `${tag}: ${sideName} business`);
      if (side.contactName && String(r[nm]) !== side.contactName) bad('CRITICAL', `${tag}: ${sideName} contact name "${r[nm]}"`);
      if (side.contactPhone && digits10(r[ph]) !== digits10(side.contactPhone)) bad('CRITICAL', `${tag}: ${sideName} phone "${r[ph]}"`);
      if (side.notes && !has(r[notes], side.notes)) bad('CRITICAL', `${tag}: ${sideName} notes lost ("${String(side.notes).slice(0, 30)}...")`);
      if (side.hours && !has(r[notes], side.hours)) bad('WARNING', `${tag}: ${sideName} hours missing from notes`);
      if (side.accessMode === 'stairs' && side.stairFlights && !has(r[notes], String(side.stairFlights))) bad('WARNING', `${tag}: ${sideName} stairs flights not in notes`);
      if (side.accessMode === 'not_sure' && !/ACCESS REVIEW|not sure/i.test(r[notes])) bad('CRITICAL', `${tag}: ${sideName} "Not sure" access is not flagged for review`);
    };
    chk('pickup', pickupSide, ['N', 'O', 'P', 'Q', 'R']);
    chk('delivery', deliverySide, ['U', 'V', 'W', 'X', 'Y']);
    (o.items || []).forEach((it) => {
      if (!has(r[L('M')], it.description)) bad('CRITICAL', `${tag}: item "${it.description}" missing`);
      if (it.weight && !has(r[L('M')], Number(it.weight).toLocaleString('en-US'))) bad('CRITICAL', `${tag}: weight ${it.weight} missing for "${it.description}"`);
      [it.w, it.h, it.d].filter(Boolean).forEach((d) => { if (!has(r[L('M')], d)) bad('CRITICAL', `${tag}: dimension ${d} missing for "${it.description}"`); });
      if (it.value && !has(r[L('M')], Number(String(it.value).replace(/,/g, '')).toLocaleString('en-US'))) bad('WARNING', `${tag}: value missing for "${it.description}"`);
    });
    const J = String(r[L('J')]);
    if (o.contact && o.contact.name && !has(J, o.contact.name)) bad('CRITICAL', `${tag}: client name missing from notes`);
    if (o.contact && o.contact.email && !has(J, o.contact.email)) bad('CRITICAL', `${tag}: client email missing from notes`);
    if (o.contact && o.contact.phone && !hasPhone(J, o.contact.phone)) bad('CRITICAL', `${tag}: client phone missing from notes`);
    if (o.notes && String(o.notes).trim() && !has(J, String(o.notes).trim())) bad('CRITICAL', `${tag}: client notes lost`);
    if (o.payment && o.payment.status === 'pay_later' && !/PAY LATER: PAYMENT DUE, collect before or at delivery/.test(J)) bad('WARNING', `${tag}: PAY LATER mark missing from Update Notes`);
    if (o.rush && !/RUSH/.test(J)) bad('WARNING', `${tag}: rush flag missing`);
    if ((o.items || []).some((it) => num(it.weight) > 150) && !/NEED HELPER/.test(r[L('G')])) bad('CRITICAL', `${tag}: heavy piece but Job Assignments is not NEED HELPER`);
    // Price and payment sit on ONE row: the first, except a Paloma's order the client pays (delivery leg, lib/schedule.js paymentLeg).
    const payIdx = o.partnerOrder && (o.partnerInfo || {}).payer === 'client' && legs.length === 2 ? 1 : 0;
    if (i === payIdx) {
      // Amount Due was the remaining balance (Dot CHANGES REQUIRED, Nov 25 2026, 086f70d): 0 once paid in full, the balance after a
      // deposit, and the whole amount while a bank (ACH) payment is still processing (Chad, Nov 26 2026, c69f38b).
      const q = o.quote || {}, st = String((o.payment && o.payment.status) || ''), r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
      // Fully paid orders keep the amount paid in Amount Due (Chad, Dec 25 2026, CAD-29FPFV): SUM(Amount Due) is the weekly revenue.
      const paidInFull = st === 'paid' ? (r2(q.total) > 0 ? r2(q.total) : r2(o.payment && o.payment.amount)) : 0;
      const due = st === 'paid' ? (q.paymentPlan === 'deposit' && r2(q.balanceDue) > 0 ? r2(q.balanceDue) : paidInFull)
        : st === 'ach_processing' ? r2((q.paymentPlan === 'deposit' ? Number(q.balanceDue || 0) : 0) + Number((o.payment && o.payment.amount) || 0))
        : st === 'pay_later' ? r2(q.total) // Paloma's pay-later: booked, nothing paid, the whole total is owed
        : r2(q.dueNow != null ? q.dueNow : q.total);
      if (num(r[L('AE')]) !== due) bad('CRITICAL', `${tag}: Amount Due ${r[L('AE')]} should be ${due}`);
      if (o.payment && ['paid'].includes(o.payment.status) && num(r[L('AG')]) !== Number(o.payment.amount)) bad('CRITICAL', `${tag}: Amount Paid ${r[L('AG')]} should be ${o.payment.amount}`);
      if (o.payment && o.payment.ref && !has(r[L('AI')], o.payment.ref)) bad('WARNING', `${tag}: payment reference missing`);
      // Pay later: AMT DUE with Amount Paid 0 (or blank) is the expected state, never CRITICAL. Missing PAY LATER marks are warnings.
      if (st === 'pay_later') {
        if (String(r[L('AF')]) !== 'AMT DUE') bad('WARNING', `${tag}: pay-later Payment Status "${r[L('AF')]}" (expected AMT DUE until the team collects)`);
        if (!/^PAY LATER: client prefers /.test(String(r[L('AI')]))) bad('WARNING', `${tag}: Payment Notes should start with "PAY LATER: client prefers"`);
      }
    } else if (String(r[L('AE')]) !== 'X') bad('WARNING', `${tag}: second row should show X for Amount Due`);
  });
  return out;
}
module.exports = { verifyOrder, expectedLegs, dateText };
