/**
 * Dedicated trips (Chad, Nov 25 2026, t2069u / t2070u / t2073u; added-driving rule Dec 30 2026). A side (pickup or delivery)
 * can be a dedicated trip: a van and crew just for that stop, on any date that works for the customer (not a route day).
 * The charge is the extra driving CAD would not otherwise do that day, priced from config.dedicatedTrip. Pickup and delivery
 * on the same dedicated date are one loop (anchor → pickup → delivery → anchor), never two separate round trips. Different
 * dedicated dates are separate detours. The anchor is wherever the team will already be: CAD alternates NorCal and SoCal
 * weeks (San Jose home base vs the Irvine Spectrum hub), and a dedicated detour starts from that week's base or from the
 * nearest point on that day's scheduled route when the route is closer. INTERNAL ONLY: the customer sees one total price;
 * the rate, hours, hub and formula are never sent to the browser or written in a customer email.
 */
const config = require('../config');
const SVC = () => require('./pricing').SERVICES;
const D = () => config.dedicatedTrip;

/** Which sides are dedicated. Two-stop services: pickup -> schedule.date, delivery -> schedule.deliveryDate.
 *  One-stop services (install only): the one stop is the delivery side, on schedule.date. Old orders with only `dedicated: true`
 *  are read as every side dedicated. */
function sides(o) {
  const sv = (SVC()[(o && o.service) || 'pickup_delivery']) || {};
  if (!o || sv.shipping) return { pickup: false, delivery: false };
  const legacy = !!o.dedicated && o.dedicatedPickup == null && o.dedicatedDelivery == null;
  const pu = !!sv.needsPickup && !!(o.dedicatedPickup || legacy);
  const de = !!sv.needsDropoff && !!(o.dedicatedDelivery || legacy);
  return { pickup: pu, delivery: de };
}
const any = (o) => { const s = sides(o); return s.pickup || s.delivery; };
/** The date field each side uses. */
const dateOf = (o, side) => {
  const sv = SVC()[(o && o.service) || 'pickup_delivery'] || {};
  const sc = (o && o.schedule) || {};
  if (side === 'pickup') return sc.date || '';
  return sv.needsPickup ? (sc.deliveryDate || '') : (sc.date || '');
};

