/**
 * POST /api/quote input checks. Incomplete or invalid checker payloads get a 400.
 * The website may still quote before addresses are filled: empty pickup/dropoff objects are allowed.
 * Once a needed stop has any address field, that stop must be complete, and the other needed stop must be present.
 */
const { SERVICES } = require('./pricing');
const { TYPES } = require('./itemtypes');
const VALID = require('../public/validate');

const zip5 = (addr) => {
  const m = String((addr && addr.zip) || '').match(/\b(\d{5})\b/);
  return m ? m[1] : null;
};
const addrStarted = (addr) => !!(addr && typeof addr === 'object' && (String(addr.street || '').trim() || String(addr.city || '').trim() || String(addr.zip || '').trim()));
const addrComplete = (addr) => !!(addr && typeof addr === 'object' && String(addr.city || '').trim() && zip5(addr));

function dimNumber(raw) {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !String(raw).trim())) return { missing: true };
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) return { invalid: true };
  if (n <= 0) return { invalid: true, negative: n < 0 };
  return { n };
}

/** Blank / omitted declared value is allowed for What-step estimates. Negative or non-numeric values are not. */
function declaredValueProblem(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 'Declared values must be numbers.';
    if (raw < 0) return 'Declared values cannot be negative.';
    return '';
  }
  if (typeof raw !== 'string') return 'Declared values must be numbers.';
  const s = raw.trim();
  if (!s) return '';
  const cleaned = s.replace(/,/g, '');
  if (/^-\d+(\.\d+)?$/.test(cleaned) || /^-\.\d+$/.test(cleaned)) return 'Declared values cannot be negative.';
  if (!/^\d+(\.\d+)?$/.test(cleaned) && !/^\.\d+$/.test(cleaned)) return 'Declared values must be numbers.';
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return 'Declared values must be numbers.';
  if (n < 0) return 'Declared values cannot be negative.';
  return '';
}

function suppressCustomerPrice(q) {
  if (!q) return q;
  q.total = 0;
  q.regularTotal = 0;
  q.dueNow = 0;
  q.balanceDue = 0;
  q.balanceWhen = null;
  q.routePriceSuppressed = true;
  q.customQuote = true;
  q.priceLabel = 'Custom quote';
  q.payable = false;
  if (q.protection && typeof q.protection === 'object') {
    q.protection = {
      ...q.protection,
      amount: 0,
      pieces: Array.isArray(q.protection.pieces) ? q.protection.pieces.map((p) => ({ ...p, amount: 0 })) : q.protection.pieces,
    };
  }
  if (Array.isArray(q.lines)) {
    q.lines = q.lines.map((l) => ({ ...l, amount: 0, ...(l.after != null ? { after: 0 } : {}) }));
  }
  return q;
}

function quoteRequestProblem(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Send a quote request with a service and at least one piece.';
  const service = body.service || 'pickup_delivery';
  const sv = SERVICES[service];
  if (!sv) return 'Choose a valid service.';
  if (!Array.isArray(body.items) || !body.items.length) return 'Add at least one piece before requesting a price.';
  for (let i = 0; i < body.items.length; i++) {
    const it = body.items[i];
    if (!it || typeof it !== 'object') return `Piece ${i + 1} is missing.`;
    if (it.type != null && String(it.type).trim() !== '' && !TYPES[String(it.type)]) {
      return `Piece ${i + 1} has an unknown item type.`;
    }
    const valueProblem = declaredValueProblem(it.value);
    if (valueProblem) return `Piece ${i + 1}: ${valueProblem}`;
    const type = it.type || 'painting';
    const needsDims = type !== 'custom' || !!sv.shipping;
    if (!needsDims) continue;
    for (const k of ['w', 'h', 'd']) {
      const parsed = dimNumber(it[k]);
      if (parsed.missing) return `Piece ${i + 1} needs width, height and depth in inches.`;
      if (parsed.invalid) return `Piece ${i + 1} has an invalid ${k === 'w' ? 'width' : k === 'h' ? 'height' : 'depth'}. Dimensions must be positive numbers.`;
    }
    if (VALID.dimProblem && VALID.parseDim) {
      for (const k of ['w', 'h', 'd']) {
        if (VALID.parseDim(it[k]) == null) return `Piece ${i + 1} has an invalid ${k === 'w' ? 'width' : k === 'h' ? 'height' : 'depth'}. Dimensions must be positive numbers.`;
      }
    }
  }
  const puOn = addrStarted(body.pickup), doOn = addrStarted(body.dropoff);
  if (sv.needsPickup && puOn && !addrComplete(body.pickup)) return 'Enter a complete pickup address with a city and 5-digit ZIP code.';
  if (sv.needsDropoff && doOn && !addrComplete(body.dropoff)) return 'Enter a complete delivery address with a city and 5-digit ZIP code.';
  if (sv.needsPickup && sv.needsDropoff && puOn && !body.dropoff) return 'Add a delivery address before requesting a price.';
  if (sv.needsPickup && sv.needsDropoff && doOn && !body.pickup) return 'Add a pickup address before requesting a price.';
  if (sv.needsPickup && sv.needsDropoff && puOn && !doOn) return 'Add a delivery address before requesting a price.';
  if (sv.needsPickup && sv.needsDropoff && doOn && !puOn) return 'Add a pickup address before requesting a price.';
  if (!sv.needsPickup && sv.needsDropoff && body.dropoff === undefined && (body.schedule || body.contact)) return 'Add a delivery address before requesting a price.';
  return '';
}

