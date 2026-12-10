const { detect } = require('../public/multi-item.js');
const multi = [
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
];
const single = [
 // fewer false positives (Dec 9 fixes): parts of one piece, panels of one artwork, mediums listed after a piece
 'Mirror with 4 candle sconces','Large oil painting in 2 frames','Diptych 2 panels','Triptych, 3 panels','Triptych, three panels','Quadriptych 4 panels','Painting, oil on canvas','Poster, print','Oil painting, gold frame','Painting and frame',
 'Sofa from Room & Board','Black and white photo','Antique clock, Murano glass chandelier','Mirror, gilt, antique','Painting valued at $1,200, mirror','Bust and pedestal','1960s triptych 24x36','Model 2 sculpture',
 'Oil on canvas','48x72 Acrylic on canvas','10 x 10 x 1 in','Large painting 24" x 36"','Abstract painting, 3ft wide','1920s landscape oil painting',
 '1985 serigraph by Warhol','Painting valued at $10,000','Eames 670 lounge chair','Signed gelatin silver print','Venetian mirror, gilt',
 'Bronze on plinth','Walnut credenza','Antique clock, Murano glass chandelier','18th century portrait','Model 670 chair','24 x 36 framed print',
 '30 lb mirror','3D printed sculpture','Painting, various colors','Large canvas in various shades of blue','Print 2 of 50 (limited edition)',
 'Edition 12/50 print','Two-tone abstract','One large oil painting','Original oil, 36 x 48 inches','Mixed media wall sculpture','8 ft tall mirror',
 'Painting by Sam Francis, 1960','Photo printed on aluminum, 40x60','Sofa from Room & Board','Framed poster 27 x 40','Glass top coffee table 48" round',
 'Oil painting 30"x40" in gold frame','Canvas 3 inches deep','Watercolor, 2 ft x 3 ft','Large 5x7 ft rug','Painting #3 from series','Statue about 4 feet tall',
 'Lithograph from 1972, 22 x 30', 'Ceramic vase, 12 inches', 'Painting with multiple colors', 'Sculpture, 200 lbs', 'Nightstand','Large abstract with 3 figures',
];
let bad = 0;
for (const [d, n] of multi) { const r = detect(d); const ok = r && r.n === n; if (!ok) { bad++; console.log('MISS ', JSON.stringify(d), '->', JSON.stringify(r), 'want', n); } }
for (const d of single) { const r = detect(d); if (r) { bad++; console.log('FALSE', JSON.stringify(d), '->', JSON.stringify(r)); } }
console.log('skipSets pair of lamps ->', JSON.stringify(detect('Pair of table lamps', { skipSets: true })), '| 2 lamps skipSets ->', JSON.stringify(detect('2 lamps', { skipSets: true })));
console.log(`${multi.length} multi, ${single.length} single, ${bad} wrong`);
process.exit(bad ? 1 : 0);
