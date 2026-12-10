/* Paloma's multi-item check (Dec 9 2026): a custom item NAME that reads like several pieces ("3 copper benches") gets the same soft
 * notice as the main flow. Run with:  node scripts/run-with-local-server.js scripts/palomas-multi-item-test.js
 * (local server + mock bridge only; nothing here touches a real sheet, Stripe or email). */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3111';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗ FAIL:', m); } };
const SHOTS = process.env.SHOTS || '';
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const mk = async (w = 1280, h = 900) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500 });
    const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(BASE + '/palomas'); await page.waitForSelector('#nextBtn, #placedBy');
    await page.selectOption('#placedBy', 'Other'); await page.fill('#placedOther', 'Dave Tester');
    for (let n = 0; n < 6; n++) { const st = await page.evaluate(() => { const e = [...document.querySelectorAll('[data-step]')].find((x) => !x.hidden); return e ? e.dataset.step : ''; }); if (st === 'items') break; await page.click('#nextBtn'); await page.waitForTimeout(250); }
    await page.waitForSelector('.pcard'); await page.waitForTimeout(300);
    await page.click('#customToggle');
    return { page, errors };
  };
  const dims = async (page, { L = '60', W = '20', H = '18', Wt = '80' } = {}) => { await page.fill('#cL', L); await page.fill('#cW', W); await page.fill('#cH', H); if (await page.locator('#cWt').isEnabled()) await page.fill('#cWt', Wt); };
  const items = (page) => page.evaluate(() => [...document.querySelectorAll('#items .irow')].map((r) => ({ name: r.querySelector('.nm').innerText, qty: r.querySelector('[data-f="qty"]').value })));
  const notice = async (page) => (await page.locator('#cMulti [data-multinote]').count()) ? (await page.locator('#cMulti [data-multinote]').innerText()).replace(/\s+/g, ' ') : '';
  let ctx;

  console.log('\n1. no notice on normal names, none on catalog adds');
  ctx = await mk(); let { page, errors } = ctx;
  await page.fill('#cName', 'Custom copper bench'); await page.waitForTimeout(150);
  ok(!(await notice(page)), 'single custom name "Custom copper bench": no notice');
  for (const n of ['Model 2 bench', '1960s teak credenza', 'Bench 60 x 20 x 18', 'Pair of walnut chairs', 'Table with 2 drawers']) {
    await page.fill('#cName', n); await page.waitForTimeout(100);
    ok(!(await notice(page)), `"${n}" (furniture): no notice`);
  }
  await page.fill('#cName', 'Set of 4 dining chairs'); await page.waitForTimeout(100);
  ok(/may be 4 pieces/.test(await notice(page)), '"Set of 4 dining chairs": notice appears (same detector as the main flow counts the 4 chairs; "It’s just one piece" confirms a set)');
  await page.fill('#cName', '');
  await page.locator('#catalog .pcard').first().click(); await page.waitForTimeout(200);
  ok((await items(page)).length === 1, 'adding a catalog piece still works and shows no notice');

  console.log('\n2. notice text, hold-once, then second Add goes through as one piece (flagged)');
  await page.fill('#cName', '3 copper benches'); await dims(page); await page.waitForTimeout(150);
  let t = await notice(page);
  ok(/Looks like this may be 3 pieces\./.test(t) && /Make this 3 pieces/.test(t) && /just one piece/.test(t), 'notice: ' + t);
  await page.click('#cAdd'); await page.waitForTimeout(300);
  ok((await items(page)).length === 1 && (await page.locator('#cMulti .multi-note.nudge').count()) === 1, 'first Add is held once (nothing added, notice highlighted)');
  const before = (await items(page)).length;
  await page.click('#cAdd'); await page.waitForTimeout(300);
  let it = await items(page);
  ok(it.length === before + 1 && it[it.length - 1].name === '3 copper benches' && it[it.length - 1].qty === '1', 'second Add goes through: one item, qty 1, name unchanged');
  // round 2: a skipped notice is not a confirmation. The order waits for the team (quote request), with a plain way forward.
  const holdTxt = async () => (await page.locator('[data-pmultihold]').count()) ? (await page.locator('[data-pmultihold]').first().innerText()).replace(/\s+/g, ' ') : '';
  ok(/Please confirm the piece count/.test(await holdTxt()) && /quote request/.test(await holdTxt()) && /Nothing is charged/.test(await holdTxt()), 'skipped notice: the page says the order goes to the team as a quote request: ' + (await holdTxt()).slice(0, 160));
  ok(await page.evaluate(() => /Send quote request/i.test((document.querySelector('#place') || {}).textContent || '')), 'skipped notice: the button is the quote request button, not a pay button');
  const kept = await page.evaluate(() => document.querySelectorAll('[data-pmultione]').length); ok(kept >= 1, 'hold card has "It’s just one item"');
  await page.click('[data-pmultione]'); await page.waitForTimeout(400);
  ok(!(await holdTxt()), 'confirming one item releases the hold');
  ok(!(await notice(page)) && (await page.inputValue('#cName')) === '', 'form cleared and notice gone after Add');
  const payloadOf = (pg) => pg.evaluate(() => window.__lastPayload || null);

  console.log('\n3. Make this N pieces');
  await page.fill('#cName', '3 copper benches'); await dims(page); await page.waitForTimeout(150);
  await page.click('[data-multisplit]'); await page.waitForTimeout(400);
  it = await items(page); const last = it[it.length - 1];
  ok(last.name === 'copper benches' && last.qty === '3', `adds one entry "copper benches" with Qty 3 (got ${JSON.stringify(last)})`);
  ok(!(await notice(page)), 'notice cleared after Make this 3 pieces');
  await page.fill('#cName', 'two mirrors and a sculpture'); await dims(page); await page.waitForTimeout(150);
  t = await notice(page); ok(/may be 3 different items/.test(t) && /add them one at a time/.test(t) && !/Make this/.test(t) && /I’ll add them one at a time/.test(t), 'mixed list "two mirrors and a sculpture": 3 different items, no shared Qty-3 row offered: ' + t);
  await page.click('[data-multione]'); await page.waitForTimeout(200);
  ok(!(await notice(page)), '"It’s just one piece" dismisses the notice');
  await page.click('#cAdd'); await page.waitForTimeout(300);
  it = await items(page); ok(it[it.length - 1].name === 'two mirrors and a sculpture' && it[it.length - 1].qty === '1', 'dismissed name is added as one item without being held again');
  await page.fill('#cName', 'Several brass lamps'); await dims(page); await page.waitForTimeout(150);
  t = await notice(page); ok(/more than one piece/.test(t) && /Add them one at a time/.test(t), 'unclear count: "more than one piece" + "Add them one at a time"');
  await page.click('[data-multisplit]'); await page.waitForTimeout(200);
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === 'cName'), 'Add them one at a time puts the cursor back in the name');
  ok((await items(page)).length === it.length, 'nothing is added by that button');
  await page.fill('#cName', '150 brass lamps'); await page.waitForTimeout(150);
  t = await notice(page); ok(/may be 150 pieces/.test(t) && /One line holds up to 99/.test(t) && /2 lines \(99 \+ 51\)/.test(t) && /Make this 150 pieces/.test(t), 'count above one line (99 is per line, not per order) says so plainly: ' + t);
  await page.click('[data-multisplit]'); await page.waitForTimeout(400);
  it = await items(page); ok(it[it.length - 2].name === 'brass lamps' && it[it.length - 2].qty === '99' && it[it.length - 1].name === 'brass lamps' && it[it.length - 1].qty === '51', 'Make this 150 pieces adds two lines, Qty 99 and Qty 51 (nothing left out)');
  const capBodies = []; await page.route('**/api/palomas/quote', async (r) => { capBodies.push(JSON.parse(r.request().postData() || '{}')); await r.continue(); });
  await page.locator('#items [data-f="value"]').last().fill('300'); await page.waitForTimeout(1500);
  const cb = capBodies[capBodies.length - 1];
  const sp = cb && (cb.multi_item_checks || []).find((c) => c.choice === 'split' && c.n === 150);
  ok(sp && sp.included === 150 && sp.pieces === 2 && !sp.over, 'the 150-piece split is recorded once (2 lines, 150 included), no over-limit flag: ' + JSON.stringify(sp));
  { const li = (cb && cb.items || []).slice(-2); // round 3d: the real page tags both lines of a genuine split with one split id (the server only combines lines that carry it)
    ok(li.length === 2 && /^m[a-z0-9]{6,24}$/.test(li[0].splitGid || '') && li[0].splitGid === li[1].splitGid && !(cb.items || []).slice(0, -2).some((x) => x.splitGid === li[0].splitGid), 'the page sends one split id on both lines of the 99 + 51 split: ' + JSON.stringify(li.map((x) => x.splitGid))); }
  { // Round 3c: lower the last line (99 + 40 = 139 of 150): COUNT SHORT card, plain wording, no "insurance", and one tap restores all 150 on 99 + 51
    await page.locator('#items [data-f="qty"]').last().fill('40'); await page.keyboard.press('Tab'); await page.waitForTimeout(500);
    const card = (await page.locator('[data-pmultihold]').count()) ? (await page.locator('[data-pmultihold]').first().innerText()).replace(/\s+/g, ' ') : '';
    ok(/says 150 pieces, but this order has 139/.test(card) && /One line holds up to 99/.test(card) && /add another line for the rest/.test(card) && /Make this 150 pieces/.test(card) && !/OVER LIMIT|insurance/i.test(card), 'short 99 + 40: COUNT SHORT card tells them to use Qty 99 and add a line: ' + card.slice(0, 260));
    await page.click('[data-pmultiqty]'); await page.waitForTimeout(500);
    it = await items(page); ok(it.slice(-2).map((x) => x.qty).join('+') === '99+51' && (await page.locator('[data-pmultihold]').count()) === 0, 'Make this 150 pieces raises the lines to 99 + 51 and clears the hold (got ' + it.slice(-2).map((x) => x.qty).join('+') + ')');
    { const bar = (await page.locator('#barTot').innerText()).replace(/\s+/g, ' '); ok(/Total/i.test(bar) && !/Due now/i.test(bar), 'not held again: the bar is back to the order total: ' + bar); }
    await page.fill('#cName', '1000 brass lamps'); await dims(page); await page.waitForTimeout(150);
    t = await notice(page); ok(/may be 1000 pieces/.test(t) && /Send as a quote request/.test(t), '1000 pieces: notice offers a quote request: ' + t);
    await page.click('[data-multisplit]'); await page.waitForTimeout(500);
    const big = (await page.locator('[data-pmultihold]').count()) ? (await page.locator('[data-pmultihold]').last().innerText()).replace(/\s+/g, ' ') : '';
    ok(/1000 pieces is more than we can book online/.test(big) && /quote request/.test(big) && /Nothing is charged/.test(big) && !/insurance/i.test(big), 'over the online limit: an OVER LIMIT hold card explains it (never a held order with no card): ' + big.slice(0, 260));
    { const bar = (await page.locator('#barTot').innerText()).replace(/\s+/g, ' '); ok(/Due now/i.test(bar) && /\$0\b/.test(bar) && !/Total/i.test(bar), "a held (quote request) order: the sticky bar says Due now $0, not a total due: " + bar); } }
  await page.fill('#cName', '3 framed prints'); await page.selectOption('#cKind', { label: 'Wall Decor' }).catch(() => {}); await page.waitForTimeout(150);
  t = await notice(page); ok(/may be 3 pieces/.test(t), 'wall decor kind keeps "set of / N prints" detection');
  ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join('; ') : ''));
  await ctx.page.context().close();

  console.log('\n4. flag reaches the order payload (CHECK PIECE COUNT) and the schedule row');
  ctx = await mk(); page = ctx.page;
  const bodies = [];
  await page.route('**/api/palomas/quote', async (r) => { bodies.push(JSON.parse(r.request().postData() || '{}')); await r.continue(); });
  await page.fill('#cName', '3 copper benches'); await dims(page); await page.click('[data-multione]'); await page.click('#cAdd'); await page.waitForTimeout(300);
  await page.locator('#items [data-f="value"]').first().fill('1200'); await page.waitForTimeout(1500);
  const lastBody = bodies[bodies.length - 1];
  ok(lastBody && lastBody.multi_item_dismissed === true && /KEPT AS ONE: Item 1 customer confirmed 1 piece; text looks like 3: '3 copper benches'/.test(lastBody.multi_item_text || '') && (lastBody.multi_item_checks || []).length === 1 && !lastBody.quoteOnly, 'payload carries the flag + structured check, no hold for a confirmed piece: ' + JSON.stringify(lastBody && [lastBody.multi_item_dismissed, lastBody.multi_item_text]));
  ok(lastBody && lastBody.items.every((i) => !('multiCheck' in i)), 'items sent to the server carry no extra fields');
  const body = { ...lastBody, delivery: { name: 'Pat Client', phone: '(831) 555-0123', email: 'pat@example.com', street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921', notes: 'multi-item test ' + Date.now() }, quoteOnly: true, unverifiedAddress: true, placedBy: { name: 'Arnie' }, access: { mode: 'ground' } };
  const r = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({}));
  const ord = j.order || null;
  ok(r.status === 200 && ord && ord.multiItemCheck && ord.multiItemCheck.dismissed === true, `server stores multiItemCheck on the Paloma's order (status ${r.status} ${JSON.stringify(ord && ord.multiItemCheck)} ${ord ? '' : JSON.stringify(j).slice(0, 200)})`);
  if (ord) {
    const rows = require('../lib/schedule').rowsForOrder(ord); const txt = JSON.stringify(rows);
    ok(/CHECK PIECE COUNT: KEPT AS ONE: Item 1 customer confirmed 1 piece; text looks like 3: '3 copper benches'/.test(txt), 'SCHEDULE row notes carry the CHECK PIECE COUNT flag');
    ok(/CHECK PIECE COUNT/.test(require('../lib/sheets-sync').orderDigest(ord)), 'team digest carries it too');
  }
  // A stale tab / custom client that sends the description but no checks: the server runs the detector itself and holds the order (round 3)
  { const bodyS = { ...body, items: body.items.map((i) => ({ ...i })), quoteOnly: false, delivery: { ...body.delivery, notes: 'stale client ' + Date.now() } }; delete bodyS.multi_item_dismissed; delete bodyS.multi_item_text; delete bodyS.multi_item_checks;
    const rs = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyS) }); const js = await rs.json().catch(() => ({})); const os = js.order || {};
    ok(rs.status === 200 && os.status === 'pending_approval' && os.multiItemCheck && os.multiItemCheck.hold === true && /NOT ANSWERED/.test(os.multiItemCheck.text || ''), 'a client that sent no checks for "3 copper benches" (qty 1) is held as a quote by the server and flagged', [rs.status, os.status, os.multiItemCheck]);
    const rp = await fetch(BASE + '/api/orders/' + os.id + '/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); ok(rp.status >= 400, 'and it cannot be paid online', rp.status); }
  // Round 3: count below the description, stale client with a matching Qty, and the 60-line cap
  { const mk = (over, notes) => ({ ...body, quoteOnly: true, items: body.items.map((i) => ({ ...i, name: '3 copper benches', ...over })), delivery: { ...body.delivery, notes: notes + ' ' + Date.now() } });
    const send = async (b) => { const x = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: x.status, j: await x.json().catch(() => ({})) }; };
    const b1 = mk({ qty: 2 }, 'short'); b1.multi_item_checks = [{ id: 'g1', piece: 1, pieces: 1, choice: 'split', kind: 'count', n: 3, included: 2, cap: 99, desc: '3 copper benches' }]; delete b1.multi_item_text;
    let x = await send(b1); ok(x.status === 200 && x.j.order && x.j.order.multiItemCheck && x.j.order.multiItemCheck.hold === true && /COUNT SHORT: Item 1 text says 3, order has 2/.test((x.j.order.multiItemCheck || {}).text || ''), 'server: Qty 2 under a check for 3 is held and says COUNT SHORT');
    const b1p = mk({ qty: 2 }, 'short partial'); b1p.multi_item_checks = [{ ...b1.multi_item_checks[0], partial: true }]; x = await send(b1p); ok(x.status === 200 && x.j.order && x.j.order.multiItemCheck && x.j.order.multiItemCheck.hold === false && /customer chose to book only these/.test((x.j.order.multiItemCheck || {}).text || ''), 'server: the same with "book only these 2" chosen is bookable and flagged');
    const b2s = mk({ qty: 2 }, 'stale2'); delete b2s.multi_item_checks; delete b2s.multi_item_text; delete b2s.multi_item_dismissed; x = await send(b2s); ok(x.status === 200 && x.j.order && x.j.order.multiItemCheck && x.j.order.multiItemCheck.hold === true, 'server: no checks, name says 3, Qty 2: held');
    const b3s = mk({ qty: 3 }, 'stale3'); delete b3s.multi_item_checks; delete b3s.multi_item_text; delete b3s.multi_item_dismissed; x = await send(b3s); ok(x.status === 200 && x.j.order && x.j.order && !x.j.order.multiItemCheck, 'server: no checks, name says 3 and Qty is 3: nothing to flag');
    const b4 = { ...mk({}, 'lines61'), items: Array.from({ length: 61 }, (_, k) => ({ ...body.items[0], name: 'Bench ' + k })) }; x = await send(b4); ok(x.status === 400, 'server: 61 lines are refused (60-line cap) whatever the flags are'); }

  // Round 3c: 99 is a per-LINE Qty limit; the order's total Qty is never compared to it. Server labels with and without a prefilled `over`, a stale short:true, and 99 + 51 pricing.
  { const send = async (b) => { const x = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: x.status, j: await x.json().catch(() => ({})) }; };
    const lab = (o) => { const t = (o && o.multiItemCheck && o.multiItemCheck.text) || ''; return /COUNT SHORT/.test(t) ? 'COUNT SHORT' : /OVER LIMIT/.test(t) ? 'OVER LIMIT' : /NOT ANSWERED/.test(t) ? 'NOT ANSWERED' : t ? 'other' : 'none'; };
    let seqc = 0; const ln = (name, qty) => ({ ...body.items[0], name, qty, catalogId: 'custom-r3c' + (seqc++) });
    const mkc = (items, c) => ({ ...body, multi_item_dismissed: undefined, multi_item_text: undefined, quoteOnly: true, items, delivery: { ...body.delivery, notes: 'r3c ' + (seqc++) + ' ' + Date.now() }, multi_item_checks: c ? [{ id: 'g' + seqc, piece: 1, pieces: 1, choice: 'split', kind: 'count', n: 3, included: 1, cap: 99, partial: false, desc: '3 copper benches', valueTbc: [], ...c }] : undefined });
    const cases = [ // [other Qty on separate lines, check overrides, expected]
      [0, {}, 'COUNT SHORT'], [97, {}, 'COUNT SHORT'], [98, {}, 'COUNT SHORT'], [99, {}, 'COUNT SHORT'], [0, { over: 3 }, 'COUNT SHORT'], [98, { over: 3 }, 'COUNT SHORT'], [99, { over: 3, short: true }, 'COUNT SHORT'],
      [0, { n: 150, desc: '150 brass lamps' }, 'COUNT SHORT'], [0, { n: 150, over: 150, desc: '150 brass lamps' }, 'COUNT SHORT'], [0, { n: 1000, desc: '1000 brass lamps' }, 'OVER LIMIT'], [0, { n: 1000, over: 1000, short: true, desc: '1000 brass lamps' }, 'OVER LIMIT'] ];
    for (const [others, over, want] of cases) {
      const its = [ln(over.desc || '3 copper benches', 1), ...(others ? [ln('Other bench', others)] : [])];
      const x = await send(mkc(its, over)); const o = x.j.order || {};
      ok(x.status === 200 && lab(o) === want && o.multiItemCheck && o.multiItemCheck.hold === true, `server: ${over.desc || '3 benches'} Qty 1 + ${others} on other lines, ${JSON.stringify(over)} => ${want} (got ${lab(o)}), held`);
    }
    // 150 entered as 99 + 51: complete, not held, and priced as 150 pieces
    const big = [ln('brass lamps', 99), ln('brass lamps', 51)].map((i) => ({ ...i, value: '1000' })); const ck = { n: 150, pieces: 2, included: 150, desc: '150 brass lamps' };
    for (const withChecks of [true, false]) {
      const b = { ...mkc(big, withChecks ? ck : null), quoteOnly: false }; if (!withChecks) { b.items[0].name = '150 brass lamps'; b.items[1].name = '150 brass lamps'; b.items.forEach((i) => { i.splitGid = 'mtest3dsplit01'; }); } // round 3d: the page tags the lines of a genuine split with one id
      const q = await fetch(BASE + '/api/palomas/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()).catch(() => ({}));
      const x = await send(b); const o = x.j.order || {};
      ok(x.status === 200 && !(o.multiItemCheck && (o.multiItemCheck.hold || /NOT ANSWERED|COUNT SHORT|OVER LIMIT/.test(o.multiItemCheck.text || ''))), `server: 150 lamps as 99 + 51 ${withChecks ? 'with its check' : 'with no checks (stale client)'}: not held, no flag (status ${o.status}, ${lab(o)} ${JSON.stringify(o.multiItemCheck || null).slice(0, 300)})`);
      const tot = q.total != null ? q.total : q.dueNow; const prot = JSON.stringify(q.protection || {});
      ok(tot === 49500 && /150000/.test(prot), `quote: 150 as 99 + 51 prices all 150 (total ${tot}, protection ${prot.slice(0, 80)})`);
    }
    // Round 3d (QA claim 1): with no checks sent, lines that merely share a name are never combined; only lines tagged as one split by the page are.
    { const held = async (items, why) => { const b = { ...mkc(items.map((i) => ({ ...i, value: '1000' })), null), quoteOnly: false }; const y = await send(b); const oo = y.j.order || {};
        let pay = null; if (oo.id && oo.status === 'awaiting_payment') pay = (await fetch(BASE + '/api/orders/' + oo.id + '/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status;
        return { status: y.status, st: oo.status, hold: !!(oo.multiItemCheck && oo.multiItemCheck.hold), label: lab(oo), pay, why }; };
      const A = [ln('3 framed prints', 1), ln('3 framed prints', 2)]; A[0].w = '24'; A[0].h = '36'; A[0].d = '2'; A[1].w = '40'; A[1].h = '30'; A[1].d = '3';
      let h = await held(A); ok(h.status === 200 && h.hold && h.st === 'pending_approval' && h.label === 'NOT ANSWERED' && (h.pay == null || h.pay >= 400), 'server: no checks, two different lines both named "3 framed prints" (Qty 1 + Qty 2) are NOT combined: held as NOT ANSWERED, cannot be paid (' + JSON.stringify(h) + ')');
      const B = [ln('3 framed prints', 1), ln('3 framed prints', 2)]; // identical details but no split id: still two separate lines
      h = await held(B); ok(h.hold && h.st === 'pending_approval' && h.label === 'NOT ANSWERED', 'server: same name and same size but no split id: not combined, held', h);
      const C = [ln('3 framed prints', 1), ln('3 framed prints', 2)].map((i) => ({ ...i, splitGid: 'mfake3dgid0001' })); C[0].w = '24'; C[1].w = '40';
      h = await held(C); ok(h.hold && h.label === 'NOT ANSWERED', 'server: a split id on lines with different sizes does not combine them', h);
      const Dd = [ln('3 framed prints', 1), ln('3 framed prints', 2)].map((i) => ({ ...i, splitGid: 'bad id!' }));
      h = await held(Dd); ok(h.hold && h.label === 'NOT ANSWERED', 'server: a malformed split id is ignored', h);
      const E = [ln('3 framed prints', 1), ln('3 framed prints', 2)].map((i) => ({ ...i, splitGid: 'mgenuine3d0001' })); // copies of each other (same size), tagged by the page as one split of 3
      const ctl = await held([ln('Copper bench', 1)]); h = await held(E); ok(!h.hold && h.st === ctl.st && h.st !== 'pending_approval' && h.label === 'none', 'server: lines the page tagged as one split of 3 (Qty 1 + 2, same details) are complete and bookable, same status as a normal order (' + h.st + ' vs ' + ctl.st + ')');
      const F = [ln('3 framed prints', 1), ln('3 framed prints', 1)].map((i) => ({ ...i, splitGid: 'mgenuine3d0002' }));
      h = await held(F); ok(h.hold && h.label === 'NOT ANSWERED', 'server: a tagged split that adds up to 2 of 3 is still held', h);
      const G = [ln('150 brass lamps', 99), ln('150 brass lamps', 51)]; // stale tab, no split id: held, never an undercount that can be paid
      h = await held(G); ok(h.hold && h.st === 'pending_approval', 'server: 99 + 51 from a stale tab with no split id is held for the team (safe side)', h); }
    // one normal item: same price as before
    const q1 = await fetch(BASE + '/api/palomas/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...mkc([{ ...ln('Copper bench', 1), value: '1200' }], null), quoteOnly: false }) }).then((r) => r.json()).catch(() => ({}));
    ok(Number(q1.total) === 365, 'a normal single item checks out at the same price as 9ff6248 (total ' + q1.total + ', want 365)'); }
  const body2 = { ...body, items: body.items.map((i) => ({ ...i, name: 'Copper bench' })), delivery: { ...body.delivery, notes: 'multi-item test no flag ' + Date.now() } }; delete body2.multi_item_dismissed; delete body2.multi_item_text; delete body2.multi_item_checks;
  const r2 = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body2) }); const j2 = await r2.json().catch(() => ({}));
  ok(r2.status === 200 && j2.order && !j2.order.multiItemCheck && !/CHECK PIECE COUNT/.test(JSON.stringify(require('../lib/schedule').rowsForOrder(j2.order))), 'an order without the dismissal has no flag (no false CHECK PIECE COUNT)');
  const r3 = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body2, delivery: { ...body.delivery, notes: 'x' + Date.now() }, multi_item_dismissed: 'yes', multi_item_text: 'x', multi_item_checks: [{ choice: 'bogus', piece: 1 }] }) }); const j3 = await r3.json().catch(() => ({}));
  ok(r3.status === 200 && j3.order && !j3.order.multiItemCheck, 'only a boolean true sets the flag');
  await page.context().close();

  console.log('\n4b. panels question, quantity fix, and the server never takes payment for an unconfirmed count');
  ctx = await mk(); page = ctx.page; errors = ctx.errors;
  await page.fill('#cName', 'Triptych, 3 panels'); await dims(page); await page.waitForTimeout(150);
  t = await notice(page);
  ok(/3 panels/.test(t) && /joined together, or will we deliver and hang them separately\?/.test(t) && /Joined: 1 piece/.test(t) && /Separate: 3 pieces/.test(t) && !/just one piece/.test(t), 'panels: asks joined or separate, no silent count: ' + t);
  await page.click('[data-multijoined]'); await page.waitForTimeout(200); await page.click('#cAdd'); await page.waitForTimeout(300);
  it = await items(page); ok(it.length === 1 && it[0].qty === '1', 'joined = 1 piece (Qty 1)');
  ok((await page.locator('[data-pmultihold]').count()) === 0, 'joined panels are not held for the team');
  await page.fill('#cName', 'Triptych, 3 panels'); await dims(page); await page.waitForTimeout(150); await page.click('[data-multisplit]'); await page.waitForTimeout(300);
  it = await items(page); ok(it.length === 2 && it[1].qty === '3', 'separate = Qty 3 line');
  await page.fill('#cName', '3 copper benches'); await dims(page); await page.click('#cAdd'); await page.click('#cAdd'); await page.waitForTimeout(300);
  ok((await page.locator('[data-pmultihold]').count()) >= 1 && (await page.locator('[data-pmultiqty]').count()) >= 1, 'skipped notice: hold note offers "Set Qty to 3"');
  await page.click('[data-pmultiqty]'); await page.waitForTimeout(400);
  it = await items(page); ok(it[it.length - 1].qty === '3' && (await page.locator('[data-pmultihold]').count()) === 0, 'Set Qty to 3 resolves the hold');
  await page.fill('#cName', 'two mirrors and a sculpture'); await dims(page); await page.click('#cAdd'); await page.click('#cAdd'); await page.waitForTimeout(300);
  ok((await page.locator('[data-pmultiqty]').count()) === 0 && (await page.locator('[data-pmultihold]').count()) >= 1, 'a mixed list held for the team never offers a shared Qty');
  ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join('; ') : ''));
  {
    const base = { ...body, delivery: { ...body.delivery, notes: 'hold test ' + Date.now() }, quoteOnly: false, unverifiedAddress: false };
    delete base.multi_item_dismissed; delete base.multi_item_text;
    const held = { ...base, multi_item_checks: [{ id: 'g1', piece: 1, pieces: 1, choice: 'ignored', kind: 'count', n: 15, desc: '15 oil paintings', cap: 99, included: 1 }] };
    const rh = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(held) }); const jh = await rh.json().catch(() => ({}));
    ok(rh.status === 200 && jh.order && jh.order.status === 'pending_approval' && jh.order.quoteOnly === true && !(jh.quote && jh.quote.dueNow > 0), `server: an unanswered count is held as a quote even if the browser sent quoteOnly=false (status ${jh.order && jh.order.status}, dueNow ${jh.quote && jh.quote.dueNow})`);
    const line = jh.order ? JSON.stringify(require('../lib/schedule').rowsForOrder(jh.order)) : '';
    ok(/CHECK PIECE COUNT: NOT ANSWERED: Item 1 customer went past the piece-count notice \(text looks like 15\)/.test(line), 'schedule line says NOT ANSWERED (separate from KEPT AS ONE)');
    const dig = jh.order ? require('../lib/sheets-sync').orderDigest(jh.order) : '';
    ok(/CHECK PIECE COUNT: NOT ANSWERED: Item 1/.test(dig), 'team digest carries the same line');
    const one = { ...base, quoteOnly: true, unverifiedAddress: true, delivery: { ...base.delivery, notes: 'hold test one ' + Date.now() }, multi_item_checks: [{ id: 'g2', piece: 1, pieces: 1, choice: 'one', kind: 'count', n: 15, desc: '15 oil paintings', cap: 99, included: 1 }] };
    const ro = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(one) }); const jo = await ro.json().catch(() => ({}));
    ok(ro.status === 200 && jo.order && /KEPT AS ONE/.test(jo.order.multiItemCheck.text) && jo.order.multiItemCheck.hold === false, 'server: a confirmed single piece is flagged KEPT AS ONE but not held ');
  }
  await page.context().close();

  console.log('\n5. phone layouts (no overflow, tappable buttons)');
  for (const w of [320, 375, 768, 1280]) {
    const c = await mk(w, w < 500 ? 740 : 900); const pg = c.page;
    await pg.fill('#cName', '15 oil paintings for the hallway'); await pg.selectOption('#cKind', { label: 'Wall Decor' }).catch(() => {}); await dims(pg); await pg.waitForTimeout(200);
    const g = await pg.evaluate(() => { const n = document.querySelector('#cMulti .multi-note'); if (!n) return null; const r = n.getBoundingClientRect(); return { right: r.right, vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth, btns: [...n.querySelectorAll('button')].map((b) => { const q = b.getBoundingClientRect(); return [Math.round(q.width), Math.round(q.height)]; }) }; });
    ok(g && g.right <= g.vw + 0.5 && g.sw <= g.vw + 0.5 && g.btns.every(([bw, bh]) => bw >= 44 && bh >= 44), `@${w}px: notice fits, buttons >=44px ${JSON.stringify(g)}`);
    if (SHOTS) { await pg.locator('#customForm').scrollIntoViewIfNeeded(); await pg.screenshot({ path: `${SHOTS}-${w}.png` }); }
    ok(c.errors.length === 0, `@${w}px: no console errors`);
    await pg.context().close();
  }
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
