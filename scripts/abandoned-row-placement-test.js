/**
 * WB-42: the ABANDONED CART tab has an unticked checkbox in column A on every row down to the bottom of the grid, so
 * getLastRow() is ~998. A NEW abandoned cart must still go into the first row under the header whose key data columns
 * (Name, Phone, Email, Started) are blank; a draft already on the tab (even a stray one far down) is updated in place.
 * Runs apps-script/Code.gs unchanged in the mock bridge. Never contacts Google.
 */
const { startBridge } = require('./mock-bridge');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const HEAD = [false, 'Name', 'Phone', 'Email', 'Address city', 'Step reached', 'Pieces', 'Started', 'Last activity', 'Source', 'Follow-up status', 'Outcome', 'Flow', 'Draft ID'];
const COLS = HEAD.slice(1);
const cart = (name, id) => [name, '(415) 555-0100', name.replace(/\W/g, '').toLowerCase() + '@example.com', 'SF to LA', 'When', '1 piece', 'Dec 7, 2026, 6:00 PM PT', 'Dec 7, 2026, 6:00 PM PT', 'direct', '', 'Abandoned (no order yet)', 'CAD (TEST)', id];
(async () => {
  const bridge = await startBridge({ seed: [[]] });
  const post = async (b) => { const r = await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ secret: bridge.secret, ...b }) }); return r.json(); };
  // Build the tab like the real one: header, 9 carts in rows 2-10, checkboxes FALSE in A on all 998 rows,
  // a team-only note in "Follow-up status" on row 12, and a stray cart at row 996.
  const sh = bridge.book._mk('ABANDONED CART', [], 998, 27);
  bridge.book._mk('SCHEDULE 2027');
  sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]);
  for (let r = 1; r <= 998; r++) sh.getRange(r, 1).setValue(false);
  for (let i = 0; i < 9; i++) sh.getRange(2 + i, 2, 1, COLS.length).setValues([cart('Cart ' + (i + 1), 'draft' + (i + 1))]);
  sh.getRange(12, 11).setValue('called, no answer'); // team's Follow-up status only
  sh.getRange(996, 2, 1, COLS.length).setValues([cart('TEAM TEST quote capture', 'dteamtest337097quote')]);
  ok(sh.getLastRow() === 998, 'getLastRow() sees the checkbox rows (got ' + sh.getLastRow() + ')');

  let j = await post({ action: 'abandoned', columns: COLS, rows: [cart('New One', 'newA'), cart('New Two', 'newB')] });
  ok(j.ok === true, 'bridge ok: ' + JSON.stringify(j).slice(0, 200));
  const w = Object.fromEntries((j.written || []).map((x) => [x.id, x]));
  ok(w.newA && w.newA.row === 11 && w.newA.isNew, 'first new cart goes to row 11 (got ' + (w.newA && w.newA.row) + ')');
  ok(w.newB && w.newB.row === 12 && w.newB.isNew, 'second new cart in the same request goes to row 12 (got ' + (w.newB && w.newB.row) + ')');
  ok(sh.getRange(12, 11).getValues()[0][0] === 'called, no answer', 'team Follow-up status on row 12 kept');
  ok(sh.getRange(11, 2).getValues()[0][0] === 'New One', 'row 11 Name written');

  j = await post({ action: 'abandoned', columns: COLS, rows: [cart('TEAM TEST quote capture updated', 'dteamtest337097quote')] });
  const u = (j.written || [])[0] || {};
  ok(u.row === 996 && u.isNew === false, 'stray draft at row 996 is updated in place, not duplicated (got row ' + u.row + ')');
  ok(sh.getRange(996, 2).getValues()[0][0] === 'TEAM TEST quote capture updated', 'row 996 updated');
  let count = 0; for (let r = 2; r <= 998; r++) if (sh.getRange(r, 14).getValues()[0][0] === 'dteamtest337097quote') count++;
  ok(count === 1, 'stray draft appears once (got ' + count + ')');

  j = await post({ action: 'abandoned', columns: COLS, rows: [cart('Cart 3 updated', 'draft3')] });
  ok((j.written || [])[0] && j.written[0].row === 4 && j.written[0].isNew === false, 'existing draft in row 4 updated in place');

  j = await post({ action: 'abandoned', columns: COLS, rows: [cart('New Three', 'newC')] });
  ok((j.written || [])[0] && j.written[0].row === 13, 'next new cart goes to row 13 (got ' + ((j.written || [])[0] || {}).row + ')');
  ok(sh.getRange(997, 2).getValues()[0][0] === '' && sh.getRange(998, 2).getValues()[0][0] === '', 'nothing written at the bottom of the grid');

  await bridge.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
