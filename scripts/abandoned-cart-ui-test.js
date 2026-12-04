/**
 * Browser check for abandoned-cart capture (Chad t2277u): the CAD page saves a draft (with ?src=) only after the name plus a mobile
 * or email are typed on "Let's start with you", shows the one quiet save line, and Paloma's saves the CLIENT's details.
 *   node scripts/run-with-local-server.js scripts/abandoned-cart-ui-test.js
 */
const { chromium } = require('playwright');
const BASE = process.env.BASE, KEY = process.env.ADMIN_KEY;
const failures = [], passes = [];
const ok = (c, m) => { (c ? passes : failures).push(m); console.log(c ? '  ok  :' : '  FAIL:', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = async () => (await (await fetch(BASE + '/api/admin/abandoned?all=1', { headers: { 'x-admin-key': KEY } })).json()).drafts;
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const posts = [];
    page.on('request', (q) => { if (q.url().endsWith('/api/drafts')) posts.push(JSON.parse(q.postData() || '{}')); });
    await page.goto(BASE + '/?src=text');
    // Jump straight to "Let's start with you" with a saved draft (service and one piece chosen).
    await page.evaluate(() => {
      localStorage.setItem('cad-order', JSON.stringify({ service: 'pickup_delivery', items: [{ id: 'p1', type: 'painting', w: '30', h: '40', d: '2', value: '1000', description: 'Blue landscape' }] }));
      localStorage.setItem('cad-saved-at', String(Date.now())); localStorage.setItem('cad-step', '1'); localStorage.setItem('cad-sub', 'you');
    });
    await page.goto(BASE + '/?src=text');
    await page.waitForSelector('[id="f-contact.name"]', { timeout: 15000 });
    const note = await page.locator('.save-note').innerText().catch(() => '');
    ok(note === 'We save your progress so you don’t lose it.', 'one quiet save line under the contact fields');
    await page.fill('[id="f-contact.name"]', 'Una UI TEST ORDER');
    await sleep(2500);
    ok(posts.length === 0, 'name alone: nothing sent');
    await page.fill('[id="f-contact.phone"]', '(415) 555-0123');
    await sleep(2500);
    ok(posts.length >= 1, 'name + mobile: draft sent');
    const last = posts[posts.length - 1] || {};
    ok(last.flow === 'cad' && last.name === 'Una UI TEST ORDER' && last.src === 'text' && /Where/.test(last.step) && /Blue landscape/.test(last.pieces), 'draft carries name, src, step and pieces (' + last.step + ')');
    ok(!('card' in last) && !JSON.stringify(last).includes('4242'), 'no card details in the draft');
    console.log('   CAD steps sent:', JSON.stringify((last.steps || []).map((e) => e.s)));
    ok(Array.isArray(last.steps) && last.steps.length >= 1 && last.steps.every((e) => e.s && Number.isFinite(e.t)), 'CAD page sends its step timeline (screen names + times)');
    ok(Number.isFinite(last.clientNow), 'CAD page sends its browser clock');
    const d = (await list()).find((x) => x.name === 'Una UI TEST ORDER');
    ok(d && d.test === true && d.src === 'text', 'server has it, tagged test');

    console.log("\n[Paloma's]");
    const p2 = await browser.newPage();
    const pposts = [];
    p2.on('request', (q) => { if (q.url().endsWith('/api/drafts')) pposts.push(JSON.parse(q.postData() || '{}')); });
    await p2.goto(BASE + '/palomas?src=showroom');
    await p2.waitForSelector('#dName', { state: 'attached', timeout: 15000 });
    await p2.evaluate(() => { const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }; set('dName', 'Paz Client'); set('dEmail', 'paz.client@gmail.com'); set('dCity', 'Carmel-by-the-Sea'); });
    await sleep(2500);
    const pl = pposts[pposts.length - 1] || {};
    ok(pl.flow === 'palomas' && pl.name === 'Paz Client' && pl.email === 'paz.client@gmail.com' && pl.src === 'showroom', "Paloma's draft: client's details, src kept");
    ok(!JSON.stringify(pl).includes('placedBy') && !JSON.stringify(pl).includes('Arnie'), "no staff details in the Paloma's draft");
    console.log("   Paloma's steps sent:", JSON.stringify((pl.steps || []).map((e) => e.s)));
    ok(Array.isArray(pl.steps) && pl.steps.length >= 1 && pl.steps.every((e) => e.s && Number.isFinite(e.t)), "Paloma's page sends its step timeline");
  } catch (e) { ok(false, 'crashed: ' + (e.stack || e)); }
  await browser.close();
  console.log(`\n${passes.length} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
