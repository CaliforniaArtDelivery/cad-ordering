/**
 * 2027 date audit (Chad / Samantha, Nov 29 2026). Runs the UNCHANGED apps-script/Code.gs `days` digest (mock bridge) over a
 * read-only snapshot of the real SCHEDULE 2026 (December rows) and the new SCHEDULE 2027 tab, then asks the site's own date code
 * which dates it offers per area from Dec 20 2026 through Mar 31 2027, and compares every date with the sheet's column E route.
 *   node scripts/audit-2027-dates.js            (prints the table; exits 1 on any mismatch)
 * Fixtures: scripts/fixtures/real-schedule-2026-dec.json, real-schedule-2027.json (Driver and Update Notes blanked).
 */
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
const fs = require('fs'); const path = require('path');
const { startBridge } = require('./mock-bridge');
const FROM = process.env.AUDIT_FROM || '2026-12-20', TO = process.env.AUDIT_TO || '2027-03-31';
const AREAS = [ // one test address per customer area
  ['San Francisco', 'San Francisco', '94123'], ['San Jose', 'San Jose', '95112'], ['Marin', 'San Rafael', '94901'], ['Healdsburg', 'Healdsburg', '95448'],
  ['Carmel', 'Carmel-by-the-Sea', '93921'], ['Sacramento', 'Sacramento', '95814'], ['Tahoe', 'South Lake Tahoe', '96150'], ['East Bay', 'Oakland', '94612'],
  ['Napa', 'Napa', '94559'], ['Los Angeles', 'Los Angeles', '90069'], ['Santa Barbara', 'Santa Barbara', '93101'], ['Coachella', 'Palm Desert', '92260'],
  ['San Diego', 'San Diego', '92101'], ['Orange County', 'Irvine', '92618'], ['SLO / Pismo', 'San Luis Obispo', '93401'], ['Fresno', 'Fresno', '93721'],
];
// What column E says, area by area (the words Samantha uses; the Route Legend 2027 tab has the same texts).
const SAYS = [
  ['San Francisco', /\bSF\b|San Francisco/], ['San Jose', /San Jose/], ['Marin', /Marin/], ['Healdsburg', /Healdsburg/], ['Carmel', /Carmel/],
  ['Sacramento', /Sacramento/], ['Tahoe', /Tahoe/], ['East Bay', /East Bay/], ['Napa', /Napa/], ['Los Angeles', /\bLA\b|Los Angeles|Hollywood/],
  ['Santa Barbara', /\bSB\b|Santa Barbara/], ['Coachella', /Coachella/], ['San Diego', /San Diego/], ['Orange County', /Orange County|\bOC\b/],
  ['SLO / Pismo', /SLO|Pismo/], ['Fresno', /Fresno/],
];
const days = (a, b) => { const out = []; for (let t = Date.parse(a + 'T12:00:00Z'); t <= Date.parse(b + 'T12:00:00Z'); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10)); return out; };

