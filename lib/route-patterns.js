/**
 * CAD SCHEDULE route text → primary vs conditional areas, and a short customer-facing day label.
 *
 * The SCHEDULE 2026 “Route” column (and the catalog label that mirrors it) is the source of truth.
 * Parenthetical / “if quick” / “late” / “only if” / “en route” segments are conditional fallbacks,
 * not regular stops. “OR” marks alternative branches of the same day.
 *
 * Day labels are derived from the primary segments of that day's route, so two different
 * routes never share a generic name like “SF Bay Area”.
 */
const COND_CUE = /if quick|only if|along the way|if needed|if clients can.?t|if it fits|very late|\blate\b|en route|overflow|farther out|then toward|then on to|or on to/i;

// Longer phrases first. `hub` = named start/end (San Jose) stays primary even when the rest of the zone is conditional.
const PHRASES = [
  { re: /silicon valley/i, zones: ['BayWest'], name: 'Silicon Valley', id: 'sv' },
  { re: /peninsula/i, zones: ['BayWest'], name: 'Silicon Valley', id: 'sv' },
  { re: /cupertino|palo alto/i, zones: ['BayWest'], name: 'Silicon Valley', id: 'sv' },
  { re: /\bsf\b|san francisco/i, zones: ['BayWest'], name: 'SF', id: 'sf' },
  { re: /marin county|\bmarin\b/i, zones: ['BayWest'], name: 'Marin', id: 'marin' },
  { re: /healdsburg/i, zones: ['BayWest'], name: 'Healdsburg', id: 'healdsburg' }, // Healdsburg is not in Marin (Dot): named in the label
  // Santa Cruz / Aptos / Capitola are their own area (Dot, CAD-ROUTE-REGIONS-001 #4): offered only on a date whose sheet route names them.
  { re: /santa cruz|\baptos\b|capitola|soquel|scotts valley/i, zones: ['SantaCruz'], name: 'Santa Cruz', id: 'santacruz' },
  { re: /san jose/i, zones: ['BayWest'], name: 'San Jose', id: 'sanjose', hub: true },
  { re: /east bay|\be\.?\s*bay\b|oakland|walnut creek|berkeley|emeryville/i, zones: ['EastBay'], name: 'East Bay', id: 'eastbay' },
  { re: /wine country/i, zones: ['NapaWine'], name: 'Napa', id: 'napa' },
  { re: /\bnapa\b/i, zones: ['NapaWine'], name: 'Napa', id: 'napa' },
  { re: /sonoma|santa rosa/i, zones: ['NapaWine'], name: 'Sonoma', id: 'sonoma' },
  { re: /sacramento|\bsac\b/i, zones: ['Sacramento'], name: 'Sacramento', id: 'sac' },
  // "Sacramento & surrounding areas" is the Sacramento area only. Tahoe is never inferred from it (Dot #4).
  { re: /surrounding areas/i, zones: ['Sacramento'], name: 'Sacramento', id: 'sac-area' },
  { re: /\btahoe\b/i, zones: ['Tahoe'], name: 'Tahoe', id: 'tahoe' },
  { re: /monterey bay/i, zones: ['Carmel'], name: 'Monterey Bay', id: 'monterey-bay' },
  { re: /\bcarmel\b/i, zones: ['Carmel'], name: 'Monterey Bay', id: 'carmel' },
  { re: /\bsalinas\b/i, zones: ['Carmel'], name: 'Salinas', id: 'salinas' },
  { re: /\bmonterey\b/i, zones: ['Carmel'], name: 'Monterey Bay', id: 'monterey' },
  { re: /watsonville|gilroy/i, zones: ['Carmel'], name: 'Monterey Bay', id: 'carmel-south' },
  { re: /central california|central coast|central valley/i, zones: ['Central'], name: 'Central Coast', id: 'central' },
  { re: /\bslo\b|pismo|san luis|paso robles|fresno/i, zones: ['Central'], name: 'Central Coast', id: 'central' },
  { re: /santa barbara|\bsb\b|goleta|montecito/i, zones: ['SB'], name: 'Santa Barbara', id: 'sb' },
  { re: /los angeles|\bla\b(?![a-z])|hollywood|santa monica|beverly hills|long beach/i, zones: ['LA'], name: 'Los Angeles', id: 'la' },
  { re: /orange county|\boc\b(?![a-z])|newport beach|newport|laguna|huntington/i, zones: ['OC'], name: 'Orange County', id: 'oc' },
  { re: /coachella valley/i, zones: ['Coachella'], name: 'Coachella Valley', id: 'desert' },
  { re: /palm springs|palm desert|rancho mirage|coachella|\bdesert\b/i, zones: ['Coachella'], name: 'Coachella Valley', id: 'desert-alias' },
  { re: /san diego|la jolla|oceanside/i, zones: ['SD'], name: 'San Diego', id: 'sd' },
];

