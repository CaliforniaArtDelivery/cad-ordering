/**
 * CAD online-ordering -> SCHEDULE sheet bridge (Google Apps Script, owned by the CAD Google account).
 * v2 "ONE TAB" (Chad, Nov 25 2026): every online order goes onto the ONE schedule tab (TARGET_TAB_NAME), exactly the way a
 * team member adds a job. No ONLINE ORDERS / TEST ORDERS / RAW LOG tabs, no other tabs, no logs.
 *
 * Deploy: open the "CAD online orders bridge" project > replace Code.gs with this file > Save > Run migrateToOneTab once
 * (moves any old ONLINE ORDERS / TEST ORDERS rows onto SCHEDULE 2026 and deletes the three old tabs) >
 * Deploy > Manage deployments > Edit > Version: New version > Deploy (same /exec URL).
 * Script properties: SECRET, TARGET_SPREADSHEET_ID, TARGET_TAB_NAME, ALERT_EMAIL, DAYS_SPREADSHEET_ID (optional), DAYS_TAB_NAME (optional).
 * TARGET_* is where orders are WRITTEN. DAYS_* is the read-only source for route days (defaults to the LIVE schedule
 * 1E4PDjudgBIXnuOtvHO-Ywc4Fp-Gxiy5qr6yGI_4fXhg / SCHEDULE 2026) so the site always mirrors live routes, even in test.
 * TARGET_TAB_NAME is "TEST SCHEDULE 2026" on the test sheet. The live switch is: set TARGET_SPREADSHEET_ID
 * to the live schedule id AND set TARGET_TAB_NAME to "SCHEDULE 2026". Do not switch until Chad says go live.
 * Do not run migrateToOneTab again. Do not change TARGET_* until Chad says go live.
 * If TARGET_TAB_NAME is unset, uses "TEST SCHEDULE 2026" when that tab exists, else "SCHEDULE 2026".
 * v7 (Chad t2122u / t2127u):
 *  - Year tabs: 2026 dates on the "... 2026" tab, 2027 dates on the "... 2027" tab of the same file (TARGET_YEAR_TABS /
 *    LIVE_YEAR_TABS JSON to override). A confirmed row whose year tab does not exist is not written anywhere (error + alert;
 *    the site retries). The days digest reads every year tab that exists.
 *  - Photos: action "photo" saves an upload into "CAD Online Order Photos/<order id> <customer>" in this account's Drive
 *    (private); the pickup row's Update Notes ends with "Photos (N)", linked to that folder. Needs the Drive scope: run
 *    authorizeDrive once from the editor after pasting this file.
 *  - Go-live payments: Render LIVE_PAYMENTS=1 turns on live Stripe. Sheet destination is separate (Chad t2160u):
 *    the site sends live:true for every real order (paid or quote request). LIVE_SPREADSHEET_ID / LIVE_TAB_NAME
 *    (default "SCHEDULE 2026") must already be set. Test / mock / QA-marked orders never go to the live file.
 *
 * Where rows go on SCHEDULE 2026 (the team's own conventions):
 *  - Paid / confirmed order: each leg goes on its date. It fills the first EMPTY pre-made slot row of that date (a row with only
 *    the date and the day's route), keeping the team's date and route text. If the date has no empty slot, a new row is inserted
 *    right under that date's last row (if the date has no rows yet, right after the closest earlier date). TBD dates go to the
 *    PENDING block at the top.
 *  - Quote / review request (not paid): goes in the PENDING block at the top of the tab (rows above the first divider row), marked
 *    the way the team marks tentative jobs: Job Assignments "PENDINGJOB", Update Status "CONTACT THEM!!!", Payment Status
 *    "Pending Job", and Update Notes "ONLINE ORDER <id> \u00B7 PENDING REVIEW ...". When it is approved and paid, those pending rows are
 *    removed and the confirmed rows go on their dates.
 *  - Test (mock-payment) orders: same places, with Update Notes starting "TEST ORDER (not a real job) \u00B7 ".
 *  - The order id lives at the start of Update Notes (column J): "ONLINE ORDER <id> \u00B7 ...". That is how retries, the checker and
 *    the reconcile find an order's rows. Nothing is written anywhere else (small per-order check data sits in Script Properties).
 *
 * Actions: order (write + read-back verify; event "payment" rewrites only the payment columns), days (read-only digest per date,
 * v5 adds each date's stops for route-aware time windows; v6 re-baselines the verifier after a payment update), reconcile, alert, verifyAll() (time trigger).
 */
