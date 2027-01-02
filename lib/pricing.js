const config = require('../config');
const businessDays = require('./business-days');
const { regionFor } = require('./scheduling');
const { outsideCA } = require('./geo');
const { WALL_TYPES, isMirrorItem, piecesOf, pieceLabel, normalizeHangBottomItems, normalizeHangBottomFt } = require('./itemtypes');
const { resolveMember } = require('./members');
const DISCOUNTS = require('./discounts');
const ACCESS = require('../public/access');
const TRAILER = require('../public/trailer-fit');

// CAD has no delivery-only or pickup-only service: everything picked up gets delivered.
// `delivery` / `pickup` stay only so older saved orders still render; they are never offered (legacy: true).
const SERVICES = {
  pickup_delivery: { label: 'Pickup + Delivery', needsPickup: true, needsDropoff: true, install: false },
  delivery_install: { label: 'Pickup, Delivery + Install', needsPickup: true, needsDropoff: true, install: true },
  install_only: { label: 'Install only', needsPickup: false, needsDropoff: true, install: true },
  // Always a custom quote priced by Samantha (no rate card, no instant payment). Destination may be international.
  crating_shipping: { label: 'Shipping', needsPickup: true, needsDropoff: true, install: false, shipping: true },
  delivery: { label: 'Pickup + Delivery', needsPickup: true, needsDropoff: true, install: false, legacy: true },
  pickup: { label: 'Pickup + Delivery', needsPickup: true, needsDropoff: true, install: false, legacy: true },
};
const OFFERED_SERVICES = Object.fromEntries(Object.entries(SERVICES).filter(([, v]) => !v.legacy));

