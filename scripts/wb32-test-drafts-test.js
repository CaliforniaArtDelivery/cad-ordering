/**
 * WB-32 (Dec 7 2026): test drafts are never pushed to the ABANDONED CARTS tab (lib/drafts.js skipPush).
 * The QA draft "QA TEST Web Bot" / qa-test@example.com / (415) 555-0100 was tagged "(TEST)" but still pushed.
 * Offline: the sheet bridge is stubbed, nothing leaves the box.   node scripts/wb32-test-drafts-test.js
 */
process.env.NODE_ENV = 'test';
process.env.STORAGE_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'wb32-drafts-'));
process.env.ABANDON_MS = '1000';
const fails = []; const ok = (c, m, extra) => { if (!c) fails.push(m); console.log(c ? '  ok  :' : '  FAIL:', m, !c && extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); };
const SS = require('../lib/sheets-sync');
const sent = [];
SS.configured = () => true;
SS.call = async (b) => { sent.push(b); return { ok: true, written: (b.jobs || []).map((j) => ({ id: j.id, rows: [1] })) }; };
SS.alert = async () => ({});
const D = require('../lib/drafts');
const old = new Date(Date.now() - 10 * 60e3).toISOString();
const sentIds = () => sent.flatMap((b) => (b.jobs || []).map((j) => j.id));
(async () => {
  D._reset({});
  const put = (id, x) => { D.upsert({ id, flow: 'cad', city: 'San Francisco to Los Angeles', step: 'Review & pay', ...x }, 'cad'); };
  put('drealclient001', { name: 'Real Client', email: 'client@somewhere.com', phone: '(415) 222-3344' });
  put('dqatestbot0001', { name: 'QA TEST Web Bot', email: 'qa-test@example.com', phone: '(415) 555-0100', notes: 'QA TEST - do not process' });
  put('dqanameonly001', { name: 'QA-Test Runner', email: 'runner@somewhere.com', phone: '(415) 222-3355' });
  put('dtestphone0001', { name: 'Sam Sample', email: 'sam@somewhere.com', phone: '(916) 555-0199' });
  put('dtestemail0001', { name: 'Pat Example', email: 'pat@example.com', phone: '(916) 222-3344' });
  // All idle long enough to count as abandoned.
  const all = D._get ? null : null;
  const fs = require('fs'); const file = D.FILE; const store = JSON.parse(fs.readFileSync(file, 'utf8'));
  Object.values(store).forEach((d) => { d.lastAt = old; }); fs.writeFileSync(file, JSON.stringify(store));
  delete require.cache[require.resolve('../lib/drafts')];
  const D2 = require('../lib/drafts');

  console.log('\n[A] detection');
  ok(D2.skipPush(D2._get('dqatestbot0001')), 'QA TEST Web Bot (example.com + 555) is skipped');
  ok(D2.skipPush(D2._get('dqanameonly001')), '"QA-Test" in the name alone is skipped');
  ok(D2.skipPush(D2._get('dtestphone0001')) && D2.skipPush(D2._get('dtestemail0001')), '555 phone / example.com email drafts (the "(TEST)" tag detection) are skipped');
  ok(!D2.skipPush(D2._get('drealclient001')), 'a real client draft is not skipped');

  console.log('\n[B] scheduled push (schedule-format tab)');
  sent.length = 0;
  await D2.pushSchedule();
  ok(JSON.stringify(sentIds()) === JSON.stringify(['drealclient001']), 'only the real client draft is pushed', sentIds());

  console.log('\n[C] explicit ids (admin push) and old-tab push');
  sent.length = 0;
  await D2.pushSchedule({ ids: ['dqatestbot0001', 'dqanameonly001', 'dtestphone0001', 'drealclient001'] });
  ok(sentIds().every((id) => id === 'drealclient001'), 'explicit ids: test drafts still skipped', sentIds());
  sent.length = 0; process.env.OLD_ABANDONED_TAB = '1';
  await D2.push({ ids: ['dqatestbot0001', 'drealclient001'] });
  delete process.env.OLD_ABANDONED_TAB;
  const oldIds = sent.flatMap((b) => (b.rows || []).map((r) => r[r.length - 5])).concat(sentIds());
  ok(!oldIds.some((x) => /qa|test/i.test(String(x))), 'old ABANDONED CART tab push: no test draft', sent.map((b) => b.action));

  console.log(fails.length ? `\n${fails.length} FAILED` : '\nall WB-32 test-draft checks passed');
  process.exit(fails.length ? 1 : 0);
})();
