/**
 * Go-live switch for *payments* (Chad t2127u: live = real card payment at checkout).
 * LIVE_PAYMENTS=1 on Render is the payment cutover step. With it:
 *  - STRIPE_SECRET_KEY must be a live key (sk_live_... or a restricted rk_live_...); a test key is refused (payments off, loud log).
 *  - STRIPE_WEBHOOK_SECRET (whsec_...) must be set for the live webhook endpoint, or paid orders only confirm when the customer
 *    returns to the site.
 *  - mock payments are off for real orders even if TEST_MODE is still set. Test orders (the explicit staff signal only: a team / QA email AND a "TEST ORDER" note
 *    together; lib/golive-guards testMarkers, checked on the server. A 555 phone or the word "test" alone never counts, Dec 10 2026) keep the no-charge test checkout
 *    and go to the TEST copy of the sheet, so the team can keep testing after go-live (Chad, Nov 30 2026). They never reach Stripe.
 * Sheet destination is independent of this switch (Chad t2160u): real orders (paid or quote request)
 * already go to LIVE_SPREADSHEET_ID / LIVE_TAB_NAME ("SCHEDULE 2026", and "SCHEDULE 2027" for 2027 dates).
 * Only mock/QA-marked orders stay on the test sheet, even while LIVE_PAYMENTS is still off.
 * Without LIVE_PAYMENTS nothing about payment collection changes: test keys only, mock payments with TEST_MODE=1.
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