var TAB_MAIN_DEFAULT = 'SCHEDULE 2026', TAB_TEST_DEFAULT = 'TEST SCHEDULE 2026', TAB_CAL = 'ROUTE CALENDAR';
// ---------- live cutover (Chad t2127u) ----------
// LIVE_SPREADSHEET_ID / LIVE_TAB_NAME (default "SCHEDULE 2026") / LIVE_YEAR_TABS are set ahead of time. Rows go there when
// the site sends live:true (Chad t2160u: every real order, paid or quote request — not only when LIVE_PAYMENTS=1) and the
// order is not a test order. Mock / QA-marked orders keep going to TARGET_* (the test sheet).
var CTX = { live: false };
function liveOn_() { return !!CTX.live && !!String(props_().getProperty('LIVE_SPREADSHEET_ID') || '').trim(); }
function tabName_() {
  if (liveOn_()) return String(props_().getProperty('LIVE_TAB_NAME') || TAB_MAIN_DEFAULT).trim() || TAB_MAIN_DEFAULT;
  var n = String(props_().getProperty('TARGET_TAB_NAME') || '').trim();
  if (n) return n;
  try {
    var ss = ss_();
    if (ss.getSheetByName(TAB_TEST_DEFAULT)) return TAB_TEST_DEFAULT;
  } catch (e) {}
  return TAB_MAIN_DEFAULT;
}
function main_(ss) {
  ss = ss || ss_();
  var name = tabName_();
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('Target tab "' + name + '" is missing on the target spreadsheet.');
  return sh;
}
var LEGACY_TABS = ['ONLINE ORDERS', 'TEST ORDERS', 'ONLINE ORDERS RAW LOG'];
var NCOLS = 35; // A..AI (the SCHEDULE 2026 table)
var NUM_COLS = [31, 33]; // AE Amount Due, AG Amount Paid (1-based)
var COL_DATE = 2, COL_ROUTE = 5, COL_TYPE = 6, COL_ASSIGN = 7, COL_STATUS = 9, COL_NOTES = 10, COL_PAYSTATUS = 32;
var JOB_RE = /^(PU|DEL|INST|DE-INST|MOVING|On-site Move|SHIPPING|PENDING JOB)/i;
// TEST (and live) schedule cells in F (JOB TYPE) and AF (Payment Status) have STRICT one-of-list
// dropdowns. A value not on the list is rejected, and Sheets may leave the rest of that setValues
// range blank — that is what left SHIPPING / "Paid" rows empty from F or AF onward.
var JOB_TYPE_OK = { '...': 1, 'PU': 1, 'EXCHANGE': 1, 'DEL': 1, 'PENDING JOB': 1, 'PU + DEL': 1, 'DEL + INST': 1, 'PU + DEL + INST': 1, 'INST ONLY': 1, 'MOVING JOB': 1, 'Appt CHAD': 1, 'Appt JESUS': 1, 'SUPPLY RUN': 1, 'DRIVING': 1, 'MOVING QUOTE': 1, 'Scheduling note': 1, 'STORAGE ': 1, 'VAN Maintenance': 1, 'Donation Haul Away': 1, 'DUMP RUN': 1, 'Marketing': 1, 'FOR HIRE/Hour': 1, 'FOR HIRE/Day': 1, 'HOLIDAY': 1, 'HOTEL': 1, 'APPT JAMEE': 1, 'DE-INST / PU': 1, 'INST LVL 1': 1, 'INST LVL 2': 1, 'INST LVL 3': 1, 'Site Visit': 1, 'SALES/NETWORKING': 1, 'PU + INST': 1, 'DEL/SWAP': 1, 'On-site Move': 1, 'Appt Sam': 1, 'DE-INST': 1, 'DE-INST / RE-INST': 1 };
var PAY_STATUS_OK = { 'AMT DUE': 1, 'Payment Requested': 1, 'PAID': 1, 'CHECK RECEIVED': 1, 'Pending Job': 1, '...': 1, 'CASH RECEIVED': 1, 'Cancelled Job': 1, 'CASH/CHECK HANDOVER': 1 };
function coerceJobType_(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s || JOB_TYPE_OK[s]) return s;
  if (/^shipping$/i.test(s)) return 'PENDING JOB';
  var keys = Object.keys(JOB_TYPE_OK);
  for (var i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === s.toLowerCase()) return keys[i];
  return s;
}
function coercePayStatus_(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s || PAY_STATUS_OK[s]) return s;
  if (/^paid$/i.test(s)) return 'PAID';
  if (/paid,?\s*balance due/i.test(s)) return 'AMT DUE';
  if (/payment processing/i.test(s)) return 'Payment Requested';
  if (/^invoiced$/i.test(s)) return 'Payment Requested';
  if (/booked,?\s*payment pending/i.test(s)) return 'AMT DUE';
  var keys = Object.keys(PAY_STATUS_OK);
  for (var i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === s.toLowerCase()) return keys[i];
  return s;
}
var OFF_RE = /(\boff day\b|\bday off\b|\bdays off\b|christmas day off|out of office|\bvacation\b|\bholiday\b|\bclosed\b|no schedule|don'?t book)/i;
var NOISE_RE = /send second review/i;
var TEST_TAG = 'TEST ORDER (not a real job) \u00B7 ';
var PEND_TAG = 'PENDING REVIEW: not paid or confirmed yet, CAD to review and contact client \u00B7 ';
// Accept \u00B7 (U+00B7) and \u8DEF (U+8DEF, which the Apps Script editor has sometimes stored in place of \u00B7) plus common bullets.
var TAG_RE = /^(TEST ORDER \(not a real job\) [\u00B7\u8DEF\u2022\u2219] )?ONLINE ORDER (\S+) [\u00B7\u8DEF\u2022\u2219]\s?(PENDING REVIEW)?/;
var STATE_PREFIX = 'O:';

function props_() { return PropertiesService.getScriptProperties(); }
function ss_() { return SpreadsheetApp.openById(liveOn_() ? String(props_().getProperty('LIVE_SPREADSHEET_ID')).trim() : props_().getProperty('TARGET_SPREADSHEET_ID')); }
// Read-only source for the `days` digest (route text, off days, job counts for capacity). Writes never use this.
var LIVE_SCHEDULE_ID = '1E4PDjudgBIXnuOtvHO-Ywc4Fp-Gxiy5qr6yGI_4fXhg';
function daysSs_() {
  var id = String(props_().getProperty('DAYS_SPREADSHEET_ID') || LIVE_SCHEDULE_ID).trim() || LIVE_SCHEDULE_ID;
  return SpreadsheetApp.openById(id);
}
function daysSh_() {
  var ss = daysSs_();
  var name = String(props_().getProperty('DAYS_TAB_NAME') || TAB_MAIN_DEFAULT).trim() || TAB_MAIN_DEFAULT;
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('Days tab "' + name + '" is missing on the days spreadsheet.');
  return sh;
}
// Version stamp (Dec 10 2026): every answer carries codeGsVersion so the site (/api/sync-status, server log) shows which Code.gs is live.
// Bump it on every change to this file.
var CODE_GS_VERSION = '2026-12-24.quote-sheet.1';
function json_(o) { if (o && typeof o === 'object' && !Array.isArray(o)) o.codeGsVersion = CODE_GS_VERSION; return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function authOk_(s) {
  var want = String(props_().getProperty('SECRET') || ''), got = String(s || '');
  if (!want || want.length < 16 || got.length !== want.length) return false;
  var d = 0; for (var i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}
function alertMail_(subject, body, to, html, name) {
  try {
    var key = 'AL:' + String(subject || '').slice(0, 80);
    var last = Number(props_().getProperty(key) || 0);
    if (last && Date.now() - last < 60 * 60 * 1000) { console.error('alert mail rate-limited: ' + subject); return { sent: false, rateLimited: true }; }
    var dest = to || props_().getProperty('ALERT_EMAIL') || 'contact@californiaartdelivery.com';
    if (html) MailApp.sendEmail({ to: dest, subject: subject, body: body, htmlBody: String(html), name: String(name || 'California Art Delivery') });
    else MailApp.sendEmail(dest, subject, body);
    props_().setProperty(key, String(Date.now()));
    return { sent: true };
  } catch (e) { console.error('alert mail failed: ' + e); return { sent: false, error: String(e) }; }
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (!authOk_(p.secret)) return json_({ ok: false, error: 'unauthorized' });
    if (p.action === 'days') return json_(handleDays_());
    return json_({ ok: true, hello: 'CAD schedule bridge (one tab)', version: CODE_GS_VERSION, time: new Date().toISOString() });
  } catch (err) { return json_({ ok: false, error: String(err) }); }
}

// WB-44 (Dec 7 2026, CAD-CHXS4Y): defense in depth. The site decides test/real, and this file re-checks the order itself: a
// payload that is an EXPLICIT staff test (flagged test, qa flag, or o.staffTest set by the site after a valid staff test link;
// guessed markers such as a 555 phone, the word "test" or a typed "TEST ORDER" never count, nor do recipient or pickup contacts) is written to the TEST copy, never the live SCHEDULE,
// even if the server said live:true. Optional script property LIVE_ALLOWED_ORIGIN: when set, live writes also need the same
// origin from the site (b.origin); a script posting from anywhere else with the shared secret only reaches the TEST copy.
function testEmail_(e) {
  var s = String(e == null ? '' : e).trim().toLowerCase(); if (!s) return false;
  return /@example\.(com|org|net)$/.test(s) || /@(californiaartdelivery|calforniaartdelivery)\.co$/.test(s) || s === 'chadsbotchild@mail.grokbot.com' || s === 'name@mail.com' ||
    /^(qa[-.]|smoke[-.]|bugs002\.|dot-qa)/.test(s) || /^(test|testing|tester)([._+\d-]|@)/.test(s);
}
function testPhone_(p) {
  var d = String(p == null ? '' : p).replace(/\D/g, ''); if (d.length < 10) return false; d = d.slice(-10);
  return /555\d{4}$/.test(d) || /^(\d)\1{9}$/.test(d) || d === '1234567890';
}
function testName_(n) { return /\btest\b/i.test(String(n == null ? '' : n)); }
function looksTest_(b) {
  if (!b || (b.action !== 'order' && b.action !== 'photo')) return false;
  if (b.test === true) return true;
  var o = null; try { o = b.raw ? JSON.parse(b.raw) : null; } catch (x) { o = null; }
  if (!o) return false;
  // A mock payment alone is NOT a test marker here: while LIVE_PAYMENTS is off a real client on the test checkout is a real job
  // (Chad, Nov 29 2026; the site sends test:true for mock payments once live payments are on).
  if (o.qa === true || o.qaMarked === true) return true;
  // Test-capture fix (Chad t550u, Dec 10 2026; CAD-HEIGZL; Dot's reviews): guessed markers (a 555 or repeated-digit phone, the word
  // "test", example.com, a team email or a "TEST ORDER" note typed into the form) NEVER move an order to the TEST copy. Only the
  // server-verified staff test link does: the site sets o.staffTest after checking STAFF_TEST_TOKEN (and sends b.test / o.qa).
  return o.staffTest === true;
}

function originOk_(b) {
  var want = String(props_().getProperty('LIVE_ALLOWED_ORIGIN') || '').trim().replace(/\/+$/, '').toLowerCase();
  if (!want) return true;
  return String(b.origin || '').trim().replace(/\/+$/, '').toLowerCase() === want;
}

function doPost(e) {
  var b = {};
  try {
    b = JSON.parse(e.postData.contents);
    if (!authOk_(b.secret)) return json_({ ok: false, error: 'unauthorized' });
    CTX.live = b.live === true && !b.test && !looksTest_(b) && originOk_(b); // WB-44: never the live file for a test or a non-production origin
    if (b.action === 'order') return json_(handleOrder_(b));
    if (b.action === 'photo') return json_(handlePhoto_(b));
    if (b.action === 'abandoned') return json_(handleAbandoned_(b));
    if (b.action === 'abandonedSchedule') return json_(handleAbandonedSchedule_(b));
    if (b.action === 'abandonedScheduleFind') return json_(handleAbandonedScheduleFind_(b));
    if (b.action === 'days') return json_(handleDays_());
    if (b.action === 'seedCalendar') return json_(handleSeed_(b));
    if (b.action === 'reconcile') return json_(handleReconcile_(b));
    if (b.action === 'forgetVerify') return json_({ ok: true, results: forgetVerifyOrders(b.orderIds || b.ids) });
    if (b.action === 'migrate') return json_(migrateToOneTab());
    if (b.action === 'alert') { var ar = alertMail_(String(b.subject || 'CAD sheet alert'), String(b.body || ''), b.to, b.html || '', b.name || ''); return json_({ ok: true, sent: !!(ar && ar.sent), rateLimited: !!(ar && ar.rateLimited), error: (ar && ar.error) || '' }); }
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    alertMail_('ALERT: schedule bridge error' + (b.orderId ? ' for ' + b.orderId : ''), String(err) + '\n' + (err && err.stack || ''));
    return json_({ ok: false, error: String(err) });
  }
}

// ---------- ABANDONED CART (Chad t2277u / t2280u, Nov 30 2026) ----------
// Clients who typed their name plus a phone or email on the ordering page (CAD or Paloma's) and then stopped for 30 minutes (Chad t2307u) without
// ordering. Chad t2280u: one tab named "ABANDONED CART", immediately to the right of "SCHEDULE 2027", in the file that has that
// tab (the real SCHEDULE file, LIVE_SCHEDULE_ID; ABANDONED_SPREADSHEET_ID overrides). This handler only ever touches the
// ABANDONED CART tab: never a SCHEDULE tab, never an order row. One row per draft (Draft ID, last column); a later update
// rewrites the site's columns but NEVER the team's "Follow-up status" column. No email or text goes to anyone for this.
var TAB_ABANDONED = 'ABANDONED CART';
var TAB_ABANDONED_AFTER = 'SCHEDULE 2027';
var ABANDONED_TEAM_COL = 'Follow-up status';
function handleAbandoned_(b) {
  var p = props_();
  var id = String(p.getProperty('ABANDONED_SPREADSHEET_ID') || LIVE_SCHEDULE_ID).trim() || LIVE_SCHEDULE_ID;
  if (/SCHEDULE/i.test(TAB_ABANDONED)) return { ok: false, error: 'refusing to write a SCHEDULE tab' };
  var cols = (b.columns || []).map(String), rows = b.rows || [];
  var idCol = cols.indexOf('Draft ID'), teamCol = cols.indexOf(ABANDONED_TEAM_COL);
  if (idCol < 0 || !cols.length) return { ok: false, error: 'columns must include Draft ID' };
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    // Test rows (test name / email / phone, "(TEST)" flow) go to the same tab in the TEST copy, never to the live file.
    var oldTest = function (row) {
      var c = function (n) { var i = cols.indexOf(n); return i < 0 ? '' : (row || [])[i]; };
      if (testName_(c('Name')) || testEmail_(c('Email')) || testPhone_(c('Phone'))) return true;
      return /\(TEST\)/.test(String(c('Flow') || ''));
    };
    var tRows = rows.filter(oldTest), lRows = rows.filter(function (r) { return !oldTest(r); });
    var written = [], problems = [], testCopy = null;
    if (lRows.length || !tRows.length) {
      var rl = abandonedOldInto_(id, cols, lRows, idCol, teamCol, false);
      if (!rl.ok) return rl;
      written = written.concat(rl.written);
    }
    if (tRows.length) {
      var tid = testCopyForAbandoned_(id);
      if (!tid) problems.push(abandonedTestTabError_(TAB_ABANDONED));
      else {
        var rt = abandonedOldInto_(tid, cols, tRows, idCol, teamCol, true, id);
        if (!rt.ok) problems.push(rt.error); else { written = written.concat(rt.written); testCopy = tid; }
      }
    }
    if (problems.length) return { ok: false, error: problems.join('; '), written: written };
    return { ok: true, tab: TAB_ABANDONED, written: written, testCopy: testCopy || undefined };
  } finally { lock.releaseLock(); }
}
function abandonedOldInto_(id, cols, rows, idCol, teamCol, isTestCopy, liveId) {
  try {
    var ss = SpreadsheetApp.openById(id);
    var sh = isTestCopy ? abandonedTestSheet_(id, liveId, TAB_ABANDONED, 1) : ss.getSheetByName(TAB_ABANDONED);
    if (!sh && isTestCopy) return { ok: false, error: 'no "' + TAB_ABANDONED + '" tab in the TEST copy' };
    if (!sh) {
      var after = ss.getSheetByName(TAB_ABANDONED_AFTER);
      if (!after) return { ok: false, error: 'no "' + TAB_ABANDONED_AFTER + '" tab in this file, so ABANDONED CART was not created' };
      sh = ss.insertSheet(TAB_ABANDONED, after.getIndex()); // getIndex is 1-based: this lands immediately to its right
      sh.getRange(1, 1, 1, cols.length).setValues([cols]);
      sh.setFrozenRows(1);
    }
    var head = sh.getRange(1, 1, 1, Math.max(cols.length, sh.getLastColumn() || 1)).getValues()[0].map(function (h) { return String(h); });
    var map = cols.map(function (c) { var i = head.indexOf(c); return i >= 0 ? i + 1 : 0; });
    if (map[idCol] === 0) return { ok: false, error: 'the ABANDONED CART header has no Draft ID column' };
    // Chad t2486u (Dec 3 2026): quote columns the site sends that the tab does not have yet are APPENDED to the right of the last
    // header. Existing headers are never renamed, moved or removed, and no existing cell is touched.
    var missing = [];
    cols.forEach(function (c, j) { if (!map[j] && c && missing.indexOf(c) < 0) missing.push(c); });
    if (missing.length) {
      var lastHead = 0;
      for (var h = 0; h < head.length; h++) if (String(head[h]).trim() !== '' && head[h] !== 'false' && head[h] !== 'true') lastHead = h + 1;
      var startCol = Math.max(lastHead, sh.getLastColumn() || 0) + 1;
      if (startCol + missing.length - 1 > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), startCol + missing.length - 1 - sh.getMaxColumns());
      sh.getRange(1, startCol, 1, missing.length).setValues([missing]);
      head = sh.getRange(1, 1, 1, Math.max(startCol + missing.length - 1, sh.getLastColumn() || 1)).getValues()[0].map(function (x) { return String(x); });
      map = cols.map(function (c) { var i = head.indexOf(c); return i >= 0 ? i + 1 : 0; });
    }
    // WB-42 (Dec 7 2026): column A of this tab holds a checkbox on every row down to the bottom of the grid (row 998), so
    // getLastRow() returns ~998 and "last + 1" put new carts near row 996. A new cart now goes into the first row under the
    // header whose key data columns (Name, Phone, Email, Started) are blank. Checkboxes, formatting, data validation and the
    // team's "Follow-up status" column do not make a row occupied. De-dupe by Draft ID still scans the whole grid, so a
    // draft already on the tab (even a stray one far down) is updated in place and never duplicated.
    var gridRows = Math.max(sh.getMaxRows(), sh.getLastRow());
    var width = Math.max(head.length, sh.getLastColumn() || 1);
    var grid = gridRows >= 2 ? sh.getRange(1, 1, gridRows, width).getValues() : [[]];
    var ids = {};
    for (var gi = 1; gi < grid.length; gi++) { var dv = grid[gi][map[idCol] - 1]; if (dv !== '' && dv != null) ids[String(dv)] = gi + 1; }
    var keyCols = [];
    ['Name', 'Phone', 'Email', 'Started'].forEach(function (k) { var ki = head.indexOf(k); if (ki >= 0) keyCols.push(ki); });
    if (!keyCols.length) for (var kc = 0; kc < head.length; kc++) { // headers renamed: every text column except the checkbox and the team column
      var hn = String(head[kc]).trim();
      if (hn === '' || hn === 'false' || hn === 'true' || hn === ABANDONED_TEAM_COL) continue;
      keyCols.push(kc);
    }
    var occupied = {}; // rows filled by new carts earlier in this same request
    function rowHasData_(r) {
      if (occupied[r]) return true;
      var v = grid[r - 1] || [];
      for (var q = 0; q < keyCols.length; q++) { var x = v[keyCols[q]]; if (x !== '' && x != null && String(x).trim() !== '') return true; }
      var d2 = v[map[idCol] - 1]; if (d2 !== '' && d2 != null && String(d2).trim() !== '') return true;
      return false;
    }
    function firstEmptyRow_() {
      for (var r = 2; r <= gridRows; r++) if (!rowHasData_(r)) return r;
      return gridRows + 1;
    }
    var written = [];
    rows.forEach(function (row) {
      var did = String(row[idCol] || ''); if (!did) return;
      var r = ids[did], isNew = !r;
      if (isNew) {
        r = firstEmptyRow_();
        if (r > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), r - sh.getMaxRows());
        occupied[r] = true; ids[did] = r;
      }
      var vals = cols.map(function (c, j) { return row[j] == null ? '' : String(row[j]); });
      var ident = map.every(function (m, j) { return m === j + 1; });
      // The team's "Follow-up status" column is never written (a new row leaves it blank).
      var segs = ident ? (teamCol < 0 ? [[0, cols.length]] : [[0, teamCol], [teamCol + 1, cols.length]]) : null;
      if (segs) segs.forEach(function (sg) { if (sg[1] <= sg[0]) return; var rg = sh.getRange(r, sg[0] + 1, 1, sg[1] - sg[0]); rg.setNumberFormat('@'); rg.setValues([vals.slice(sg[0], sg[1])]); });
      else cols.forEach(function (c, j) { if (!map[j] || j === teamCol) return; var cell = sh.getRange(r, map[j]); cell.setNumberFormat('@'); cell.setValue(vals[j]); });
      written.push({ id: did, row: r, isNew: isNew });
    });
    return { ok: true, tab: TAB_ABANDONED, written: written };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}