const DECOR_KINDS = config.pricing.furniture.decorKinds;
const FURNITURE_KINDS = Object.keys(config.pricing.furniture.items).filter((k) => !DECOR_KINDS.includes(k));
// Pieces that get hung/mounted/placed by the installer (furniture placement is part of delivery; lamps just get placed).
// Wall-hung décor: hung like paintings. Everything else (accents, lamps) is placed.
const HUNG_DECOR = config.pricing.furniture.hungDecor || ['Wall Decor', 'Mirror'];
const WALL_DECOR_KINDS = config.pricing.furniture.wallDecorKinds || ['Wall Decor'];
const QUOTE_HANG = config.pricing.furniture.quoteHang || ['Chandelier'];
const pricedKind = (kind) => (config.pricing.furniture.priceAs && config.pricing.furniture.priceAs[kind]) || kind;
const ACCENT_KINDS = new Set([
  ...((config.pricing.furniture.accents && config.pricing.furniture.accents.kinds) || []),
  config.pricing.furniture.accents.label,
  'accent',
]);
const SIZE_INDEX = { small: 0, light: 0, medium: 1, average: 1, large: 2, heavy: 2 };
// Five printed sizes on the vases/accents row. Not named on the card; form labels are Extra small → Extra large.
const ACCENT_SIZE_INDEX = {
  xs: 0, xsmall: 0, extrasmall: 0, 'extra-small': 0, 'extra small': 0,
  small: 1, medium: 2, large: 3,
  xl: 4, xlarge: 4, extralarge: 4, 'extra-large': 4, 'extra large': 4,
};
const kindKey = (kind) => String(kind || '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/é/g, 'e');
const KIND_LOOKUP = (() => {
  const map = new Map();
  const add = (k) => { if (k) map.set(kindKey(k), k); };
  Object.keys(config.pricing.furniture.items || {}).forEach(add);
  (DECOR_KINDS || []).forEach(add);
  ((config.pricing.furniture.accents && config.pricing.furniture.accents.kinds) || []).forEach(add);
  Object.keys(config.pricing.furniture.priceAs || {}).forEach(add);
  if (config.pricing.furniture.accents && config.pricing.furniture.accents.label) add(config.pricing.furniture.accents.label);
  add('accent');
  add('Wall Décor');
  map.set(kindKey('Wall Décor'), 'Wall Decor');
  ['Planter', 'Planters', 'Pot', 'Pots', 'Large pot', 'Large pots', 'Planters and pots', 'Planters & pots'].forEach((k) => map.set(kindKey(k), 'Planters & pots'));
  return map;
})();
/** Canonical rate-card kind for a furniture/décor label. Case and extra whitespace match; unknown labels return ''. */
function canonicalFurnitureKind(kind) {
  const key = kindKey(kind);
  if (!key) return '';
  return KIND_LOOKUP.get(key) || '';
}
const isAccentKind = (kind) => ACCENT_KINDS.has(canonicalFurnitureKind(kind) || kind);
const money = (n) => Math.round(n * 100) / 100;
const numVal = (s) => { const n = Number(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
// Round up to the next $5 (exact multiples of $5 stay). Cents first so 100.0000001 does not jump to $105.
const roundUpTo = (n, step = 5) => {
  const cents = Math.round(Number(n) * 100) / 100;
  if (!(cents > 0)) return 0;
  return Math.ceil(cents / step - 1e-9) * step;
};
// Customer-facing prices: nearest $5, no cents, half-up at the $2.50 midpoint (272.50 → 275, 236.25 → 235).
const roundToNearest5 = (n) => {
  const x = Number(n);
  if (!Number.isFinite(x) || x === 0) return 0;
  const sign = x < 0 ? -1 : 1;
  const cents = Math.round(Math.abs(x) * 100);
  const rem = cents % 500;
  const rounded = rem >= 250 ? cents - rem + 500 : cents - rem;
  return sign * (rounded / 100);
};
const dollars = (n) => {
  const x = Number(n || 0);
  const cents = Math.round(x * 100) % 100 !== 0;
  return '$' + x.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
};
const isProtectionLine = (l) => !!(l && (l.kind === 'protection' || l.protection));
// Required Declared Value Protection is exactly 1% of each eligible piece. Never round the charge itself.
function roundProtectionAmount(n) {
  const exact = money(n);
  return exact > 0 ? exact : 0;
}
function roundCustomerTotal(n) {
  const exact = money(n);
  if (!(exact > 0)) return 0;
  // Keep cents that come from exact Declared Value Protection or the per-piece high-value charge.
  if (Math.abs(exact % 5) > 0.001) return exact;
  return roundToNearest5(exact);
}
const foldedChargeOf = (lines) => money((lines || []).reduce((s, l) => s + (l && l.kind === 'highvalue' ? (Number(l.amount) || 0) : (Number(l && l.valueCharge) || 0)), 0));
// Round service / discount lines to the nearest $5. Keep Declared Value Protection and the folded
// high-value charge exact. A null target keeps the per-line rounded sum; a numeric target still
// nudges one service line so older callers can match a cart-level total.
function applyCustomerLineRounding(lines, target) {
  if (!Array.isArray(lines) || !lines.length) return money(target || 0);
  const amt = (l) => Number(l.after != null ? l.after : l.amount) || 0;
  const setAmt = (l, v) => { l.amount = v; if (l.after != null) l.after = v; if (l.each != null && l.qty) l.each = money(v / l.qty); };
  lines.forEach((l) => {
    if (isProtectionLine(l) || (l && l.kind === 'highvalue') || (l && l.exactCents)) { setAmt(l, money(amt(l))); return; }
    if (l.paintGroup) return;
    const vc = Number(l.valueCharge) || 0;
    if (vc) {
      const base = money(amt(l) - vc);
      const roundedBase = base < 0 ? -roundToNearest5(-base) : roundToNearest5(base);
      setAmt(l, money(roundedBase + vc));
      return;
    }
    setAmt(l, amt(l) < 0 ? -roundToNearest5(-amt(l)) : roundToNearest5(amt(l)));
  });
  // Grouped painting rates stay one rate-card total. High-value paintings are split onto
  // their own lines, so rounding each share alone can miss that total by $5. Round the
  // group's unrounded service sum, then spread the remainder across its painting lines.
  // The folded high-value charge stays exact on each line.
  const groups = new Map();
  lines.forEach((l) => {
    if (!l || !l.paintGroup || isProtectionLine(l)) return;
    if (!groups.has(l.paintGroup)) groups.set(l.paintGroup, []);
    groups.get(l.paintGroup).push(l);
  });
  groups.forEach((groupLines) => {
    const rows = groupLines.map((l) => {
      const vc = Number(l.valueCharge) || 0;
      const base = money(amt(l) - vc);
      const rounded = base < 0 ? -roundToNearest5(-base) : roundToNearest5(base);
      return { l, vc, rounded };
    });
    const target = roundToNearest5(money(groupLines.reduce((s, l) => s + (amt(l) - (Number(l.valueCharge) || 0)), 0)));
    let sumRounded = money(rows.reduce((s, r) => s + r.rounded, 0));
    let diff = money(target - sumRounded);
    let guard = 0;
    while (Math.abs(diff) >= 4.999 && rows.length && guard < rows.length * 40) {
      const step = diff > 0 ? 5 : -5;
      const row = rows[guard % rows.length];
      if (!(step < 0 && row.rounded + step < 0)) {
        row.rounded = money(row.rounded + step);
        diff = money(diff - step);
      }
      guard += 1;
    }
    rows.forEach((r) => setAmt(r.l, money(r.rounded + r.vc)));
  });
  let sum = money(lines.reduce((s, l) => s + amt(l), 0));
  const diff = target == null ? 0 : money(target - sum);
  if (diff) {
    let idx = lines.findIndex((l) => l.kind !== 'discount' && !isProtectionLine(l) && amt(l) > 0);
    if (idx < 0) idx = lines.findIndex((l) => amt(l) !== 0);
    if (idx < 0) idx = lines.length - 1;
    setAmt(lines[idx], money(amt(lines[idx]) + diff));
  }
  markIncludedProtection(lines);
  return money(lines.reduce((s, l) => s + amt(l), 0));
}
function syncRoundedAddons(q, total) {
  const lines = q.lines || [];
  const amt = (l) => Number(l.after != null ? l.after : l.amount) || 0;
  const protSum = money(lines.filter((l) => l.kind === 'protection' || l.protection).reduce((s, l) => s + amt(l), 0));
  if (q.protection) {
    q.protection.amount = protSum;
    if (Array.isArray(q.protection.pieces) && q.protection.pieces.length) {
      q.protection.pieces.forEach((p) => { p.amount = money(p.amount); });
      if (q.protection.pieces.length === 1) q.protection.pieces[0].amount = protSum;
    }
  }
  if (q.protectionOption) q.protectionOption.amount = q.protection ? q.protection.amount : roundProtectionAmount(q.protectionOption.amount);
  if (q.protectionAmount != null) q.protectionAmount = protSum;
  if (q.discount && q.discount.applied) {
    const disc = lines.find((l) => l.kind === 'discount');
    if (disc) q.discount.amount = Math.abs(amt(disc));
    else q.discount.amount = roundToNearest5(q.discount.amount);
  }
  if (q.quoteRange) {
    q.quoteRange.low = roundToNearest5(q.quoteRange.low);
    q.quoteRange.high = roundToNearest5(q.quoteRange.high);
  }
  q.total = total;
  if (q.regularTotal != null) q.regularTotal = total;
  markIncludedProtection(lines);
  return q;
}

// Required protection never displays as $0 / Included. A $0 line is only possible when there is no declared value.
function markIncludedProtection(lines) {
  (lines || []).forEach((l) => {
    if (isProtectionLine(l)) delete l.included;
  });
  return lines;
}

// Face size only (width and height). Depth does not choose a mirror rate.
const DEFAULT_MIRROR_INSTALL_TIERS = [
  { maxInches: 48, price: 85 },
  { maxInches: 54, price: 150 },
  { maxInches: 60, price: 275 },
  { maxInches: 66, price: 425 },
  { underInches: 72, price: 600 },
  { minInches: 72, price: 825 },
];
const DEFAULT_MIRROR_TRANSPORT_TIERS = [
  { maxInches: 50, price: 200 },
  { underInches: 60, price: 275 },
  { underInches: 65, price: 350 },
  { underInches: 70, price: 450 },
  { minInches: 70, price: 600 },
];
function mirrorFaceInches(it) {
  return Math.max(numVal(it && it.w), numVal(it && it.h));
}
function mirrorTierMatches(size, tier) {
  if (tier.maxInches != null && !(size <= tier.maxInches)) return false;
  if (tier.underInches != null && !(size < tier.underInches)) return false;
  if (tier.minInches != null && !(size >= tier.minInches)) return false;
  if (tier.overInches != null && !(size > tier.overInches)) return false;
  return true;
}
function pickMirrorTier(it, tiers) {
  const size = mirrorFaceInches(it);
  return (tiers || []).find((tier) => mirrorTierMatches(size, tier)) || { price: 0 };
}
function mirrorInstallTier(it) {
  const cfg = config.pricing.mirrorInstall || {};
  return pickMirrorTier(it, cfg.tiers || DEFAULT_MIRROR_INSTALL_TIERS);
}
function mirrorTransportTier(it) {
  const cfg = config.pricing.mirrorTransport || {};
  return pickMirrorTier(it, cfg.tiers || DEFAULT_MIRROR_TRANSPORT_TIERS);
}
function mirrorInstallRate(it) {
  return Math.max(85, Number(mirrorInstallTier(it).price) || 0);
}
function mirrorTransportRate(it) {
  return Math.max(200, Number(mirrorTransportTier(it).price) || 0);
}
function paintingOversize(it, feeKey) {
  const lp = config.pricing.largePainting || {};
  const maxSide = Math.max(numVal(it && it.w), numVal(it && it.h), numVal(it && it.d));
  return maxSide >= (lp.overInches || 72) ? (lp[feeKey] || 0) : 0;
}
function paintingInstallUnit(it, hangShare, includeInstall) {
  if (!includeInstall) return 0;
  return hangShare + paintingOversize(it, 'installFee');
}
function paintingTransportUnit(it, paintShare, includeTransport) {
  if (!includeTransport) return 0;
  return paintShare + paintingOversize(it, 'deliveryFee');
}
function applyMirrorMultiplier(base, mult, roundTo) {
  if (!(mult > 1)) return base;
  return roundUpTo(base * mult, roundTo || 5);
}
function mirrorInstallUnit(it, hangShare, includeInstall) {
  if (!includeInstall || !isMirrorItem(it)) return paintingInstallUnit(it, hangShare, includeInstall);
  return mirrorInstallRate(it);
}
function mirrorInstallExtra(it, hangShare, includeInstall) {
  if (!includeInstall || !isMirrorItem(it)) return 0;
  return mirrorInstallRate(it);
}
function mirrorTransportUnit(it, paintShare, includeTransport) {
  if (!includeTransport || !isMirrorItem(it)) return paintingTransportUnit(it, paintShare, includeTransport);
  return mirrorTransportRate(it);
}
function mirrorTransportExtra(it, paintShare, includeTransport) {
  if (!includeTransport || !isMirrorItem(it)) return 0;
  return mirrorTransportRate(it);
}
function mirrorTierLabel(tier) {
  if (tier && tier.overInches) return `over ${tier.overInches}"`;
  if (tier && tier.minInches) return `${tier.minInches}"+`;
  return '';
}
// "1, 3–5": piece numbers as short text.
const pieceNums = (arr) => { const a = [...new Set(arr)].sort((x, y) => x - y); const parts = []; for (let i = 0; i < a.length;) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; parts.push(j - i >= 2 ? `${a[i]}–${a[j]}` : a.slice(i, j + 1).join(', ')); i = j + 1; } return parts.join(', '); };
function addMirrorMultiplierLines(items, include, extraFn, share, kind, member, add) {
  if (!include) return;
  const buckets = new Map();
  const named = !items.some((x) => parseInt(x.qty, 10) > 1);
  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    if (!isMirrorItem(it)) continue;
    const tier = kind === 'install' ? mirrorInstallTier(it) : mirrorTransportTier(it);
    if (!(tier.multiplier > 1)) continue;
    const q = Math.max(1, parseInt(it.qty, 10) || 1);
    const extra = extraFn(it, share, include);
    if (!extra) continue;
    const key = mirrorTierLabel(tier);
    const cur = buckets.get(key) || { extra: 0, count: 0, nums: [] };
    cur.extra += extra * q;
    cur.count += q;
    if (named) cur.nums.push(idx + 1);
    buckets.set(key, cur);
  }
  const title = kind === 'install' ? 'Large mirror install' : 'Large mirror pickup & delivery';
  [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).forEach(([label, b]) => {
    add(`${title} (${label}) × ${b.count}${member ? ' (member)' : ''}${b.nums.length ? ` (${b.nums.length === 1 ? 'Piece' : 'Pieces'} ${pieceNums(b.nums)})` : ''}`, b.extra);
  });
}

function largestDim(it) {
  return Math.max(0, numVal(it && it.w), numVal(it && it.h), numVal(it && it.d));
}
function pieceWeight(it) {
  if (!it || it.weightUnsure) return null;
  const n = numVal(it.weight);
  return n > 0 ? n : null;
}
function accessWeightRate(it, fees) {
  const rows = (fees || (config.pricing.accessFees || {})).weight || [];
  const w = pieceWeight(it);
  if (w == null) return 0;
  const hit = rows.find((row) => (row.exclusive ? w > row.minLb : w >= row.minLb));
  return hit ? hit.fee : 0;
}
function accessSizeRate(it, fees) {
  const rows = (fees || (config.pricing.accessFees || {})).size || [];
  const d = largestDim(it);
  const hit = rows.find((row) => (row.exclusive ? d > row.minIn : d >= row.minIn));
  return hit ? hit.fee : 0;
}
function accessPieceRate(it, fees) {
  const f = fees || config.pricing.accessFees || {};
  const weightRate = accessWeightRate(it, f);
  const sizeRate = accessSizeRate(it, f);
  return Math.max(weightRate, sizeRate);
}
// How many flight-units to charge at a stop. None / ≤3 steps = 0; half flight = 0.5; else the flight count.
function flightUnits(addr) {
  if (!addr) return 0;
  const kind = addr.stairKind || (addr.steps && !(Number(addr.stairs) > 0) ? 'steps' : (Number(addr.stairs) > 0 ? (Number(addr.stairs) === 0.5 ? 'half' : 'flights') : 'none'));
  if (kind === 'none' || kind === 'steps') return 0;
  if (kind === 'half') return 0.5;
  const n = Number(addr.stairs);
  if (addr.stairsPlus && !(Number.isInteger(n) && n >= 4)) return 0; // "4+ flights" without a valid whole number yet
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function stairsPresent(addr) {
  if (!addr) return false;
  const kind = addr.stairKind || (addr.steps && !(Number(addr.stairs) > 0) ? 'steps' : (Number(addr.stairs) > 0 ? 'flights' : 'none'));
  return kind !== 'none' && kind !== '';
}
function stairsLabel(addr) {
  if (!addr) return '';
  const kind = addr.stairKind || (addr.steps && !(Number(addr.stairs) > 0) ? 'steps' : (Number(addr.stairs) === 0.5 ? 'half' : (Number(addr.stairs) > 0 ? 'flights' : 'none')));
  if (kind === 'steps') return '3 steps or fewer';
  if (kind === 'half') return 'Half flight of stairs';
  const n = Number(addr.stairs) || 0;
  if (kind === 'flights' || n > 0) return `${n} flight${n === 1 ? '' : 's'} of stairs`;
  return '';
}
function flightsPhrase(units) {
  if (units === 0.5) return '½ flight';
  if (units === 1) return '1 flight';
  return `${units} flights`;
}
function stopAccessName(key, service) {
  if (key === 'pickup') return 'pickup';
  if (service === 'install_only') return 'install';
  if (service === 'crating_shipping') return 'destination';
  return 'delivery';
}
function needsStairwellFit(it, order) {
  if (largestDim(it) <= 80) return false;
  const sv = SERVICES[order.service || 'pickup_delivery'] || {};
  const stops = [];
  if (sv.needsPickup) stops.push(order.pickup);
  stops.push(order.dropoff);
  // Real stairs always ask; "A few steps (3 or fewer)" only when the piece is also heavy (over 150 lb).
  const kinds = stops.filter(Boolean).filter(stairsPresent).map((a) => a.stairKind || (a.steps && !(Number(a.stairs) > 0) ? 'steps' : 'flights'));
  if (kinds.some((k) => k !== 'steps')) return true;
  return kinds.includes('steps') && (pieceWeight(it) || 0) > 150;
}

const FRAME_TYPE_SHORT = { small: 'small/light', medium: 'medium', large: 'large/heavy' };

function frameInstallFee(it) {
  const hf = (config.pricing.heavyFrame || {});
  if (!it || it.framed !== 'yes' || !it.frameType || !hf.install) return 0;
  const dim = largestDim(it);
  const ask = hf.askOverInches || 48;
  const mid = hf.midInches || 72;
  if (!(dim >= ask)) return 0;
  const table = dim >= mid ? hf.install.over72 : hf.install.upTo72;
  return (table && table[it.frameType]) || 0;
}
function hangInstallSurcharge(it) {
  const hi = config.pricing.hangInstall || {};
  if (!it || it.hangHeight !== 'higher') return { fee: 0, kind: 'standard', review: false };
  const where = it.hangWhere;
  if (where === 'mantel') {
    const mantel = hi.mantel;
    const fee = typeof mantel === 'number' ? mantel : 0;
    return { fee, kind: 'mantel', review: false };
  }
  if (where === 'high') return { fee: hi.high || 0, kind: 'high', review: false };
  if (where === 'stairwell') return { fee: hi.stairwell || 0, kind: 'stairwell', review: false };
  if (where === 'other') return { fee: hi.other || 0, kind: 'other', review: true };
  return { fee: 0, kind: where || 'higher', review: false };
}
function hangInstallLabel(kind) {
  return { mantel: 'Install above a mantel', high: 'High-wall install', stairwell: 'Stairwell install', other: 'Custom hanging location' }[kind] || 'Install surcharge';
}
// Top of the piece in feet. h is the vertical Height field on the form (W × H × D).
function hangTopFt(it) {
  if (!it) return null;
  const bottom = normalizeHangBottomFt(it.hangBottomFt);
  const h = Number(it.h);
  if (bottom === '' || !Number.isFinite(h) || !(h > 0)) return null;
  return bottom + h / 12;
}
function hangHeightTier(top) {
  const cfg = config.pricing.hangHeightTiers || {};
  if (top == null || !Number.isFinite(top)) return null;
  const start = cfg.startFt != null ? cfg.startFt : 10;
  // Up to 10 ft inclusive: no additional height charge.
  if (top <= start + 1e-9) return null;
  const hit = (cfg.tiers || []).find((row) => top > row.fromFt + 1e-9 && top <= row.toFt + 1e-9);
  if (hit) return { custom: false, fee: hit.fee, fromFt: hit.fromFt, toFt: hit.toFt };
  // Above 20 ft, +$150 for each additional 2 ft or part of one (20.5–22 +$850, 22–24 +$1,000).
  const last = (cfg.tiers || [])[(cfg.tiers || []).length - 1];
  if (!last) return null;
  const step = cfg.stepFt || 2;
  const extra = cfg.extraPerStep != null ? cfg.extraPerStep : 150;
  const n = Math.ceil((top - last.toFt) / step - 1e-9);
  if (!(n > 0)) return { custom: false, fee: last.fee, fromFt: last.fromFt, toFt: last.toFt };
  const fromFt = last.toFt + (n - 1) * step;
  return { custom: false, fee: last.fee + n * extra, fromFt, toFt: fromFt + step };
}
function hangTooHigh() {
  // v36: every install height is priced. The old 18 ft custom-quote gate is gone.
  return false;
}
const ELEVATED_HANG = new Set(['mantel', 'high', 'stairwell']);
function hangHeightMissing(it, service) {
  const sv = SERVICES[service || 'pickup_delivery'];
  if (!sv || !sv.install || !it) return false;
  const bottom = normalizeHangBottomFt(it.hangBottomFt);
  // An entered hanging height that cannot be turned into a top (missing piece height)
  // must not fall through to the $85 / location-only price.
  if (bottom !== '' && hangTopFt(it) == null) return true;
  if (it.hangHeight !== 'higher' || !ELEVATED_HANG.has(it.hangWhere)) return false;
  return bottom === '';
}

// Heavy wall pieces (Chad, Nov 21 2026): config.pricing.wallArtWeight. Painting, photograph, mirror (incl. Décor → Mirror), other wall art.
function isWallDecorKind(kind) {
  const canon = canonicalFurnitureKind(kind) || kind;
  return WALL_DECOR_KINDS.includes(canon) || WALL_DECOR_KINDS.includes(pricedKind(canon));
}
function isWallArtWeightType(it) {
  const cfg = config.pricing.wallArtWeight || {};
  if (it && (it.type === 'decor') && isWallDecorKind(it.furnitureKind)) return true;
  const t = isMirrorItem(it) ? 'mirror' : ((it && it.type) || 'painting');
  return (cfg.types || []).includes(t);
}
const partnerWallOrder = (order) => !!(order && (order.partnerOrder || order.skipVolumeDiscount));
function wallLookupLb(w) {
  return w;
}
function wallArtWeightFee(it, order) {
  const cfg = config.pricing.wallArtWeight || {};
  if (!it || !isWallArtWeightType(it)) return 0;
  const w = pieceWeight(it);
  if (w == null || wallArtTooHeavy(it, order)) return 0;
  const look = wallLookupLb(w);
  const hit = (cfg.tiers || []).slice().sort((a, b) => b.overLb - a.overLb).find((row) => look >= row.overLb);
  return hit ? hit.fee : 0;
}
function wallArtWeightTier(it, order) {
  const cfg = config.pricing.wallArtWeight || {};
  const w = pieceWeight(it);
  if (w == null) return 0;
  const look = wallLookupLb(w);
  const hit = (cfg.tiers || []).slice().sort((a, b) => b.overLb - a.overLb).find((row) => look >= row.overLb);
  return hit ? hit.overLb : 0;
}
function wallArtInstallFee(it, order) {
  const cfg = config.pricing.wallArtWeight || {};
  if (!it || !isWallArtWeightType(it)) return 0;
  const w = pieceWeight(it);
  if (w == null || wallArtTooHeavy(it, order)) return 0;
  const look = wallLookupLb(w);
  const hit = (cfg.installTiers || []).slice().sort((a, b) => b.overLb - a.overLb).find((row) => look >= row.overLb);
  return hit ? hit.fee : 0;
}
function wallArtTooHeavy(it, order) {
  const cfg = config.pricing.wallArtWeight || {};
  if (!it || !isWallArtWeightType(it)) return false;
  const w = pieceWeight(it);
  if (w == null) return false;
  // CAD and Paloma's: 300 lb and over is a custom quote. Anything below 300 stays priced.
  const cadMax = cfg.cadMaxLb != null ? cfg.cadMaxLb : (cfg.maxLb || 300);
  return w >= cadMax;
}
// Hanging hardware on the back of each hung piece (Chad, Nov 21 2026): config.pricing.hangHardware, install jobs only.
function hardwareFee(it) {
  const hh = config.pricing.hangHardware || {};
  const row = it && it.hardware && hh[it.hardware];
  if (!row || row.unsure) return 0;
  return row.fee || 0;
}
function hardwareUnsure(it) {
  const hh = config.pricing.hangHardware || {};
  const row = it && it.hardware && hh[it.hardware];
  return !!(row && row.unsure);
}
function hardwareLabel(it) {
  const hh = config.pricing.hangHardware || {};
  const row = it && it.hardware && hh[it.hardware];
  return row ? row.label : '';
}

function addInstallSurchargeLines(order, add, notes) {
  const service = order.service || 'pickup_delivery';
  const includeInstall = !!(SERVICES[service] && SERVICES[service].install);
  if (!includeInstall) return;
  const items = Array.isArray(order.items) ? order.items : [];
  const mid = (config.pricing.heavyFrame || {}).midInches || 72;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const q = Math.max(1, parseInt(it.qty, 10) || 1);
    const piece = 'Piece ' + (i + 1);
    const inst = frameInstallFee(it);
    if (inst) {
      const dim = largestDim(it);
      const typ = FRAME_TYPE_SHORT[it.frameType] || it.frameType;
      const qtyBit = q > 1 ? ' × ' + q : '';
      add('Framed installation surcharge (added): +$' + inst + ' — ' + piece + ' (' + typ + ')' + qtyBit, inst * q);
    }
    if (!['sculpture', 'furniture', 'other', 'custom'].includes(it.type || 'painting')) {
      const hw = hardwareFee(it);
      if (hw) add('Hanging hardware — ' + piece + ' (' + hardwareLabel(it).replace(/^No hardware, needs /, '').replace(/ \(hanging labor\)$/, '').replace(/ already installed$/, '') + (/\(hanging labor\)$/.test(hardwareLabel(it)) ? ', hanging labor' : '') + ')' + (q > 1 ? ' × ' + q : ''), hw * q);
    }
    const hang = hangInstallSurcharge(it);
    if (hang.review) notes.push(piece + ' has a custom hanging location — CAD will confirm.');
    const tier = hangHeightTier(hangTopFt(it));
    const qtyBit = q > 1 ? ' × ' + q : '';
    // Greater-of: the height tier replaces the location charge only when it is strictly greater.
    if (tier && !tier.custom && tier.fee > hang.fee) add('Install height ' + tier.fromFt + ' to ' + tier.toFt + ' ft — ' + piece + qtyBit, tier.fee * q);
    else if (hang.fee) add(hangInstallLabel(hang.kind) + ' — ' + piece + qtyBit, hang.fee * q);
  }
}

const ELEVATOR_RATE = 0.5; // share of the one-flight stair rate (Chad to confirm the amount)
function addAccessFeeLines(order, add, notes) {
  const fees = config.pricing.accessFees || {};
  const service = order.service || 'pickup_delivery';
  const sv = SERVICES[service] || {};
  const items = Array.isArray(order.items) ? order.items : [];
  const stops = [];
  if (sv.needsPickup) stops.push(['pickup', order.pickup]);
  stops.push(['dropoff', order.dropoff]);
  let flagged = false;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const q = Math.max(1, parseInt(it.qty, 10) || 1);
    const rate = accessPieceRate(it, fees);
    const piece = `Piece ${i + 1}`;
    const unknown = pieceWeight(it) == null && !!it.weightUnsure;
    for (const [key, addr] of stops) {
      if (!addr) continue;
      const units = flightUnits(addr);
      const carry = !!addr.technicalCarry;
      if (!units && !carry && addr.accessMode !== 'elevator') continue;
      if (unknown) flagged = true;
      const stop = stopAccessName(key, service);
      if (units && rate) {
        const amount = money(units * rate * q);
        const qtyBit = q > 1 ? ` × ${q}` : '';
        add(`Stairs — ${piece}, ${stop} (${flightsPhrase(units)} × $${rate}${qtyBit})`, amount);
      }
      // Elevator handling (Chad, Nov 23 2026): heavy or large pieces only, half the one-flight stair rate for that piece.
      // Partner (Paloma's) orders keep their agreed pricing.
      if (addr.accessMode === 'elevator' && rate && !order.partnerOrder) {
        const unit = money(rate * ELEVATOR_RATE);
        add(`Elevator handling — ${piece}, ${stop} ($${unit}${q > 1 ? ` × ${q}` : ''})`, money(unit * q));
      }
      if (carry && rate) {
        const amount = money(rate * q);
        const qtyBit = q > 1 ? ` × ${q}` : '';
        add(`Technical carry — ${piece}, ${stop} ($${rate}${qtyBit})`, amount);
      }
    }
  }
  if (flagged) notes.push('One piece’s weight wasn’t provided, so CAD will confirm any stairs or carry fee.');
  // Access “Not sure”: priced without stairs, but flagged so CAD confirms before the job.
  if (stops.some(([, a]) => ACCESS.needsReview(a))) notes.push(ACCESS.PRICE_NOTE);
  if (ACCESS.weightUnconfirmed(items)) notes.push(ACCESS.WEIGHT_NOTE);
}


