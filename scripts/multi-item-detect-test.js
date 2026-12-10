const { detect } = require('../public/multi-item.js');
const multi = [
 ['Three (3) framed prints',3],['3 (three) prints',3],['prints (3)',3],['3 framed print',3],['2 mirror',2],['3 piezas',3],['dos espejos',2],['tres cuadros',3],['5 retratos',5],['5 portraits',5],['2 pair of earrings',2],['3 pairs of shoes',3],['dos espejos y una lampara',3],['2 cuadros y 1 espejo',3],
 ['3 cuadros',3],['2 cuadros grandes',2],['Mirror, 2 candle holders, a vase',4],['2 candle holders',2],
 ['15 oil paintings for a gallery wall',15],['3 prints',3],['two mirrors',2],['Set of 3 framed prints',3],['pair of sconces',2],
 ['Several paintings, various sizes',null],['multiple framed photos',null],['various artworks',null],['Prints x3',3],['x 4 canvases',4],
 ['lot of 12 etchings',12],['collection of Japanese woodblock prints',null],['Collection of 8 lithographs',8],['12 framed pieces',12],
 ['Ten watercolors',10],['a dozen small photos',12],['2 paintings and 3 prints',5],['Gallery wall: 30 pieces',30],['five large canvases',5],
 ['Oil paintings (qty 6)',6],['3 Picasso lithographs',3],['assorted framed posters',null],['A few drawings',null],['20 photographs, all framed',20],
 ['Family photos, 9 frames',9],['4 dining chairs',4],['2 nightstands',2],['Mirror x2',2],['3x paintings',3],['Two 24x36 canvases',2],
 ['six abstract oil paintings on canvas',6],['15 pcs',15],['couple of prints',2],['Diptych - 2 canvases',2],
 // mixed lists (Dec 9 fixes)
 ['two mirrors and a sculpture',3],['a mirror and a painting',2],['a mirror, a painting and a sculpture',3],['2 mirrors, 1 painting',3],['one large mirror and one painting',2],
 ['the mirror and the painting',2],['A mirror, two lamps',3],['Console table and 2 lamps',3],['mirror, painting, sculpture',3],['chair and ottoman',2],['Pair of sconces and a mirror',3],['Table and chairs',null],

 // round 2: comma-separated counts are not double counted (QA2 bug 1), Qty is not double counted, big counts keep their number
 ['Mirror, antique, 2 pieces',2],['Statue, 2 pcs',2],['Sculpture, 2 pieces',2],['Vase, 2 pieces',2],['Lamp, 2 pcs',2],['Chandelier, 3 pieces',3],['Table, 3 pcs',3],
 ['Painting, 2 pcs',2],['Antique mirror, gilt, 2 pieces',2],['Qty 2 prints',2],['Painting, qty 4',4],['250 lamps',250],['999 prints',999],['Warhol Marilyn x4',4],
 ['3 mirrors and a sculpture',4],['3 paintings and 2 mirrors',5],['2 mirrors and several chairs',null],['a mirror and several paintings',null],
];
const single = [
 'pair of earrings','Mirror with two candleholders','2 drawer dresser','2-seater sofa','framed prints (1 of 3)','Print 2 of 3','Eames 670 lounge chair','Painting, 24 x 36 canvas','Cuadro, óleo sobre tela',
 'Pair of earrings','Mirror with 2 candle holders','Painting with 2 holders','Cuadro, óleo sobre tela',
 // round 2 false positives: pairs that are one item, attached parts, what the art shows
 'one pair of earrings in a shadow box','candelabra with 5 candlesticks','painting of 2 mirrors','oil painting depicting 5 chairs','Photo of 3 children',
 // fewer false positives (Dec 9 fixes): parts of one piece, panels of one artwork, mediums listed after a piece
 'Mirror with 4 candle sconces','Large oil painting in 2 frames','Painting, oil on canvas','Poster, print','Oil painting, gold frame','Painting and frame',
 'Sofa from Room & Board','Black and white photo','Antique clock, Murano glass chandelier','Mirror, gilt, antique','Painting valued at $1,200, mirror','Bust and pedestal','Model 2 sculpture',
 'Oil on canvas','48x72 Acrylic on canvas','10 x 10 x 1 in','Large painting 24" x 36"','Abstract painting, 3ft wide','1920s landscape oil painting',
 '1985 serigraph by Warhol','Painting valued at $10,000','Eames 670 lounge chair','Signed gelatin silver print','Venetian mirror, gilt',
 'Bronze on plinth','Walnut credenza','Antique clock, Murano glass chandelier','18th century portrait','Model 670 chair','24 x 36 framed print',
 '30 lb mirror','3D printed sculpture','Painting, various colors','Large canvas in various shades of blue','Print 2 of 50 (limited edition)',
 'Edition 12/50 print','Two-tone abstract','One large oil painting','Original oil, 36 x 48 inches','Mixed media wall sculpture','8 ft tall mirror',
 'Painting by Sam Francis, 1960','Photo printed on aluminum, 40x60','Sofa from Room & Board','Framed poster 27 x 40','Glass top coffee table 48" round',
 'Oil painting 30"x40" in gold frame','Canvas 3 inches deep','Watercolor, 2 ft x 3 ft','Large 5x7 ft rug','Painting #3 from series','Statue about 4 feet tall',
 'Lithograph from 1972, 22 x 30', 'Ceramic vase, 12 inches', 'Painting with multiple colors', 'Sculpture, 200 lbs', 'Nightstand','Large abstract with 3 figures',
];
// "N panels": one artwork or separate pieces? The customer answers (kind 'panels'), never silently 1 or N.
const panels = [['1960s triptych 24x36',3],['Triptych 24x36',3],['Bare diptych',2],['3-panel painting',3],['2-piece mirror set',2],['4-piece sectional',4],['6 piece wall art',6],['Diptych 2 panels',2],['Triptych, 3 panels',3],['Triptych, three panels',3],['Quadriptych 4 panels',4],['Painting, 3 panels',3],['Large abstract, 2 panels',2]];
let bad = 0;
for (const [d, n] of panels) { const r = detect(d); if (!(r && r.kind === 'panels' && r.n === n)) { bad++; console.log('PANEL', JSON.stringify(d), '->', JSON.stringify(r), 'want panels', n); } }
// mixed lists are never offered as N identical pieces
for (const [d, n] of [['two mirrors and a sculpture',3],['a mirror and a painting',2],['2 mirrors, 1 painting',3],['2 mirrors and several chairs',null]]) { const r = detect(d); if (!(r && r.kind === 'list' && r.mixed && r.n === n)) { bad++; console.log('MIXED', JSON.stringify(d), '->', JSON.stringify(r)); } }
for (const d of ['15 oil paintings','set of 3 prints','Qty 2 prints']) { const r = detect(d); if (!r || r.mixed) { bad++; console.log('NOT-MIXED', JSON.stringify(d), '->', JSON.stringify(r)); } }
// flag line: counts are structured, only the quoted text is shortened
{
  const M = require('../public/multi-item.js');
  const long = 'x'.repeat(400);
  const t = M.flagLine([{ piece: 1, pieces: 1, choice: 'ignored', n: 15, desc: long }, { piece: 2, pieces: 60, choice: 'split', over: 250, included: 60, cap: 60, n: 250, desc: long }, { piece: 62, pieces: 1, choice: 'one', n: 3, desc: long }]);
  const need = ['NOT ANSWERED', 'KEPT AS ONE', 'OVER LIMIT', 'asked for 250', 'order has 60', '190 not included', 'looks like 15', 'looks like 3'];
  for (const k of need) if (!t.includes(k)) { bad++; console.log('FLAG missing', k, '|', t); }
  if (t.length > 480) { bad++; console.log('FLAG too long', t.length); }
  const two = M.flagLine([{ piece: 1, pieces: 1, choice: 'one', n: 40, desc: '40 prints' }, { piece: 2, pieces: 1, choice: 'one', n: 40, desc: '40 prints' }]);
  if ((two.match(/KEPT AS ONE/g) || []).length !== 2) { bad++; console.log('FLAG two identical entries merged', two); }
  if (M.flagged([{ choice: 'joined' }, { choice: 'split', pieces: 3 }]).length) { bad++; console.log('FLAG joined/clean split must not be flagged'); }
  if (!M.needsHold([{ choice: 'ignored' }]) || !M.needsHold([{ choice: 'split', over: 100, partial: false }]) || M.needsHold([{ choice: 'split', over: 100, partial: true }]) || M.needsHold([{ choice: 'one' }])) { bad++; console.log('needsHold wrong'); }
}

