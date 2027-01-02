/**
 * Dedicated charge = added driving only (Chad, Dec 30 2026).
 * Same-day dedicated pickup and delivery are one loop from wherever the team will be, never two home round trips.
 * Week base: San Jose on NorCal weeks, Irvine Spectrum on SoCal weeks, or that day's route when closer.
 *   node scripts/dedicated-detour-test.js
 */
process.env.NODE_ENV = process.env.NODE_ENV === 'production' ? 'test' : (process.env.NODE_ENV || 'test');
delete process.env.SHEET_DAYS_FIXTURE;

const F = require('../lib/dedicated-fee');
const { quote } = require('../lib/pricing');
const SD = require('../lib/sheet-days');
const holds = require('../lib/holds');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok  :', m); } else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 700) : ''); } };

// SCHEDULE 2027: week of Jan 4 is South; week of Jan 11 is North (Route Legend 2027).
const DAYS = {
  '2027-01-04': { routes: ['Los Angeles'], jobRows: 6, off: false, offWhy: '', stops: [] },
  '2027-01-05': { routes: ['Coachella Valley', 'Dedicated: San Francisco (Caldwell Snyder SF → Pacific Heights)'], jobRows: 4, off: false, offWhy: '', stops: [{ town: 'Palm Springs', type: 'PU', win: '', at: '' }, { town: 'San Francisco', type: 'PU', win: '', at: '' }, { town: 'San Francisco', type: 'DEL', win: '', at: '' }] },
  '2027-01-06': { routes: ['San Diego County'], jobRows: 5, off: false, offWhy: '', stops: [] },
  '2027-01-07': { routes: ['Orange County'], jobRows: 2, off: false, offWhy: '', stops: [] },
  '2027-01-08': { routes: ['Off day/OC overflow day if needed/farther out only if big job'], jobRows: 0, off: true, offWhy: 'Off day', stops: [] },
  '2027-01-11': { routes: ['LA (all day)/SB (late afternoon/evening) stay night bet Central & Carmel'], jobRows: 6, off: false, offWhy: '', stops: [] },
  '2027-01-12': { routes: ['Carmel'], jobRows: 5, off: false, offWhy: '', stops: [{ town: 'Salinas', type: 'PU', win: '', at: '' }] },
  '2027-01-13': { routes: ['Silicon Valley → SF → Marin → Healdsburg → San Jose'], jobRows: 4, off: false, offWhy: '', stops: [{ town: 'San Francisco', type: 'PU', win: '', at: '' }] },
  '2027-01-14': { routes: ['Sacramento & surrounding areas (priority) — East Bay only if quick / en route'], jobRows: 3, off: false, offWhy: '', stops: [] },
};
SD._setForTests(DAYS);
holds._reset();

const site = (street, city, zip) => ({ street, city, state: 'CA', zip, country: 'United States', sameAsMe: true, contactName: 'Dehoff', contactPhone: '4155550123', contactRole: '' });
const ITEM = { id: 'p1', type: 'painting', description: 'Framed painting', w: '43', h: '55', d: '2', framed: 'yes', frameType: 'medium', value: '5000', photos: [], hangHeight: 'standard', crateStatus: 'not_sure' };
const dehoff = (extra = {}) => ({
  service: 'delivery_install',
  items: [{ ...ITEM }],
  pickup: site('341 Sutter St', 'San Francisco', '94108'),
  dropoff: site('2324 Vallejo St', 'San Francisco', '94123'),
  contact: { name: 'Dehoff', email: 'dehoff@example.com', phone: '4155550123', company: '', clientType: 'Collector' },
  heard: { repeatAnswer: 'yes', repeatClient: true },
  payer: 'me',
  schedule: { date: '2027-01-12', window: '', timePref: 'none', timeNote: '', deliveryLater: true, deliveryDate: '2027-01-12', deliveryTimePref: 'none', deliveryTimeNote: '' },
  ...extra,
});

