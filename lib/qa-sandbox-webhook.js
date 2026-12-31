'use strict';
// Stripe's raw webhook is registered before JSON parsing. Reject checker traffic there.
module.exports = (req, res, next) => {
  if (req.get('x-cad-qa-checker') != null) return res.status(403).json({ error: 'Stripe webhooks are not available in checker test mode.', qaIsolated: true });
  return next();
};
