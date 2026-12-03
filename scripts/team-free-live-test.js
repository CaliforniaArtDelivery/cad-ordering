/**
 * TEAM LIVE FREE TEST (Chad t2481u, Dec 3 2026): the free team code CADFREE-R8M2VT books a LIVE-site order at $0 through the normal
 * confirmation path, never opens Stripe, writes rows only to the TEST copy (flagged TEAM LIVE TEST (FREE)), holds no route slot, and
 * is repeatable. The $1 team code CADTEAM-K7Q4X9 still goes to Stripe. Offline: fake live key + in-process Stripe stand-in + mock bridge.
 *   node scripts/team-free-live-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { startBridge } = require('./mock-bridge');
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(150); } return false; };
const FREE = 'CADFREE-R8M2VT', DOLLAR = 'CADTEAM-K7Q4X9';

(async () => {
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed });
  const liveBookObj = bridge.addBook('LIVE-SCHEDULE-MOCK', seed);
  bridge.props.LIVE_SPREADSHEET_ID = 'LIVE-SCHEDULE-MOCK';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-teamfree-'));
  const daysFile = path.join(tmp, 'days.json');
  process.env.SHEET_DAYS_FIXTURE = 'catalog'; process.env.NODE_ENV = 'test';
  const SDx = require('../lib/sheet-days'); SDx.loadFixture();
  const daysSrc = { days: JSON.parse(JSON.stringify(SDx.days())) };
  for (const iso of Object.keys(daysSrc.days)) if (iso > '2026-12-31') delete daysSrc.days[iso];
  delete process.env.SHEET_DAYS_FIXTURE;
  fs.writeFileSync(daysFile, JSON.stringify(daysSrc));
  const stripeLog = path.join(tmp, 'stripe.jsonl'); fs.writeFileSync(stripeLog, '');
  const stripeCalls = () => fs.readFileSync(stripeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const PORT = 4950 + Math.floor(Math.random() * 40), BASE = `http://127.0.0.1:${PORT}`;
  const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  const get = async (p) => { const r = await fetch(BASE + p); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  const child = spawn('node', ['-r', './scripts/fixtures/fake-stripe-preload.js', 'server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env,
    PORT, STORAGE_DIR: tmp, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', TEST_MODE: '1',
    LIVE_PAYMENTS: '1', STRIPE_SECRET_KEY: 'sk_live_FAKEFORTESTSONLY0000', STRIPE_WEBHOOK_SECRET: 'whsec_fake', FAKE_STRIPE_LOG: stripeLog,
    ADMIN_KEY: 'teamfree-admin-key-0123456789abcdef', SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '200', SHEETS_BACKOFF_SCALE: '0.01', HOLD_MS: '600000',
    SHEET_DAYS_FIXTURE: daysFile, SUBMIT_SCHEDULE_MAX_AGE_MS: '300', TEST_ONLY_MOCK_AS_LIVE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    await sleep(800);
    const cfg = (await get('/api/config')).j;
    ok(cfg.stripe === true && cfg.livemode === true, 'server is in LIVE payment mode (fake live key, offline Stripe stand-in)');

    const site = (street, city, zip, phone = '310-824-1190') => ({ street, city, zip, state: 'CA', contactName: 'Sam Team', contactPhone: phone, accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' });
    let seq = 0;
    const body = (extra = {}) => ({ service: 'pickup_delivery', contact: { name: 'Sam Team', email: 'sam.team' + (++seq) + '@example-team.com', phone: '310-824-1190', clientType: 'Collector' }, payer: 'me', notes: 'team free ' + seq + ' ' + Date.now(),
      pickup: site('2001 Union St', 'San Francisco', '94123'), dropoff: site('3450 Sacramento St', 'San Francisco', '94118', '415-921-7731'), items: [{ type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 100, description: 'Oil on canvas' }], ...extra });
    const av = (await post('/api/availability', body())).j;
    const days = (av && av.days || []).map((d) => d.date);
    ok(days.length >= 1, `dates offered (${days.slice(0, 3).join(', ')})`);
    const at = (i, extra = {}) => body({ schedule: { date: days[i], deliveryDate: days[i], timePref: 'none', deliveryTimePref: 'none' }, ...extra });
    const rowsIn = (bk, id) => { let n = 0; for (const sh of bk._sheets) n += sh.cells.filter((r) => r.some((v) => String(v || '').includes(id))).length; return n; };
    const holdsFor = async (id) => { const f = path.join(tmp, 'data', 'holds.json'); try { const h = JSON.parse(fs.readFileSync(f, 'utf8')); return !!h[id]; } catch { return false; } };

    console.log('\n[1] Free team code: quote');
    const dc = await post('/api/discount-code', { code: FREE.toLowerCase(), order: body() });
    ok(dc.status === 200 && dc.j.valid && dc.j.type === 'teamLive', 'discount endpoint accepts the free team code (case-insensitive)', dc.j);
    const q = (await post('/api/quote', body({ discountCode: FREE }))).j;
    ok(q.total === 0 && q.dueNow === 0 && q.paymentPlan === 'full' && q.teamFreeLive === true, 'quote with the free code: total $0, due now $0', { total: q.total, dueNow: q.dueNow });
    const q1 = (await post('/api/quote', body({ discountCode: DOLLAR }))).j;
    ok(q1.dueNow === 1 && !q1.teamFreeLive, 'the $1 team code is unchanged: due now $1');

    console.log('\n[2] Free team code: book through the live flow, no Stripe, TEST copy only, no slot hold');
    const freeIds = [];
    for (let n = 0; n < 3; n++) {
      const c = await post('/api/orders', at(n % days.length, { discountCode: FREE }));
      ok(c.status === 200 && c.j.id && c.j.order.discountCode === FREE, `repeat ${n + 1}: order created with the free code (${c.j && c.j.id})`, c.j && c.j.error);
      ok(!(await holdsFor(c.j.id)), `repeat ${n + 1}: no route slot held after submitting`);
      const before = stripeCalls().length;
      const p = await post(`/api/orders/${c.j.id}/pay`, { method: 'stripe' });
      ok(p.status === 200 && !p.j.redirect && p.j.order && p.j.order.status === 'confirmed' && p.j.order.payment.method === 'team_free_live' && p.j.order.payment.amount === 0, `repeat ${n + 1}: Pay books it as confirmed, $0, no Stripe redirect`, [p.status, p.j && (p.j.error || p.j.order && p.j.order.payment)]);
      ok(stripeCalls().length === before, `repeat ${n + 1}: no Stripe call at all`);
      ok(!(await holdsFor(c.j.id)), `repeat ${n + 1}: no route slot held after booking`);
      freeIds.push(c.j.id);
    }
    ok(await waitFor(() => freeIds.every((id) => rowsIn(bridge.book, id) > 0), 15000), 'free team tests reach the TEST copy of the schedule');
    ok(freeIds.every((id) => rowsIn(liveBookObj, id) === 0), 'and never the real SCHEDULE');
    const notesHit = (bk, id) => { for (const sh of bk._sheets) for (const r of sh.cells) if (r.some((v) => String(v || '').includes(id)) && r.some((v) => /TEAM LIVE TEST \(FREE\)/.test(String(v || '')))) return true; return false; };
    ok(freeIds.every((id) => notesHit(bridge.book, id)), 'TEST copy rows carry the TEAM LIVE TEST (FREE) flag');
    ok(!bridge.mails.some((m) => freeIds.some((id) => m.subject.includes(id)) && /NEW ONLINE ORDER/.test(m.subject)), 'no "NEW ONLINE ORDER" (real job) alert for a free team test');

    console.log('\n[3] $1 team code still opens Stripe; a normal order is unchanged');
    const d = await post('/api/orders', at(0, { discountCode: DOLLAR }));
    const b1 = stripeCalls().length;
    const dp = await post(`/api/orders/${d.j.id}/pay`, { method: 'stripe' });
    ok(dp.status === 200 && /checkout\.stripe\.test/.test(dp.j.redirect || '') && stripeCalls().length > b1, '$1 team code: Pay opens Stripe Checkout', [dp.status, dp.j && dp.j.error]);
    const r = await post("/api/orders", at(0));
    const rp = await post(`/api/orders/${r.j.id}/pay`, { method: 'stripe' });
    ok(rp.status === 200 && /checkout\.stripe\.test/.test(rp.j.redirect || ''), 'no code: Pay still opens Stripe Checkout');
    ok(await holdsFor(r.j.id), 'no code: a normal order still holds its route slot');
  } catch (e) { fail++; console.log('  FAIL: exception', e.stack); }
  finally { child.kill(); await bridge.close(); }
  if (fail) { console.log(out.split('\n').filter((l) => /error|fail/i.test(l)).slice(-15).join('\n')); console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
  console.log(`\n${pass} passed, 0 failed`);
})();
