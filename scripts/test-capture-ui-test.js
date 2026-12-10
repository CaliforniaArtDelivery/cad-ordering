/**
 * Test capture, browser check (Chad t550u, Dec 10 2026): the confirmation pages of a TEST checkout say "TEST – nothing charged"
 * and never "Paid" (main page and Paloma's page), while a really paid order still says "Paid".
 * Renders the real page code in headless Chromium; orders come from a local server (scripts/run-with-local-server.js, mock bridge).
 *   node scripts/run-with-local-server.js scripts/test-capture-ui-test.js
 */
const fs = require('fs'); const path = require('path');
const pw = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3111';
const SHOTS = process.env.SHOTS || '/workspace/cad-test-capture/ui-shots';
fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
(async () => {
  const site = (street, city, zip) => ({ street, city, zip, state: 'CA', contactName: 'Jane Rivera', contactPhone: '310-824-1190', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner' });
  const body = (extra = {}) => ({ service: 'pickup_delivery', contact: { name: 'Jane Rivera', email: 'jane.rivera@gmail.com', phone: '310-824-1190', clientType: 'Collector' }, payer: 'me', notes: 'ui ' + Date.now(),
    pickup: site('2001 Union St', 'San Francisco', '94123'), dropoff: site('3450 Sacramento St', 'San Francisco', '94118'), items: [{ type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 5000, description: 'Oil on canvas' }], ...extra });
  const av = (await post('/api/availability', body())).j; const day = av.days[0].date;
  const c = await post('/api/orders', body({ schedule: { date: day, deliveryDate: day, timePref: 'none', deliveryTimePref: 'none' } }));
  const pay = await post(`/api/orders/${c.j.id}/pay`, { method: 'card', card: '4242424242424242' });
  ok(pay.status === 200 && pay.j.order.status === 'confirmed', 'setup: order created and booked through the local mock checkout', [pay.status, pay.j]);
  const id = c.j.id;
  const browser = await pw.chromium.launch();
  const errs = [];
  async function mainPage(label, mutate, vw) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: 900 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.route(`**/api/orders/${id}`, async (route) => { const r = await route.fetch(); const j = await r.json(); mutate(j.order); await route.fulfill({ response: r, json: j }); });
    await page.goto(BASE); await page.evaluate((i) => sessionStorage.setItem('cad-done', i), id); await page.goto(BASE);
    await page.waitForSelector('.done', { timeout: 15000 });
    const text = (await page.textContent('#app')).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(SHOTS, `main-${label}-${vw}.png`), fullPage: true });
    await ctx.close();
    return text;
  }
  for (const vw of [320, 375, 768, 1280]) {
    const t = await mainPage('test', (o) => { o.payment = { ...o.payment, testOrder: true }; }, vw);
    ok(/TEST – nothing charged/.test(t) && !/Paid \$/.test(t) && /Booking received/.test(t) && !/You’re booked/.test(t), `main page @${vw}: test checkout says TEST – nothing charged (heading "Booking received"), no "Paid $"`, t.slice(0, 500));
    ok(/Our team will contact you to confirm your job/.test(t), `main page @${vw}: tells the client the team will follow up`);
  }
  const real = await mainPage('real', (o) => { o.payment = { ...o.payment, method: 'stripe_card', ref: 'cs_live_x', testOrder: false }; }, 375);
  ok(/Paid \$/.test(real) && /You’re booked/.test(real) && !/TEST – nothing charged/.test(real), 'main page: a really paid order still says "Paid $" and nothing about a test', real.slice(0, 400));

  // Paloma's page: the real booking flow in the browser; the pay answer is rewritten to a flagged test checkout (payment.testOrder) for the test case
  const stepOf = (page) => page.evaluate(() => { const el = [...document.querySelectorAll('[data-step]')].find((x) => !x.hidden); return el ? el.dataset.step : ''; });
  const RUN = Date.now().toString(36);
  async function palToReview(page, n, opts = {}) {
    await page.goto(BASE + '/palomas'); await page.evaluate(() => sessionStorage.clear()); await page.goto(BASE + '/palomas' + (opts.staff ? '?fresh=1#staffTest=' + encodeURIComponent(opts.staff) : ''));
    if (opts.after) await opts.after(page);
    await page.waitForSelector('#placedBy'); await page.selectOption('#placedBy', 'Arnie');
    const next = async () => { await page.click('#nextBtn'); await page.waitForTimeout(300); };
    await page.waitForTimeout(1200);
    for (let i = 0; i < 10 && (await stepOf(page)) !== 'items'; i++) { await next(); await page.waitForTimeout(500); }
    await page.waitForSelector('.pcard'); await page.fill('#search', 'table lamp'); await page.locator('.pcard').first().click(); await page.fill('#search', '');
    await page.locator('.irow [data-f=value]').first().fill('900');
    for (let i = 0; i < 12 && (await stepOf(page)) !== 'review'; i++) {
      const st = await stepOf(page);
      if (st === 'client' && !(await page.inputValue('#dName'))) { await page.fill('#dName', `Pat Uitest${n}`); await page.fill('#dPhone', opts.fake ? '(831) 555-0123' : '831624' + String(1100 + n)); await page.fill('#dEmail', `pat.ui${n}.${RUN}@gmail.com`); }
      if (st === 'client' && opts.fake && !opts.checked) {
        opts.checked = true;
        const soft = page.locator('#dPhoneSoft');
        ok(await soft.isVisible() && /looks like a placeholder/.test(await soft.textContent()), "Paloma's page: a 555 client phone shows the soft 'looks like a placeholder' check");
        await page.click('#nextBtn'); await page.waitForTimeout(500);
        const t0 = ((await page.textContent('#main')) || '').replace(/\s+/g, ' ');
        ok((await stepOf(page)) === 'client' && /looks like a placeholder/.test(t0), "Paloma's page: Next is held on the client step with the soft message until the number is confirmed");
        ok((t0.match(/looks like a placeholder/g) || []).length === 1, `Paloma's page: the "looks like a placeholder" text shows once, not twice (${(t0.match(/looks like a placeholder/g) || []).length})`);
        await page.check('#dPhoneReal'); await page.waitForTimeout(200);
        await page.fill('#dPhone', '(831) 555-0124'); await page.waitForTimeout(200);
        ok(!(await page.isChecked('#dPhoneReal')), "Paloma's page: changing the number clears the confirmation");
        await page.check('#dPhoneReal');
        await page.fill('#dPhone', '(831) 624-1188'); await page.waitForTimeout(200);
        ok(!(await soft.isVisible()), "Paloma's page: a normal number hides the soft check");
        await page.fill('#dPhone', '(831) 555-0123'); await page.check('#dPhoneReal');
      }
      if (st === 'address' && !(await page.inputValue('#dStreet'))) { await page.fill('#dStreet', '100 Ocean Ave'); await page.fill('#dCity', 'Carmel-by-the-Sea'); await page.fill('#dZip', '93921'); await page.fill('#dNotes', 'ui note ' + RUN); }
      if (st === 'access' && await page.locator('#aMode').isVisible()) { await page.selectOption('#aMode', 'ground').catch(() => {}); }
      if (st === 'dates') { await page.waitForSelector('[data-col=del] [data-de]', { timeout: 30000 }); await page.waitForTimeout(1500); }
      await next();
    }
    for (let i = 0; i < 20 && (await stepOf(page)) !== 'review'; i++) { await page.waitForTimeout(1000); if ((await stepOf(page)) !== 'review') await next(); }
    ok((await stepOf(page)) === 'review', `Paloma's flow reached the review/payment step (${n})`);
    await page.waitForFunction(() => { const b = document.querySelector('#place'); return b && !b.disabled && /Pay|Book test/.test(b.textContent); }, null, { timeout: 20000 });
  }
  let pn = 0;
  for (const [vw, vh] of [[320, 700], [375, 800], [768, 900], [1280, 900]]) {
    for (const testOrder of [true, false]) {
      const ctx = await browser.newContext({ viewport: { width: vw, height: vh } });
      const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
      if (testOrder) await page.route('**/api/orders/*/pay', async (route) => { const r = await route.fetch(); const j = await r.json(); if (j.order) j.order.payment = { ...j.order.payment, testOrder: true }; await route.fulfill({ response: r, json: j }); });
      await palToReview(page, ++pn);
      await page.click('#place');
      await page.waitForSelector('.done', { timeout: 30000 });
      const t = ((await page.textContent('#main')) || '').replace(/\s+/g, ' ');
      await page.screenshot({ path: path.join(SHOTS, `palomas-${testOrder ? 'test' : 'real'}-${vw}.png`), fullPage: true });
      if (testOrder) ok(/TEST – nothing charged/.test(t) && /Test booking, nothing charged/.test(t) && !/Delivery locked in/.test(t) && !/Paid \$/.test(t) && !/ paid, and we have it/.test(t), `Paloma's page @${vw}: test checkout says TEST – nothing charged (heading and Paid line), not "Paid"`, t.slice(0, 700));
      else ok(/Delivery locked in/.test(t) && /Paid \$/.test(t) && !/TEST – nothing charged/.test(t), `Paloma's page @${vw}: an ordinary paid order still says "Delivery locked in" and "Paid $"`, t.slice(0, 700));
      await ctx.close();
    }
  }
  // Soft phone check: a fake-looking payer phone is held with a soft message until "This is my real number"; the order then goes to the real checkout.
  {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    let sent = null;
    await page.route('**/api/palomas/orders', async (route) => { try { sent = JSON.parse(route.request().postData() || '{}'); } catch (_) {} await route.continue(); });
    await palToReview(page, ++pn, { fake: true });
    await page.click('#place');
    await page.waitForSelector('.done', { timeout: 30000 });
    const t = ((await page.textContent('#main')) || '').replace(/\s+/g, ' ');
    ok(sent && sent.delivery && sent.delivery.phoneConfirmed === true && /Delivery locked in/.test(t) && !/TEST – nothing charged/.test(t), "Paloma's page: the confirmed 555 phone goes through to the real checkout (phoneConfirmed sent, not a test booking)", [sent && sent.delivery, t.slice(0, 300)]);
    await ctx.close();
  }
  // Staff test link (Dot's N10 review): <page>#staffTest=<token> (fragment, never sent to the server in a URL). The server checks it
  // (POST /api/staff-test/check). Valid: "Staff test link – nothing will be charged" + "Book test (nothing charged)". Wrong / expired:
  // a full-page block "Test link invalid or expired. No order was placed." with only "Start a real booking instead". An old ?staffTest= link
  // is never checked or accepted: it shows the same block. Run with STAFF_TEST_TOKEN set (see UITOK).
  const UITOK = process.env.STAFF_TEST_TOKEN || ''; // npm run test:capture-ui sets it
  ok(UITOK.length >= 24, 'UI test runs with STAFF_TEST_TOKEN set on the local server (24+ chars)');
  const bannerState = (page) => page.evaluate(() => { const b = document.querySelector('[data-staff-test-banner]'); return b ? { state: b.dataset.state, text: b.textContent.replace(/\s+/g, ' ').trim(), fixed: getComputedStyle(b).position === 'fixed' } : null; });
  for (const pth of ['/', '/palomas']) {
    const nm = pth === '/' ? 'main' : "Paloma's";
    {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
      const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
      const urls = [], checks = [];
      page.on('request', (r) => { urls.push(r.url()); if (/\/api\/staff-test\/check/.test(r.url())) checks.push({ method: r.method(), body: r.postData() || '' }); });
      await page.goto(BASE + pth + '#staffTest=' + encodeURIComponent(UITOK));
      await page.waitForFunction(() => { const b = document.querySelector('[data-staff-test-banner]'); return b && b.dataset.state !== 'checking'; }, null, { timeout: 8000 });
      const b = await bannerState(page);
      const loc = await page.evaluate(() => ({ href: location.href, kept: sessionStorage.getItem('cad-staff-test') }));
      ok(b && b.state === 'valid' && b.text === 'Staff test link – nothing will be charged' && !b.fixed, `${nm} page, valid #staffTest link: strip says "Staff test link – nothing will be charged" (top strip, covers nothing)`, b);
      ok(!/staffTest|#/.test(loc.href) && loc.kept === UITOK, `${nm} page: the fragment is cleared from the address bar and the token kept for this tab only`, loc);
      ok(!urls.some((u) => u.includes(UITOK)) && checks.length === 1 && checks[0].method === 'POST' && JSON.parse(checks[0].body).token === UITOK, `${nm} page: the token never appears in any request URL; it is sent once, in the POST body of /api/staff-test/check`, [urls.filter((u) => u.includes(UITOK)), checks.length]);
      if (pth === '/') ok(await page.evaluate(() => withStaffTest({ a: 1 }).staffTestToken) === UITOK, 'main page: a valid link sends the token with the order');
      await ctx.close();
    }
    {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
      const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
      await page.goto(BASE + pth + '#staffTest=wrong-token-0123456789abcdefgh');
      await page.waitForFunction(() => { const b = document.querySelector('[data-staff-test-banner]'); return b && b.dataset.state === 'invalid'; }, null, { timeout: 8000 });
      const b = await bannerState(page);
      const cover = await page.evaluate(() => { const b = document.querySelector('[data-staff-test-banner]'); const pts = [[20, 20], [187, 400], [187, 770], [360, 790]]; return pts.every(([x, y]) => b.contains(document.elementFromPoint(x, y))); });
      ok(b && /^Test link invalid or expired\. No order was placed\./.test(b.text) && b.fixed && cover, `${nm} page, wrong link: full-page block "Test link invalid or expired. No order was placed." covers every button (no booking or Pay)`, b);
      ok(await page.evaluate(() => sessionStorage.getItem('cad-staff-test-invalid') === '1'), `${nm} page: the blocked state is kept for this tab`);
      await page.reload(); await page.waitForTimeout(600);
      const b2 = await bannerState(page);
      ok(b2 && b2.state === 'invalid', `${nm} page: reloading the blocked tab stays blocked`, b2);
      await Promise.all([page.waitForNavigation(), page.click('[data-staff-real]')]);
      await page.waitForTimeout(600);
      const after = await page.evaluate(() => ({ href: location.href, banner: !!document.querySelector('[data-staff-test-banner]'), tok: sessionStorage.getItem('cad-staff-test'), blk: sessionStorage.getItem('cad-staff-test-invalid'), sent: typeof withStaffTest === 'function' ? withStaffTest({ a: 1 }) : { a: 1 } }));
      ok((after.href === BASE + pth || after.href === BASE + pth + '/') && !after.banner && !after.tok && !after.blk && after.sent.staffTestToken === undefined, `${nm} page: "Start a real booking instead" reloads the plain page with no token and no block`, after);
      await ctx.close();
    }
    {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
      const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
      const checks = []; page.on('request', (r) => { if (/\/api\/staff-test\/check/.test(r.url())) checks.push(r.url()); });
      await page.goto(BASE + pth + '?staffTest=' + encodeURIComponent(UITOK)); await page.waitForTimeout(800);
      const b = await bannerState(page);
      const st = await page.evaluate(() => ({ href: location.href, tok: sessionStorage.getItem('cad-staff-test') }));
      ok(b && b.state === 'invalid' && checks.length === 0 && !st.tok && !/staffTest/.test(st.href), `${nm} page: an old ?staffTest= link (even with the RIGHT token) never validates: it is not checked or kept, and shows the invalid block`, [b, checks.length, st]);
      await ctx.close();
    }
  }
  {
    // Paloma's: the real flow from a valid staff link: the button reads "Book test (nothing charged)" and the order carries the token.
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    let sent = null, resp = null;
    await page.route('**/api/palomas/orders', async (route) => { try { sent = JSON.parse(route.request().postData() || '{}'); } catch (_) {} const r = await route.fetch(); try { resp = await r.json(); } catch (_) {} await route.fulfill({ response: r }); });
    await palToReview(page, ++pn, { staff: UITOK });
    await page.waitForFunction(() => /Book test \(nothing charged\)/.test((document.querySelector('#place') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    const label = ((await page.textContent('#place')) || '').trim();
    ok(label === 'Book test (nothing charged)', `Paloma's page, valid staff link: the Pay button reads "Book test (nothing charged)" (${label})`);
    await page.click('#place');
    await page.waitForSelector('.done', { timeout: 30000 });
    ok(sent && sent.staffTestToken === UITOK && resp && resp.order && resp.order.staffTest === true && resp.order.qa === true, "Paloma's page: the order carries the token and the server marks it a staff test", [sent && !!sent.staffTestToken, resp && resp.order && [resp.order.staffTest, resp.order.qa]]);
    await ctx.close();
  }
  {
    // Paloma's: a wrong link blocks the page; even a direct order call from that tab state is refused by the server.
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + '/palomas#staffTest=expired-token-0123456789abcdef');
    await page.waitForFunction(() => { const b = document.querySelector('[data-staff-test-banner]'); return b && b.dataset.state === 'invalid'; }, null, { timeout: 8000 });
    const r = await page.evaluate(async () => { const x = await fetch('/api/palomas/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffTestToken: '' }) }); return { status: x.status, j: await x.json() }; });
    ok(r.status === 403 && r.j.staffTestInvalid === true && !r.j.id, "Paloma's page: from a blocked tab the server refuses the order (403, no order)", r);
    await ctx.close();
  }

  // QA B1: a staff link pasted into a tab ALREADY on the page (same-document fragment change) and mangled staff fragments must never
  // become a silent real session: the page is re-parsed (reload on hashchange / pageshow) and any "#staff…" fragment that is not exactly
  // #staffTest=<non-empty, decodable> blocks. Every case of the QA's edge2.js plus the mangled list.
  const stateOf = (page) => page.evaluate(() => { const b = document.querySelector('[data-staff-test-banner]'); return { banner: b ? b.dataset.state : 'none', url: location.pathname + location.search + location.hash, appInert: !!(document.querySelector('#app, main, .wrap') || {}).inert }; });
  const settle = (page) => page.waitForFunction(() => { const b = document.querySelector('[data-staff-test-banner]'); return b && b.dataset.state !== 'checking'; }, null, { timeout: 8000 }).catch(() => {});
  for (const [open, link, want] of [
    ['/palomas/', '/palomas/#staffTest=' + encodeURIComponent(UITOK), 'valid'], ['/palomas', '/palomas#staffTest=' + encodeURIComponent(UITOK), 'valid'],
    ['/', '/#staffTest=' + encodeURIComponent(UITOK), 'valid'], ['/?x=1', '/#staffTest=' + encodeURIComponent(UITOK), 'valid'],
    ['/', '/#staffTest=wrong-token-0123456789abcdefgh', 'invalid'], ['/palomas/', '/palomas/#staffTest=wrong-token-0123456789abcdefgh', 'invalid'],
    ['/', '/#staffTest=', 'invalid'], ['/palomas/', '/palomas/#stafftest=' + encodeURIComponent(UITOK), 'invalid'],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + open); await page.waitForTimeout(700);
    await page.goto(BASE + link); await page.waitForTimeout(400); await settle(page);
    const st = await stateOf(page);
    ok(st.banner === want && !/#/.test(st.url) && !st.url.includes(UITOK), `B1: tab already on ${open}, then ${link.replace(UITOK, '<valid>').slice(0, 40)} pasted => ${want} (fragment cleared)`, st);
    await ctx.close();
  }
  for (const pth of ['/', '/palomas/']) {
    for (const frag of ['#staffTest=', '#staffTest', '#stafftest=' + encodeURIComponent(UITOK), '#STAFFTEST=' + encodeURIComponent(UITOK), '#staffTest=%E0%A4%A', '#staffTest=%20%20', '#Staff-test=' + encodeURIComponent(UITOK),
      /* N20 */ '#%73taffTest=' + encodeURIComponent(UITOK), '#%20staffTest=' + encodeURIComponent(UITOK), '#/staffTest=' + encodeURIComponent(UITOK), '#!staffTest=' + encodeURIComponent(UITOK), '#?staffTest=' + encodeURIComponent(UITOK), '#&staffTest=' + encodeURIComponent(UITOK), '?stafftest=' + encodeURIComponent(UITOK), '?x=1&Staff_Test=' + encodeURIComponent(UITOK)]) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
      const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
      const checks = []; page.on('request', (r) => { if (/staff-test\/check/.test(r.url())) checks.push(r.postData()); });
      await page.goto(BASE + pth + frag); await page.waitForTimeout(700);
      const st = await stateOf(page);
      ok(st.banner === 'invalid' && !/#/.test(st.url) && !/staff/i.test(st.url) && !st.url.includes(UITOK) && checks.length === 0, `B1: mangled staff fragment ${pth}${frag.replace(encodeURIComponent(UITOK), '<valid>')} => invalid block, fragment cleared, nothing sent`, [st, checks.length]);
      await ctx.close();
    }
  }
  for (const pth of ['/', '/palomas/']) for (const frag of ['#top', '#reviews', '#staff', '#Staffing-info', '#staffing']) {
    // N21: a fragment that does not mention "staff test" is left alone (normal shopper, no block, no check call), fresh or pasted.
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    const checks = []; page.on('request', (r) => { if (/staff-test\/check/.test(r.url())) checks.push(1); });
    await page.goto(BASE + pth + frag); await page.waitForTimeout(600);
    const st1 = await stateOf(page);
    await page.goto(BASE + pth + '#x'); await page.goto(BASE + pth + frag); await page.waitForTimeout(600);
    const st2 = await stateOf(page);
    ok(st1.banner === 'none' && st2.banner === 'none' && checks.length === 0, `N21 ${pth}${frag}: normal page, no block, no check call (fresh and pasted)`, [st1, st2]);
    await ctx.close();
  }
  // B2: sessionStorage unusable (getter throws = blocked site data; setItem throws = full quota / some in-app browsers). A staff link must
  // never become a silent real session: it fails closed (block from memory, URL cleared), any order carries staffTestToken '' => 403.
  // A plain shopper in such a browser still gets a working page.
  for (const mode of ['getter', 'setItem']) {
    const init = mode === 'getter' ? () => { Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); } : () => { Storage.prototype.setItem = function () { throw new DOMException('quota', 'QuotaExceededError'); }; };
    for (const [pth, frag] of [['/', '#staffTest=' + encodeURIComponent(UITOK)], ['/palomas/', '#staffTest=' + encodeURIComponent(UITOK)], ['/', '#staffTest=wrong-token-0123456789abcdefgh'], ['/', '?staffTest=' + encodeURIComponent(UITOK)], ['/palomas/', '?stafftest=x']]) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } }); await ctx.addInitScript(init);
      const page = await ctx.newPage(); const perr = []; page.on('pageerror', (e) => perr.push(e.message));
      await page.goto(BASE + pth + frag); await page.waitForTimeout(1200);
      const st = await stateOf(page);
      const order = await page.evaluate(async (p) => { const body = typeof withStaffTest === 'function' ? withStaffTest({ contact: { name: 'x' } }) : null; const url = p === '/' ? '/api/orders' : '/api/palomas/orders'; const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || { staffTestToken: '' }) }); return { field: body ? Object.prototype.hasOwnProperty.call(body, 'staffTestToken') && body.staffTestToken === '' : 'n/a (Paloma\'s scope)', status: r.status }; }, pth);
      ok(st.banner === 'invalid' && !/#|staff/i.test(st.url) && (order.field === true || order.field === "n/a (Paloma's scope)") && order.status === 403 && perr.length === 0, `B2 storage ${mode} throws, ${pth}${frag.replace(encodeURIComponent(UITOK), '<valid>')}: block, URL cleared, order carries staffTestToken '' => 403`, [st, order, perr]);
      await ctx.close();
    }
    for (const pth of ['/', '/palomas/']) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } }); await ctx.addInitScript(init);
      const page = await ctx.newPage(); const perr = []; page.on('pageerror', (e) => perr.push(e.message));
      await page.goto(BASE + pth); await page.waitForTimeout(1200);
      const st = await stateOf(page);
      let moved = true;
      if (pth === '/') { await page.click('[data-service="pickup_delivery"]').catch(() => { moved = false; }); await page.waitForTimeout(300); await page.click('#nextBtn').catch(() => { moved = false; }); await page.waitForTimeout(500); moved = moved && await page.evaluate(() => sub !== 'service'); }
      else { moved = await page.evaluate(() => !!document.querySelector('#placedBy')); }
      ok(st.banner === 'none' && perr.length === 0 && moved, `B2 storage ${mode} throws, plain ${pth}: no block, no page error, the wizard works`, [st, perr, moved]);
      await ctx.close();
    }
  }
  for (const pth of ['/', '/palomas/']) {
    // N14: the block is modal: focus starts on its button and Tab never reaches the page behind it (the rest is inert).
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + pth + '#staffTest=wrong-token-0123456789abcdefgh'); await settle(page); await page.waitForTimeout(300);
    const inside = [];
    for (let i = 0; i < 8; i++) { inside.push(await page.evaluate(() => { const b = document.querySelector('[data-staff-test-banner]'); const a = document.activeElement; return !a || a === document.body || b.contains(a); })); await page.keyboard.press('Tab'); }
    const inertAll = await page.evaluate(() => [...document.body.children].filter((c) => !c.hasAttribute('data-staff-test-banner') && c.tagName !== 'SCRIPT').every((c) => c.inert));
    const first = await page.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-staff-real'));
    ok(inside.every(Boolean) && inertAll && first, `N14 ${pth}: focus starts on "Start a real booking instead", Tab never leaves the block, everything behind it is inert`, [inside, inertAll, first]);
    await ctx.close();
  }
  {
    // N13: Paloma's with the block removed by hand (DevTools): "Pay & lock in delivery" shows the block message and puts the block back; no order call.
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    let posts = 0; page.on('request', (r) => { if (/\/api\/palomas\/orders/.test(r.url()) && r.method() === 'POST') posts++; });
    await palToReview(page, ++pn, { staff: 'wrong-token-0123456789abcdefgh', after: async (pg) => {
      await pg.waitForFunction(() => { const b = document.querySelector('[data-staff-test-banner]'); return b && b.dataset.state === 'invalid'; }, null, { timeout: 8000 });
      await pg.evaluate(() => document.querySelector('[data-staff-test-banner]').remove()); await pg.waitForTimeout(100);
      await pg.evaluate(() => { for (const c of document.body.children) { c.inert = false; c.removeAttribute('aria-hidden'); } });
    } });
    await page.evaluate(() => { for (const c of document.body.children) { c.inert = false; c.removeAttribute('aria-hidden'); } });
    await page.click('#place'); await page.waitForTimeout(800);
    const t = ((await page.textContent('#sumBody')) || '').replace(/\s+/g, ' ');
    const back = await page.evaluate(() => { const b = document.querySelector('[data-staff-test-banner]'); return b && b.dataset.state === 'invalid'; });
    ok(/Test link invalid or expired\. No order was placed\./.test(t) && back && posts === 0, "N13 Paloma's: with the block removed by hand, the Pay button shows the block message and the block returns; no order call", [back, posts, t.slice(0, 120)]);
    await ctx.close();
  }
  ok(/STAFF\.valid \? \['Book test \(nothing charged\)', 'Book test'\]/.test(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8')), 'main page: with a valid staff link the Pay button reads "Book test (nothing charged)" (same label rule as Paloma\'s)');
  // Main page: the same soft check on the "Let's start with you" step, and Needs verification wording.
  {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 900 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE); await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); }); await page.goto(BASE);
    await page.waitForSelector('#app');
    await page.evaluate(() => { step = 1; render(); }); // the "Where" step, which holds the 'Let\u2019s start with you' card
    const r = await page.evaluate(() => {
      const out = {};
      S.contact = { name: 'Chad Chapman', email: 'chad.real@gmail.com', phone: '(415) 555-0199', clientType: 'Collector' };
      const gap = () => missingFields('Where').filter((g) => /Please check your mobile number/.test(JSON.stringify(g)) && !/placeholder/.test(JSON.stringify(g)));
      out.heldWhenFake = gap().length === 1;
      S.contact.phoneConfirmed = true; out.clearedWhenConfirmed = gap().length === 0;
      S.contact.phone = '(408) 221-4296'; S.contact.phoneConfirmed = false; out.realPhoneNeverAsked = gap().length === 0;
      out.hasWidget = !!document.querySelector('[data-phonesoft]');
      return out;
    }).catch((e) => ({ err: String(e) }));
    ok(r.heldWhenFake && r.clearedWhenConfirmed && r.realPhoneNeverAsked, 'main page: a 555 payer phone is held with the soft placeholder message; "This is my real number" clears it; a real number is never asked', r);
    ok(r.hasWidget === true, 'main page: the inline "This is my real number" control is on the page (hidden until the number looks fake)', r);
    // typing a fake number in the real field shows the control; the checkbox stores phoneConfirmed
    await page.evaluate(() => { const el = document.querySelector('[id="f-contact.phone"]'); el.value = '4155550199'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    const shown = await page.evaluate(() => { const w = document.querySelector('[data-phonesoft]'); return w && !w.hidden; });
    ok(shown === true, 'main page: typing a placeholder-looking number reveals the soft check');
    await page.evaluate(() => { const cb = document.querySelector('[data-phonesoft] input[type=checkbox]'); cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); cb.dispatchEvent(new Event('input', { bubbles: true })); });
    const conf = await page.evaluate(() => S.contact.phoneConfirmed === true);
    ok(conf, 'main page: ticking "This is my real number" records phoneConfirmed on the order data');
    await page.evaluate(() => { const el = document.querySelector('[id="f-contact.phone"]'); el.value = '4155550123'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    ok(await page.evaluate(() => S.contact.phoneConfirmed === false), 'main page: changing the number clears the confirmation');
    await page.screenshot({ path: path.join(SHOTS, 'main-phone-soft-375.png'), fullPage: false });
    await ctx.close();
  }
  for (const vw of [320, 375, 768, 1280]) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: 900 } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
    await page.route('**/api/config', async (route) => { const r = await route.fetch(); const j = await r.json(); j.livemode = true; await route.fulfill({ response: r, json: j }); });
    await page.route(`**/api/orders/${id}`, async (route) => { const r = await route.fetch(); const j = await r.json(); j.order.payment = { ...j.order.payment, method: 'mock_card', status: 'paid', testOrder: false }; await route.fulfill({ response: r, json: j }); });
    await page.goto(BASE); await page.evaluate((i) => sessionStorage.setItem('cad-done', i), id); await page.goto(BASE);
    await page.waitForSelector('.done', { timeout: 15000 });
    const t = (await page.textContent('#app')).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(SHOTS, `main-needsverify-${vw}.png`), fullPage: true });
    ok(/Needs verification – nothing charged/.test(t) && !/Paid \$/.test(t) && !/You’re booked/.test(t) && /Booking received/.test(t), `main page @${vw}: live site + unverified paid-looking order says "Needs verification – nothing charged", never "Paid $"`, t.slice(0, 500));
    await ctx.close();
  }
  ok(errs.length === 0, 'no JavaScript errors in the browser', errs);
  await browser.close();
  if (fail) { console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
  console.log(`\n${pass} passed, 0 failed`);
})().catch((e) => { console.error('crashed', e); process.exit(1); });