// ---------- QA / test drafts go to the TEST copy (Dec 7 2026) ----------
// Orders (WB-44) already go to the TEST copy when they carry a test marker. Abandoned-cart and quote-request captures did not: the
// handlers below always opened the live SCHEDULE file, so QA drafts (QA TEST / example.com / 555 phones) landed on the live
// "ABANDONED CARTS (Schedule Format)" tab. Now a job that carries a test marker (job.test, the "(TEST)" tag the site writes into its
// notes / journey, a test email, a 555 / repeated-digit phone, or the word "test" in a contact name) is written to the SAME tab in the
// TEST copy (TARGET_SPREADSHEET_ID). If that tab does not exist there yet it is created as a copy of the live tab (formatting,
// checkboxes, dropdowns) with only the two header rows kept. A test job is NEVER written to the live file: when the TEST copy is not
// configured or is the live file itself, the job is refused (ok:false) and the site keeps it queued for a retry.
function abandonedJobTest_(job) {
  if (!job) return false;
  if (job.test === true) return true;
  var rows = Array.isArray(job.rows) ? job.rows : (Array.isArray(job) ? [job] : []);
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || [];
    if (/\(TEST\)/.test(String(r[9] == null ? '' : r[9])) || /\(TEST\)/.test(String(r[36] == null ? '' : r[36]))) return true;
    if (testName_(r[15]) || testName_(r[22])) return true;             // PU / DE contact name
    if (testPhone_(r[16]) || testPhone_(r[23])) return true;           // PU / DE contact phone
  }
  var m = String(job.email || '').trim();
  if (m && testEmail_(m)) return true;
  var blob = rows.map(function (r) { return (r || []).map(function (x) { return x == null ? '' : String(x); }).join(' '); }).join(' ');
  var em = blob.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || [];
  for (var k = 0; k < em.length; k++) if (testEmail_(em[k])) return true;
  return false;
}
// The TEST copy spreadsheet for abandoned carts, or null when it is not usable (unset, or the same file as the live one).
function testCopyForAbandoned_(liveId) {
  var t = String(props_().getProperty('TARGET_SPREADSHEET_ID') || '').trim();
  if (!t || t === String(liveId)) return null;
  return t;
}
// The abandoned tab in the TEST copy; created (empty, with the live tab's two header rows) when missing.
function abandonedTestSheet_(testId, liveId, tabName, headerRows) {
  var tss = SpreadsheetApp.openById(testId);
  var sh = tss.getSheetByName(tabName);
  if (sh) return sh;
  sh = tss.insertSheet(tabName);
  var src = SpreadsheetApp.openById(liveId).getSheetByName(tabName);
  if (src) {
    var w = Math.max(src.getMaxColumns(), 1);
    if (sh.getMaxColumns() < w) sh.insertColumnsAfter(sh.getMaxColumns(), w - sh.getMaxColumns());
    sh.getRange(1, 1, headerRows, w).setValues(src.getRange(1, 1, headerRows, w).getValues());
    sh.setFrozenRows(headerRows);
  }
  return sh;
}
function abandonedTestTabError_(tabName) { return 'TEST copy not configured (TARGET_SPREADSHEET_ID missing or equal to the live file): test abandoned cart not written to "' + tabName + '"'; }

// ---------- ABANDONED CARTS (Schedule Format) (Chad t2601u / t2603u / t2605u, Dec 4 2026) ----------
// New abandoned carts from BOTH ordering sites (CAD and Paloma's) in the same layout as SCHEDULE 2026, on the NEW tab
// "ABANDONED CARTS (Schedule Format)" (right of ABANDONED CART). The site builds the rows (lib/abandoned-sched.js): a PU row
// directly above a DEL row, install-only = one "INST ONLY" row, and the Checkout Journey in AK (which starts "Site: CAD" or
// "Site: Paloma's"). This handler ONLY touches that one tab: never the old ABANDONED CART tab, never a SCHEDULE tab, it never
// creates, renames, hides or deletes a tab, and it sends no email. Jobs are appended after the last job in last-activity order.
// A job already on the tab is updated in place, and only in the site's columns (SITE_COLS_SCHED_): the team's checkbox (A),
// driver, route, assignments, update status, helper and payment-status columns are never overwritten.
var TAB_ABANDONED_SCHED = 'ABANDONED CARTS (Schedule Format)';
var SCHED_FIRST_ROW = 3; // rows 1-2 are the two header rows
var SCHED_NCOLS = 36;    // A..AJ
var SCHED_JOURNEY_COL = 37; // AK
// B Date, F JOB TYPE, H TOWN REF, J Update Notes, M Items, N-R PU info, U-Y DE info, AE Amount Due, AF Payment Status, AI Payment Notes, AK Journey
var SITE_COLS_SCHED_ = [2, 6, 8, 10, 13, 14, 16, 17, 18, 21, 23, 24, 25, 31, 32, 35, 37];
function draftIdIn_(notes) { var m = /Draft ID ([A-Za-z0-9_-]{6,60})/.exec(String(notes == null ? '' : notes)); return m ? m[1] : ''; }
// Backfilled rows say "Checked in old ABANDONED CART tab" when the team had ticked that row there. Keep that note on updates.
function keepCheckedMark_(existing, next) {
  var mark = 'Checked in old ABANDONED CART tab';
  existing = String(existing == null ? '' : existing); next = String(next == null ? '' : next);
  if (existing.indexOf(mark) < 0 || next.indexOf(mark) >= 0) return next;
  if (/ · Outcome: /.test(next)) return next.replace(/ · Outcome: /, ' · ' + mark + ' · Outcome: ');
  return next + ' · ' + mark;
}
var CUSTOM_QUOTE_TAG = 'CUSTOM QUOTE REQUIRED';
function isCustomQuoteRows_(rows) {
  return (rows || []).some(function (r) {
    var cells = r || [];
    return [cells[6], cells[8], cells[9], cells[31], cells[36]].some(function (v) {
      return String(v == null ? '' : v).indexOf(CUSTOM_QUOTE_TAG) >= 0;
    });
  });
}
// Stamp the ALL-CAPS flag in Job Assignments, Update Status, Payment Status, and (with red fill + white bold text)
// also the first column and the PU/DE client-name columns, on every leg. Validation is cleared on the flag
// cells so a reject-invalid dropdown cannot blank the write.
function applyCustomQuoteFlag_(sh, rows, start, n) {
  if (!isCustomQuoteRows_(rows) || !sh || !start || !n) return;
  var red = '#CC0000', white = '#ffffff';
  for (var i = 0; i < n; i++) {
    var rr = start + i;
    var flagCells = [7, 9, 32]; // G Job Assignments, I Update Status, AF Payment Status
    flagCells.forEach(function (c) {
      var cell = sh.getRange(rr, c);
      cell.clearDataValidations();
      cell.setValue(CUSTOM_QUOTE_TAG);
    });
    // A (first column / checkbox), G, I, P (PU contact), W (DE contact), AF
    [1, 7, 9, 16, 23, 32].forEach(function (c) {
      sh.getRange(rr, c).setFontWeight('bold').setFontColor(white).setBackground(red);
    });
  }
}