function paymentPlan(total, service) {
  const c = config.payment;
  const when = service === 'install_only' ? 'at installation' : c.balanceDueLabel;
  const whole = money(total);
  if (whole >= c.depositThreshold) {
    const dueNow = roundToNearest5(whole * c.depositPercent / 100);
    const balanceDue = money(whole - dueNow);
    return {
      paymentPlan: 'deposit', dueNow, balanceDue, balanceWhen: when,
      paymentSummary: `Deposit ${dollars(dueNow)} due at booking. Balance ${dollars(balanceDue)} is collected ${when}.`,
    };
  }
  return { paymentPlan: 'full', dueNow: whole, balanceDue: 0, balanceWhen: null, paymentSummary: 'Paid in full at booking' };
}

function tablePrice(table, count, member) {
  if (count <= 0) return 0;
  const list = member ? table.member : table.nonMember;
  if (count <= list.length) return list[count - 1];
  const extra = member && table.memberExtra != null ? table.memberExtra : table.extra;
  return list[list.length - 1] + (count - list.length) * extra;
}

function sculpturePrice(weight, member) {
  const p = config.pricing;
  const w = Number(weight) || 0;
  for (const row of p.sculptureByWeight) {
    if (w <= row.maxLbs) return member ? row.member : row.nonMember;
  }
  return member ? p.sculptureOver700.member : p.sculptureOver700.nonMember;
}

