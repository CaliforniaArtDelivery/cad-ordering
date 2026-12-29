/** Email templates. Prototype: renders to ./outbox/*.html and logs to console. Never sends. */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { sheetDate } = require('./scheduling');
const OUT = require('./storage').dir('outbox');
const shipText = require('./shiptext');
const { itemLine, pieceDetail, hangText, isHungItem, piecesOf } = require('./itemtypes');
const ACCESS = require('../public/access');
const businessDays = require('./business-days');
const PS = require('./payment-status');
const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
// Every price in every email: $4,050.00 (commas, two decimals).
const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
// Test-capture fix (Chad t550u, Dec 10 2026): a test checkout never says "Paid" / "Total paid". Nothing was charged, so the client
// (who may be a real person a test marker caught by mistake) is told so in plain words and that our team will follow up.
const TEST_PAY = 'TEST – nothing charged';
const TEST_NOTICE = TEST_PAY + '. This booking went through our test checkout, so no payment was taken. Our team will contact you to confirm your job and arrange payment.';
// Only the no-charge test checkout that flagged orders get while live payments are on (payment.testOrder). Ordinary mock payments on a
// not-yet-live test site keep their old wording.
const NEEDS_VERIFY = 'Needs verification – nothing charged';
const NO_PAYMENT_DUE = 'No payment due (team test code, nothing charged)';
const NEEDS_VERIFY_NOTICE = NEEDS_VERIFY + '. We have your booking, but we have not verified a payment for it yet. Our team will contact you to confirm your job and arrange payment.';
const isTestPay = (o) => PS.payState(o) === 'test';
const isUnverifiedPay = (o) => PS.payState(o) === 'unverified';
const fmtPhone = (raw) => {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('+')) return s;
  let d = s.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : s;
};
const first = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
const andList = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

const shell = (title, body, real) => `<!doctype html><html><body style="margin:0;background:#f4f3ef;font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;color:#0f1b2d">
<div style="max-width:560px;margin:0 auto;padding:40px 24px">
<div style="font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:#6b7280">${config.company.name}</div>
<h1 style="font-size:28px;font-weight:600;margin:12px 0 24px">${title}</h1>
<div style="background:#fff;border-radius:16px;padding:28px;line-height:1.55;font-size:16px">${body}</div>
<p style="font-size:12px;color:#9ca3af;margin-top:24px">${config.company.name} · <a href="https://californiaartdelivery.com/pages/contact" style="color:#9ca3af">Contact Us</a> (californiaartdelivery.com/pages/contact) · ${config.company.email}${real ? '' : '<br>Prototype email: not actually sent.'}</p>
</div></body></html>`;

// Access flagged "Not sure" (mode, fit or elevator stairs): the price may still be adjusted, say so next to it.
const accessReviewed = (o) => !o.partnerOrder && !!(o.accessReview || ['pickup', 'dropoff'].some((k) => ACCESS.needsReview(o[k])));
const courtesyLine = (o) => { const l = ((o.quote || {}).lines || []).find((x) => x.label === "Manager's courtesy"); return l ? `<p style="margin:0 0 6px"><b>Manager's courtesy</b> −${usd(Math.abs(l.amount))}</p>\n` : ''; };
const feeNote = (o) => ((o.quote || {}).accessFeeNote ? `<p style="margin:10px 0 0;font-size:14px;color:#6b7280">${esc(o.quote.accessFeeNote)}</p>` : '');
const weightReviewed = (o) => ACCESS.weightUnconfirmed((o && o.items) || []);
const payBlock = (o) => payBlockBase(o) + feeNote(o)
  + (accessReviewed(o) && !(o.quote || {}).shipping ? `<p style="margin:10px 0 0"><b>${esc(ACCESS.PRICE_NOTE)}</b></p>` : '')
  + (weightReviewed(o) && !(o.quote || {}).shipping ? `<p style="margin:10px 0 0"><b>${esc(ACCESS.WEIGHT_NOTE)}</b></p>` : '');
