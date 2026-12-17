// One-time, idempotent marks for orders the paid-schedule check was falsely reporting.
// Applied to the stored orders file on startup. Does not delete orders, write the schedule, or send mail.
const REFUND_AT = '2026-12-11T20:00:00.000Z'; // Dec 11, 2026, noon Pacific

function markCancelledRefund(o) {
  o.status = 'cancelled';
  o.cancelled = true;
  if (!o.cancelledAt) o.cancelledAt = REFUND_AT;
  o.refunded = true;
  o.refund = {
    amount: 175,
    method: 'zelle',
    at: (o.refund && o.refund.at) || REFUND_AT,
    note: 'Client cancelled. $175 refunded by Zelle on Dec 11.',
  };
}

function markTest(o) {
  o.test = true;
}

const FIXES = {
  'CAD-E5Q8IE': markCancelledRefund,
  'CAD-CHXS4Y': markTest,
  'CAD-41BUWU': markTest,
};

function apply(orders) {
  let changed = false;
  for (const o of orders || []) {
    const fix = o && FIXES[o.id];
    if (!fix) continue;
    const before = JSON.stringify({ status: o.status, cancelled: !!o.cancelled, refunded: !!o.refunded, refund: o.refund || null, test: o.test === true });
    fix(o);
    const after = JSON.stringify({ status: o.status, cancelled: !!o.cancelled, refunded: !!o.refunded, refund: o.refund || null, test: o.test === true });
    if (after !== before) changed = true;
  }
  return changed;
}

module.exports = { apply, FIXES, REFUND_AT };