// Mirror and Wall Decor keep the published card rates on the public site (Chad, Dec 29 2026).
// Wall sculptures and tapestries price as Wall Decor, so they keep those rates too.
const KEEP_PUBLIC_FURNITURE_STANDARD = new Set(['Mirror', 'Wall Decor']);
function formerMemberFurnitureRate(key, idx, list) {
  const printed = config.pricing.furniture.itemMembers && config.pricing.furniture.itemMembers[key];
  if (printed && printed[idx] != null) return printed[idx];
  return money(list[idx] * (1 - config.pricing.membership.discount));
}

function furniturePrice(kind, sizeClass, member, partner) {
  const key = pricedKind(canonicalFurnitureKind(kind) || kind);
  const list = config.pricing.furniture.items[key];
  if (!list) return 0;
  const idx = SIZE_INDEX[String(sizeClass || 'medium').toLowerCase()] ?? 1;
  // Paloma's dining chairs charge the same CAD customer prices. Other partnership rows stay on the former member rates.
  if (member && key === 'Dining Chair (Single)') {
    const chair = config.pricing.furniture.customerList && config.pricing.furniture.customerList['Dining Chair (Single)'];
    if (chair && chair[idx] != null) return chair[idx];
  }
  if (member) return formerMemberFurnitureRate(key, idx, list);
  // Paloma's struck-through standards for these items keep the previous CAD customer prices.
  const palomaRecliner = partner && config.pricing.furniture.palomaStandardRecliner;
  if (palomaRecliner && key === 'Recliner / Lounge Chair') return palomaRecliner[idx];
  const palomaArmchair = partner && config.pricing.furniture.palomaStandardArmchair;
  if (palomaArmchair && key === 'Armchair / Accent Chair') return palomaArmchair[idx];
  const palomaOttoman = partner && config.pricing.furniture.palomaStandardOttoman;
  if (palomaOttoman && key === 'Ottoman') return palomaOttoman[idx];
  const palomaSide = partner && config.pricing.furniture.palomaStandardSideTable;
  if (palomaSide && key === 'Side Table') return palomaSide[idx];
  const palomaFloor = partner && config.pricing.furniture.palomaStandardFloorLamp;
  if (palomaFloor && key === 'Floor Lamp') return palomaFloor[idx];
  const palomaCredenza = partner && config.pricing.furniture.palomaStandardCredenza;
  if (palomaCredenza && key === 'Credenza / Sideboard') return palomaCredenza[idx];
  // Public site: one standard price. Furniture and décor use the former member rates,
  // except Mirror and Wall Decor, which keep the published card rates.
  if (KEEP_PUBLIC_FURNITURE_STANDARD.has(key)) return list[idx];
  const listed = config.pricing.furniture.customerList && config.pricing.furniture.customerList[key];
  if (listed && listed[idx] != null) return listed[idx];
  const setCount = config.pricing.furniture.chairSets && config.pricing.furniture.chairSets[key];
  if (setCount) {
    const each = config.pricing.furniture.customerList['Dining Chair (Single)'];
    return money(setCount * each[idx]);
  }
  return formerMemberFurnitureRate(key, idx, list);
}

function accentPrice(sizeClass, member, kind) {
  const row = config.pricing.furniture.accents;
  // Paloma's partnership keeps the former member accent rates. The public site uses Chad's Dec 30 customer prices.
  const list = member ? row.member : (row.customer || row.member);
  const raw = String(sizeClass || 'medium').toLowerCase();
  // Older orders used the lumped label with only Small/Medium/Large, mapped to the first three prices.
  const canon = canonicalFurnitureKind(kind) || kind;
  const idx = (canon === row.label || canon === 'accent')
    ? (SIZE_INDEX[raw] ?? 1)
    : (ACCENT_SIZE_INDEX[raw] ?? 2);
  // Planters and pots keep the accent sizes, except the public Medium price.
  if (!member && canon === 'Planters & pots' && idx === 2 && row.planterMedium != null) return row.planterMedium;
  return list[Math.min(list.length - 1, Math.max(0, idx))];
}