const shiftIso = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const sheetDay = (iso) => { try { return require('./sheet-days').days()[iso] || null; } catch (_) { return null; } };
/** No jobs booked on that date yet (live sheet), or no sheet data and no route planned that day. */
function morningFree(iso) {
  const d = sheetDay(iso);
  if (d) return !d.off && !(Number(d.jobRows || 0) > 0);
  return !((require('./scheduling').zonesOnDate(iso).zones || []).length);
}
/** '' when the CAD SCHEDULE has room on that date for a dedicated side of `hours` round trip; else a reason (internal words). */
function capacityProblem(iso, hours) {
  const cfg = D(), SD = require('./sheet-days');
  const d = sheetDay(iso);
  if (d && d.off) return 'full';
  const left = SD.capacityLeft(iso);
  if (!Number.isFinite(left)) return ''; // no live calendar for that date (legacy mode): nothing to enforce
  let need = Math.max(1, Math.ceil(((Number(hours) || 0) + cfg.onSiteHours) / cfg.hoursPerRow));
  const prevLeft = SD.capacityLeft(shiftIso(iso, -1));
  if (Number.isFinite(prevLeft) && prevLeft <= 0 && d && Number(d.jobRows || 0) > 0) need += 1;
  return left < need ? 'full' : '';
}
const roundTo = (n, to) => Math.round(n / to) * to;
const hubByRegion = (region) => (D().hubs || []).find((h) => h.region === region) || (D().hubs || [])[0];
/** Week home base: San Jose on NorCal weeks, Irvine Spectrum on SoCal weeks. No date: both hubs, closest wins. */
function weekHubs(iso) {
  const cfg = D();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return cfg.hubs.map((h) => ({ name: h.name, ll: h.ll }));
  try {
    const week = require('./scheduling').regionForDate(new Date(iso + 'T12:00:00Z'));
    const hub = hubByRegion(week === 'SoCal' ? 'SoCal' : 'NorCal');
    return hub ? [{ name: hub.name, ll: hub.ll }] : cfg.hubs.map((h) => ({ name: h.name, ll: h.ll }));
  } catch (_) {
    return cfg.hubs.map((h) => ({ name: h.name, ll: h.ll }));
  }
}
function addRouteStarts(starts, iso, label) {
  const RW = require('./route-windows');
  const S = require('./scheduling');
  const dedicated = require('./route-patterns').isDedicatedRoute;
  (S.zonesOnDate(iso).zones || []).forEach((z) => { if (RW.ZONE_CENTER[z]) starts.push({ name: `${z} ${label}`, ll: RW.ZONE_CENTER[z] }); });
  const day = sheetDay(iso);
  const routeZones = new Set(S.zonesOnDate(iso).zones || []);
  for (const st of (day && day.stops) || []) {
    const p = RW.placeTown ? RW.placeTown(st.town) : null;
    if (!p || !p.ll) continue;
    // Dedicated-trip rows can put a far stop on the sheet (Jan 5: SF stops beside the Coachella route). Those are not
    // where the regular route already is, so they must not zero out the dedicated detour.
    const z = S.zoneFor({ city: st.town }) || S.cityZone(st.town);
    if (z && routeZones.size && !routeZones.has(z)) continue;
    starts.push({ name: `${p.name} ${label}`, ll: p.ll });
  }
  for (const text of (day && day.routes) || []) {
    if (dedicated(text)) continue;
    String(text).split(/→|->|,|\/|\|/).map((s) => s.trim()).filter(Boolean).forEach((part) => {
      const p = RW.placeTown ? RW.placeTown(part) : null;
      if (p && p.ll && !p.rough) starts.push({ name: `${p.name} ${label}`, ll: p.ll });
    });
  }
  // NorCal-week Monday starts at the Irvine hub and runs LA; the team is not in San Jose that morning.
  const zones = S.zonesOnDate(iso).zones || [];
  if (zones.some((z) => ['LA', 'OC', 'SD', 'Coachella', 'SB'].includes(z))) {
    const south = hubByRegion('SoCal');
    if (south) starts.push({ name: south.name, ll: south.ll });
  }
  if (zones.some((z) => !['LA', 'OC', 'SD', 'Coachella', 'SB'].includes(z))) {
    const north = hubByRegion('NorCal');
    if (north) starts.push({ name: north.name, ll: north.ll });
  }
}
/** Starts the van can use that day: that week's home base, plus the scheduled route (and yesterday, when the morning is free). */
function startsOn(iso) {
  const starts = weekHubs(iso);
  if (D().useRouteDayStart && /^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) {
    try {
      const S = require('./scheduling');
      if (!S.isBlockedDate(iso)) addRouteStarts(starts, iso, 'route day');
      // Overnight leg: the morning is free (no jobs booked that date), so the van can start from where yesterday's route ended.
      if (D().useOvernightStart && morningFree(iso)) {
        const prev = shiftIso(iso, -1);
        if (!S.isBlockedDate(prev)) addRouteStarts(starts, prev, `overnight after route day`);
      }
    } catch (_) { /* no route data: week hub only */ }
  }
  return starts;
}
const regionalHours = (straightKm) => (straightKm * D().roadFactor) / D().avgKmh;
/** Long-haul hours: cached road km at highway speed, otherwise straight-line × longRoadFactor at longAvgKmh. */
function longHours(straightKm, roadKm) {
  const cfg = D();
  const driven = Number.isFinite(roadKm) && roadKm > 0 ? Math.max(roadKm, straightKm) : straightKm * cfg.longRoadFactor;
  return driven / cfg.longAvgKmh;
}
/** Blend regional and long-haul hours between regionalMaxKm and longMinKm. Hours never fall as the leg gets longer. */
function blendHours(straightKm, roadKm) {
  const cfg = D();
  const start = cfg.regionalMaxKm, end = cfg.longMinKm;
  const regional = regionalHours(straightKm);
  if (!(straightKm > start)) return regional;
  const longH = longHours(straightKm, roadKm);
  if (straightKm >= end) return longH;
  let t = (straightKm - start) / (end - start);
  t = t * t * (3 - 2 * t);
  return regional * (1 - t) + longH * t;
}
/** Road hours between two lat/lon points. Short and regional legs keep the old 45 mph estimate. */
function legHours(a, b) {
  const RW = require('./route-windows');
  const straightKm = RW.km(a, b);
  if (!(straightKm > D().regionalMaxKm)) return regionalHours(straightKm);
  const routed = require('./road-route').cached(a, b);
  return blendHours(straightKm, routed && routed.km);
}
function longPairsForTrip(addrs, iso) {
  const RW = require('./route-windows');
  const places = (addrs || []).map((a) => RW.placeAddress(a || {}));
  if (!places.length || places.some((p) => !p)) return [];
  const pairs = [];
  const minKm = D().regionalMaxKm;
  for (const st of startsOn(iso)) {
    const path = [st.ll, ...places.map((p) => p.ll)];
    if (D().roundTrip !== false) path.push(st.ll);
    for (let i = 1; i < path.length; i++) {
      if (RW.km(path[i - 1], path[i]) > minKm) pairs.push([path[i - 1], path[i]]);
    }
  }
  return pairs;
}
/** Fill the road-route cache for long dedicated legs on this order. Safe to skip: pricing then uses the fallback estimate. */
async function prefetch(o) {
  const legs = dedicatedLegs(o || {});
  if (!legs.length) return;
  const groups = [];
  for (const leg of legs) {
    const key = leg.date || `undated:${leg.side}`;
    const undatedBoth = !leg.date && legs.length === 2 && legs.every((x) => !x.date);
    const gKey = undatedBoth ? 'undated:both' : key;
    let g = groups.find((x) => x.key === gKey);
    if (!g) { g = { key: gKey, date: leg.date, legs: [] }; groups.push(g); }
    g.legs.push(leg);
  }
  const pairs = groups.flatMap((g) => longPairsForTrip(g.legs.map((l) => l.addr), g.date));
  try { await require('./road-route').prefetchPairs(pairs); } catch (_) { /* fallback estimate */ }
}
/** Added driving hours for one dedicated run: closest anchor → each stop in order → back to that anchor. */
function tripHours(addrs, iso) {
  const cfg = D();
  const RW = require('./route-windows');
  const places = (addrs || []).map((a) => RW.placeAddress(a || {}));
  if (!places.length || places.some((p) => !p)) return { hours: cfg.unknownHours, from: null, unknown: true };
  const starts = startsOn(iso);
  let best = null;
  for (const st of starts) {
    const path = [st.ll, ...places.map((p) => p.ll)];
    if (cfg.roundTrip !== false) path.push(st.ll);
    let raw = 0;
    for (let i = 1; i < path.length; i++) raw += legHours(path[i - 1], path[i]);
    if (!best || raw < best.raw) best = { from: st.name, raw, place: places.map((p) => p.name).join(' → '), rough: places.some((p) => p.rough) };
  }
  return { hours: roundTo(best.raw, cfg.roundHoursTo || 0.5), from: best.from, place: best.place, rough: !!best.rough };
}
/** Round-trip hours from the closest start that day (hub or a route region served on that date). Internal only. */
function sideHours(addr, iso) {
  return tripHours([addr], iso);
}
const feeForHours = (h) => { const c = D(); const t = Math.min(h, c.tierHours) * c.ratePerHour + Math.max(0, h - c.tierHours) * c.ratePerHourAfter; return Math.max(c.minFee, t); };
const isWeekend = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) && [0, 6].includes(new Date(iso + 'T12:00:00Z').getUTCDay());
/** Dedicated legs on this order, pickup first. */
function dedicatedLegs(o) {
  const s = sides(o), out = [];
  const sv = SVC()[(o && o.service) || 'pickup_delivery'] || {};
  if (s.pickup) out.push({ side: 'pickup', date: dateOf(o, 'pickup'), addr: o.pickup });
  if (s.delivery) out.push({ side: sv.needsPickup ? 'delivery' : (sv.install ? 'install' : 'delivery'), date: dateOf(o, 'delivery'), addr: sv.needsPickup ? o.dropoff : (o.dropoff || o.pickup) });
  return out;
}
/** The whole dedicated charge for an order (internal detail): { fee, hours, weekend, sides: [{ side, date, hours, from }] }.
 *  Same-day pickup + delivery count as one loop. Hours on each same-day side are that shared loop (not additive). */
