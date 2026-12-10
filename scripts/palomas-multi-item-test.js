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
  ok(!(await notice(page)) && (await page.inputValue('#cName')) === '', 'form cleared and notice gone after Add');
  const payloadOf = (pg) => pg.evaluate(() => window.__lastPayload || null);

  console.log('\n3. Make this N pieces');
  await page.fill('#cName', '3 copper benches'); await dims(page); await page.waitForTimeout(150);
  await page.click('[data-multisplit]'); await page.waitForTimeout(400);
  it = await items(page); const last = it[it.length - 1];
  ok(last.name === 'copper benches' && last.qty === '3', `adds one entry "copper benches" with Qty 3 (got ${JSON.stringify(last)})`);
  ok(!(await notice(page)), 'notice cleared after Make this 3 pieces');
  await page.fill('#cName', 'two mirrors and a sculpture'); await dims(page); await page.waitForTimeout(150);
  t = await notice(page); ok(/may be 3 pieces/.test(t), 'mixed list "two mirrors and a sculpture": notice says 3 (same detector as the main flow): ' + t);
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
  t = await notice(page); ok(/may be 150 pieces/.test(t) && /add 99 now; for more than 99 pieces our team will confirm the rest/.test(t) && /Make this 99 pieces/.test(t), 'count above the Qty limit says so plainly: ' + t);
  await page.click('[data-multisplit]'); await page.waitForTimeout(400);
  it = await items(page); ok(it[it.length - 1].name === 'brass lamps' && it[it.length - 1].qty === '99', 'Make this 99 pieces adds Qty 99 (name loses the leading 150)');
  const capBodies = []; await page.route('**/api/palomas/quote', async (r) => { capBodies.push(JSON.parse(r.request().postData() || '{}')); await r.continue(); });
  await page.locator('#items [data-f="value"]').last().fill('300'); await page.waitForTimeout(1500);
  const cb = capBodies[capBodies.length - 1];
  ok(cb && cb.multi_item_dismissed === true && /customer asked for 150 pieces, Qty 99 added \(limit 99\); description suggests 150: '150 brass lamps'/.test(cb.multi_item_text || ''), 'capped split sends the team flag with the original number: ' + (cb && cb.multi_item_text));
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
  ok(lastBody && lastBody.multi_item_dismissed === true && /Item 1: customer kept as 1 piece; description suggests 3: '3 copper benches'/.test(lastBody.multi_item_text || ''), 'payload carries the flag + reworded text: ' + JSON.stringify(lastBody && [lastBody.multi_item_dismissed, lastBody.multi_item_text]));
  ok(lastBody && lastBody.items.every((i) => !('multiCheck' in i)), 'items sent to the server carry no extra fields');
  const body = { ...lastBody, delivery: { name: 'Pat Client', phone: '(831) 555-0123', email: 'pat@example.com', street: '100 Ocean Ave', city: 'Carmel-by-the-Sea', state: 'CA', zip: '93921', notes: 'multi-item test ' + Date.now() }, quoteOnly: true, unverifiedAddress: true, placedBy: { name: 'Arnie' }, access: { mode: 'ground' } };
  const r = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({}));
  const ord = j.order || null;
  ok(r.status === 200 && ord && ord.multiItemCheck && ord.multiItemCheck.dismissed === true, `server stores multiItemCheck on the Paloma's order (status ${r.status} ${JSON.stringify(ord && ord.multiItemCheck)} ${ord ? '' : JSON.stringify(j).slice(0, 200)})`);
  if (ord) {
    const rows = require('../lib/schedule').rowsForOrder(ord); const txt = JSON.stringify(rows);
    ok(/CHECK PIECE COUNT: Item 1: customer kept as 1 piece; description suggests 3: '3 copper benches'/.test(txt), 'SCHEDULE row notes carry the CHECK PIECE COUNT flag');
    ok(/CHECK PIECE COUNT/.test(require('../lib/sheets-sync').orderDigest(ord)), 'team digest carries it too');
  }
  const body2 = { ...body, items: body.items.map((i) => ({ ...i })), delivery: { ...body.delivery, notes: 'multi-item test no flag ' + Date.now() } }; delete body2.multi_item_dismissed; delete body2.multi_item_text;
  const r2 = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body2) }); const j2 = await r2.json().catch(() => ({}));
  ok(r2.status === 200 && j2.order && !j2.order.multiItemCheck && !/CHECK PIECE COUNT/.test(JSON.stringify(require('../lib/schedule').rowsForOrder(j2.order))), 'an order without the dismissal has no flag (no false CHECK PIECE COUNT)');
  const r3 = await fetch(BASE + '/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body2, delivery: { ...body.delivery, notes: 'x' + Date.now() }, multi_item_dismissed: 'yes', multi_item_text: 'x' }) }); const j3 = await r3.json().catch(() => ({}));
  ok(r3.status === 200 && j3.order && !j3.order.multiItemCheck, 'only a boolean true sets the flag');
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
