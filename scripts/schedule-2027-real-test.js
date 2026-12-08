/**
 * SCHEDULE 2027 connection (Nov 29 2026), against read-only snapshots of the real SCHEDULE 2026 (December) and SCHEDULE 2027 tabs:
 *  A. Date audit Dec 20 2026 - Mar 31 2027 (scripts/audit-2027-dates.js): every offered date / area / region matches the sheet.
 *  B. Writes: with only LIVE_SPREADSHEET_ID + LIVE_TAB_NAME=SCHEDULE 2026 set (the v7 bridge), a 2027 order lands on SCHEDULE 2027
 *     inside its own date block and a 2026 order stays on SCHEDULE 2026; the test copy is untouched. All in the mock bridge.
 *   node scripts/schedule-2027-real-test.js
 */
process.env.NODE_ENV = process.env.NODE_ENV === 'production' ? 'test' : (process.env.NODE_ENV || 'test');
const fs = require('fs'), path = require('path');
const fails = []; const ok = (c, m, extra) => { if (!c) fails.push(m); console.log(c ? '  ok  :' : '  FAIL:', m, !c && extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); };
const { startBridge } = require('./mock-bridge');
const A = (street, city, zip, x = {}) => ({ street, city, zip, state: 'CA', contactName: 'Pat Contact', contactPhone: '9165550110', accessMode: 'ground', fits: 'yes', contactRole: 'Homeowner', ...x });

