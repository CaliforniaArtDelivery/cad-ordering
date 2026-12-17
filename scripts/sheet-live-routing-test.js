/**
 * Sheet destination is decoupled from payment mode (Chad t2160u / t2162u).
 * Real orders (paid or quote request) must not be tagged TEST and must request live:true.
 * Mock / QA-marked orders stay on the test sheet. TEST_MODE=1 alone is not a test flag.
 *   node scripts/sheet-live-routing-test.js
 */
process.env.TEST_MODE = process.env.TEST_MODE || '1';
delete process.env.LIVE_PAYMENTS;
delete process.env.TEST_ONLY_MOCK_AS_LIVE;
delete process.env.STRIPE_SECRET_KEY;
const { isTestOrder } = require('../lib/schedule');
const sync = require('../lib/sheets-sync');

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  ok  :', m); }
  else { fail++; console.log('  FAIL:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); }
};

const contact = (name, email, phone) => ({ name, email, phone, clientType: 'Collector' });
const order = (extra = {}) => ({
  id: 'CAD-TEST',
  service: 'pickup_delivery',
  contact: contact('Jane Client', 'jane@charter.net', '619-990-4587'),
  pickup: { street: 'Ocean and Mission', city: 'Carmel', state: 'CA', zip: '93921', contactName: 'Jane Client', contactPhone: '619-990-4587' },
  dropoff: { street: '2449 Winding Brook Road', city: 'Paso Robles', state: 'CA', zip: '93446', contactName: 'Jane Client', contactPhone: '619-990-4587' },
  items: [{ type: 'furniture', description: 'recliner', w: 41, h: 39, d: 43, weight: 155, value: 1000 }],
  schedule: { date: '', deliveryDate: '' },
  notes: '',
  ...extra,
});

console.log('\n[isTestOrder: TEST_MODE=1 is not enough]');
ok(process.env.TEST_MODE === '1', 'TEST_MODE is on for this suite (mirrors the public site)');
ok(isTestOrder(order()) === false, 'a real quote request is not a test order');
ok(isTestOrder(order({ contact: contact('John Whitcomb', 'jn-whitcomb@charter.net', '619-990-4587') })) === false, 'CAD-26X5E4 shape is not a test order');
ok(isTestOrder(order({ contact: contact('Lisa Yulish', 'lisajones5@me.com', '8185221960') })) === false, 'CAD-0XAAEY shape is not a test order');
ok(isTestOrder(order({ payment: { method: 'zelle', status: 'zelle_requested' } })) === false, 'a real Zelle request is not a test order');

console.log('\n[isTestOrder: mock and QA stay on the test sheet]');
// Chad, Nov 29 2026: a real client who used the test checkout (LIVE_PAYMENTS off) is a real job: real SCHEDULE, NOT COLLECTED.
ok(isTestOrder(order({ payment: { method: 'mock_card', ref: 'mock_card_ab' } })) === false, 'real client + test checkout (mock_card) goes to the real SCHEDULE');
ok(isTestOrder(order({ payment: { method: 'card', ref: 'mock_ach_ff' } })) === false, 'real client + mock_ payment ref goes to the real SCHEDULE');
ok(isTestOrder(order({ contact: contact('QA', 'qa-x@example.com', '415-555-0199'), payment: { method: 'mock_card', ref: 'mock_card_ab' } })) === true, 'QA-marked + test checkout stays on the test copy');
{
  const SCH = require('../lib/schedule');
  const mo = order({ id: 'CAD-MOCKREAL', status: 'confirmed', schedule: { date: '2027-01-07', deliveryDate: '2027-01-07' }, quote: { total: 300, dueNow: 300, paymentPlan: 'full' }, payment: { method: 'mock_card', status: 'paid', amount: 300, ref: 'mock_ab12', last4: '4242' } });
  const legs = SCH.legsForOrder(mo).map((l) => l.row), payLeg = legs.find((r) => r['Payment Status'] && r['Payment Status'] !== '...');
  ok(payLeg && payLeg['Payment Status'] === 'AMT DUE' && payLeg['Amount Paid'] === '' && Number(payLeg['Amount Due']) === 300 && /NOT COLLECTED/.test(payLeg['Payment Notes']), 'test-checkout row: AMT DUE $300, no Amount Paid, NOT COLLECTED', payLeg);
  ok(legs.every((r) => /PAYMENT NOT COLLECTED/.test(r['Update Notes'])), 'every leg says PAYMENT NOT COLLECTED');
  ok(sync.payloadFor(mo, 'confirmed').test === false, 'payload test:false -> the bridge gets live:true');
}
ok(isTestOrder(order({ contact: contact('QA', 'qa-sheet-routing@example.com', '415-555-0199') })) === true, 'example.com + 555 phone is a test order');
ok(isTestOrder(order({ contact: contact('Dot QA', 'dot-qa@example.com', '4155550199') })) === true, 'dot-qa@example.com is a test order');
ok(isTestOrder(order({ contact: contact('John Smith', 'logistics@californiaartdelivery.co', '3333333333') })) === true, 'QA typo-domain email is a test order');
ok(isTestOrder(order({ notes: 'QA verification — not a real job.' })) === true, 'notes saying not a real job is a test order');
// Test-capture fix (Chad t550u, Dec 10 2026; CAD-HEIGZL): only the paying customer's own name / email / phone / notes mark an order as a test.
// A partner record, a pickup contact or a recipient with a test-looking value never moves a real client's job to the TEST copy.
ok(isTestOrder(order({ partnerInfo: { email: 'qa-e2e-palomas@example.com', payer: 'client' }, partnerOrder: true })) === false, "Paloma's partner-record email alone is not a test marker (not the payer's)");
ok(isTestOrder(order({ partnerOrder: true, contact: contact('Pat Client', 'qa-e2e-palomas@example.com', '831-624-1111') })) === true, "Paloma's QA client email (the payer's own) is a test order");
ok(isTestOrder(order({ partnerOrder: true, contact: contact('Pat Client', 'pat@carmel.example.com', '831-555-0123') })) === true, "Paloma's flow with a QA client email is a test order");

console.log('\n[isTestOrder: name "test" / QA phone and email]');
ok(isTestOrder(order({ contact: contact('Kaila Test', 'kaila.realclient@gmail.com', '415-333-2211') })) === true, '"Kaila Test" is a test order');
ok(isTestOrder(order({ contact: contact('Test', 'someone@gmail.com', '415-333-2211') })) === true, '"Test" is a test order');
ok(isTestOrder(order({ contact: contact('Testa', 'testa@gmail.com', '415-333-2211') })) === false, '"Testa" is not a test order');
ok(isTestOrder(order({ pickup: { street: 'Ocean and Mission', city: 'Carmel', state: 'CA', zip: '93921', contactName: 'Kaila Test', contactPhone: '415-333-2211' } })) === false, 'pickup contact name "Kaila Test" is NOT a test order (not the payer)');
ok(isTestOrder(order({ dropoff: { street: '2449 Winding Brook Road', city: 'Paso Robles', state: 'CA', zip: '93446', contactName: 'Test', contactPhone: '415-333-2211' } })) === false, 'delivery contact name "Test" is NOT a test order (recipient, not the payer)');
ok(isTestOrder(order({ pickup: { street: 'Ocean and Mission', city: 'Carmel', state: 'CA', zip: '93921', contactName: 'Testa', contactPhone: '415-333-2211' } })) === false, 'pickup name "Testa" is not a test order');
ok(isTestOrder(order({ contact: contact('Jane Doe', 'jane.doe@gmail.com', '+639289035891') })) === false, 'a team member\'s own phone is NOT a test marker (posing as a client must reach real Stripe)');
ok(isTestOrder(order({ contact: contact('Jane Doe', 'lhianngonzales@gmail.com', '415-333-2211') })) === false, 'a team member\'s own email is NOT a test marker (posing as a client must reach real Stripe)');

console.log('\n[payload live flag]');
const realP = sync.payloadFor(order({ id: 'CAD-26X5E4' }), 'quote_request');
ok(realP.test === false, 'real quote_request payload has test:false', realP.test);
const qaP = sync.payloadFor(order({ id: 'CAD-QA', contact: contact('QA', 'qa-sheet-routing@example.com', '415-555-0199'), notes: 'not a real job' }), 'quote_request');
ok(qaP.test === true, 'QA quote_request payload has test:true');
const palReal = sync.payloadFor(order({ id: 'CAD-PAL', partnerOrder: true, contact: contact('Pat Client', 'pat@realclient.com', '831-624-1111') }), 'quote_request');
ok(palReal.test === false, "Paloma's real client payload is not a test order");


console.log('\n[reconcileIds: test and mock checkouts are not "paid orders missing from SCHEDULE"]');
{
  const realZelle = order({ id: 'CAD-REALZ', status: 'confirmed', contact: contact('Jane Client', 'jane@charter.net', '619-990-4587'), payment: { method: 'zelle', status: 'zelle_requested', amount: 945 } });
  const kailaTest = order({ id: 'CAD-41BUWU', status: 'confirmed', contact: contact('Kaila Test', 'lhianngonzales@gmail.com', '+639289035891'), payment: { method: 'zelle', status: 'zelle_requested', amount: 945 } });
  const mockReal = order({ id: 'CAD-3LL0V9', status: 'confirmed', contact: contact('Alex Morgan', 'alex@somewhere.com', '3333333333'), payment: { method: 'mock_card', status: 'paid', ref: 'mock_card_ab' } });
  const paidCard = order({ id: 'CAD-PAID', status: 'confirmed', contact: contact('Jane Client', 'jane@charter.net', '619-990-4587'), payment: { method: 'card', status: 'paid', amount: 300 } });
  const pending = order({ id: 'CAD-PEND', status: 'pending_approval', contact: contact('Jane Client', 'jane@charter.net', '619-990-4587') });
  const ids = sync.reconcileIds([realZelle, kailaTest, mockReal, paidCard, pending]);
  ok(!ids.includes('CAD-REALZ') && ids.includes('CAD-PAID'), 'Zelle Payment Requested is not a paid order; a confirmed card payment stays in the list', ids);
  ok(!ids.includes('CAD-41BUWU'), '"Kaila Test" Zelle booking is not reported as missing from the live SCHEDULE', ids);
  ok(!ids.includes('CAD-3LL0V9'), 'a mock-checkout job is not reported as a paid order missing from the live SCHEDULE', ids);
  ok(!ids.includes('CAD-PEND'), 'unconfirmed orders are not reconciled');
}

if (fail) { console.error(`\n${fail} failed, ${pass} passed.`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
