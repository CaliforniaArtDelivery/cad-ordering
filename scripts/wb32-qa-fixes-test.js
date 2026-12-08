/**
 * WB-32 (Dec 7 2026) QA fixes, against the read-only real-sheet snapshot (scripts/fixtures, via audit-2027-dates):
 *  A. Cross-area pairing: a pickup whose delivery area is always served EARLIER in the week (LA Mondays vs SF Wednesdays) is still
 *     offered when no later pickup day reaches the same delivery. The live site offered SF -> LA only on Wed Jun 2 2027.
 *  B. Samantha's rule stays: Saturday Carmel is not paired with an Emeryville delivery when a later Carmel day fits it.
 *  C. Size checks: 0 in. is invalid, and every bad side has its own message.
 *   node scripts/wb32-qa-fixes-test.js
 */
process.env.NODE_ENV = process.env.NODE_ENV === 'production' ? 'test' : (process.env.NODE_ENV || 'test');
const fails = []; const ok = (c, m, extra) => { if (!c) fails.push(m); console.log(c ? '  ok  :' : '  FAIL:', m, !c && extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); };
(async () => {
  const { digest } = await require('./audit-2027-dates').run({ quiet: true });
  // The Nov 29 snapshot had no LA stops on Mon Jan 4 2027; the live sheet now does. Use Jan 11's LA route text for Jan 4.
  digest.days['2027-01-04'] = JSON.parse(JSON.stringify(digest.days['2027-01-11']));
  require('../lib/sheet-days')._setForTests(digest.days);
  const S = require('../lib/scheduling');
  const A = (street, city, zip) => ({ street, city, zip, state: 'CA' });
  const SF = A('1 Dr Carlton B Goodlett Pl', 'San Francisco', '94102'), LA = A('200 N Spring St', 'Los Angeles', '90012');
  const OC = A('1 Civic Center Plaza', 'Irvine', '92606'), SDg = A('1600 Pacific Hwy', 'San Diego', '92101');
  const carmel = A('100 Ocean Ave', 'Carmel', '93921'), emery = A('1230 65th St', 'Emeryville', '94608');
  const from = new Date('2026-12-07T20:00:00Z');
  const pu = (p, d) => S.availablePickupDays(p, d, { from, order: {} }).map((x) => x.date);
  console.log('\n[A] cross-area pairing');
  const sfla = pu(SF, LA);
  ok(sfla[0] === '2026-12-16', 'SF -> LA: first pickup is Wed Dec 16 2026 (was only Jun 2 2027)', sfla);
  ok(S.availableDeliveryDays(LA, SF, '2026-12-16', {}).some((d) => d.date === '2027-01-04'), 'SF Dec 16 pickup pairs with LA Mon Jan 4 delivery');
  ok(pu(OC, LA).length >= 6 && pu(OC, LA)[0] === '2026-12-10', 'OC -> LA: Thu Dec 10 and later OC days offered', pu(OC, LA));
  ok(pu(OC, SDg).length >= 6, 'OC -> SD: OC days offered (was none)', pu(OC, SDg));
  ok(pu(SF, SF)[0] === '2026-12-16', 'SF -> SF unchanged');
  // The ordering page sends a full order (service + items), and a standard 1-piece Pickup + Delivery counts as a "quick stop" on
  // Friday SF; that last-resort stop must not count as a later pickup day (live SF -> LA still offered only Jun 2 2027).
  const items = [{ type: 'painting', w: 24, h: 36, d: 2 }];
  for (const svc of ['pickup_delivery', 'delivery_install']) {
    const o = { service: svc, pickup: SF, dropoff: LA, items };
    const pd = S.availablePickupDays(SF, LA, { from, order: o }).map((x) => x.date);
    ok(pd[0] === '2026-12-16' && pd.length >= 6, `${svc} with a full order: SF -> LA offers Dec 16 and later SF days`, pd);
    const o2 = { service: svc, pickup: OC, dropoff: SDg, items };
    ok(S.availablePickupDays(OC, SDg, { from, order: o2 }).length >= 6, `${svc} with a full order: OC -> SD offered`);
  }
  console.log('\n[B] Samantha rule kept');
  ok(!pu(carmel, emery).includes('2026-12-19'), 'Sat Dec 19 Carmel not paired with Emeryville (a Tue Carmel pickup fits the same delivery)', pu(carmel, emery));
  ok(pu(carmel, emery).includes('2026-12-15'), 'Tue Dec 15 Carmel offered for Emeryville');
  ok(S.vanAlreadyPassedDelivery('2026-12-16', LA, {}) === true, 'legacy call without the pickup keeps the same-week rule');
  console.log('\n[C] size checks');
  const V = require('../public/validate');
  ok(V.dimState({ type: 'painting', h: '0' }, 'h') === 'invalid', '0 in. is invalid');
  ok(V.dimState({ type: 'painting', w: '-5' }, 'w') === 'invalid', '-5 is invalid');
  ok(/over 1000/.test(V.dimMessage({ type: 'painting', d: '99999' }, 'd') || ''), '99999 has its own message');
  ok(V.dimMessage({ type: 'painting', w: '24' }, 'w') === null, 'a good side has no message');
  console.log('\n[D] browse range: every pair reaches 6+ months (Chad, Dec 7 2026)');
  const cfg = require('../config').scheduling; const SAC = A('1315 10th St', 'Sacramento', '95814');
  const REG = { SD: SDg, OC, LA, Carmel: carmel, SF, Sac: SAC };
  const SIX = '2027-06-07';
  const gapDays = (l0) => gapOf(l0.filter((x) => x <= '2027-07-07')); // first 6-7 months: no skipped month (Nov 2027 holidays leave a longer gap later)
  const gapOf = (l) => l.slice(1).reduce((m, d, i) => Math.max(m, (Date.parse(d) - Date.parse(l[i])) / 864e5), 0);
  for (const [pn, p] of Object.entries(REG)) for (const [dn, d] of Object.entries(REG)) {
    const o = { service: 'pickup_delivery', pickup: p, dropoff: d, items };
    const puL = S.availablePickupDays(p, d, { from, order: o, count: cfg.browseCount }).map((x) => x.date);
    const delL = S.availableDeliveryDays(d, p, puL[0], o, cfg.browseCount).map((x) => x.date);
    const lastPair = S.availableDeliveryDays(d, p, puL[puL.length - 1], o, cfg.browseCount).length;
    const sorted = (l) => l.every((x, i) => !i || l[i - 1] < x);
    ok(puL.length > cfg.showDays && puL[puL.length - 1] >= SIX && sorted(puL) && gapDays(puL) <= 35, `${pn} -> ${dn} pickups: ${puL.length} dates, nearest ${puL[0]}, last ${puL[puL.length - 1]}, longest gap ${gapDays(puL)} d`, puL);
    ok(delL.length > cfg.showDays && delL[delL.length - 1] >= SIX && sorted(delL) && gapDays(delL) <= 35 && lastPair >= 1, `${pn} -> ${dn} deliveries (after first pickup): ${delL.length} dates, last ${delL[delL.length - 1]}; last pickup still pairs`, delL);
  }
  console.log('\n[E] date picker window: 1 month by default, +1 month per "See more dates", stops at ~6 months (Chad, Dec 7 2026 6:53 PM PT)');
  const VW = require('../public/validate');
  ok(VW.addMonthsISO('2026-12-07', 1) === '2027-01-07' && VW.addMonthsISO('2026-12-07', 6) === '2027-06-07' && VW.addMonthsISO('2026-08-31', 6) === '2027-02-28', 'addMonthsISO (incl. month-end clamp)');
  for (const [pn, p] of Object.entries(REG)) for (const [dn, d] of Object.entries(REG)) {
    const o = { service: 'pickup_delivery', pickup: p, dropoff: d, items };
    const puL = S.availablePickupDays(p, d, { from, order: o, count: cfg.browseCount });
    const delL = S.availableDeliveryDays(d, p, puL[0].date, o, cfg.browseCount);
    for (const [col, list] of [['pickup', puL], ['delivery', delL]]) {
      const steps = [0, 1, 2, 3, 4, 5].map((x) => VW.monthWindow(list, { today: '2026-12-07', extraMonths: x }));
      const first = steps[0].list.map((x) => x.date), lastSix = steps[5].list.map((x) => x.date);
      const nearestFirst = first.every((x, i) => !i || first[i - 1] < x) && first[0] === list[0].date;
      const within = first.filter((x) => x > '2027-01-07').length; // only the "at least 3 pickable" fill may pass the month
      const grows = steps.every((w, i) => !i || w.list.length >= steps[i - 1].list.length) && steps.slice(1).some((w, i) => w.list.length > steps[i].list.length);
      ok(nearestFirst && first.length >= 1 && (within === 0 || first.filter((x) => x <= '2027-01-07').length < 1) && lastSix[lastSix.length - 1] <= '2027-06-07' && lastSix[lastSix.length - 1] >= '2027-05-07' && !steps[5].more && steps[0].more && grows, `${pn} -> ${dn} ${col}: ${first.length} dates by default (to ${first[first.length - 1]}), ${lastSix.length} at the cap (to ${lastSix[lastSix.length - 1]}), button gone at the cap`, { first, lastSix: lastSix.slice(-3) });
    }
  }
  console.log(fails.length ? `\n${fails.length} FAILED` : '\nall WB-32 checks passed');
  process.exit(fails.length ? 1 : 0);
})();
