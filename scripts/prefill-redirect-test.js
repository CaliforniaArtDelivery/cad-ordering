/**
 * URL prefill parsing and the CANONICAL_HOST redirect gate.
 *   node scripts/prefill-redirect-test.js
 * Local only. The HTTP half uses a temp server and never writes a schedule sheet.
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const prefill = require('../public/prefill');
const canonical = require('../lib/canonical-host');

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  ok  :', m); }
  else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); }
};
const hdr = (t) => console.log('\n[' + t + ']');

hdr('city slugs');
ok(prefill.cityFromParam('irvine') === 'Irvine', 'irvine → Irvine');
ok(prefill.cityFromParam('newport-beach') === 'Newport Beach', 'newport-beach → Newport Beach');
ok(prefill.cityFromParam('la-jolla') === 'La Jolla', 'la-jolla → La Jolla');
ok(prefill.cityFromParam('rancho-santa-fe') === 'Rancho Santa Fe', 'rancho-santa-fe → Rancho Santa Fe');
ok(prefill.cityFromParam('san-francisco') === 'San Francisco', 'san-francisco → San Francisco');
ok(prefill.cityFromParam('carmel-by-the-sea') === 'Carmel-by-the-Sea', 'carmel-by-the-sea keeps its hyphens');
ok(prefill.cityFromParam('corona-del-mar') === 'Corona del Mar', 'corona-del-mar');
ok(prefill.cityFromParam('st-helena') === 'St. Helena', 'st-helena → St. Helena');
ok(prefill.cityFromParam('palm-springs') === 'Palm Springs', 'unknown slug is Title Case');
ok(prefill.cityFromParam('  Irvine  ') === 'Irvine', 'case and spaces are normalized');
ok(prefill.cityFromParam('<script>alert(1)</script>') === '', 'HTML is ignored');
ok(prefill.cityFromParam('irvine<img>') === '', 'a slug with a tag is ignored');
ok(prefill.cityFromParam('foo&bar') === '', 'ampersand is ignored');
ok(prefill.cityFromParam('') === '' && prefill.cityFromParam('a'.repeat(81)) === '', 'empty and overlong slugs are ignored');
ok(!/[<>&"]/.test(prefill.cityFromParam('not-a-real-place')), 'title case stays plain text');

hdr('service slugs');
const svc = {
  delivery: 'pickup_delivery',
  pickup_delivery: 'pickup_delivery',
  'pickup-delivery': 'pickup_delivery',
  installation: 'install_only',
  install_only: 'install_only',
  'install-only': 'install_only',
  'delivery-installation': 'delivery_install',
  'delivery-and-installation': 'delivery_install',
  delivery_install: 'delivery_install',
  'delivery-install': 'delivery_install',
  crating: 'crating_shipping',
  shipping: 'crating_shipping',
  'crating-shipping': 'crating_shipping',
  crating_shipping: 'crating_shipping',
};
Object.entries(svc).forEach(([raw, id]) => ok(prefill.serviceFromParam(raw) === id && prefill.serviceFromParam(raw.toUpperCase()) === id, raw + ' → ' + id));
ok(prefill.serviceFromParam('nope') === '', 'unknown service is ignored');
ok(prefill.serviceFromParam('pickup') === '' && prefill.serviceFromParam('delivery-only') === '', 'legacy services are not offered');
ok(prefill.serviceFromParam('<script>') === '', 'service HTML is ignored');
const both = prefill.read('?city=newport-beach&service=delivery&utm_source=citypage');
ok(both.city === 'Newport Beach' && both.service === 'pickup_delivery', 'read() takes city and service and ignores utm', both);
ok(prefill.read('?city=%3Cscript%3E&service=installation').city === '' && prefill.read('?city=%3Cscript%3E&service=installation').service === 'install_only', 'encoded HTML city is dropped, service still applies');

hdr('redirect gate');
const onrender = { headers: { host: 'cad-ordering-test.onrender.com' } };
ok(canonical.target({ ...onrender, method: 'GET', path: '/', originalUrl: '/' }, '') === '', 'unset CANONICAL_HOST does nothing');
ok(canonical.target({ ...onrender, method: 'GET', path: '/', originalUrl: '/?city=irvine&service=installation' }, 'order.example.com') === 'https://order.example.com/?city=irvine&service=installation', 'GET on an onrender host redirects and keeps the query');
ok(canonical.target({ ...onrender, method: 'HEAD', path: '/palomas', originalUrl: '/palomas' }, 'https://order.example.com/ignored') === 'https://order.example.com/palomas', 'HEAD redirects; a path on CANONICAL_HOST is stripped');
ok(canonical.target({ ...onrender, method: 'POST', path: '/', originalUrl: '/' }, 'order.example.com') === '', 'POST is not redirected');
ok(canonical.target({ ...onrender, method: 'POST', path: '/api/stripe/webhook', originalUrl: '/api/stripe/webhook' }, 'order.example.com') === '', 'Stripe webhook POST is not redirected');
ok(canonical.target({ ...onrender, method: 'GET', path: '/api/config', originalUrl: '/api/config' }, 'order.example.com') === '', 'GET /api/config is not redirected');
ok(canonical.target({ headers: { host: 'order.example.com' }, method: 'GET', path: '/', originalUrl: '/' }, 'order.example.com') === '', 'the branded host itself is not redirected');
ok(canonical.target({ headers: { host: 'localhost:3000' }, method: 'GET', path: '/', originalUrl: '/' }, 'order.example.com') === '', 'localhost is not redirected');
ok(canonical.target({ ...onrender, method: 'GET', path: '/', originalUrl: '//' }, 'evil.com') === '', 'a protocol-relative URL is not used as the target');
ok(canonical.canonicalHost('not a host') === '', 'a bad CANONICAL_HOST is ignored');

function hit(port, method, urlPath, host) {
  return new Promise((resolve, reject) => {
    const r = http.request({ hostname: '127.0.0.1', port, method, path: urlPath, headers: { Host: host } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode, location: res.headers.location || '', robots: res.headers['x-robots-tag'] || '' });
    });
    r.on('error', reject);
    if (method === 'POST') r.write('{}');
    r.end();
  });
}
function start(port, canonicalHostEnv) {
  const env = { ...process.env, PORT: String(port), STORAGE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'cad-canon-')), TEST_MODE: '1', BASE_URL: 'http://127.0.0.1:' + port, NODE_ENV: 'test', SKIP_GEOCODE: '1' };
  delete env.STRIPE_SECRET_KEY; delete env.SHEETS_WEBHOOK_URL; delete env.SHEETS_WEBHOOK_SECRET; delete env.ADMIN_KEY;
  if (canonicalHostEnv) env.CANONICAL_HOST = canonicalHostEnv; else delete env.CANONICAL_HOST;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: 'ignore' });
  return child;
}
async function up(port) {
  for (let i = 0; i < 50; i++) {
    try { await hit(port, 'GET', '/api/config', '127.0.0.1:' + port); return; } catch (_) { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('server did not start on ' + port);
}

(async () => {
  const plain = start(4795, '');
  const branded = start(4796, 'order.example.com');
  try {
    await up(4795); await up(4796);
    const none = await hit(4795, 'GET', '/?city=irvine', 'cad-ordering-test.onrender.com');
    ok(none.status === 200 && !none.location && none.robots === 'noindex, nofollow', 'live gate unset: onrender host is not redirected and stays noindex', none);
    const home = await hit(4796, 'GET', '/?city=irvine&service=installation', 'cad-ordering-test.onrender.com');
    ok(home.status === 301 && home.location === 'https://order.example.com/?city=irvine&service=installation' && home.robots === 'noindex, nofollow', 'live gate set: GET redirects and keeps noindex', home);
    const head = await hit(4796, 'HEAD', '/', 'cad-ordering-test.onrender.com');
    ok(head.status === 301 && head.location === 'https://order.example.com/', 'HEAD redirects');
    const post = await hit(4796, 'POST', '/api/quote', 'cad-ordering-test.onrender.com');
    ok(post.status !== 301 && !post.location, 'POST /api/quote is not redirected', post);
    const cfg = await hit(4796, 'GET', '/api/config', 'cad-ordering-test.onrender.com');
    ok(cfg.status === 200 && !cfg.location && cfg.robots === 'noindex, nofollow', 'GET /api/config stays 200 on the onrender host', cfg);
    const local = await hit(4796, 'GET', '/', '127.0.0.1:4796');
    ok(local.status === 200 && !local.location, 'a non-onrender Host is not redirected even when CANONICAL_HOST is set', local);
  } catch (e) {
    fail++;
    console.log('  FAIL: http', e && e.stack || e);
  } finally {
    plain.kill(); branded.kill();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