// WB-43 (Dec 7 2026): where a NEW job (1 row, or a PU/DEL pair) goes on "ABANDONED CARTS (Schedule Format)": the first run of
// `need` consecutive rows from row 3 down in which every row is truly empty. A row is empty when every column except the
// Job Completion checkbox (A) is blank, so a checkbox, formatting or data validation never makes a row occupied, and a row the
// team filled in (even without a Draft ID) is never overwritten. Gaps between jobs are filled before going further down, and a
// stray job far down the tab no longer pushes new jobs below it.
function firstEmptyRunSched_(vals, maxR, need) {
  var run = 0;
  for (var r = SCHED_FIRST_ROW; r <= maxR; r++) {
    if (schedRowEmpty_(vals[r - 1]) && !schedOccupied_[r]) run++; else run = 0;
    if (run >= need) return r - need + 1;
  }
  return maxR + 1 - run; // append past the grid (the caller inserts rows), reusing empty tail rows
}
var schedOccupied_ = {};
function schedRowEmpty_(v) {
  if (!v) return true;
  for (var c = 1; c < SCHED_JOURNEY_COL; c++) { var x = v[c]; if (x !== '' && x != null && !(typeof x === 'boolean') && String(x).trim() !== '') return false; }
  return true;
}
function handleAbandonedSchedule_(b) {
  var p = props_();
  var id = String(p.getProperty('ABANDONED_SPREADSHEET_ID') || LIVE_SCHEDULE_ID).trim() || LIVE_SCHEDULE_ID;
  var jobs = Array.isArray(b.jobs) ? b.jobs : [];
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    // Test jobs go to the same tab in the TEST copy; never to the live file.
    var testJobs = [], liveJobs = [];
    jobs.forEach(function (j) { (abandonedJobTest_(j) ? testJobs : liveJobs).push(j); });
    var written = [], routed = {}, problems = [];
    if (liveJobs.length || !testJobs.length) {
      var rl = abandonedScheduleInto_(id, liveJobs, false);
      if (!rl.ok) return rl;
      written = written.concat(rl.written);
    }
    if (testJobs.length) {
      var tid = testCopyForAbandoned_(id);
      if (!tid) problems.push(abandonedTestTabError_(TAB_ABANDONED_SCHED));
      else {
        var rt = abandonedScheduleInto_(tid, testJobs, true, id);
        if (!rt.ok) problems.push(rt.error); else { written = written.concat(rt.written); routed.testCopy = tid; }
      }
    }
    if (problems.length) return { ok: false, error: problems.join('; '), written: written };
    return { ok: true, tab: TAB_ABANDONED_SCHED, written: written, testCopy: routed.testCopy || undefined };
  } finally { lock.releaseLock(); }
}
// Writes `jobs` into TAB_ABANDONED_SCHED of spreadsheet `id`. isTestCopy: the tab may be created there (from the live tab's headers).
function abandonedScheduleInto_(id, jobs, isTestCopy, liveId) {
  try {
    var ss = SpreadsheetApp.openById(id);
    var sh = isTestCopy ? abandonedTestSheet_(id, liveId, TAB_ABANDONED_SCHED, 2) : ss.getSheetByName(TAB_ABANDONED_SCHED);
    if (!sh) return { ok: false, error: 'no "' + TAB_ABANDONED_SCHED + '" tab in this file (it is never created here)' };
    if (sh.getMaxColumns() < SCHED_JOURNEY_COL) return { ok: false, error: 'the schedule-format tab has no Checkout Journey column AK' };
    var h2 = sh.getRange(2, SCHED_JOURNEY_COL).getValues()[0][0];
    if (String(h2).trim() !== 'Checkout Journey') return { ok: false, error: 'AK2 is not "Checkout Journey"; nothing written' };
    var maxR = sh.getMaxRows();
    var vals = sh.getRange(1, 1, maxR, SCHED_JOURNEY_COL).getValues();
    // Jobs on the tab, in order: a job starts on a row whose Update Notes (J) has a Draft ID; the next row belongs to it when it
    // repeats the same Draft ID and has no journey of its own.
    var blocks = []; schedOccupied_ = {};
    for (var r = SCHED_FIRST_ROW; r <= maxR; r++) {
      var did = draftIdIn_(vals[r - 1][9]);
      if (!did) continue;
      var prev = blocks[blocks.length - 1];
      if (prev && prev.id === did && prev.end === r - 1 && blank_(vals[r - 1][SCHED_JOURNEY_COL - 1]) && prev.rows < 2) { prev.end = r; prev.rows++; continue; }
      blocks.push({ id: did, start: r, end: r, rows: 1 });
    }
    var written = [];
    jobs.sort(function (a, c) { return Date.parse(a.lastAt || 0) - Date.parse(c.lastAt || 0); });
    jobs.forEach(function (job) {
      var jid = String(job.id || ''), rows = Array.isArray(job.rows) ? job.rows : [];
      if (!jid || !rows.length) return;
      rows = rows.slice(0, 2).map(function (row) { var x = (row || []).slice(0, SCHED_JOURNEY_COL); while (x.length < SCHED_JOURNEY_COL) x.push(''); return x; });
      var blk = null;
      for (var k = 0; k < blocks.length; k++) if (blocks[k].id === jid) { blk = blocks[k]; break; }
      if (blk) {
        // Update in place. A PU/DEL job that was written as 1 row and now needs 2 (or the reverse) is left with its row count:
        // rows are never inserted inside or deleted from a job the team may have edited; the journey says so.
        var n = Math.min(blk.rows, rows.length);
        var cols = isCustomQuoteRows_(rows) ? SITE_COLS_SCHED_.concat([7, 9]) : SITE_COLS_SCHED_;
        for (var i = 0; i < n; i++) cols.forEach(function (c) {
          var v = rows[i][c - 1];
          if (c === 2 && blank_(v)) return; // never blank a date the team may have filled in
          if (c === 10) v = keepCheckedMark_(vals[blk.start + i - 1][9], v);
          if (isCustomQuoteRows_(rows) && (c === 7 || c === 9 || c === 32)) return; // stamped after validation clear
          sh.getRange(blk.start + i, c).setValue(v == null ? '' : v);
        });
        applyCustomQuoteFlag_(sh, rows, blk.start, n);
        written.push({ id: jid, rows: [blk.start, blk.start + blk.rows - 1], isNew: false, rowCountMismatch: blk.rows !== rows.length });
        return;
      }
      var need = rows.length;
      var start = firstEmptyRunSched_(vals, maxR, need);
      if (start + need - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), start + need - 1 - sh.getMaxRows());
      for (var q = 0; q < need; q++) {
        var rr = start + q;
        // Copy the formatting + dropdowns + checkbox of the row above (the previous job's last row), never its values.
        if (rr > SCHED_FIRST_ROW) sh.getRange(rr - 1, 1, 1, SCHED_JOURNEY_COL).copyTo(sh.getRange(rr, 1, 1, SCHED_JOURNEY_COL), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
        if (rr > SCHED_FIRST_ROW) sh.getRange(rr - 1, 1, 1, SCHED_JOURNEY_COL).copyTo(sh.getRange(rr, 1, 1, SCHED_JOURNEY_COL), SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
        var out = rows[q].slice(); out[0] = false; // Job Completion checkbox unticked
        // Payment Status / Job Assignments / Update Status may have reject-invalid dropdowns. Write a valid
        // AF first, then stamp CUSTOM QUOTE REQUIRED after clearing validation so the rest of the row is not blanked.
        if (isCustomQuoteRows_(rows)) out[31] = 'Pending Job'; // AF stamped after validation clear
        sh.getRange(rr, 1, 1, SCHED_JOURNEY_COL).setValues([out]);
      }
      applyCustomQuoteFlag_(sh, rows, start, need);
      blocks.push({ id: jid, start: start, end: start + need - 1, rows: need });
      for (var mk = 0; mk < need; mk++) schedOccupied_[start + mk] = true;
      written.push({ id: jid, rows: [start, start + need - 1], isNew: true });
    });
    return { ok: true, tab: TAB_ABANDONED_SCHED, written: written };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}
// Read-only: which of `draftIds` already have a job on ABANDONED CARTS (Schedule Format).
// Used before retrying a quote-request write and before alerting, so a Google HTML redirect
// glitch after a successful write does not create a duplicate row or a false alarm.
function handleAbandonedScheduleFind_(b) {
  var p = props_();
  var liveId = String(p.getProperty('ABANDONED_SPREADSHEET_ID') || LIVE_SCHEDULE_ID).trim() || LIVE_SCHEDULE_ID;
  var ids = [];
  (b.draftIds || b.ids || []).forEach(function (id) { id = String(id || ''); if (id && ids.indexOf(id) < 0) ids.push(id); });
  if (!ids.length) return { ok: false, error: 'draftIds required' };
  var wantTest = b.test === true;
  var ssId = liveId;
  if (wantTest) {
    var tid = testCopyForAbandoned_(liveId);
    if (!tid) return { ok: false, error: abandonedTestTabError_(TAB_ABANDONED_SCHED) };
    ssId = tid;
  }
  try {
    var ss = SpreadsheetApp.openById(ssId);
    var sh = ss.getSheetByName(TAB_ABANDONED_SCHED);
    if (!sh) return { ok: true, tab: TAB_ABANDONED_SCHED, found: {}, test: wantTest };
    var maxR = sh.getMaxRows();
    var vals = sh.getRange(1, 1, maxR, SCHED_JOURNEY_COL).getValues();
    var found = {};
    for (var r = SCHED_FIRST_ROW; r <= maxR; r++) {
      var did = draftIdIn_(vals[r - 1][9]);
      if (!did) continue;
      var hit = false;
      for (var i = 0; i < ids.length; i++) if (ids[i] === did) { hit = true; break; }
      if (!hit) continue;
      if (!found[did]) found[did] = { id: did, rows: [r, r] };
      else found[did].rows[1] = r;
    }
    return { ok: true, tab: TAB_ABANDONED_SCHED, found: found, test: wantTest };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}

// ---------- helpers ----------
function norm_(h) { return String(h == null ? '' : h).replace(/\s+/g, ' ').trim().toLowerCase(); }
function blank_(v) { return v === '' || v == null; }
function isBool_(v) { return v === true || v === false; }
function normDots_(s) { return String(s == null ? '' : s).replace(/[\u8DEF\u2022\u2219]/g, '\u00B7'); }
function tagOf_(notes) {
  var m = normDots_(notes).match(TAG_RE);
  return m ? { id: m[2], test: !!m[1], pending: !!m[3] } : null;
}
// Site rows start Update Notes with "submitted ..."; the bridge prepends "ONLINE ORDER <id> \u00B7" plus TEST / PENDING marks.
function tagNotes_(notes, id, test, pending) {
  var s = normDots_(notes);
  if (s.indexOf(TEST_TAG) === 0) s = s.substr(TEST_TAG.length).replace(/^\s+/, '');
  var head = 'ONLINE ORDER ' + id + ' \u00B7';
  var rest = s.indexOf(head) === 0 ? s.substr(head.length).replace(/^\s+/, '') : s;
  if (rest.indexOf(PEND_TAG) === 0) rest = rest.substr(PEND_TAG.length).replace(/^\s+/, '');
  return (test ? TEST_TAG : '') + head + ' ' + (pending ? PEND_TAG : '') + rest;
}
function hash_(s) { // FNV-1a, 6 hex chars (enough to notice an edit; the sheet itself is the record)
  s = String(s); var h = 0x811c9dc5;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0; }
  return ('00000' + (h >>> 0).toString(16)).slice(-6);
}
function sameCell_(exp, act, colIdx) {
  if (colIdx === 0) return act === false || act === 'FALSE';
  if (typeof exp === 'number') return Number(act) === exp;
  if (exp instanceof Date || act instanceof Date) return String(exp) === String(act);
  return String(act == null ? '' : act) === String(exp == null ? '' : exp);
}
function parseDate_(v, tz, prefYear) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  var iso = String(v == null ? '' : v).match(/^\s*(\d{4})-(\d{2})-(\d{2})\s*$/);
  if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
  var m = String(v == null ? '' : v).match(/^\s*([A-Za-z]{3,5})\.?,?\s+([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:\s*,?\s*(\d{4}))?/);
  if (!m) return null;
  var mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].substr(0, 3).toLowerCase());
  if (mon < 0) return null;
  var day = Number(m[3]), wd = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(m[1].substr(0, 3).toLowerCase());
  var py = Number(prefYear) || 2026;
  var years = m[4] ? [Number(m[4])] : [py, py + 1, py - 1, py + 2];
  for (var i = 0; i < years.length; i++) {
    var d = new Date(Date.UTC(years[i], mon, day, 12));
    if (d.getUTCMonth() === mon && d.getUTCDate() === day && (wd < 0 || d.getUTCDay() === wd)) return years[i] + '-' + ('0' + (mon + 1)).slice(-2) + '-' + ('0' + day).slice(-2);
  }
  return null;
}
// Per-row check data for the verifier: date (as yyyy-mm-dd), job type, town, items, PU/DE details, amount due.
var VERIFY_COLS = [2, 6, 8, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 31];
function rowSig_(vals, tz, year) {
  return VERIFY_COLS.map(function (c) { var v = vals[c - 1]; return hash_(c === COL_DATE ? (parseDate_(v, tz, year) || String(v)) : (typeof v === 'number' ? String(v) : String(v == null ? '' : v))); }).join('');
}
function getState_(id) { try { return JSON.parse(props_().getProperty(STATE_PREFIX + id) || 'null'); } catch (x) { return null; } }
function setState_(id, st) { props_().setProperty(STATE_PREFIX + id, JSON.stringify(st)); }
var getStateRaw_ = getState_, setStateRaw_ = setState_;