(async () => {
  console.log('\n[A] date audit vs the real sheet');
  const audit = require('./audit-2027-dates');
  const { rows, fails: af, digest } = await audit.run({ quiet: true });
  ok(digest.tabs.includes('SCHEDULE 2026') && digest.tabs.includes('SCHEDULE 2027'), 'digest reads SCHEDULE 2026 and SCHEDULE 2027', digest.tabs);
  ok(af.length === 0, 'no mismatching dates', af.slice(0, 5));
  const at = (iso) => rows.find((r) => r.iso === iso) || {};
  ok(rows.filter((r) => r.iso <= '2026-12-31' && r.site.length).length === 0, 'Dec 20-31 2026: nothing offered (SCHEDULE 2026 has only holiday / office rows)');
  ok(!at('2027-01-04').site.length, 'Mon Jan 4 2027 ("no stops unless confirmed") not offered');
  ok(at('2027-01-05').region === 'NorCal' && at('2027-01-05').site.join() === 'Carmel', 'Tue Jan 5: Carmel, North week (Route Legend: North from Jan 4)', at('2027-01-05'));
  ok(at('2027-01-11').region === 'SoCal' && at('2027-01-11').site.join() === 'Los Angeles', 'Mon Jan 11: Los Angeles, South week', at('2027-01-11'));
  ok(!at('2027-01-08').site.some((s) => /Marin|Healdsburg/.test(s)), 'Fri Jan 8: no Marin / Healdsburg (not on "SF/Silicon Valley (late & if quick)")', at('2027-01-08').site);
  ok(at('2027-01-08').site.includes('San Francisco (quick stop)') && at('2027-01-08').site.includes('San Jose (quick stop)'), 'Fri Jan 8: SF + San Jose late quick stops kept', at('2027-01-08').site);
  ok(!at('2027-01-01').site.length, 'New Year\'s Day not offered');
  // Chad t2180u: MLK (Mon Jan 18) and Presidents' Day (Mon Feb 15) run. Same route and week as a normal
  // LA/SB Monday on a North week (e.g. Mon Feb 1): "LA (all day)/SB (late afternoon/evening)".
  const laSbMon = (iso) => at(iso).region === 'NorCal' && at(iso).site.join(', ') === 'Los Angeles, Santa Barbara (en route)';
  ok(laSbMon('2027-02-01'), 'Mon Feb 1 (normal LA/SB Monday on a North week): Los Angeles + Santa Barbara', at('2027-02-01'));
  ok(laSbMon('2027-01-18'), 'Mon Jan 18 (MLK, confirmed): same LA/SB route and NorCal week as Feb 1', at('2027-01-18'));
  ok(laSbMon('2027-02-15'), 'Mon Feb 15 (Presidents\' Day, confirmed): same LA/SB route and NorCal week as Feb 1', at('2027-02-15'));
  ok(at('2027-03-31').site.includes('San Francisco'), 'Wed Mar 31: Bay Area route offered');

  console.log('\n[B] 2027 writes go to SCHEDULE 2027 (v7 bridge props)');
  const r26 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'real-schedule-2026-dec.json'), 'utf8')).rows;
  const r27 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'real-schedule-2027.json'), 'utf8')).rows;
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const bridge = await startBridge({ seed: copy(r26) });
  const LIVE = 'live-schedule-id';
  const live = bridge.addBook(LIVE, copy(r26));
  live._mk('SCHEDULE 2027', copy(r27), 1573, 35);
  bridge.props.LIVE_SPREADSHEET_ID = LIVE; bridge.props.LIVE_TAB_NAME = 'SCHEDULE 2026';
  ok(!bridge.props.LIVE_YEAR_TABS, 'no LIVE_YEAR_TABS property set (not needed)');
  const call = async (b) => (await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ secret: bridge.secret, ...b }) })).json();
  const rowsOf = (book, tab, id) => { const sh = book.getSheetByName(tab); return sh ? sh.cells.map((r, i) => ({ r, n: i + 1 })).filter(({ r }) => String(r[9] || '').includes(`ONLINE ORDER ${id} `)) : []; };
  const SS = require('../lib/sheets-sync'), SCH = require('../lib/schedule');
  const order = (id, date) => ({ id, createdAt: '2026-11-29T20:00:00Z', service: 'pickup_delivery', contact: { name: 'Pat Sample', email: 'pat.sample@gmail.com', phone: '(916) 441 0100', clientType: 'Collector' },
    pickup: A('1 Capitol Mall', 'Sacramento', '95814', { sameAsMe: true, contactName: 'Pat Sample', contactPhone: '9164410100' }), dropoff: A('500 J St', 'Sacramento', '95814', { contactName: 'Ray Recipient', contactPhone: '9164410101' }),
    items: [{ type: 'painting', w: 30, h: 40, d: 2, value: 2000, weight: 20 }], schedule: { date, deliveryDate: date, timePref: 'late_morning' },
    payer: 'me', quote: { total: 300, dueNow: 300, paymentPlan: 'full' }, payment: { status: 'paid', amount: 300, method: 'stripe_card' }, emails: [] });
  let j = await call({ ...SS.payloadFor(order('CAD-Y27', '2027-01-07'), 'confirmed'), test: false, live: true });
  const y27 = rowsOf(live, 'SCHEDULE 2027', 'CAD-Y27');
  ok(j.ok && y27.length === 2 && rowsOf(live, 'SCHEDULE 2026', 'CAD-Y27').length === 0, `2027 order: 2 rows on SCHEDULE 2027 (rows ${y27.map((x) => x.n).join(', ')}), none on 2026`, j);
  const sh27 = live.getSheetByName('SCHEDULE 2027');
  const dateOf = (n) => String(sh27.cells[n - 1] && sh27.cells[n - 1][1] || '');
  ok(y27.length && y27.every(({ r }) => /Jan 7/.test(String(r[1]))) && /Jan 7/.test(dateOf(y27[0].n - 1)), 'rows sit inside the Thu Jan 7 block', y27.map(({ r, n }) => [n, r[1], dateOf(n - 1)]));
  ok(y27.every(({ r }) => !/TEST ORDER/.test(String(r[9]))), 'no TEST ORDER tag on the live tab');
  ok(rowsOf(bridge.book, 'SCHEDULE 2027', 'CAD-Y27').length === 0 && rowsOf(bridge.book, 'SCHEDULE 2026', 'CAD-Y27').length === 0, 'test copy untouched');
  j = await call({ ...SS.payloadFor(order('CAD-Y26', '2026-12-17'), 'confirmed'), test: false, live: true });
  const y26 = rowsOf(live, 'SCHEDULE 2026', 'CAD-Y26');
  ok(j.ok && y26.length === 2 && rowsOf(live, 'SCHEDULE 2027', 'CAD-Y26').length === 0, '2026 order (Thu Dec 17): rows on SCHEDULE 2026, none on 2027', j);
  ok(y26.length && y26.every(({ r }) => String(r[1]) === SCH.teamDate('2026-12-17') || /Dec 17/.test(String(r[1]))), 'on its Dec 17 date', y26.map(({ r }) => r[1]));
  await bridge.close();

  console.log('\n[C] LIVE_PAYMENTS off: orders go to the TEST COPY, whose only tab is "TEST SCHEDULE 2026"');
  const tb = await startBridge({ seed: copy(r26) });
  const tsh = tb.book.getSheetByName('SCHEDULE 2026'); tsh.name = 'TEST SCHEDULE 2026';
  const tcall = async (b) => (await fetch(tb.url, { method: 'POST', body: JSON.stringify({ secret: tb.secret, ...b }) })).json();
  j = await tcall({ ...SS.payloadFor(order('CAD-T27', '2027-01-07'), 'confirmed'), test: true });
  ok(!j.ok && /TEST SCHEDULE 2027/.test(j.error || ''), 'without a "TEST SCHEDULE 2027" tab a 2027 order is not written (site retries + alerts)', j);
  tb.book._mk('TEST SCHEDULE 2027', copy(r27), 1573, 35);
  j = await tcall({ ...SS.payloadFor(order('CAD-T27', '2027-01-07'), 'confirmed'), test: true });
  ok(j.ok && rowsOf(tb.book, 'TEST SCHEDULE 2027', 'CAD-T27').length === 2, 'with a "TEST SCHEDULE 2027" tab (copy of SCHEDULE 2027) it lands there', j);
  await tb.close();

  console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL PASSED');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
