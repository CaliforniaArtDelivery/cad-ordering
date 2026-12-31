// Routes authenticated TEST- requests to a separate process with its own storage.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { fork } = require('child_process');
const QA = require('./qa-checker');

const POST_ROUTES = new Set([
  '/api/quote', '/api/orders', '/api/drafts', '/api/events', '/api/upload',
  '/api/install-visit-fit', '/api/discount-code', '/api/verify-address',
  '/api/availability', '/api/time-windows',
  '/api/palomas/quote', '/api/palomas/availability', '/api/palomas/orders',
]);
const COPY_ENV = [
  'PATH', 'TZ', 'LANG', 'NODE_ENV', 'DATE_GUARD', 'DAILY_JOB_CAP', 'FLAG_AT_ROWS',
  'HELPER_HOLD_ORDERS', 'HOLD_LINK_MS', 'HOLD_MS', 'LIVE_SCHEDULE_MAX_AGE_MS',
  'LIVE_SCHEDULE_WARN_AGE_MS', 'MEMBER_CODES', 'MORNING_UNLOCK_STOPS',
  'PALOMAS_STAFF_CODE_SHA256', 'REVIEW_DIM_IN', 'ROAD_ROUTE', 'SKIP_GEOCODE',
  'ZELLE_HOLD_HOURS', 'SUBMIT_SCHEDULE_MAX_AGE_MS', 'SUBMIT_SCHEDULE_WAIT_MS',
  'CODE_TRIES_PER_MIN',
];

const isTestName = (v) => typeof v === 'string' && /^TEST-.+/.test(v.trim());
const enabled = () => String(process.env.QA_CHECKER_TOKEN || '').trim().length >= 24;

function normalize(p) {
  const x = String(p || '/').toLowerCase().replace(/\/+$/, '');
  return x || '/';
}

function namesFor(req, p) {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const out = [];
  const add = (v) => { if (v !== undefined && v !== null) out.push(v); };
  if (p === '/api/orders') add(b.contact && typeof b.contact === 'object' ? b.contact.name : undefined);
  else if (p === '/api/palomas/orders') add(b.delivery && typeof b.delivery === 'object' ? b.delivery.name : undefined);
  else if (p === '/api/drafts') add(b.name);
  else {
    if (b.contact && typeof b.contact === 'object') add(b.contact.name);
    if (p.startsWith('/api/palomas/') && b.delivery && typeof b.delivery === 'object') add(b.delivery.name);
    if (p !== '/api/events') add(b.name);
    if (p === '/api/discount-code' && b.order && b.order.contact && typeof b.order.contact === 'object') add(b.order.contact.name);
  }
  if (!out.length && (req.method === 'GET' || req.is('multipart/form-data'))) add(req.get('x-cad-test-name'));
  return out;
}

function allowed(method, p) {
  if (method === 'POST' && POST_ROUTES.has(p)) return true;
  if (method === 'POST' && /^\/api\/orders\/[^/]+\/(pay|mock-payment-update)$/.test(p)) return true;
  if (method === 'GET' && (/^\/api\/orders\/[^/]+$/.test(p) || /^\/api\/drafts\/[^/]+$/.test(p) || p === '/api/qa-test/log')) return true;
  return false;
}