console.log('\n[Dehoff: same-day dedicated pickup and delivery, NorCal week from San Jose]');
const homeBoth = dehoff({ dedicated: true, dedicatedPickup: true, dedicatedDelivery: true });
const homeFee = F.fees(homeBoth);
const homeBase = quote(dehoff());
const homeQuote = quote(homeBoth);
ok(homeFee.hours === 2.5 && homeFee.fee === 250, 'Dehoff dedicated loop is 2.5 h / $250, not two 2.5 h trips', homeFee);
ok(homeFee.sides.length === 2 && homeFee.sides.every((s) => /San Jose|Carmel|Salinas/.test(s.from) && s.shared), 'both Dehoff sides share one NorCal-week run', homeFee.sides);
ok(/San Jose/.test(homeFee.sides[0].from), 'Jan 12 Carmel day still starts the SF loop from San Jose, which is closer than Carmel', homeFee.sides);
ok(homeQuote.total === homeBase.total + 250, `Dehoff total is on-route $${homeBase.total} + $250 dedicated = $${homeQuote.total}`, { base: homeBase.total, total: homeQuote.total, lines: homeQuote.lines });
ok(homeBase.lines.some((l) => /Painting delivery/.test(l.label) && l.amount === 200) && homeBase.lines.some((l) => /installation/.test(l.label)) && homeBase.lines.some((l) => /Framed installation surcharge \(added\)/.test(l.label)) && homeBase.lines.some((l) => /Declared Value Protection/.test(l.label) && l.amount === 50), 'on-route price still has item, install, frame handling, and 1% Declared Value Protection', homeBase.lines);
ok(homeQuote.lines.some((l) => /Declared Value Protection/.test(l.label) && l.amount === 50) && homeQuote.total === 675, 'Dehoff dedicated total is $675 ($200 + $100 install + $75 frame + $250 dedicated + $50 Declared Value Protection)', { total: homeQuote.total, lines: homeQuote.lines });
ok(!/dedicated trip|\/h|per hour|hours|hub|Gradell/i.test(homeQuote.lines.map((l) => l.label).join(' ')), 'customer quote still hides the dedicated breakdown', homeQuote.lines);

console.log('\n[Dehoff addresses on the real Jan 5 SoCal / Coachella day: one loop, not two]');
const jan5 = dehoff({ dedicated: true, dedicatedPickup: true, dedicatedDelivery: true, schedule: { date: '2027-01-05', deliveryDate: '2027-01-05', deliveryLater: true, timePref: 'none', deliveryTimePref: 'none' } });
const jan5Fee = F.fees(jan5);
const jan5Pu = F.sideHours(jan5.pickup, '2027-01-05');
const jan5De = F.sideHours(jan5.dropoff, '2027-01-05');
ok(jan5Fee.sides.every((s) => s.shared) && jan5Fee.hours < jan5Pu.hours + jan5De.hours, 'Jan 5 dedicated pickup+delivery is one loop, not two separate trips', { jan5Fee, jan5Pu, jan5De });
ok(jan5Fee.hours === jan5Pu.hours, 'Jan 5 loop hours match one SF round trip from that day\'s anchor, not two', { loop: jan5Fee.hours, one: jan5Pu.hours });
ok(jan5Fee.hours >= 12 && jan5Fee.hours <= 14, `Jan 5 Irvine–SF dedicated loop is about 12–14 h, not the old 22 h estimate (${jan5Fee.hours} h)`, jan5Fee);
ok(jan5Fee.fee > 50 && jan5Fee.fee < 1350 && !/san francisco|sf route/i.test(jan5Fee.sides[0].from), 'Jan 5 dedicated SF stops already on the sheet do not collapse the detour to the $50 minimum, and the long-haul overcharge is gone', jan5Fee);
ok(/Irvine|Coachella/i.test(jan5Fee.sides[0].from), 'Jan 5 SoCal week anchors the SF dedicated loop to Irvine or the Coachella route, not San Jose', jan5Fee.sides);
const jan5Quote = quote(jan5);
ok(jan5Quote.total < 1750 && jan5Quote.total === quote(dehoff({ schedule: jan5.schedule })).total + jan5Fee.fee, `Jan 5 dedicated total is on-route plus the corrected dedicated fee ($${jan5Quote.total})`, { total: jan5Quote.total, fee: jan5Fee.fee, lines: jan5Quote.lines });
const rowsFor = (h) => Math.max(1, Math.ceil((h + require('../config').dedicatedTrip.onSiteHours) / require('../config').dedicatedTrip.hoursPerRow));
ok(rowsFor(jan5Fee.hours) < rowsFor(22) && rowsFor(jan5Fee.hours) > rowsFor(homeFee.hours), `Jan 5 capacity still asks for more rows than a regional SF loop, and fewer than the old 22 h estimate (${rowsFor(jan5Fee.hours)} rows)`, { hours: jan5Fee.hours, rows: rowsFor(jan5Fee.hours) });
ok(F.capacityProblem('2027-01-05', jan5Fee.hours) === 'full', 'Jan 5 stays full for this long dedicated loop while the Coachella day already has jobs', { left: SD.capacityLeft('2027-01-05'), hours: jan5Fee.hours });