const payBlockBase = (o) => {
  const q = o.quote || {}, p = o.payment || {};
  if ((o.status === 'pending_approval' || q.paymentPlan === 'quote') && q.shipping) {
    return `<div style="margin-top:14px;padding:14px 16px;background:#f4f3ef;border-radius:12px">
<p style="margin:0 0 4px"><b>Status</b> Shipping quote requested — no payment is due yet</p>
<p style="margin:0">Our shipping team prices shipping for your pieces and destination and emails you a quote with a payment link. Nothing is charged until you authorize payment.</p></div>`;
  }
  if (o.status === 'pending_approval' || q.paymentPlan === 'quote') {
    const firm = Number(q.total || q.regularTotal);
    const price = firm > 0 ? `<p style="margin:0 0 4px"><b>Quoted total</b> ${usd(firm)}</p>` : '';
    return `<div style="margin-top:14px;padding:14px 16px;background:#f4f3ef;border-radius:12px">
<p style="margin:0 0 4px"><b>Status</b> Quote requested. Nothing is charged yet.</p>
${price}<p style="margin:0">${businessDays.quoteEtaSentence()}</p></div>`;
  }
  if (isUnverifiedPay(o)) return `<div style="margin-top:14px;padding:14px 16px;background:#fff4e5;border-radius:12px"><p style="margin:0 0 4px"><b>${NEEDS_VERIFY}</b></p><p style="margin:0">Our team will contact you to confirm your job and arrange payment.</p></div>`;
  // $0 staff team code (team free live): nothing was charged, so never "Paid in full" (QA N4, Dec 10 2026).
  if (p.teamFreeLive) return `<p style="margin:0"><b>Payment</b> ${NO_PAYMENT_DUE}</p>`;
  if (isTestPay(o)) return `<div style="margin-top:14px;padding:14px 16px;background:#fff4e5;border-radius:12px"><p style="margin:0 0 4px"><b>${TEST_PAY}</b></p><p style="margin:0">Amount that would have been due today: ${usd(p.amount || q.dueNow || q.total)}. Our team will contact you to confirm your job and arrange payment.</p></div>`;
  if (p.status === 'pay_later') return `<p style="margin:0"><b>Amount due</b> ${usd(q.total)}. Our team will contact you to finalize the booking.</p>`;
  if (q.paymentPlan === 'deposit') {
    const paid = p.status === 'paid';
    const dueLabel = p.status === 'ach_processing' ? 'Payment processing' : paid ? 'Paid today' : 'Due at booking';
    return `<div style="margin-top:14px;padding:14px 16px;background:#f4f3ef;border-radius:12px">
<p style="margin:0 0 4px"><b>${dueLabel} (${config.payment.depositPercent}%${accessReviewed(o) ? ' of the base price' : ''})</b> ${usd(p.amount || q.dueNow)}</p>
<p style="margin:0"><b>Balance due ${q.balanceWhen}${accessReviewed(o) ? ' (before access check)' : ''}</b> ${usd(q.balanceDue)}</p>
<p style="margin:8px 0 0;font-size:14px;color:#6b7280">Orders of $${config.payment.depositThreshold.toLocaleString('en-US')} or more are split 50/50: half at booking, half ${q.balanceWhen}.</p></div>`;
  }
  if (p.method === 'zelle' && p.status === 'zelle_requested') { const zl = zelleLines(o); return `<div style="margin:0;padding:12px 14px;background:#f4f3ef;border-radius:10px"><p style="margin:0 0 6px"><b>${esc(zl[0])}</b></p>${zl.slice(1).map((l) => `<p style="margin:0 0 4px">${esc(l)}</p>`).join('')}</div>`; }
  if (p.status === 'ach_processing') return `<p style="margin:0"><b>Payment</b> Payment processing: ${usd(p.amount || q.total)} submitted at booking. Your job is confirmed.</p>`;
  // Access "Not sure": the base price is paid now; never call it paid in full.
  if (accessReviewed(o)) return o.status === 'awaiting_payment' ? `<p style="margin:0"><b>${ACCESS.TBC_DUE}</b> ${usd(q.dueNow || q.total)}</p>` : `<p style="margin:0"><b>Paid today (base price)</b> ${usd(p.amount || q.total)}</p>`;
  if (p.status === 'paid') return `<p style="margin:0"><b>Payment</b> ${o.partnerOrder ? 'Paid today' : (weightReviewed(o) ? 'Paid today (weight to be confirmed)' : 'Paid in full at booking')}, ${usd(p.amount || q.total)}</p>`;
  if (o.status === 'awaiting_payment') return `<p style="margin:0"><b>Payment</b> ${q.paymentSummary || 'Due at booking'}: ${usd(q.dueNow || q.total)} due today</p>`;
  return `<p style="margin:0"><b>Payment</b> ${weightReviewed(o) ? 'Paid today (weight to be confirmed)' : 'Paid in full at booking'}, ${usd(q.total)}</p>`;
};