const APPROVED_RULES = { 'wed-eastbay-return': /Healdsburg/, 'sat-carmel-south': /Carmel/ };
// Independent expectation for the week's region: Route Legend 2027 says weeks alternate starting North the week of Jan 4 2027;
// 2026 alternates from the North week of Nov 16 (config anchor, which matched SCHEDULE 2026 all year).
function expectedRegion(iso) {
  const t = Date.parse(iso + 'T12:00:00Z'), dow = (new Date(t).getUTCDay() + 6) % 7, mon = t - dow * 864e5;
  const base = mon >= Date.parse('2027-01-04T12:00:00Z') ? Date.parse('2027-01-04T12:00:00Z') : Date.parse('2026-11-16T12:00:00Z');
  return Math.round((mon - base) / (7 * 864e5)) % 2 === 0 ? 'NorCal' : 'SoCal';
}
async function digest() {
  const r26 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'real-schedule-2026-dec.json'), 'utf8')).rows;
  const r27 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'real-schedule-2027.json'), 'utf8')).rows;
  const bridge = await startBridge({ seed: r26 });
  bridge.book._mk('SCHEDULE 2027', r27, 1573, 35) // real tab: 1573 rows x 35 columns (A..AI);
  const r = await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ action: 'days', secret: bridge.secret }) });
  const j = await r.json(); await bridge.close();
  if (!j.ok) throw new Error('days digest failed: ' + j.error);
  return j;
}
async function run({ quiet = false } = {}) {
  const j = await digest();
  const SD = require('../lib/sheet-days'); SD._setForTests(j.days);
  const S = require('../lib/scheduling');
  const offered = {}; // iso -> [area]
  for (const [name, city, zip] of AREAS) {
    const addr = { street: '100 Main St', city, zip, state: 'CA' };
    const list = S.availableDays(addr, { from: new Date(FROM + 'T20:00:00Z'), leadTime: 0, count: 400, quickStops: 'all' });
    list.filter((d) => d.date >= FROM && d.date <= TO).forEach((d) => {
      const rule = (d.enRoute || d.quickStop) ? S.enRouteRuleFor(addr, d.date) : null;
      (offered[d.date] = offered[d.date] || []).push({ name, rule: rule && rule.id, text: name + (d.quickStop ? ' (quick stop)' : d.enRoute ? ' (en route)' : '') });
    });
  }
  const rows = [], fails = [];
  for (const iso of days(FROM, TO)) {
    const d = j.days[iso] || {};
    const route = (d.routes || []).join(' | ');
    const offers = offered[iso] || [];
    const site = offers.map((o) => o.text);
    const named = new Set(SAYS.filter(([, re]) => re.test(route)).map(([n]) => n));
    const region = site.length ? S.dayInfo(new Date(iso + 'T12:00:00Z')).region : '';
    const problems = [];
    if (site.length && (d.off || !route)) problems.push('offered but the sheet has ' + (d.off ? 'an off / holiday mark' : 'no route'));
    const notes = [];
    offers.forEach((o) => {
      if (named.has(o.name)) return;
      // Owner-approved standing rules that add a stop the route text does not name (config.scheduling.enRoute):
      // Wednesday evening East Bay quick stop (Chad t2098u) and the Saturday south-bound Carmel stops (Chad t2098u).
      if (APPROVED_RULES[o.rule] && APPROVED_RULES[o.rule].test(route)) { notes.push(`${o.name}: ${o.rule} (approved rule)`); return; }
      problems.push(`${o.name} offered but not on the sheet route`);
    });
    if (site.length && /unless confirmed|no stops/i.test(route)) problems.push('offered but the sheet says no stops unless confirmed');
    const want = expectedRegion(iso);
    if (site.length && want && region !== want) problems.push(`region ${region} but the sheet / Route Legend week is ${want}`);
    rows.push({ iso, route: route || (d.off ? '(off)' : '(no route)'), off: !!d.off, site, region, problems, notes });
    if (problems.length) fails.push({ iso, route, site, problems });
  }
  if (!quiet) {
    console.log(`tabs read by the digest: ${j.tabs.join(', ')}`);
    for (const r of rows) console.log(`${r.iso} ${new Date(r.iso + 'T12:00:00Z').toUTCString().slice(0, 3)} | ${r.site.length ? (r.region + ': ' + r.site.join(', ')) : '—'} | sheet: ${r.route.slice(0, 90)}${r.notes.length ? '  [' + r.notes.join('; ') + ']' : ''}${r.problems.length ? '  <<< FAIL: ' + r.problems.join('; ') : ''}`);
    console.log(fails.length ? `\n${fails.length} mismatching date(s)` : '\nno mismatches');
  }
  return { rows, fails, digest: j };
}
module.exports = { run, AREAS, SAYS };
if (require.main === module) run().then((r) => process.exit(r.fails.length ? 1 : 0)).catch((e) => { console.error(e); process.exit(2); });