console.log('\n[near an already-scheduled Bay Area route day]');
const routeBoth = dehoff({ dedicated: true, dedicatedPickup: true, dedicatedDelivery: true, schedule: { date: '2027-01-13', deliveryDate: '2027-01-13', deliveryLater: true, timePref: 'none', deliveryTimePref: 'none' } });
const routeFee = F.fees(routeBoth);
ok(routeFee.fee < homeFee.fee && routeFee.hours < homeFee.hours, `dedicated SF job on the Jan 13 Bay route ($${routeFee.fee}, ${routeFee.hours} h) costs much less than the from-home trip ($${homeFee.fee}, ${homeFee.hours} h)`, { routeFee, homeFee });
ok(/route day|overnight|san francisco|San Jose/i.test(routeFee.sides[0].from), 'Jan 13 starts from the scheduled Bay route, not a second home trip', routeFee.sides);

console.log('\n[single dedicated stop]');
const puOnly = dehoff({ dedicated: true, dedicatedPickup: true, dedicatedDelivery: false });
const deOnly = dehoff({ dedicated: true, dedicatedPickup: false, dedicatedDelivery: true });
const puFee = F.fees(puOnly), deFee = F.fees(deOnly);
ok(puFee.hours === 2.5 && puFee.fee === 250 && puFee.sides.length === 1 && puFee.sides[0].side === 'pickup', 'dedicated pickup only is one San Jose → SF → San Jose detour', puFee);
ok(deFee.hours === 2.5 && deFee.fee === 250 && deFee.sides.length === 1 && deFee.sides[0].side === 'delivery', 'dedicated delivery only is one San Jose → SF → San Jose detour', deFee);
ok(quote(puOnly).total === homeBase.total + 250 && quote(deOnly).total === homeBase.total + 250, 'a single dedicated stop adds that one detour on top of the on-route price');

console.log('\n[dedicated pickup and delivery on different days]');
const split = dehoff({
  dedicated: true, dedicatedPickup: true, dedicatedDelivery: true,
  schedule: { date: '2027-01-12', deliveryDate: '2027-01-14', deliveryLater: true, timePref: 'none', deliveryTimePref: 'none' },
});
const splitFee = F.fees(split);
ok(splitFee.sides.every((s) => !s.shared) && splitFee.sides[0].date !== splitFee.sides[1].date, 'split dedicated sides keep their own dates', splitFee.sides);
ok(splitFee.hours === splitFee.sides[0].hours + splitFee.sides[1].hours && splitFee.hours > homeFee.hours, 'different dedicated days are two separate detours', splitFee);
ok(quote(split).total === homeBase.total + splitFee.fee, 'different-day dedicated total adds both detours once each');

