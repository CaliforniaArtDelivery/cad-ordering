/**
 * WB-13: install-upsell dock clearance (390px) + Paloma's member-rate parity, local only.
 *   node scripts/run-with-local-server.js scripts/wb13-upsell-dock-check.js    (BASE and ADMIN_KEY come from the harness)
 *   SHOTS=/some/dir to choose the screenshot folder.
 * Mock bridge + TEST_MODE: nothing reaches the live SCHEDULE, Stripe or email. All data uses QA markers (@example.com, TEST ORDER, 555).
 */
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:3111';
const SHOTS = process.env.SHOTS || '/workspace/roundtable-dec2/cad';
const DAY = process.env.DAY || '2026-12-16';
fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } };
const stop = (x = {}) => ({ street: '1 Main St', city: 'San Francisco', state: 'CA', zip: '94110', country: 'United States', contactName: 'QA Test', contactPhone: '3105550199', sameAsMe: true, accessMode: 'ground', pathPick: 'ground', fits: 'yes', ...x });
const art = (x = {}) => ({ id: 'pc0', type: 'painting', description: 'TEST ORDER painting', w: 40, h: 30, d: 2, framed: 'no', glazing: 'no', value: 8000, qty: 1, hangHeight: 'standard', hardware: '', checkValue: false, furnitureKind: 'Sofa', sizeClass: 'medium', materialNotes: '', weight: '', frameType: '', framedGlass: false, fragile: false, weightUnsure: false, fitsStairwell: false, centerHeight: '', hangWhere: '', hangWhereOther: '', hangBottomFt: '', hangPhotos: [], crateStatus: 'not_sure', photos: [], sizeClassOnly: false, ...x });
const stateOf = () => ({ service: 'pickup_delivery', items: [art()], pickup: stop(), dropoff: stop(), contact: { name: 'QA Test', email: 'qa@example.com', phone: '3105550199', clientType: 'Collector' }, schedule: { date: DAY, deliveryDate: DAY, timePref: 'none', deliveryTimePref: 'none' }, heard: { source: 'google', repeatAnswer: 'no' }, payer: 'me', rush: false });
const shot = (page, f, full = false) => page.screenshot({ path: path.join(SHOTS, f), fullPage: full });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctxFor = (vw, vh, mobile) => browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: mobile ? 2 : 1, isMobile: !!mobile, hasTouch: !!mobile });
  const tag = (w) => (w === 390 ? '390' : '1440');

  // Geometry: how much of an element is hidden under the fixed dock when scrolled to the very end of the page.
  const clearance = (page, sel) => page.evaluate(async (s) => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 300));
    const dock = document.querySelector('.dock, #bar, [data-dock], .bar');
    const d = dock ? dock.getBoundingClientRect() : null;
    const els = [...document.querySelectorAll(s)];
    const last = els[els.length - 1];
    if (!last) return { missing: true };
    const r = last.getBoundingClientRect();
    return { dockTop: d ? Math.round(d.top) : null, dockH: d ? Math.round(d.height) : null, lastBottom: Math.round(r.bottom), lastH: Math.round(r.height), hiddenPx: d ? Math.max(0, Math.round(r.bottom - d.top)) : 0, vh: innerHeight };
  }, sel);

  // ---------------- Regular (public rate) order ----------------
  for (const w of [390, 1440]) {
    const t = tag(w); const mobile = w === 390;
    const ctx = await ctxFor(w, mobile ? 844 : 900, mobile); const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + '/cad-logo.jpg');
    await page.evaluate((s) => { sessionStorage.clear(); localStorage.clear(); localStorage.setItem('cad-order', JSON.stringify(s)); localStorage.setItem('cad-step', '3'); localStorage.setItem('cad-sub', 'review'); localStorage.setItem('cad-ui', JSON.stringify({ showContact: [], showPayer: false, showList: false, rtr: false })); localStorage.setItem('cad-saved-at', String(Date.now())); }, stateOf());
    await page.goto(BASE + '/?v=' + Date.now());
    await page.waitForSelector('[data-upsell]', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    ok(!!(await page.$('[data-upsell]')), `regular ${t}: upsell card on Review`);
    const title = await page.locator('[data-upsell] .upsell-title').innerText().catch(() => '');
    ok(/\$75/.test(title), `regular ${t}: public headline price is $75`, title);
    const no = await page.evaluate(() => { const r = document.querySelector('[data-upsell-no]').getBoundingClientRect(); return { h: r.height, w: r.width }; });
    ok(no.h >= 44 && no.w >= 44, `regular ${t}: "No thanks" tap target >= 44px`, no);
    await shot(page, `cad-regular-review-${t}.png`);
    await page.click('[data-upsell-yes]');
    await page.waitForSelector('[data-panel="install-upsell"]:not([hidden])', { timeout: 10000 });
    await page.waitForTimeout(700);
    const hwSel = '[data-seg="items.0.hardware"] button';
    const hwCount = await page.locator(hwSel).count();
    ok(hwCount >= 3, `regular ${t}: hardware options present`, hwCount);
    const c = await clearance(page, hwSel);
    // last hardware option must be fully visible, above the dock, when scrolled down
    ok(!c.missing && c.hiddenPx === 0, `regular ${t}: last hardware option fully clear of the dock (hidden ${c.hiddenPx}px)`, c);
    // everything in the step (wall type, last field) also clear
    const cAll = await clearance(page, '[data-panel="install-upsell"] .field, [data-panel="install-upsell"] .card');
    ok(!cAll.missing && cAll.hiddenPx === 0, `regular ${t}: end of the install step clear of the dock`, cAll);
    // tappable: elementFromPoint at its centre is the option itself (not the dock)
    const hit = await page.evaluate((s) => { const els = [...document.querySelectorAll(s)]; const b = els[els.length - 1]; b.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { ok: !!e && (e === b || b.contains(e)), h: Math.round(r.height) }; }, hwSel);
    ok(hit.ok, `regular ${t}: last hardware option is tappable (not intercepted by the dock)`, hit);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(300);
    await shot(page, `cad-regular-step-bottom-${t}.png`);
    await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200);
    await shot(page, `cad-regular-step-top-${t}.png`);
    // controls in the dock are 44px
    const dockBtns = await page.evaluate(() => [...document.querySelectorAll('.dock button, .dock a')].filter((b) => b.offsetParent).map((b) => ({ t: (b.textContent || '').trim().slice(0, 20), h: Math.round(b.getBoundingClientRect().height), w: Math.round(b.getBoundingClientRect().width) })));
    ok(dockBtns.length && dockBtns.every((b) => b.h >= 44), `regular ${t}: dock buttons >= 44px tall`, dockBtns);
    ok(errs.length === 0, `regular ${t}: no page errors`, errs);
    await ctx.close();
  }

  // ---------------- Paloma's (member rate) ----------------
  for (const w of [390, 1440]) {
    const t = tag(w); const mobile = w === 390;
    const ctx = await ctxFor(w, mobile ? 844 : 900, mobile); const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + '/palomas?v=' + Date.now());
    await page.waitForFunction(() => window.__CAD_PALOMAS__, null, { timeout: 20000 });
    await page.evaluate((day) => window.__CAD_PALOMAS__.bootReview({
      placedBy: 'Heather', pickup: 'showroom',
      items: [{ uid: 1, name: 'Four Caballos', kind: 'Wall Decor', qty: 1, catalogId: '15', custom: false, value: '395', w: '', h: '' }],
      pickupDate: day, deliveryDate: day, payer: 'client', service: 'pickup_delivery', installUpsell: '',
      fields: { placedBy: 'Heather', dName: 'QA Test', dPhone: '3105550199', dEmail: 'qa@example.com', dStreet: '1 Main St', dCity: 'San Francisco', dState: 'CA', dZip: '94110' },
    }), DAY);
    await page.waitForTimeout(900);
    await page.waitForSelector('[data-upsell]', { timeout: 12000 }).catch(() => {});
    ok(!!(await page.$('[data-upsell]')), `paloma ${t}: upsell card on Review`);
    const title = await page.locator('[data-upsell] .upsell-title').innerText().catch(() => '');
    ok(/\$55/.test(title) && !/\$75/.test(title), `paloma ${t}: headline is the member $55 (not $75)`, title);
    const no = await page.evaluate(() => { const r = document.querySelector('[data-upsell-no]').getBoundingClientRect(); return { h: r.height, w: r.width }; });
    ok(no.h >= 44 && no.w >= 44, `paloma ${t}: "No thanks" tap target >= 44px`, no);
    const txt = await page.evaluate(() => document.body.innerText);
    ok(!/\(\d{3}\)\s?\d{3}-\d{4}|call us|text us/i.test(txt), `paloma ${t}: no phone number or "call us" on Review`);
    await shot(page, `paloma-review-${t}.png`);
    await page.click('[data-upsell-yes]');
    await page.waitForSelector('[data-install-step]', { timeout: 10000 });
    await page.waitForTimeout(600);
    const hwSel = '[data-set="hardware"]';
    const c = await clearance(page, hwSel);
    ok(!c.missing && c.hiddenPx === 0, `paloma ${t}: last hardware option fully clear of the dock (hidden ${c.hiddenPx}px)`, c);
    const cAll = await clearance(page, '[data-install-step] > *, [data-install-step] .field, [data-install-step] label');
    ok(!cAll.missing && cAll.hiddenPx === 0, `paloma ${t}: end of the install step clear of the dock`, cAll);
    const hit = await page.evaluate((s) => { const els = [...document.querySelectorAll(s)]; const b = els[els.length - 1]; b.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { ok: !!e && (e === b || b.contains(e)), h: Math.round(r.height) }; }, hwSel);
    ok(hit.ok, `paloma ${t}: last hardware option is tappable`, hit);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(300);
    await shot(page, `paloma-step-bottom-${t}.png`);
    await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200);
    await shot(page, `paloma-step-top-${t}.png`);
    await page.click('[data-set="hardware"][data-val="wire"]');
    await page.waitForTimeout(300);
    if (await page.$('[data-set="hh"][data-val="standard"]')) await page.click('[data-set="hh"][data-val="standard"]');
    await page.waitForTimeout(700);
    const status = await page.locator('[data-upsell-status]').innerText().catch(() => '');
    ok(/Installation adds \$55/.test(status), `paloma ${t}: live line says Installation adds $55`, status);
    if (await page.$('#nextBtn:not([hidden])')) await page.click('#nextBtn', { force: true });
    await page.waitForSelector('[data-install-added]', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    ok(!!(await page.$('[data-install-added]')), `paloma ${t}: Installation added on Review`);
    await shot(page, `paloma-after-${t}.png`, true);
    ok(errs.length === 0, `paloma ${t}: no page errors`, errs);
    await ctx.close();
  }

  // ---------------- Stress: short phones, and the dock with its missing-field message showing ----------------
  for (const [vw, vh] of [[390, 667], [360, 640]]) {
    for (const flow of ['regular', 'paloma']) {
      const ctx = await ctxFor(vw, vh, true); const page = await ctx.newPage();
      if (flow === 'regular') {
        await page.goto(BASE + '/cad-logo.jpg');
        await page.evaluate((s) => { sessionStorage.clear(); localStorage.clear(); localStorage.setItem('cad-order', JSON.stringify(s)); localStorage.setItem('cad-step', '3'); localStorage.setItem('cad-sub', 'review'); localStorage.setItem('cad-ui', JSON.stringify({ showContact: [], showPayer: false, showList: false, rtr: false })); localStorage.setItem('cad-saved-at', String(Date.now())); }, stateOf());
        await page.goto(BASE + '/?v=' + Date.now());
        await page.waitForSelector('[data-upsell-yes]', { timeout: 20000 }); await page.click('[data-upsell-yes]');
        await page.waitForSelector('[data-panel="install-upsell"]:not([hidden])');
      } else {
        await page.goto(BASE + '/palomas?v=' + Date.now());
        await page.waitForFunction(() => window.__CAD_PALOMAS__, null, { timeout: 20000 });
        await page.evaluate((day) => window.__CAD_PALOMAS__.bootReview({ placedBy: 'Heather', pickup: 'showroom', items: [{ uid: 1, name: 'Four Caballos', kind: 'Wall Decor', qty: 1, catalogId: '15', custom: false, value: '395', w: '', h: '' }], pickupDate: day, deliveryDate: day, payer: 'client', service: 'pickup_delivery', installUpsell: '', fields: { placedBy: 'Heather', dName: 'QA Test', dPhone: '3105550199', dEmail: 'qa@example.com', dStreet: '1 Main St', dCity: 'San Francisco', dState: 'CA', dZip: '94110' } }), DAY);
        await page.waitForSelector('[data-upsell-yes]', { timeout: 12000 }); await page.click('[data-upsell-yes]');
        await page.waitForSelector('[data-install-step]');
      }
      await page.waitForTimeout(700);
      const hwSel = flow === 'regular' ? '[data-seg="items.0.hardware"] button' : '[data-set="hardware"]';
      const endSel = flow === 'regular' ? '[data-panel="install-upsell"] .field, [data-panel="install-upsell"] .card' : '[data-install-step] > *, [data-install-step] .field, [data-install-step] label';
      let c = await clearance(page, hwSel);
      ok(!c.missing && c.hiddenPx === 0, `${flow} ${vw}x${vh}: last hardware option clear of dock`, c);
      // Tap Add to order with hardware missing so the error message grows the dock, then re-measure
      await page.click('#nextBtn', { force: true }).catch(() => {}); await page.waitForTimeout(700);
      c = await clearance(page, hwSel);
      ok(!c.missing && c.hiddenPx === 0, `${flow} ${vw}x${vh}: last hardware option clear of dock with the missing-field message showing (dock ${c.dockH}px)`, c);
      const c2 = await clearance(page, endSel);
      ok(!c2.missing && c2.hiddenPx === 0, `${flow} ${vw}x${vh}: end of step clear of dock with message showing`, c2);
      const hit = await page.evaluate((s) => { const els = [...document.querySelectorAll(s)]; const b = els[els.length - 1]; b.scrollIntoView({ block: 'end', behavior: 'instant' }); const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { ok: !!e && (e === b || b.contains(e)), top: Math.round(r.top), h: Math.round(r.height) }; }, hwSel);
      ok(hit.ok, `${flow} ${vw}x${vh}: last hardware option tappable after scrolling to it`, hit);
      let tapErr = '';
      // Real touch tap (Playwright refuses if the dock covers the target), then confirm the choice registered.
      const lastBtn = page.locator(hwSel).last();
      await lastBtn.tap({ timeout: 8000 }).catch((e) => { tapErr = String(e.message).slice(0, 160); });
      await page.waitForTimeout(600);
      const picked = await page.evaluate((s) => { const els = [...document.querySelectorAll(s)]; const b = els[els.length - 1]; if (!b) return 'gone:' + (document.querySelector('h1') || {}).textContent; return b.classList.contains('on') || b.getAttribute('aria-pressed') === 'true' || /\bon\b|selected/.test(b.className); }, hwSel);
      const needsHw = await page.evaluate(() => /Hanging hardware/i.test((document.querySelector('.dock, #bar') || {}).innerText || ''));
      ok(!tapErr && (picked === true || (/^gone/.test(String(picked)) && !needsHw)), `${flow} ${vw}x${vh}: tapping the last hardware option (I'm not sure) works and registers`, { tapErr, picked });
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })); await page.waitForTimeout(300);
      await shot(page, `${flow}-step-error-bottom-${vw}x${vh}.png`);
      await ctx.close();
    }
  }

  // ---------------- Paloma's: dock taller than the old fixed 96px (iPhone home-indicator inset + a second text line) ----------------
  {
    const ctx = await ctxFor(390, 844, true); const page = await ctx.newPage();
    await page.goto(BASE + '/palomas?v=' + Date.now());
    await page.waitForFunction(() => window.__CAD_PALOMAS__, null, { timeout: 20000 });
    await page.addStyleTag({ content: '.bar{padding-bottom:calc(10px + 34px) !important;padding-top:40px !important}' }); // simulate 34px safe-area inset + taller bar
    await page.evaluate((day) => window.__CAD_PALOMAS__.bootReview({ placedBy: 'Heather', pickup: 'showroom', items: [{ uid: 1, name: 'Four Caballos', kind: 'Wall Decor', qty: 1, catalogId: '15', custom: false, value: '395', w: '', h: '' }], pickupDate: day, deliveryDate: day, payer: 'client', service: 'pickup_delivery', installUpsell: '', fields: { placedBy: 'Heather', dName: 'QA Test', dPhone: '3105550199', dEmail: 'qa@example.com', dStreet: '1 Main St', dCity: 'San Francisco', dState: 'CA', dZip: '94110' } }), DAY);
    await page.waitForSelector('[data-upsell-yes]', { timeout: 12000 }); await page.click('[data-upsell-yes]'); await page.waitForSelector('[data-install-step]'); await page.waitForTimeout(700);
    const m = await page.evaluate(() => ({ barH: Math.round(document.querySelector('#bar').getBoundingClientRect().height), css: getComputedStyle(document.documentElement).getPropertyValue('--bar-h').trim() }));
    ok(m.barH > 96 && parseInt(m.css, 10) === m.barH, 'paloma tall bar: --bar-h tracks the real bar height', m);
    const c = await clearance(page, '[data-install-step] > *, [data-install-step] .field, [data-install-step] label, #sumBody, #reviewBody > *');
    ok(!c.missing && c.hiddenPx === 0, 'paloma tall bar: end of the step clear of the dock', c);
    await shot(page, 'paloma-step-tallbar-bottom-390.png');
    await ctx.close();
  }
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
