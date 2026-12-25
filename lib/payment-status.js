/** Payment wording and the single unpaid-balance figure written to exactly one schedule leg. */
function money(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function hasInvoice(o) { return !!(o && o.invoice && (o.invoice.issuedAt || o.invoice.number || o.invoice.id)); }
function payStatus(o) { return String((o && o.payment && o.payment.status) || ''); }

const isMockMethod = (o) => !!(o && o.payment && (/^mock/.test(String(o.payment.method || '')) || /^mock_/.test(String(o.payment.ref || ''))));
/**
 * Whether "Paid" / "Total paid" may be shown (Chad t550u, Dec 10 2026): only when the payment is verified.
 *  'test'       = an explicit staff test checkout (payment.testOrder): "TEST – nothing charged".
 *  'unverified' = marked paid but not by a verified payment (a mock payment on a live site that is not an explicit test): "Needs verification – nothing charged".
 *  ''           = nothing special (a verified Stripe/Zelle payment, or any order that never claimed to be paid).
 * With live payments OFF (the test site) a mock payment is the stand-in for Stripe, so it counts as verified there.
 */
function payState(o) {
  const p = (o && o.payment) || {};
  if (p.testOrder === true) return 'test';
  if (p.status === 'paid' && isMockMethod(o) && require('./live-mode').on()) return 'unverified';
  return '';
}

function unpaidBalance(o) {
  const q = (o && o.quote) || {};
  const st = payStatus(o);
  if (st === 'paid' && q.paymentPlan === 'deposit') return money(q.balanceDue);
  if (st === 'paid') return 0;
  if (st === 'ach_processing') return q.paymentPlan === 'deposit' ? money(q.balanceDue) : 0;
  if (st === 'pay_later') return money(q.total); // booked, nothing paid yet: the whole total is owed (also on deposit-plan orders)
  return money(q.dueNow != null ? q.dueNow : q.total);
}

/**
 * Schedule column AE "Amount Due" (Chad, Dec 25 2026, CAD-29FPFV): the SCHEDULE tabs total each week with SUM(Amount Due),
 * and the team's PAID rows keep Amount Due equal to the job amount (AE == Amount Paid), not the remaining balance.
 * So a fully paid order writes the job total there (equal to Amount Paid for a paid-in-full order). unpaidBalance() itself is unchanged: it still drives the
 * "Paid" / "Paid, balance due" labels and the PAID / AMT DUE status. Deposits still show the remaining balance,
 * and unpaid, ACH-processing, Zelle-requested and pay-later orders are unchanged.
 */
function scheduleAmountDue(o) {
  const q = (o && o.quote) || {};
  const st = payStatus(o);
  const due = unpaidBalance(o);
  if (st === 'paid' && due <= 0) {
    const total = money(q.total);
    return total > 0 ? total : money(o.payment && o.payment.amount);
  }
  return due;
}

function paymentStatusLabel(o) {
  const st = payStatus(o);
  const due = unpaidBalance(o);
  if (st === 'paid' && due <= 0) return 'Paid';
  if (st === 'paid' && due > 0) return 'Paid, balance due';
  if (st === 'ach_processing') return 'Payment processing';
  if (st === 'zelle_requested') return 'Pay by Zelle';
  if (st === 'pay_later') return 'Our team will contact you to finalize the booking';
  if (hasInvoice(o)) return 'Invoiced';
  return 'Booked, payment pending';
}

// Schedule column AF has a STRICT dropdown: AMT DUE, Payment Requested, PAID,
// CHECK RECEIVED, Pending Job, ..., CASH RECEIVED, Cancelled Job, CASH/CHECK HANDOVER.
// UI/email copy stays in paymentStatusLabel ("Paid", "Payment processing", …); the
// sheet must use a listed token or the write is rejected and columns after it stay blank.
function sheetPaymentStatus(o) {
  const st = payStatus(o);
  const due = unpaidBalance(o);
  if (st === 'paid' && due <= 0) return 'PAID';
  if (st === 'paid' && due > 0) return 'AMT DUE';
  if (st === 'ach_processing') return 'Payment Requested';
  if (st === 'pay_later') return 'AMT DUE'; // Paloma's pay-later: booked, nothing requested or received yet
  if (st === 'zelle_requested') return 'Payment Requested'; // never PAID until CAD verifies the Zelle transfer by hand
  if (hasInvoice(o)) return 'Payment Requested';
  return 'AMT DUE';
}

function onePaymentRecord(o) {
  return {
    "Who's paying?": sheetPayer(o),
    'Amount Due': scheduleAmountDue(o),
    'Payment Status': sheetPaymentStatus(o),
    'Amount Paid': payStatus(o) === 'paid' || payStatus(o) === 'ach_processing' ? money(o.payment && o.payment.amount) : payStatus(o) === 'pay_later' ? 0 : '',
    'Pymnt method': methodLabel(o),
  };
}

function payerDisplay(o) {
  if (!o) return '';
  if (o.payer === 'pickup' || o.payer === 'pu') return 'Pickup contact' + (o.pickup && o.pickup.contactName ? ': ' + o.pickup.contactName : '');
  if (o.payer === 'dropoff' || o.payer === 'del' || o.payer === 'delivery') return 'Delivery contact' + (o.dropoff && o.dropoff.contactName ? ': ' + o.dropoff.contactName : '');
  if (o.payer === 'other') {
    const p = o.payerOther || {};
    return [p.name, p.phone, p.email].filter(Boolean).join(' ').trim() || 'Someone else';
  }
  if (o.payer === 'partner') return (o.partner && o.partner.name) || 'Referring partner';
  if (o.partnerOrder && o.partnerInfo && o.partnerInfo.payer === 'palomas') return "Paloma's Home Furnishings";
  if (o.payer === 'me') {
    const c = o.contact || {};
    return c.name || 'Client';
  }
  const c = o.contact || {};
  return c.name || 'Client';
}

// Column AD "Who's paying?" uses the team's words only (Chad t2122u): Client, Gallery, Artist or Palomas. The payer's name goes in
// the payment notes (AI).
const PAYER_KIND = (t) => (/gallery/i.test(String(t || '')) ? 'Gallery' : /artist/i.test(String(t || '')) ? 'Artist' : 'Client');
function sheetPayer(o) {
  if (!o) return '';
  if (o.partnerOrder && o.partnerInfo && o.partnerInfo.payer === 'palomas') return 'Palomas';
  if (o.partnerOrder) return 'Client';
  const roleOf = (a) => (a ? (a.sameAsMe ? (o.contact || {}).clientType : a.contactRole === 'Other' ? a.contactRoleOther : a.contactRole) : '');
  if (o.payer === 'pickup' || o.payer === 'pu') return PAYER_KIND(roleOf(o.pickup));
  if (o.payer === 'dropoff' || o.payer === 'del' || o.payer === 'delivery') return PAYER_KIND(roleOf(o.dropoff));
  if (o.payer === 'partner') return PAYER_KIND((o.partner && o.partner.type) || (o.heard && o.heard.referrerKind));
  if (o.payer === 'other') return 'Client';
  return PAYER_KIND((o.contact || {}).clientType);
}

function methodLabel(o) {
  const p = o && o.payment;
  if (!p || p.method === 'pay_later') return ''; // the team fills in the method actually used once they collect
  return ({ stripe: 'card', stripe_card: 'card', stripe_ach: 'ACH', mock: 'card (TEST)', mock_card: 'card (TEST)', mock_ach: 'ACH (TEST)', mock_apple_pay: 'Apple Pay (TEST)', mock_google_pay: 'Google Pay (TEST)', team_free_live: 'team free test ($0)', zelle: 'Zelle', not_collected: '', pay_later: '' }[p.method] || p.method || '');
}

module.exports = { payState, isMockMethod, money, hasInvoice, payStatus, unpaidBalance, scheduleAmountDue, paymentStatusLabel, sheetPaymentStatus, onePaymentRecord, payerDisplay, sheetPayer, methodLabel };
