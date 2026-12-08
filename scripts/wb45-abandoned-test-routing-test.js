/**
 * WB-45 (Dec 7 2026): abandoned-cart / quote-request captures that carry test markers (QA TEST name, example.com email, 555 phone,
 * job.test) go to the "ABANDONED CARTS (Schedule Format)" tab in the TEST copy, never to the live file. Real drafts still go to the
 * live file. Runs apps-script/Code.gs unchanged in the mock bridge, with a second in-memory spreadsheet as the TEST copy.
 */
const { startBridge } = require('./mock-bridge');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const TAB = 'ABANDONED CARTS (Schedule Format)';
const LIVE = 'live-id', TEST = 'test-copy-id';
const mkTab = (book) => {
  const sh = book._mk(TAB, [], 60, 37);
  const h1 = Array(37).fill(''); h1[1] = TAB;
  const h2 = Array(37).fill(''); h2[0] = 'Job Completion'; h2[9] = 'Update Notes'; h2[36] = 'Checkout Journey';
  sh.getRange(1, 1, 1, 37).setValues([h1]); sh.getRange(2, 1, 1, 37).setValues([h2]);
  return sh;
};
const row = (type, id, name, email, phone, test) => {
  const r = Array(37).fill(''); r[0] = false; r[5] = type;
  r[9] = `ABANDONED CART · Site: CAD${test ? ' (TEST)' : ''} · Draft ID ${id}${email ? ' · Email: ' + email : ''}`;
  r[15] = name || ''; r[16] = phone || ''; r[36] = `Site: CAD${test ? ' (TEST)' : ''} · Draft ID ${id}`;
  return r;
};
const ids = (sh) => { const out = []; for (let r = 3; r <= sh.getMaxRows(); r++) { const m = String(sh.getRange(r, 10).getValues()[0][0]).match(/Draft ID (\w+)/); if (m) out.push(m[1]); } return out; };
(async () => {
  const bridge = await startBridge({ seed: [[]] });
  bridge.props.ABANDONED_SPREADSHEET_ID = LIVE;
  bridge.props.TARGET_SPREADSHEET_ID = TEST;
  const liveBook = bridge.addBook(LIVE, [[]]); const live = mkTab(liveBook);
  const testBook = bridge.addBook(TEST, [[]]);
  const post = async (b) => { const r = await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ secret: bridge.secret, ...b }) }); return r.json(); };

  // 1. real draft
  let j = await post({ action: 'abandonedSchedule', jobs: [{ id: 'real1', lastAt: '2026-12-07T10:00:00Z', rows: [row('PU', 'real1', 'Jane Doe', 'jane@gmail.com', '(310) 442-7788'), row('DEL', 'real1', 'Jane Doe')] }] });
  ok(j.ok === true && ids(live).includes('real1'), 'real draft is written to the live tab');

  // 2. QA draft, markers only in the row content (no job.test): name QA TEST, example.com, 555 phone. TEST copy has no tab yet -> created.
  j = await post({ action: 'abandonedSchedule', jobs: [{ id: 'qa1', lastAt: '2026-12-07T11:00:00Z', rows: [row('PU', 'qa1', 'QA TEST', 'qa-test@example.com', '(555) 555-5555', true), row('DEL', 'qa1', 'QA TEST', '', '', true)] }] });
  const test = testBook.getSheetByName(TAB);
  ok(j.ok === true, 'QA draft accepted: ' + JSON.stringify(j).slice(0, 160));
  ok(!!test && ids(test).includes('qa1'), 'QA draft (markers in content) is on the TEST copy tab');
  ok(!ids(live).includes('qa1'), 'QA draft is NOT on the live tab');
  ok(test && String(test.getRange(2, 37).getValues()[0][0]) === 'Checkout Journey', 'new TEST copy tab got the live tab header rows');

  // 3. job.test flag from the server, no markers in content
  j = await post({ action: 'abandonedSchedule', jobs: [{ id: 'qa2', lastAt: '2026-12-07T12:00:00Z', test: true, rows: [row('PU', 'qa2', 'Someone', '', '')] }] });
  ok(j.ok === true && ids(test).includes('qa2') && !ids(live).includes('qa2'), 'job.test=true goes to the TEST copy only');

  // 4. mixed request
  j = await post({ action: 'abandonedSchedule', jobs: [
    { id: 'real2', lastAt: '2026-12-07T13:00:00Z', rows: [row('PU', 'real2', 'Bob Real', 'bob@gmail.com', '(310) 555-0000'.replace('555-0000', '442-9911'))] },
    { id: 'qa3', lastAt: '2026-12-07T13:01:00Z', rows: [row('PU', 'qa3', 'Test Person', '', '')] },
  ] });
  ok(j.ok === true && ids(live).includes('real2') && !ids(live).includes('qa3') && ids(test).includes('qa3') && !ids(test).includes('real2'), 'mixed request: real -> live, test name -> TEST copy');

  // 5. TEST copy not configured: refuse the test job, never fall back to live
  bridge.props.TARGET_SPREADSHEET_ID = '';
  j = await post({ action: 'abandonedSchedule', jobs: [{ id: 'qa4', lastAt: '2026-12-07T14:00:00Z', test: true, rows: [row('PU', 'qa4', 'QA TEST', '', '')] }] });
  ok(j.ok === false && /TEST copy not configured/.test(j.error || '') && !ids(live).includes('qa4'), 'no TEST copy configured: test job refused, live untouched');
  bridge.props.TARGET_SPREADSHEET_ID = TEST;

  // 6. old ABANDONED CART tab (OLD_ABANDONED_TAB path)
  const cols = ['Name', 'Phone', 'Email', 'Flow', 'Draft ID'];
  const oldLive = liveBook._mk('ABANDONED CART', [cols], 40, 5);
  j = await post({ action: 'abandoned', columns: cols, rows: [['Jane Doe', '(310) 442-7788', 'jane@gmail.com', 'CAD', 'o1'], ['QA TEST', '(555) 555-5555', 'qa-test@example.com', 'CAD (TEST)', 'o2']] });
  const col = (sh, c) => { const out = []; for (let r = 2; r <= sh.getMaxRows(); r++) out.push(String(sh.getRange(r, c).getValues()[0][0])); return out; };
  const oldTest = testBook.getSheetByName('ABANDONED CART');
  ok(j.ok === true && col(oldLive, 5).includes('o1') && !col(oldLive, 5).includes('o2'), 'old tab: real row live, test row not live ' + JSON.stringify(j).slice(0, 120));
  ok(!!oldTest && col(oldTest, 5).includes('o2'), 'old tab: test row on the TEST copy');

  await bridge.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
