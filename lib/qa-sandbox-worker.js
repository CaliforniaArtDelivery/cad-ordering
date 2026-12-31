// Child process for authenticated checker requests. Started only by lib/qa-sandbox.js.
// Preloaded behavior runs before server.js binds storage paths or opens integrations.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const Module = require('module');

if (process.env.CAD_QA_SANDBOX !== '1' || !process.send) throw new Error('QA sandbox must be started by the ordering server');

const ROOT = process.env.STORAGE_DIR;
const SECRET = process.env.CAD_QA_INTERNAL_SECRET;
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true, mode: 0o700 });

const LOG = path.join(ROOT, 'data', 'TEST-log.jsonl');
function log(record) {
  // Keep the test log bounded. Only this separate directory is touched.
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 10 * 1024 * 1024) fs.renameSync(LOG, LOG + '.1');
  } catch (_) {}
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), test: true, ...record }) + '\n', { mode: 0o600 });
}

const originalFetch = global.fetch;
const httpRequest = http.request, httpGet = http.get, httpsRequest = https.request, httpsGet = https.get;
const socketConnect = net.Socket.prototype.connect;
const tlsConnect = tls.connect;

let bridgePort = null;
let calendar = { fetchedAt: 0, days: {}, error: null, configured: false };

const LOOKUP_HOSTS = new Set(['router.project-osrm.org', 'routing.openstreetmap.de', 'geocoding.geo.census.gov']);
function readOnlyLookup(u, method) {
  if (method !== 'GET' || u.protocol !== 'https:') return false;
  if (u.hostname === 'router.project-osrm.org') return u.pathname.startsWith('/route/v1/driving/');
  if (u.hostname === 'routing.openstreetmap.de') return u.pathname.startsWith('/routed-car/route/v1/driving/');
  if (u.hostname === 'geocoding.geo.census.gov') return u.pathname === '/geocoder/locations/address';
  return false;
}
function blocked(target) {
  let host = '';
  try { host = new URL(String(target)).host; } catch (_) { host = String(target || '').slice(0, 100); }
  try { log({ type: 'blocked-network', host }); } catch (_) {}
  return new Error('QA sandbox blocked an external request');
}