// Round 3 (QA3 / Dot): comma without space, four-digit counts, one-by-one lists, sofa with pillows
for (const [d, n] of [['Statue,2 pcs',2],['1000 prints',1000],['1,200 prints',1200],['5000 framed photographs',5000],['1 painting 1 mirror',2],['Sofa and 2 pillows',3],['one painting one mirror',2],['Mirror,antique,2 pieces',2]]) { const r = detect(d); if (!(r && r.n === n)) { bad++; console.log('R3 MISS', JSON.stringify(d), '->', JSON.stringify(r), 'want', n); } }
for (const d of ['Painting, 1920s','circa 1850 portraits','Oil on canvas 36x48','1 painting','Sofa with 2 pillows','Painting in 1 frame','1 oil painting, signed, 36x48','Mirror from 1890 collection']) { const r = detect(d); if (r) { bad++; console.log('R3 FALSE', JSON.stringify(d), '->', JSON.stringify(r)); } }
for (const d of ['2-piece mirror set','6 piece wall art']) { const r = detect(d); if (!(r && r.kind === 'panels' && r.noun === 'pieces')) { bad++; console.log('R3 NOUN', d, JSON.stringify(r)); } }
// normalize: what the order holds decides
{
  const M = require('../public/multi-item.js');
  const n1 = M.normalize([{ choice: 'split', n: null, min: 2, kind: 'list', pieces: 1, included: 1 }])[0]; if (n1.choice !== 'ignored') { bad++; console.log('NORMALIZE unknown list with 1 piece must be unanswered', n1); }
  const n2 = M.normalize([{ choice: 'split', n: null, kind: 'vague', pieces: 2, included: 2 }])[0]; if (n2.choice !== 'split') { bad++; console.log('NORMALIZE vague with 2 pieces is answered', n2); }
  const n3 = M.normalize([{ choice: 'split', n: 3, kind: 'count', pieces: 1, included: 2, cap: 99 }])[0]; if (!(n3.over === 3 && n3.short && M.needsHold([n3]))) { bad++; console.log('NORMALIZE short group must be held', n3); }
  const n4 = M.normalize([{ choice: 'split', n: 3, kind: 'count', pieces: 1, included: 2, partial: true }])[0]; if (M.needsHold([n4]) || !M.flagged([n4]).length) { bad++; console.log('NORMALIZE partial: not held but flagged', n4); }
  const n5 = M.normalize([{ choice: 'split', n: 3, kind: 'count', pieces: 3, included: 3 }])[0]; if (M.flagged([n5]).length) { bad++; console.log('NORMALIZE complete split is clean', n5); }
  const n6 = M.normalize([{ choice: 'split', n: 2, min: 2, kind: 'list', pieces: 1, included: 2 }])[0]; if (n6.over) { bad++; console.log('NORMALIZE n=2 included=2 clean', n6); }
  // Round 3c: the COUNT SHORT / OVER LIMIT label is derived fresh from (count, included, total, cap). Every boundary is tested BOTH ways: the shortfall inferred from n alone (no `over`,
  // what the Paloma's client and a stale tab send) and prefilled (`over` set, what the main client sends), plus a stale `short:true` that must never survive.
  const label = (c, total, opts) => { const [o] = M.normalize([c], total, opts); const t = M.flagLine([o], { label: 'Item' }); return /COUNT SHORT/.test(t) ? 'COUNT SHORT' : /OVER LIMIT/.test(t) ? 'OVER LIMIT' : /NOT ANSWERED/.test(t) ? 'NOT ANSWERED' : t ? 'other' : 'none'; };
  const mk = (o) => ({ id: 'x', piece: 1, pieces: 1, choice: 'split', kind: 'count', n: 3, included: 1, cap: 60, partial: false, desc: 'x', valueTbc: [], ...o });
  const expectL = (name, got, want) => { if (got !== want) { bad++; console.log('LABEL', name, '=> got', got, 'want', want); } };
  for (const form of ['inferred', 'prefilled', 'stale-short', 'stale-short+prefilled']) {
    const f = (o) => mk({ ...o, ...(form === 'prefilled' || form === 'stale-short+prefilled' ? { over: o.n } : {}), ...(form.startsWith('stale') ? { short: true } : {}) });
    // main page: the 60 cap is for the whole order
    for (const [t, want] of [[1, 'COUNT SHORT'], [58, 'COUNT SHORT'], [59, 'COUNT SHORT'], [60, 'OVER LIMIT'], [61, 'OVER LIMIT'], [null, 'COUNT SHORT'], [undefined, 'COUNT SHORT']]) {
      expectL(`${form} main n=3 inc=1 total=${t}`, label(f({ n: 3 }), t), want);
      expectL(`${form} main n=40 inc=1 total=${t}`, label(f({ n: 40 }), t), want);
      expectL(`${form} main n=60 inc=59 total=${t}`, label(f({ n: 60, included: 59 }), t), want);
    }
    for (const [n, inc] of [[61, 60], [61, 1], [100, 1], [150, 1], [1000, 60]]) for (const t of [1, 60, null]) expectL(`${form} main n=${n} inc=${inc} total=${t} (count above the cap)`, label(f({ n, included: inc }), t), 'OVER LIMIT');
    // Paloma's: 99 is a per-LINE Qty limit, so the order's total Qty is never compared to it (any total, any form)
    const P = { perLine: true };
    for (const t of [1, 98, 99, 100, 150, 500, null]) {
      expectL(`${form} pal n=3 inc=1 total=${t}`, label(f({ n: 3, cap: 99 }), t, P), 'COUNT SHORT');
      expectL(`${form} pal n=99 inc=98 total=${t}`, label(f({ n: 99, included: 98, cap: 99 }), t, P), 'COUNT SHORT');
    }
    for (const n of [100, 150, 999]) expectL(`${form} pal n=${n} inc=1 (add lines)`, label(f({ n, cap: 99 }), 1, P), 'COUNT SHORT');
    for (const n of [1000, 1500]) expectL(`${form} pal n=${n} inc=1 (more than the form books online)`, label(f({ n, cap: 99 }), 1, P), 'OVER LIMIT');
    expectL(`${form} pal 150 as 99+51 is complete`, label(f({ n: 150, included: 150, pieces: 2, cap: 99 }), 150, P), 'none');
  }
  { const [o] = M.normalize([mk({ n: 3, over: 3, short: true, included: 1 })], 60); if (o.short) { bad++; console.log('NORMALIZE stale short:true survived at the cap', o); } }
  // round 3d: the current count is authoritative over a stale larger `over`
  { const [o] = M.normalize([mk({ n: 3, over: 5, included: 3 })], 3); if (o.over || o.short || M.needsHold([o])) { bad++; console.log('NORMALIZE stale over:5 must not beat a satisfied count of 3', o); } }
  { const [o] = M.normalize([mk({ n: 3, over: 100, included: 3 })], 3); if (o.over || o.short || M.needsHold([o])) { bad++; console.log('NORMALIZE stale over:100 must not beat a satisfied count of 3', o); } }
  { const [o] = M.normalize([mk({ n: 3, over: 5, included: 2 })], 2); if (o.over !== 3 || !o.short) { bad++; console.log('NORMALIZE stale over:5 with 2 of 3 pieces is COUNT SHORT at the current count 3', o); } }
  { const [o] = M.normalize([mk({ n: null, over: 5, included: 3 })], 3); if (o.over !== 5) { bad++; console.log('NORMALIZE unknown count still uses a prefilled over', o); } }
  { const [o] = M.normalize([mk({ n: 3, over: 5, included: 3, cap: 99 })], null, { perLine: true }); if (o.over || M.needsHold([o])) { bad++; console.log('NORMALIZE (Paloma\'s) stale over beats a satisfied count', o); } }
  { const [o] = M.normalize([mk({ n: 3, included: 1 })], 5); if (!o.short || o.over !== 3) { bad++; console.log('NORMALIZE inferred below the cap sets short and over', o); } }
  expectL('unknown count, 1 piece', label(mk({ n: null, min: 2, kind: 'vague', included: 1 }), 1), 'NOT ANSWERED');
  expectL('unknown count, 1 piece, total 99 (per line)', label(mk({ n: null, min: 2, kind: 'vague', included: 1, cap: 99 }), 99, { perLine: true }), 'NOT ANSWERED');
  expectL('unknown count, 2 pieces is answered', label(mk({ n: null, min: 2, kind: 'vague', included: 2 }), 2), 'none');
  expectL('list n=4, 3 pieces', label(mk({ n: 4, min: 4, kind: 'list', included: 3 }), 3), 'COUNT SHORT');
  expectL('null n, null total, 1 piece = not a count problem', label(mk({ n: null, min: null, kind: 'count', partial: false, included: 1 }), null), 'NOT ANSWERED');
  { const [o] = M.normalize([mk({ n: 3, included: 1, partial: true })], 60); if (o.short || !(o.over === 3) || M.needsHold([o])) { bad++; console.log('NORMALIZE partial at the cap stays OVER LIMIT but bookable', o); } }
}
for (const [d, n] of multi) { const r = detect(d); const ok = r && r.n === n; if (!ok) { bad++; console.log('MISS ', JSON.stringify(d), '->', JSON.stringify(r), 'want', n); } }
for (const d of single) { const r = detect(d); if (r) { bad++; console.log('FALSE', JSON.stringify(d), '->', JSON.stringify(r)); } }
console.log('skipSets pair of lamps ->', JSON.stringify(detect('Pair of table lamps', { skipSets: true })), '| 2 lamps skipSets ->', JSON.stringify(detect('2 lamps', { skipSets: true })));
console.log(`${multi.length} multi, ${single.length} single, ${bad} wrong`);
process.exit(bad ? 1 : 0);
