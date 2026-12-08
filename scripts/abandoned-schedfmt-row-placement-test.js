/**
 * WB-43: "ABANDONED CARTS (Schedule Format)" has an unticked Job Completion checkbox in column A on every row of the grid.
 * A NEW job (1 row or a PU/DEL pair) sent by action abandonedSchedule must go into the first run of truly empty rows from row 3
 * down (every column except A blank), never overwrite a team-written row, and a draft already on the tab is updated in place.
 * Runs apps-script/Code.gs unchanged in the mock bridge. Never contacts Google.
 */
const { startBridge } = require('./mock-bridge');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const TAB = 'ABANDONED CARTS (Schedule Format)';
const row = (type, id, name) => { const r = Array(37).fill(''); r[0] = false; r[5] = type; r[9] = `ABANDONED CART · Site: CAD (TEST) · Draft ID ${id}`; r[15] = name || ''; if (type === 'PU' || type === 'INST ONLY') r[36] = `Site: CAD (TEST) · Draft ID ${id}`; return r; };
(async () => {
  const bridge = await startBridge({ seed: [[]] });
  const post = async (b) => { const r = await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ secret: bridge.secret, ...b }) }); return r.json(); };
  const sh = bridge.book._mk(TAB, [], 1408, 37);
  const h1 = Array(37).fill(''); h1[1] = 'ABANDONED CARTS (Schedule Format)';
  const h2 = Array(37).fill(''); h2[0] = 'Job Completion'; h2[9] = 'Update Notes'; h2[36] = 'Checkout Journey';
  sh.getRange(1, 1, 1, 37).setValues([h1]); sh.getRange(2, 1, 1, 37).setValues([h2]);
  for (let r = 1; r <= 1408; r++) sh.getRange(r, 1).setValue(false);
  // 3 jobs in rows 3-7 (PU/DEL pairs + one INST ONLY), a team-written row at 9 with no Draft ID, a stray job at 996-997.
  [[3, 'PU', 'd1'], [4, 'DEL', 'd1'], [5, 'PU', 'd2'], [6, 'DEL', 'd2'], [7, 'INST ONLY', 'd3']].forEach(([r, t, id]) => sh.getRange(r, 1, 1, 37).setValues([row(t, id, 'Existing')]));
  sh.getRange(9, 10).setValue('team note: call back Monday');
  sh.getRange(996, 1, 1, 37).setValues([row('PU', 'stray1', 'Stray')]);
  sh.getRange(997, 1, 1, 37).setValues([row('DEL', 'stray1', 'Stray')]);
  const J = (r) => String(sh.getRange(r, 10).getValues()[0][0]);

  let j = await post({ action: 'abandonedSchedule', jobs: [
    { id: 'n1', lastAt: '2026-12-07T10:00:00Z', rows: [row('PU', 'n1', 'New One'), row('DEL', 'n1', 'New One')] },
    { id: 'n2', lastAt: '2026-12-07T11:00:00Z', rows: [row('INST ONLY', 'n2', 'New Two')] },
  ] });
  ok(j.ok === true, 'bridge ok: ' + JSON.stringify(j).slice(0, 200));
  const w = Object.fromEntries((j.written || []).map((x) => [x.id, x]));
  ok(w.n1 && w.n1.rows[0] === 10 && w.n1.isNew, 'new PU/DEL pair goes to rows 10-11, after the team row at 9 (got ' + JSON.stringify(w.n1 && w.n1.rows) + ')');
  ok(w.n2 && w.n2.rows[0] === 8, 'second new job (1 row) fills the 1-row gap at row 8, which the pair skipped (got ' + JSON.stringify(w.n2 && w.n2.rows) + ')');
  ok(J(9) === 'team note: call back Monday', 'team-written row 9 not overwritten');
  ok(/Draft ID n1/.test(J(10)) && /Draft ID n1/.test(J(11)) && /Draft ID n2/.test(J(8)), 'new jobs written where reported');
  ok(J(998) === '' && J(999) === '', 'nothing appended below the stray at 996');

  j = await post({ action: 'abandonedSchedule', jobs: [{ id: 'stray1', lastAt: '2026-12-07T12:00:00Z', rows: [row('PU', 'stray1', 'Stray updated'), row('DEL', 'stray1', 'Stray updated')] }] });
  const u = (j.written || [])[0] || {};
  ok(u.rows && u.rows[0] === 996 && u.isNew === false, 'stray draft at 996 updated in place (got ' + JSON.stringify(u.rows) + ')');

  j = await post({ action: 'abandonedSchedule', jobs: [{ id: 'n3', lastAt: '2026-12-07T13:00:00Z', rows: [row('INST ONLY', 'n3', 'New Three')] }] });
  ok((j.written || [])[0] && j.written[0].rows[0] === 12, 'next single-row job goes to row 12, right under the data (got ' + JSON.stringify(((j.written || [])[0] || {}).rows) + ')');

  j = await post({ action: 'abandonedSchedule', jobs: [{ id: 'n4', lastAt: '2026-12-07T14:00:00Z', rows: [row('PU', 'n4', 'New Four'), row('DEL', 'n4', 'New Four')] }] });
  ok((j.written || [])[0] && j.written[0].rows[0] === 13, 'next pair goes to rows 13-14 (got ' + JSON.stringify(((j.written || [])[0] || {}).rows) + ')');
  let cnt = 0; for (let r = 3; r <= 1408; r++) if (/Draft ID stray1\b/.test(J(r))) cnt++;
  ok(cnt === 2, 'stray draft still only its 2 rows (got ' + cnt + ')');

  await bridge.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
