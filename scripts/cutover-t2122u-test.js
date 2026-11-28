/**
 * Cutover fixes (Chad t2122u, t2127u), against a copy of the live SCHEDULE 2026 route days (Nov 25 fixture):
 *  A. Santa Barbara / Central Coast / Friday San Jose-SF fallback dates follow the sheet's own words.
 *  B. Dedicated trips and custom dates only when the team is in or near that region (Westlake -> San Diego: not Wed Dec 2).
 *  C. Schedule rows: real payment state (no "paid online" on unpaid quotes), blank Route + reason when undated, Arrival Time
 *     Window (K), Who's paying = Client / Gallery / Artist / Palomas, no duplicated business delivery contact, Title Case towns,
 *     818-555-0142 phones.
 *  D. Apps Script: year tabs (2027 dates on "SCHEDULE 2027"; missing tab = nothing written), photo folder + "Photos (N)" link.
 *  E. Go-live path (LIVE_PAYMENTS=1, fake live key, signed Stripe webhook, no network): the paid order lands on the LIVE
 *     schedule book without the TEST tag, on its date, PAID; the test book is untouched; mock payments are refused.
 *   node scripts/cutover-t2122u-test.js
 */
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');
const FIXTURE = path.join(__dirname, 'fixtures', 'sheet-days-live-2026-11-25.json');
process.env.SHEET_DAYS_FIXTURE = FIXTURE;
process.env.NODE_ENV = process.env.NODE_ENV === 'production' ? 'test' : (process.env.NODE_ENV || 'test');
const fails = []; const ok = (c, m, extra) => { if (!c) fails.push(m); console.log(c ? '  ok  :' : '  FAIL:', m, !c && extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FROM = new Date('2026-11-28T20:00:00Z');
const A = (street, city, zip, x = {}) => ({ street, city, zip, state: 'CA', contactName: 'Pat Contact', contactPhone: '3105550110', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner', ...x });

(async () => {
  const SD = require('../lib/sheet-days'); if (SD.refresh) await SD.refresh();
  const S = require('../lib/scheduling');
  const D = require('../lib/dedicated-fee');
  const order = { service: 'pickup_delivery', items: [{ type: 'painting', w: 20, h: 20, d: 2, weight: 10, value: 500 }] };
  const SB = A('1 State St', 'Santa Barbara', '93101'), SLO = A('1 Higuera St', 'San Luis Obispo', '93401'), SJ = A('1 Market St', 'San Jose', '95113'), SF = A('1 Market St', 'San Francisco', '94105');
  const W = A('1 Lakeview Canyon Rd', 'Westlake Village', '91362'), SDG = A('1 Broadway', 'San Diego', '92101');

  console.log('\n[A] Santa Barbara, Central Coast and the Friday fallback');
  const el = (a, iso) => S.routeEligibility(a, iso, order, { routeOnly: true });
  ok(el(SB, '2026-12-06').ok, 'SB on Sun Dec 6 (every branch ends in Santa Barbara)');
  ok(el(SB, '2026-12-14').ok && el(SB, '2026-12-14').rule && el(SB, '2026-12-14').rule.id === 'late-day', 'SB on Mon Dec 14 as a late-day stop ("SB (late afternoon/evening)")');
  ok(JSON.stringify(require('../config').scheduling.enRoute.rules.find((r) => r.id === 'late-day').windows) === JSON.stringify(['late_afternoon', 'early_evening', 'evening']), 'late-day stop gets late windows only');
  ok(!el(SLO, '2026-12-06').ok, 'Central Coast NOT on Dec 6 while the sheet has not picked coast vs Fresno');
  ok(!el(SB, '2026-12-19').ok && !el(SLO, '2026-12-19').ok, 'Dec 19 "stay the night in Central California or Santa Barbara": no single place, nothing offered');
  const pismo = S.parseRouteText('Carmel → stay the night in Pismo Beach');
  ok(pismo.overnightZones.includes('Central') && pismo.centralSub === 'coast', 'a single named overnight stop (Pismo Beach) would be a late-day stop');
  const sbDays = S.availableDays(SB, { from: FROM, count: 12, order }).map((d) => d.date);
  ok(sbDays.includes('2026-12-06') && sbDays.includes('2026-12-14'), 'SB date list includes Dec 6 and Dec 14', sbDays);
  ok(el(SJ, '2026-12-04').ok && el(SJ, '2026-12-04').quickStop && el(SF, '2026-12-18').ok, 'Friday "SF/Silicon Valley (late & if quick)": San Jose / SF quick stop');
  const sjAuto = S.availableDays(SJ, { from: FROM, count: 12, order }).map((d) => d.date);
  const sjAll = S.availableDays(SJ, { from: FROM, count: 12, order, quickStops: 'all' }).map((d) => d.date);
  ok(!sjAuto.includes('2026-12-04') && sjAll.includes('2026-12-04'), 'Friday is a fallback only (not in the default list when Wednesday works; offered when later dates are asked for)', { sjAuto, sjAll });
  const big = { service: 'pickup_delivery', items: [1, 2, 3].map(() => ({ type: 'painting', w: 20, h: 20, d: 2, weight: 10, value: 500 })) };
  ok(!S.routeEligibility(SJ, '2026-12-04', big, { routeOnly: true }).ok, 'Friday fallback is quick stops only (3 pieces refused)');
  ok(!el(SB, '2026-12-02').ok && !el(SDG, '2026-12-02').ok, 'no SoCal route date on Wed Dec 2');

  console.log('\n[B] dedicated trips and custom dates');
  const pw = D.pickerInfo(W, FROM), ps = D.pickerInfo(SDG, FROM);
  ok(D.dateProblem('2026-12-02', FROM, W) !== '' && pw.why['2026-12-02'] && /Northern California/.test(pw.why['2026-12-02']), 'Westlake dedicated pickup on Wed Dec 2 is blocked with a reason', pw.why['2026-12-02']);
  ok(D.dateProblem('2026-12-07', FROM, W) === '' && D.dateProblem('2026-12-09', FROM, SDG) === '', 'Westlake Mon Dec 7 and San Diego Wed Dec 9 are allowed');
  ok(pw.near.some((x) => x.date === '2026-12-07') && ps.near.some((x) => x.date === '2026-12-09'), 'the near-you list offers Dec 7 / Dec 9');
  const allWhy = Object.values(pw.why).concat(Object.values(D.pickerInfo(SF, FROM).why)).join(' ');
  ok(!/call|phone|\(\d{3}\)|\d{3}-\d{3}-\d{4}|Samantha|Chad|Max|Alex|Kaila/i.test(allWhy), 'reasons have no phone prompt and no staff names');
  ok(!D.pickerInfo(SF, FROM).near.some((x) => x.date === '2026-12-07'), 'SF: no dedicated trip on the LA day');
  ok(D.pickerInfo(W, FROM).blocked.includes('2026-12-21'), 'no schedule data (office days after Dec 19): blocked');
  const co = { service: 'pickup_delivery', dedicatedPickup: true, dedicatedDelivery: true, pickup: W, dropoff: SDG, schedule: { customDateNote: 'Wed Dec 2 please' } };
  ok(/Northern California/.test(D.customNoteProblem(co, FROM)) && /Dec 7/.test(D.customNoteProblem(co, FROM)), 'custom date "Wed Dec 2" refused with the near dates', D.customNoteProblem(co, FROM));
  co.schedule.customDateNote = '12/9 or 12/10'; ok(D.customNoteProblem(co, FROM) === '', 'custom date 12/9 or 12/10 accepted');
  co.schedule.customDateNote = 'any weekday the week of Dec 7'; ok(D.customNoteProblem(co, FROM) === '', '"the week of Dec 7" accepted');
  co.schedule.customDateNote = 'whenever works'; ok(D.customNoteProblem(co, FROM) === '', 'no date in the note: team schedules it');

  console.log('\n[C] schedule rows');
  const SCH = require('../lib/schedule');
  const base = (over = {}) => ({ id: 'CAD-T1', createdAt: '2026-11-28T20:00:00Z', service: 'pickup_delivery', contact: { name: 'Lisa Test', email: 'l@example.com', phone: '(818) 555 0142', clientType: 'Collector' },
    pickup: A('5 main st', 'los angeles', '90012', { sameAsMe: true, contactName: 'Lisa Test', contactPhone: '8185550142' }), dropoff: A('9 ocean ave', 'san diego', '92101', { contactName: 'Ray Recipient', contactPhone: '6195550101' }),
    items: [{ type: 'painting', w: 30, h: 40, d: 2, value: 2000, weight: 20 }], schedule: { date: '2026-12-07', deliveryDate: '2026-12-09', timePref: 'late_morning', deliveryTimePref: 'afternoon,late_afternoon' },
    payer: 'me', quote: { total: 400, dueNow: 400, paymentPlan: 'full' }, emails: [], ...over });
  const legs = (o) => SCH.legsForOrder(o).map((l) => l.row);
  const unpaid = legs(base({ review: { pencilIn: true, kinds: [] } }));
  ok(unpaid.every((r) => !/paid online/.test(r['Update Notes'])) && /REMOTE AREA: NOT PAID: quote pending, payment link to follow/.test(unpaid[0]['Update Notes']), 'unpaid remote-area request says NOT PAID, quote pending, payment link to follow');
  const paid = legs(base({ review: { pencilIn: true, kinds: [] }, payment: { status: 'paid', amount: 400, method: 'stripe_card' } }));
  ok(/REMOTE AREA: paid online/.test(paid[0]['Update Notes']), 'paid remote-area booking says paid online');
  ok(unpaid[0]['Arrival Time Window'] === '10:30AM-12PM' && unpaid[1]['Arrival Time Window'] === '3PM-5PM', 'K Arrival Time Window in team format', [unpaid[0]['Arrival Time Window'], unpaid[1]['Arrival Time Window']]);
  ok(legs(base({ schedule: { date: '2026-12-07', deliveryDate: '2026-12-09', timePref: 'none' } }))[0]['Arrival Time Window'] === 'All day', 'no preference = All day');
  ok(unpaid[0]["Who's paying?"] === 'Client' && /Lisa Test/.test(unpaid[0]['Payment Notes']), "Who's paying = Client (name in the payment notes)");
  ok(legs(base({ contact: { name: 'G', email: 'g@x.com', phone: '1', clientType: 'Gallery' } }))[0]["Who's paying?"] === 'Gallery', "Gallery customer: Who's paying = Gallery");
  ok(legs(base({ contact: { name: 'A', email: 'a@x.com', phone: '1', clientType: 'Artist' } }))[0]["Who's paying?"] === 'Artist', "Artist customer: Who's paying = Artist");
  ok(require('../lib/payment-status').sheetPayer({ partnerOrder: true, partnerInfo: { payer: 'palomas' } }) === 'Palomas', "Paloma's invoice: Who's paying = Palomas");
  ok(unpaid[0]['TOWN REF'] === 'Los Angeles' && /^5 Main St, Los Angeles, CA 90012/.test(unpaid[0]['PU Address & City']) && unpaid[0]['PU Contact Phone #'] === '818-555-0142' && /818-555-0142/.test(unpaid[0]['Update Notes']), 'Title Case town / address, 818-555-0142 phones');
  const biz = legs(base({ dropoff: A('100 gallery row', 'san diego', '92101', { business: 'Woodward Contemporary', sameAsMe: true, contactName: 'Lisa Test', contactPhone: '8185550142' }) }));
  ok(biz[1]['DE Contact Name'] === '' && biz[1]['DE Contact Phone #'] === '' && /DEL CONTACT: on-site recipient at Woodward Contemporary/.test(biz[1]['Update Notes']), 'business delivery: the customer is not repeated as the DE contact; flag asks for the recipient');
  const undated = legs(base({ quoteOnly: true, schedule: { date: '', deliveryDate: '' } }));
  ok(undated.every((r) => r.Route === '' && r.Date === 'TBD') && /DATE TBD: quote request/.test(undated[0]['Update Notes']), 'undated rows: Route blank, reason in Update Notes', undated.map((r) => [r.Route, r.Date]));
  ok(undated.every((r) => r.Route !== 'Shipping' && r.Route !== 'SoCal'), 'no "Shipping" / "SoCal" route on an undated pickup-delivery');
  const late = legs(base({ pickup: A('1 Main St', 'carmel', '93921', { sameAsMe: true, contactName: 'Lisa Test' }), dropoff: A('1 Main St', 'Beverly Hills', '90210'), schedule: { date: '2026-12-19', deliveryDate: '' } }));
  ok(late[1].Route === '' && late[1].Date === 'TBD' && /DATE TBD: no open route day for Beverly Hills after the Sat, Dec 19 pickup/.test(late[1]['Update Notes']), 'undated delivery gives the reason', late[1]['Update Notes'].split('\n')[0]);

  console.log('\n[D] Apps Script: year tabs and photos');
  const { startBridge } = require('./mock-bridge');
  const FIX = JSON.parse(fs.readFileSync('/workspace/fixtures/schedule-2026.json', 'utf8'));
  const bridge = await startBridge({ seed: FIX });
  const call = async (b) => (await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ secret: bridge.secret, ...b }) })).json();
  const cols = SCH.COLUMNS;
  const rowsOf = (book, tab, id) => { const sh = book.getSheetByName(tab); return sh ? sh.cells.map((r, i) => ({ r, n: i + 1 })).filter(({ r }) => String(r[9] || '').includes(`ONLINE ORDER ${id} `)) : []; };
  const o27 = base({ id: 'CAD-Y27', schedule: { date: '2026-12-07', deliveryDate: '2027-01-04', timePref: 'midday', deliveryTimePref: 'none' }, payment: { status: 'paid', amount: 400, method: 'stripe_card' } });
  const p27 = require('../lib/sheets-sync').payloadFor(o27, 'confirmed');
  ok(p27.rows[1][1] === 'Mon, Jan 4, 2027', 'site writes the year on a 2027 date', p27.rows[1][1]);
  let j = await call({ ...p27, test: false });
  ok(j.ok === false && /SCHEDULE 2027" is missing/.test(j.error) && rowsOf(bridge.book, 'SCHEDULE 2026', 'CAD-Y27').length === 0, 'no 2027 tab yet: nothing written anywhere, clear error', j.error);
  const hdr = FIX.slice(0, 2), divider = [false, '', '', '', 'January'];
  const t27 = bridge.book._mk('SCHEDULE 2027', [...hdr, divider.map((v, i) => (i === 0 ? 'January' : '')), [false, 'Mon, Jan 4', '', '', 'Los Angeles'], [false, 'Mon, Jan 4', '', '', 'Los Angeles'], [false, 'Tue, Jan 5', '', '', 'Carmel']]);
  t27.cells[2] = ['JANUARY'];
  j = await call({ ...p27, test: false });
  const r26 = rowsOf(bridge.book, 'SCHEDULE 2026', 'CAD-Y27'), r27 = rowsOf(bridge.book, 'SCHEDULE 2027', 'CAD-Y27');
  ok(j.ok && j.rowsWritten === 2 && j.verified === true, 'split order written and verified (2 rows)', j);
  ok(r26.length === 1 && r26[0].r[5] === 'PU' && r27.length === 1 && /DEL/.test(r27[0].r[5]), 'PU on SCHEDULE 2026, DEL on SCHEDULE 2027');
  ok(r27.length && r27[0].r[1] === 'Mon, Jan 4' && r27[0].n === 4, 'DEL fills the Jan 4 slot on the 2027 tab, date text without the year', r27[0] && [r27[0].r[1], r27[0].n]);
  j = await call({ ...p27, test: false });
  ok(j.ok && rowsOf(bridge.book, 'SCHEDULE 2027', 'CAD-Y27').length === 1 && rowsOf(bridge.book, 'SCHEDULE 2026', 'CAD-Y27').length === 1, 'retry never duplicates across tabs');
  const days = await call({ action: 'days' });
  ok(days.ok && days.tabs.includes('SCHEDULE 2027') && days.days['2027-01-04'] && days.days['2027-01-04'].routes.includes('Los Angeles'), 'days digest reads the 2027 tab too', days.tabs);
  const vr = bridge.runWith('verifyAll');
  ok(vr && vr.problems === 0, 'verifyAll finds both halves (no MISSING)', vr);
  // photos
  const ph = await call({ action: 'photo', orderId: 'CAD-PH1', customer: 'Lisa Test', name: '17000-abc.jpg', mime: 'image/jpeg', b64: Buffer.from('fakejpeg').toString('base64') });
  await call({ action: 'photo', orderId: 'CAD-PH1', customer: 'Lisa Test', name: '17001-def.jpg', mime: 'image/jpeg', b64: Buffer.from('fakejpeg2').toString('base64') });
  const ph2 = await call({ action: 'photo', orderId: 'CAD-PH1', customer: 'Lisa Test', name: '17001-def.jpg', mime: 'image/jpeg', b64: Buffer.from('fakejpeg2').toString('base64') });
  const fold = bridge.drive.folders.find((f) => f.name === 'CAD-PH1 Lisa Test');
  ok(ph.ok && ph2.count === 2 && fold && fold.parent && fold.parent.name === 'CAD Online Order Photos', 'photos saved to "CAD Online Order Photos/CAD-PH1 Lisa Test" (same file twice = one copy)', { ph, ph2 });
  const oph = base({ id: 'CAD-PH1', schedule: { date: '2026-12-07', deliveryDate: '2026-12-09', timePref: 'midday' }, payment: { status: 'paid', amount: 400, method: 'stripe_card' } });
  j = await call({ ...require('../lib/sheets-sync').payloadFor(oph, 'confirmed'), test: false, photos: { url: ph2.url, n: 2 } });
  const rp = rowsOf(bridge.book, 'SCHEDULE 2026', 'CAD-PH1'), sh26 = bridge.book.getSheetByName('SCHEDULE 2026');
  const link = rp.length && sh26.links[`${rp[0].n},10`];
  ok(j.ok && j.verified && /\nPhotos \(2\)$/.test(rp[0].r[9]) && link && link.url === ph2.url && link.text.slice(link.start, link.end) === 'Photos (2)', '"Photos (2)" on the pickup row links to the folder', { link, j });
  ok(rp.length === 2 && !/Photos \(/.test(rp[1].r[9]), 'only the pickup row carries the link');
  await bridge.close();

  console.log('\n[E] go-live path (LIVE_PAYMENTS=1, no network, no real card)');
  const bridge2 = await startBridge({ seed: FIX });
  const LIVE_ID = 'live-schedule-id';
  const liveBook = bridge2.addBook(LIVE_ID, FIX);
  bridge2.props.LIVE_SPREADSHEET_ID = LIVE_ID; bridge2.props.LIVE_TAB_NAME = 'SCHEDULE 2026';
  const PORT = 4100 + Math.floor(Math.random() * 50), BASE = `http://127.0.0.1:${PORT}`;
  const WHSEC = 'whsec_' + 'localtest0123456789';
  const FAKE_LIVE = 'sk_live_' + 'FAKEKEYFORLOCALTESTONLY0000';
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-live-'));
  const env = { ...process.env, PORT, STORAGE_DIR: storage, LIVE_PAYMENTS: '1', TEST_MODE: '1', STRIPE_SECRET_KEY: FAKE_LIVE, STRIPE_WEBHOOK_SECRET: WHSEC, ADMIN_KEY: 'k-1234567890abcdef', BASE_URL: BASE, NODE_ENV: 'test', SKIP_GEOCODE: '1', SHEET_DAYS_FIXTURE: FIXTURE, SHEETS_PUMP_MS: '250', SHEETS_BACKOFF_SCALE: '0.01', SHEETS_WEBHOOK_URL: bridge2.url, SHEETS_WEBHOOK_SECRET: bridge2.secret };
  delete env.TEST_ONLY_MOCK_AS_LIVE;
  const child = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  const post = async (p, b, h = {}) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: typeof b === 'string' ? b : JSON.stringify(b || {}) }); let jj = null; try { jj = await r.json(); } catch {} return { status: r.status, j: jj }; };
  const get = async (p) => (await fetch(BASE + p)).json();
  try {
    for (let i = 0; i < 80; i++) { try { await get('/api/config'); break; } catch { await sleep(250); } }
    const cfg = await get('/api/config');
    ok(cfg.stripe === true && cfg.livemode === true && cfg.testMode === false, 'config: Stripe live, mock payments off even with TEST_MODE=1', { stripe: cfg.stripe, livemode: cfg.livemode, testMode: cfg.testMode });
    ok(/Stripe Checkout \(LIVE, real money\)/.test(out), 'server log says LIVE');
    const ord = { service: 'pickup_delivery', contact: { name: 'Live Path Test', email: 'client@example.com', phone: '310-555-0100', clientType: 'Collector' }, pickup: A('8678 Melrose Ave', 'West Hollywood', '90069'), dropoff: A('1200 Summit Ridge Dr', 'Beverly Hills', '90210'), items: [{ qty: 1, type: 'painting', framed: 'no', w: 30, h: 40, d: 2, value: 5000, description: 'Oil on canvas' }], payer: 'me', notes: '' };
    const av = (await post('/api/availability', { ...ord, schedule: {} })).j;
    const day = av && av.days && av.days[0] && av.days[0].date;
    ok(!!day, 'an LA route date is offered from the live fixture: ' + day);
    const c = await post('/api/orders', { ...ord, schedule: { date: day, deliveryDate: day, timePref: 'midday' } });
    ok(c.status === 200 && c.j && c.j.id && c.j.status === 'awaiting_payment', 'order created, awaiting payment', c.j && (c.j.error || c.j.status));
    const mock = await post(`/api/orders/${c.j.id}/pay`, { method: 'mock_card', card: '4242424242424242' });
    ok(!(mock.status === 200 && mock.j && mock.j.status === 'confirmed'), 'mock card is refused on the live site', mock.status);
    const stripe = require('stripe')(FAKE_LIVE);
    const sign = (evt) => { const payload = JSON.stringify(evt); return { payload, header: stripe.webhooks.generateTestHeaderString({ payload, secret: WHSEC }) }; };
    const sess = (amount, live = true) => ({ id: 'evt_' + Date.now(), type: 'checkout.session.completed', livemode: live, data: { object: { id: 'cs_live_test_' + c.j.id, metadata: { orderId: c.j.id, saveMethod: '0' }, payment_status: 'paid', amount_total: amount } } });
    const due = c.j.quote.dueNow;
    let w = sign(sess(Math.round(due * 100), false));
    let r = await post('/api/stripe/webhook', w.payload, { 'stripe-signature': w.header });
    ok(r.j && r.j.ignored === 'mode mismatch', 'a test-mode event is ignored on the live site');
    w = sign(sess(Math.round(due * 100) - 500));
    r = await post('/api/stripe/webhook', w.payload, { 'stripe-signature': w.header });
    ok(r.j && r.j.ignored === 'amount mismatch' && (await get('/api/orders/' + c.j.id)).order.status !== 'confirmed', 'an underpaid session never confirms the job');
    r = await post('/api/stripe/webhook', '{"bad":1}', { 'stripe-signature': 't=1,v1=bad' });
    ok(r.status === 400, 'unsigned webhook refused');
    w = sign(sess(Math.round(due * 100)));
    r = await post('/api/stripe/webhook', w.payload, { 'stripe-signature': w.header });
    ok(r.status === 200 && r.j.received === true, 'signed live checkout.session.completed accepted');
    let saved = null; for (let i = 0; i < 60 && !saved; i++) { await sleep(250); const o = (await get('/api/orders/' + c.j.id)).order; if (o && o.scheduleStatus === 'saved') saved = o; }
    ok(saved && saved.status === 'confirmed' && saved.payment.status === 'paid', 'order confirmed + paid, schedule saved');
    const lr = rowsOf(liveBook, 'SCHEDULE 2026', c.j.id), tr = rowsOf(bridge2.book, 'SCHEDULE 2026', c.j.id);
    ok(lr.length === 2 && tr.length === 0, `rows on the LIVE schedule (${lr.map((x) => x.n).join(', ')}), none on the test sheet`);
    ok(lr.every(({ r }) => /^ONLINE ORDER /.test(String(r[9])) && !/TEST ORDER/.test(String(r[9]))), 'no TEST ORDER tag');
    const want = SCH.teamDate(day);
    ok(lr[0] && lr[0].r[1] === want && lr[0].r[5] === 'PU' && lr[1].r[5] === 'DEL', `PU / DEL on ${want}`, lr.map((x) => x.r.slice(0, 8)));
    ok(lr[0] && lr[0].r[31] === 'PAID' && Number(lr[0].r[32]) === Number(due) && lr[0].r[29] === 'Client' && lr[1].r[30] === 'X', 'paying leg PAID with the amount; other leg X / ...', lr[0] && lr[0].r.slice(29, 35));
    ok(lr[0] && lr[0].r[10] === '12PM-1:30PM', 'arrival window written (midday 12PM-1:30PM)', lr[0] && lr[0].r[10]);
    const above = lr[0] && liveBook.getSheetByName('SCHEDULE 2026').cells[lr[0].n - 2];
    ok(above && (SCH.teamDate(day) === above[1] || String(above[1]).length > 0), 'row sits inside its date block');
    w = sign(sess(Math.round(due * 100))); await post('/api/stripe/webhook', w.payload, { 'stripe-signature': w.header }); await sleep(1200);
    ok(rowsOf(liveBook, 'SCHEDULE 2026', c.j.id).length === 2, 'a repeated webhook never duplicates rows');
  } finally { child.kill('SIGKILL'); await bridge2.close(); }

  console.log('\n[F] live switch guards (in-process)');
  const LM = require('../lib/live-mode');
  const keep = process.env.LIVE_PAYMENTS;
  process.env.LIVE_PAYMENTS = '1';
  ok(LM.keyProblem('sk_test_abc') !== '' && LM.keyProblem('sk_live_abc') === '' && LM.keyProblem('rk_live_abc') === '', 'live mode: live keys only');
  delete process.env.LIVE_PAYMENTS; if (keep) process.env.LIVE_PAYMENTS = keep;
  ok(LM.keyProblem('sk_live_abc') !== '' && LM.keyProblem('sk_test_abc') === '', 'test mode: test keys only (a live key is refused without LIVE_PAYMENTS=1)');

  console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL PASSED');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
