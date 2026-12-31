#!/usr/bin/env node
// Offline isolation test: live-mode parent, local fake Sheets bridge and fake Stripe.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-isolated-'));
const STORE = path.join(TMP, 'storage');
fs.mkdirSync(STORE, { recursive: true });
const TOKEN = 'isolated-checker-token-0123456789abcdef';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  ok  :', m); }
  else { fail++; console.log('  FAIL:', m, extra === undefined ? '' : JSON.stringify(extra).slice(0, 900)); }
};
const portFree = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const read = (p, d = '') => { try { return fs.readFileSync(p, 'utf8'); } catch (_) { return d; } };
const json = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return d; } };

// Use the repository's offline route calendar as the fake live calendar.
const Module = require('module');
const sdPath = path.join(ROOT, 'lib', 'sheet-days.js');
const sdModule = new Module(sdPath, module);
sdModule.filename = sdPath;
sdModule.paths = module.constructor._nodeModulePaths(path.dirname(sdPath));
sdModule._compile(fs.readFileSync(sdPath, 'utf8') + String.fromCharCode(10) + 'module.exports.catalogDigest = catalogDigest;', sdPath);
const calendar = sdModule.exports.catalogDigest();

const bridgeCalls = [];
const bridge = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let b = {}; try { b = JSON.parse(raw); } catch (_) {}
    bridgeCalls.push(b);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      ok: true, days: calendar, verified: true,
      rowsWritten: (b.rows || []).length, rowCount: (b.rows || []).length,
      written: (b.jobs || []).map((j) => ({ id: j.id, rows: [] })), found: {}, results: [],
    }));
  });
});

const children = new Set();
async function startServer(store, withToken = true) {
  const port = await portFree();
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME || TMP,
    PORT: String(port), STORAGE_DIR: store, NODE_ENV: 'test',
    LIVE_PAYMENTS: '1', STRIPE_SECRET_KEY: 'sk_live_fakeonly0123456789',
    STRIPE_WEBHOOK_SECRET: 'whsec_fakeonly',
    SHEETS_WEBHOOK_URL: 'http://127.0.0.1:' + bridge.address().port + '/exec',
    SHEETS_WEBHOOK_SECRET: 'local-bridge-secret',
    FAKE_STRIPE_LOG: path.join(TMP, 'stripe.jsonl'),
    SKIP_GEOCODE: '1', ROAD_ROUTE: '0', DAILY_JOB_CAP: '500',
    SHEETS_PUMP_MS: '100', DRAFTS_PUMP_MS: '200', ABANDON_MS: '100',
    SHEETS_BACKOFF_SCALE: '0.01',
  };
  if (withToken) env.QA_CHECKER_TOKEN = TOKEN;
  const c = spawn(process.execPath, ['-r', path.join(__dirname, 'fixtures', 'fake-stripe-preload.js'), 'server.js'], {
    cwd: ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(c);
  let output = '';
  c.stdout.on('data', (d) => { output += d; });
  c.stderr.on('data', (d) => { output += d; });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) {
    try { await fetch(base + '/api/config'); break; } catch (_) { await sleep(100); }
  }
  return { c, base, output: () => output };
}
function stopServer(s) {
  if (!s) return;
  try { process.kill(-s.c.pid, 'SIGTERM'); } catch (_) {}
  children.delete(s.c);
}
async function call(s, method, p, body, mode) {
  const headers = {};
  let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  if (mode === 'qa') { headers['x-cad-qa-checker'] = TOKEN; }
  if (mode === 'bad') headers['x-cad-qa-checker'] = 'wrong-token-value-xxxxxxxxxxxx';
  if (mode === 'qa' && (method === 'GET' || body instanceof FormData)) headers['x-cad-test-name'] = 'TEST-Checker';
  if (body instanceof FormData) { payload = body; delete headers['Content-Type']; }
  const r = await fetch(s.base + p, { method, headers, body: payload });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch (_) {}
  return { status: r.status, j, text, isolated: r.headers.get('x-cad-test-mode') };
}

function liveFiles() {
  const out = {};
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (p === path.join(STORE, 'qa-test')) continue;
      if (e.isDirectory()) walk(p); else out[path.relative(STORE, p)] = read(p);
    }
  };
  walk(STORE);
  return out;
}