// Line types that may carry the folded 0.75% value charge (allowlist). Everything else (protection, discount, unknown) is never a target.
const FOLD_ELIGIBLE_KINDS = new Set(['service', 'transport']);
// A line can carry a folded value charge only if it is an allowlisted type AND has a positive price of its own (value charges already on it do not count).
const isFoldEligible = (l) => !!l && FOLD_ELIGIBLE_KINDS.has(l.kind) && Number.isFinite(l.amount) && money(l.amount - (l.valueCharge || 0)) > 0;
function pickFoldTarget(lines, includeTransport, ownLine) {
  if (isFoldEligible(ownLine)) return ownLine;
  return (includeTransport && lines.find((l) => isFoldEligible(l) && /^(Painting delivery|Wall art delivery)\b/.test(l.label)))
    || lines.find((l) => isFoldEligible(l) && /^(Painting installation|Hanging \(paintings)/.test(l.label))
    || lines.find((l) => isFoldEligible(l) && l.kind === 'transport')
    || lines.find(isFoldEligible)
    || null;
}

function quote(order, opts = {}) {
  const p = config.pricing;
  const lines = [];
  const notes = [];
  // One entry = one piece (Chad, Nov 18 2026): any legacy qty > 1 is expanded into separate pieces here, so pricing, labels
  // and totals are always per piece. Partner (Paloma's) catalog lines keep their quantity.
  const partnerQty = !!(order && (order.partnerOrder || order.skipVolumeDiscount));
  if (order && Array.isArray(order.items)) {
    order = { ...order, items: order.items.map((it) => (it && typeof it === 'object' ? { ...it } : it)) };
    normalizeHangBottomItems(order.items);
  }
  if (!partnerQty && order && Array.isArray(order.items)) order = { ...order, items: piecesOf(order) };
  const service = order.service || 'pickup_delivery';
  const sv = SERVICES[service];
  if (sv && sv.shipping) return shippingQuote(order, !!order.outOfState);
  if (isOutOfState(order)) return shippingQuote(order, true);
  const items = Array.isArray(order.items) && order.items.length ? order.items : [{ qty: 1, type: 'painting' }];
  // The public site has one standard price list (Chad, Nov 19 2026; furniture/décor simplified Dec 29 2026):
  // any member flag or code on a normal order is ignored. Only the partner showroom flow
  // (Paloma's: partnerOrder / skipVolumeDiscount) still prices paintings, sculpture, Mirror, and Wall Decor
  // from the partnership rate card. Furniture and décor already match Paloma's rates on the public site.
  const membership = partnerQty ? resolveMember(order) : null;
  const member = !!membership;
  const includeTransport = service !== 'install_only';
  const includeInstall = !!(SERVICES[service] && SERVICES[service].install);
  // Every line carries a type: 'service' (default), 'transport' (standard pickup/delivery), 'protection' or 'discount'. Only service/transport lines can carry a folded value charge.
  const add = (label, amount) => { if (amount) { const line = { label, amount: money(amount), kind: amount < 0 ? 'discount' : 'service' }; lines.push(line); return line; } };
  // Standard pickup + delivery transport lines are tagged, so a delivery credit code can reach them and nothing else.
  const addT = (label, amount) => { const line = add(label, amount); if (line && line.kind !== 'discount') line.kind = 'transport'; return line; };

  let wallOtherCount = 0, customRequest = false;
  let paintingCount = 0, largePaintings = 0, declared = 0, otherItems = false;
  let heavyFrameDel = 0;
  let weightReview = false;
  let wallDecorCount = 0, largeWallDecor = 0;
  let unknownFurnitureKind = false;
  let stairs = false;

  // Placement vs hanging (Chad, Nov 15 2026): sculpture, furniture and freestanding pieces are PLACED, never hung or
  // installed. Placement is part of the delivery price on the rate cards (no separate placement rate exists).
  // Only wall-hung pieces (paintings, wall décor, mirrors) are hung and priced from the painting installation table.
  let hungDecorCount = 0, placedCount = 0, quoteHangKinds = [];
  const info = []; // per-item normal price, for the high-value markup (items over $50K)
  const PT = (idx) => (partnerQty ? '' : `Piece ${idx + 1} — `);
  const paintNums = [], largeNums = [], heavyNums = [], largeWallNums = [], hungDecorNums = [];
  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    const q = Math.max(1, parseInt(it.qty, 10) || 1);
    const type = isMirrorItem(it) ? 'mirror' : (it.type || 'painting');
    declared += (Number(it.value) || 0) * q;
    const dims = [it.w, it.h, it.d].map(Number).filter(Boolean);
    const maxSide = dims.length ? Math.max(...dims) : 0;

    if (type === 'sculpture') {
      // Sculpture Delivery Pricing card, by weight. One price covers pickup, delivery and placement (wherever the client wants it;
      // a gallery or warehouse drop is the same price).
      if (it.weightUnsure || !(Number(String(it.weight || '').replace(/,/g, '')) > 0)) {
        weightReview = true;
        info.push({ it, q, unit: 0 });
        placedCount += q;
      } else {
      const unit = includeTransport ? sculpturePrice(it.weight, member) : 0;
      const line = unit ? addT(`${PT(idx)}Sculpture: pickup, delivery & placement (${it.weight || '?'} lb)${q > 1 ? ' × ' + q : ''}${it.description ? ' · ' + it.description : ''}`, unit * q) : undefined;
      info.push({ it, q, unit, line });
      placedCount += q;
      }
    } else if (type === 'other') {
      // Not on any card: priced by weight from the sculpture card (closest published rate), placement included.
      otherItems = true;
      if (it.weightUnsure || !(Number(String(it.weight || '').replace(/,/g, '')) > 0)) {
        weightReview = true;
        info.push({ it, q, unit: 0 });
        placedCount += q;
      } else {
      const unit = includeTransport ? sculpturePrice(it.weight, member) : 0;
      const line = unit ? addT(`${PT(idx)}Fragile / valuable item: pickup, delivery & placement (${it.weight || '?'} lb)${q > 1 ? ' × ' + q : ''}${it.description ? ' · ' + it.description : ''}`, unit * q) : undefined;
      info.push({ it, q, unit, line });
      placedCount += q;
      }
    } else if (type === 'furniture' || type === 'decor') {
      // Furniture & Décor card, by size (Small/Light, Medium/Average, Large/Heavy).
      // Case and extra spaces match the canonical kind. Unknown or missing kinds are a custom quote, never a Declared Value Protection-only payable total.
      const kind = canonicalFurnitureKind(it.furnitureKind);
      if (!kind) {
        unknownFurnitureKind = true;
        info.push({ it, q, unit: 0 });
        placedCount += q;
      } else if (isAccentKind(kind)) {
        const unit = includeTransport ? accentPrice(it.sizeClass, member, kind) : 0;
        const line = unit ? addT(`${PT(idx)}${kind} (${it.sizeClass || 'medium'})${q > 1 ? ' × ' + q : ''}${!partnerQty && it.description ? ' · ' + String(it.description).slice(0, 40) : ''}`, unit * q) : undefined;
        if (line) line.furnitureDecor = true;
        info.push({ it, q, unit, line });
        placedCount += q;
      } else if (isWallDecorKind(kind)) {
        // V9: Wall Decor, wall sculptures and tapestries use the painting / wall-art card.
        paintingCount += q; paintNums.push(idx + 1); wallOtherCount += q;
        const big = maxSide >= p.largePainting.overInches;
        if (big) { largePaintings += q; largeNums.push(idx + 1); }
        const hf = p.heavyFrame || {};
        const heavy = it.framed === 'yes' && it.frameType === 'large' && largestDim(it) >= (hf.askOverInches || 48);
        if (heavy && includeTransport) { heavyFrameDel = (heavyFrameDel || 0) + q; heavyNums.push(idx + 1); }
        info.push({ it, q, painting: true, hung: includeInstall, unit: (big ? (includeTransport ? p.largePainting.deliveryFee : 0) + (includeInstall ? p.largePainting.installFee : 0) : 0) });
      } else {
        const unit = furniturePrice(kind, it.sizeClass, member, partnerQty);
        const isFurniture = type === 'furniture' && !DECOR_KINDS.includes(kind);
        const line = includeTransport && unit ? addT(`${PT(idx)}` + (isFurniture ? `${kind}: pickup, delivery & placement (${it.sizeClass || 'medium'})${q > 1 ? ' × ' + q : ''}` : `${kind} (${it.sizeClass || 'medium'})${q > 1 ? ' × ' + q : ''}`) + (!partnerQty && it.description ? ' · ' + String(it.description).slice(0, 40) : ''), unit * q) : undefined;
        // Mirror and wall décor stay on the painting / mirror cards, so they are not furniture & décor charges.
        if (line && kind !== 'Mirror' && !isWallDecorKind(kind)) line.furnitureDecor = true;
        const bigWall = WALL_DECOR_KINDS.includes(kind) && maxSide >= p.largeWallDecor.overInches;
        if (WALL_DECOR_KINDS.includes(kind)) {
          wallDecorCount += q;
          if (bigWall) { largeWallDecor += q; largeWallNums.push(idx + 1); }
        }
        info.push({ it, q, hung: includeInstall && HUNG_DECOR.includes(kind), unit: (includeTransport ? unit : 0)
          + (bigWall ? (includeTransport ? p.largeWallDecor.deliveryFee : 0) + (includeInstall ? p.largeWallDecor.installFee : 0) : 0), line });
        if (HUNG_DECOR.includes(kind)) { if (includeInstall) { hungDecorCount += q; hungDecorNums.push(idx + 1); } }
        else if (QUOTE_HANG.includes(kind)) { if (includeInstall && !quoteHangKinds.includes(kind)) quoteHangKinds.push(kind); if (!includeInstall) placedCount += q; }
        else placedCount += q;
      }
    } else if (type === 'custom') {
      // "Other request": free text, nothing on the rate cards -> custom quote.
      customRequest = true;
    } else if (type === 'mirror') {
      // Mirrors use their own face-size totals. They do not join the painting quantity table
      // and do not also take the 72"+ painting oversize add-on.
      let line;
      if (includeTransport) line = addT(`${PT(idx)}Mirror delivery`, mirrorTransportRate(it) * q);
      if (includeInstall) { const l = add(`${PT(idx)}Mirror installation`, mirrorInstallRate(it) * q); if (!line) line = l; }
      info.push({ it, q, painting: true, hung: includeInstall, unit: (includeTransport ? mirrorTransportRate(it) : 0) + (includeInstall ? mirrorInstallRate(it) : 0), line });
    } else {
      // Painting, Photograph, Other wall art: painting size/quantity tables.
      paintingCount += q; paintNums.push(idx + 1);
      if (type !== 'painting' && WALL_TYPES.includes(type)) wallOtherCount += q;
      const big = maxSide >= p.largePainting.overInches;
      if (big) { largePaintings += q; largeNums.push(idx + 1); }
      const hf = p.heavyFrame || {};
      const heavy = it.framed === 'yes' && it.frameType === 'large' && largestDim(it) >= (hf.askOverInches || 48);
      if (heavy && includeTransport) { heavyFrameDel = (heavyFrameDel || 0) + q; heavyNums.push(idx + 1); }
      info.push({ it, q, painting: true, hung: includeInstall, unit: (big ? (includeTransport ? p.largePainting.deliveryFee : 0) + (includeInstall ? p.largePainting.installFee : 0) : 0) });
    }
  }

  // Tiered painting/wall-art prices are one rate for the whole group (that is the rate card), so those lines name the pieces they cover.
  const PS = (arr) => (partnerQty || !arr.length ? '' : ` (${arr.length === 1 ? 'Piece' : 'Pieces'} ${pieceNums(arr)})`);
  const paintShare = paintingCount && includeTransport ? tablePrice(p.paintingDelivery, paintingCount, member) / paintingCount : 0;
  // Each PAINTING over $50,000 gets its own moving-price line (Dot, Nov 18 2026): its share of the painting table price, with the 0.75% of its value built in
  // (added below). Ordinary paintings stay grouped. The table price is still worked out for ALL the paintings together, so the order total
  // is exactly what it was; the grouped line simply shows the remainder.
  const ownPaint = partnerQty ? [] : info.filter((x) => x.painting && (x.it.type || 'painting') === 'painting' && numVal(x.it.value) > p.valuation.maxValue);
  const ownIdx = new Set(ownPaint.map((x) => items.indexOf(x.it) + 1));
  const groupNums = (arr) => arr.filter((n) => !ownIdx.has(n));
  if (paintingCount && includeTransport) {
    const total = tablePrice(p.paintingDelivery, paintingCount, member);
    const ownAmt = money(paintShare);
    const rest = paintingCount - ownPaint.length;
    if (rest > 0) { const l = addT(`${wallOtherCount ? 'Wall art delivery (paintings, mirrors & other wall art)' : 'Painting delivery'} × ${rest}${member ? ' (member)' : ''}${PS(groupNums(paintNums))}`, money(total - ownAmt * ownPaint.length)); if (l) l.paintGroup = 'delivery'; }
    ownPaint.forEach((x) => { x.line = addT(`${PT(items.indexOf(x.it))}Painting delivery${member ? ' (member)' : ''}`, ownAmt); if (x.line) x.line.paintGroup = 'delivery'; });
  }
  // Hanging: paintings plus wall-hung décor (wall décor, mirrors) from the Painting Installation table.
  const hangCount = includeInstall ? paintingCount + hungDecorCount : 0;
  const hangShare = hangCount ? tablePrice(p.paintingInstall, hangCount, member) / hangCount : 0;
  if (hangCount) {
    const total = tablePrice(p.paintingInstall, hangCount, member);
    const ownAmt = money(hangShare);
    const rest = hangCount - ownPaint.length;
    if (rest > 0) { const l = add(`${hungDecorCount || wallOtherCount ? 'Hanging (paintings, mirrors, wall art & wall décor)' : 'Painting installation'} × ${rest}${member ? ' (member)' : ''}${PS(groupNums([...paintNums, ...hungDecorNums]))}`, money(total - ownAmt * ownPaint.length)); if (l) l.paintGroup = 'install'; }
    ownPaint.forEach((x) => { const l = add(`${PT(items.indexOf(x.it))}Painting installation${member ? ' (member)' : ''}`, ownAmt); if (l) l.paintGroup = 'install'; if (!x.line) x.line = l; });
  }
  if (includeTransport && largePaintings) { const l = add(`Oversize painting (72"+) delivery × ${largePaintings}${PS(largeNums)}`, largePaintings * p.largePainting.deliveryFee); if (l) l.paintGroup = 'oversize-delivery'; }
  if (includeInstall && largePaintings) { const l = add(`Oversize painting (72"+) install × ${largePaintings}${PS(largeNums)}`, largePaintings * p.largePainting.installFee); if (l) l.paintGroup = 'oversize-install'; }
  const hf = p.heavyFrame || {};
  if (includeTransport && heavyFrameDel) add(`Large/ornate frame (added): +$${hf.deliveryFee || 25}${heavyFrameDel > 1 ? ' × ' + heavyFrameDel : ''}${PS(heavyNums)}`, heavyFrameDel * (hf.deliveryFee || 25));
  if (includeTransport) {
    items.forEach((it, i) => {
      const fee = wallArtWeightFee(it, order);
      if (!fee) return;
      const q = Math.max(1, parseInt(it.qty, 10) || 1);
      const from = wallArtWeightTier(it, order);
      const cap = (p.wallArtWeight && p.wallArtWeight.cadMaxLb) || 300;
      const next = ((p.wallArtWeight && p.wallArtWeight.tiers) || []).map((row) => row.overLb).filter((n) => n > from && n <= cap).sort((a, b) => a - b)[0] || cap;
      add(`Heavy piece surcharge (added, ${from} to ${next - 1} lb): +$${fee}${partnerQty ? '' : ' — Piece ' + (i + 1)}${q > 1 ? ' × ' + q : ''}`, fee * q);
    });
  }
  if (includeInstall) {
    items.forEach((it, i) => {
      const fee = wallArtInstallFee(it, order);
      if (!fee) return;
      const q = Math.max(1, parseInt(it.qty, 10) || 1);
      const from = wallArtWeightTier(it, order);
      const cap = (p.wallArtWeight && p.wallArtWeight.cadMaxLb) || 300;
      const next = ((p.wallArtWeight && p.wallArtWeight.tiers) || []).map((row) => row.overLb).filter((n) => n > from && n <= cap).sort((a, b) => a - b)[0] || cap;
      add(`Heavy piece installation surcharge (added, ${from} to ${next - 1} lb): +$${fee}${partnerQty ? '' : ' — Piece ' + (i + 1)}${q > 1 ? ' × ' + q : ''}`, fee * q);
    });
  }
  addInstallSurchargeLines(order, add, notes);
  if (includeTransport && largeWallDecor) add(`Oversize wall décor (48"+) delivery × ${largeWallDecor}${PS(largeWallNums)}`, largeWallDecor * p.largeWallDecor.deliveryFee);
  if (includeInstall && largeWallDecor) add(`Oversize wall décor (48"+) install × ${largeWallDecor}${PS(largeWallNums)}`, largeWallDecor * p.largeWallDecor.installFee);
  // Mirror transport: under 60" 1×; 60"+ (inclusive) 1.5×; over 70" 2×. Rounded up to the next $5.
  // Mirror totals are already on each mirror line. Do not add the old multiplier extras.
  // Mirror install: up to 48" 1×; over 48" 1.5×; over 60" 2.5×; over 70" 3×. Rounded up to the next $5.
  // Mirror installation is already on each mirror line.
  quoteHangKinds.forEach((k) => notes.push(`${k} hanging is not on our rate card, so CAD quotes it.`));

  if (otherItems) notes.push(p.otherItemNote);
  if (weightReview) notes.push('One piece’s weight wasn’t provided, so CAD reviews the price before you pay.');

  addAccessFeeLines(order, add, notes);

  const rPU = order.pickup && SERVICES[service]?.needsPickup ? regionFor(order.pickup) : null;
  const rDO = order.dropoff ? regionFor(order.dropoff) : null;

  // Furniture & décor delivery and installation charges only. Paintings, mirrors, sculpture,
  // Declared Value Protection, and the high-value charge do not count and are not discounted.
  let volumeOff = 0;
  const furnDecorSum = money(lines.filter((l) => l && l.furnitureDecor && l.amount > 0).reduce((s, l) => s + l.amount, 0));
  if (
    p.volumeDiscount
    && p.volumeDiscount.rate > 0
    && !order.skipVolumeDiscount // partner flows (Paloma's) apply their own volume rule on top of partnership pricing
    && furnDecorSum >= p.volumeDiscount.threshold
  ) {
    // Exactly 10%, rounded up to the cent so the customer is never shorted. Do not apply the $5 line rounding.
    volumeOff = Math.ceil(furnDecorSum * p.volumeDiscount.rate * 100 - 1e-9) / 100;
    const l = add(p.volumeDiscount.label || 'Furniture & décor 10% discount ($1,000+)', -volumeOff);
    if (l) { l.kind = 'discount'; l.exactCents = true; }
  }

  // Declared value rules (Chad, Nov 16 2026; rates Nov 30 2026, t2311u / t2314u; in-California white glove jobs only):
  //  - every piece needs a declared value;
  //  - pieces valued $50,000 or less: declared value protection at 1% of value is mandatory,
  //    shown as its own line, and completely separate from the moving price;
  //  - pieces over $50,000: no declared value protection line. The piece pays its normal moving price
  //    + a high-value charge of 0.75% of ITS full declared value, rolled into one price on the main
  //    CAD flow (Chad, Nov 18 2026; flat 0.75% restored t2314u). A $51,000 piece is cheaper than a
  //    $50,000 piece; Chad accepts that.
  // Protection is 1% of the ELIGIBLE value only: each piece at $50,000 or less, times its quantity. Pieces over
  // $50,000 never count toward it (Dot, Nov 16 2026).
  let protectedValue = 0;
  const protPieces = [];
  const highValueItems = [];
  // The high-value charge folded into an over-$50,000 piece's price (Samantha, Nov 19): a value charge, not moving work, so a rush multiplier never touches it.
  let foldedValueCharge = 0, unattachedValueCharge = 0;
  // Fold the markup into that piece's normal price line (Chad, Nov 16 2026): the customer never sees a
  // line, wording or note. Admin still gets highValueItems.
  const foldMarkup = (x, markup) => {
    if (!(markup > 0)) return;
    const put = (line) => { line.amount = money(line.amount + markup); line.valueCharge = money((line.valueCharge || 0) + markup); foldedValueCharge = money(foldedValueCharge + markup); };
    // 1) the piece's own price line; 2) the painting delivery / installation line; 3) any other eligible service line.
    // Eligible = an ALLOWLISTED type (service / transport) with a positive price of its own. Protection, discount, value-charge-only
    // and any other type are never a target (Atlas v2 blocker).
    const target = pickFoldTarget(lines, includeTransport, x.line);
    if (target) return put(target);
    // 4) No eligible service line to attach it to: the charge must never be silently dropped and never lands on a protection or discount line,
    // so it is recorded once and the whole order is forced onto the CAD-quotes-it path below. Nothing about it is shown to the customer.
    unattachedValueCharge = money(unattachedValueCharge + markup);
  };
  for (const x of info) {
    const v = numVal(x.it.value);
    if (!(v > 0)) continue;
    if (v <= p.valuation.maxValue) {
      // Per piece, never from the order total: a piece valued $50,000 or less (exactly $50,000 included) carries 1% of its own value.
      protectedValue += v * x.q;
      const ix = items.indexOf(x.it);
      protPieces.push({ index: ix, piece: ix + 1, id: x.it.id || null, description: String(x.it.description || '').trim(), value: money(v * x.q), amount: pctOf(v * x.q, p.valuation.rate) });
      continue;
    }
    // Over $50,000 (Chad, Nov 18 2026; tiers Nov 30, t2312u): the piece's normal moving price + a high-value
    // charge of 0.75% of ITS full declared value, rolled into one price (Chad t2314u).
    // No separate line, no protection wording, no note, no flag or hold. Per piece, never from the order total.
    const hvRate = highValueRate(v, p.valuation);
    const perPiece = pctOf(v, hvRate);
    foldMarkup(x, money(perPiece * x.q));
    highValueItems.push({ index: items.indexOf(x.it), pct: hvRate * 100, perPiece, qty: x.q, rate: hvRate });
  }
  // Chad, Dec 30 2026: show the high-value charge as its own line. Totals stay the same.
  if (highValueItems.length && !partnerQty) {
    lines.forEach((l) => {
      if (!l || !(Number(l.valueCharge) > 0)) return;
      l.amount = money(l.amount - l.valueCharge);
      delete l.valueCharge;
    });
    highValueItems.forEach((h) => {
      const line = add('High-value item charge (0.75% of declared value)', money(h.perPiece * h.qty));
      if (line) line.kind = 'highvalue';
    });
  }
  // Required, never optional: the customer label is the name only; the amount is 1% of eligible value.
  // One line per eligible piece (so every line names its piece and the lines add up to the total); a single eligible piece in a one-piece order keeps the plain label.
  // Optional, but INCLUDED by default (Chad, Nov 19 2026). Only an explicit `protectionDeclined === true` removes it; anything else
  // (missing, false, "true", 1) leaves it in. Over-$50,000 pieces never had a protection line and are not affected.
  const protectionDeclined = false; // Always included, no opt-out (Chad, Nov 23 2026; replaces the Nov 19 opt-out).
  const protectionFull = protectedValue > 0 ? { eligibleValue: money(protectedValue), declared: money(protectedValue), rate: p.valuation.rate, amount: money(protPieces.reduce((t, x) => t + x.amount, 0)), maxValue: p.valuation.maxValue, pieces: protPieces } : null;
  const protection = protectionDeclined ? null : protectionFull;
  // What the customer can add back, shown while it is declined: { amount, eligibleValue, declined }.
  const protectionOption = protectionFull ? { amount: protectionFull.amount, eligibleValue: protectionFull.eligibleValue, rate: protectionFull.rate, declined: protectionDeclined } : null;
  if (protection) {
    const addP = (label, amount) => { const l = add(label, amount); if (l) l.kind = 'protection'; return l; };
    if (partnerQty || items.length === 1) addP(protectionLabel(protectedValue), protection.amount);
    else protPieces.forEach((x) => addP(`${protectionLabel(x.value, `Piece ${x.piece}${x.description ? ' (' + x.description.slice(0, 30) + ')' : ''}`)}`, x.amount));
  }

  // Discount code (Chad, Nov 19 2026). The code is looked up on the server only; the discount is its own negative line.
  const preDiscountTotal = money(lines.reduce((s, l) => s + l.amount, 0));
  const discountInfo = { code: '', applied: false, type: '', amount: 0, label: '', description: '', eligibleTransport: 0, note: '' };
  const codeHit = order.discountCode ? DISCOUNTS.lookup(order.discountCode) : null;
  if (order.discountCode) discountInfo.code = DISCOUNTS.norm(order.discountCode);
  // The team live $1 test code is applied after rounding (end of quote), so it is skipped here.
  if (codeHit && codeHit.ok && codeHit.row.type !== 'teamLive' && preDiscountTotal > 0 && !partnerQty) {
    // Standard transport only: each tagged transport line less the value charge folded into it, less the furniture & décor discount.
    const transportSum = lines.filter((l) => l.kind === 'transport' && l.amount > 0).reduce((t, l) => t + l.amount - (l.valueCharge || 0), 0);
    const eligibleTransport = money(Math.max(0, transportSum - volumeOff));
    // Percent codes come off the moving / service price only. Declared value protection and the over-$50,000
    // high-value charge are computed on declared value and are never discounted.
    const protectionAmt = protection ? protection.amount : 0;
    const discountable = money(Math.max(0, preDiscountTotal - protectionAmt - foldedValueCharge));
    const amount = DISCOUNTS.compute(codeHit.row, { total: discountable, transport: eligibleTransport });
    Object.assign(discountInfo, { code: codeHit.code, applied: true, type: codeHit.row.type, amount, label: codeHit.row.label || `Discount code ${codeHit.code}`, company: codeHit.row.company || '', description: DISCOUNTS.describe(codeHit.row), eligibleTransport });
    if (amount > 0) { const line = add(`${discountInfo.label}${codeHit.row.type === 'percent' ? ` (${codeHit.row.percent}% off)` : ''}`, -amount); if (line) line.kind = 'discount'; }
    else discountInfo.note = 'There is no standard pickup and delivery price in this order for the credit to apply to.';
  } else if (codeHit && !codeHit.ok) discountInfo.note = 'invalid';
  const discount = discountInfo.code ? discountInfo : null;
  // Dedicated trip (Chad, Nov 25 2026, t2074u; added driving once, Dec 30 2026): one charge for the extra driving that day
  // (config.dedicatedTrip, lib/dedicated-fee.js), added on top of the normal price and folded into the first moving line.
  // Customers see only the total: no line item, rate or hours.
  const dedicatedInfo = partnerQty ? { fee: 0, sides: [] } : require('./dedicated-fee').fees(order);
  if (dedicatedInfo.fee > 0) {
    const host = lines.find((l) => l.kind === 'transport' && l.amount > 0) || lines.find((l) => l.amount > 0 && l.kind !== 'protection' && l.kind !== 'discount');
    if (host) host.amount = money(host.amount + dedicatedInfo.fee);
    else { const l = add('Pickup and delivery', dedicatedInfo.fee); if (l) l.kind = 'transport'; }
  }
  let regularTotal = money(lines.reduce((s, l) => s + l.amount, 0));
  if (!opts.skipCustomerRound) {
    const protExact = money(lines.filter(isProtectionLine).reduce((s, l) => s + (Number(l.amount) || 0), 0));
    const hvExact = foldedChargeOf(lines);
    const restExact = money(regularTotal - protExact);
    const serviceExact = money(restExact - hvExact);
    // Furniture and other service lines round to $5 one line at a time. Do not re-round the cart
    // subtotal: that used to push a mixed sofa line $5 away from the sheet (356.25 → 355 alone, but 360 beside a dining table).
    regularTotal = applyCustomerLineRounding(lines, null);
    syncRoundedAddons({ lines, protection, protectionOption, discount }, regularTotal);
  }
  const chandelierHang = quoteHangKinds.length > 0;
  // Dimensions-only trailer gate (Chad): a piece that cannot physically fit the 14-ft enclosed trailer is a custom quote.
  // Weight is never consulted here. Install-only jobs do not use the trailer.
  const trailerMiss = includeTransport && TRAILER.orderNeedsCustomQuote({ ...order, items, service });
  const protectionOnly = lines.some((l) => l && l.kind === 'protection' && Number(l.amount) > 0)
    && !lines.some((l) => l && Number(l.amount) > 0 && l.kind !== 'protection' && l.kind !== 'discount');
  const wallTooHeavy = items.some((it) => wallArtTooHeavy(it, order));
  const hangHigh = items.some((it) => hangTooHigh(it, service));
  const hangMissing = items.some((it) => hangHeightMissing(it, service));
  const unpriced = chandelierHang || customRequest || unknownFurnitureKind || wallTooHeavy || hangHigh || hangMissing || protectionOnly || weightReview || regularTotal <= 0 || unattachedValueCharge > 0 || trailerMiss; // nothing on the cards covers it -> CAD quotes it
  // Date Guard flags (remote area, Monday OC, NEED HELPER, oversized, no street number) no longer turn a priced job into a request
  // (Chad, Nov 23 2026): the client books and pays; the flags go to the team on the order, the schedule row and the alert.
  const reviewOnly = false;
  const special = !!(order.rush || order.quoteOnly || order.customDate || unpriced);
  const hangLabel = quoteHangKinds.map((k) => `${k} hanging`).join(' + ').toLowerCase() || 'chandelier hanging';
  const kind = [order.rush && 'rush', weightReview && 'weight review', chandelierHang && hangLabel, customRequest && 'custom request', unknownFurnitureKind && 'unknown furniture kind', wallTooHeavy && 'heavy wall piece', hangHigh && 'install height', hangMissing && 'install height needed', protectionOnly && 'custom', trailerMiss && 'trailer clearance', !chandelierHang && !customRequest && !unknownFurnitureKind && !wallTooHeavy && !hangHigh && !hangMissing && !protectionOnly && !trailerMiss && regularTotal <= 0 && 'custom'].filter(Boolean).join(' + ');
  const tripPremium = !!order.rush;

  const base = {
    lines, total: regularTotal, regularTotal, notice: p.exampleRatesNotice, protection, protectionOption, protectionDeclined: protectionDeclined && !!protectionFull, discount, highValueItems, valueChargeUnattached: unattachedValueCharge,
    notes, member, memberCompany: membership ? membership.company : '', regions: { pickup: rPU, dropoff: rDO },
    ...(dedicatedInfo.sides.length ? { dedicated: { sides: dedicatedInfo.sides.map((x) => x.side) } } : {}), // which sides only; the amount stays internal
  };

  if (special) {
    // Every CAD quote now carries one firm system price (the regular rate, including Declared Value Protection).
    // Rush and other custom-quote paths still do not charge until the client authorizes payment.
    if (discountInfo.applied && tripPremium) discountInfo.note = 'Your code is applied to this price. Nothing is charged until you authorize payment.';
    const missingDeclaredValue = includeTransport || includeInstall
      ? items.some((it) => it && it.type !== 'custom' && !(numVal(it.value) > 0))
      : false;
    return {
      ...base,
      paymentPlan: 'quote', dueNow: 0, balanceDue: 0, balanceWhen: null,
      paymentSummary: 'Quote requested — no payment until CAD approves a price',
      quoteRange: null,
      quoteKind: kind, reviewOnly, tripPremium, weightReview: !!weightReview, customRequest: !!customRequest, unknownFurnitureKind: !!unknownFurnitureKind, wallArtTooHeavy: !!wallTooHeavy, hangTooHigh: !!hangHigh, hangHeightMissing: !!hangMissing, customQuote: !!(unknownFurnitureKind || wallTooHeavy || hangHigh || hangMissing || protectionOnly || trailerMiss), trailerClearance: !!trailerMiss, quoteHang: quoteHangKinds, extraQuoted: [chandelierHang && quoteHangKinds.map((k) => `${k} hanging`).join(' + '), customRequest && 'Other request'].filter(Boolean).join(' + ') || null,
      missingDeclaredValue,
      payable: false,
      quoteNote: [
        tripPremium && 'Rush trips use the price shown. Nothing is charged until you authorize payment.',
        chandelierHang && quoteHangKinds.map((k) => `${k} hanging is quoted by CAD.`).join(' '),
        customRequest && 'Your “Other request” is reviewed and quoted by CAD.',
        unknownFurnitureKind && require('../public/copy').UNKNOWN_KIND_NOTE,
        wallTooHeavy && require('../public/copy').HEAVY_WALL_NOTE_CAD,
        hangHigh && require('../public/copy').HANG_HEIGHT_NOTE,
        hangMissing && require('../public/copy').HANG_HEIGHT_NEEDED_NOTE,
        protectionOnly && 'This request has no service charge on the rate card, so CAD will send a custom quote. Nothing is charged until you authorize payment.',
        weightReview && 'One piece’s weight wasn’t provided.',
        trailerMiss && TRAILER.clientNote({ items }),
        businessDays.quoteEtaSentence(),
      ].filter(Boolean).join(' '),
    };
  }

  const missingDeclaredValue = items.some((it) => it && it.type !== 'custom' && !(numVal(it.value) > 0));
  const out = { ...base, ...paymentPlan(regularTotal, service), missingDeclaredValue };
  // TEAM LIVE $1 TEST (Chad t2466u, Dec 3 2026): a priced order with the team code pays a fixed live Stripe charge (payAmount, $1).
  // Applied AFTER the $5 rounding so $1 is not rounded to $0. The team discount line and the total are set in cents.
  if (codeHit && codeHit.ok && codeHit.row.type === 'teamLive' && out.paymentPlan !== 'quote' && regularTotal > 0 && !partnerQty) {
    const pay = money(Number(codeHit.row.payAmount) || 0);
    if (regularTotal > pay) {
      const off = money(regularTotal - pay);
      const dLine = lines.find((l) => l.kind === 'discount');
      if (dLine) dLine.amount = -off;
      const lbl = pay === 0
        ? `${codeHit.row.label || 'TEAM LIVE TEST (FREE)'} (${dollars(regularTotal)} regular price, nothing to pay)`
        : `${codeHit.row.label || 'TEAM LIVE TEST ($1)'} (${dollars(regularTotal)} regular price, pay ${pay.toFixed(2)} now)`;
      if (dLine) dLine.label = lbl; else lines.push({ label: lbl, amount: -off, kind: 'discount' });
      Object.assign(discountInfo, { code: codeHit.code, applied: true, type: 'teamLive', amount: off, teamLive: true, regularPrice: regularTotal });
      out.discount = discountInfo;
      out.total = pay; out.regularTotal = pay; // the price-card Total shows regularTotal
      out.paymentPlan = 'full'; out.dueNow = pay; out.balanceDue = 0; out.balanceWhen = null;
      out.paymentSummary = pay === 0 ? 'Team live test: free, nothing is charged' : 'Team live test: paid in full at booking';
      if (pay === 0) out.teamFreeLive = true;
    }
  }
  // What-step may still show a moving-price estimate before values are entered, but that estimate is never payable.
  if (out.missingDeclaredValue) {
    out.payable = false;
    out.paymentPlan = 'estimate';
    out.dueNow = 0;
    out.balanceDue = 0;
    out.balanceWhen = null;
    out.paymentSummary = 'This is an estimate. Enter each piece’s declared value before payment.';
  } else if (out.payable == null) {
    out.payable = out.paymentPlan === 'full' || out.paymentPlan === 'deposit';
  }
  return out;
}