// ---------- the tab model ----------
// pendEnd = the first divider row under the PENDING block at the top (column A is no longer a checkbox).
function snapshot_(sh) {
  var last = Math.max(sh.getLastRow(), 2);
  var vals = last >= 3 ? sh.getRange(3, 1, last - 2, NCOLS).getValues() : [];
  var pendEnd = 3;
  while (pendEnd - 3 < vals.length && isBool_(vals[pendEnd - 3][0])) pendEnd++;
  return { vals: vals, pendEnd: pendEnd, tz: sh.getParent ? sh.getParent().getSpreadsheetTimeZone() : 'America/Los_Angeles', year: yearOfTab_(sh.getName ? sh.getName() : '') };
}
function rowAt_(snap, r) { return snap.vals[r - 3] || []; }
function lastRowOf_(snap) { return snap.vals.length + 2; }
// An empty pre-made slot: only the checkbox (unticked), the date and the route; route is not a divider/noise/off-day line.
function isFreeSlot_(v) {
  if (v[0] !== false) return false;
  if (!blank_(v[2]) || !blank_(v[3])) return false;
  for (var c = 5; c < NCOLS; c++) if (!blank_(v[c])) return false;
  var e = String(v[4] || '');
  return !NOISE_RE.test(e) && !OFF_RE.test(e);
}
function findOrderRows_(snap, id) {
  var out = [];
  for (var i = 0; i < snap.vals.length; i++) { var t = tagOf_(snap.vals[i][COL_NOTES - 1]); if (t && t.id === id) out.push({ row: i + 3, test: t.test, pending: t.pending }); }
  return out;
}
// Where one row goes. Returns { row, insertAfter (0 = fill row in place), route, date }.
function spotFor_(snap, row, pending) {
  var iso = pending ? null : parseDate_(row[COL_DATE - 1], snap.tz, snap.year);
  if (!iso) return { insertAfter: Math.max(snap.pendEnd - 1, 2) }; // PENDING block (end of it)
  var free = 0, lastSame = 0, lastBefore = 0, sameRoute = '';
  for (var r = snap.pendEnd + 1; r <= lastRowOf_(snap); r++) {
    var v = rowAt_(snap, r), d = parseDate_(v[COL_DATE - 1], snap.tz, snap.year);
    if (!d) continue;
    if (d === iso) {
      lastSame = r;
      var e = String(v[COL_ROUTE - 1] || '');
      if (e && !NOISE_RE.test(e) && !OFF_RE.test(e) && !tagOf_(v[COL_NOTES - 1])) sameRoute = sameRoute || e;
      if (!free && isFreeSlot_(v)) free = r;
    } else if (d < iso && !lastSame) lastBefore = r;
  }
  if (free) return { row: free, insertAfter: 0, route: String(rowAt_(snap, free)[COL_ROUTE - 1] || ''), date: rowAt_(snap, free)[COL_DATE - 1] };
  return { insertAfter: lastSame || lastBefore || Math.max(snap.pendEnd, 2), route: sameRoute };
}
function writeRow_(sh, snap, r, cells, keepDate) {
  // cells: 35 values. Text as plain text (no formulas), AE/AG numbers as currency, A = unticked checkbox.
  var from = keepDate ? 3 : 2, out = [];
  for (var c = from; c <= NCOLS; c++) { var v = cells[c - 1]; out.push((typeof v === 'number' || typeof v === 'boolean') ? '' : (v == null ? '' : String(v))); }
  var area = sh.getRange(r, from, 1, NCOLS - from + 1);
  area.setNumberFormat('@');
  area.setValues([out]);
  for (var q = 0; q < NUM_COLS.length; q++) { var cc = NUM_COLS[q], nv = cells[cc - 1]; if (typeof nv === 'number') sh.getRange(r, cc).setNumberFormat('$#,##0.00').setValue(nv); }
  var a = sh.getRange(r, 1); a.setNumberFormat('General');
  try { if (rowAt_(snap, r)[0] !== false) a.insertCheckboxes(); } catch (ck) { /* cosmetic */ }
  a.setValue(false);
  var mirror = cells.slice(0, NCOLS); mirror[0] = false;
  if (keepDate) mirror[1] = rowAt_(snap, r)[1];
  for (var k = 0; k < out.length; k++) { var col = from + k; if (NUM_COLS.indexOf(col) < 0 || typeof cells[col - 1] !== 'number') mirror[col - 1] = out[k]; }
  snap.vals[r - 3] = mirror;
}
// Place rows (one order) on SCHEDULE 2026. Returns { rowNums, expected }.
function placeRows_(sh, snap, rows, id, test, pending) {
  var expected = [], rowNums = [];
  for (var k = 0; k < rows.length; k++) {
    var cells = rows[k].slice(0, NCOLS);
    while (cells.length < NCOLS) cells.push('');
    cells[COL_TYPE - 1] = coerceJobType_(cells[COL_TYPE - 1]);
    cells[COL_PAYSTATUS - 1] = coercePayStatus_(cells[COL_PAYSTATUS - 1]);
    cells[COL_NOTES - 1] = tagNotes_(cells[COL_NOTES - 1], id, test, pending);
    if (pending) { cells[COL_ASSIGN - 1] = 'PENDINGJOB'; cells[COL_STATUS - 1] = 'CONTACT THEM!!!'; if (String(cells[COL_PAYSTATUS - 1]) !== '...') cells[COL_PAYSTATUS - 1] = 'Pending Job'; }
    var spot = spotFor_(snap, cells, pending), r, keepDate = false;
    if (spot.route) cells[COL_ROUTE - 1] = spot.route;
    if (spot.insertAfter) {
      sh.insertRowAfter(spot.insertAfter);
      r = spot.insertAfter + 1;
      snap.vals.splice(r - 3, 0, new Array(NCOLS).fill(''));
      if (r <= snap.pendEnd) snap.pendEnd++; // inserted inside / at the end of the PENDING block: the divider moved down
      // rows below r moved down by one
      for (var j = 0; j < rowNums.length; j++) if (rowNums[j] >= r) rowNums[j]++;
    } else { r = spot.row; keepDate = true; }
    writeRow_(sh, snap, r, cells, keepDate);
    rowNums.push(r);
    expected.push(snap.vals[r - 3].slice());
  }
  return { rowNums: rowNums, expected: expected };
}
function readBack_(sh, rowNums, expected) {
  var diffs = [];
  for (var r = 0; r < rowNums.length; r++) {
    var act = sh.getRange(rowNums[r], 1, 1, NCOLS).getValues()[0];
    for (var c = 0; c < NCOLS; c++) if (!sameCell_(expected[r][c], act[c], c)) diffs.push('row ' + rowNums[r] + ' col ' + (c + 1) + ': expected [' + String(expected[r][c]).slice(0, 80) + '] got [' + String(act[c]).slice(0, 80) + ']');
  }
  return diffs;
}
function deleteRows_(sh, nums) { nums.slice().sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); }); }