(async () => {
  let s, off;
  try {
    await new Promise((r) => bridge.listen(0, '127.0.0.1', r));
    s = await startServer(STORE);
    const stop = { street: '1 Market St', city: 'San Francisco', state: 'CA', zip: '94105', contactName: 'Pat', contactPhone: '415-234-5678', contactRole: 'Homeowner', accessMode: 'ground', fits: 'yes' };
    const contact = { name: 'Alice Client', email: 'alice@example.org', phone: '415-234-5678', clientType: 'Collector' };
    const good = { service: 'pickup_delivery', items: [{ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 1000, description: 'Canvas' }], pickup: stop, dropoff: { ...stop, street: '2 Market St' } };
    const capture = 'shared-capture-0123456789';
    const normalQuote = await call(s, 'POST', '/api/quote', { ...good, captureId: capture });
    const draft = await call(s, 'POST', '/api/drafts', { id: capture, name: contact.name, email: contact.email, phone: contact.phone, ...good });
    ok(draft.status === 200, 'normal customer draft is saved', draft.j);

    const av = await call(s, 'POST', '/api/availability', good);
    const day = av.j && (av.j.days || []).find((d) => typeof d === 'object' ? (d.date || d.iso) : d);
    const date = day ? (typeof day === 'object' ? (day.date || day.iso) : day) : '';
    ok(!!date, 'availability returns a booking date', av.j);
    const dated = { ...good, contact, payer: 'me', schedule: { date, deliveryDate: date, timePref: 'none', deliveryTimePref: 'none' } };
    const real = await call(s, 'POST', '/api/orders', { ...dated, notes: 'normal booking' });
    ok(real.status === 200 && real.j && real.j.id && !real.j.order.qaChecker, 'normal dated order is created in the live store', real.j);

    await sleep(800);
    const before = liveFiles();
    const callMark = bridgeCalls.length;
    const stripeBefore = read(path.join(TMP, 'stripe.jsonl'));
    const tc = { ...contact, name: 'TEST-Checker' }; // same email and phone: must not match the real draft
    const tq = await call(s, 'POST', '/api/quote', { ...good, contact: tc, captureId: capture }, 'qa');
    ok(tq.status === 200 && tq.isolated === 'isolated' && tq.j.qaIsolated === true, 'authenticated quote runs in isolated mode', tq.j);
    ok(tq.j && normalQuote.j && tq.j.total === normalQuote.j.total, 'isolated quote price matches the normal quote', { test: tq.j && tq.j.total, normal: normalQuote.j && normalQuote.j.total });

    const td = await call(s, 'POST', '/api/drafts', { id: capture, name: tc.name, email: tc.email, phone: tc.phone, ...good, qaCheckerToken: TOKEN });
    ok(td.status === 200 && td.j.qaIsolated, 'body-token draft is saved separately', td.j);

    const qr = await call(s, 'POST', '/api/orders', {
      ...good, contact: tc, payer: 'other', payerOther: { name: 'Payer', email: 'payer@example.org', phone: '415-234-1111' },
      schedule: { date: '', deliveryDate: '', timePref: 'none', deliveryTimePref: 'none' },
      quoteOnly: true, captureId: capture, notes: 'test quote request',
    }, 'qa');
    ok(qr.status === 200 && qr.j && /^TEST-CAD-/.test(qr.j.id) && qr.j.order.qaChecker === true, 'quote request is stored as a separate TEST order', qr.j);

    const methods = ['card', 'ach', 'zelle'];
    for (const method of methods) {
      const o = await call(s, 'POST', '/api/orders', { ...dated, contact: tc, captureId: capture, notes: 'test booking ' + method }, 'qa');
      ok(o.status === 200 && o.j && /^TEST-CAD-/.test(o.j.id), method + ': dated test order created', o.j);
      if (o.j && o.j.id) {
        const p = await call(s, 'POST', '/api/orders/' + o.j.id + '/pay', {
          contact: tc, method, save: true, routing: '110000000', account: '000123456789', card: '4242424242424242',
        }, 'qa');
        ok(p.status === 200 && p.j && p.j.qaIsolated && !p.j.redirect, method + ': payment is simulated inside the sandbox', p.j);
        const pub = await call(s, 'GET', '/api/orders/' + o.j.id);
        ok(pub.status === 404, method + ': test order is not visible to the public', pub.status);
      }
    }

    const pal = {
      placedBy: { name: 'Arnie' }, pickupLocation: 'salinas', courtesy: false,
      items: [{ name: 'Table Lamp', kind: 'Table Lamp', size: 'small', value: 995, qty: 1 }],
      delivery: { name: 'TEST-Checker', phone: '831-234-5678', email: 'paloma-test@example.org', street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921' },
      access: { mode: 'ground' }, captureId: capture,
    };
    const pq = await call(s, 'POST', '/api/palomas/quote', pal, 'qa');
    ok(pq.status === 200 && pq.j.qaIsolated, "Paloma's quote is isolated", pq.j);
    const po = await call(s, 'POST', '/api/palomas/orders', { ...pal, quoteOnly: true }, 'qa');
    ok(po.status === 200 && po.j && /^TEST-CAD-/.test(po.j.id), "Paloma's quote request is isolated", po.j);

    for (const [p, extra] of [
      ['/api/events', { name: 'test-event' }],
      ['/api/availability', good],
      ['/api/time-windows', dated],
      ['/api/discount-code', { code: 'JT', order: good }],
      ['/api/verify-address', { address: stop }],
    ]) {
      const r = await call(s, 'POST', p, { ...extra, contact: tc }, 'qa');
      ok(r.status === 200 && r.j && r.j.qaIsolated, p + ' is isolated', r.j);
    }

    const fd = new FormData();
    fd.append('photos', new Blob([fs.readFileSync(path.join(__dirname, 'sample-artwork.png'))], { type: 'image/png' }), 'art.png');
    const up = await call(s, 'POST', '/api/upload', fd, 'qa');
    ok(up.status === 200 && up.j && up.j.files && up.j.files.length === 1, 'test upload is stored separately', up.j);
    if (up.j && up.j.files && up.j.files[0]) {
      const publicUpload = await call(s, 'GET', up.j.files[0]);
      ok(publicUpload.status === 404, 'test upload is not served from public uploads', publicUpload.status);
    }

    const cross = await call(s, 'POST', '/api/orders/' + real.j.id + '/pay', { contact: tc, method: 'card' }, 'qa');
    ok(cross.status === 404, 'checker cannot pay a real order', cross.j);

    const negatives = [
      ['wrong token', '/api/orders', { ...dated, contact: tc }, 'bad', 403],
      ['valid token without TEST- name', '/api/orders', dated, 'qa', 400],
      ['TEST- name without token', '/api/orders', { ...dated, contact: tc }, null, 200],
      ['TEST- draft without token', '/api/drafts', { id: 'another-capture-012345', name: 'TEST-Checker', email: 'x@example.org' }, null, 200],
      ['conflicting body and header tokens', '/api/quote', { ...good, contact: tc, qaCheckerToken: 'wrong' }, 'qa', 403],
      ['admin endpoint', '/api/admin/abandoned/push', { contact: tc }, 'qa', 403],
      ['Stripe webhook', '/api/stripe/webhook', { contact: tc }, 'qa', 403],
    ];
    for (const [label, p, body, mode, expected] of negatives) {
      const r = await call(s, 'POST', p, body, mode);
      ok(r.status === expected, label + (expected === 200 ? ' stays in the sandbox' : ' is refused'), { status: r.status, body: r.j });
      if (expected === 200) ok(r.j && r.j.qaIsolated, label + ' response is marked isolated', r.j);
    }

    await sleep(1200);
    const after = liveFiles();
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => before[k] !== after[k]);
    ok(changed.length === 0, 'live orders, drafts, holds, uploads, outbox and queues are unchanged', { changed, before: Object.fromEntries(changed.map((k) => [k, (before[k] || '').slice(-500)])), after: Object.fromEntries(changed.map((k) => [k, (after[k] || '').slice(-500)])) });
    const leaked = bridgeCalls.slice(callMark).filter((b) => !(b.action === 'days'));
    ok(leaked.length === 0, 'no test data, alerts or emails reach the live Sheets bridge', leaked.map((b) => ({ action: b.action, subject: b.subject, orderId: b.orderId })));
    ok(read(path.join(TMP, 'stripe.jsonl')) === stripeBefore, 'no Stripe call occurs during checker requests');

    const logText = read(path.join(STORE, 'qa-test', 'data', 'TEST-log.jsonl'));
    const logs = logText.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    ok(logs.some((l) => l.action === 'abandonedSchedule'), 'TEST log records the simulated quote-request write', [...new Set(logs.map((l) => l.action || l.type))]);
    ok(logs.some((l) => l.action === 'order'), 'TEST log records the simulated schedule write', [...new Set(logs.map((l) => l.action || l.type))]);
    ok(!logText.includes(TOKEN) && !logText.includes('4242424242424242'), 'TEST log contains neither the checker token nor card details');
    const logRead = await call(s, 'GET', '/api/qa-test/log', undefined, 'qa');
    ok(logRead.status === 200 && logRead.j.entries.length > 0, 'checker can read the separate TEST log');

    // Fail closed if the sandbox process dies: the next request starts a new sandbox or fails,
    // but never falls back to the live handler.
    const livePay = await call(s, 'POST', '/api/orders/' + real.j.id + '/pay', { method: 'card' });
    ok(livePay.status === 200 && livePay.j && /checkout\.stripe\.test/.test(livePay.j.redirect || ''), 'normal customer can still open checkout (fake Stripe)', livePay.j);
    ok(read(path.join(TMP, 'stripe.jsonl')).includes('sessions.create'), 'fake Stripe records the normal customer checkout');
    const normalAfter = await call(s, 'POST', '/api/orders', { ...good, contact, payer: 'me', quoteOnly: true, notes: 'normal quote after tests' });
    ok(normalAfter.status === 200 && normalAfter.j && !normalAfter.j.qaIsolated, 'normal quote requests still use the live path', normalAfter.j);

    off = await startServer(path.join(TMP, 'disabled'), false);
    const disabledLiveBefore = json(path.join(TMP, 'disabled', 'data', 'orders.json'), []);
    const disabled = await call(off, 'POST', '/api/orders', { ...dated, contact: tc });
    ok(disabled.status === 200 && disabled.j && disabled.j.qaIsolated && /^TEST-CAD-/.test(disabled.j.id || ''), 'unset QA_CHECKER_TOKEN still routes a TEST- order into the sandbox', disabled.j);
    ok(json(path.join(TMP, 'disabled', 'data', 'orders.json'), []).length === disabledLiveBefore.length, 'unset-token TEST- order makes no live order write');
    const disabledNormal = await call(off, 'POST', '/api/quote', { ...good, contact });
    ok(disabledNormal.status === 200 && disabledNormal.j && !disabledNormal.j.qaIsolated && disabledNormal.j.total > 0, 'a normal name stays on the live quote path when the token is unset', disabledNormal.j);
    const disabledBad = await call(off, 'POST', '/api/orders', { ...dated, contact: tc }, 'bad');
    ok(disabledBad.status === 403 && disabledBad.j && disabledBad.j.qaCheckerInvalid, 'a carried checker token is still refused when QA_CHECKER_TOKEN is unset', disabledBad.j);
    const tokenedBad = await call(s, 'POST', '/api/orders', { ...dated, contact: tc }, 'bad');
    ok(tokenedBad.status === 403 && tokenedBad.j && tokenedBad.j.qaCheckerInvalid, 'token set + bad token gets a 403', tokenedBad.j);

    // Fail closed when sandbox storage cannot be created.
    const brokenStore = path.join(TMP, 'broken');
    fs.mkdirSync(brokenStore);
    fs.writeFileSync(path.join(brokenStore, 'qa-test'), 'not a directory');
    const broken = await startServer(brokenStore);
    try {
      const r = await call(broken, 'POST', '/api/orders', { ...dated, contact: tc }, 'qa');
      ok(r.status === 503, 'sandbox startup failure returns 503', r.j);
      ok(json(path.join(brokenStore, 'data', 'orders.json'), []).length === 0, 'sandbox failure never falls through to live orders');
    } finally { stopServer(broken); }
  } catch (e) {
    fail++;
    console.error(e);
  } finally {
    if (fail && s) {
      console.log('--- parent output ---\n' + s.output().slice(-3000));
      console.log('--- sandbox stderr ---\n' + read(path.join(STORE, 'qa-test', 'data', 'TEST-stderr.log')).slice(-3000));
    }
    stopServer(s); stopServer(off);
    for (const c of children) { try { process.kill(-c.pid, 'SIGTERM'); } catch (_) {} }
    bridge.close();
    fs.rmSync(TMP, { recursive: true, force: true });
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    setTimeout(() => process.exit(fail ? 1 : 0), 100);
  }
})();
