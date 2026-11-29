/**
 * Test-only: the schedule fixtures stop at Dec 31 2026, and the site offers only dates the sheet routes (Chad t2094u), so suites
 * that need many route days add a "SCHEDULE 2027" tab built from the fixture's own Dec 1-14 2026 route rows, repeated every
 * 14 days (same weekdays, same NorCal/SoCal rotation). Route text is kept; job cells are blanked, so every row is an empty slot.
 * Dates are written without a year ("Tue, Jan 12"), exactly as the team writes them; the bridge reads the year from the tab name.
 *   const { addScheduleYear } = require('./fixtures/schedule-2027-ext'); addScheduleYear(bridge, seed, { cycles: 10 });
 */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thur', 'Fri', 'Sat'];
const label = (d) => `${DOW[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
const decDay = (cell) => { const m = String(cell || '').match(/^\s*[A-Za-z]{3,5},?\s+Dec\s+(\d{1,2})\s*$/); return m ? Number(m[1]) : null; };

function rows2027(seed, { cycles = 10 } = {}) {
  const src = seed.filter((r) => { const d = decDay(r[1]); return d && d >= 1 && d <= 14; });
  const out = seed.slice(0, 2).map((r) => r.slice()); // header rows
  if (out[0]) out[0] = out[0].map((v) => (typeof v === 'string' ? v.replace('2026', '2027') : v));
  const start = Date.UTC(2026, 11, 1);
  for (let k = 1; k <= cycles + 3; k++) {
    for (const r of src) {
      const t = new Date(start + (decDay(r[1]) - 1 + 14 * k) * 864e5);
      if (t.getUTCFullYear() !== 2027) continue;
      const row = new Array(Math.max(r.length, 36)).fill('');
      row[0] = false; row[1] = label(t); row[4] = r[4];
      out.push(row);
    }
  }
  return out;
}
function addScheduleYear(bridge, seed, opts) {
  const rows = rows2027(seed, opts);
  bridge.book._mk('SCHEDULE 2027', rows, rows.length + 200, 36);
  return rows;
}
module.exports = { rows2027, addScheduleYear };