function fees(o) {
  const legs = dedicatedLegs(o);
  if (!legs.length) return { fee: 0, hours: 0, weekend: false, sides: [] };
  const groups = [];
  for (const leg of legs) {
    const key = leg.date || `undated:${leg.side}`;
    // Both sides dedicated with no dates yet: treat as one planned run so a draft quote is not doubled.
    const undatedBoth = !leg.date && legs.length === 2 && legs.every((x) => !x.date);
    const gKey = undatedBoth ? 'undated:both' : key;
    let g = groups.find((x) => x.key === gKey);
    if (!g) { g = { key: gKey, date: leg.date, legs: [] }; groups.push(g); }
    g.legs.push(leg);
  }
  const sidesOut = [];
  let hours = 0;
  for (const g of groups) {
    const trip = tripHours(g.legs.map((l) => l.addr), g.date);
    hours += trip.hours;
    const shared = g.legs.length > 1;
    for (const l of g.legs) sidesOut.push({ side: l.side, date: l.date, hours: trip.hours, from: trip.from, place: trip.place, rough: trip.rough, unknown: trip.unknown, shared });
  }
  const weekend = legs.some((x) => isWeekend(x.date));
  const fee = roundTo(feeForHours(hours) + (weekend ? D().weekendFee : 0), D().roundTo || 5);
  return { fee, hours, weekend, sides: sidesOut };
}

