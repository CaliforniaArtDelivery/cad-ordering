/**
 * Real orders land on the REAL SCHEDULE while LIVE_PAYMENTS is off (Chad, Nov 29 2026), end to end through server.js and the
 * unchanged apps-script/Code.gs (mock bridge, v7 props: LIVE_SPREADSHEET_ID + LIVE_TAB_NAME=SCHEDULE 2026, no LIVE_YEAR_TABS).
 * Public-site settings: TEST_MODE=1, no Stripe key, LIVE_PAYMENTS unset. Real-sheet snapshots of SCHEDULE 2026 (Dec) + 2027.
 *  A. Real client, test checkout (mock card): rows on the LIVE book "SCHEDULE 2027", no TEST tag, AMT DUE, PAYMENT NOT COLLECTED.
 *  B. Real client, Zelle: LIVE book. C. Real client, 2026 date: LIVE "SCHEDULE 2026".
 *  D. QA-marked 2027 order: TEST COPY only. First without a "TEST SCHEDULE 2027" tab (write fails, one ALERT), then the tab is
 *     added: the retry lands, one "Resolved" email, and no further alerts.
 *   node scripts/real-order-routing-test.js
 */
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');
const { startBridge } = require('./mock-bridge');
const fails = []; const ok = (c, m, extra) => { if (!c) fails.push(m); console.log(c ? '  ok  :' : '  FAIL:', m, !c && extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const A = (street, city, zip, x = {}) => ({ street, city, zip, state: 'CA', contactName: 'Pat Contact', contactPhone: '9164410110', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner', ...x });
const copy = (x) => JSON.parse(JSON.stringify(x));

(async () => {
  const r26 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'real-schedule-2026-dec.json'), 'utf8')).rows;
  const r27 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'real-schedule-2027.json'), 'utf8')).rows;
  // Route days from the real tabs, through Code.gs's own `days` digest.
  const { digest } = await require('./audit-2027-dates').run({ quiet: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-route-'));
  const FIXTURE = path.join(tmp, 'days.json'); fs.writeFileSync(FIXTURE, JSON.stringify({ source: 'real SCHEDULE 2026+2027 snapshot', days: digest.days }));

  const bridge = await startBridge({ seed: copy(r26) });
  bridge.book.getSheetByName('SCHEDULE 2026').name = 'TEST SCHEDULE 2026'; // the TEST COPY has only this tab (Nov 29)
  const LIVE_ID = 'real-schedule-id';
  const live = bridge.addBook(LIVE_ID, copy(r26));
  live._mk('SCHEDULE 2027', copy(r27), 1573, 35);
  bridge.props.LIVE_SPREADSHEET_ID = LIVE_ID; bridge.props.LIVE_TAB_NAME = 'SCHEDULE 2026';
  const rowsOf = (book, tab, id) => { const sh = book.getSheetByName(tab); return sh ? sh.cells.map((r, i) => ({ r, n: i + 1 })).filter(({ r }) => String(r[9] || '').includes(`ONLINE ORDER ${id} `)) : []; };
  const everywhere = (id) => ({ live26: rowsOf(live, 'SCHEDULE 2026', id).length, live27: rowsOf(live, 'SCHEDULE 2027', id).length, test26: rowsOf(bridge.book, 'TEST SCHEDULE 2026', id).length, test27: rowsOf(bridge.book, 'TEST SCHEDULE 2027', id).length });

  const PORT = 4300 + Math.floor(Math.random() * 50), BASE = `http://127.0.0.1:${PORT}`;
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-real-'));
  const env = { ...process.env, PORT, STORAGE_DIR: storage, TEST_MODE: '1', ADMIN_KEY: 'k-1234567890abcdef', BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', SHEET_DAYS_FIXTURE: FIXTURE, SHEETS_PUMP_MS: '250', SHEETS_BACKOFF_SCALE: '0.002', SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret };
  ['LIVE_PAYMENTS', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'TEST_ONLY_MOCK_AS_LIVE'].forEach((k) => delete env[k]);
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  const get = async (p) => (await fetch(BASE + p)).json();
  const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(200); } return null; };
  const book = async (contact, pay, { want = '2027', notes = '' } = {}) => {
    const ord = { service: 'pickup_delivery', contact, pickup: A('1 Capitol Mall', 'Sacramento', '95814', { sameAsMe: true, contactName: contact.name, contactPhone: contact.phone }), dropoff: A('500 J St', 'Sacramento', '95814', { contactName: 'Ray Recipient', contactPhone: '9164410101' }), items: [{ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 2000, weight: 20, description: 'Oil on canvas' }], payer: 'me', notes };
    const av = (await post('/api/availability', { ...ord, schedule: {} })).j;
    const day = ((av && av.days) || []).map((d) => d.date).find((d) => d.startsWith(want));
    const c = await post('/api/orders', { ...ord, schedule: { date: day, deliveryDate: day, timePref: 'late_morning' } });
    if (!c.j || !c.j.id) return { day, err: c };
    const p = await post(`/api/orders/${c.j.id}/pay`, pay);
    return { day, id: c.j.id, pay: p, due: c.j.quote && c.j.quote.dueNow };
  };
  try {
    for (let i = 0; i < 80; i++) { try { await get('/api/config'); break; } catch { await sleep(250); } }
    const cfg = await get('/api/config');
    ok(cfg.testMode === true && cfg.stripe === false && cfg.livemode === false, 'public-site settings: TEST_MODE on, no Stripe, LIVE_PAYMENTS off');

    console.log('\n[A] real client, test checkout (card), 2027 date');
    const a = await book({ name: 'Jordan Real', email: 'jordan.real@gmail.com', phone: '916-441-2210', clientType: 'Collector' }, { method: 'mock_card', card: '4242424242424242' });
    ok(a.day === '2027-01-07' && a.pay && a.pay.j && a.pay.j.order && a.pay.j.order.status === 'confirmed', `booked + confirmed on ${a.day}`, a);
    await until(async () => (await get('/api/orders/' + a.id)).order.scheduleStatus === 'saved');
    let w = everywhere(a.id);
    ok(w.live27 === 2 && w.live26 === 0 && w.test26 === 0 && w.test27 === 0, 'rows on the REAL SCHEDULE 2027 tab only', w);
    const ra = rowsOf(live, 'SCHEDULE 2027', a.id);
    ok(ra.every(({ r }) => !/TEST ORDER/.test(String(r[9]))), 'no TEST ORDER tag');
    ok(ra[0] && ra[0].r[31] === 'AMT DUE' && !ra[0].r[32] && Number(ra[0].r[30]) === Number(a.due) && /NOT COLLECTED/.test(ra[0].r[34]), 'payment leg: AMT DUE, Amount Due = full price, no Amount Paid, NOT COLLECTED note', ra[0] && ra[0].r.slice(29, 35));
    ok(ra[0] && /PAYMENT NOT COLLECTED/.test(String(ra[0].r[9])), 'Update Notes say PAYMENT NOT COLLECTED', ra[0] && String(ra[0].r[9]).slice(0, 300));
    await until(async () => bridge.mails.some((m) => m.subject.includes(a.id)), 5000); if (process.env.DEBUG_MAILS) console.log(bridge.mails.map((m) => m.subject));
    ok(bridge.mails.some((m) => /NEW ONLINE ORDER on the schedule: /.test(m.subject) && m.subject.includes(a.id) && !/\[TEST/.test(m.subject) && /PAYMENT NOT COLLECTED/.test(m.body)), 'team alert: new order, payment not collected (no TEST prefix)');

    console.log('\n[B] real client, Zelle, 2027 date');
    const b = await book({ name: 'Morgan Real', email: 'morgan.real@outlook.com', phone: '916-441-2211', clientType: 'Collector' }, { method: 'zelle' });
    await until(async () => (await get('/api/orders/' + b.id)).order.scheduleStatus === 'saved');
    w = everywhere(b.id);
    ok(w.live27 === 2 && w.test26 + w.test27 === 0, 'Zelle order on the REAL SCHEDULE 2027', w);

    console.log('\n[C] real client, 2026 date');
    const c = await book({ name: 'Casey Real', email: 'casey.real@gmail.com', phone: '916-441-2212', clientType: 'Collector' }, { method: 'zelle' }, { want: '2026-12' });
    if (c.day) {
      await until(async () => (await get('/api/orders/' + c.id)).order.scheduleStatus === 'saved');
      w = everywhere(c.id);
      ok(w.live26 === 2 && w.live27 === 0 && w.test26 + w.test27 === 0, `2026 order (${c.day}) on the REAL SCHEDULE 2026`, w);
    } else ok(true, 'no Sacramento December 2026 date is open any more (lead time); 2026 routing is covered in test:2027 [B]');

    console.log('\n[D] QA-marked 2027 order: TEST COPY, retry alert stops once the tab exists');
    const mails0 = bridge.mails.length;
    const d = await book({ name: 'QA Routing', email: 'qa-routing-2027@example.com', phone: '415-555-0199', clientType: 'Collector' }, { method: 'mock_card', card: '4242424242424242' }, { notes: 'QA verification, not a real job.' });
    ok(d.id && d.pay.j && d.pay.j.order && d.pay.j.order.status === 'confirmed', 'QA order confirmed', d);
    const firstAlert = await until(async () => bridge.mails.slice(mails0).find((m) => /NOT on the SCHEDULE/.test(m.subject) && m.subject.includes(d.id)));
    ok(firstAlert && /^\[TEST\] /.test(firstAlert.subject) && /TEST SCHEDULE 2027/.test(firstAlert.body), 'no TEST SCHEDULE 2027 tab yet: write fails, one [TEST] ALERT names the missing tab', firstAlert && firstAlert.subject);
    await sleep(1500);
    const alertsBefore = bridge.mails.filter((m) => /NOT on the SCHEDULE/.test(m.subject) && m.subject.includes(d.id)).length;
    ok(alertsBefore === 1, `still exactly one ALERT while retrying (${alertsBefore})`);
    bridge.book._mk('TEST SCHEDULE 2027', copy(r27), 1573, 35); // what was added to the TEST COPY today
    const saved = await until(async () => (await get('/api/orders/' + d.id)).order.scheduleStatus === 'saved', 30000);
    w = everywhere(d.id);
    ok(saved && w.test27 === 2 && w.live26 + w.live27 === 0, 'after the tab is added: rows on TEST SCHEDULE 2027, nothing on the real book', w);
    const rd = rowsOf(bridge.book, 'TEST SCHEDULE 2027', d.id);
    ok(rd.every(({ r }) => /^TEST ORDER/.test(String(r[9]))), 'QA rows tagged TEST ORDER');
    ok(bridge.mails.some((m) => /Resolved/.test(m.subject) && m.subject.includes(d.id)), '"Resolved" email sent');
    const nAlerts = bridge.mails.filter((m) => m.subject.includes(d.id) && /NOT on the SCHEDULE/.test(m.subject)).length;
    await sleep(2500);
    ok(bridge.mails.filter((m) => m.subject.includes(d.id) && /NOT on the SCHEDULE/.test(m.subject)).length === nAlerts && nAlerts === 1, 'no more ALERT emails after it landed');
    const st = await get('/api/sync-status');
    ok(!JSON.stringify(st).includes(d.id) || !/pending|failing/i.test(JSON.stringify((st.queue || []).filter((x) => x.orderId === d.id))), 'sync queue clear for the QA order');
  } finally { child.kill('SIGKILL'); await bridge.close(); }
  if (fails.length) console.log(out.split('\n').filter((l) => /error|fail/i.test(l)).slice(-15).join('\n'));
  console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL PASSED');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
