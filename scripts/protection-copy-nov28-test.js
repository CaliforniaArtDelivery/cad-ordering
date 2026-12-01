#!/usr/bin/env node
// Chad t2138u: the per-piece declared-value-protection hint must be exactly
// "Declared value protection: 1% of this piece's declared value" — no dollar amount.
const fs = require('fs');
const path = require('path');
const fail = [];
const ok = (c, m) => { if (!c) { fail.push(m); console.error('FAIL:', m); } else console.log('ok  ', m); };
const EXACT = "Declared value protection: 1% of this piece's declared value";
const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const pal = fs.readFileSync(path.join(__dirname, '../public/palomas/palomas.js'), 'utf8');
ok(app.includes(`const VALUE_PROTECTION_LINE = "${EXACT}"`), 'main CAD defines the exact protection hint');
ok(!/\(\$\{fmt\(nearest5\([^)]*0\.01\)\)\} per piece\)/.test(app), 'main CAD no longer interpolates a per-piece dollar amount into the hint');
ok(!/declared value \(\$\{/.test(app.toLowerCase()) && !/per piece\), included/.test(app), 'main CAD hint no longer says "$X per piece), included"');
ok(pal.includes(`const VALUE_PROTECTION_LINE = "${EXACT}"`) && pal.includes('data-valhint>${esc(valueHint(i))}<'), "Paloma's item declared-value hint uses the exact wording (and hides it over $50,000)");
ok(!/Declared value protection \(1\.5%\) is included on pieces of \$50,000 or less/.test(pal), "Paloma's old $50,000 hint is gone from that spot");
ok(!/1% of this piece.s declared value \(\$/.test(app + pal), 'neither flow shows a dollar amount after the 1% wording');
// Receipt / price-line labels stay amount-free text; totals stay in the amount column (do not change math).
const pricing = fs.readFileSync(path.join(__dirname, '../lib/pricing.js'), 'utf8');
ok(/const protectionLabel = \(eligible, piece\) => `Declared value protection\$\{piece \? ' — ' \+ piece : ''\}`;/.test(pricing), 'receipt protection label is unchanged (no per-piece dollar in the label)');
if (fail.length) { console.error(fail.length + ' failed'); process.exit(1); }
console.log('all passed');