const ymd = (d) => d.toISOString().slice(0, 10);
/** The first and last dates a dedicated side can be booked for (PT calendar). */
function window(from = new Date()) {
  const S = require('./scheduling');
  const today = S.utcDate(S.ptYmd(from));
  return { min: ymd(new Date(today.getTime() + D().leadTimeDays * 864e5)), max: ymd(new Date(today.getTime() + D().maxDaysOut * 864e5)) };
}
// ---------- region reachability (Chad t2122u) ----------
// A dedicated trip runs on its own van, but the crew still has to be in that part of the state: a Southern California dedicated
// trip on a day the team is in the Bay Area (Wed Dec 2) is not possible. A date is reachable only when the live SCHEDULE has a
// route that day with at least one area (regular, late, en-route or hub) in the address's macro region. No sheet data, an off
// day, or a stale digest: not reachable (offer nothing).
const MACRO_NAME = { NorCal: 'Northern California', SoCal: 'Southern California', Central: 'Central California' };
const SOCAL = ['LA', 'OC', 'SD', 'Coachella', 'SB'];
// Which part of the state a crew on a route in `zone` is in that day. Central California (SLO, Pismo, Fresno) counts only on days
// the route itself names Central California; Santa Barbara counts as Southern California.
const SERVES = (z) => (z === 'Central' ? ['Central'] : SOCAL.includes(z) ? ['SoCal'] : ['NorCal']);
const NAMED = (z) => (SOCAL.includes(z) ? 'SoCal' : z === 'Central' ? 'Central' : 'NorCal');
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDate = (iso) => { const d = new Date(iso + 'T12:00:00Z'); return `${DOW[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };
function macroOf(addr) {
  const S = require('./scheduling');
  const z = S.zoneFor(addr);
  if (z) return NAMED(z);
  return S.regionFor(addr) || null;
}
function dayMacros(iso) {
  const S = require('./scheduling');
  const r = S.liveRoute(iso);
  if (!r.ok) return { ok: false, reason: r.reason };
  const zs = new Set([...(r.primaryZones || []), ...(r.conditionalZones || []), ...(r.enRouteZones || []), ...(r.hubZones || []), ...(r.lateZones || []), ...(r.overnightZones || [])]);
  const macros = new Set([...zs].flatMap(SERVES));
  const named = new Set([...zs].map(NAMED));
  return { ok: true, macros, named, zones: [...zs] };
}
/** '' when the team is in or near the address's region on that date; else a customer-friendly sentence (no phone, no names). */
function regionProblem(iso, addr) {
  if (!addr || !(addr.zip || addr.city)) return '';
  const mine = macroOf(addr);
  if (!mine) return '';
  const dm = dayMacros(iso);
  if (!dm.ok) return dm.reason === 'off' || dm.reason === 'calendar closed' ? `Our team is off on ${niceDate(iso)}.` : `Our team’s schedule for ${niceDate(iso)} isn’t set yet.`;
  if (dm.macros.has(mine)) return '';
  const there = [...dm.named].map((m) => MACRO_NAME[m]).join(' and ');
  return `On ${niceDate(iso)} our team is in ${there}, too far from ${MACRO_NAME[mine]} for a trip that day.`;
}
/** Dates in the booking window when the team is near `addr` (for the date list next to the picker). */
function nearDates(addr, from = new Date(), limit = 12) {
  const w = window(from), out = [];
  for (let t = Date.parse(w.min + 'T12:00:00Z'); t <= Date.parse(w.max + 'T12:00:00Z') && out.length < limit; t += 864e5) {
    const iso = new Date(t).toISOString().slice(0, 10);
    if (!dateProblem(iso, from, addr)) out.push({ date: iso, label: niceDate(iso) });
  }
  return out;
}
/** Browser view for one side: blocked dates, a friendly reason per region-blocked date, and the dates that work. */
function pickerInfo(addr, from = new Date()) {
  const w = window(from), blocked = [], why = {};
  if (!addr || !(addr.zip || addr.city)) return { blocked, why, near: [] };
  for (let t = Date.parse(w.min + 'T12:00:00Z'); t <= Date.parse(w.max + 'T12:00:00Z'); t += 864e5) {
    const iso = new Date(t).toISOString().slice(0, 10);
    if (baseProblem(iso, from, addr)) { blocked.push(iso); continue; }
    const rp = regionProblem(iso, addr);
    if (rp) { blocked.push(iso); why[iso] = rp; }
  }
  return { blocked, why, near: nearDates(addr, from) };
}

// Dates written in a custom-date note ("Dec 14", "12/14", "December 14, 2026", "2026-12-14"; "week of Dec 14" = Mon-Sat that week).
function datesInNote(note, from = new Date()) {
  const S = require('./scheduling');
  const today = S.ptYmd(from), y0 = Number(today.slice(0, 4));
  const txt = String(note || ''), out = [];
  const mk = (y, m, d) => { if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null; let yy = y || y0; let iso = `${yy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; if (!y && iso < today) { yy += 1; iso = `${yy}-${iso.slice(5)}`; } const dt = new Date(iso + 'T12:00:00Z'); return dt.getUTCDate() === d ? iso : null; };
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const push = (iso, idx) => { if (!iso) return; const week = /week of\s*$/i.test(txt.slice(Math.max(0, idx - 12), idx)); if (!out.some((x) => x.iso === iso)) out.push({ iso, week }); };
  let m;
  const reIso = /\b(20\d\d)-(\d\d)-(\d\d)\b/g; while ((m = reIso.exec(txt))) push(mk(+m[1], +m[2], +m[3]), m.index);
  const reNum = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g; while ((m = reNum.exec(txt))) push(mk(m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 0, +m[1], +m[2]), m.index);
  const reTxt = /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d\d))?\b/gi; while ((m = reTxt.exec(txt))) push(mk(m[3] ? +m[3] : 0, MONTHS[m[1].toLowerCase()], +m[2]), m.index);
  return out;
}
/** '' or a friendly sentence when a custom-date note names dates when the team is nowhere near the job. */
function customNoteProblem(o, from = new Date()) {
  const note = String((o && ((o.schedule && o.schedule.customDateNote) || (o.customDate && o.customDate.note))) || '');
  const ds = datesInNote(note, from);
  if (!ds.length) return '';
  const sv = SVC()[(o && o.service) || 'pickup_delivery'] || {};
  const s = sides(o);
  let addrs = [s.pickup && o.pickup, s.delivery && (sv.needsPickup ? o.dropoff : o.dropoff || o.pickup)].filter((a) => a && (a.zip || a.city));
  if (!addrs.length) addrs = [sv.needsPickup && o.pickup, sv.needsDropoff && o.dropoff].filter((a) => a && (a.zip || a.city));
  if (!addrs.length) return '';
  // A custom date is a request the team confirms by hand: refuse only dates we KNOW are wrong
  // (team off, or in another region). A date whose schedule isn't set yet is passed to the team.
  const unset = (iso) => { const dm = dayMacros(iso); return !dm.ok && dm.reason !== 'off' && dm.reason !== 'calendar closed'; };
  const okDay = (iso) => unset(iso) || addrs.some((a) => !regionProblem(iso, a));
  const bad = [];
  for (const d of ds) {
    if (d.week) {
      const dow = new Date(d.iso + 'T12:00:00Z').getUTCDay(), mon = shiftIso(d.iso, dow === 0 ? 1 : 1 - dow);
      if (![0, 1, 2, 3, 4, 5].some((i) => okDay(shiftIso(mon, i)))) bad.push({ iso: d.iso, msg: `The week of ${niceDate(d.iso)} our team isn’t near you.` });
    } else if (!okDay(d.iso)) bad.push({ iso: d.iso, msg: addrs.map((a) => regionProblem(d.iso, a)).find(Boolean) });
  }
  if (!bad.length) return '';
  const near = [...new Set(addrs.flatMap((a) => nearDates(a, from, 6).map((x) => x.label)))].slice(0, 6);
  return `${bad[0].msg} ${near.length ? `Dates our team is near you: ${near.join(' · ')}.` : 'Please name a later date and we’ll schedule it.'}`;
}

