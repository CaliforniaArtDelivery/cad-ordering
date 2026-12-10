/* Paloma's pay-later backup, in the browser (desktop + iPhone width): hidden without the staff code, Pay now stays the big default,
 * quiet link expands to the exact copy, method glow blue -> red -> green, collapse clears, booking lands on the "Booked." screen.
 *   node scripts/run-with-local-server.js scripts/palomas-paylater-ui.js      (screenshots: screenshots/paylater-*.png) */
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:3111';
const OUT = process.env.SHOTS || path.join(__dirname, '..', 'screenshots'); require('fs').mkdirSync(OUT, { recursive: true });
const CODE = process.env.PAL_CODE || 'Palomas';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗ FAIL:', m); } };
const stepOf = (page) => page.evaluate(() => { const el = [...document.querySelectorAll('[data-step]')].find((x) => !x.hidden); return el ? el.dataset.step : ''; });
const RUN = Date.now().toString(36);
const WHY = "Paying now secures your client's delivery. If they truly can't, we'll book it now and our team will contact the client to finalize the booking.";
async function toReview(page, n) {
  await page.goto(BASE + '/palomas'); await page.evaluate(() => sessionStorage.clear()); await page.goto(BASE + '/palomas');
  await page.waitForSelector('#placedBy');
  await page.selectOption('#placedBy', 'Arnie');
  const next = async () => { await page.click('#nextBtn'); await page.waitForTimeout(300); };
  await page.waitForTimeout(1200);
  for (let i = 0; i < 10 && (await stepOf(page)) !== 'items'; i++) { await next(); await page.waitForTimeout(500); }
  await page.waitForSelector('.pcard'); await page.fill('#search', 'table lamp'); await page.locator('.pcard').first().click(); await page.fill('#search', '');
  await page.locator('.irow [data-f=value]').first().fill('900');
  for (let i = 0; i < 12 && (await stepOf(page)) !== 'review'; i++) {
    const st = await stepOf(page);
    if (st === 'client' && !(await page.inputValue('#dName'))) { await page.fill('#dName', `Pat Uitest${n}`); await page.fill('#dPhone', '831624' + String(1100 + n)); await page.fill('#dEmail', process.env.CLIENT_EMAIL || `pat.ui${n}.${RUN}@example.com`); }
    if (st === 'address' && !(await page.inputValue('#dStreet'))) { await page.fill('#dStreet', '100 Ocean Ave'); await page.fill('#dCity', 'Carmel-by-the-Sea'); await page.fill('#dZip', '93921'); await page.fill('#dNotes', 'QA not a real job ' + RUN); }
    if (st === 'access' && await page.locator('#aMode').isVisible()) { await page.selectOption('#aMode', 'ground').catch(() => {}); }
    if (st === 'dates') { await page.waitForSelector('[data-col=del] [data-de]', { timeout: 30000 }); await page.waitForTimeout(1500); }
    await next();
  }
  for (let i = 0; i < 20 && (await stepOf(page)) !== 'review'; i++) { await page.waitForTimeout(1000); if ((await stepOf(page)) !== 'review') await next(); }
  ok((await stepOf(page)) === 'review', `reached the review/payment step (${n})`);
  await page.waitForFunction(() => { const b = document.querySelector('#place'); return b && !b.disabled && /Pay/.test(b.textContent); }, null, { timeout: 20000 });
}
async function unlock(page) {
  await page.fill('#staffCode', CODE); await page.click('#staffApply'); await page.waitForSelector('#staffBox');
  await page.waitForFunction(() => { const b = document.querySelector('#place'); return b && !b.disabled && /Pay/.test(b.textContent); }, null, { timeout: 20000 });
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  let n = 0;
  for (const [name, vp, mobile] of [['iphone', { width: 390, height: 844 }, true], ['desktop', { width: 1280, height: 900 }, false]]) {
    console.log(`\n== ${name} ==`);
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile });
    const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await toReview(page, ++n);
    ok(!/Email them a payment link/.test(await page.locator('#sumBody').innerText()) && (await page.locator('#sendLink').count()) === 0, 'the old standalone "Client can\'t pay now? Email them a payment link." line is gone');
    ok(await page.locator('#payLaterToggle').isVisible() && (await page.locator('#payLaterPanel').count()) === 0, 'without the code: one quiet "Client can\'t pay today?" link, collapsed');
    await page.click('#payLaterToggle'); await page.waitForSelector('#payLaterPanel');
    ok((await page.locator('#sendLink').innerText()).trim() === 'Email the client a secure payment link instead' && (await page.locator('#payLaterBtn, input[name=payLaterMethod]').count()) === 0 && !/pays later|Paying now secures/i.test(await page.locator('#payLaterPanel').innerText()), 'without the code the panel holds only the payment-link option (no pay-later radios or button)');
    await page.click('#payLaterToggle');
    const payNowBefore = await page.locator('#place').innerText();
    await unlock(page);
    ok(await page.locator('#payLaterToggle').isVisible() && (await page.locator('#payLaterToggle').innerText()).trim() === "Client can't pay today?", 'after the code: a quiet link "Client can\'t pay today?"');
    ok((await page.locator('#payLaterPanel').count()) === 0 && await page.locator('#payLaterToggle').getAttribute('aria-expanded') === 'false', 'collapsed by default');
    ok((await page.locator('#place').innerText()) === payNowBefore && /Pay & lock in delivery/.test(payNowBefore), 'Pay now button unchanged ("Pay & lock in delivery")');
    const g = await page.evaluate(() => { const r = (s) => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { y: b.y + scrollY, h: b.height, w: b.width, fs: parseFloat(cs.fontSize), bg: cs.backgroundColor }; }; return { pay: r('#place'), link: r('#payLaterToggle') }; });
    ok(g.pay.y < g.link.y && g.pay.h > g.link.h * 1.4 && g.pay.w > g.link.w * 1.5 && g.pay.fs > g.link.fs && g.link.bg === 'rgba(0, 0, 0, 0)', `Pay now is dominant: above, taller (${g.pay.h} vs ${g.link.h}px), bigger text (${g.pay.fs} vs ${g.link.fs}px); the link has no fill`);
    await page.click('#payLaterToggle');
    await page.waitForSelector('#payLaterPanel');
    const panel = (await page.locator('#payLaterPanel').innerText()).replace(/\s+/g, ' ');
    ok(panel.includes(WHY), 'panel copy: "' + WHY + '"');
    ok(panel.includes('Select how the client prefers to pay:') && /Card/.test(panel) && /Cash/.test(panel) && /Check/.test(panel), 'Select how the client prefers to pay: Card / Cash / Check');
    ok((await page.locator('#payLaterBtn').innerText()).trim() === 'Book now, client pays later' && panel.includes('Our team will call the client to arrange payment.'), 'secondary button "Book now, client pays later" + helper "Our team will call the client to arrange payment."');
    ok(!/\bCAD\b|!/.test(panel), 'no "CAD" acronym and no exclamation marks in the staff panel');
    ok((await page.locator('input[name=payLaterMethod]:checked').count()) === 0 && await page.locator('.pl-methods').evaluate((e) => e.classList.contains('req-glow')), 'no method preselected; the choice glows blue');
    const gb = await page.evaluate(() => { const a = document.querySelector('#place').getBoundingClientRect(), b = document.querySelector('#payLaterBtn').getBoundingClientRect(); return { a: a.height * a.width, b: b.height * b.width, abg: getComputedStyle(document.querySelector('#place')).backgroundColor, bbg: getComputedStyle(document.querySelector('#payLaterBtn')).backgroundColor }; });
    const order = await page.evaluate(() => ['.pl-why', '#sendLink', '.pl-methods', '#payLaterBtn'].map((q) => document.querySelector(q).getBoundingClientRect().top));
    ok(order.every((y, i) => i === 0 || y > order[i - 1]), 'with the code, panel order: explanation, payment-link option, method choice, Book now button');
    const sl = await page.evaluate(() => { const e = document.querySelector('#sendLink'), c = getComputedStyle(e); return { bg: c.backgroundColor, td: c.textDecorationLine, fs: parseFloat(c.fontSize) }; });
    ok(sl.bg === 'rgba(0, 0, 0, 0)' && sl.td === 'underline' && sl.fs < 16, 'the payment-link option is a low-emphasis underlined text link');
    ok(gb.a > gb.b * 1.8 && gb.abg !== gb.bbg, `the pay-later button is clearly secondary (area ${Math.round(gb.b)} vs Pay now ${Math.round(gb.a)}, different color)`);
    await page.locator('#payLaterPanel').scrollIntoViewIfNeeded();
    await page.click('#payLaterBtn');
    await page.waitForSelector('.pl-methods.bad');
    ok((await page.locator('.pl-err').innerText()).includes('Select how the client prefers to pay.') && (await page.locator('.done').count()) === 0, 'booking without a method: red, nothing sent');
    await page.locator('label.pl-opt:has(input[value=cash])').click();
    ok(await page.locator('.pl-methods').evaluate((e) => e.classList.contains('need-ok')) && await page.locator('input[value=cash]').isChecked(), 'choosing Cash turns it green');
    await page.click('#payLaterToggle');
    ok((await page.locator('#payLaterPanel').count()) === 0, 'collapsing hides the panel');
    await page.click('#payLaterToggle');
    ok((await page.locator('input[name=payLaterMethod]:checked').count()) === 0, 'collapsing cleared the choice');
    if (name === 'iphone') {
      // Mobile-width screenshot of the whole pay section with the panel open: Pay now stays the dominant action.
      await page.evaluate(() => { const s = document.querySelector('.payer'); if (s) s.scrollIntoView({ block: 'start' }); });
      await page.waitForTimeout(300);
      const box = await page.evaluate(() => { const a = document.querySelector('.payer').getBoundingClientRect(), b = document.querySelector('#payLaterPanel').getBoundingClientRect(); return { y: a.y + scrollY - 8, h: b.bottom - a.y + 16 }; });
      await page.screenshot({ path: `${OUT}/paylater-iphone-pay-section.png`, fullPage: true, clip: { x: 0, y: box.y, width: 390, height: box.h } });
      await page.click('#payLaterToggle');
      const box2 = await page.evaluate(() => { const a = document.querySelector('.payer').getBoundingClientRect(), b = document.querySelector('#payLaterToggle').getBoundingClientRect(); return { y: a.y + scrollY - 8, h: b.bottom - a.y + 24 }; });
      await page.screenshot({ path: `${OUT}/paylater-iphone-pay-collapsed.png`, fullPage: true, clip: { x: 0, y: box2.y, width: 390, height: box2.h } });
      await page.click('#payLaterToggle');
    }
    const method = name === 'iphone' ? 'check' : 'card';
    await page.locator(`label.pl-opt:has(input[value=${method}])`).click();
    await page.click('#payLaterBtn');
    await page.waitForSelector('.done', { timeout: 30000 });
    const done = (await page.locator('.done').innerText()).replace(/\s+/g, ' ');
    const m = done.match(/Booked\. (Pat Uitest\d) is scheduled for (\w+day, \w+ \d+)\. Our team will contact them to finalize the booking\. Order (CAD-\w+)/);
    ok(!!m, `done screen: "${done.slice(0, 160)}"`);
    ok(!done.includes('!') && !/\bCAD\b(?!-)/.test(done), 'done screen has no exclamation marks and no "CAD" acronym');
    await page.screenshot({ path: `${OUT}/paylater-${name}-done.png` });
    if (m) { const o = await (await fetch(BASE + '/api/orders/' + m[3])).json(); ok(o.order && o.order.payment && o.order.payment.status === 'pay_later' && o.order.payment.preferred === method, `server has ${m[3]} as pay later (prefers ${method})`); }
    ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
    await ctx.close();
  }
  { console.log('\n== payment link from the panel (no staff code) =='); const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage(); await toReview(page, ++n);
    await page.click('#payLaterToggle'); await page.waitForSelector('#sendLink'); await page.click('#sendLink');
    await page.waitForSelector('.done', { timeout: 40000 });
    const done = (await page.locator('.done').innerText()).replace(/\s+/g, ' ');
    ok(/Payment link sent/.test(done) && /Awaiting payment — not scheduled until paid/.test(done), `payment link from the panel works as before: "${done.slice(0, 140)}"`);
    await ctx.close(); }
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