// Pay by Zelle instructions (Chad, Nov 30 2026). Same words on the confirmation page (public/app.js).
// Never say "Zelle requested" or "not yet received" to clients (nobody sends them a request). No memo line.
const zelleLines = (o) => {
  const Z = config.payment.zelle || {}, p = o.payment || {};
  const amt = p.amount != null ? p.amount : (o.quote || {}).dueNow;
  const threshold = Number(Z.splitThreshold) > 0 ? Number(Z.splitThreshold) : 750;
  const payee = Z.payee || 'California Art Delivery LLC';
  const to = Z.email || 'contact@californiaartdelivery.com';
  const lines = [
    'How to pay by Zelle',
    `Send ${usd(amt)} by Zelle to ${payee} at ${to}.`,
    'Your time slot is held for 24 hours while your payment comes in.',
  ];
  if (Number(amt) > threshold) lines.push('Zelle may limit how much you can send per day. If so, you can split your payment over a few days. Please send the first payment within 24 hours and the full amount before your delivery date.');
  else lines.push('Split payments are fine as long as the full amount arrives within 24 hours.');
  return lines;
};
// Itemized lines for every confirmation: each piece, then each price line and the total (Chad, Nov 25 2026).
const itemizedText = (o) => {
  const q = o.quote || {};
  const out = ['', 'Your pieces:'];
  piecesOf(o).forEach((it, n) => out.push(`  ${(o.partnerOrder ? itemLine(it) : pieceDetail(it, n))}`));
  if (q.paymentPlan === 'quote' && !q.approvedPrice && !(Number(q.total || q.regularTotal) > 0)) { out.push('', 'Price: set by our team (we’ll email it to you).'); return out; }
  const lines = (q.lines || []).filter((l) => l && l.label && (Number(l.amount) || l.included));
  if (lines.length) { out.push('', 'Price details:'); lines.forEach((l) => out.push(`  ${l.label}: ${lineAmtText(l)}`)); }
  if (q.protection && !o.protectionDeclined && !lines.some((l) => l.kind === 'protection' || l.protection) && (q.protection.amount > 0 || q.protection.eligibleValue > 0)) out.push(`  Declared value protection: ${q.protection.amount > 0 ? usd(q.protection.amount) : 'Included'}`);
  if (q.discount && q.discount.amount > 0 && !lines.some((l) => l.kind === 'discount')) out.push(`  Discount ${q.discount.code || ''}: −${usd(q.discount.amount)}`);
  out.push(`  Total: ${usd(q.total)}`);
  return out;
};
const itemizedHtml = (o) => {
  const q = o.quote || {};
  const lines = (q.lines || []).filter((l) => l && l.label && (Number(l.amount) || l.included));
  if (!lines.length || (q.paymentPlan === 'quote' && !q.approvedPrice && !(Number(q.total || q.regularTotal) > 0))) return '';
  return `<div style="margin:6px 0 10px"><p style="margin:0 0 4px"><b>Price details</b></p>${lines.map((l) => `<p style="margin:0 0 2px;padding-left:12px">${esc(l.label)}: ${lineAmtText(l)}</p>`).join('')}</div>`;
};
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const timePrefLine = (pref, note) => [ACCESS.timePrefText(pref), String(note || '').trim()].filter(Boolean).join(' — ');
const siteContactLabel = (title) => {
  if (/^Pickup/i.test(title || '')) return 'Pickup contact';
  if (/^Install/i.test(title || '')) return 'Install contact';
  if (/^Destination/i.test(title || '')) return 'Destination contact';
  return 'Delivery contact';
};
const siteEmail = (title, a) => {
  if (!a || !a.street) return '';
  const lines = [];
  const add = (k, v) => { if (v) lines.push(`<p style="margin:0 0 4px"><b>${esc(k)}</b> ${v}</p>`); };
  add(siteContactLabel(title), [esc(a.contactName), esc(fmtPhone(a.contactPhone))].filter(Boolean).join(' · '));
  add('Access hours', esc(a.hours));
  add('Access', esc(ACCESS.summary(a).join(' · ')));
  if (a.parkingRestricted) add('Parking / loading', esc(a.parkingNote || 'Restrictions'));
  if (a.technicalCarry && !ACCESS.roughPath(a)) add('Carry', `Tight spaces, backyard or technical carry${(a.sitePhotos || []).length ? ` (${ACCESS.plural(a.sitePhotos.length, 'photo')})` : ''}`);
  if (a.wallType || a.hardware) add('Hanging', `${esc(a.wallType || 'wall type not sure')} · hardware: ${esc(a.hardware || 'not sure')}`);
  add('Special instructions', esc(a.notes));
  return `<div style="margin-top:14px;padding:14px 16px;background:#f4f3ef;border-radius:12px">
<p style="margin:0 0 8px"><b>${esc(title)}</b></p>
${lines.join('')}
</div>`;
};
const shipSummary = (o) => `<p style="margin:0 0 6px"><b>Request</b> ${o.id}</p>
<p style="margin:0 0 6px"><b>Service</b> Shipping</p>
${o.pickup && o.pickup.street ? `<p style="margin:0 0 6px"><b>Pickup</b> ${esc(o.pickup.street)}, ${esc(o.pickup.city)}${o.pickup.state ? ', ' + esc(o.pickup.state) : ''}</p>` : ''}
${shipText.lines(o, { customer: true }).map(([k, v]) => `<p style="margin:0 0 6px"><b>${esc(k)}</b> ${esc(v)}</p>`).join('')}
${o.quote && o.quote.approvedPrice ? `<p style="margin:0 0 6px"><b>Total</b> ${usd(o.quote.total)}</p>` : ''}
${payBlock(o)}
${o.pickup && o.pickup.street ? siteEmail('Pickup details', o.pickup) : ''}
${o.dropoff && o.dropoff.street ? siteEmail('Destination details', o.dropoff) : ''}`;
const usdSmart = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const lineAmtText = (l) => (l && (l.included || ((l.kind === 'protection' || l.protection) && !(Number(l.amount) > 0)))) ? 'Included' : (Number(l.amount) < 0 ? '−' + usd(-l.amount) : usd(l.amount));
// Declared value protection (Chad, Nov 16 2026; optional but included by default since Nov 19 2026): 1% of the declared value of pieces up to $50,000 (rate as of Nov 30, t2311u).
const protectionLine = (o) => {
  const pr = o.quote && o.quote.protection;
  if (o.protectionDeclined && o.quote && o.quote.protectionOption) return '<p style="margin:0 0 6px">Declared value protection: declined at your request.</p>';
  if (!pr || (o.quote.paymentPlan === 'quote' && !o.quote.approvedPrice && !(Number(o.quote.total || o.quote.regularTotal) > 0))) return '';
  // Customers see the protection name and the dollar amount only — no rates or formulas.
  // $1–$249 declared value: 1% rounds to $0 on the $5 step and is shown as Included (Chad, Nov 28 2026; threshold follows the 1% rate as of Nov 30).
  const amt = (n) => (Number(n) > 0 ? usdSmart(n) : 'Included');
  if (!(pr.amount > 0) && !(pr.eligibleValue > 0) && !(Array.isArray(pr.pieces) && pr.pieces.length)) return '';
  if (Array.isArray(pr.pieces) && pr.pieces.length > 1) {
    return `<p style="margin:0 0 6px"><b>Declared value protection</b>: ${amt(pr.amount)}</p>`
      + pr.pieces.map((x) => `<p style="margin:0 0 4px;padding-left:12px">Piece ${x.piece}${x.description ? ' — ' + esc(x.description) : ''}: ${amt(x.amount)}</p>`).join('');
  }
  return `<p style="margin:0 0 6px">Declared value protection: ${amt(pr.amount)}</p>`;
};
const summary = (o) => (o.service === 'crating_shipping' ? shipSummary(o) : `<p style="margin:0 0 6px"><b>Order</b> ${o.id}</p>
<p style="margin:0 0 6px"><b>Service</b> ${o.serviceLabel}${o.rush ? ' · rush' : ''}${require('./dedicated-fee').label(o)}</p>
<p style="margin:0 0 6px"><b>${o.schedule && o.schedule.deliveryDate ? 'Pickup' : 'Date'}</b> ${o.schedule && o.schedule.date ? sheetDate(o.schedule.date) : 'TBD'}${o.schedule && timePrefLine(o.schedule.timePref, o.schedule.timeNote) ? ' · ' + esc(timePrefLine(o.schedule.timePref, o.schedule.timeNote)) : ''}</p>
${o.schedule && o.schedule.deliveryDate ? `<p style="margin:0 0 6px"><b>Delivery</b> ${sheetDate(o.schedule.deliveryDate)}${timePrefLine(o.schedule.deliveryTimePref, o.schedule.deliveryTimeNote) ? ' · ' + esc(timePrefLine(o.schedule.deliveryTimePref, o.schedule.deliveryTimeNote)) : ''}</p>` : ''}
${o.pickup && o.pickup.street ? `<p style="margin:0 0 6px"><b>Pickup</b> ${esc(o.pickup.street)}, ${esc(o.pickup.city)}</p>` : ''}
${o.dropoff && o.dropoff.street ? `<p style="margin:0 0 6px"><b>${o.service === 'install_only' ? 'Install address' : 'Delivery'}</b> ${esc(o.dropoff.street)}, ${esc(o.dropoff.city)}</p>` : ''}
<p style="margin:0 0 6px"><b>Items</b><br>${piecesOf(o).map((i, n) => esc((o.partnerOrder ? itemLine(i) : pieceDetail(i, n)) + (hangText(i) ? ' · ' + hangText(i) : ''))).join('<br>')}</p>
${itemizedHtml(o)}${courtesyLine(o)}${o.quote && o.quote.paymentPlan === 'quote' ? (o.quote.tripPremium && o.quote.regularTotal > 0 ? `<p style="margin:0 0 6px"><b>Regular rate</b> ${usd(o.quote.regularTotal)}</p>` : '') : `<p style="margin:0 0 6px"><b>${accessReviewed(o) ? ACCESS.TBC_TOTAL : 'Total'}</b> ${usd(o.quote.total)}</p>`}
${protectionLine(o)}
${payBlock(o)}
${o.pickup && o.pickup.street ? siteEmail('Pickup details', o.pickup) : ''}
${o.dropoff && o.dropoff.street ? siteEmail(o.service === 'install_only' ? 'Installation details' : 'Delivery details', o.dropoff) : ''}`);