// The part of a price a rush / dedicated multiplier may touch: everything except the value charges (protection and the high-value charge folded in).
// Clamped at zero so rounding or an odd order can never produce a negative base (and with it a range below the value charges).
const movingPortion = (total, protectionTotal, foldedCharge) => { const v = money(Number(total) - Number(protectionTotal || 0) - Number(foldedCharge || 0)); return Number.isFinite(v) ? Math.max(0, v) : 0; };

// Declared value rules, per piece (Chad, Nov 16 + Nov 18 2026; rates Nov 30 2026, t2311u / t2314u):
//   $50,000 or less (exactly $50,000 included): required declared value protection, 1% of the piece's value, as its own line.
//   Over $50,000: no protection line; normal moving price + a flat 0.75% of the piece's full declared value in ONE price.
//   Chad accepts that this 0.75% charge can be less than the $500 protection on a $50,000 piece (e.g. $51,000 → $382.50 / $385).
// No flags, holds, or confirmation steps. Percent of a dollar value, rounded half-up to the cent
// (avoids 4500.015 → 4500.01 float drift).
const pctOf = (v, rate) => Math.round(v * rate * 100 + 1e-6) / 100;
// High-value rate on the piece's full declared value. Default is valuation.overRate (flat 0.75%).
// Optional overTiers ({ maxValue, rate }) are still honored if present; the last tier may omit maxValue.
function highValueRate(value, valuation) {
  const v = Number(value);
  const cfg = valuation || config.pricing.valuation || {};
  const raw = Array.isArray(cfg.overTiers) && cfg.overTiers.length ? cfg.overTiers : [{ rate: cfg.overRate }];
  const tiers = raw.slice().sort((a, b) => {
    if (a.maxValue == null) return 1;
    if (b.maxValue == null) return -1;
    return Number(a.maxValue) - Number(b.maxValue);
  });
  for (const t of tiers) {
    if (t.maxValue == null || v <= Number(t.maxValue)) return Number(t.rate);
  }
  return Number(tiers[tiers.length - 1].rate);
}
const protectionLabel = (eligible, piece) => `Declared Value Protection${piece ? ' — ' + piece : ''}`;