function applyRouteQuoteGate(order, q) {
  if (!q || !order) return q;
  const sv = SERVICES[order.service || 'pickup_delivery'] || {};
  if (sv.shipping || q.shipping) return q;
  const sched = require('./scheduling');
  const dedicated = require('./dedicated-fee');
  const stops = [];
  if (sv.needsPickup && addrComplete(order.pickup)) stops.push(['pickup', order.pickup]);
  if (sv.needsDropoff && addrComplete(order.dropoff)) stops.push(['delivery', order.dropoff]);
  if (!stops.length) return q;

  const offRoute = stops.filter(([, addr]) => {
    const zip = zip5(addr);
    if (!zip || !String(zip).startsWith('9')) return false;
    return !sched.zoneFor(addr);
  });
  const date = String((order.schedule && order.schedule.date) || '');
  const deliveryDate = String((order.schedule && order.schedule.deliveryDate) || date);
  const ds = dedicated.sides(order);
  let offDay = false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    for (const [side, addr] of stops) {
      const iso = side === 'delivery' && sv.needsPickup ? deliveryDate : date;
      const dedicatedSide = side === 'pickup' ? ds.pickup : ds.delivery;
      if (dedicatedSide) {
        if (dedicated.dateProblem(iso, new Date(), addr)) offDay = true;
      } else if (!sched.availableDays(addr, { order, count: 400, quickStops: 'all' }).some((x) => x.date === iso)) {
        offDay = true;
      }
    }
  }
  if (!offRoute.length && !offDay) return q;
  q.paymentPlan = 'quote';
  q.dueNow = 0;
  q.balanceDue = 0;
  q.balanceWhen = null;
  q.paymentSummary = 'Quote requested — no payment until CAD approves a price';
  q.quoteRange = null;
  q.offRoute = true;
  q.quoteKind = [q.quoteKind, offRoute.length ? 'outside regular route area' : 'off-route date'].filter(Boolean).join(' + ');
  const note = offRoute.length
    ? 'This address is outside CAD’s regular route area, so it needs a dedicated trip or a custom quote. Nothing is charged until you authorize payment.'
    : 'That date is not a regular route day for this address. Northern California stops on a Southern California week need a dedicated trip or are blocked. Nothing is charged until you authorize payment.';
  q.quoteNote = [note, q.quoteNote].filter(Boolean).join(' ');
  return suppressCustomerPrice(q);
}

/** Customer-facing quote: hide the regular-route price on off-route and custom-quote (trailer) cases. */
function applyCustomerQuoteGates(order, q) {
  if (!q) return q;
  applyRouteQuoteGate(order, q);
  if (q.trailerClearance || q.offRoute || q.customQuote) suppressCustomerPrice(q);
  if (q.missingDeclaredValue && q.paymentPlan !== 'quote') {
    q.payable = false;
    q.dueNow = 0;
    q.balanceDue = 0;
  }
  return q;
}

module.exports = { quoteRequestProblem, applyRouteQuoteGate, applyCustomerQuoteGates, suppressCustomerPrice, declaredValueProblem, addrStarted, addrComplete };
