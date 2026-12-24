/**
 * A dedicated-trip row inside a day block must not hide that day's real open route
 * (SCHEDULE 2027 Tue Jan 5: Max & Alex / Coachella Valley, plus Dedicated: San Francisco).
 * Dedicated labels also must not open the dedicated destination as a regular stop.
 *   node scripts/dedicated-route-day-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

process.env.NODE_ENV = process.env.NODE_ENV === 'production' ? 'test' : (process.env.NODE_ENV || 'test');
delete process.env.SHEET_DAYS_FIXTURE;

const P = require('../lib/route-patterns');
const sched = require('../lib/scheduling');
const SD = require('../lib/sheet-days');
const holds = require('../lib/holds');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const clone = (x) => JSON.parse(JSON.stringify(x));
const useSheet = (days) => { SD._setForTests(days); holds._reset(); };

const DED_SF = 'Dedicated: San Francisco (Caldwell Snyder SF → Pacific Heights)';
const JAN5 = {
  routes: ['Coachella Valley', DED_SF],
  jobRows: 4,
  off: false,
  offWhy: '',
  stops: [
    { town: 'Palm Springs', type: 'PU', win: '', at: '' },
    { town: 'Palm Springs', type: 'PU', win: '', at: '' },
    { town: 'San Francisco', type: 'PU', win: '', at: '' },
    { town: 'San Francisco', type: 'DEL', win: '', at: '' },
  ],
};
const BASE_DAYS = {
  '2026-12-24': { routes: ['Holiday off'], jobRows: 0, off: true, offWhy: 'Holiday off', stops: [] },
  '2026-12-29': { routes: ['Dedicated: Healdsburg → The Sea Ranch'], jobRows: 0, off: false, offWhy: '', stops: [] },
  '2027-01-01': { routes: ["Holiday off (New Year's Day)"], jobRows: 0, off: true, offWhy: "Holiday off (New Year's Day)", stops: [] },
  '2027-01-02': { routes: ['Carmel'], jobRows: 5, off: false, offWhy: '', stops: [{ town: 'Salinas', type: 'PU', win: '', at: '' }] },
  '2027-01-04': { routes: ['Los Angeles'], jobRows: 6, off: false, offWhy: '', stops: [] },
  '2027-01-05': clone(JAN5),
  '2027-01-06': { routes: ['San Diego County'], jobRows: 5, off: false, offWhy: '', stops: [] },
  '2027-01-07': { routes: ['Orange County'], jobRows: 2, off: false, offWhy: '', stops: [] },
  '2027-01-13': { routes: ['Silicon Valley → SF → Marin → Healdsburg → San Jose'], jobRows: 4, off: false, offWhy: '', stops: [] },
  '2027-01-19': { routes: ['Coachella Valley'], jobRows: 0, off: false, offWhy: '', stops: [] },
};

const A = (city, zip, street = '100 Main St') => ({ street, city, state: 'CA', zip, country: 'United States' });
const palm = A('Palm Springs', '92262', '100 N Palm Canyon Dr');
const desert = A('Palm Desert', '92260', '73061 El Paseo');
const sf = A('San Francisco', '94123', '2100 Pacific Ave');
const la = A('Los Angeles', '90069', '8678 Melrose Ave');
const carmel = A('Carmel-by-the-Sea', '93921', 'Ocean Ave');
const from = new Date('2026-12-24T20:00:00Z');
const dates = (addr, n = 20) => sched.availableDays(addr, { from, count: n, leadTime: 0 }).map((d) => d.date);

console.log('\n[parse]');
ok(P.isDedicatedRoute(DED_SF) && P.isDedicatedRoute('Dedicated: Healdsburg → The Sea Ranch') && P.isDedicatedRoute('Dedicated trip (off the regular route)'), 'dedicated labels are recognized');
ok(!P.isDedicatedRoute('Coachella Valley') && !P.isDedicatedRoute('Silicon Valley → SF → Marin → Healdsburg → San Jose'), 'regular route text is not treated as dedicated');
ok(!P.parseRouteText(DED_SF).ok && P.isAdminOnly(DED_SF), 'Dedicated: San Francisco is not parsed as a public SF route', P.parseRouteText(DED_SF));
ok(P.parseRouteText('Coachella Valley').ok && P.parseRouteText('Coachella Valley').primaryZones.join() === 'Coachella', 'Coachella Valley still parses as the desert route');
ok(!P.parseRouteText('TBD (ask Chad)').primaryZones.length, 'a TBD driver string is not a route area (driver is not even in the days digest)');

console.log('\n[liveRoute: dedicated row + open Coachella slot]');
useSheet(clone(BASE_DAYS));
const r5 = sched.liveRoute('2027-01-05');
ok(r5.ok && r5.primaryZones.join() === 'Coachella', 'Jan 5 live route is Coachella Valley despite the dedicated SF row', r5);
ok(dates(palm).includes('2027-01-05') && dates(desert).includes('2027-01-05'), 'Palm Springs and Palm Desert are offered Jan 5', { palm: dates(palm), desert: dates(desert) });
ok(!dates(sf).includes('2027-01-05'), 'San Francisco is not offered Jan 5 as a regular route day', dates(sf));
ok(dates(sf).includes('2027-01-13'), 'San Francisco still gets its real Wednesday route', dates(sf));
ok(dates(la).includes('2027-01-04') && !dates(la).includes('2027-01-05'), 'Los Angeles keeps Jan 4 and is not given Jan 5', dates(la));
ok(dates(carmel).includes('2027-01-02') && !dates(carmel).includes('2027-01-05'), 'Carmel keeps Jan 2 and is not given Jan 5', dates(carmel));
ok(!dates(palm).some((d) => d >= '2026-12-20' && d <= '2027-01-01'), 'holiday closure Dec 24–Jan 1 stays closed', dates(palm));
ok(!sched.liveRoute('2026-12-29').ok, 'a dedicated-only holiday-week day is not a public route day', sched.liveRoute('2026-12-29'));
ok(SD.classify(JAN5.routes).has('Coachella') && !SD.classify(JAN5.routes).has('BayWest'), 'classify reads Coachella and ignores the dedicated SF label', [...SD.classify(JAN5.routes)]);

console.log('\n[disagreement and dedicated-only still hide or stay closed]');
{
  const s2 = clone(BASE_DAYS);
  s2['2027-01-05'].routes = ['Coachella Valley', 'Los Angeles'];
  useSheet(s2);
  ok(!sched.liveRoute('2027-01-05').ok && sched.liveRoute('2027-01-05').reason === 'route rows disagree', 'two real routes for different areas still hide the date', sched.liveRoute('2027-01-05'));
  ok(!dates(palm).includes('2027-01-05') && !dates(la).includes('2027-01-05'), 'genuine disagreement still offers neither area');
}
{
  const s2 = clone(BASE_DAYS);
  s2['2027-01-05'] = { routes: [DED_SF], jobRows: 2, off: false, offWhy: '', stops: [] };
  useSheet(s2);
  ok(!sched.liveRoute('2027-01-05').ok, 'a day whose only route text is a dedicated trip is not a public route day', sched.liveRoute('2027-01-05'));
  ok(!dates(sf).includes('2027-01-05') && !dates(palm).includes('2027-01-05'), 'dedicated-only Jan 5 is not offered to SF or Coachella');
}

console.log('\n[server: CAD + Paloma\'s]');
(async () => {
  const fx = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cad-ded-route-')), 'sheet-days.json');
  fs.writeFileSync(fx, JSON.stringify({ days: BASE_DAYS }));
  const PORT = 5200 + Math.floor(Math.random() * 80), BASE = `http://127.0.0.1:${PORT}`;
  const child = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT, STORAGE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'cad-ded-route-srv-')), SHEET_DAYS_FIXTURE: fx, TEST_MODE: '1', SKIP_GEOCODE: '1', BASE_URL: BASE, NODE_ENV: 'test', DATE_GUARD: 'legacy' },
    stdio: 'ignore',
  });
  const post = async (u, b) => { const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  try {
    for (let i = 0; i < 60; i++) { try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
    const ITEM = { id: 'pcA', type: 'painting', description: 'Canvas', w: '30', h: '24', d: '2', framed: 'no', value: '1000', photos: [], hangHeight: 'standard', crateStatus: 'not_sure' };
    const site = (a) => ({ ...a, sameAsMe: true, contactName: 'Route Tester', contactPhone: '4155550123', contactRole: '' });
    const cadBody = (pu, de) => ({ service: 'pickup_delivery', leg: 'pairs', items: [{ ...ITEM }], pickup: site(pu), dropoff: site(de) });
    const cadPs = await post('/api/availability', cadBody(palm, desert));
    const cadDays = ((cadPs.j && cadPs.j.days) || []).map((d) => d.date);
    ok(cadPs.status === 200 && cadDays.includes('2027-01-05'), 'CAD /api/availability offers 2027-01-05 for Palm Springs / Coachella Valley', cadDays);
    ok(((cadPs.j && cadPs.j.dedicatedWhy && cadPs.j.dedicatedWhy.pickup) || {})['2027-01-05'] !== 'Our team’s schedule for Tue, Jan 5 isn’t set yet.', 'CAD dedicatedWhy no longer says Jan 5 is unset', cadPs.j && cadPs.j.dedicatedWhy && cadPs.j.dedicatedWhy.pickup && cadPs.j.dedicatedWhy.pickup['2027-01-05']);
    const cadSf = await post('/api/availability', cadBody(sf, sf));
    const sfDays = ((cadSf.j && cadSf.j.days) || []).map((d) => d.date);
    ok(cadSf.status === 200 && !sfDays.includes('2027-01-05') && sfDays.includes('2027-01-13'), 'CAD does not offer Jan 5 for San Francisco', sfDays);
    const cadLa = await post('/api/availability', cadBody(la, la));
    const laDays = ((cadLa.j && cadLa.j.days) || []).map((d) => d.date);
    ok(laDays.includes('2027-01-04') && !laDays.includes('2027-01-05'), 'CAD Los Angeles availability is unchanged for Jan 4 / Jan 5', laDays);
    ok(!cadDays.some((d) => d >= '2026-12-24' && d <= '2027-01-01'), 'CAD holiday closures stay closed', cadDays);

    const pal = (delivery) => ({ placedBy: { name: 'Arnie' }, pickupLocation: 'salinas', courtesy: false, items: [{ name: 'Table Lamp', kind: 'Table Lamp', size: 'medium', value: 400, qty: 1 }], delivery: { name: 'Pat Client', phone: '(831) 555-0123', email: 'pat@example.com', state: 'CA', notes: 'ded-route', ...delivery }, access: { mode: 'ground' } });
    const palPs = pal({ street: '100 N Palm Canyon Dr', city: 'Palm Springs', zip: '92262' });
    const pu = await post('/api/palomas/availability', { ...palPs, leg: 'pickup' });
    const puDate = pu.j && pu.j.days && pu.j.days[0] && pu.j.days[0].date;
    const de = await post('/api/palomas/availability', { ...palPs, leg: 'dropoff', pickupDate: puDate || '2027-01-02' });
    const deDays = ((de.j && de.j.days) || []).map((d) => d.date);
    ok(de.status === 200 && deDays.includes('2027-01-05'), "Paloma's /api/palomas/availability offers 2027-01-05 for Palm Springs delivery", { puDate, deDays });
    const palSf = pal({ street: '2100 Pacific Ave', city: 'San Francisco', zip: '94123' });
    const deSf = await post('/api/palomas/availability', { ...palSf, leg: 'dropoff', pickupDate: puDate || '2027-01-02' });
    const sfDe = ((deSf.j && deSf.j.days) || []).map((d) => d.date);
    ok(!sfDe.includes('2027-01-05'), "Paloma's does not offer Jan 5 for San Francisco delivery", sfDe);
  } finally {
    child.kill();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
