/**
 * Dedicated trips, per side (Chad, Nov 25 2026, t2069u / t2070u / t2073u). A side (pickup or delivery) can be a dedicated trip:
 * a van and crew just for that stop, on any date that works for the customer (not a route day). Each dedicated side adds one
 * fee to the regular price. The rules live in config.dedicatedTrip. INTERNAL ONLY: the customer sees one total price; the rate,
 * hours, hub and formula are never sent to the browser or written in a customer email.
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
/** Round-trip hours from the closest start that day (hub or a route region served on that date). Internal only. */
function sideHours(addr, iso) {
  const cfg = D();
  const RW = require('./route-windows');
  const me = RW.placeAddress(addr || {});
  if (!me) return { hours: cfg.unknownHours, from: null, unknown: true };
  const starts = cfg.hubs.map((h) => ({ name: h.name, ll: h.ll }));
  if (cfg.useRouteDayStart && /^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) {
    try {
      const S = require('./scheduling');
      if (!S.isBlockedDate(iso)) (S.zonesOnDate(iso).zones || []).forEach((z) => { if (RW.ZONE_CENTER[z]) starts.push({ name: `${z} route day`, ll: RW.ZONE_CENTER[z] }); });
      // Overnight leg: the morning is free (no jobs booked that date), so the van can start from where yesterday's route ended.
      if (cfg.useOvernightStart && morningFree(iso)) {
        const prev = shiftIso(iso, -1);
        if (!S.isBlockedDate(prev)) (S.zonesOnDate(prev).zones || []).forEach((z) => { if (RW.ZONE_CENTER[z]) starts.push({ name: `overnight after ${z} route day`, ll: RW.ZONE_CENTER[z] }); });
      }
    } catch (_) { /* no route data: hubs only */ }
  }
  let best = null;
  for (const st of starts) { const h = (RW.km(st.ll, me.ll) * cfg.roadFactor) / cfg.avgKmh; if (!best || h < best.oneWay) best = { from: st.name, oneWay: h }; }
  const hours = roundTo(best.oneWay * (cfg.roundTrip ? 2 : 1), cfg.roundHoursTo || 0.5);
  return { hours, from: best.from, place: me.name, rough: !!me.rough };
}
const feeForHours = (h) => { const c = D(); const t = Math.min(h, c.tierHours) * c.ratePerHour + Math.max(0, h - c.tierHours) * c.ratePerHourAfter; return Math.max(c.minFee, t); };
const isWeekend = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) && [0, 6].includes(new Date(iso + 'T12:00:00Z').getUTCDay());
/** The whole dedicated charge for an order (internal detail): { fee, hours, weekend, sides: [{ side, date, hours, from }] }. */
function fees(o) {
  const s = sides(o), out = [];
  const sv = SVC()[(o && o.service) || 'pickup_delivery'] || {};
  if (s.pickup) out.push({ side: 'pickup', date: dateOf(o, 'pickup'), ...sideHours(o.pickup, dateOf(o, 'pickup')) });
  if (s.delivery) out.push({ side: sv.needsPickup ? 'delivery' : (sv.install ? 'install' : 'delivery'), date: dateOf(o, 'delivery'), ...sideHours(o.dropoff, dateOf(o, 'delivery')) });
  if (!out.length) return { fee: 0, hours: 0, weekend: false, sides: [] };
  const hours = out.reduce((t, x) => t + x.hours, 0);
  const weekend = out.some((x) => isWeekend(x.date));
  const fee = roundTo(feeForHours(hours) + (weekend ? D().weekendFee : 0), D().roundTo || 5);
  return { fee, hours, weekend, sides: out };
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
module.exports = { regionProblem, nearDates, pickerInfo, datesInNote, customNoteProblem, niceDate, baseProblem, capacityProblem, morningFree, blockedFor, label, sides, any, dateOf, sideHours, feeForHours, isWeekend, fees, window, dateProblem, publicRules };