const payUrl = (o) => `${BASE_URL}/?order=${encodeURIComponent(o.id)}&pay=1`;

// Why a non-shipping request needs Samantha's price (customer wording, no internal notes).
const quoteReasons = (o) => {
  const q = o.quote || {};
  const hang = (q.quoteHang && q.quoteHang.length ? q.quoteHang : (/chandelier|sconce/i.test(q.quoteKind || '') ? ['Chandelier'] : []))
    .map((k) => `${String(k).toLowerCase()} hanging`);
  return [
    o.rush && 'a rush date',
    o.customDate && 'your custom date request',
    ...hang,
    (q.customRequest || /custom request/.test(q.quoteKind || '')) && 'your custom request',
    (q.weightReview || /weight review/.test(q.quoteKind || '')) && 'a piece whose weight wasn’t provided',
  ].filter(Boolean);
};
const payButton = (o) => `<p style="margin:18px 0"><a href="${payUrl(o)}" style="display:inline-block;background:#0f1b2d;color:#fff;text-decoration:none;font-weight:600;padding:14px 22px;border-radius:12px">Pay ${o.quote.paymentPlan === 'deposit' ? 'the ' + config.payment.depositPercent + '% due today' : 'in full'} · ${usd(o.quote.dueNow)}</a></p><p style="font-size:13px;color:#6b7280">Payment link (prototype, not sent): ${payUrl(o)}</p>`;
const ship = (o) => o.service === 'crating_shipping';

