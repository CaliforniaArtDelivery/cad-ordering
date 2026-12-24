#!/usr/bin/env node
/**
 * Quote-request Google Sheets webhook: payload shape vs abandoned carts, Apps Script 302 HTML
 * redirect recovery (Google Issue 541915738), durable quote queue (no 20-attempt drop), Draft ID
 * de-duplication before alerting, and a RESOLVED email when a previously alerted request lands.
 * Mock HTTP only — never the live sheet, never a real inbox.
 *   node scripts/quote-sheet-webhook-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-quote-wh-'));
process.env.STORAGE_DIR = storage;
process.env.NODE_ENV = 'test';
process.env.SHEETS_BACKOFF_SCALE = '0.01';
process.env.SHEETS_HTML_RETRY_MS = '40';
process.env.SHEETS_WEBHOOK_SECRET = 'test-secret-0123456789abcdef';
delete process.env.LIVE_PAYMENTS;
delete process.env.TEST_ONLY_MOCK_AS_LIVE;

const AS = require('../lib/abandoned-sched');
const { startBridge } = require('./mock-bridge');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m, extra != null ? extra : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SF = { street: '700 32nd Ave', city: 'San Francisco', state: 'CA', zip: '94121', contactName: 'Jane Client', contactPhone: '619-990-4587', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' };
const OAK = { street: '100 Grand Ave', city: 'Oakland', state: 'CA', zip: '94612', contactName: 'Jane Client', contactPhone: '619-990-4587', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' };
const quoteOrder = (id) => ({
  id, createdAt: '2026-12-22T18:00:00Z', status: 'pending_approval',
  service: 'pickup_delivery', serviceLabel: 'Pickup + Delivery', quoteOnly: true,
  contact: { name: 'Jane Client', email: 'jane.client@charter.net', phone: '619-990-4587' },
  pickup: SF, dropoff: OAK,
  items: [{ type: 'painting', framed: 'no', packed: 'crate', w: 40, h: 50, d: 3, weight: 20, value: 8000, description: 'Oil on canvas' }],
  schedule: { date: '', deliveryDate: '', timePref: 'none', deliveryTimePref: 'none' },
  quote: { paymentPlan: 'quote', total: 0, regularTotal: 650, quoteRange: { low: 900, high: 1200 } },
});
const abandonedDraft = () => ({
  id: 'draftQuoteShape01', flow: 'cad', name: 'Jane Client', phone: '619-990-4587', email: 'jane.client@charter.net',
  city: 'San Francisco to Oakland', step: 'Review', pieces: '1 piece: Oil on canvas', startedAt: '2026-12-22T17:00:00Z',
  lastAt: '2026-12-22T17:40:00Z', status: 'open', src: 'direct',
});

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

(async () => {
  console.log('\n[1] Quote-request payload shape vs abandoned-cart payload shape');
  const qRows = AS.quoteRequestRows(quoteOrder('CAD-SHAPE1'), { draftId: 'CAD-SHAPE1', why: ['customer requested a quote'] });
  const aRows = AS.schedRows(abandonedDraft());
  const qJob = { id: 'CAD-SHAPE1', lastAt: '2026-12-22T18:00:00Z', site: 'CAD', rows: qRows, test: false };
  const aJob = { id: 'draftQuoteShape01', lastAt: '2026-12-22T17:40:00Z', site: 'CAD', rows: aRows, test: false };
  const qPayload = { action: 'abandonedSchedule', tab: 'ABANDONED CARTS (Schedule Format)', jobs: [qJob] };
  const aPayload = { action: 'abandonedSchedule', tab: 'ABANDONED CARTS (Schedule Format)', jobs: [aJob] };
  ok(qPayload.action === aPayload.action && qPayload.tab === aPayload.tab, 'both posts use action abandonedSchedule on the same tab');
  ok(JSON.stringify(Object.keys(qJob).sort()) === JSON.stringify(Object.keys(aJob).sort()), 'job keys match: ' + Object.keys(qJob).sort().join(','));
  ok(qRows.length === 2 && aRows.length === 2, 'both builders emit a PU/DEL pair');
  ok(qRows.every((r) => r.length === 37) && aRows.every((r) => r.length === 37), 'every row is 37 cells (A..AK)');
  ok(qRows[0][5] === 'PU' && qRows[1][5] === 'DEL' && aRows[0][5] === 'PU' && aRows[1][5] === 'DEL', 'PU row sits above DEL on both');
  ok(/Draft ID CAD-SHAPE1/.test(String(qRows[0][9])) && /Draft ID draftQuoteShape01/.test(String(aRows[0][9])), 'Update Notes carry Draft ID on both');
  ok(String(qRows[0][9]).startsWith(AS.QUOTE_TAG) && /ABANDONED CART/.test(String(aRows[0][9])), 'quote notes lead with CUSTOM QUOTE REQUIRED; abandoned notes lead with ABANDONED CART');
  ok(!JSON.stringify(qPayload).includes('b64') && !JSON.stringify(qPayload).includes('"photos"'), 'quote payload has no photo bytes (photos are a separate paid-order action)');
  ok(JSON.stringify(qPayload).length < 20000 && JSON.stringify(aPayload).length < 20000, `payload sizes stay small (quote ${JSON.stringify(qPayload).length} B, abandoned ${JSON.stringify(aPayload).length} B)`);
  ok(/700 32nd/.test(String(qRows[0][13])) && /Oakland/.test(String(qRows[0][20])), 'quote rows carry full street addresses');
  ok(!/700 32nd/.test(String(aRows[0][13])), 'abandoned-cart rows stay city-level (no street), same envelope');

  console.log('\n[2] Direct JSON POST (local mock bridge, no redirect) still parses');
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'abandoned-schedfmt-seed.json'), 'utf8'));
  const bridge = await startBridge({ seed: [['', 'SCHEDULE 2026'], ['Job Completion', 'Date']] });
  const TAB = 'ABANDONED CARTS (Schedule Format)';
  bridge.book._mk(TAB, seed.slice(0, 2), 200, 37);
  process.env.SHEETS_WEBHOOK_URL = bridge.url;
  const sync = require('../lib/sheets-sync');
  const hello = await sync.call({ action: 'abandonedScheduleFind', draftIds: ['no-such-draft'], test: false });
  ok(hello && hello.ok === true && hello.found && !hello.found['no-such-draft'], 'abandonedScheduleFind answers JSON on the mock bridge');

  console.log('\n[3] Simulated Apps Script 302 → HTML glitch → re-GET returns JSON');
  let echoGets = 0;
  const html = '<!DOCTYPE html><html><head><script nonce="-abc"></script><title>Error 404 (Not Found)</title></head><body>Google HTML</body></html>';
  const redirector = await listen((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST') {
        res.statusCode = 302;
        res.setHeader('Location', `http://127.0.0.1:${redirector.address().port}/macros/echo?user_content_key=k1`);
        res.end('Moved');
        return;
      }
      echoGets += 1;
      if (echoGets === 1) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html');
        res.end(html);
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, recovered: true, echoGets, codeGsVersion: 'test' }));
    });
  });
  process.env.SHEETS_WEBHOOK_URL = `http://127.0.0.1:${redirector.address().port}/exec`;
  const recovered = await sync.call({ action: 'abandonedSchedule', jobs: [] });
  ok(recovered && recovered.ok === true && recovered.recovered === true, '302 + first HTML GET recovers on re-GET: ' + JSON.stringify(recovered));
  ok(echoGets === 2, `echo URL was GET twice (got ${echoGets})`);

  console.log('\n[4] HTML that never becomes JSON logs the page title');
  echoGets = 0;
  const alwaysHtml = await listen((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      if (req.method === 'POST') {
        res.statusCode = 302;
        res.setHeader('Location', `http://127.0.0.1:${alwaysHtml.address().port}/macros/echo?user_content_key=k2`);
        res.end('Moved');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html');
      res.end(html);
    });
  });
  process.env.SHEETS_WEBHOOK_URL = `http://127.0.0.1:${alwaysHtml.address().port}/exec`;
  let htmlErr = '';
  try { await sync.call({ action: 'days' }); } catch (e) { htmlErr = e.message; }
  ok(/non-JSON answer \(HTTP 200\)/.test(htmlErr) && /title="Error 404 \(Not Found\)"/.test(htmlErr), 'persistent HTML failure includes the HTML title: ' + htmlErr);

  console.log('\n[5] Quote request lands through the mock bridge; find sees the Draft ID');
  process.env.SHEETS_WEBHOOK_URL = bridge.url;
  const DRAFTS = require('../lib/drafts');
  DRAFTS._reset({});
  DRAFTS._resetQuoteQueue([]);
  const order = quoteOrder('CAD-LAND1');
  const pushed = await DRAFTS.pushQuoteRequest(order, { why: ['customer requested a quote'] });
  ok(pushed && pushed.ok === true && pushed.draftId === 'CAD-LAND1', 'pushQuoteRequest writes the quote: ' + JSON.stringify(pushed));
  const found = await DRAFTS.quoteDraftOnSheet('CAD-LAND1', false);
  ok(found && found.rows && found.rows[0] >= 3, 'Draft ID is on the tab after the write: ' + JSON.stringify(found));
  const sf = bridge.sheet(TAB);
  const landRows = sf.cells.filter((r) => /Draft ID CAD-LAND1/.test(String(r[9] || '')));
  ok(landRows.length === 2, `one PU/DEL pair for CAD-LAND1 (got ${landRows.length})`);

  console.log('\n[6] Draft ID already on the tab: retry does not duplicate, and a failed write that already landed is treated as success');
  const again = await DRAFTS.pushQuoteRequest(order, { why: ['customer requested a quote'] });
  ok(again && again.ok === true, 'second pushQuoteRequest succeeds (update in place)');
  const landRows2 = sf.cells.filter((r) => /Draft ID CAD-LAND1/.test(String(r[9] || '')));
  ok(landRows2.length === 2, `still one PU/DEL pair after the retry (got ${landRows2.length})`);

  // Write landed, but the client saw HTML: lookup must report the Draft ID so we neither rewrite nor alert.
  DRAFTS._resetQuoteQueue([]);
  const htmlThenFind = await listen((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      let b = {}; try { b = JSON.parse(body); } catch {}
      if (b.action === 'abandonedScheduleFind') {
        const j = await (await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ ...b, secret: bridge.secret }) })).json();
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(j)); return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html');
      res.end(html);
    });
  });
  process.env.SHEETS_WEBHOOK_URL = `http://127.0.0.1:${htmlThenFind.address().port}/exec`;
  const writesBefore = bridge.log.filter((x) => x.action === 'abandonedSchedule').length;
  const recoveredLand = await DRAFTS.pushQuoteRequest(order, { why: ['customer requested a quote'] });
  ok(recoveredLand && recoveredLand.ok === true && recoveredLand.alreadyOnSheet === true, 'HTML write failure + Draft ID already on the tab counts as success: ' + JSON.stringify(recoveredLand));
  ok(DRAFTS._getQuoteQueue().length === 0, 'already-landed quote is not queued');
  const writesAfter = bridge.log.filter((x) => x.action === 'abandonedSchedule').length;
  ok(writesAfter === writesBefore, 'no extra abandonedSchedule write after the Draft ID was found');
  htmlThenFind.close();

  console.log('\n[7] Durable queue: more than 20 failures stay queued; recovery sends RESOLVED');
  process.env.SHEETS_WEBHOOK_URL = bridge.url;
  const queuedOrder = quoteOrder('CAD-QUEUE1');
  const job = {
    id: 'CAD-QUEUE1', lastAt: queuedOrder.createdAt, site: 'CAD',
    rows: AS.quoteRequestRows(queuedOrder, { draftId: 'CAD-QUEUE1', why: ['customer requested a quote'] }),
    test: false, orderId: 'CAD-QUEUE1', attempts: 20, lastError: 'non-JSON answer', queuedAt: new Date().toISOString(),
    nextAt: 0, alertedAt: new Date().toISOString(),
  };
  DRAFTS._resetQuoteQueue([job]);
  const failer = await listen((req, res) => {
    req.on('data', () => {});
    req.on('end', () => { res.statusCode = 500; res.end('nope'); });
  });
  process.env.SHEETS_WEBHOOK_URL = `http://127.0.0.1:${failer.address().port}/exec`;
  for (let i = 0; i < 3; i++) {
    const q = DRAFTS._getQuoteQueue().map((j) => ({ ...j, nextAt: 0 }));
    DRAFTS._resetQuoteQueue(q);
    await DRAFTS.flushQuoteQueue();
  }
  const still = DRAFTS._getQuoteQueue();
  ok(still.length === 1 && still[0].id === 'CAD-QUEUE1', 'job is still queued after attempts well past 20: ' + JSON.stringify(still[0] && { attempts: still[0].attempts, id: still[0].id }));
  ok(still[0] && still[0].attempts > 20, `attempts kept climbing (now ${still[0] && still[0].attempts})`);
  failer.close();

  process.env.SHEETS_WEBHOOK_URL = bridge.url;
  DRAFTS._resetQuoteQueue(DRAFTS._getQuoteQueue().map((j) => ({ ...j, nextAt: 0 })));
  const flushed = await DRAFTS.flushQuoteQueue();
  ok(flushed && flushed.sent === 1 && DRAFTS._getQuoteQueue().length === 0, 'queued quote lands on retry: ' + JSON.stringify(flushed));
  const qRowsOnTab = sf.cells.filter((r) => /Draft ID CAD-QUEUE1/.test(String(r[9] || '')));
  ok(qRowsOnTab.length === 2, `CAD-QUEUE1 is on the tab once (got ${qRowsOnTab.length} rows)`);
  const resolved = bridge.mails.find((m) => /RESOLVED/.test(m.subject) && /CAD-QUEUE1/.test(m.subject));
  ok(!!resolved, 'RESOLVED email sent after a previously alerted quote lands: ' + (resolved && resolved.subject));
  ok(resolved && /ABANDONED CARTS/.test(resolved.subject + resolved.body), 'RESOLVED email names the abandoned-carts tab');

  console.log('\n[8] Queue recovery skips a rewrite when the Draft ID is already on the tab');
  DRAFTS._resetQuoteQueue([{ ...job, id: 'CAD-LAND1', orderId: 'CAD-LAND1', rows: AS.quoteRequestRows(order, { draftId: 'CAD-LAND1' }), nextAt: 0, alertedAt: new Date().toISOString(), attempts: 4 }]);
  const beforeDup = sf.cells.filter((r) => /Draft ID CAD-LAND1/.test(String(r[9] || ''))).length;
  const skip = await DRAFTS.flushQuoteQueue();
  const afterDup = sf.cells.filter((r) => /Draft ID CAD-LAND1/.test(String(r[9] || ''))).length;
  ok(skip && skip.sent === 1 && afterDup === beforeDup, `already-present Draft ID is not written again (${beforeDup} -> ${afterDup})`);
  ok(bridge.mails.some((m) => /RESOLVED/.test(m.subject) && /CAD-LAND1/.test(m.subject)), 'RESOLVED email also fires when lookup finds the previously alerted Draft ID');

  await bridge.close();
  redirector.close();
  alwaysHtml.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
