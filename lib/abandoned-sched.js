/**
 * Abandoned carts in SCHEDULE 2026 format (Chad t2601u / t2603u / t2605u, Dec 4 2026).
 *
 * Turns one abandoned-cart draft (CAD ordering site OR Paloma's ordering site) into the schedule-format rows that go on the
 * "ABANDONED CARTS (Schedule Format)" tab of the SCHEDULE file:
 *   - a PU row directly above a DEL row (both carry the pickup and the delivery details, like the team's schedule);
 *   - an install-only request is ONE row, JOB TYPE "INST ONLY", install address in the PU columns;
 *   - the extra last column (AK) "Checkout Journey" on the first row of each job: which site (CAD / Paloma's), when they stopped,
 *     last step, time in the flow, per-step elapsed times, source, device, outcome, quote, Draft ID.
 * Mirrors /workspace/abandoned-sched-format/schedfmt.py, which built the backfill. Pure functions, no I/O.
 */
const SCHED_NCOLS = 36; // A..AJ, same as SCHEDULE 2026
const JOURNEY_COL = 37; // AK
const C = { A: 1, DATE: 2, TYPE: 6, TOWN: 8, NOTES: 10, ITEMS: 13, PU_ADDR: 14, PU_NAME: 16, PU_PHONE: 17, PU_NOTES: 18,
  DE_ADDR: 21, DE_NAME: 23, DE_PHONE: 24, DE_NOTES: 25, AMT_DUE: 31, PAY_STATUS: 32, PAY_NOTES: 35, JOURNEY: 37 };
// Columns the site may rewrite when a draft changes. Everything else (A checkbox, driver, route, assignments, update status,
// helper columns, arrival windows, payment status/paid/method ...) belongs to the team and is never touched on an update.
const SITE_COLS = [C.DATE, C.TYPE, C.TOWN, C.NOTES, C.ITEMS, C.PU_ADDR, C.PU_NAME, C.PU_PHONE, C.PU_NOTES, C.DE_ADDR, C.DE_NAME, C.DE_PHONE, C.DE_NOTES, C.AMT_DUE, C.PAY_STATUS, C.PAY_NOTES, C.JOURNEY];

const DOW = ['Mon', 'Tue', 'Wed', 'Thur', 'Fri', 'Sat', 'Sun'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TZ = 'America/Los_Angeles';
function ptParts(ms) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
  const o = {}; f.formatToParts(new Date(ms)).forEach((p) => { o[p.type] = p.value; });
  return o;
}
const PT = (iso) => { const ms = typeof iso === 'number' ? iso : Date.parse(iso); if (!Number.isFinite(ms)) return ''; const o = ptParts(ms); return `${o.month} ${o.day}, ${o.year}, ${o.hour}:${o.minute} ${o.dayPeriod} PT`; };
function teamDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${DOW[(d.getUTCDay() + 6) % 7]}, ${MON[+m[2] - 1]} ${+m[3]}${+m[1] === 2026 ? '' : ', ' + m[1]}`;
}
const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'of', 'and', 'by', 'the']);
function tidyCase(v) {
  const t = String(v || '').replace(/\s+/g, ' ').trim();
  if (!t) return t;
  return t.split(' ').map((w, i) => (w !== w.toLowerCase() || (i > 0 && SMALL.has(w))) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
function splitCities(addrCity) {
  const s = String(addrCity || '').trim();
  if (!s) return ['', ''];
  const parts = s.split(/\s+to\s+/i);
  if (parts.length >= 2) return [tidyCase(parts[0]), tidyCase(parts.slice(1).join(' to '))];
  return ['', tidyCase(s)]; // Paloma's: the single city is the delivery city
}
function kv(inputs) {
  const out = {};
  String(inputs || '').split(' | ').forEach((part) => {
    const m = /^([^:]+):\s*(.*)$/.exec(part.trim());
    if (m && !(m[1].trim() in out)) out[m[1].trim()] = m[2].trim();
  });
  return out;
}
function spanText(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return '';
  const mins = Math.floor((b - a) / 60e3);
  if (mins <= 0) return 'under 1 min';
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  return [d ? `${d} day${d > 1 ? 's' : ''}` : '', h ? `${h} hr` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`; };
function fmtPhone(raw) {
  const s0 = String(raw || '').trim();
  let d = s0.replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : s0;
}
function outcome(d) {
  if (d.status === 'converted') return `Converted: order ${d.orderId || ''} paid / booked ${PT(d.doneAt)}`.trim();
  if (d.status === 'submitted') return `Submitted: order ${d.orderId || ''} created ${PT(d.doneAt)} (not paid yet)`.trim();
  return 'Abandoned (no order yet)';
}
const siteOf = (d) => (d.flow === 'palomas' ? "Paloma's" : 'CAD');

