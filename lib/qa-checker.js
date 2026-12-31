/**
 * Safe automated-QA path (Dec 30, 2026). Checkers send a server-side secret; the public site cannot
 * turn this on with a name, note or flag. Staff test links (STAFF_TEST_TOKEN) stay a separate path.
 *
 * Enable: set QA_CHECKER_TOKEN in the host environment (24+ characters). Unset = every checker token is refused.
 * Callers send the token in header x-cad-qa-checker or body qaCheckerToken. The token is never stored.
 */
const crypto = require('crypto');

function tokenOk(tok) {
  const want = String(process.env.QA_CHECKER_TOKEN || '').trim();
  if (want.length < 24 || typeof tok !== 'string' || !tok.trim()) return false;
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(tok.trim()), h(want));
}

const carriesToken = (req, b) => (b && typeof b === 'object' && Object.prototype.hasOwnProperty.call(b, 'qaCheckerToken'))
  || (req && typeof req.get === 'function' && req.get('x-cad-qa-checker') != null);

function fromRequest(req, b) {
  if (!b || typeof b !== 'object') return false;
  // The isolated child process is already gated by the parent. Mark those requests as checker tests
  // even when the public QA_CHECKER_TOKEN is unset.
  if (process.env.CAD_QA_SANDBOX === '1') {
    delete b.qaCheckerToken;
    b.qaChecker = true;
    return true;
  }
  const carried = carriesToken(req, b);
  const tok = b.qaCheckerToken != null ? b.qaCheckerToken : (req && req.get && req.get('x-cad-qa-checker'));
  const ok = carried && tokenOk(typeof tok === 'string' ? tok : '');
  delete b.qaCheckerToken;
  b.qaChecker = ok;
  if (carried && !ok) return 'invalid';
  return ok;
}

const MARKER = 'QA checker token (server-verified QA_CHECKER_TOKEN)';
const INVALID_MSG = 'QA checker token invalid or missing. No order was placed.';

module.exports = { tokenOk, carriesToken, fromRequest, MARKER, INVALID_MSG };