const ADMIN_RE = /^(wed:\s*send second review.*|chad:.*sales|max:\s*day off|max - |alex |off day|no stops|no jobs|dedicated trip|zoom |phone |meeting |team zoom|business meeting|doctor|vacation|vacay|week total)/i;

// Central branch sub-areas, so "SLO/Pismo → SB OR Fresno → SB" can tell the two branches apart (Dot #3).
const CENTRAL_VALLEY_RE = /fresno|clovis|visalia|bakersfield|central valley/i;
const CENTRAL_COAST_RE = /\bslo\b|pismo|san luis|paso robles|arroyo grande|atascadero|morro bay|nipomo|santa maria|lompoc|solvang|santa ynez|central coast/i;

const SAN_JOSE_CITIES = new Set(['san jose', 'san josé']);
const SAN_JOSE_ZIP = /^951\d{2}$/;

function isSanJose(addr) {
  if (!addr) return false;
  const city = String(addr.city || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  if (SAN_JOSE_CITIES.has(city)) return true;
  const z = String((addr.zip || '')).match(/\b(\d{5})\b/);
  return !!(z && SAN_JOSE_ZIP.test(z[1]));
}

function stripAdmin(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  // "Wed: Send Second Review Requests 10AM-12PM || Silicon Valley → …"
  t = t.replace(/^[^|]*Send Second Review Requests[^|]*/i, '').replace(/^\s*\|\|\s*/, '').trim();
  t = t.replace(/^\s*(Max(?:\s*&\s*Alex)?|Alex|JT|Max -)\s+/i, '');
  return t;
}

// A row that says the day has no customer stops until someone confirms it (SCHEDULE 2027 Jan 4: "Start of year: load van in San Jose,
// prep for Tue Carmel (no stops unless confirmed)") is not a route day, even though it names places.
const NO_STOPS_RE = /\bno (?:customer )?stops\b|\bno jobs\b|unless confirmed|\bprep(?:ping)? for\b|\bload(?:ing)? (?:the )?van\b/i;

// Team dedicated-trip rows ("Dedicated: San Francisco …", "Dedicated: Healdsburg → The Sea Ranch") sit inside a
// day's block but are not that day's public route. Parsing them as a route makes liveRoute see two areas that
// share nothing and hide the real open day (SCHEDULE 2027 Tue Jan 5: Coachella Valley + Dedicated SF).
function isDedicatedRoute(text) {
  return /^\s*dedicated\b/i.test(String(text || ''));
}

function isAdminOnly(text) {
  const t = String(text || '').trim();
  if (!t) return true;
  if (isDedicatedRoute(t)) return true;
  if (NO_STOPS_RE.test(t)) return true;
  if (ADMIN_RE.test(t) && !/(silicon valley|east bay|carmel|los angeles|sacramento|san jose|napa|coachella|san diego|orange county|central california)/i.test(t)) return true;
  return false;
}

function splitSegments(text) {
  // Keep parentheticals attached to the preceding clause.
  const parts = [];
  let buf = '';
  let depth = 0;
  const chars = String(text || '');
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const next3 = chars.slice(i, i + 3);
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (next3 === ' → ' || next3 === '→')) {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      i += (next3 === ' → ' ? 2 : 0);
      continue;
    }
    if (depth === 0 && / — | —| – /.test(chars.slice(i, i + 3))) {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      i += 2;
      continue;
    }
    // semicolons also separate clauses ("East Bay, Napa; SF & Silicon Valley if quick")
    if (depth === 0 && c === ';') {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      continue;
    }
    buf += c;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function phrasesIn(seg) {
  const hits = [];
  for (const p of PHRASES) {
    if (p.re.test(seg)) hits.push(p);
  }
  // de-dupe by id, keep first (longer phrases are listed first)
  const seen = new Set();
  return hits.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
}

function emptyParse(original) {
  return { ok: false, text: original, primaryZones: [], conditionalZones: [], enRouteZones: [], hubZones: [], primaryNames: [], conditionalNames: [], hubs: [], branches: [], branchParses: [], label: '', orBranches: false, centralSub: null };
}

function parseRouteText(raw) {
  const original = String(raw || '').trim();
  const text = stripAdmin(original);
  if (!text || isAdminOnly(text)) return emptyParse(original);
  const orParts = text.split(/\s+OR\s+/); // uppercase OR is a route branch; lowercase "or" is ordinary English
  const orBranches = orParts.length > 1;
  const primaryZones = new Set();
  const conditionalZones = new Set();
  const enRouteZones = new Set(); // conditional because the van only passes through ("en route"); see lib/scheduling.js enRoute rule
  const hubZones = new Set();     // named start/end only (San Jose): NOT a customer stop by itself (Dot #4)
  const primaryNames = [];
  const conditionalNames = [];
  const hubs = new Set();
  // Late add-ons (Chad t2122u): "SB (late afternoon/evening)" is a late-day stop the site may offer with late windows only;
  // "SF/Silicon Valley (late & if quick)" is a late quick-stop fallback (last resort). Any other cue stays never-offered.
  const lateZones = new Set();
  const lateQuickZones = new Set();
  const overnightZones = []; // zones named in "stay the night in X" (one list per overnight phrase)
  const addName = (arr, name) => { if (name && !arr.includes(name)) arr.push(name); };
  const OVERNIGHT = /stay(?:s)? the night|stay night|night in |night at |night bet\b/i;
  let afterOvernight = false; // segments after "stay the night in X" are the next day's driving, not this date's stops

  const lateKind = (cue) => {
    const c = String(cue || '');
    if (!/\blate\b/i.test(c) || /very late|only if|if needed|if it fits|if clients|overflow|en route|along the way|farther out/i.test(c)) return '';
    return /if quick/i.test(c) ? 'lateQuick' : 'late';
  };
  const applyHits = (seg, cond, cueText) => {
    if (OVERNIGHT.test(seg)) return;
    const hits = phrasesIn(seg);
    const enRoute = cond && /en route/i.test(seg);
    const lk = cond && !enRoute ? lateKind(cueText || seg) : '';
    for (const h of hits) {
      if (h.hub && !cond) {
        hubs.add(h.id);
        h.zones.forEach((z) => hubZones.add(z));
        addName(primaryNames, h.name);
        continue;
      }
      if (cond) {
        h.zones.forEach((z) => { conditionalZones.add(z); if (enRoute) enRouteZones.add(z); if (lk === 'late') lateZones.add(z); if (lk === 'lateQuick') lateQuickZones.add(z); });
        addName(conditionalNames, h.name);
      } else {
        h.zones.forEach((z) => primaryZones.add(z));
        addName(primaryNames, h.name);
      }
    }
  };

  const CONTINUATION = /^(then\b|or on to|or to\b|or toward|and then)/i;
  const OVERNIGHT_TAIL = /(?:stay(?:s)? the night|stay night|night in |night at |night bet\b).*$/i;

  const eatOne = (seg, forceCond) => {
    if (!seg) return;
    const hadTail = OVERNIGHT_TAIL.test(String(seg)) && !/^\s*\(/.test(String(seg).match(OVERNIGHT_TAIL)[0]);
    if (hadTail && !forceCond) {
      const tail = String(seg).match(OVERNIGHT_TAIL)[0].replace(/^(?:stay(?:s)? the night|stay night)\s*/i, '');
      if (/^(?:in|at)\b/i.test(tail)) overnightZones.push({ alternatives: /\s(?:or|and|&)\s|\//i.test(tail), zones: [...new Set(phrasesIn(tail).flatMap((h) => h.zones))] });
    }
    const clipped = String(seg).replace(OVERNIGHT_TAIL, ' ').trim();
    if (clipped) {
      const extras = [];
      const base = clipped.replace(/\(([^)]*)\)/g, (_, inner) => { extras.push(inner); return ' '; }).replace(/\s+/g, ' ').trim();
      const conditionOnly = extras.some((ex) => COND_CUE.test(ex) && phrasesIn(ex).length === 0);
      const condBase = forceCond || COND_CUE.test(base) || conditionOnly;
      if (base) applyHits(base, condBase, forceCond ? '' : clipped);
      for (const ex of extras) {
        if (OVERNIGHT.test(ex)) continue;
        if (phrasesIn(ex).length) applyHits(ex, forceCond || COND_CUE.test(ex) || CONTINUATION.test(ex.trim()), forceCond ? '' : ex);
      }
    }
    if (hadTail || OVERNIGHT.test(String(seg).replace(/\([^)]*\)/g, ''))) afterOvernight = true;
  };

  const eat = (seg, forceCond) => {
    // Split "LA (all day)/SB (late…)" on a slash that follows a closed parenthetical.
    // Do not split compounds like "SF/Silicon Valley".
    const parts = String(seg || '').split(/\)\s*\/\s*/);
    if (parts.length === 1) { eatOne(seg, forceCond); return; }
    parts.forEach((part, i) => eatOne(i < parts.length - 1 ? part + ')' : part, forceCond));
  };

  for (const branch of orParts) {
    afterOvernight = false;
    for (const seg of splitSegments(branch)) eat(seg, afterOvernight);
  }
  // A hub zone that is also a regular stop (Wednesday: Silicon Valley … → San Jose) is simply primary.
  // On Friday, BayWest is a hub bookend plus a late / if-quick add-on: hubZones + conditionalZones, not primary.

  // OR branches (Dot #3): each branch parsed on its own so the site can tell which one the sheet chose.
  const branchParses = orBranches ? orParts.map((b) => {
    const bp = parseRouteText(b.trim());
    return { text: b.trim(), primaryZones: bp.primaryZones, label: bp.label, centralSub: bp.centralSub };
  }) : [];
  const centralSub = CENTRAL_VALLEY_RE.test(text) && !CENTRAL_COAST_RE.test(text) ? 'valley'
    : CENTRAL_COAST_RE.test(text) && !CENTRAL_VALLEY_RE.test(text) ? 'coast' : null;

  const zonesArr = [...primaryZones];
  const labelNames = primaryNames.filter((n) => !(n === 'San Jose' && primaryNames.some((x) => x !== 'San Jose')));
  const label = canonicalLabel({ primaryZones: zonesArr, enRouteZones: [...enRouteZones], centralSub, orBranches })
    || labelFromNames(labelNames.length ? labelNames : primaryNames);

  return {
    ok: true,
    text: original,
    primaryZones: zonesArr,
    conditionalZones: [...conditionalZones],
    enRouteZones: [...enRouteZones],
    lateZones: [...lateZones].filter((z) => !primaryZones.has(z)),
    lateQuickZones: [...lateQuickZones].filter((z) => !primaryZones.has(z)),
    // "stay the night in Pismo Beach" names one place the van ends the day: a late-day stop there is reachable.
    // "stay the night in Central California or Santa Barbara" names alternatives: nothing is offered until the sheet picks one.
    overnightZones: overnightZones.filter((o) => !o.alternatives && o.zones.length).flatMap((o) => o.zones).filter((z) => !primaryZones.has(z)),
    hubZones: [...hubZones],
    primaryNames,
    conditionalNames,
    hubs: [...hubs],
    branches: orParts.map((s) => s.trim()),
    branchParses,
    label,
    orBranches,
    centralSub,
  };
}

/**
 * Customer-facing day labels for routes whose parsed names read badly. Everything else is built from the route's own
 * primary names, so a materially different route gets a different label (Dot #5).
 */
function canonicalLabel({ primaryZones, enRouteZones, centralSub, orBranches }) {
  const z = new Set(primaryZones || []);
  const only = (...xs) => z.size === xs.length && xs.every((x) => z.has(x));
  // Thursday (Chad t2096u): the Sacramento run drives up through the East Bay in the morning.
  if (only('Sacramento') && (enRouteZones || []).includes('EastBay')) return 'East Bay (morning) & Sacramento area';
  if (only('Sacramento')) return 'Sacramento area';
  if (only('Carmel')) return 'Monterey Bay & Salinas';
  if (!orBranches && (only('Central', 'SB') || only('Central'))) {
    const head = centralSub === 'valley' ? 'Fresno' : 'Central Coast';
    return z.has('SB') ? `${head} & Santa Barbara` : head;
  }
  return '';
}

function labelFromNames(names) {
  const uniq = [];
  for (const n of names) if (n && !uniq.includes(n)) uniq.push(n);
  if (!uniq.length) return '';
  if (uniq.length === 1) return uniq[0];
  if (uniq.length === 2) return uniq[0] + ' & ' + uniq[1];
  return uniq.slice(0, -1).join(', ') + ' & ' + uniq[uniq.length - 1];
}

/**
 * Role of an address (or a zone, if no address) on a parsed route.
 *   'primary'     regular stop
 *   'hub'         San Jose named only as the loop's start / end (bookable only when the sheet has San Jose stops that day)
 *   'enroute'     passed on the way ("East Bay only if quick / en route" on the Sacramento day)
 *   'conditional' late / if quick / only if: never offered to new customers
 *   null          not on the route
 */
function roleFor(parsed, zone, addr) {
  if (!parsed || !parsed.ok) return null;
  if ((parsed.primaryZones || []).includes(zone)) return 'primary';
  if (isSanJose(addr) && (parsed.hubs || []).includes('sanjose')) return 'hub';
  if ((parsed.enRouteZones || []).includes(zone)) return 'enroute';
  if ((parsed.conditionalZones || []).includes(zone) || (parsed.hubZones || []).includes(zone)) return 'conditional';
  return null;
}

module.exports = {
  COND_CUE, PHRASES, CENTRAL_VALLEY_RE, CENTRAL_COAST_RE,
  parseRouteText, roleFor, isSanJose, labelFromNames, canonicalLabel, stripAdmin, isAdminOnly, isDedicatedRoute,
};