// ---------- order ----------
function handleOrderOn_(ss, sh, b, sid) {
  var tabName_ = function () { return sh.getName(); };
  var getState_ = function () { return getStateRaw_(sid); };
  var setState_ = function (_, st) { st.tab = sh.getName(); if (liveOn_()) st.live = true; if (sid !== String(b.orderId)) st.id = String(b.orderId); setStateRaw_(sid, st); };
  {
    var id = String(b.orderId || ''), isConfirmed = b.event === 'confirmed', test = !!b.test;
    if (!/^\S+$/.test(id)) throw new Error('bad order id');
    var rows = b.rows || [], n = rows.length, st = getState_(id);
    for (var i = 0; i < n; i++) if (rows[i].length !== NCOLS) throw new Error('row ' + i + ' has ' + rows[i].length + ' cells, expected ' + NCOLS);
    if (n) {
      var hdr = sh.getRange(2, 1, 1, NCOLS).getValues()[0];
      for (var h = 0; h < NCOLS; h++) if (norm_(hdr[h]) !== norm_(b.columns[h])) throw new Error('SCHEDULE 2026 header changed at column ' + (h + 1) + ': sheet "' + hdr[h] + '" vs site "' + b.columns[h] + '". Nothing written.');
    }
    if (isConfirmed && !n) throw new Error('confirmed order without rows');
    var snap = snapshot_(sh), present = findOrderRows_(snap, id);
    // v5 "payment" event: a payment changed after booking (Zelle verified by CAD, ACH cleared or failed). Rewrites ONLY the payment
    // columns AD..AI (Who's paying?, Amount Due, Payment Status, Amount Paid, Pymnt method, Payment Notes) of the order's existing
    // confirmed rows. Never adds or deletes rows; Payment Status is coerced to the strict dropdown list.
    if (b.event === 'payment') {
      var prow = present.filter(function (p) { return !p.pending; });
      if (prow.length !== n) throw new Error('payment update: order has ' + prow.length + ' confirmed rows on the sheet, site sent ' + n + '. Nothing written.');
      for (var pk = 0; pk < n; pk++) {
        var pc = rows[pk].slice(29, NCOLS); // AD..AI
        pc[2] = coercePayStatus_(pc[2]);
        var pr = sh.getRange(prow[pk].row, 30, 1, NCOLS - 29);
        pr.setNumberFormat('@');
        pr.setValues([pc.map(function (v) { return (typeof v === 'number' || typeof v === 'boolean') ? '' : (v == null ? '' : String(v)); })]);
        for (var nq = 0; nq < NUM_COLS.length; nq++) { var ncol = NUM_COLS[nq], nval = rows[pk][ncol - 1]; if (typeof nval === 'number') sh.getRange(prow[pk].row, ncol).setNumberFormat('$#,##0.00').setValue(nval); }
      }
      SpreadsheetApp.flush();
      // v6: re-baseline the verifier's booking signature for these rows, so a payment change made by the site itself (Amount Due
      // going to 0 when a Zelle/ACH payment is confirmed) is not reported by verifyAll as "Amount Due CHANGED after booking".
      var st2 = getState_(id);
      if (st2 && st2.e === 'confirmed') {
        var snap2 = snapshot_(sh), tz2 = ss.getSpreadsheetTimeZone();
        st2.s = prow.map(function (p) { return rowSig_(rowAt_(snap2, p.row), tz2, snap2.year); });
        st2.rows = prow.map(function (p) { return p.row; });
        st2.payAt = Date.now();
        setState_(id, st2);
      }
      return { ok: true, paymentUpdated: n, tab: tabName_(), rows: prow.map(function (p) { return p.row; }), test: test, rebaselined: !!(st2 && st2.e === 'confirmed') };
    }
    if (isConfirmed) {
      var conf = present.filter(function (p) { return !p.pending; });
      // Only skip a rewrite when the confirmed rows are still on THIS tab. If they were deleted (or this
      // call is a test-copy retry after a mistaken live write was removed), fall through and place them again.
      if (st && st.e === 'confirmed' && conf.length === n) return { ok: true, duplicate: true, rowCount: st.n, tab: tabName_(), firstRow: conf[0].row, test: test };
      if (conf.length === n) { // rows are already there: rewrite in place so a previous half-write (e.g. rejected Payment Status) can be repaired, then verify
        var rowNums = conf.map(function (p) { return p.row; });
        var expected = [];
        for (var k = 0; k < n; k++) {
          var cells = rows[k].slice(0, NCOLS);
          while (cells.length < NCOLS) cells.push('');
          cells[COL_TYPE - 1] = coerceJobType_(cells[COL_TYPE - 1]);
          cells[COL_PAYSTATUS - 1] = coercePayStatus_(cells[COL_PAYSTATUS - 1]);
          cells[COL_NOTES - 1] = tagNotes_(cells[COL_NOTES - 1], id, test, false);
          writeRow_(sh, snap, rowNums[k], cells, true);
          expected.push(snap.vals[rowNums[k] - 3].slice());
        }
        SpreadsheetApp.flush();
        var diffs = readBack_(sh, rowNums, expected);
        setState_(id, { e: 'confirmed', n: n, t: test, at: Date.now(), c: (b.summary || {}).client || '', d: (b.summary || {}).pickupDate || '', s: expected.map(function (v) { return rowSig_(v, snap.tz, snap.year); }), rows: rowNums });
        var first = Math.min.apply(null, rowNums);
        if (diffs.length) { alertMail_('ALERT: read-back mismatch for online order ' + id, diffs.slice(0, 30).join('\n')); return { ok: true, duplicate: true, rowsWritten: n, verified: false, verifyDetail: diffs.slice(0, 5).join(' | '), tab: tabName_(), firstRow: first, rows: rowNums, test: test }; }
        return { ok: true, duplicate: true, rowsWritten: n, verified: true, rowCount: n, tab: tabName_(), firstRow: first, rows: rowNums, test: test };
      }
      if (conf.length) throw new Error('PARTIAL ROWS for ' + id + ' on ' + tabName_() + ' (' + conf.length + ' of ' + n + '). Not writing more; fix by hand.');
      var pend = present.filter(function (p) { return p.pending; }).map(function (p) { return p.row; });
      if (pend.length) { deleteRows_(sh, pend); SpreadsheetApp.flush(); snap = snapshot_(sh); }
    } else {
      var pendRows = present.length === n ? present.map(function (p) { return p.row; }) : (st && st.rows && st.rows.length === n ? st.rows : null);
      if (pendRows) {
        var expectedP = [];
        for (var pk = 0; pk < n; pk++) {
          var pcells = rows[pk].slice(0, NCOLS);
          while (pcells.length < NCOLS) pcells.push('');
          pcells[COL_TYPE - 1] = coerceJobType_(pcells[COL_TYPE - 1]);
          pcells[COL_PAYSTATUS - 1] = coercePayStatus_(pcells[COL_PAYSTATUS - 1]);
          pcells[COL_NOTES - 1] = tagNotes_(pcells[COL_NOTES - 1], id, test, true);
          pcells[COL_ASSIGN - 1] = 'PENDINGJOB'; pcells[COL_STATUS - 1] = 'CONTACT THEM!!!';
          if (String(pcells[COL_PAYSTATUS - 1]) !== '...') pcells[COL_PAYSTATUS - 1] = 'Pending Job';
          writeRow_(sh, snap, pendRows[pk], pcells, false);
          expectedP.push(snap.vals[pendRows[pk] - 3].slice());
        }
        SpreadsheetApp.flush();
        var diffsP = readBack_(sh, pendRows, expectedP);
        setState_(id, { e: 'pending', n: n, t: test, at: Date.now(), rows: pendRows });
        var firstP = Math.min.apply(null, pendRows);
        if (diffsP.length) { alertMail_('ALERT: read-back mismatch for online order ' + id, diffsP.slice(0, 30).join('\n')); return { ok: true, duplicate: true, rowsWritten: n, verified: false, verifyDetail: diffsP.slice(0, 5).join(' | '), tab: tabName_(), firstRow: firstP, rows: pendRows, test: test }; }
        return { ok: true, duplicate: true, rowsWritten: n, verified: true, logged: true, rowCount: n, tab: tabName_(), firstRow: firstP, rows: pendRows, test: test, pending: true };
      }
      if (st || present.length) return { ok: true, duplicate: true, logged: true, rowCount: present.length, tab: tabName_(), firstRow: present.length ? present[0].row : 0, test: test };
      if (!n) { setState_(id, { e: 'pending', n: 0, t: test, at: Date.now() }); return { ok: true, logged: true, rowsWritten: 0 }; }
    }
    var placed = placeRows_(sh, snap, rows, id, test, !isConfirmed);
    SpreadsheetApp.flush();
    var diffs = readBack_(sh, placed.rowNums, placed.expected);
    var first = Math.min.apply(null, placed.rowNums);
    if (diffs.length) {
      setState_(id, { e: isConfirmed ? 'confirmed' : 'pending', n: n, t: test, at: Date.now(), c: (b.summary || {}).client || '', d: (b.summary || {}).pickupDate || '', s: placed.expected.map(function (v) { return rowSig_(v, snap.tz, snap.year); }), rows: placed.rowNums, verified: false });
      alertMail_('ALERT: read-back mismatch for online order ' + id, diffs.slice(0, 30).join('\n'));
      return { ok: true, rowsWritten: n, verified: false, verifyDetail: diffs.slice(0, 5).join(' | '), tab: tabName_(), firstRow: first, rows: placed.rowNums, test: test };
    }
    setState_(id, { e: isConfirmed ? 'confirmed' : 'pending', n: n, t: test, at: Date.now(), c: (b.summary || {}).client || '', d: (b.summary || {}).pickupDate || '', s: placed.expected.map(function (v) { return rowSig_(v, snap.tz, snap.year); }), rows: placed.rowNums });
    return { ok: true, rowsWritten: n, verified: true, tab: tabName_(), firstRow: first, rows: placed.rowNums, test: test, pending: !isConfirmed };
  }
}

// ---------- year tabs (Chad t2122u) ----------
// 2026 dates go on "SCHEDULE 2026", 2027 dates on "SCHEDULE 2027" in the same file (once the team adds it). TARGET_YEAR_TABS
// (optional JSON, e.g. {"2026":"SCHEDULE 2026","2027":"SCHEDULE 2027"}) overrides; otherwise the year in TARGET_TAB_NAME is
// swapped ("TEST SCHEDULE 2026" -> "TEST SCHEDULE 2027"). A confirmed row whose year tab is missing is NOT written anywhere
// else: the whole write fails and an alert goes out (the site keeps retrying until the tab exists).
var SITE_DEFAULT_YEAR = 2026; // the site writes "Mon, Dec 14" for 2026 and "Mon, Jan 4, 2027" for every other year
function yearOfTab_(name) { var m = String(name || '').match(/(20\d\d)/); return m ? Number(m[1]) : SITE_DEFAULT_YEAR; }
function tabForYear_(y) {
  try { var map = JSON.parse(props_().getProperty(liveOn_() ? 'LIVE_YEAR_TABS' : 'TARGET_YEAR_TABS') || '{}'); if (map && map[String(y)]) return String(map[String(y)]); } catch (x) {}
  var base = tabName_();
  return /20\d\d/.test(base) ? base.replace(/20\d\d/, String(y)) : base;
}
function yearTabs_(ss) { // every existing target tab for nearby years, base tab first
  var out = [], seen = {}, base = tabName_(), y0 = yearOfTab_(base);
  [y0, y0 + 1, y0 - 1, y0 + 2].forEach(function (y) { var nm = tabForYear_(y); if (seen[nm]) return; seen[nm] = 1; var t = ss.getSheetByName(nm); if (t) out.push(t); });
  return out;
}
function rowYear_(cell) {
  var t = String(cell == null ? '' : cell).trim();
  if (!t || /^tbd$/i.test(t)) return null;
  var m = t.match(/,\s*(20\d\d)\s*$/);
  return m ? Number(m[1]) : SITE_DEFAULT_YEAR;
}
function handleOrder_(b) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = ss_();
    main_(ss); // the base tab must exist
    migrateLegacy_(ss);
    var id = String(b.orderId || ''), rows = (b.rows || []).map(function (r) { return r.slice(); });
    if (!/^\S+$/.test(id)) throw new Error('bad order id');
    // Photos (N) on the first leg (the pickup row, or the one install row); the link is added after the write.
    var ph = b.photos || null;
    if (!ph) { try { ph = JSON.parse(props_().getProperty('P:' + id) || 'null'); } catch (x) { ph = null; } }
    if (ph && ph.url && ph.n && rows.length && String(rows[0][COL_NOTES - 1]).indexOf('Photos (') < 0) rows[0][COL_NOTES - 1] = String(rows[0][COL_NOTES - 1]) + '\nPhotos (' + ph.n + ')';
    var years = rows.map(function (r) { return rowYear_(r[COL_DATE - 1]); });
    var firstYear = years.filter(function (y) { return y; })[0] || null;
    var groups = {}, order = [];
    var put = function (nm, k) { if (!groups[nm]) { groups[nm] = []; order.push(nm); } groups[nm].push(k); };
    if (b.event !== 'confirmed' && b.event !== 'payment') {
      var pt = firstYear && ss.getSheetByName(tabForYear_(firstYear)) ? tabForYear_(firstYear) : tabName_();
      rows.forEach(function (_, k) { put(pt, k); });
    } else {
      rows.forEach(function (_, k) { put(tabForYear_(years[k] || firstYear || yearOfTab_(tabName_())), k); });
      order.forEach(function (nm) { if (!ss.getSheetByName(nm)) throw new Error('Target tab "' + nm + '" is missing (needed for ' + id + '). Nothing written. Add the tab (same columns as SCHEDULE 2026), then the site retries.'); });
    }
    if (!rows.length) order.push(tabName_());
    // Confirmed: pending rows of this order on any other year tab are removed first.
    if (b.event === 'confirmed') yearTabs_(ss).forEach(function (t) {
      if (groups[t.getName()]) return;
      var pr = findOrderRows_(snapshot_(t), id).filter(function (p) { return p.pending; }).map(function (p) { return p.row; });
      if (pr.length) { deleteRows_(t, pr); SpreadsheetApp.flush(); }
    });
    var results = [];
    order.forEach(function (nm) {
      var sh = ss.getSheetByName(nm), idx = groups[nm] || [], ty = yearOfTab_(nm);
      var sub = idx.map(function (k) { var r = rows[k].slice(); var d = String(r[COL_DATE - 1] || ''); if (years[k] && years[k] === ty) r[COL_DATE - 1] = d.replace(/,\s*20\d\d\s*$/, ''); return r; });
      var bb = {}; for (var key in b) bb[key] = b[key]; bb.rows = sub;
      var res = handleOrderOn_(ss, sh, bb, order.length === 1 ? id : id + '@' + nm);
      results.push(res);
      if (ph && ph.url && res && res.rows && res.rows.length) linkPhotos_(sh, id, ph.url);
    });
    results.forEach(function (r) { if (r) r.live = liveOn_(); });
    if (results.length === 1) return results[0];
    var tot = 0, rowsAll = [], allDup = true, ver = true;
    results.forEach(function (r) { tot += Number(r.rowsWritten != null ? r.rowsWritten : (r.rowCount || 0)); (r.rows || []).forEach(function (x) { rowsAll.push(x); }); if (!r.duplicate) allDup = false; if (r.verified === false) ver = false; });
    return { ok: results.every(function (r) { return r.ok; }), rowsWritten: tot, rowCount: tot, duplicate: allDup, verified: ver, tab: order.join(' + '), firstRow: results[0].firstRow, rows: rowsAll, test: !!b.test, tabs: results.map(function (r) { return { tab: r.tab, rows: r.rows }; }) };
  } finally { lock.releaseLock(); }
}

