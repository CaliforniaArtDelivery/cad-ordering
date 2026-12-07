/**
 * Abandoned carts -> "ABANDONED CARTS (Schedule Format)" (Chad t2601u / t2603u / t2605u, Dec 4 2026). Offline end-to-end test:
 * CAD page drafts + Paloma's page drafts -> server drafts (with step timeline + coarse device) -> mock Apps Script bridge running
 * Code.gs unchanged -> old ABANDONED CART tab (fallback) AND the new schedule-format tab.
 *   node scripts/abandoned-schedfmt-test.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { startBridge } = require('./mock-bridge');
const AS = require('../lib/abandoned-sched');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4700 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`, ADMIN = 'schedfmt-admin-key-0123456789';
const post = async (p, b, h = {}) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const RUN = Date.now().toString(36);
const TAB = 'ABANDONED CARTS (Schedule Format)';

(async () => {
  const seed = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed: seed.map((r) => r.slice()) });
  require('./fixtures/schedule-2027-ext').addScheduleYear(bridge, seed, { cycles: 10 });
  const sfSeed = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'abandoned-schedfmt-seed.json'), 'utf8'));
  bridge.book._mk('ABANDONED CART', [['FALSE', 'Name', 'Phone', 'Email', 'Address city', 'Step reached', 'Pieces', 'Started', 'Last activity', 'Source', 'Follow-up status', 'Outcome', 'Flow', 'Draft ID']]);
  const sf = bridge.book._mk(TAB, sfSeed, 1432, 37);
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-schedfmt-'));
  const env = { ...process.env, PORT, STORAGE_DIR: storage, TEST_MODE: '1', ADMIN_KEY: ADMIN, BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', HELPER_HOLD_ORDERS: '0',
    SHEETS_WEBHOOK_URL: bridge.url, SHEETS_WEBHOOK_SECRET: bridge.secret, SHEETS_PUMP_MS: '250', SHEETS_BACKOFF_SCALE: '0.01', ABANDON_MS: '2500', DRAFTS_PUMP_MS: '500' };
  delete env.STRIPE_SECRET_KEY; delete env.LIVE_PAYMENTS;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await sleep(250); } }
    const snapOld = JSON.stringify(bridge.sheet('ABANDONED CART').cells), snap26 = JSON.stringify(bridge.sheet('SCHEDULE 2026').cells);
    const sfBefore = JSON.stringify(sf.cells.slice(0, 22));

    console.log('\n[1] Step timeline stored from the pages (CAD and Paloma\'s)');
    const t = Date.now();
    const C1 = 'd' + RUN + 'cadtimeline';
    let r = await post('/api/drafts', { id: C1, flow: 'cad', name: 'Casey Client', phone: '(415) 222-0142', email: 'casey.' + RUN + '@clientmail.com', city: 'Oakland to San Jose', step: 'Where: pickup address', rank: 102, pieces: '1 piece: Mirror 40×30', src: 'instagram',
      steps: [{ s: 'Start', t: t - 200000 }, { s: 'What', t: t - 195000 }, { s: 'Where: your details', t: t - 150000 }, { s: 'Where: pickup address', t: t - 90000 }], clientNow: t }, { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    ok(r.status === 200, 'CAD draft with timeline saved');
    const P1 = 'p' + RUN + 'paltimeline';
    r = await post('/api/drafts', { id: P1, flow: 'palomas', placedBy: 'Arnie', name: 'Paloma Client', phone: '(831) 624-0177', city: 'Carmel-by-the-Sea', step: 'Dates', rank: 500, pieces: '1 × Big Sur Copper Dining Table (54")',
      steps: [{ s: 'Start', t: t - 400000 }, { s: 'Items', t: t - 380000 }, { s: 'Client details', t: t - 300000 }, { s: 'Dates', t: t - 200000 }], clientNow: t }, { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36' });
    ok(r.status === 200, "Paloma's draft with timeline saved");
    // going back to an earlier screen does not add a duplicate
    r = await post('/api/drafts', { id: C1, flow: 'cad', name: 'Casey Client', phone: '(415) 222-0142', email: 'casey.' + RUN + '@clientmail.com', city: 'Oakland to San Jose', step: 'When', rank: 200, pieces: '1 piece: Mirror 40×30',
      steps: [{ s: 'Start', t: t - 200000 }, { s: 'What', t: t - 195000 }, { s: 'Where: your details', t: t - 150000 }, { s: 'Where: pickup address', t: t - 90000 }, { s: 'When', t: t - 20000 }], clientNow: t });
    ok(r.status === 200, 'CAD draft updated at When');

    console.log('\n[2] Wait for abandonment: both tabs receive the drafts');
    let oldSh, rowsNew;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      oldSh = bridge.sheet('ABANDONED CART');
      rowsNew = sf.cells;
      const inOld = oldSh.cells.some((row) => row.includes(C1)) && oldSh.cells.some((row) => row.includes(P1));
      const inNew = rowsNew.some((row) => String(row[9] || '').includes('Draft ID ' + C1)) && rowsNew.some((row) => String(row[9] || '').includes('Draft ID ' + P1));
      if (inNew) { await sleep(1500); break; }
    }
    const findNew = (id) => { const out = []; sf.cells.forEach((row, i) => { if (i >= 2 && String(row[9] || '').includes('Draft ID ' + id + ' ') || (i >= 2 && String(row[9] || '').endsWith('Draft ID ' + id))) out.push({ r: i + 1, row }); }); return out; };
    const c1 = findNew(C1), p1 = findNew(P1);
    ok(!oldSh.cells.some((row) => row.includes(C1)) && !oldSh.cells.some((row) => row.includes(P1)), 'old ABANDONED CART tab gets NO new copies (new tab is the only destination)');
    ok(p1.length === 2 && p1.every((x) => String(x.row[9]).includes('Placed by: Arnie')) && String(p1[0].row[36]).includes('Placed by: Arnie'), "Paloma's 'Placed by: Arnie' in Update Notes (J) and Checkout Journey (AK)");
    ok(c1.length === 2, 'CAD draft: 2 rows on the schedule-format tab (got ' + c1.length + ')');
    ok(p1.length === 2, "Paloma's draft: 2 rows on the schedule-format tab (got " + p1.length + ')');
    ok(c1.length === 2 && c1[0].row[5] === 'PU' && c1[1].row[5] === 'DEL' && c1[1].r === c1[0].r + 1, 'CAD: PU row directly above DEL row');
    ok(p1.length === 2 && p1[0].row[5] === 'PU' && p1[1].row[5] === 'DEL' && p1[1].r === p1[0].r + 1, "Paloma's: PU row directly above DEL row");
    console.log('   rows:', c1.map(x=>x.r), p1.map(x=>x.r), 'ids in J:', sf.cells.map((r,i)=>[i+1,((/Draft ID (\S+)/.exec(String(r[9]||''))||[])[1]||'')]).filter(x=>x[1]).slice(20));
    ok(c1.length && c1[0].r >= 23 && p1.length && p1[0].r >= 23 && !(c1[0].r < p1[0].r + 2 && p1[0].r < c1[0].r + 2), 'new jobs appended after the 20 backfilled rows (rows 23-26), backfill untouched');
    ok(JSON.stringify(sf.cells.slice(0, 22)) === sfBefore, 'the 20 backfilled rows are unchanged');
    const jc = c1.length ? String(c1[0].row[36]) : '', jp = p1.length ? String(p1[0].row[36]) : '';
    console.log('   CAD journey:      ' + jc);
    console.log("   Paloma's journey: " + jp);
    ok(jc.startsWith('Site: CAD') && !jc.startsWith('Site: CAD (TEST)'), 'CAD Checkout Journey starts "Site: CAD" (real client draft)');
    ok(jp.startsWith("Site: Paloma's") && !jp.startsWith("Site: Paloma's (TEST)"), "Paloma's Checkout Journey starts \"Site: Paloma's\" (real client draft)");
    ok(/Steps: Start 0:00 > What 0:05 > Where: your details 0:50 > Where: pickup address 1:50 > When 3:00/.test(jc), 'CAD per-step elapsed times from the page-open "Start"');
    ok(/Steps: Start 0:00 > Items 0:20 > Client details 1:40 > Dates 3:20/.test(jp), "Paloma's per-step elapsed times");
    ok(/Device: Mobile, iOS Safari/.test(jc) && /Device: Desktop, Windows Chrome/.test(jp), 'coarse device recorded from the browser');
    ok(c1.length && /Site: CAD\b/.test(String(c1[1].row[9])) && !/Site: CAD \(TEST\)/.test(String(c1[1].row[9])) && p1.length && /Site: Paloma's\b/.test(String(p1[0].row[9])) && !/Site: Paloma's \(TEST\)/.test(String(p1[0].row[9])), 'Update Notes (J) also says which site (real client drafts, no TEST tag)');
    ok(c1.length === 2 && c1[0].row[0] === false && c1[1].row[0] === false, 'Job Completion checkbox unticked on new rows');
    ok(c1.length === 2 && !c1[1].row[36] && !p1[1].row[36], 'Checkout Journey only on the first row of each job');

    console.log('\n[3] Install-only request = one INST ONLY row');
    const I1 = 'd' + RUN + 'installonly';
    await post('/api/drafts', { id: I1, flow: 'cad', name: 'Ira Client', phone: '(415) 222-0166', city: 'Berkeley', step: 'When', rank: 200, pieces: '1 piece: Painting 24×36',
      steps: [{ s: 'Start', t: t - 60000 }, { s: 'What', t: t - 55000 }, { s: 'When', t: t - 10000 }], clientNow: t });
    // quote snapshot with Service: Install only
    const dj = JSON.parse(fs.readFileSync(path.join(storage, 'data', 'drafts.json'), 'utf8'));
    ok(dj[I1] && Array.isArray(dj[I1].steps) && dj[I1].steps.length === 3, 'install-only draft timeline stored (3 screens)');
    const inst = AS.schedRows({ ...dj[I1], quote: { totalText: '$250', inputs: 'Service: Install only | Delivery: Berkeley 94704 | Date picked: delivery 2027-01-08', breakdown: '' } });
    ok(inst.length === 1 && inst[0][5] === 'INST ONLY', 'install-only: exactly one row, JOB TYPE "INST ONLY"');
    ok(inst.length === 1 && inst[0][13] === 'Berkeley 94704' && inst[0][1] === 'Fri, Jan 8, 2027', 'install-only: install address in PU columns, date from the picked date');

    console.log('\n[4] Update in place keeps team edits');
    // team types a driver on the CAD PU row and ticks the checkbox
    sf.cells[c1[0].r - 1][3] = 'Max'; sf.cells[c1[0].r - 1][0] = true;
    const push = await post('/api/admin/abandoned/push?id=' + C1, {}, { 'x-admin-key': ADMIN });
    await sleep(800);
    const c1b = findNew(C1);
    ok(c1b.length === 2 && c1b[0].r === c1[0].r, 'same job updated in place, no duplicate rows');
    ok(c1b.length && c1b[0].row[3] === 'Max' && c1b[0].row[0] === true, "team's Driver and Job Completion checkbox kept on update");

    console.log('\n[5] Other tabs');
    ok(JSON.stringify(bridge.sheet('SCHEDULE 2026').cells) === snap26, 'SCHEDULE 2026 untouched');
    ok(bridge.mails.length === 0, 'no email sent by the bridge');
  } catch (e) { fail++; console.log('  ERROR', e && e.stack || e); }
  child.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
