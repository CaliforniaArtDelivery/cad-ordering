// TEAM LIVE $1 TEST (Chad t2466u, Dec 3 2026): the team code makes a priced order a real $1 Stripe charge,
// and that order is routed to the TEST copy of the schedule (never the real SCHEDULE). Other codes are unchanged.
const assert = require('assert');
const P = require('../lib/pricing');
const S = require('../lib/schedule');
const D = require('../lib/discounts');
const G = require('../lib/golive-guards');
const CODE = 'CADTEAM-K7Q4X9';
const item = (v = 100) => ({ qty: 1, type: 'painting', framed: 'no', w: 20, h: 20, value: v, description: 'p' });
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ok  : ' + m); };

const base = P.quote({ service: 'install_only', items: [item()] });
ok(base.total === 101 && base.dueNow === 101, 'no code: install only small painting is $100 plus $1 protection');
const t = P.quote({ service: 'install_only', items: [item()], discountCode: CODE });
ok(t.total === 1 && t.dueNow === 1 && t.paymentPlan === 'full', 'team code: total and due now are $1 (not rounded to $0)');
ok(t.lines.reduce((s, l) => s + l.amount, 0) === 1, 'team code: price lines add up to $1');
ok(t.discount && t.discount.applied && t.discount.teamLive && t.discount.regularPrice === 86, 'team code: discount record keeps the $86 regular price');
const pd = P.quote({ service: 'pickup_delivery', items: [item(1000)], discountCode: CODE.toLowerCase() });
ok(pd.dueNow === 1, 'team code (lowercase): pickup + delivery pays $1');
const jt = P.quote({ service: 'install_only', items: [item()], discountCode: 'JT' });
ok(jt.dueNow === 66, 'JT code: 25% off $86 regular total is $66');
const rush = P.quote({ service: 'install_only', items: [item()], discountCode: CODE, rush: true });
ok(rush.paymentPlan === 'quote' && rush.dueNow === 0, 'rush (quote request): team code does not open a $1 payment');
ok(D.isTeamLive(CODE) && !D.isTeamLive('JT') && !D.isTeamLive(''), 'isTeamLive only for the team code');
ok(S.isTestOrder({ discountCode: CODE, contact: { name: 'Kaila' } }) === true, 'order with team code goes to the TEST copy');
ok(S.isTestOrder({ discountCode: 'JT', contact: { name: 'Kaila' } }) === false, 'order with JT is not a test order');
ok(G.liveTestCheckout({ discountCode: CODE }, true) === false, 'team code does NOT switch to the no-charge test checkout: Stripe is used');
const rows = JSON.stringify(S.legsForOrder({ id: 'X', service: 'install_only', items: [item()], discountCode: CODE, contact: { name: 'Kaila' }, schedule: {}, quote: t, payment: { method: 'stripe_card', status: 'paid', amount: 1 } }));
ok(/TEAM LIVE TEST \(\$1\): real \$1 card charge/.test(rows), 'schedule row notes carry the TEAM LIVE TEST ($1) flag');
console.log(`${n} passed, 0 failed`);
