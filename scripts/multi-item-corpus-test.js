#!/usr/bin/env node
/* Round 3d regression: the piece-count detector must stay quiet on ordinary one-piece titles and keep catching real counts.
 * Both order pages (main /index.html and Paloma's /palomas/index.html) load the same /multi-item.js, so the corpus runs with the options each page uses
 * (main: skipSets for furniture/decor; Paloma's: skipSets for everything but hung art) and both pages are checked to load the same stamped file. */
const fs = require('fs'); const path = require('path');
const M = require('../public/multi-item.js');
const C = require('./fixtures/multi-item-corpus.js');
let bad = 0; const fail = (...a) => { bad++; console.log('FAIL', ...a); };

for (const [name, opts] of [['main', {}], ['main furniture/decor', { skipSets: true }], ['palomas hung art', {}], ['palomas furniture', { skipSets: true }]]) {
  for (const s of C.single) { const r = M.detect(s, opts); if (r) fail(`${name}: one-piece title flagged`, JSON.stringify(s), JSON.stringify(r)); }
}
for (const [s, exp] of C.multi) {
  const r = M.detect(s); const got = r ? (r.n != null ? r.n : 'm') : 1;
  const ok = exp === '?' ? true : exp === 'm' ? !!(r && r.n == null) : got === exp;
  if (!ok) fail('adversarial multi-piece string', JSON.stringify(s), 'want', exp, 'got', got);
}
// the detector must still catch real counts in the neighbourhood of the title numbers
const real = [['3 paintings', 3], ['set of 3', 3], ['pair of', 2], ['two framed prints', 2], ['3 pc', 3], ['Prints x3', 3], ['3 framed print', 3], ['2 mirror', 2], ['Untitled 3 paintings, 2 mirrors', 5], ['Edition 5 print x3', 3], ['Room 2 mirror, 3 paintings', 3], ['two framed prints and 3 pc', 5]];
for (const [s, n] of real) { const r = M.detect(s); if (!r || (n != null && r.n !== n)) fail('real count lost', JSON.stringify(s), 'want', n, 'got', JSON.stringify(r)); }
// title numbers alone stay one piece
for (const s of ['Untitled 3 painting', 'Composition 8 painting', 'Edition 5 print', 'Room 2 mirror', 'Apollo 13 poster', 'Two tone painting', 'Two tone paintings frame', 'Seven Samurai poster']) { if (M.detect(s)) fail('title number flagged', s); }

// both pages load the same detector file and the same cache stamp
const stamp = (f) => { const m = fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8').match(/\/multi-item\.js\?v=(\d+)/); return m && m[1]; };
const a = stamp('index.html'), b = stamp('palomas/index.html');
if (!a || a !== b) fail('main and Paloma\'s must load the same multi-item.js stamp', a, b);
console.log(`corpus: ${C.single.length} one-piece titles x 4 option sets, ${C.multi.length} adversarial, ${real.length} real-count probes, stamp v=${a}, ${bad} wrong`);
process.exit(bad ? 1 : 0);
