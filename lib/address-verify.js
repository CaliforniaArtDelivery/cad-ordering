/**
 * Street + city + ZIP verification for both legs.
 * Real postal aliases (from CADZones.ZIP_ALIASES or a verified geocode) are accepted.
 * Unverified or incomplete addresses still become a quote request (the team confirms the address).
 * When the ZIP (or city+ZIP) maps to a known CAD zone, route dates are still offered as preferred dates.
 * City/ZIP conflicts and unknown ZIPs are not offered dates. Never silently rewrite the customer's typed address.
 */
const CADZones = require('../public/zones');

const TIMEOUT_MS = 2500;
const cache = new Map();
let geocoder = defaultGeocoder;
let lastMode = 'live';

function cacheKey(addr) {
  const z = CADZones.zip5(addr) || '';
  const city = CADZones.normName(addr && addr.city);
  const street = String((addr && addr.street) || '').toLowerCase().replace(/[^a-z0-9# ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const st = String((addr && addr.state) || 'CA').toUpperCase().slice(0, 2);
  return `${street}|${city}|${st}|${z}`;
}

async function defaultGeocoder(addr) {
  const zip = CADZones.zip5(addr);
  const city = String((addr && addr.city) || '').trim();
  const street = String((addr && addr.street) || '').trim();
  const state = String((addr && addr.state) || 'CA').trim() || 'CA';
  if (!street || !city || !zip) return { ok: false, reason: 'incomplete' };
  const url = 'https://geocoding.geo.census.gov/geocoder/locations/address?' + new URLSearchParams({
    street, city, state, zip, benchmark: 'Public_AR_Current', format: 'json',
  }).toString();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ac.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return { ok: false, reason: 'http_' + res.status };
    const data = await res.json();
    const matches = (data && data.result && data.result.addressMatches) || [];
    if (!matches.length) return { ok: false, reason: 'no_match' };
    const m = matches[0];
    const comps = (m.addressComponents) || {};
    const matchedZip = String(comps.zip || '').slice(0, 5);
    const matchedCity = String(comps.city || m.matchedAddress || '');
    if (matchedZip && matchedZip !== zip) return { ok: false, reason: 'zip_mismatch', matchedZip, matchedCity };
    return { ok: true, reason: 'census', matchedCity, matchedZip: matchedZip || zip, matchedAddress: m.matchedAddress };
  } catch (e) {
    return { ok: false, reason: e && e.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(t);
  }
}

function zipKnown(addr) { return !!(addr && CADZones.zipZone(addr)); }

const MSG_UNVERIFIED_DATES = 'We couldn’t fully verify this street, city, and ZIP together. You can still pick preferred route days for this area; we’ll confirm the address by hand. Nothing is charged until approved.';
const MSG_INCOMPLETE_DATES = 'This address isn’t complete yet, but we can show route days for this ZIP. Pick preferred dates and send a quote request — we’ll confirm the address. Nothing is charged until approved.';
const MSG_INCOMPLETE = 'Add the street, city, and ZIP so we can check the address before offering dates.';
const MSG_UNVERIFIED = 'We couldn’t verify this street, city, and ZIP together. Request a quote and we’ll confirm the address by hand.';

function localCheck(addr) {
  const complete = CADZones.addressComplete(addr);
  const hasCityZip = !!(addr && String(addr.city || '').trim() && CADZones.zip5(addr));
  if (complete || hasCityZip) {
    const conflict = CADZones.routeConflict(addr);
    if (conflict) {
      return { status: 'conflict', offerDates: false, quote: true, conflict, message: conflict.message };
    }
  }
  if (complete && CADZones.cityFitsZip(addr)) {
    return { status: 'ok', offerDates: true, quote: false, alias: !!CADZones.aliasesForZip(CADZones.zip5(addr)).length, message: '' };
  }
  // ZIP maps to a known CAD zone: offer route dates by ZIP/city, but keep it a quote request until the street is confirmed.
  if (zipKnown(addr)) {
    return {
      status: complete ? 'unverified' : 'incomplete',
      offerDates: true,
      quote: true,
      zipZone: CADZones.zipZone(addr),
      message: complete ? MSG_UNVERIFIED_DATES : MSG_INCOMPLETE_DATES,
    };
  }
  if (!complete) {
    return { status: 'incomplete', offerDates: false, quote: true, message: MSG_INCOMPLETE };
  }
  return { status: 'unverified', offerDates: false, quote: true, message: MSG_UNVERIFIED };
}

async function verifyAddress(addr, opts = {}) {
  const local = localCheck(addr);
  if (local.status === 'conflict') return local;
  if (local.status === 'ok') return local;
  if (local.status === 'incomplete' && !local.offerDates) return local;
  // City is not a known alias; try a street-level geocode. A confirmed match can upgrade to ok.
  // If geocode fails but the ZIP is a known CAD zone, keep preferred route dates and still treat it as a quote request.
  if (opts.skipGeocode || local.status === 'incomplete') return local;
  const key = cacheKey(addr);
  if (cache.has(key)) return cache.get(key);
  const geo = await geocoder(addr);
  let out = local;
  if (geo && geo.ok) {
    out = { status: 'ok', offerDates: true, quote: false, verified: 'census', matchedCity: geo.matchedCity, message: '' };
  } else {
    out = { ...local, status: 'unverified', offerDates: local.offerDates === true, quote: true, geoReason: geo && geo.reason, message: local.offerDates ? MSG_UNVERIFIED_DATES : (local.message || MSG_UNVERIFIED) };
  }
  cache.set(key, out);
  return out;
}

async function verifyLegs(pickup, dropoff, needsPickup, opts) {
  const legs = {};
  if (needsPickup) legs.pickup = await verifyAddress(pickup, opts);
  if (dropoff) legs.dropoff = await verifyAddress(dropoff, opts);
  const list = Object.values(legs).filter(Boolean);
  const blocked = list.filter((v) => !v.offerDates);
  return {
    ok: list.length > 0 && list.every((v) => v.status === 'ok'),
    offerDates: list.length > 0 && list.every((v) => v.offerDates),
    quote: list.some((v) => v.quote) || blocked.length > 0,
    legs,
    message: (blocked[0] && blocked[0].message) || (list.find((v) => v.quote && v.message) || {}).message || '',
  };
}

function _setGeocoderForTests(fn) { geocoder = fn || defaultGeocoder; }
function _clearCache() { cache.clear(); }

module.exports = { verifyAddress, verifyLegs, localCheck, cacheKey, _setGeocoderForTests, _clearCache, TIMEOUT_MS };