// ---------- photos (Chad t2122u) ----------
// One folder per order in the CAD account's Drive: "CAD Online Order Photos/<order id> <customer>". Private to the CAD account
// (never shared publicly). PHOTOS_FOLDER_ID (optional) sets the parent folder.
function photoRoot_() {
  var pid = String(props_().getProperty('PHOTOS_FOLDER_ID') || '').trim();
  if (pid) return DriveApp.getFolderById(pid);
  var it = DriveApp.getFoldersByName('CAD Online Order Photos');
  return it.hasNext() ? it.next() : DriveApp.createFolder('CAD Online Order Photos');
}
function handlePhoto_(b) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var id = String(b.orderId || '');
    if (!/^[A-Za-z0-9-]+$/.test(id)) throw new Error('bad order id');
    var name = String(b.name || '').replace(/[^\w.-]/g, '').slice(0, 80);
    if (!name) throw new Error('bad file name');
    var root = photoRoot_(), folder = null, it = root.getFolders();
    while (it.hasNext()) { var f = it.next(); if (f.getName().indexOf(id + ' ') === 0 || f.getName() === id) { folder = f; break; } }
    if (!folder) folder = root.createFolder((id + ' ' + String(b.customer || '').replace(/[\\/:*?"<>|]/g, '').trim()).trim().slice(0, 100));
    if (!folder.getFilesByName(name).hasNext()) folder.createFile(Utilities.newBlob(Utilities.base64Decode(String(b.b64 || '')), String(b.mime || 'image/jpeg'), name));
    var count = 0, fi = folder.getFiles(); while (fi.hasNext()) { fi.next(); count++; }
    props_().setProperty('P:' + id, JSON.stringify({ url: folder.getUrl(), n: count }));
    return { ok: true, url: folder.getUrl(), count: count };
  } finally { lock.releaseLock(); }
}
// "Photos (N)" in Update Notes becomes a link to the order's photo folder (rich text; the cell text stays the same).
function linkPhotos_(sh, id, url) {
  try {
    var snap = snapshot_(sh);
    findOrderRows_(snap, id).forEach(function (p) {
      var txt = String(rowAt_(snap, p.row)[COL_NOTES - 1] || ''), at = txt.indexOf('Photos (');
      if (at < 0) return;
      var end = txt.indexOf(')', at) + 1;
      sh.getRange(p.row, COL_NOTES).setRichTextValue(SpreadsheetApp.newRichTextValue().setText(txt).setLinkUrl(at, end, url).build());
    });
  } catch (e) { console.error('photo link failed: ' + e); }
}

// ---------- one-time move off the old tabs ----------
function migrateToOneTab() {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try { return migrateLegacy_(ss_()); } finally { lock.releaseLock(); }
}
function migrateLegacy_(ss) {
  var olds = LEGACY_TABS.map(function (n) { return ss.getSheetByName(n); });
  if (!olds[0] && !olds[1] && !olds[2]) return { ok: true, migrated: 0, deletedTabs: [] };
  var sh = main_(ss), snap = snapshot_(sh), moved = [], skipped = [];
  [0, 1].forEach(function (k) {
    var t = olds[k]; if (!t || t.getLastRow() < 3) return;
    var vals = t.getRange(3, 1, t.getLastRow() - 2, NCOLS).getValues(), groups = {}, order = [];
    vals.forEach(function (v) {
      if (v.every(function (x, i) { return i === 0 || blank_(x); })) return;
      var tg = tagOf_(v[COL_NOTES - 1]), id = tg ? tg.id : 'ROW-' + Math.random().toString(36).slice(2, 8);
      if (!groups[id]) { groups[id] = []; order.push(id); }
      groups[id].push(v);
    });
    order.forEach(function (id) {
      if (findOrderRows_(snap, id).length) { skipped.push(id); return; }
      var test = k === 1, placed = placeRows_(sh, snap, groups[id], id, test, false);
      setState_(id, { e: 'confirmed', n: placed.rowNums.length, t: test, at: Date.now(), c: String(groups[id][0][15] || ''), d: '', s: placed.expected.map(function (v) { return rowSig_(v, snap.tz, snap.year); }) });
      moved.push(id + ' -> rows ' + placed.rowNums.join(','));
    });
  });
  SpreadsheetApp.flush();
  var deleted = [];
  olds.forEach(function (t) { if (t) { deleted.push(t.getName()); ss.deleteSheet(t); } });
  props_().deleteProperty('VERIFY_STATE');
  return { ok: true, migrated: moved.length, moved: moved, skipped: skipped, deletedTabs: deleted };
}

// ---------- days ----------
// Read-only digest of SCHEDULE 2026 per date. Online-order rows count as job rows ONCE (they are on this tab now), except
// TEST rows and PENDING REVIEW rows (the site holds those dates itself), and never add route text or off-day marks.
function handleDays_() {
  var ss = daysSs_(), tz = ss.getSpreadsheetTimeZone(), days = {};
  // v5 (route-aware time windows): every date also gets `stops` = its job rows in sheet order, each { town: TOWN REF (H),
  // type: JOB TYPE (F), win: Arrival Time Window (K), at: Arrival Time (L) }, for dates from yesterday on. Read-only, as before.
  function rec(iso) { return days[iso] || (days[iso] = { routes: [], jobRows: 0, off: false, offWhy: '', stops: [] }); }
  var main = daysSh_(), last = main.getLastRow(), version = 0, tabsRead = [];
  var fromIso = Utilities.formatDate(new Date(Date.now() - 864e5), tz, 'yyyy-MM-dd');
  function cellText(x) { return x instanceof Date ? Utilities.formatDate(x, tz, 'h:mm a') : String(x == null ? '' : x).trim(); }
  // Year tabs (Chad t2122u): "SCHEDULE 2026" plus "SCHEDULE 2027" (and so on) when the team has added them.
  var dname = main.getName(), dy = yearOfTab_(dname), dtabs = [main];
  [dy + 1, dy + 2, dy - 1].forEach(function (y) { if (!/20\d\d/.test(dname)) return; var t = ss.getSheetByName(dname.replace(/20\d\d/, String(y))); if (t) dtabs.push(t); });
  dtabs.forEach(function (tab) {
  var ty = yearOfTab_(tab.getName()); last = tab.getLastRow(); version += last; tabsRead.push(tab.getName());
  if (last >= 3) {
    var v = tab.getRange(3, 1, last - 2, 12).getValues(); // A..L
    for (var i = 0; i < v.length; i++) {
      var iso = parseDate_(v[i][1], tz, ty); if (!iso) continue;
      var d = rec(iso), e = String(v[i][4] || '').trim(), f = String(v[i][5] || '').trim(), st = String(v[i][8] || ''), tg = tagOf_(v[i][9]);
      var stop = (iso >= fromIso && JOB_RE.test(f) && !/^PENDING JOB/i.test(f)) ? { town: String(v[i][7] || '').trim().slice(0, 60), type: f.slice(0, 30), win: cellText(v[i][10]).slice(0, 40), at: cellText(v[i][11]).slice(0, 20) } : null;
      if (tg) { if (!tg.test && !tg.pending && JOB_RE.test(f)) { d.jobRows++; d.onlineRows = (d.onlineRows || 0) + 1; if (stop) d.stops.push(stop); } continue; }
      if (stop && String(v[i][6] || '').trim().toUpperCase() !== 'PENDINGJOB') d.stops.push(stop);
      if (e && !NOISE_RE.test(e) && d.routes.indexOf(e) < 0) d.routes.push(e);
      if (JOB_RE.test(f)) d.jobRows++;
      if ((e && !NOISE_RE.test(e) && OFF_RE.test(e)) || /don'?t book/i.test(st)) { d.off = true; d.offWhy = e || st; }
    }
  }
  });
  var cal = ss.getSheetByName(TAB_CAL);
  if (cal && cal.getLastRow() >= 2) {
    var cv = cal.getRange(2, 1, cal.getLastRow() - 1, 8).getValues();
    for (var q = 0; q < cv.length; q++) {
      var ciso = parseDate_(cv[q][0], tz); if (!ciso) continue;
      var cd = rec(ciso);
      cd.calendar = true;
      cd.open = String(cv[q][2]).trim().toUpperCase() === 'OPEN';
      cd.zones = String(cv[q][3] || '').split(/[,;\s]+/).filter(function (z) { return z; });
      cd.capacity = Number(cv[q][4]) || 0;
      cd.crew = String(cv[q][5] || ''); cd.vehicle = String(cv[q][6] || ''); cd.calNote = String(cv[q][7] || '');
    }
  }
  return { ok: true, days: days, digest: 7, tabs: tabsRead, sheetVersion: version, generatedAt: new Date().toISOString() };
}

// ---------- ROUTE CALENDAR: one-tab rule, the bridge never creates it. If the team ever adds that tab, missing dates are seeded. ----------
function handleSeed_(b) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var ss = ss_(), tz = ss.getSpreadsheetTimeZone(), sh = ss.getSheetByName(TAB_CAL);
    if (!sh) return { ok: true, seeded: 0, existing: 0, note: 'no ROUTE CALENDAR tab (one-tab rule: the bridge does not create tabs)' };
    var have = {}, last = sh.getLastRow();
    if (last >= 2) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { var d = parseDate_(r[0], tz); if (d) have[d] = true; });
    var add = (b.days || []).filter(function (d) { return !have[d[0]]; });
    if (add.length) {
      var rng = sh.getRange(last + 1, 1, add.length, 8);
      rng.setNumberFormat('@'); rng.setValues(add.map(function (d) { return [d[0], d[1], d[2], d[3], String(d[4]), d[5] || '', d[6] || '', d[7] || '']; }));
    }
    return { ok: true, seeded: add.length, existing: Object.keys(have).length };
  } finally { lock.releaseLock(); }
}

