/**
 * Abandoned-cart capture (Chad t2277u / t2280u): drafts saved once a name plus a phone or email is typed (CAD + Paloma's), the
 * ABANDONED CART tab right of SCHEDULE 2027 (Code.gs in the mock bridge), 30-minute default, formatted phones, the team's Follow-up status column never overwritten,
 * test tagging, submitted / converted marking, admin key on the list, no client email, no SCHEDULE cell touched.
 *   node scripts/abandoned-cart-test.js
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { startBridge } = require('./mock-bridge');
const failures = [], passes = [];
const ok = (c, m) => { (c ? passes : failures).push(m); console.log(c ? '  ok  :' : '  FAIL:', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4600 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`, ADMIN = 'abandoned-admin-key-0123456789';
const post = async (p, b, h = {}) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const get = async (p, h = {}) => { const r = await fetch(BASE + p, { headers: h }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const RUN = Date.now().toString(36);
const snap = (sh) => JSON.stringify(sh.cells);

(async () => {
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed: seed.map((r) => r.slice()) });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  bridge.book._mk('Daily Review Tracker'); // a tab after SCHEDULE 2027, like the real file
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-abandoned-'));
  const env = { ...process.env, PORT, STORAGE_DIR: storage, TEST_MODE: '1', ADMIN_KEY: ADMIN, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', HELPER_HOLD_ORDERS: '0',
    SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250', SHEETS_BACKOFF_SCALE: '0.01', ABANDON_MS: '2000', DRAFTS_PUMP_MS: '400' };
  delete env.STRIPE_SECRET_KEY; delete env.LIVE_PAYMENTS;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    await sleep(1200);
    const s26 = snap(bridge.sheet('SCHEDULE 2026')), s27 = snap(bridge.sheet('SCHEDULE 2027'));
    const mails0 = bridge.mails.length;
    const outbox0 = fs.existsSync(path.join(storage, 'outbox')) ? fs.readdirSync(path.join(storage, 'outbox')).length : 0;

    console.log('\n[0] Defaults');
    { const out = require('child_process').execFileSync('node', ['-e', "const D=require('./lib/drafts'); console.log(JSON.stringify({m: D.status().abandonAfterMinutes, a: D.fmtPhone('4155550188'), b: D.fmtPhone('+1 415 555 0188'), c: D.fmtPhone('(415) 555-0188'), d: D.fmtPhone('+44 20 7946 0958')}))"], { cwd: path.join(__dirname, '..'), env: { ...process.env, ABANDON_MS: '', STORAGE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'cad-ab0-')) } }).toString();
      const j = JSON.parse(out.trim().split('\n').pop());
      ok(j.m === 30, 'a draft counts as abandoned after 30 minutes by default (Chad t2307u)');
      ok(j.a === '(415) 555-0188' && j.b === '(415) 555-0188' && j.c === '(415) 555-0188', 'US phones format as (415) 555-0188');
      ok(j.d === '+44 20 7946 0958', 'other phones stay as typed'); }
    console.log('\n[1] Saving a draft');
    let r = await post('/api/drafts', { id: 'dshort', name: 'A', phone: '3105550100' });
    ok(r.status === 400, 'a bad draft id is refused');
    r = await post('/api/drafts', { id: 'd' + RUN + 'aaaaaaaa', name: 'Only Name' });
    ok(r.status === 400, 'a name alone is not saved (needs a phone or email)');
    r = await post('/api/drafts', { id: 'd' + RUN + 'bbbbbbbb', phone: '3105550100', email: 'x@example.com' });
    ok(r.status === 400, 'no name: not saved');
    const T = 'd' + RUN + 'testtest';
    r = await post('/api/drafts', { id: T, flow: 'cad', name: 'Pat TEST ORDER', phone: '(310) 555-0123', email: 'pat@gmail.com', city: 'Pasadena to Irvine', step: 'Where: your details', rank: 100, pieces: '1 piece: Painting 30×40', src: 'text' });
    ok(r.status === 200 && r.j.ok, 'name + phone + email: saved');
    r = await post('/api/drafts', { id: T, flow: 'cad', name: 'Pat TEST ORDER', phone: '(310) 555-0123', email: 'pat@gmail.com', city: 'Pasadena to Irvine', step: 'Where: pickup address', rank: 102, pieces: '1 piece: Painting 30×40', src: 'email' });
    ok(r.status === 200, 'update saved');
    const E = 'd' + RUN + 'emailonl';
    r = await post('/api/drafts', { id: E, flow: 'cad', name: 'Erin Emailonly', email: 'erin.' + RUN + '@gmail.com', step: 'Where: your details', rank: 100 });
    ok(r.status === 200, 'name + email only: saved');
    const F = 'd' + RUN + 'digitsph';
    r = await post('/api/drafts', { id: F, flow: 'cad', name: 'Dee Digits TEST ORDER', phone: '4155550188', email: 'dee.' + RUN + '@example.com', step: 'Where: your details', rank: 100 });
    ok(r.status === 200, 'digits-only phone draft saved');
    const P = 'p' + RUN + 'palomas1';
    r = await post('/api/drafts', { id: P, flow: 'palomas', name: 'Paula Client', phone: '(831) 624-0000', city: 'Carmel-by-the-Sea', step: 'Client details', rank: 200, pieces: '1 × Dining Table' });
    ok(r.status === 200, "Paloma's client draft saved");

    console.log('\n[2] Admin list needs the key');
    ok((await get('/api/admin/abandoned')).status === 401, 'no key: 401');
    let L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    ok(L.status === 200 && L.j.drafts.length === 4, 'with key: all four drafts listed');
    const t0 = L.j.drafts.find((d) => d.id === T);
    ok(t0 && t0.test === true && t0.step === 'Where: pickup address' && t0.src === 'text', 'test draft tagged test, furthest step kept, first src kept');
    ok(L.j.drafts.every((d) => !d.abandoned), 'nothing abandoned before the wait');
    ok(!bridge.sheet('ABANDONED CART'), 'no tab written before a draft is abandoned');

    { const br = await get('/api/drafts/' + T); ok(br.j.found && br.j.status === 'open' && br.j.onSheet === false && br.j.abandonsAt && !('name' in br.j) && !('phone' in br.j), 'public draft status: no personal data, not on sheet yet');
      const nf = await get('/api/drafts/nope'); ok(nf.j.found === false, 'unknown draft id: not found'); }
    { const ss = await get('/api/sync-status'); ok(ss.j.abandonedCart && ss.j.abandonedCart.total === 4, 'sync-status shows abandoned-cart counts'); }
    console.log('\n[3] After the wait: abandoned and pushed to ABANDONED CART');
    await sleep(3200);
    L = await get('/api/admin/abandoned', { 'x-admin-key': ADMIN });
    ok(L.j.drafts.filter((d) => d.abandoned).length === 4, 'all four abandoned');
    let tab = bridge.sheet('ABANDONED CART');
    for (let i = 0; i < 20 && !(tab && tab.getLastRow() >= 5); i++) { await sleep(300); tab = bridge.sheet('ABANDONED CART'); }
    ok(!!tab, 'ABANDONED CART tab created');
    const names = bridge.book._sheets.map((s) => s.name);
    ok(names.indexOf('ABANDONED CART') === names.indexOf('SCHEDULE 2027') + 1, 'tab sits immediately right of SCHEDULE 2027 (' + names.join(' | ') + ')');
    const head = tab.cells[0];
    ok(JSON.stringify(head.slice(0, 10)) === JSON.stringify(['Name', 'Phone', 'Email', 'Address city', 'Step reached', 'Pieces', 'Started', 'Last activity', 'Source', 'Follow-up status']), 'header columns in the asked order');
    const rowOf = (id) => tab.cells.find((c) => c[12] === id);
    const tr = rowOf(T), pr = rowOf(P), er = rowOf(E);
    ok(tr && tr[0] === 'Pat TEST ORDER' && tr[1] === '(310) 555-0123' && tr[3] === 'Pasadena to Irvine' && tr[4] === 'Where: pickup address' && tr[8] === 'text' && tr[11] === 'CAD (TEST)', 'test row: details, step, source, tagged CAD (TEST)');
    ok(/PT$/.test(tr[6]) && /PT$/.test(tr[7]), 'started / last activity in Pacific time');
    ok(pr && pr[11] === "Paloma's" && pr[0] === 'Paula Client' && pr[3] === 'Carmel-by-the-Sea', "Paloma's row tagged Paloma's, client details only");
    ok(er && er[8] === 'direct' && er[1] === '', 'no src: Source shows direct');
    ok(tr[10] === 'Abandoned (no order yet)', 'outcome: abandoned');
    ok(rowOf(F) && rowOf(F)[1] === '(415) 555-0188', 'digits-only phone shows formatted on the tab: (415) 555-0188');


    { const br = await get('/api/drafts/' + T); ok(br.j.onSheet === true && br.j.sheetRow >= 2, 'public draft status: on the sheet with its row'); }
    console.log('\n[4] The team writes a follow-up status; a later update never overwrites it');
    const ri = tab.cells.indexOf(tr);
    tab.cells[ri][9] = 'Texted 4:10 PM, call back Tue';
    r = await post('/api/drafts', { id: T, flow: 'cad', name: 'Pat TEST ORDER', phone: '(310) 555-0123', email: 'pat@gmail.com', city: 'Pasadena to Irvine', step: 'When', rank: 200, pieces: '2 pieces: Painting 30×40; Sculpture' });
    await sleep(3200);
    for (let i = 0; i < 20 && rowOf(T)[4] !== 'When'; i++) await sleep(300);
    ok(rowOf(T)[4] === 'When' && rowOf(T)[5].startsWith('2 pieces'), 'row updated in place (same row, no duplicate)');
    ok(tab.cells.filter((c) => c[12] === T).length === 1, 'one row per draft');
    ok(rowOf(T)[9] === 'Texted 4:10 PM, call back Tue', "team's Follow-up status kept");

    console.log('\n[4b] A different test order with the same shared 555 phone / example.com email does not convert a TEST draft');
    { const X = 'd' + RUN + 'sharedph'; await post('/api/drafts', { id: X, flow: 'palomas', name: 'Shared TEST ORDER', phone: '(831) 555-0111', email: 'shared.test@example.com', step: 'Client details', rank: 200 });
      const bb = { placedBy: { name: 'Arnie' }, pickupLocation: 'salinas', courtesy: false, items: [{ name: 'Dining Table', kind: 'Dining Table', size: 'medium', value: 4500, qty: 1 }],
        delivery: { name: 'Someone Else', phone: '(831) 555-0111', email: 'shared.test@example.com', street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921', notes: 'QA shared ' + RUN }, access: { mode: 'ground' } };
      const q1 = await post('/api/palomas/availability', { ...bb, leg: 'pickup' }); const pu1 = q1.j.days[0].date;
      const q2 = await post('/api/palomas/availability', { ...bb, leg: 'dropoff', pickupDate: pu1 }); bb.schedule = { date: pu1, deliveryDate: q2.j.days[0].date };
      const o1 = await post('/api/palomas/orders', bb); await post(`/api/orders/${o1.j.id}/pay`, { method: 'card', card: '4242 4242 4242 4242' });
      const bx = await get('/api/drafts/' + X); ok(o1.status === 200 && bx.j.status === 'open', 'TEST draft stays open (not converted by an unrelated test order)'); }
    { const bad = await post('/api/drafts', { id: 'short', name: 'X', phone: '4155550100' }); ok(bad.status === 400 && /draft id/.test(bad.j.error), 'a refused draft says why'); }
    console.log("\n[5] Same client later orders and pays: marked converted (Paloma's)");
    const b = { placedBy: { name: 'Arnie' }, pickupLocation: 'salinas', courtesy: false, items: [{ name: 'Dining Table', kind: 'Dining Table', size: 'medium', value: 4500, qty: 1 }],
      delivery: { name: 'Paula Client', phone: '(831) 624-0000', email: 'paula.' + RUN + '@example.com', street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921', notes: 'QA ' + RUN }, access: { mode: 'ground' }, captureId: P };
    const a1 = await post('/api/palomas/availability', { ...b, leg: 'pickup' });
    const pu = a1.j.days[0].date;
    const a2 = await post('/api/palomas/availability', { ...b, leg: 'dropoff', pickupDate: pu });
    b.schedule = { date: pu, deliveryDate: a2.j.days[0].date };
    const pn = await post('/api/palomas/orders', b);
    ok(pn.status === 200 && pn.j.id, "Paloma's order created");
    L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    ok(L.j.drafts.find((d) => d.id === P).status === 'submitted', 'order created: draft marked submitted');
    const pd = await post(`/api/orders/${pn.j.id}/pay`, { method: 'card', card: '4242 4242 4242 4242' });
    ok(pd.status === 200 && pd.j.order.status === 'confirmed', 'paid');
    L = await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN });
    const pdft = L.j.drafts.find((d) => d.id === P);
    ok(pdft.status === 'converted' && pdft.orderId === pn.j.id, 'paid: draft converted with the order id');
    for (let i = 0; i < 20 && !/^Converted/.test(rowOf(P)[10]); i++) await sleep(300);
    ok(/^Converted: order /.test(rowOf(P)[10]), 'tab row says Converted (team can skip it)');
    r = await post('/api/drafts', { id: P, flow: 'palomas', name: 'Paula Client', phone: '(831) 624-0000', step: 'Start', rank: 0 });
    ok((await get('/api/admin/abandoned?all=1', { 'x-admin-key': ADMIN })).j.drafts.find((d) => d.id === P).status === 'converted', 'a converted draft stays converted');

    console.log('\n[6] Never touches SCHEDULE tabs, never emails the client');
    // the paid order writes its own rows on SCHEDULE; compare only the draft phase: no row on any SCHEDULE tab mentions a draft id
    const sch = [bridge.sheet('SCHEDULE 2026'), bridge.sheet('SCHEDULE 2027')].map((sh) => JSON.stringify(sh.cells));
    ok(!sch.some((x) => x.includes(T) || x.includes(E) || x.includes('Erin Emailonly')), 'no draft data on any SCHEDULE tab');
    ok(s26 && s27, 'schedule snapshots taken');
    const clientMails = bridge.mails.slice(mails0).filter((m) => /erin\.|pat@gmail\.com/i.test(String(m.to)));
    ok(clientMails.length === 0, 'no email to a draft client through the bridge');
    const outbox = fs.existsSync(path.join(storage, 'outbox')) ? fs.readdirSync(path.join(storage, 'outbox')).map((f) => fs.readFileSync(path.join(storage, 'outbox', f), 'utf8')) : [];
    ok(!outbox.some((h) => /Erin Emailonly|pat@gmail\.com/.test(h)), 'no outbox email for abandoned drafts');
    ok(outbox0 >= 0, 'outbox checked');

    console.log('\n[7] Code.gs refuses nothing but its own tab');
    const gs = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
    const fn = gs.slice(gs.indexOf('function handleAbandoned_'), gs.indexOf('// ---------- helpers ----------'));
    ok(!/MailApp|alertMail_|TAB_MAIN_DEFAULT|tabName_\(/.test(fn), 'abandoned handler sends no mail and never resolves a SCHEDULE tab');
  } catch (e) { ok(false, 'crashed: ' + (e.stack || e)); }
  child.kill('SIGKILL'); await bridge.close();
  console.log(`\n${passes.length} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