global.fetch = async (input, init = {}) => {
  const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  const method = String(init.method || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase();
  if (bridgePort && u.protocol === 'http:' && u.hostname === '127.0.0.1' && Number(u.port) === bridgePort && u.pathname === '/bridge') {
    return originalFetch(input, { ...init, redirect: 'error' });
  }
  if (readOnlyLookup(u, method)) return originalFetch(input, { ...init, redirect: 'error' });
  throw blocked(u);
};

function safeTarget(args, protocol) {
  const first = args[0];
  try {
    if (typeof first === 'string' || first instanceof URL) {
      const u = new URL(first);
      return { host: u.hostname, port: Number(u.port || (protocol === 'https:' ? 443 : 80)) };
    }
    if (first && typeof first === 'object') {
      return { host: String(first.hostname || first.host || 'localhost'), port: Number(first.port || (protocol === 'https:' ? 443 : 80)) };
    }
  } catch (_) {}
  return { host: '', port: 0 };
}
function localOk(t) { return bridgePort && t.host === '127.0.0.1' && t.port === bridgePort; }

// Stripe and other libraries use http/https/net directly. Only the local TEST bridge
// and the two read-only lookup services used for pricing may be reached.
http.request = function (...args) {
  const t = safeTarget(args, 'http:');
  if (!localOk(t)) throw blocked('http://' + t.host + ':' + t.port);
  return httpRequest.apply(this, args);
};
http.get = function (...args) {
  const t = safeTarget(args, 'http:');
  if (!localOk(t)) throw blocked('http://' + t.host + ':' + t.port);
  return httpGet.apply(this, args);
};
https.request = function (...args) {
  const t = safeTarget(args, 'https:');
  if (!(t.port === 443 && LOOKUP_HOSTS.has(t.host))) throw blocked('https://' + t.host + ':' + t.port);
  return httpsRequest.apply(this, args);
};
https.get = function (...args) {
  const t = safeTarget(args, 'https:');
  if (!(t.port === 443 && LOOKUP_HOSTS.has(t.host))) throw blocked('https://' + t.host + ':' + t.port);
  return httpsGet.apply(this, args);
};

// Undici (global fetch) connects through net.Socket. Allow its TLS connections only
// after checking the hostname; resolved IP addresses alone cannot identify the host.
// The fetch wrapper above is the primary check. Disallow non-TLS direct sockets except local bridge.
const allowedLookupConnections = { count: 0 };
net.Socket.prototype.connect = function (...args) {
  let a = args[0];
  if (Array.isArray(a)) a = a[0];
  let host = '', port = 0, socketPath = '';
  if (a && typeof a === 'object') {
    host = String(a.host || a.hostname || 'localhost');
    port = Number(a.port || 0);
    socketPath = a.path || '';
  } else {
    port = Number(a);
    host = typeof args[1] === 'string' ? args[1] : 'localhost';
  }
  if (host === '127.0.0.1' && port === bridgePort) return socketConnect.apply(this, args);
  // HTTPS lookup connections are checked by servername in tls.connect below.
  if (!socketPath && port === 443 && allowedLookupConnections.count > 0) return socketConnect.apply(this, args);
  throw blocked('http://' + host + ':' + port);
};
tls.connect = function (...args) {
  const o = args.find((x) => x && typeof x === 'object' && !Array.isArray(x)) || (Array.isArray(args[0]) ? args[0][0] : {}) || {};
  const name = String(o.servername || o.host || '');
  if (!LOOKUP_HOSTS.has(name)) throw blocked('https://' + name);
  return tlsConnect.apply(this, args);
};

// Count in-flight approved lookups so the low-level socket guard permits their connections.
const guardedFetch = global.fetch;
global.fetch = async (input, init = {}) => {
  let lookup = false;
  try {
    const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = String(init.method || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase();
    lookup = readOnlyLookup(u, method);
  } catch (_) {}
  if (!lookup) return guardedFetch(input, init);
  allowedLookupConnections.count++;
  try { return await guardedFetch(input, init); }
  finally { allowedLookupConnections.count--; }
};

// Never load the payment SDK or spawn subprocesses inside the sandbox.
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'stripe') return function () { throw new Error('Stripe is disabled in the QA sandbox'); };
  if (request === 'child_process' || request === 'node:child_process') {
    const deny = () => { throw new Error('Subprocesses are disabled in the QA sandbox'); };
    return { spawn: deny, spawnSync: deny, exec: deny, execSync: deny, execFile: deny, execFileSync: deny, fork: deny };
  }
  return originalLoad.apply(this, arguments);
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function main() {
  const bridge = http.createServer(async (req, res) => {
    try {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (body.secret !== process.env.SHEETS_WEBHOOK_SECRET) { res.statusCode = 403; return res.end('{}'); }
      delete body.secret;
      if (body.action === 'days') {
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify(calendar.fetchedAt ? { ok: true, days: calendar.days } : { ok: false, error: 'no calendar snapshot' }));
      }
      if (body.action === 'photo') delete body.b64;
      log({ type: 'simulated-bridge', action: body.action || '', payload: body });
      const result = {
        ok: true, verified: true, test: true,
        rowsWritten: Array.isArray(body.rows) ? body.rows.length : 0,
        rowCount: Array.isArray(body.rows) ? body.rows.length : 0,
        written: (Array.isArray(body.jobs) ? body.jobs : []).map((j) => ({ id: j.id, rows: [] })),
        found: {}, results: [],
      };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (e) {
      res.statusCode = 500;
      res.end(JSON.stringify({ ok: false, error: 'TEST log write failed' }));
    }
  });
  await new Promise((resolve, reject) => { bridge.once('error', reject); bridge.listen(0, '127.0.0.1', resolve); });
  bridgePort = bridge.address().port;
  process.env.SHEETS_WEBHOOK_URL = 'http://127.0.0.1:' + bridgePort + '/bridge';
  process.env.SHEETS_WEBHOOK_SECRET = require('crypto').randomBytes(32).toString('hex');

  const SD = require('./sheet-days');
  const applyCalendar = () => SD._setSandboxCalendar(calendar);

  // Bind the child HTTP server to loopback on an OS-assigned port, and require the
  // parent's internal secret before Express sees any request.
  const listen = http.Server.prototype.listen;
  http.Server.prototype.listen = function () {
    const emit = this.emit;
    this.emit = function (event, req, res, ...rest) {
      if (event === 'request' && (!req.headers || req.headers['x-cad-internal-sandbox'] !== SECRET)) {
        res.statusCode = 403;
        res.end('forbidden');
        return true;
      }
      return emit.call(this, event, req, res, ...rest);
    };
    return listen.call(this, 0, '127.0.0.1', () => {
      process.send({ type: 'ready', port: this.address().port });
    });
  };

  process.on('message', (m) => {
    if (!m) return;
    if (m.type === 'calendar') {
      calendar = m.calendar;
      applyCalendar();
      if (process.connected) process.send({ type: 'calendar-ack', id: m.id });
    } else if (m.type === 'log') {
      let error = '';
      try { log(m.record); } catch (e) { error = e.message; }
      if (process.connected) process.send({ type: 'log-ack', id: m.id, error });
    }
  });

  applyCalendar();
  require('../server.js');
}

process.on('disconnect', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
process.on('exit', () => {});
main().catch((e) => { console.error('QA sandbox failed to start:', e.message); process.exit(1); });