function createSandbox() {
  const storage = require('./storage');
  const root = path.join(storage.ROOT, 'qa-test');
  const logFile = path.join(root, 'data', 'TEST-log.jsonl');
  const internal = crypto.randomBytes(32).toString('hex');
  let child = null, starting = null, port = null, idle = null;
  let seq = 0;
  const pending = new Map();
  let chain = Promise.resolve();

  function stop() {
    clearTimeout(idle);
    const c = child;
    child = null; port = null; starting = null;
    for (const [, p] of pending) { clearTimeout(p.timer); p.reject(new Error('QA sandbox stopped')); }
    pending.clear();
    if (c) { try { c.kill('SIGTERM'); } catch (_) {} }
  }
  process.once('exit', () => { if (child) { try { child.kill('SIGTERM'); } catch (_) {} } });

  function start() {
    if (child && port) return Promise.resolve(port);
    if (starting) return starting;
    starting = new Promise((resolve, reject) => {
      let c;
      try {
        fs.mkdirSync(path.join(root, 'data'), { recursive: true, mode: 0o700 });
        // Refuse a symlinked test directory rather than risk writing into live storage.
        const actualRoot = fs.realpathSync(root);
        const expectedRoot = path.join(fs.realpathSync(storage.ROOT), 'qa-test');
        if (actualRoot !== expectedRoot) throw new Error('QA test storage is not a separate directory');

        const env = {};
        for (const k of COPY_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
        const live = require('./live-mode').on();
        Object.assign(env, {
          CAD_QA_SANDBOX: '1',
          CAD_QA_INTERNAL_SECRET: internal,
          STORAGE_DIR: root,
          PORT: '0',
          BASE_URL: 'http://127.0.0.1',
          QA_CHECKER_TOKEN: String(process.env.QA_CHECKER_TOKEN || '').trim(),
          LIVE_PAYMENTS: live ? '1' : '0',
          TEST_MODE: live ? '0' : '1',
          ROAD_ROUTE: require('./road-route').enabled() ? '1' : '0',
          SHEETS_BACKOFF_SCALE: '0.01',
          SHEETS_PUMP_MS: '200',
        });
        c = fork(path.join(__dirname, 'qa-sandbox-worker.js'), [], {
          cwd: path.join(__dirname, '..'),
          env,
          execArgv: [],
          silent: true,
        });
      } catch (e) { starting = null; reject(e); return; }
      child = c;
      c.stdout.on('data', () => {});
      c.stderr.on('data', (d) => {
        // Child diagnostics remain in the separate test directory, not production alerts.
        try { fs.appendFileSync(path.join(root, 'data', 'TEST-stderr.log'), d, { mode: 0o600 }); } catch (_) {}
      });
      const timer = setTimeout(() => {
        reject(new Error('QA sandbox start timed out'));
        if (child === c) stop();
      }, 15000);
      c.on('message', (m) => {
        if (!m) return;
        if (m.type === 'ready') {
          clearTimeout(timer);
          if (child === c) { port = m.port; starting = null; resolve(port); }
        } else if (m.id && pending.has(m.id)) {
          const p = pending.get(m.id);
          pending.delete(m.id);
          clearTimeout(p.timer);
          if (m.error) p.reject(new Error(m.error)); else p.resolve(m);
        }
      });
      c.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
        if (child === c) stop();
      });
      c.on('exit', () => {
        clearTimeout(timer);
        if (child === c) {
          child = null; port = null; starting = null;
          for (const [, p] of pending) { clearTimeout(p.timer); p.reject(new Error('QA sandbox exited')); }
          pending.clear();
        }
        reject(new Error('QA sandbox exited'));
      });
    });
    return starting;
  }

  function ipc(message) {
    return new Promise((resolve, reject) => {
      if (!child || !child.connected) return reject(new Error('QA sandbox unavailable'));
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('QA sandbox IPC timed out')); }, 10000);
      pending.set(id, { resolve, reject, timer });
      child.send({ ...message, id }, (e) => {
        if (e && pending.has(id)) { clearTimeout(timer); pending.delete(id); reject(e); }
      });
    });
  }

  function readStream(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0, failed = false;
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          if (!failed) { failed = true; const e = new Error('upload too large'); e.status = 413; reject(e); }
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks)); });
      req.on('error', reject);
    });
  }

  function forward(targetPort, method, url, headers, body) {
    return new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: targetPort, method, path: url, headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode || 502, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      });
      r.setTimeout(40000, () => r.destroy(new Error('QA sandbox request timed out')));
      r.on('error', reject);
      r.end(body);
    });
  }

  function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
  }

  function calendarCopy() {
    const SD = require('./sheet-days');
    const status = SD.status();
    const days = structuredClone(SD.days());
    const holds = require('./holds').readonlySnapshot();
    for (const h of holds) {
      for (const [iso, n] of Object.entries(h.dates || {})) {
        if (days[iso]) days[iso].jobRows = Number(days[iso].jobRows || 0) + Number(n || 0);
      }
    }
    return {
      fetchedAt: status.fetchedAt ? Date.parse(status.fetchedAt) : 0,
      days,
      error: status.error || null,
      configured: require('./sheets-sync').configured() || !!(process.env.SHEET_DAYS_FIXTURE && process.env.NODE_ENV !== 'production'),
    };
  }

  function redact(value) {
    if (Array.isArray(value)) return value.map(redact);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (/^(qaCheckerToken|staffTestToken|token|pin|code|card|routing|account|secret|password|cvc|cvv)$/i.test(k)) out[k] = '[redacted]';
        else out[k] = redact(v);
      }
      return out;
    }
    return value;
  }

  async function handle(req, res, p, names) {
    const targetPort = await start();
    // Copy the calendar, refreshing only through the read-only days action.
    // This avoids the calendar alert that a failed normal refresh can send.
    const SD = require('./sheet-days');
    const sync = require('./sheets-sync');
    const cal = calendarCopy();
    if (sync.configured() && SD.ageMs() > Number(process.env.SUBMIT_SCHEDULE_MAX_AGE_MS || 60e3)) {
      try {
        const fresh = await Promise.race([
          sync.call({ action: 'days' }),
          new Promise((resolve) => { const t = setTimeout(() => resolve(null), 5000); t.unref(); }),
        ]);
        if (fresh && fresh.ok === true && fresh.days) {
          cal.days = structuredClone(fresh.days);
          for (const h of require('./holds').readonlySnapshot()) {
            for (const [iso, n] of Object.entries(h.dates || {})) {
              if (cal.days[iso]) cal.days[iso].jobRows = Number(cal.days[iso].jobRows || 0) + Number(n || 0);
            }
          }
          cal.fetchedAt = Date.now();
          cal.error = null;
        }
      } catch (_) { /* retain the cached calendar; stale calendars fail closed in the sandbox */ }
    }
    await ipc({ type: 'calendar', calendar: cal });

    const orderMatch = p.match(/^\/api\/orders\/([^/]+)(?:\/.*)?$/);
    if (orderMatch) {
      let id = '';
      try { id = decodeURIComponent(req.path.split('/')[3] || ''); } catch (_) {}
      const orders = readJson(path.join(root, 'data', 'orders.json'), []);
      const o = orders.find((x) => String(x.id) === id);
      if (!o) return res.status(404).json({ error: 'test order not found', qaIsolated: true });
      if (!isTestName(o.contact && o.contact.name)) return res.status(400).json({ error: 'Stored order is not a TEST- order', qaIsolated: true });
    }
    if (req.method === 'GET' && p === '/api/qa-test/log') {
      let entries = [];
      try { entries = fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).slice(-100).map((l) => JSON.parse(l)); } catch (_) {}
      return res.json({ qaIsolated: true, entries });
    }

    let body;
    const headers = {
      'x-cad-internal-sandbox': internal,
      'x-cad-qa-checker': String(process.env.QA_CHECKER_TOKEN || '').trim(),
    };
    if (req.get('user-agent')) headers['user-agent'] = req.get('user-agent');
    let input = req.body && typeof req.body === 'object' ? { ...req.body } : {};
    delete input.qaCheckerToken;
    delete input.staffTestToken;

    if (req.method === 'POST' && p === '/api/upload') {
      if (!req.is('multipart/form-data')) return res.status(400).json({ error: 'Test upload must be multipart/form-data', qaIsolated: true });
      body = await readStream(req, 25 * 1024 * 1024);
      headers['content-type'] = req.get('content-type');
      input = { upload: true };
    } else if (req.method === 'POST') {
      body = Buffer.from(JSON.stringify(input));
      headers['content-type'] = 'application/json';
    }
    if (body) headers['content-length'] = String(body.length);

    // Ensure the request itself can be recorded before any sandbox action.
    await ipc({ type: 'log', record: { type: 'request', method: req.method, path: p, name: names[0], input: redact(input) } });

    // Forward only the path; admin or other query credentials are not needed.
    const result = await forward(targetPort, req.method, req.path, headers, body);
    let parsed = null;
    try { parsed = JSON.parse(result.body.toString('utf8')); } catch (_) {}
    const q = parsed && (parsed.quote || (parsed.order && parsed.order.quote) || parsed);
    await ipc({
      type: 'log',
      record: {
        type: 'response', method: req.method, path: p, status: result.status,
        id: parsed && (parsed.id || (parsed.order && parsed.order.id)) || undefined,
        orderStatus: parsed && (parsed.status || (parsed.order && parsed.order.status)) || undefined,
        total: q && typeof q.total === 'number' ? q.total : undefined,
        error: parsed && typeof parsed.error === 'string' ? parsed.error : undefined,
      },
    });
    res.status(result.status);
    res.setHeader('X-CAD-Test-Mode', 'isolated');
    res.setHeader('Cache-Control', 'no-store');
    if (result.headers['content-type']) res.setHeader('Content-Type', result.headers['content-type']);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return res.json({ ...parsed, qaIsolated: true });
    return res.send(result.body);
  }

  function middleware(req, res, next) {
    const p = normalize(req.path);
    if (!p.startsWith('/api/') && p !== '/api') return next();
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const carried = QA.carriesToken(req, b);

    if (!carried) {
      // A reserved TEST- ID can only be read or paid through the isolated process.
      if (/^\/api\/orders\/test-cad-/i.test(p)) return res.status(404).json({ error: 'not found' });
      // If checker mode is enabled, an unauthenticated TEST- submission must not become a real job.
      if (enabled() && req.method === 'POST') {
        const names = namesFor(req, p);
        if (names.some((n) => typeof n === 'string' && /^\s*TEST-/i.test(n))) {
          return res.status(403).json({ error: 'TEST- requests require a valid checker token. Nothing was saved.', qaCheckerInvalid: true });
        }
      }
      return next();
    }

    const header = req.get('x-cad-qa-checker');
    const hasBody = Object.prototype.hasOwnProperty.call(b, 'qaCheckerToken');
    const valid = (header == null || QA.tokenOk(header)) && (!hasBody || QA.tokenOk(b.qaCheckerToken));
    if (!valid) return res.status(403).json({ error: QA.INVALID_MSG, qaCheckerInvalid: true });

    const names = namesFor(req, p);
    if (!names.length || !names.every(isTestName)) {
      return res.status(400).json({ error: 'Checker requests require a customer name starting with TEST-. Nothing was saved.', qaIsolated: true });
    }
    if (!allowed(req.method, p)) return res.status(403).json({ error: 'This endpoint is not available in checker test mode. Nothing was saved.', qaIsolated: true });

    // Serialize test requests so calendar snapshots and logs stay consistent.
    const run = async () => {
      clearTimeout(idle);
      try { await handle(req, res, p, names); }
      catch (e) {
        console.error('QA sandbox:', e.message);
        if (!e.status) stop();
        if (!res.headersSent) res.status(e.status || 503).json({ error: 'Checker test mode is unavailable. Nothing was sent to the live ordering flow.', qaIsolated: true });
      } finally {
        clearTimeout(idle);
        idle = setTimeout(stop, 10 * 60 * 1000);
        idle.unref();
      }
    };
    chain = chain.then(run, run);
  }
  return { middleware, stop };
}

module.exports = { createSandbox, isTestName };
