/**
 * Abandoned-cart latest quote (Chad t2486u, Dec 3 2026): /api/quote and /api/palomas/quote remember the latest price shown for the
 * page's capture id (even before the draft exists); the ABANDONED CART tab gets four NEW columns appended right of the last header
 * (Quoted total, Quote breakdown, Quote inputs, Quoted at). Existing columns, the team's checkbox column A and Follow-up status are untouched.
 *   node scripts/abandoned-quote-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { startBridge } = require('./mock-bridge');
const failures = [], passes = [];
const ok = (c, m) => { (c ? passes : failures).push(m); console.log(c ? '  ok  :' : '  FAIL:', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4700 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`, ADMIN = 'abandoned-admin-key-0123456789';
const post = async (p, b, h = {}) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const get = async (p, h = {}) => { const r = await fetch(BASE + p, { headers: h }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const RUN = Date.now().toString(36);

(async () => {
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed: seed.map((r) => r.slice()) });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  // Pre-existing ABANDONED CART tab like the live one: team checkbox in column A, old rows, Draft ID in column N.
  const OLD = ['Name', 'Phone', 'Email', 'Address city', 'Step reached', 'Pieces', 'Started', 'Last activity', 'Source', 'Follow-up status', 'Outcome', 'Flow', 'Draft ID'];
  const ab = bridge.book._mk('ABANDONED CART');
  ab.cells.push([false, ...OLD]);
  ab.cells.push([false, 'david bismuth', '(917) 204-5656', 'davidlancebismuth@gmail.com', 'Rohnert park to Ross', 'When', '1 piece: Travertine table console 80×30×16', 'Dec 1, 2026, 10:50 AM PT', 'Dec 1, 2026, 10:54 AM PT', 'direct', '', 'Abandoned (no order yet)', 'CAD', 'dmx51ym2isgmfds48dt']);
  ab.cells.push(['TRUE', 'LoisGrace Golde', '(213) 268-0973', 'loisgrace@me.com', 'St Helena to Santa Barbara', 'When', '1 piece: Mixed media', 'Dec 1, 2026, 6:42 AM PT', 'Dec 2, 2026, 3:41 PM PT', 'direct', 'Called', 'Abandoned (no order yet)', 'CAD', 'dmx4t2tzqfljcap8ujy']);
  const before = JSON.stringify(ab.cells);
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-abq-'));
  const env = { ...process.env, PORT, STORAGE_DIR: storage, TEST_MODE: '1', ADMIN_KEY: ADMIN, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', HELPER_HOLD_ORDERS: '0',
    SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250', SHEETS_BACKOFF_SCALE: '0.01', ABANDON_MS: '2000', DRAFTS_PUMP_MS: '400' };
  delete env.STRIPE_SECRET_KEY; delete env.LIVE_PAYMENTS;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    const Q = 'dq' + RUN + 'quotefirst';
    console.log('\n[1] Quote before the draft exists (CAD)');
    const qb = { captureId: Q, service: 'pickup_delivery', items: [{ type: 'furniture', furnitureKind: 'Console Table', description: 'Travertine table console', w: 80, h: 30, d: 16, value: 5000 }],
      pickup: { street: '12 Hidden Street', city: 'Rohnert Park', zip: '94928', state: 'CA' }, dropoff: { street: '9 Secret Ave', city: 'Ross', zip: '94957', state: 'CA' } };
    let r = await post('/api/quote', qb);
    ok(r.status === 200 && r.j.total === 400, 'quote returns $400 total');
    await post('/api/drafts', { id: Q, flow: 'cad', name: 'TEAM TEST Quote', phone: '(415) 555-0177', email: 'teamtest@example.com', city: 'Rohnert Park to Ross', step: 'When', rank: 200, pieces: '1 piece: Travertine table console 80×30×16' });
    const L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    const d = (L.j.drafts || []).find((x) => x.id === Q);
    ok(d && d.quote && d.quote.totalText === '$400', 'draft carries the quote computed before it existed: ' + (d && d.quote && d.quote.totalText));
    ok(d && /Declared value protection \$50/.test(d.quote.breakdown) && /Due now \$400/.test(d.quote.breakdown), 'breakdown lists every line and due now');
    ok(d && /Pickup: Rohnert Park 94928/.test(d.quote.inputs) && /Delivery: Ross 94957/.test(d.quote.inputs) && /value \$5,000/.test(d.quote.inputs), 'inputs: cities + ZIPs + declared value');
    ok(d && !/Hidden Street|Secret Ave/.test(JSON.stringify(d.quote)), 'no street address stored in the quote');

    console.log('\n[2] Later quote replaces the earlier one');
    r = await post('/api/quote', { ...qb, items: [{ ...qb.items[0], value: 10000 }] });
    const L2 = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    const d2 = (L2.j.drafts || []).find((x) => x.id === Q);
    ok(d2 && d2.quote.totalText === '$' + r.j.total && r.j.total !== 400, 'latest quote kept: ' + (d2 && d2.quote.totalText));

    console.log("\n[3] Paloma's quote");
    const P = 'pq' + RUN + 'palomasq';
    const pq = await post('/api/palomas/quote', { captureId: P, pickupLocation: 'carmel', items: [{ name: 'Big Sur Copper Dining Table (54")', kind: 'Dining Table', qty: 1 }], delivery: { street: '1 Private Rd', city: 'Carmel-by-the-Sea', zip: '93921', state: 'CA' } });
    await post('/api/drafts', { id: P, flow: 'palomas', name: 'TEAM TEST Paloma', phone: '(831) 555-0144', city: 'Carmel-by-the-Sea', step: 'Dates', rank: 200, pieces: '1 × Dining Table' });
    const L3 = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    const dp = (L3.j.drafts || []).find((x) => x.id === P);
    ok(pq.j && pq.j.total > 0 && dp && dp.quote && dp.quote.total === pq.j.total, "Paloma's draft carries its quote total: " + (dp && dp.quote && dp.quote.totalText));
    ok(dp && /Delivery: Carmel-by-the-Sea 93921/.test(dp.quote.inputs) && !/Private Rd/.test(JSON.stringify(dp.quote)), "Paloma's inputs: delivery city + ZIP, no street");

    console.log('\n[4] Pushed to the tab: new columns appended right of Draft ID');
    await sleep(3000);
    const tab = bridge.sheet('ABANDONED CART');
    for (let i = 0; i < 30 && !(tab.cells[0] || []).includes('Quoted at'); i++) await sleep(300);
    const head = tab.cells[0];
    ok(JSON.stringify(head.slice(0, 14)) === JSON.stringify([false, ...OLD]), 'existing header row unchanged, incl. checkbox column A: ' + JSON.stringify(head.slice(0, 14)));
    ok(JSON.stringify(head.slice(14, 18)) === JSON.stringify(['Quoted total', 'Quote breakdown', 'Quote inputs', 'Quoted at']), 'new headers in O..R: ' + JSON.stringify(head.slice(14)));
    const oldRows = JSON.stringify(tab.cells.slice(1, 3).map((c) => c.slice(0, 14)));
    ok(oldRows === JSON.stringify(JSON.parse(before).slice(1, 3).map((c) => c.slice(0, 14))), 'old rows (A..N) unchanged');
    ok(tab.cells.slice(1, 3).every((c) => c.slice(14, 18).every((v) => v === '' || v == null)), 'old rows: new cells blank');
    const qr = tab.cells.find((c) => c[13] === Q);
    ok(qr && qr[14] === d2.quote.totalText && qr[15] === d2.quote.breakdown && qr[16] === d2.quote.inputs && /PT$/.test(qr[17]), 'CAD test row quote columns filled: ' + JSON.stringify(qr && qr.slice(14)));
    const pr = tab.cells.find((c) => c[13] === P);
    ok(pr && pr[14] && pr[15], "Paloma's test row quote columns filled: " + JSON.stringify(pr && pr.slice(14)));
  } finally { child.kill(); }
  console.log(`\n${passes.length} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