// Any pickup or delivery address outside California -> Shipping custom quote (Chad, Nov 15 2026).
function isOutOfState(order) {
  const sv = SERVICES[order.service || 'pickup_delivery'] || {};
  return !!((sv.needsPickup && outsideCA(order.pickup)) || outsideCA(order.dropoff));
}
// Shipping, chosen directly or forced because an address is outside California.
function shippingQuote(order, outOfState) {
  const items = order.items || [];
  const declared = items.reduce((s, it) => s + (Number(it.value) || 0) * (Number(it.qty) || 1), 0);
  const notes = [];
  if (outOfState) notes.push(OUT_OF_STATE_NOTE);
  // Shipping quotes: no declared value protection and no high-value markup; covered by the shipping partners' insurance.
  notes.push(SHIPPING_INSURED_NOTE + (declared > 0 ? ` Declared value: $${declared.toLocaleString()}.` : ''));
  return {
    lines: [{ label: 'Shipping', amount: 0, quoted: true }],
    total: 0, regularTotal: 0, notice: config.pricing.exampleRatesNotice, notes, member: false, memberCompany: '',
    regions: { pickup: null, dropoff: null },
    paymentPlan: 'quote', dueNow: 0, balanceDue: 0, balanceWhen: null,
    paymentSummary: 'Shipping quote requested — no payment until you approve CAD’s price',
    quoteRange: null, quoteKind: 'shipping', tripPremium: false, shipping: true, outOfState: !!outOfState,
    quoteNote: 'Our shipping team prices shipping for your pieces and destination, then emails you a quote. Our shipping partner chooses the right packing for each piece. Nothing is charged until you authorize payment.',
  };
}
const SHIPPING_INSURED_NOTE = 'Fully insured through our shipping partners.';
const OUT_OF_STATE_NOTE = 'Pickups and deliveries outside California are custom quoted as Shipping. Within California we always provide white glove delivery. Our shipping team prices them and emails you a quote; nothing is charged until you authorize payment.';