/** Calendar-only checks (lead time, window, Sundays, holidays, capacity). */
function baseProblem(iso, from = new Date(), addr = null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return 'a date';
  const w = window(from);
  if (iso < w.min) return `a date at least ${D().leadTimeDays} days out`;
  if (iso > w.max) return 'a date within the next few months';
  if (!D().allowSundays && new Date(iso + 'T12:00:00Z').getUTCDay() === 0) return 'a date other than a Sunday';
  if (require('./scheduling').isBlockedDate(iso)) return 'another date (that date is a holiday)';
  if (addr && capacityProblem(iso, sideHours(addr, iso).hours)) return 'another date (that date is full)';
  return '';
}
/** '' when the date works for a dedicated trip, otherwise a short reason. */
function dateProblem(iso, from = new Date(), addr = null) {
  const b = baseProblem(iso, from, addr);
  if (b) return b;
  const rp = addr && D().requireTeamNearby !== false ? regionProblem(iso, addr) : '';
  if (rp) return `a date when our team is near that address (${rp.replace(/\.$/, '')})`;
  return '';
}
/** Dates in the booking window a dedicated side at `addr` can't use (holidays, Sundays when off, and full days). For the browser. */
function blockedFor(addr, from = new Date()) {
  const w = window(from), out = [];
  for (let t = Date.parse(w.min + 'T12:00:00Z'); t <= Date.parse(w.max + 'T12:00:00Z'); t += 864e5) { const iso = new Date(t).toISOString().slice(0, 10); if (dateProblem(iso, from, addr)) out.push(iso); }
  return out;
}
/** Rules the browser needs (no prices, no formula). */
function publicRules() {
  const w = window(), S = require('./scheduling'), blocked = [];
  for (let t = Date.parse(w.min + 'T12:00:00Z'); t <= Date.parse(w.max + 'T12:00:00Z'); t += 864e5) { const iso = ymd(new Date(t)); if (S.isBlockedDate(iso)) blocked.push(iso); }
  return { ...w, allowSundays: !!D().allowSundays, blocked };
}

/** Customer wording: ' · dedicated pickup' etc. Never a price breakdown. */
function label(o) {
  const s = sides(o), sv = SVC()[(o && o.service) || 'pickup_delivery'] || {};
  if (s.pickup && s.delivery) return ' · dedicated pickup and delivery';
  if (s.pickup) return ' · dedicated pickup';
  if (s.delivery) return sv.needsPickup ? ' · dedicated delivery' : ' · dedicated trip';
  return '';
}
module.exports = { regionProblem, nearDates, pickerInfo, datesInNote, customNoteProblem, niceDate, baseProblem, capacityProblem, morningFree, blockedFor, label, sides, any, dateOf, sideHours, tripHours, feeForHours, isWeekend, fees, window, dateProblem, publicRules, prefetch, legHours, blendHours };