// ---------- two-way reconciliation (against SCHEDULE 2026, by the order id in Update Notes) ----------
// b.paidIds (or b.orderIds when paidIds is omitted): confirmed payments only. These can be "missing".
// b.anchorIds: orders already written, so their rows are not "a row without an order".
// Zelle "Payment Requested" is not a paid id. b.dryRun returns the counts and does not email.
function handleReconcile_(b) {
  var ss = ss_(), paid = {}, anchor = {}, missing = [], orphans = [], seen = {};
  main_(ss);
  var paidList = b.paidIds || b.orderIds || [];
  var anchorList = b.anchorIds || b.orderIds || [];
  paidList.forEach(function (id) { paid[id] = true; anchor[id] = true; });
  anchorList.forEach(function (id) { anchor[id] = true; });
  yearTabs_(ss).forEach(function (sh) {
    if (sh.getLastRow() < 3) return;
    sh.getRange(3, COL_NOTES, sh.getLastRow() - 2, 1).getValues().forEach(function (r, i) {
      var t = tagOf_(r[0]);
      if (t && !t.test && !t.pending) { seen[t.id] = (seen[t.id] || 0) + 1; if (!anchor[t.id]) orphans.push({ orderId: t.id, row: i + 3, tab: sh.getName() }); }
    });
  });
  Object.keys(paid).forEach(function (id) { if (!seen[id]) missing.push(id); });
  var out = { ok: true, missing: missing, orphans: orphans, checked: Object.keys(paid).length, dryRun: b.dryRun === true };
  if (!b.dryRun && (missing.length || orphans.length)) alertMail_('ALERT: schedule and orders do not match (' + missing.length + ' paid order(s) missing, ' + orphans.length + ' row(s) without an order)', 'Paid orders missing from SCHEDULE 2026: ' + missing.join(', ') + '\nSCHEDULE 2026 rows with no matching order: ' + orphans.map(function (o) { return o.orderId + ' (row ' + o.row + ')'; }).join(', '));
  return out;
}

// ---------- independent verifier (time trigger) ----------
function verifyAll() {
  CTX.live = false;
  var ss = ss_(), base = main_(ss), all = props_().getProperties(), tz = ss.getSpreadsheetTimeZone();
  var books = {}, bookOf = function (live) { CTX.live = !!live; var k = liveOn_() ? 'L' : 'T'; if (!books[k]) { var s0 = ss_(); books[k] = { ss: s0, base: main_(s0) }; } return books[k]; };
  var snaps = {}, snapOf = function (nm, live) { var bk = bookOf(live), key = (liveOn_() ? 'L:' : 'T:') + nm; if (!snaps[key]) { var t = bk.ss.getSheetByName(nm) || bk.base; snaps[key] = snapshot_(t); snaps[key].name = t.getName(); } return snaps[key]; };
  var days = handleDays_().days, cutoff = Date.now() - 60 * 864e5, problems = [], checked = 0;
  var state = {}; try { state = JSON.parse(all.VERIFY_STATE2 || '{}'); } catch (x) { state = {}; }
  var NAMES = { 2: 'Date', 6: 'JOB TYPE', 8: 'TOWN REF', 13: 'Items', 14: 'PU Address', 15: 'PU Business', 16: 'PU Contact', 17: 'PU Phone', 18: 'PU Notes', 21: 'DE Address', 22: 'DE Business', 23: 'DE Contact', 24: 'DE Phone', 25: 'DE Notes', 31: 'Amount Due' };
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(STATE_PREFIX) !== 0) return;
    var id = k.substr(STATE_PREFIX.length), r; try { r = JSON.parse(all[k]); } catch (x) { return; }
    if (r && r.id) id = r.id; // year-split order: state key "<id>@<tab>"
    var snap = snapOf((r && r.tab) || bookOf(r && r.live).base.getName(), r && r.live), tabName_ = function () { return snap.name; };
    if (!r || r.at < Date.now() - 120 * 864e5) { props_().deleteProperty(k); return; }
    if (r.e !== 'confirmed' || r.at < cutoff) return;
    checked++;
    var rows = findOrderRows_(snap, id).filter(function (p) { return !p.pending; }).map(function (p) { return p.row; }), msg = [];
    if (rows.length === 0) msg.push('MISSING from ' + tabName_());
    else if (rows.length !== r.n) msg.push('has ' + rows.length + ' rows, expected ' + r.n + (rows.length > r.n ? ' (DUPLICATE?)' : ' (a row is missing)'));
    else {
      for (var q = 0; q < rows.length; q++) {
        var act = rowAt_(snap, rows[q]), sig = rowSig_(act, tz, snap.year), want = (r.s || [])[q] || '';
        for (var c = 0; c < VERIFY_COLS.length; c++) if (want && sig.substr(c * 6, 6) !== want.substr(c * 6, 6)) msg.push('row ' + rows[q] + ' ' + NAMES[VERIFY_COLS[c]] + ' CHANGED after booking (now [' + String(act[VERIFY_COLS[c] - 1]).slice(0, 60) + '])');
        var iso = parseDate_(act[1], tz, snap.year), day = iso && days[iso];
        if (day && day.off) msg.push('row ' + rows[q] + ' is on ' + act[1] + ', which the sheet marks off ("' + day.offWhy + '")');
      }
    }
    if (msg.length) {
      var crit = msg.some(function (m) { return /MISSING|DUPLICATE|missing|marks off/.test(m) || /(Date|JOB TYPE|TOWN REF|PU Address|DE Address|Amount Due) CHANGED/.test(m); });
      var vk = r.id ? k : id, h = msg.join("|"), s = state[vk] || {};
      if (s.h !== h || (crit && Date.now() - (s.at || 0) > 12 * 3600e3)) { state[vk] = { h: h, at: Date.now() }; problems.push((crit ? 'CRITICAL ' : 'WARNING ') + (r.t ? '[TEST] ' : '') + id + ' (' + (r.c || '') + '): ' + msg.join('; ')); }
    } else if (state[r.id ? k : id]) { delete state[r.id ? k : id]; }
  });
  props_().setProperty('VERIFY_STATE2', JSON.stringify(state));
  if (problems.length) alertMail_('ALERT: online-order check found ' + problems.length + ' problem(s) on the schedule', problems.join('\n\n') + '\n\nCHANGED means a team member edited the row after booking. If a client date or address changed on purpose, make sure the client was told.');
  return { checked: checked, problems: problems.length };
}
// One-off maintenance, run by hand from the Apps Script editor (no redeploy needed; touches no sheet cells):
// re-baseline the verifier's saved booking signature for TEST orders whose rows were repaired by hand, so verifyAll stops
// re-reporting "Amount Due CHANGED after booking". Refuses non-TEST orders. Reads the target tab; writes only script properties.
function rebaselineTestOrders(ids) {
  ids = ids && ids.length ? ids : ['CAD-WRWJ6G', 'CAD-WRL9RD', 'CAD-WRL91G'];
  var ss = ss_(), sh = main_(ss), snap = snapshot_(sh), tz = ss.getSpreadsheetTimeZone(), out = [];
  var vstate = {}; try { vstate = JSON.parse(props_().getProperty('VERIFY_STATE2') || '{}'); } catch (x) { vstate = {}; }
  ids.forEach(function (id) {
    var st = getState_(id);
    if (!st) { out.push(id + ': no saved state'); return; }
    if (!st.t) { out.push(id + ': NOT a test order, skipped'); return; }
    var tab = (st.tab && ss.getSheetByName(st.tab)) || sh;
    var tabSnap = tab === sh ? snap : snapshot_(tab);
    var rows = findOrderRows_(tabSnap, id).filter(function (p) { return !p.pending; }).map(function (p) { return p.row; });
    if (rows.length !== st.n) { out.push(id + ': has ' + rows.length + ' rows, expected ' + st.n + ', skipped'); return; }
    st.s = rows.map(function (r) { return rowSig_(rowAt_(tabSnap, r), tz, tabSnap.year); }); st.rows = rows; st.rebaselinedAt = Date.now();
    setState_(id, st); delete vstate[id];
    out.push(id + ': re-baselined rows ' + rows.join(', '));
  });
  props_().setProperty('VERIFY_STATE2', JSON.stringify(vstate));
  Logger.log(out.join('\n'));
  return out;
}

// One-off maintenance, run by hand from the Apps Script editor (no sheet cells are written or deleted):
// drop the verifier's saved booking for orders whose rows were removed on purpose (test bookings that
// landed on the live SCHEDULE, or a mock checkout that should not be re-alerted as MISSING).
// After this, verifyAll no longer reports them. Default list is the Nov 30 / Dec 1 false alarms.
function forgetVerifyOrders(ids) {
  ids = ids && ids.length ? ids : ['CAD-41BUWU', 'CAD-3LL0V9'];
  var vstate = {}; try { vstate = JSON.parse(props_().getProperty('VERIFY_STATE2') || '{}'); } catch (x) { vstate = {}; }
  var out = [];
  ids.forEach(function (id) {
    id = String(id || '');
    var st = getState_(id);
    if (!st && !allStateKeys_(id).length) { out.push(id + ': no saved state'); return; }
    allStateKeys_(id).forEach(function (k) { props_().deleteProperty(k); delete vstate[k]; delete vstate[k.substr(STATE_PREFIX.length)]; });
    delete vstate[id];
    out.push(id + ': verifier state removed' + (st && st.t ? ' (test)' : '') + (st && st.live ? ' (was live)' : ''));
  });
  props_().setProperty('VERIFY_STATE2', JSON.stringify(vstate));
  Logger.log(out.join('\n'));
  return out;
}
function allStateKeys_(id) {
  var keys = [], all = props_().getProperties();
  Object.keys(all).forEach(function (k) {
    if (k === STATE_PREFIX + id) keys.push(k);
    else if (k.indexOf(STATE_PREFIX + id + '@') === 0) keys.push(k);
  });
  return keys;
}
// Run once from the editor after pasting v7 so the Drive (photos) permission is granted.
function authorizeDrive() { var r = photoRoot_(); Logger.log('Photos folder: ' + r.getUrl()); return r.getUrl(); }
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'verifyAll') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('verifyAll').timeBased().everyMinutes(30).create();
}