function applyApprovedPrice(quoteObj, price, service) {
  const total = roundToNearest5(Number(price));
  return { ...quoteObj, total, approvedPrice: total, regularTotal: total, ...paymentPlan(total, service) };
}

const displayFrom = {
  pickup_delivery: 200,
  install_only: 100,
  delivery_install: 300,
  crating_shipping: null, // always a custom quote
};

// Review-page install upsell (Chad t2095u): pickup + delivery of rate-card wall art can add hanging.
const UPSELL_SERVICES = ['pickup_delivery', 'delivery', 'pickup'];
const RATE_CARD_HUNG_TYPES = ['painting', 'photograph', 'mirror', 'wallart'];
const HARDWARE_KEYS = ['wire', 'zbar', 'cleat', 'needs_wire', 'needs_zbar', 'not_sure'];

function isRateCardHung(it) {
  if (!it) return false;
  const type = isMirrorItem(it) ? 'mirror' : (it.type || 'painting');
  if (RATE_CARD_HUNG_TYPES.includes(type)) return true;
  if (type === 'decor') {
    const kind = canonicalFurnitureKind(it.furnitureKind) || it.furnitureKind || 'Wall Decor';
    return HUNG_DECOR.includes(kind) && !QUOTE_HANG.includes(kind);
  }
  return false;
}

function isHungPiece(it) {
  if (!it) return false;
  const type = isMirrorItem(it) ? 'mirror' : (it.type || 'painting');
  if (RATE_CARD_HUNG_TYPES.includes(type)) return true;
  if (type === 'decor') {
    const kind = canonicalFurnitureKind(it.furnitureKind) || it.furnitureKind || 'Wall Decor';
    return HUNG_DECOR.includes(kind) || QUOTE_HANG.includes(kind);
  }
  return false;
}

function baseItemsForUpsell(items) {
  return (items || []).map((it) => (isHungPiece(it) ? {
    ...it,
    hardware: '',
    hangHeight: 'standard',
    hangWhere: '',
    hangWhereOther: '',
    hangBottomFt: '',
    hangPhotos: [],
  } : { ...it }));
}

function accessIsNonFirm(order) {
  if (!order) return false;
  const notes = (q) => Array.isArray(q && q.notes) && q.notes.includes(ACCESS.PRICE_NOTE);
  return ['pickup', 'dropoff'].some((k) => order[k] && ACCESS.needsReview(order[k]));
}

function quoteIsNonFirm(q, order) {
  if (!q) return true;
  if (q.paymentPlan === 'quote' || q.weightReview || q.shipping || q.reviewOnly) return true;
  if (order && (order.rush || order.quoteOnly || order.customDate || order.paymentPlan === 'quote' || isOutOfState(order))) return true;
  if (accessIsNonFirm(order)) return true;
  if (Array.isArray(q.notes) && q.notes.includes(ACCESS.PRICE_NOTE)) return true;
  return false;
}

// Keep already-known paid hardware / higher hangs so $X is the real minimum for THIS order.
function itemsForUpsellMin(items) {
  return (items || []).map((it) => {
    if (!isHungPiece(it)) return { ...it };
    const knownHw = HARDWARE_KEYS.includes(it.hardware) && it.hardware !== 'not_sure';
    const knownHigh = it.hangHeight === 'higher' && it.hangWhere;
    return {
      ...it,
      hardware: knownHw ? it.hardware : '',
      hangHeight: knownHigh ? 'higher' : 'standard',
      hangWhere: knownHigh ? it.hangWhere : '',
      hangWhereOther: knownHigh ? (it.hangWhereOther || '') : '',
      hangBottomFt: it.hangBottomFt == null || it.hangBottomFt === '' ? '' : it.hangBottomFt,
      hangPhotos: knownHigh ? (it.hangPhotos || []) : [],
    };
  });
}

function remainingAnswersCanRaise(items) {
  return (items || []).some((it) => {
    if (!isHungPiece(it)) return false;
    if (!HARDWARE_KEYS.includes(it.hardware) || it.hardware === 'not_sure') return true;
    if (it.hangHeight !== 'higher' && it.hangHeight !== 'standard') return true;
    // Standard is the default until they confirm it on the upsell step; they can still pick a higher hang.
    if (it.hangHeight !== 'higher') return true;
    return false;
  });
}

// Amount is the difference between the two already-$5-rounded server totals (never rounded again).
function installUpsell(order) {
  const service = (order && order.service) || 'pickup_delivery';
  const empty = { show: false, amount: 0, asLittle: false };
  if (!order || !UPSELL_SERVICES.includes(service)) return empty;
  if (isOutOfState(order) || order.rush || order.quoteOnly || order.customDate || order.paymentPlan === 'quote') return empty;
  if (accessIsNonFirm(order)) return empty;
  const items = Array.isArray(order.items) ? order.items : [];
  if (!items.some(isRateCardHung)) return empty;
  const minItems = itemsForUpsellMin(items);
  const current = quote({ ...order, items: minItems });
  const withInstall = quote({ ...order, service: 'delivery_install', items: minItems });
  if (quoteIsNonFirm(current, order) || quoteIsNonFirm(withInstall, { ...order, service: 'delivery_install' })) return empty;
  const amount = money((Number(withInstall.total) || 0) - (Number(current.total) || 0));
  if (!(amount > 0)) return empty;
  const asLittle = remainingAnswersCanRaise(items);
  return { show: true, amount, asLittle };
}

// Questions the upsell step should still ask. Already-known answers are omitted (except hanging
// height, which is always offered so the customer can confirm or change the standard default).
function installUpsellQuestions(order) {
  const items = Array.isArray(order && order.items) ? order.items : [];
  const questions = [];
  items.forEach((it, i) => {
    if (!isHungPiece(it)) return;
    if (!HARDWARE_KEYS.includes(it.hardware)) questions.push({ key: 'hardware', index: i, required: true });
    questions.push({ key: 'hang', index: i, required: true });
    if (it.hangHeight === 'higher' && !it.hangWhere) questions.push({ key: 'hangWhere', index: i, required: true });
    if (it.hangHeight === 'higher' && it.hangWhere === 'other' && !String(it.hangWhereOther || '').trim()) {
      questions.push({ key: 'hangWhereOther', index: i, required: true });
    }
    if (it.hangHeight === 'higher' && ['mantel', 'high', 'stairwell'].includes(it.hangWhere) && String(it.hangBottomFt == null ? '' : it.hangBottomFt).trim() === '') {
      questions.push({ key: 'hangBottomFt', index: i, required: true });
    }
  });
  if (!String((order && order.dropoff && order.dropoff.wallType) || '').trim()) questions.push({ key: 'wallType', required: false });
  return questions;
}

module.exports = { hangTopFt, hangHeightTier, hangTooHigh, hangHeightMissing, wallArtWeightFee, wallArtInstallFee, wallArtTooHeavy, hardwareFee, hardwareUnsure, hardwareLabel, quoteIsNonFirm, isWallArtWeightType, pickFoldTarget, isFoldEligible, FOLD_ELIGIBLE_KINDS, movingPortion, protectionLabel, highValueRate, pctOf, SHIPPING_INSURED_NOTE, OUT_OF_STATE_NOTE, isOutOfState, quote, paymentPlan, applyApprovedPrice, SERVICES, OFFERED_SERVICES, FURNITURE_KINDS, DECOR_KINDS, canonicalFurnitureKind, displayFrom, numVal, largestDim, pieceWeight, accessWeightRate, accessSizeRate, accessPieceRate, flightUnits, stairsPresent, stairsLabel, needsStairwellFit, addAccessFeeLines, frameInstallFee, hangInstallSurcharge, addInstallSurchargeLines, roundUpTo, roundToNearest5, roundProtectionAmount, roundCustomerTotal, applyCustomerLineRounding, markIncludedProtection, dollars, mirrorFaceInches, mirrorInstallTier, mirrorTransportTier, mirrorInstallRate, mirrorTransportRate, mirrorInstallUnit, mirrorInstallExtra, mirrorTransportUnit, mirrorTransportExtra, installUpsell, installUpsellQuestions, isRateCardHung };