/** "Start 0:00 > What 0:12 > Where: pickup address 1:05 (abandoned)": elapsed from the first recorded screen. */
function stepTimesText(d) {
  const steps = (Array.isArray(d.steps) ? d.steps : []).filter((e) => e && e.s && Number.isFinite(Number(e.t))).map((e) => ({ s: String(e.s), t: Number(e.t) })).sort((a, b) => a.t - b.t);
  if (!steps.length) return '';
  const t0 = steps[0].t;
  const endWord = d.status === 'converted' ? 'booked' : d.status === 'submitted' ? 'submitted' : 'abandoned';
  const last = Date.parse(d.lastAt);
  let txt = steps.map((e, i) => `${i === 0 && e.s === 'Start' ? 'Start' : e.s} ${mmss(e.t - t0)}`).join(' > ');
  if (Number.isFinite(last) && last > steps[steps.length - 1].t + 1000) txt += ` > (${endWord} ${mmss(last - t0)})`;
  else txt += ` (${endWord})`;
  return txt;
}

/** Start of the flow: the first recorded screen (page opening) when the timeline has it, else the draft's Started (name typed). */
function flowStartMs(d) {
  const st = (Array.isArray(d.steps) ? d.steps : []).map((e) => Number(e && e.t)).filter(Number.isFinite);
  const started = Date.parse(d.startedAt);
  const first = st.length ? Math.min(...st) : NaN;
  if (Number.isFinite(first) && (!Number.isFinite(started) || first < started)) return { ms: first, fromTimeline: true };
  return { ms: started, fromTimeline: false };
}
function journey(d, opts = {}) {
  const fs0 = flowStartMs(d);
  const started = PT(fs0.ms), last = PT(d.lastAt);
  const out = outcome(d);
  const endWord = out.startsWith('Abandoned') ? 'abandoned' : out.split(':')[0].toLowerCase();
  const bits = [`Site: ${siteOf(d)}${d.test ? ' (TEST)' : ''}`];
  if (d.placedBy) bits.push(`Placed by: ${d.placedBy}`);
  bits.push(`Last activity ${last} (${endWord})`);
  bits.push(`Last step: ${d.step || 'not recorded'}`);
  const span = spanText(fs0.ms, Date.parse(d.lastAt));
  bits.push(started ? `${fs0.fromTimeline ? 'Opened the page' : 'Started'} ${started} · ${fs0.fromTimeline ? 'page open' : 'start'} to last activity ${span}` : 'Started: not recorded');
  const st = stepTimesText(d);
  bits.push(st ? `Steps: ${st}` : 'Per-step times: not captured (before Dec 4 2026 step logging)');
  bits.push(d.src ? `Source: ${d.src}` : 'Source: not recorded');
  if (d.device) bits.push(`Device: ${d.device}`);
  if (!out.startsWith('Abandoned')) bits.push(out);
  const q = d.quote;
  if (q && q.totalText) bits.push(`Quoted ${q.totalText}${q.at ? ` (quoted at ${PT(q.at)})` : ''}`);
  bits.push(`Draft ID ${d.id}`);
  if (opts.extra) bits.push(opts.extra);
  return bits.join(' · ');
}

