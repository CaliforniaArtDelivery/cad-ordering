// Branded-domain prep. Inert until CANONICAL_HOST is set.
// When it is set, GET/HEAD pages on an *.onrender.com host 301 to that host.
// POST and /api/* are never redirected (health check and the Stripe webhook stay put).
function canonicalHost(raw) {
  let h = String(raw || '').trim().toLowerCase();
  if (!h) return '';
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(h)) return '';
  return h;
}

function target(req, configured) {
  const host = canonicalHost(configured);
  if (!host) return '';
  const reqHost = String((req && req.headers && req.headers.host) || '').split(',')[0].trim().split(':')[0].toLowerCase();
  if (!reqHost.endsWith('.onrender.com') || reqHost === host) return '';
  const method = String((req && req.method) || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return '';
  const original = String((req && (req.originalUrl || req.url)) || (req && req.path) || '/');
  if (!original.startsWith('/') || original.startsWith('//')) return '';
  const pathOnly = String((req && req.path) || original.split('?')[0]);
  if (pathOnly === '/api' || pathOnly.toLowerCase().startsWith('/api/')) return '';
  return 'https://' + host + original;
}

module.exports = { canonicalHost, target };