// extra.to / extra.name: send a copy to someone other than the booker (the payer).
const TEMPLATES = {
  confirmation: (o) => ({ subject: `Your CAD order ${o.id} is confirmed`, html: shell(ship(o) ? 'Your shipment is confirmed.' : 'You’re booked.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Thanks for booking with California Art Delivery. Here’s what we have:</p>${summary(o)}<p style="margin-top:18px">${ship(o) ? 'Our shipping team will confirm packing and pickup dates by email.' : 'We’ll be in touch before your date to confirm the arrival window.'}</p>`) }),
  payment_received: (o) => {
    const st = PS.payStatus(o);
    // TEAM LIVE FREE TEST (Chad t2481u): $0 booking with the free team code, nothing was charged.
    if (o.payment && o.payment.teamFreeLive) return { subject: `[TEAM LIVE TEST (FREE)] CAD order ${o.id} is booked, $0, nothing charged`, html: shell('Team live test (free).', `<p>Hi ${esc(first(o.contact.name))},</p><p>This is a <b>team live test</b> booked with the free team code. The total is $0, Stripe was not opened and nothing was charged. It is written to the TEST copy of the schedule only and holds no route slot.</p>${summary(o)}`) };
    if (st === 'zelle_requested') return { subject: `CAD order ${o.id} is booked: Pay by Zelle`, html: shell('You’re booked.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Your booking is in and your time slot is held for 24 hours while your payment comes in.</p>${summary(o)}`) };
    if (st === 'ach_processing') return { subject: `Payment processing for CAD order ${o.id}`, html: shell('Payment processing.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Thank you. Your bank payment is processing and your booking is confirmed. We’ll email you once it settles. We’ll be in touch before your date with your arrival window.</p>${summary(o)}`) };
    if (st === 'pay_later') return { subject: `CAD order ${o.id} is booked`, html: shell('You’re booked.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Your booking is in. Our team will contact you to finalize the booking.</p>${summary(o)}`) };
    if (st !== 'paid') return { subject: `CAD order ${o.id} is booked`, html: shell('Booked, payment pending.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Your booking is in. ${PS.paymentStatusLabel(o)}. We’ll be in touch before your date with your arrival window.</p>${summary(o)}`) };
    return { subject: `We received your payment for CAD order ${o.id}`, html: shell('Payment received.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Thank you. Your payment is in and your booking is confirmed. We’ll be in touch before your date with your arrival window.</p>${summary(o)}`) };
  },
  reminder: (o) => ({ subject: `Reminder: CAD arrives ${sheetDate(o.schedule.date)}`, html: shell('See you tomorrow.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Your ${o.serviceLabel.toLowerCase()} is scheduled for <b>${sheetDate(o.schedule.date)}</b>${o.schedule.deliveryDate ? ' (delivery ' + sheetDate(o.schedule.deliveryDate) + ')' : ''}.</p><p>Please make sure the pieces are accessible and someone is on site. Reply to this email if anything has changed.</p>${summary(o)}`) }),
  eta: (o, extra = {}) => ({ subject: `CAD is on the way, ETA ${extra.eta || '45 min'}`, html: shell(`Arriving in ${extra.eta || '45 min'}.`, `<p>Hi ${esc(first(o.contact.name))},</p><p>Our team is on the way to <b>${esc(((o.service === 'pickup' ? o.pickup : o.dropoff) || {}).street || 'your address')}</b>. Estimated arrival: <b>${esc(extra.eta || '45 minutes')}</b>.</p>${summary(o)}`) }),
  // Paloma's partner flow: the client can't pay at the showroom, so they get a payment link. Nothing is scheduled until it is paid.
  payment_link: (o) => ({ subject: `Pay to lock in your CAD delivery ${o.id}`, html: shell('Pay to lock in your delivery.', `<p>Hi ${esc(first(o.contact.name))},</p><p>${esc((o.partnerInfo && o.partnerInfo.placedBy) || 'Our partner')} at ${esc(o.memberCompany || 'our partner')} set up a white glove delivery with California Art Delivery for you. <b>It isn’t scheduled until payment is received.</b> The dates below are held for you as requested and confirmed when you pay.</p>${summary(o)}${payButton(o)}`) }),
  payment_reminder: (o, extra = {}) => ({ subject: `Reminder: pay to lock in your CAD delivery ${o.id}`, html: shell('Your delivery isn’t locked in yet.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Just a reminder: your delivery from ${esc(o.memberCompany || 'our partner')} isn’t scheduled until payment is received.</p>${summary(o)}${payButton(o)}`) }),
  quote_received: (o) => (ship(o)
    ? { subject: `We received your CAD shipping request ${o.id}`, html: shell('Shipping request received.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Thank you for entrusting your pieces to California Art Delivery. ${o.outOfState ? 'Because this job involves an address outside California, it is quoted as Shipping. ' : ''}Our shipping team is preparing your shipping quote and will email it with a payment link ${businessDays.quoteReplyBy().text}. ${businessDays.authorizePaymentNote()}</p>${summary(o)}`) }
    : (() => {
      const why = quoteReasons(o);
      if (o.review && o.review.needed && !why.length) {
        const note = require('./date-guard-rules').customerNote(o.review);
        return { subject: `We received your CAD request ${o.id}`, html: shell('Request received.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Thanks for your request. ${esc(note)} We’ll email you ${businessDays.quoteReplyBy().text} to confirm your date and send your payment link. ${businessDays.authorizePaymentNote()}</p>${summary(o)}`) };
      }
      return { subject: `We received your CAD request ${o.id}`, html: shell('Request received.', `<p>Hi ${esc(first(o.contact.name))},</p><p>Thanks for your request.${why.length ? ` It includes ${andList(why)}, so our team prices it personally.` : ' Our team is pricing it personally.'} ${businessDays.quoteEtaSentence()}</p>${summary(o)}`) };
    })()),
  quote_approved: (o, extra = {}) => ({ subject: `Your CAD price for ${o.id} is ready`, html: shell('Your price is ready.', `<p>Hi ${esc(first(extra.name || o.contact.name))},</p><p>${extra.name ? `${esc(o.contact.name)} listed you as the payer for this booking. ` : ''}Your ${ship(o) ? 'shipping price' : 'price'} is set at <b>${usd(o.quote.total)}</b>. The booking is confirmed once payment goes through.</p>${summary(o)}${payButton(o)}`) }),
  // Payer = "Someone else": they hear about the booking from us, not only from the booker.
  payer_quote: (o, extra = {}) => ({ subject: `${o.contact.name} listed you as the payer for CAD request ${o.id}`, html: shell('You’re listed as the payer.', `<p>Hi ${esc(first(extra.name))},</p><p>${esc(o.contact.name)} has requested ${ship(o) ? 'a shipping quote' : 'a quote'} from California Art Delivery and listed you as the payer. When the price is ready we’ll email you a payment link. Nothing is charged until you authorize payment.</p>${summary(o)}<p style="margin-top:18px">Questions? Just reply to this email.</p>`) }),
  payer_receipt: (o, extra = {}) => ({ subject: `Receipt: CAD order ${o.id}`, html: shell('Booking receipt.', `<p>Hi ${esc(first(extra.name))},</p><p>${esc(o.contact.name)} booked with California Art Delivery and listed you as the payer. Here’s a copy of the booking and payment for your records.</p>${summary(o)}<p style="margin-top:18px">Questions? Just reply to this email.</p>`) }),
};

// Test checkouts: the subject says TEST – nothing charged, and the "payment received" mail never claims a payment.
for (const kind of ['confirmation', 'payment_received']) {
  const base = TEMPLATES[kind];
  TEMPLATES[kind] = (o, extra) => {
    const un = isUnverifiedPay(o);
    if ((!isTestPay(o) && !un) || (o.payment && o.payment.teamFreeLive)) return base(o, extra);
    const TAG = un ? NEEDS_VERIFY : TEST_PAY;
    if (un && kind === 'payment_received') return { subject: `${TAG}: CAD order ${o.id} is booked`, html: shell('Booking received.', `<p>Hi ${esc(first(o.contact.name))},</p><p><b>${esc(NEEDS_VERIFY_NOTICE)}</b></p>${summary(o)}`) };
    if (kind === 'payment_received') return { subject: `${TEST_PAY}: CAD order ${o.id} is booked`, html: shell('Test booking, nothing charged.', `<p>Hi ${esc(first(o.contact.name))},</p><p><b>${esc(TEST_NOTICE)}</b></p>${summary(o)}`) };
    const r = base(o, extra);
    return { subject: `${TAG}: ${r.subject}`, html: r.html };
  };
}
function send(kind, order, extra) {
  const tmpl = TEMPLATES[kind];
  if (!tmpl) throw new Error('unknown email template: ' + kind);
  const { subject, html } = tmpl(order, extra);
  const to = (extra && extra.to) || order.contact.email;
  const file = path.join(OUT, `${order.id}-${kind}${extra && extra.to ? '-copy' : ''}-${Date.now()}.html`);
  fs.writeFileSync(file, html);
  console.log(`[email:${kind}] (not sent) to=${to} subject="${subject}" -> ${path.relative(process.cwd(), file)}`);
  return { kind, to, subject, file: path.basename(file), at: new Date().toISOString() };
}

// Client confirmation (Chad, Nov 23 2026; warmer version Nov 30 2026, t2257u): first name, the window chosen for each date,
// Pickup contact / Delivery contact labels (never a bare "Contact"), itemized pieces and price, and a short "How we'll keep you
// updated" section. The team sends the ETA texts by hand (RingCentral); nothing here promises an automated reminder or text.
const longDay = (iso) => (iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '');
const hr = (h) => { const hh = Math.floor(h), mm = Math.round((h - hh) * 60), h12 = ((hh + 11) % 12) + 1; return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''}`; };
const ampm = (h) => (Math.floor(h) >= 12 ? 'PM' : 'AM');
// "Early afternoon (1:30–3 PM)"; "Midday, Early afternoon (12–3 PM)"; '' when the client had no preference.
function windowText(pref) {
  const W = require('./route-windows').WINDOWS;
  const picked = ACCESS.timePrefList(pref).map((v) => W.find((w) => w.v === v)).filter(Boolean).sort((a, b) => a.s - b.s);
  if (!picked.length) return '';
  const ranges = [];
  for (const w of picked) { const last = ranges[ranges.length - 1]; if (last && Math.abs(last.e - w.s) < 1e-9) last.e = w.e; else ranges.push({ s: w.s, e: w.e }); }
  const hours = ranges.map((r) => (ampm(r.s) === ampm(r.e) ? `${hr(r.s)}–${hr(r.e)} ${ampm(r.e)}` : `${hr(r.s)} ${ampm(r.s)}–${hr(r.e)} ${ampm(r.e)}`)).join(' or ');
  return `${picked.map((w) => w.label).join(', ')} (${hours})`;
}
const addrText = (a) => (a && a.street ? [a.street + (a.unit ? ', ' + a.unit : ''), a.city, [a.state || 'CA', a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '');
// Names only: no phone numbers in the client confirmation (Chad, Nov 23 2026).
const personText = (a) => String((a && a.contactName) || '').trim();
// The stops the client sees: date + chosen window + address + the on-site contact with its proper label.
function stopsOf(o) {
  const sc = o.schedule || {};
  const pu = o.pickup && o.pickup.street ? o.pickup : null, de = o.dropoff && o.dropoff.street ? o.dropoff : null;
  const install = o.service === 'install_only';
  const stops = [];
  if (pu && de && sc.deliveryDate) {
    // Partner orders: the pickup is the partner's showroom, so only the client's delivery contact is shown.
    const puWho = o.partnerOrder ? '' : personText(pu), deWho = personText(de) || (o.partnerOrder ? personText({ contactName: (o.contact || {}).name, contactPhone: (o.contact || {}).phone }) : '');
    const same = puWho && deWho && puWho.toLowerCase() === deWho.toLowerCase();
    stops.push({ label: 'Pickup', date: sc.date, win: windowText(sc.timePref), addr: addrText(pu), who: same ? '' : puWho, whoLabel: 'Pickup contact' });
    stops.push({ label: 'Delivery', date: sc.deliveryDate, win: windowText(sc.deliveryTimePref), addr: addrText(de), who: deWho, whoLabel: same ? 'Pickup and delivery contact' : 'Delivery contact' });
  } else if (pu && de) {
    const puWho = o.partnerOrder ? '' : personText(pu), deWho = personText(de);
    const same = puWho && deWho && puWho.toLowerCase() === deWho.toLowerCase();
    stops.push({ label: 'Pickup and delivery', date: sc.date, win: windowText(sc.timePref), addr: `${addrText(pu)} to ${addrText(de)}`, who: same ? deWho : '', whoLabel: 'Pickup and delivery contact' });
    if (!same) { stops[0].extra = [puWho && ['Pickup contact', puWho], deWho && ['Delivery contact', deWho]].filter(Boolean); stops[0].who = ''; }
  } else {
    const a = install ? de : (de || pu);
    stops.push({ label: install ? 'Install' : (de ? 'Delivery' : 'Pickup'), date: sc.date, win: windowText(sc.timePref), addr: addrText(a), who: personText(a), whoLabel: install ? 'Install contact' : (de ? 'Delivery contact' : 'Pickup contact') });
  }
  return stops;
}
const stopText = (s) => [`${s.label}: ${s.date ? longDay(s.date) : 'date to be set'}${s.win ? ' · ' + s.win : ''}`, s.addr, s.who && `${s.whoLabel}: ${s.who}`, ...((s.extra || []).map(([k, v]) => `${k}: ${v}`))].filter(Boolean);
const UPDATES_TITLE = 'How we’ll keep you updated';
const updatesLines = (o) => {
  const chose = [o.schedule && o.schedule.timePref, o.schedule && o.schedule.deliveryTimePref].some((v) => ACCESS.timePrefList(v).length);
  return [
    'You won’t need to wait around for us.',
    chose ? 'Now, we plan our route around the time of day you chose.' : 'Now, we plan our route for the day.',
    'The day before, we’ll text you a 2-hour arrival window.',
    'On the day, we’ll narrow it down as we get closer, then give you a final heads-up when we’re on our way.',
  ];
};
const SIGN_OFF = 'The California Art Delivery team';
function confirmParts(o, forPayer, payerName) {
  const q = o.quote || {}, pay = o.payment || {};
  const st = PS.payStatus(o);
  const paid = Number(pay.amount != null ? pay.amount : q.dueNow) || 0;
  const testPay = isTestPay(o), unverified = isUnverifiedPay(o);
  const payLabel = st === 'paid' ? (q.paymentPlan === 'deposit' ? 'Paid today' : (ACCESS.weightUnconfirmed(o.items) ? 'Paid today (weight to be confirmed)' : 'Total paid'))
    : st === 'ach_processing' ? 'Payment processing (bank transfer, not yet cleared)'
    : st === 'zelle_requested' ? 'Pay by Zelle'
    : PS.hasInvoice(o) ? 'Invoiced'
    : 'Booked, payment pending';
  const payLine = pay.teamFreeLive ? NO_PAYMENT_DUE
    : testPay ? `${TEST_PAY} (amount that would have been due today: ${usd(paid || q.dueNow || q.total || 0)})`
    : unverified ? `${NEEDS_VERIFY} (amount to be confirmed: ${usd(paid || q.dueNow || q.total || 0)})`
    : st === 'pay_later' ? `Amount due: ${usd(q.total || 0)}. Our team will contact you to finalize the booking.`
    : `${payLabel}: ${usd(st === 'paid' || st === 'ach_processing' ? paid : (q.dueNow || q.total || 0))}`;
  const firstDate = (o.schedule || {}).date;
  const nm = first(forPayer ? payerName : (o.contact || {}).name);
  const hasName = nm && nm !== 'there';
  const subj = (testPay ? TEST_PAY + ': ' : unverified ? NEEDS_VERIFY + ': ' : '') + `You’re booked${forPayer ? '' : (hasName ? ', ' + nm : '')}: ${firstDate ? longDay(firstDate) + ' ' : ''}(${o.id})` + (st === 'zelle_requested' ? ' (Pay by Zelle)' : '');
  const intro = forPayer
    ? `${(o.contact || {}).name || 'Your client'} booked with California Art Delivery and listed you as the payer. Here’s a copy for your records.`
    : 'Thank you for booking with California Art Delivery. You’re all set, and we’re glad to be taking care of your pieces.';
  return { st, payLine, subj, intro: (testPay ? TEST_NOTICE + ' ' : unverified ? NEEDS_VERIFY_NOTICE + ' ' : '') + intro, greet: hasName ? `Hi ${nm},` : 'Hello,' };
}
function confirmationText(o, forPayer, payerName) {
  const q = o.quote || {};
  const c = confirmParts(o, forPayer, payerName);
  const lines = [c.greet, '', c.intro, '', `Booking ${o.id}`, (o.serviceLabel || '') + require('./dedicated-fee').label(o)];
  stopsOf(o).forEach((s) => lines.push('', ...stopText(s)));
  lines.push(...itemizedText(o));
  lines.push('', c.payLine);
  if (c.st === 'zelle_requested') lines.push('', ...zelleLines(o));
  if (q.paymentPlan === 'deposit' && q.balanceDue && c.st !== 'pay_later') lines.push(`Balance due ${q.balanceWhen || 'at delivery'}: ${usd(q.balanceDue)}`);
  if (ACCESS.weightUnconfirmed(o.items)) lines.push('', ACCESS.WEIGHT_NOTE);
  if (!forPayer) lines.push('', UPDATES_TITLE, ...updatesLines(o).map((l, i) => (i ? '• ' + l : l)));
  lines.push('', 'Questions? Just reply to this email.', '', SIGN_OFF, 'californiaartdelivery.com');
  return { subject: c.subj, body: lines.join('\n') };
}
const P = (t, st) => `<p style="margin:0 0 ${st || 10}px">${t}</p>`;
function stopsHtml(o) {
  return stopsOf(o).map((s) => `<div style="margin:0 0 14px">${P(`<b>${esc(s.label)}</b> ${esc(s.date ? longDay(s.date) : 'date to be set')}${s.win ? `<br><span style="color:#374151">${esc(s.win)}</span>` : ''}`, 2)}${P(esc(s.addr), 2)}${s.who ? P(`${esc(s.whoLabel)}: ${esc(s.who)}`, 2) : ''}${(s.extra || []).map(([k, v]) => P(`${esc(k)}: ${esc(v)}`, 2)).join('')}</div>`).join('');
}
function piecesPriceHtml(o) {
  const q = o.quote || {};
  const pieces = piecesOf(o).map((it, n) => esc(o.partnerOrder ? itemLine(it) : pieceDetail(it, n))).join('<br>');
  const t = itemizedText(o); const iP = t.indexOf('Price details:');
  const priceLines = iP >= 0 ? t.slice(iP + 1).map((l) => l.trim()).filter(Boolean) : t.filter((l) => /^\s+Total:/.test(l)).map((l) => l.trim());
  return `<div style="margin:6px 0 14px;padding:14px 16px;background:#f4f3ef;border-radius:12px">${P('<b>Your pieces</b>', 4)}${P(pieces, 12)}${q.paymentPlan === 'quote' && !q.approvedPrice ? P('Price: set by our team (we’ll email it to you).', 0) : P('<b>Price details</b>', 4) + priceLines.map((l) => P(esc(l), 2)).join('')}</div>`;
}
function confirmationHtml(o, forPayer, payerName) {
  const q = o.quote || {};
  const c = confirmParts(o, forPayer, payerName);
  const body = P(esc(c.greet)) + P(esc(c.intro), 18)
    + P(`<b>Booking ${esc(o.id)}</b><br>${esc((o.serviceLabel || '') + require('./dedicated-fee').label(o))}`, 14)
    + stopsHtml(o) + piecesPriceHtml(o)
    + P(`<b>${esc(c.payLine)}</b>`, 6)
    + (c.st === 'zelle_requested' ? (() => { const zl = zelleLines(o); return P(`<b>${esc(zl[0])}</b>`, 4) + zl.slice(1).map((l) => P(esc(l), 4)).join(''); })() : '')
    + (q.paymentPlan === 'deposit' && q.balanceDue && c.st !== 'pay_later' ? P(esc(`Balance due ${q.balanceWhen || 'at delivery'}: ${usd(q.balanceDue)}`), 6) : '')
    + (ACCESS.weightUnconfirmed(o.items) ? P(esc(ACCESS.WEIGHT_NOTE), 6) : '')
    + (forPayer ? '' : (() => { const u = updatesLines(o); return `<div style="margin:18px 0 6px;padding:16px 18px;border:1px solid #e5e2d8;border-radius:12px">${P(`<b>${UPDATES_TITLE}</b>`, 6)}${P(esc(u[0]), 8)}<ul style="margin:0;padding-left:18px">${u.slice(1).map((l) => `<li style="margin:0 0 6px">${esc(l)}</li>`).join('')}</ul></div>`; })())
    + P('Questions? Just reply to this email.', 14) + P(esc(SIGN_OFF), 0);
  return { subject: c.subj, html: shell(o.service === 'crating_shipping' ? 'Your shipment is confirmed.' : 'You’re booked.', body, true) };
}
// Paloma's "Email them a payment link" (Chad t2257u): really sent, to the client only. No automated reminders follow.
function paymentLinkParts(o) {
  const nm = first((o.contact || {}).name), hasName = nm && nm !== 'there';
  const by = (o.partnerInfo && o.partnerInfo.placedBy) ? `${o.partnerInfo.placedBy} at ${o.memberCompany || 'Paloma’s'}` : (o.memberCompany || 'Our partner');
  const q = o.quote || {};
  return {
    greet: hasName ? `Hi ${nm},` : 'Hello,',
    subj: `Your delivery from ${o.memberCompany || 'Paloma’s'}: pay to lock it in (${o.id})`,
    intro: `${by} set up a white glove delivery with California Art Delivery for you. Your dates are held, and your delivery is locked in as soon as payment goes through.`,
    due: `Amount due: ${usd(q.dueNow || q.total)}`,
  };
}
function paymentLinkText(o) {
  const r = paymentLinkParts(o);
  const lines = [r.greet, '', r.intro, '', `Pay here: ${payUrl(o)}`, r.due, '', `Order ${o.id}`, (o.serviceLabel || '') + require('./dedicated-fee').label(o)];
  stopsOf(o).forEach((s) => lines.push('', ...stopText(s)));
  lines.push(...itemizedText(o));
  lines.push('', 'Questions? Just reply to this email.', '', SIGN_OFF, 'californiaartdelivery.com');
  return { subject: r.subj, body: lines.join('\n') };
}
function paymentLinkHtml(o) {
  const r = paymentLinkParts(o);
  const btn = `<p style="margin:6px 0 8px"><a href="${payUrl(o)}" style="display:inline-block;background:#0f1b2d;color:#fff;text-decoration:none;font-weight:600;padding:14px 22px;border-radius:12px">Pay ${usd((o.quote || {}).dueNow || (o.quote || {}).total)}</a></p><p style="margin:0 0 16px;font-size:13px;color:#6b7280">Or open this link: ${esc(payUrl(o))}</p>`;
  const body = P(esc(r.greet)) + P(esc(r.intro), 14) + btn
    + P(`<b>Order ${esc(o.id)}</b><br>${esc((o.serviceLabel || '') + require('./dedicated-fee').label(o))}`, 14)
    + stopsHtml(o) + piecesPriceHtml(o)
    + P('Questions? Just reply to this email.', 14) + P(esc(SIGN_OFF), 0);
  return { subject: r.subj, html: shell('Pay to lock in your delivery.', body, true) };
}
// "Request received" for orders our team prices (rush, dedicated, custom, review): warm, first name, itemized.
function requestParts(o, forPayer, payerName) {
  const nm = first(forPayer ? payerName : (o.contact || {}).name);
  const hasName = nm && nm !== 'there';
  return {
    greet: hasName ? `Hi ${nm},` : 'Hello,',
    subj: `We received your request${!forPayer && hasName ? ', ' + nm : ''} (${o.id})`,
    intro: forPayer ? `${(o.contact || {}).name || 'Your client'} sent a request to California Art Delivery and listed you as the payer.` : 'Thank you for reaching out to California Art Delivery. We have your request, and our team is on it.',
  };
}
function requestBits(o) {
  const sc = o.schedule || {};
  const day = (iso) => (iso ? longDay(iso) : 'to be arranged');
  const out = [];
  if (o.customDate) out.push(['', `Custom date request. Dates that would work: ${o.customDate.note || ''}`, 'We’ll confirm the date with you before anything is charged.']);
  if (sc.date) { const w = windowText(sc.timePref); out.push(['', `${sc.deliveryDate ? 'Pickup' : 'Date'} requested: ${day(sc.date)}${w ? ' · ' + w : ''}`]); }
  if (sc.deliveryDate) { const w = windowText(sc.deliveryTimePref); out.push([`Delivery requested: ${day(sc.deliveryDate)}${w ? ' · ' + w : ''}`]); }
  return out.flat();
}
function requestText(o, forPayer, payerName) {
  const r = requestParts(o, forPayer, payerName);
  const lines = [r.greet, '', r.intro, '', `Request ${o.id}`, (o.serviceLabel || '') + require('./dedicated-fee').label(o), ...requestBits(o)];
  lines.push(...itemizedText(o));
  lines.push('', `We’ll email your price and a payment link ${businessDays.quoteReplyBy().text}. Nothing is charged until you authorize payment.`, '', 'Questions? Just reply to this email.', '', SIGN_OFF, 'californiaartdelivery.com');
  return { subject: r.subj, body: lines.join('\n') };
}
function requestHtml(o, forPayer, payerName) {
  const r = requestParts(o, forPayer, payerName);
  const bits = requestBits(o).filter(Boolean);
  const body = P(esc(r.greet)) + P(esc(r.intro), 18)
    + P(`<b>Request ${esc(o.id)}</b><br>${esc((o.serviceLabel || '') + require('./dedicated-fee').label(o))}`, 14)
    + (bits.length ? P(bits.map(esc).join('<br>'), 14) : '') + piecesPriceHtml(o)
    + P(esc(`We’ll email your price and a payment link ${businessDays.quoteReplyBy().text}. Nothing is charged until you authorize payment.`), 14)
    + P('Questions? Just reply to this email.', 14) + P(esc(SIGN_OFF), 0);
  return { subject: r.subj, html: shell('Request received.', body, true) };
}

module.exports = { send, TEMPLATES, payUrl, paymentLinkText, paymentLinkHtml, confirmationText, confirmationHtml, requestText, requestHtml, zelleLines, itemizedText, windowText, stopsOf, stopText, TEST_PAY, TEST_NOTICE, NEEDS_VERIFY, isTestPay, isUnverifiedPay };
