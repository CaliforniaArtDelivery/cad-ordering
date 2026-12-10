/**
 * Test capture (Chad t550u, Dec 10 2026; CAD-HEIGZL): an order the site flags as a TEST (no-charge test checkout, TEST copy of
 * the schedule) must never go quiet, because a real client can be flagged by mistake and a missed pickup or delivery deadline is
 * the worst outcome. Every flagged order sends the CAD inbox "POSSIBLE REAL CLIENT – please call to verify: <order id>" with
 * everything logistics needs to phone the client, or to confirm that it was a team member testing.
 * Two kinds (Dot's review, Dec 10 2026): 'flagged' = the explicit staff test signal (team / QA email + "TEST ORDER") sent the order to
 * the no-charge test checkout; 'suspicious' = only GUESSED markers fired (a placeholder-looking phone, the word "test", ...). A
 * suspicious order stays a normal live order (real checkout, real SCHEDULE); the team is just asked to phone and check the contact.
 * Pure text builders only: server.js sends the mail through teamAlert (the same bridge path as every other team alert).
 */
const G = require('./golive-guards');
const EMAIL = require('./email');
const S = require('./schedule');

const LOGISTICS_LINE = 'Logistics: call the client to confirm the job, or confirm it was a team member testing.';
const SUBJECT = (id) => `POSSIBLE REAL CLIENT – please call to verify: ${id}`;
// Team / QA addresses: a flagged order from one of these is probably a teammate testing (the alert is still sent).
const TEAM_DOMAIN_RE = G.TEAM_DOMAIN_RE;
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

/** 'flagged' (explicit staff test signal), 'suspicious' (guessed markers only) or '' (nothing to report). */
function classify(o) { return G.staffTestHits(o).length ? 'flagged' : (G.guessedMarkerHits(o).length ? 'suspicious' : ''); }

/** Where the team finds the order: its id, the admin page, and the schedule tab and row when the order was written to the sheet. */
function orderReference(o) {
  const base = String(process.env.BASE_URL || process.env.PUBLIC_URL || '').replace(/\/$/, '');
  const ref = o.scheduleRef || o.sheetRef || o.sheet || null;
  const lines = [`Order ID: ${o.id}`, `Order details: ${base ? base + '/admin' : '/admin'}  (open the Orders list and search for ${o.id})`];
  if (ref && (ref.tab || ref.row || ref.rows)) lines.push(`Schedule row: ${ref.tab ? 'tab "' + ref.tab + '"' : ''}${ref.row || ref.rows ? ' row ' + [].concat(ref.rows || ref.row).join(', ') : ''}`.trim());
  else lines.push(`Schedule row: search the schedule's Update Notes column for "ONLINE ORDER ${o.id}" (rows are written when the order is booked; the row number is not recorded on the order).`);
  return lines;
}

/** { subject, body, likelyTeam, kind } for a flagged or suspicious order. `stage` says where in the flow it was caught. */
function buildAlert(o, opts = {}) {
  const kind = opts.kind || classify(o) || 'flagged';
  const hits = kind === 'suspicious' ? G.guessedMarkerHits(o) : G.staffTestHits(o);
  const c = o.contact || {}, q = o.quote || {}, sc = o.schedule || {}, p = o.payment || {};
  const team = likelyTeamTest(o);
  const used = p && (p.testOrder || S.isMockPayment(o));
  const lines = [
    kind === 'suspicious'
      ? `Order ${o.id} has details that look like test or placeholder data (see below). It was treated as a normal, REAL order: real checkout, real SCHEDULE. It may still be a real client with a wrong phone number, or a team member testing.`
      : `Order ${o.id} carries the explicit staff TEST signal (a team / QA email together with a "TEST ORDER" note), so it was kept out of live card payment and its rows go to the TEST copy of the schedule, not the real SCHEDULE. It may be a real client.`,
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
  if (c.phoneConfirmed) lines.push("Phone check: the customer was asked about this phone number and confirmed 'this is my real number'.");
  lines.push('', kind === 'suspicious' ? 'WHICH MARKER FIRED (suspicious, not a test)' : 'WHICH TEST MARKER FIRED');
  for (const h of hits) lines.push(`- ${h.marker} (on the ${h.field}: "${clean(h.value)}")`);
  lines.push('', 'ORDER REFERENCE', ...orderReference(o));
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
  lines.push(`Status: ${kind === 'suspicious' ? `${o.status || 'new'}; payment is ${(p && p.status) || 'not taken yet'}. This is a real order, so it was not rerouted.` : used ? 'went through the no-charge test checkout. Nothing was charged.' : `${o.status || 'new'}; no payment taken yet (it can only use the no-charge test checkout).`}`);
  if (opts.stage) lines.push(`Caught at: ${opts.stage}`);
  if (sc.date && kind !== 'suspicious') lines.push('', 'If this turns out to be a real client, the team can take payment another way and enter the job on the real SCHEDULE by hand.');
  return { subject: SUBJECT(o.id), body: lines.join('\n'), likelyTeam: team, kind };
}

module.exports = { classify, orderReference, buildAlert, likelyTeamTest, LOGISTICS_LINE, SUBJECT, TEAM_DOMAIN_RE };
