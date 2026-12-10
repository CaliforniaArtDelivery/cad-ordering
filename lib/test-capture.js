/**
 * Test capture (Chad t550u, Dec 10 2026; CAD-HEIGZL): an order the site flags as a TEST (no-charge test checkout, TEST copy of
 * the schedule) must never go quiet, because a real client can be flagged by mistake and a missed pickup or delivery deadline is
 * the worst outcome. Every flagged order sends the CAD inbox "POSSIBLE REAL CLIENT – please call to verify: <order id>" with
 * everything logistics needs to phone the client, or to confirm that it was a team member testing.
 * Pure text builders only: server.js sends the mail through teamAlert (the same bridge path as every other team alert).
 */
const G = require('./golive-guards');
const EMAIL = require('./email');
const S = require('./schedule');

const LOGISTICS_LINE = 'Logistics: call the client to confirm the job, or confirm it was a team member testing.';
const SUBJECT = (id) => `POSSIBLE REAL CLIENT – please call to verify: ${id}`;
// Team / QA addresses: a flagged order from one of these is probably a teammate testing (the alert is still sent).
const TEAM_DOMAIN_RE = /@(californiaartdelivery|lockedinmethod)\.(com|co)$/i;
const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const clean = (v) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim();

/** The payer-side emails of the order, as { field, value }. */
function payerEmails(o) { return G.payerFields(o).filter((f) => f.kind === 'email').map((f) => ({ field: f.field, value: f.value.trim() })); }
/** '' when nothing points at the team, otherwise why (for the "Likely team test" line). */
function likelyTeamTest(o) {
  for (const e of payerEmails(o)) {
    if (TEAM_DOMAIN_RE.test(e.value)) return `the ${e.field} ${e.value.toLowerCase()} is a CAD / Locked In Method team address`;
    if (S.isTestEmail(e.value)) return `the ${e.field} ${e.value.toLowerCase()} matches a known team / QA test address`;
  }
  return '';
}

/** { subject, body, likelyTeam } for a flagged order. `stage` says where in the flow it was caught. */
function buildAlert(o, opts = {}) {
  const hits = G.testMarkerHits(o);
  const c = o.contact || {}, q = o.quote || {}, sc = o.schedule || {}, p = o.payment || {};
  const team = likelyTeamTest(o);
  const used = p && (p.testOrder || S.isMockPayment(o));
  const lines = [
    `Order ${o.id} was flagged as a TEST by the website's test check, so it was kept out of live card payment and its rows go to the TEST copy of the schedule, not the real SCHEDULE. It may be a real client.`,
    '',
    LOGISTICS_LINE,
  ];
  if (team) lines.push(`Likely team test: ${team}. The alert is sent anyway, so nobody is missed.`);
  lines.push(
    '',
    'CLIENT',
    `Name: ${clean(c.name) || '(none)'}`,
    `Phone: ${clean(c.phone) || '(none)'}`,
    `Email: ${clean(c.email) || '(none)'}`,
  );
  if (o.payer === 'other' && !o.partnerOrder && o.payerOther && (o.payerOther.name || o.payerOther.phone)) lines.push(`Payer (someone else): ${clean(o.payerOther.name)} ${clean(o.payerOther.phone)} ${clean(o.payerOther.email)}`.trim());
  if (o.partnerOrder && o.partnerInfo) lines.push(`Paloma's partner order, placed by ${clean(o.partnerInfo.placedBy) || 'Paloma\u2019s staff'}; payer: ${o.partnerInfo.payer === 'palomas' ? 'Paloma\u2019s' : 'the client'}`);
  lines.push('', 'WHICH TEST MARKER FIRED');
  for (const h of hits) lines.push(`- ${h.marker} (on the ${h.field}: "${clean(h.value)}")`);
  lines.push('', 'JOB');
  lines.push(`Service: ${clean(o.serviceLabel || o.service)}`);
  let stops = [];
  try { stops = EMAIL.stopsOf(o); } catch (_) { /* a shipping or quote order may have no stops */ }
  if (stops.length) stops.forEach((s) => { lines.push(...EMAIL.stopText(s)); lines.push(''); });
  else lines.push(`Date(s): ${sc.date || 'none'}${sc.deliveryDate ? ' / delivery ' + sc.deliveryDate : ''}`, '');
  lines.pop();
  let items = [];
  try { items = EMAIL.itemizedText(o); } catch (_) { /* ignore */ }
  lines.push('', 'ITEMS AND PRICE', ...items.filter((l, i) => !(i === 0 && l === '')));
  lines.push('', `Would-be price: ${usd(q.total)} total${q.dueNow != null && Number(q.dueNow) !== Number(q.total) ? `, ${usd(q.dueNow)} due today` : ''}${q.paymentPlan === 'quote' && !q.approvedPrice ? ' (price set by our team)' : ''}`);
  lines.push(`Status: ${used ? 'went through the no-charge test checkout. Nothing was charged.' : `${o.status || 'new'}; no payment taken yet (it can only use the no-charge test checkout).`}`);
  if (opts.stage) lines.push(`Caught at: ${opts.stage}`);
  if (sc.date) lines.push('', 'If this turns out to be a real client, the team can take payment another way and enter the job on the real SCHEDULE by hand.');
  return { subject: SUBJECT(o.id), body: lines.join('\n'), likelyTeam: team };
}

module.exports = { buildAlert, likelyTeamTest, LOGISTICS_LINE, SUBJECT, TEAM_DOMAIN_RE };