console.log('\n[SoCal week: dedicated job anchors to Irvine, or to that day\'s route if closer]');
const sd = site('1 Market St', 'San Diego', '92101');
const palm = site('100 N Palm Canyon Dr', 'Palm Springs', '92262');
const offDay = F.sideHours(sd, '2027-01-08');
const fromSanJoseWouldBe = (() => {
  const RW = require('../lib/route-windows');
  const cfg = require('../config').dedicatedTrip;
  const sj = cfg.hubs.find((h) => h.region === 'NorCal').ll;
  const me = RW.placeAddress(sd).ll;
  return Math.round(((RW.km(sj, me) * cfg.roadFactor) / cfg.avgKmh) * 2 * 2) / 2;
})();
ok(offDay.from === 'Irvine', 'SoCal off day (Fri Jan 8) anchors a San Diego dedicated stop to the Irvine hub', offDay);
ok(offDay.hours < fromSanJoseWouldBe / 2, `Irvine → San Diego (${offDay.hours} h) is far cheaper than a San Jose start (${fromSanJoseWouldBe} h)`, { offDay, fromSanJoseWouldBe });
const desertDay = F.sideHours(palm, '2027-01-05');
const irvinePalm = F.tripHours([palm], '');
ok(/Coachella|Palm|route day/i.test(desertDay.from), 'Coachella route day anchors a Palm Springs dedicated stop to that day\'s desert route', desertDay);
ok(desertDay.hours < F.sideHours(palm, '2027-01-08').hours, `Palm Springs on the Jan 5 desert route (${desertDay.hours} h) costs less than the Irvine off-day detour`, { desertDay, off: F.sideHours(palm, '2027-01-08') });
const sdLoop = F.fees({
  service: 'pickup_delivery', dedicatedPickup: true, dedicatedDelivery: true,
  pickup: sd, dropoff: site('200 Broadway', 'San Diego', '92101'),
  schedule: { date: '2027-01-08', deliveryDate: '2027-01-08' },
});
ok(sdLoop.sides.every((s) => s.from === 'Irvine' && s.shared) && sdLoop.hours === offDay.hours, 'same-day San Diego dedicated pickup and delivery are one Irvine loop', sdLoop);
ok(irvinePalm.from === 'Irvine' || irvinePalm.hours > 0, 'undated Palm Springs still prices from a hub', irvinePalm);

console.log('\n[regional hours stay put; a longer dedicated trip never costs less]');
ok(F.sideHours({ city: 'Carmel', state: 'CA' }, '').hours === 3, 'Carmel from San Jose stays about 3 h', F.sideHours({ city: 'Carmel' }, ''));
ok(F.sideHours({ city: 'Sacramento', state: 'CA' }, '').hours === 5, 'Sacramento from San Jose stays about 5 h', F.sideHours({ city: 'Sacramento' }, ''));
ok(homeFee.hours === 2.5 && homeFee.fee === 250, 'San Jose to SF stays a 2.5 h / $250 dedicated charge', homeFee);
const fromIrvine = [
  ['Los Angeles', '90012'],
  ['San Diego', '92101'],
  ['Santa Barbara', '93101'],
  ['San Luis Obispo', '93401'],
  ['San Francisco', '94108'],
  ['Sacramento', '95814'],
].map(([city, zip]) => {
  const addr = site('100 Main St', city, zip);
  const trip = F.sideHours(addr, '2027-01-08');
  return { city, hours: trip.hours, fee: F.feeForHours(trip.hours), from: trip.from };
});
ok(fromIrvine.every((x, i) => i === 0 || (x.hours >= fromIrvine[i - 1].hours && x.fee >= fromIrvine[i - 1].fee)), 'a longer dedicated trip never costs less than a shorter one', fromIrvine);
let prevBlend = 0, blendDip = null;
for (let km = 0; km <= 800; km += 1) {
  const h = F.blendHours(km);
  if (h + 1e-9 < prevBlend) { blendDip = { km, h, prevBlend }; break; }
  prevBlend = h;
}
ok(!blendDip, 'blended dedicated leg hours never fall as straight-line distance grows', blendDip);

console.log('\n[cached road routing, when present, prices a long leg from road km]');
const RR = require('../lib/road-route');
const cfg = require('../config').dedicatedTrip;
const irvine = cfg.hubs.find((h) => h.region === 'SoCal').ll;
const sfLl = require('../lib/route-windows').placeAddress(jan5.pickup).ll;
RR._setForTests(irvine, sfLl, { km: 679.2, durationH: 7.86 });
RR._setForTests(sfLl, irvine, { km: 679.2, durationH: 7.86 });
const routedLeg = F.legHours(irvine, sfLl);
ok(Math.abs(routedLeg - 6.792) < 0.02, `a cached Irvine–SF road route prices that long leg from road km (${routedLeg.toFixed(2)} h)`, routedLeg);
RR._resetForTests();
ok(Math.abs(F.legHours(irvine, sfLl) - (require('../lib/route-windows').km(irvine, sfLl) * cfg.longRoadFactor) / cfg.longAvgKmh) < 0.02, 'with no cached route, the long-haul fallback is straight-line × 1.1 at 100 km/h', F.legHours(irvine, sfLl));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
