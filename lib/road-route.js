/**
 * Cached server-side road routing for long dedicated-trip legs.
 * Uses the public OSRM driving router (no API key). Results stay in memory for a week.
 * A miss or a failed lookup returns null so dedicated pricing can fall back to the long-haul estimate.
 */
const TTL_MS = 7 * 24 * 3600 * 1000;
const TIMEOUT_MS = 2500;
const HOSTS = [
  'https://router.project-osrm.org/route/v1/driving/',
  'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
];
const cache = new Map();
const inflight = new Map();

const enabled = () => {
  if (process.env.ROAD_ROUTE === '0') return false;
  if (process.env.ROAD_ROUTE === '1') return true;
  return process.env.NODE_ENV === 'production';
};
const keyOf = (a, b) => `${Number(a[0]).toFixed(4)},${Number(a[1]).toFixed(4)}>${Number(b[0]).toFixed(4)},${Number(b[1]).toFixed(4)}`;
const fresh = (row) => row && Date.now() - row.at < TTL_MS;

function cached(a, b) {
  if (!a || !b) return null;
  const row = cache.get(keyOf(a, b));
  return fresh(row) ? { km: row.km, durationH: row.durationH } : null;
}

async function fetchRoute(a, b) {
  const path = `${a[1]},${a[0]};${b[1]},${b[0]}?overview=false`;
  let lastErr = null;
  for (const host of HOSTS) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(host + path, {
        signal: ac.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'CAD-ordering/1.0 (dedicated-trip pricing)' },
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json();
      const route = body && body.code === 'Ok' && body.routes && body.routes[0];
      const meters = route && Number(route.distance);
      const seconds = route && Number(route.duration);
      if (!(meters > 0) || !(seconds > 0)) throw new Error('empty route');
      return { km: meters / 1000, durationH: seconds / 3600 };
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('route failed');
}

async function lookup(a, b) {
  if (!enabled() || !a || !b) return cached(a, b);
  const hit = cached(a, b);
  if (hit) return hit;
  const key = keyOf(a, b);
  if (inflight.has(key)) return inflight.get(key);
  const pending = fetchRoute(a, b).then((row) => {
    cache.set(key, { ...row, at: Date.now() });
    return row;
  }).catch(() => null).finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

async function prefetchPairs(pairs) {
  if (!enabled()) return;
  const uniq = [];
  const seen = new Set();
  for (const pair of pairs || []) {
    if (!pair || !pair[0] || !pair[1]) continue;
    const key = keyOf(pair[0], pair[1]);
    if (seen.has(key) || cached(pair[0], pair[1])) continue;
    seen.add(key);
    uniq.push(pair);
  }
  await Promise.all(uniq.map(([a, b]) => lookup(a, b)));
}

function _setForTests(a, b, row) {
  cache.set(keyOf(a, b), { km: row.km, durationH: row.durationH, at: Date.now() });
}
function _resetForTests() { cache.clear(); inflight.clear(); }

module.exports = { enabled, cached, lookup, prefetchPairs, _setForTests, _resetForTests };
