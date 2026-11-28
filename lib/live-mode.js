/**
 * Go-live switch (Chad t2127u: live = real card payment at checkout, and the paid order goes onto the real SCHEDULE).
 * LIVE_PAYMENTS=1 on Render is the ONE step. With it:
 *  - STRIPE_SECRET_KEY must be a live key (sk_live_... or a restricted rk_live_...); a test key is refused (payments off, loud log).
 *  - STRIPE_WEBHOOK_SECRET (whsec_...) must be set for the live webhook endpoint, or paid orders only confirm when the customer
 *    returns to the site.
 *  - mock payments are off even if TEST_MODE is still set, and orders are never tagged TEST ORDER.
 *  - every call to the schedule bridge carries live:true, so the Apps Script writes to LIVE_SPREADSHEET_ID / LIVE_TAB_NAME
 *    ("SCHEDULE 2026", and "SCHEDULE 2027" for 2027 dates) instead of the test sheet.
 * Without it nothing changes: test keys only, mock payments with TEST_MODE=1, test sheet.
 */
const on = () => /^(1|true|yes)$/i.test(String(process.env.LIVE_PAYMENTS || ''));
const isLiveKey = (k) => /^(sk|rk)_live_[A-Za-z0-9]+/.test(String(k || ''));
const isTestKey = (k) => /^(sk|rk)_test_[A-Za-z0-9]+/.test(String(k || ''));
function keyProblem(k) {
  if (!k) return '';
  if (on()) return isLiveKey(k) ? '' : 'LIVE_PAYMENTS=1 needs a live key (sk_live_… or rk_live_…); a test or unknown key is refused';
  return isTestKey(k) && /^sk_/.test(k) ? '' : 'not a test key (sk_test_…); live keys need LIVE_PAYMENTS=1';
}
function startupProblems(k) {
  const out = [];
  if (!k) out.push('STRIPE_SECRET_KEY is not set: payments are OFF');
  else if (!isLiveKey(k)) out.push('STRIPE_SECRET_KEY is not a live key: payments are OFF');
  if (!/^whsec_/.test(String(process.env.STRIPE_WEBHOOK_SECRET || ''))) out.push('STRIPE_WEBHOOK_SECRET (whsec_…) is not set: the live webhook cannot confirm payments');
  if (!process.env.SHEETS_WEBHOOK_URL || !process.env.SHEETS_WEBHOOK_SECRET) out.push('the schedule bridge (SHEETS_WEBHOOK_URL / SHEETS_WEBHOOK_SECRET) is not configured');
  return out;
}
module.exports = { on, isLiveKey, isTestKey, keyProblem, startupProblems };
