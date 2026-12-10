// CHECK PIECE COUNT wording on the SCHEDULE row and the team digest (Dec 9 2026 fixes). Node only; no server, no sheet.
const sched = require('../lib/schedule'); const sync = require('../lib/sheets-sync');
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? '  ✓' : '  ✗ FAIL:', m); };
const order = (text, extra = {}) => ({ id: 'T-1', createdAt: new Date().toISOString(), service: 'pickup_delivery', status: 'confirmed', items: [{ type: 'painting', description: 'x', value: 100, w: 10, h: 10 }], contact: { name: 'A', email: 'a@b.co', phone: '4155550123' },
  schedule: { date: '2027-01-05', deliveryDate: '2027-01-05' }, dropoff: { street: '1 A St', city: 'San Jose', zip: '95112', state: 'CA' }, pickup: { street: '1 A St', city: 'San Jose', zip: '95112', state: 'CA' }, payment: {}, quote: { lines: [], total: 100 }, ...(text ? { multiItemCheck: { dismissed: true, text } } : {}), ...extra });
const flag = (o) => (JSON.stringify(sched.rowsForOrder(o)).match(/CHECK PIECE COUNT: ([^"\\]*)/) || [])[1];
const T1 = "Piece 1: customer kept as 1 piece; description suggests 15: '15 oil paintings'";
const T2 = "Piece 1: customer asked for 100 pieces, only 60 added (order limit 60); description suggests 100: '100 paintings'";
ok(flag(order(T1)) === T1, 'kept-as-one text reaches the SCHEDULE row notes unchanged');
ok(flag(order(T2)) === T2, 'over-the-cap text reaches the SCHEDULE row notes unchanged');
ok(flag(order('')) === undefined, 'no flag when the order has none');
ok(flag(order('x'.repeat(900))).length === 600, 'an unstructured (old browser) text is cut at 600 characters');
let d = ''; try { d = sync.orderDigest(order(T1)); } catch (e) { d = 'ERR ' + e.message; }
ok(d.includes('CHECK PIECE COUNT: ' + T1), 'team digest carries the same line' + (d.startsWith('ERR') ? ' (' + d + ')' : ''));
ok(!/confirmed one piece/.test(JSON.stringify(sched.rowsForOrder(order(T1)))), 'old "but confirmed one piece" wording is gone');
// round 2: the line is built from structured counts, so a long description never drops a count or a later piece
const M = require('../public/multi-item.js');
const long = 'y'.repeat(300);
const checks = [{ piece: 1, pieces: 1, choice: 'ignored', n: 15, desc: long }, { piece: 2, pieces: 60, choice: 'split', over: 250, included: 60, cap: 60, n: 250, desc: long }, { piece: 62, pieces: 1, choice: 'one', n: 3, desc: long }];
const text = M.flagLine(checks); const o3 = order(text, { checks });
const f3 = flag(o3);
ok(f3 === text && /NOT ANSWERED: Piece 1/.test(f3) && /OVER LIMIT: Piece 2-61 customer asked for 250, order has 60 \(limit 60\); 190 not included/.test(f3) && /KEPT AS ONE: Piece 62/.test(f3), 'long descriptions: all three entries and the 250 survive on the SCHEDULE row: ' + f3);
ok(sync.orderDigest(o3).includes('CHECK PIECE COUNT: ' + text), 'team digest carries the structured line too');
console.log(bad ? `${bad} wrong` : 'all flag wording checks passed'); process.exit(bad ? 1 : 0);