/** One draft -> 1 (install only) or 2 (PU, DEL) rows, each an array of 37 cells (A..AK). Journey only on the first row. */
function schedRows(d, opts = {}) {
  const palomas = d.flow === 'palomas';
  const q = d.quote || {};
  const inputs = kv(q.inputs);
  const service = inputs.Service || '';
  const installOnly = /install only/i.test(service);
  const [puCity, deCity] = splitCities(d.city);
  let puPlace = inputs.Pickup || puCity;
  const dePlace = inputs.Delivery || deCity;
  if (palomas && !inputs.Pickup) puPlace = ''; // Paloma's drafts record only the delivery city
  const datePicked = inputs['Date picked'] || '';
  const m1 = /pickup\/first (\d{4}-\d{2}-\d{2})/.exec(datePicked), m2 = /delivery (\d{4}-\d{2}-\d{2})/.exec(datePicked);
  const puDate = m1 ? teamDate(m1[1]) : '', deDate = m2 ? teamDate(m2[1]) : '';
  const name = String(d.name || ''), phone = fmtPhone(d.phone), email = String(d.email || '');
  const quoted = q.totalText || '';
  const site = siteOf(d);
  const noteBits = [`ABANDONED CART · Site: ${site}${d.test ? ' (TEST)' : ''} · Draft ID ${d.id}`];
  if (d.placedBy) noteBits.push(`Placed by: ${d.placedBy}`);
  if (email) noteBits.push(`Email: ${email}`);
  if (opts.checkedOld) noteBits.push('Checked in old ABANDONED CART tab');
  if (d.followUp) noteBits.push(`Follow-up status: ${d.followUp}`);
  noteBits.push(`Outcome: ${outcome(d)}`);
  if (service) noteBits.push(`Service: ${service}`);
  const note = noteBits.join(' · ');
  const blank = () => new Array(JOURNEY_COL).fill('');
  const base = () => { const r = blank(); r[C.ITEMS - 1] = String(d.pieces || ''); r[C.NOTES - 1] = note; return r; };
  const payFirst = (r) => { if (quoted) r[C.AMT_DUE - 1] = quoted; if (q.breakdown) r[C.PAY_NOTES - 1] = 'Quote breakdown: ' + q.breakdown; };
  const payOther = (r) => { if (quoted) { r[C.AMT_DUE - 1] = 'X'; r[C.PAY_STATUS - 1] = '...'; } };
  let rows;
  if (installOnly) {
    const r = base();
    r[C.DATE - 1] = deDate || puDate; r[C.TYPE - 1] = 'INST ONLY'; r[C.TOWN - 1] = deCity || puCity;
    r[C.PU_ADDR - 1] = dePlace || puPlace; r[C.PU_NAME - 1] = name; r[C.PU_PHONE - 1] = phone; r[C.PU_NOTES - 1] = inputs['Delivery access'] || inputs['Pickup access'] || '';
    payFirst(r);
    rows = [r];
  } else {
    const pu = base(), de = base();
    for (const r of [pu, de]) {
      r[C.PU_ADDR - 1] = puPlace; r[C.PU_NAME - 1] = palomas ? '' : name; r[C.PU_PHONE - 1] = palomas ? '' : phone; r[C.PU_NOTES - 1] = inputs['Pickup access'] || '';
      r[C.DE_ADDR - 1] = dePlace; r[C.DE_NAME - 1] = name; r[C.DE_PHONE - 1] = phone; r[C.DE_NOTES - 1] = inputs['Delivery access'] || '';
    }
    pu[C.DATE - 1] = puDate; pu[C.TYPE - 1] = 'PU'; pu[C.TOWN - 1] = palomas ? '' : puCity; payFirst(pu);
    de[C.DATE - 1] = deDate; de[C.TYPE - 1] = 'DEL'; de[C.TOWN - 1] = deCity; payOther(de);
    rows = [pu, de];
  }
  rows.forEach((r) => { r[0] = false; });
  rows[0][C.JOURNEY - 1] = journey(d, opts);
  return rows;
}

module.exports = { schedRows, journey, stepTimesText, SITE_COLS, C, SCHED_NCOLS, JOURNEY_COL, PT, teamDate, siteOf };
