#!/usr/bin/env node
// hangBottomFt must never crash a quote. A submitted height can change the install price.
const { quote, installUpsell } = require('../lib/pricing');
const { normalizeHangBottomFt } = require('../lib/itemtypes');
const { quoteRequestProblem } = require('../lib/quote-validate');
const PAL = require('../lib/palomas');

let fail = 0;
const ok = (c, m, extra) => { if (c) console.log('ok', m); else { fail++; console.error('FAIL:', m, extra != null ? extra : ''); } };

const values = [0, 5, 9, 10, 12, 14, 9.5, '9.5', '10 ft', '10ft', "10'", '', null, -1, 99999, 1e9, 'abc'];
const wheres = ['mantel', 'high', 'stairwell', 'other'];
const services = ['delivery_install', 'install_only'];

ok(normalizeHangBottomFt('10 ft') === 10 && normalizeHangBottomFt('10ft') === 10 && normalizeHangBottomFt("10'") === 10, 'units are ignored and the leading feet are kept');
ok(normalizeHangBottomFt('9.5') === 9.5 && normalizeHangBottomFt(9.5) === 9.5, 'decimal feet are kept');
ok(normalizeHangBottomFt('abc') === '' && normalizeHangBottomFt(-1) === '' && normalizeHangBottomFt(null) === '' && normalizeHangBottomFt('') === '', 'blank, negative, and non-numeric heights are dropped');
ok(normalizeHangBottomFt(1e9) === 1e9 && normalizeHangBottomFt(99999) === 99999, 'very large finite heights stay numeric and do not throw');

const item = (where, ft) => ({ qty: 1, type: 'painting', framed: 'yes', w: 24, h: 36, d: 2, value: 1000, description: 'Canvas', hangHeight: 'higher', hangWhere: where, hangWhereOther: where === 'other' ? 'Above the sofa' : '', hangBottomFt: ft, hardware: 'wire' });

for (const service of services) {
  for (const where of wheres) {
    const blank = quote({ service, items: [item(where, where === 'other' ? '' : 5)] });
    for (const ft of values) {
      let q;
      try { q = quote({ service, items: [item(where, ft)] }); }
      catch (e) { ok(false, `${service} ${where} ${JSON.stringify(ft)} threw`, e.message); continue; }
      const { hangTopFt, hangHeightTier, hangInstallSurcharge } = require('../lib/pricing');
      const top = hangTopFt(item(where, ft));
      const missing = ['mantel', 'high', 'stairwell'].includes(where) && require('../lib/itemtypes').normalizeHangBottomFt(ft) === '';
      const tier = hangHeightTier(top);
      const loc = hangInstallSurcharge(item(where, ft)).fee;
      const same = !missing && (top == null || top <= 10 || !(tier && tier.fee > loc));
      ok(q && (missing ? q.hangHeightMissing : same ? q.total === blank.total : q.total !== blank.total || q.customQuote || q.hangTooHigh), `${service} ${where} ${JSON.stringify(ft)} ${missing ? 'needs a height' : same ? 'keeps the low-height total' : 'uses the height rule'}`, q && q.total);
      const body = { service, items: [item(where, ft)] };
      ok(!quoteRequestProblem(body), `${service} ${where} ${JSON.stringify(ft)} passes quote validation`);
    }
  }
}

const upsellBlank = installUpsell({ service: 'pickup_delivery', items: [item('high', 5)] });
for (const ft of values) {
  let up;
  try { up = installUpsell({ service: 'pickup_delivery', items: [item('high', ft)] }); }
  catch (e) { ok(false, `upsell ${JSON.stringify(ft)} threw`, e.message); continue; }
  const top = require('../lib/pricing').hangTopFt(item('high', ft));
  const missing = require('../lib/itemtypes').normalizeHangBottomFt(ft) === '';
  const same = !missing && (top == null || top <= 10);
  ok(up && (missing ? !up.show : same ? up.amount === upsellBlank.amount : true), `upsell ${JSON.stringify(ft)} ${missing ? 'needs a height' : same ? 'matches the low height' : 'does not throw'}`, up);
}

const palBase = {
  service: 'delivery_install',
  pickup: 'carmel',
  delivery: { name: 'TEST-hang-paloma', phone: '3105550199', email: 'test-hang@example.com', street: '1 Main St', city: 'Carmel', state: 'CA', zip: '93921', wallType: 'drywall' },
  schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' },
};
const palItem = (ft) => ({ name: 'Wall piece', kind: 'Wall Decor', custom: true, qty: 1, w: 24, h: 36, d: 2, value: 1000, hardware: 'wire', hangHeight: 'higher', hangWhere: 'high', hangBottomFt: ft });
let palBlank;
try { palBlank = PAL.partnerQuote({ ...palBase, items: [palItem('')] }); }
catch (e) { ok(false, 'Paloma blank height threw', e.message); }
ok(palBlank && palBlank.special && palBlank.customQuote, 'Paloma high wall with no height is a custom review', palBlank && { total: palBlank.total, special: palBlank.special, note: palBlank.quoteNote });
const palLow = PAL.partnerQuote({ ...palBase, items: [palItem(5)] });
if (palLow && palLow.total > 0) {
  for (const ft of values) {
    let pq;
    try { pq = PAL.partnerQuote({ ...palBase, items: [palItem(ft)] }); }
    catch (e) { ok(false, `Paloma ${JSON.stringify(ft)} threw`, e.message); continue; }
    const missing = require('../lib/itemtypes').normalizeHangBottomFt(ft) === '';
    const top = require('../lib/pricing').hangTopFt({ hangHeight: 'higher', hangBottomFt: ft, h: 36 });
    const tier = require('../lib/pricing').hangHeightTier(top);
    const same = !missing && (top == null || top <= 10 || !(tier && tier.fee > 100));
    ok(pq && (missing ? pq.special : same ? pq.total === palLow.total : pq.special || pq.total !== palLow.total), `Paloma ${JSON.stringify(ft)} ${missing ? 'needs a height' : same ? 'keeps the low-height total' : 'uses the height rule'}`, pq && { total: pq.total, special: pq.special });
  }
}

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all hangBottomFt quote checks passed');
