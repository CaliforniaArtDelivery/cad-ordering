/* CAD multi-item check (Dec 9 2026). One piece's description that names several items ("15 oil paintings", "set of 3 prints")
 * gets a soft prompt to split it into separate pieces, since every piece is priced and protected on its own.
 * Dec 9 2026 (fixes): mixed lists ("two mirrors and a sculpture" = 3), and fewer false positives ("with 4 sconces", "in 2 frames", "Diptych 2 panels").
 * Pure text check, no DOM. Shared by the browser (window.CADMulti) and node tests (require). Sizes, years, prices and model numbers are ignored. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.CADMulti = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, dozen: 12, 'a dozen': 12, 'a couple': 2, 'a couple of': 2, 'couple of': 2 };
  const NOUNS = 'paintings|pieces|pcs|prints|photos|photographs|pictures|works|artworks|artwork pieces|canvases|canvasses|frames|framed pieces|mirrors|sculptures|statues|busts|items|posters|drawings|sketches|lithographs|etchings|serigraphs|watercolors|watercolours|engravings|giclees|giclées|panels|plates|platters|tapestries|textiles|rugs|chairs|stools|barstools|tables|nightstands|lamps|sconces|vases|urns|pots|bowls|boxes|crates|ceramics|figurines|objects|objets|masks|pieces of art|art pieces|wall pieces|wall hangings|weavings|quilts|maps|signs|clocks|benches|ottomans|dressers|cabinets|consoles|desks|shelves|bookcases|planters|lanterns|candlesticks|candelabras|chandeliers|globes|trunks|chests|sofas|couches|armchairs|pillows|cushions|beds|mattresses|candle holders|candleholders|holders|portraits|cuadros|pinturas|espejos|esculturas|fotos|fotografías|fotografias|sillas|lámparas|lamparas|retratos|piezas|obras|grabados|láminas|laminas|jarrones|mesas'; // round 3b: candle holders and common Spanish plurals ("3 cuadros")
  const NUM_WORD = Object.keys(WORDS).sort((a, b) => b.length - a.length).map((w) => w.replace(/ /g, '\\s+')).join('|');
  // Up to 3 describing words between the count and the noun ("15 large framed oil paintings"). Never units or joiners.
  const ATTACHED = /^(frames|panels|sconces|shelves|candlesticks|pillows|cushions|holders|candle holders|candleholders)$/i; // parts of one piece when they follow with/in
  const PAIR_EXCL = /^(earrings|cufflinks|gloves|shoes|boots|glasses|eyeglasses|spectacles|sunglasses|binoculars|scissors|pliers|trousers|pants|jeans|shorts|socks|slippers|sandals)$/i; // always sold as a pair: one item
  const SUBJECT_NOUN = /^(painting|paintings|photo|photos|photograph|photographs|picture|pictures|print|prints|drawing|drawings|portrait|portraits|sketch|sketches|image|images|illustration|illustrations|lithograph|etching|poster|artwork|canvas|sculpture|bust|statue|mural|watercolor|watercolour|scene|study|view|mosaic|tapestry)$/i; // "painting of 2 mirrors": what the art shows
  const GENERIC = /^(pieces|pcs|items|works|objects|objets|panels|piezas|obras)$/i; // "Mirror, antique, 2 pieces": the count of the lead item, not another item
  const GAP_STOP = /^(x|by|in|inch|inches|ft|feet|foot|cm|mm|m|lb|lbs|pounds|kg|of|and|or|with|for|on|at|to|from|per|each|year|years|yr|yrs|old|tall|wide|deep|high|long|percent|dollars|usd|k|th|st|nd|rd)$/i;
  const COUNT_RE = new RegExp(`(^|[^\\w$.,×x/#'"-])(\\d{1,3}|${NUM_WORD})\\s+((?:[^\\s,.;:()]+\\s+){0,3}?)(${NOUNS})\\b`, 'gi');
  // Round 3c: a singular typo after a count ("3 framed print", "2 mirror"): art and room pieces only, and only when the noun ends the phrase, so "2 drawer dresser", "3 panel painting" and "2 mirror frames" are untouched.
  const SING_NOUNS = 'print|painting|mirror|sculpture|statue|bust|photo|photograph|picture|poster|drawing|lithograph|etching|canvas|portrait|tapestry|vase|lamp|chair|stool|sconce|candlestick';
  const SING_RE = new RegExp(`(^|[^\\w$.,×x/#'"-])(\\d{1,3}|${NUM_WORD})\\s+((?:[^\\s,.;:()]+\\s+){0,3}?)(${SING_NOUNS})(?=\\s*$|\\s*[,;.:()&+/-]|\\s+(?:on|in|with|and|framed|from|by)\\b)`, 'gi');
  const SING_GAP_BAN = /^(panel|panels|piece|pieces|pc|pcs|drawer|drawers|seat|seater|bulb|bulbs|light|lights|tier|tiers|leg|legs|door|doors|arm|arms|post|way|sided|ply|section|sections)$/i;
  // Round 3d: narrowing of the 3c widening (QA N1). Plural counts keep working ("Edition 5 prints" still asks); only singular nouns and compounds were too loose.
  const NUMWORD_COMPOUND = /^(tone|toned|color|colour|colored|coloured|sided|way|ply|story|storey|stage|speed|fold|folds|part|ton|tier|tiered|handle|handled|season|star)$/i; // "two tone painting"
  // The count starts a phrase: start of the text, or right after a separator or a joiner ("3 framed print", "Mirror, 3 print", "and 2 mirror").
  const phraseStart = (s, start) => { const b = s.slice(0, start).trimEnd(); if (!b) return true; if (/[,;:(&+\/\[]$/.test(b)) return true; return /(?:^|\s)(?:and|y|plus|also|then|total|qty|quantity|approx\.?|about|around|roughly|with|incl\.?|including)$/i.test(b); };
  const SET_RE = /\b(set|lot|group|series|collection|suite)\s+of\s+(\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\b/gi;
  const PAIR_RE = /\b(?:a\s+)?pair\s+of\b/gi;
  const PAIRS_N_RE = new RegExp(`(^|[^\\w$.,×x/#'"-])(\\d{1,3}|${NUM_WORD})\\s+pairs?\\s+of\\s+([\\w'’-]+)`, 'gi'); // "2 pair of earrings" = 2 items (each pair is one)
  const TIMES_RE = /(^|[^\w.×x\/"'-])(?:x\s?(\d{1,2})|(\d{1,2})\s?x)(?=$|[\s,.;:)!?])(?!\s*\d)/gi;
  const QTY_RE = /\b(?:qty|quantity)\s*[:#=]?\s*(\d{1,3})\b/gi;
  const VAGUE_RE = new RegExp(`\\b(several|multiple|various|assorted|numerous|a\\s+few|a\\s+bunch\\s+of|bunch\\s+of|a\\s+number\\s+of|lots\\s+of|many)\\s+((?:[a-zà-ÿ'’-]+\\s+){0,3}?)(${NOUNS})\\b`, 'gi');
  // Round 3: four/five-digit counts ("1000 prints") and parts of one item ("2-piece mirror set", "4-piece sectional", "3-panel painting", bare "triptych")
  const BIG_RE = new RegExp(`(^|[^\\w$.,×x/#'"-])(\\d{4,5})\\s+((?:[^\\s,.;:()]+\\s+){0,2}?)(${NOUNS})\\b`, 'gi');
  const NPIECE_RE = new RegExp(`(^|[^\\w$.,×x/#'"-])(\\d{1,2}|${NUM_WORD})[-\\s]?(piece|pc|panel|section)\\b`, 'gi');
  const TRIP_RE = /\b(diptych|triptych)\b/gi;
  const VAGUE_OF_RE = /\b(?:a\s+)?(lot|collection|group)\s+of\b/gi;
  // --- mixed lists ("two mirrors and a sculpture", "a mirror, a painting and a sculpture", "2 mirrors, 1 painting") ---
  // Each part of the list needs its own count: a number or number word, "a/an/one/the/another", "pair of", or a short bare object ("mirror and painting").
  // Mediums that are also pieces (print, photo, drawing...) only count with a number or article, so "Painting, oil on canvas" and "Poster, print" stay single.
  const singular = (w) => { const l = w.toLowerCase(); if (/ies$/.test(l)) return l.replace(/ies$/, 'y'); if (/(ch|sh|x|ss|z)es$/.test(l)) return l.replace(/es$/, ''); if (/ses$/.test(l)) return l.replace(/s$/, ''); return l.replace(/s$/, ''); };
  const NOUN_LIST = NOUNS.split('|');
  const ONE_WORD = NOUN_LIST.filter((n) => !/\s/.test(n) && !/^(works|items|objects|objets|pieces|pcs|signs|maps|plates|panels|frames|plates|textiles|boxes|crates|globes|canvases|canvasses|giclees|giclées)$/.test(n));
  const PLURAL_RE = new RegExp(`^(${NOUN_LIST.filter((n) => !/\s/.test(n)).join('|')})$`, 'i');
  const SINGULAR_SET = new Set(ONE_WORD.map(singular));
  const BARE_OK = new Set('mirror sculpture statue bust painting lamp vase urn bowl figurine mask clock rug chandelier lantern chair stool barstool table nightstand bench ottoman dresser cabinet console desk bookcase planter trunk chest tapestry quilt sconce candlestick sofa couch armchair bed'.split(' '));
  const DET_ONE = /^(a|an|one|the|another|1|un|una)$/i;
  const SEP_RE = /\s*(?:,|;|&|\+|\band\b|\by\b|\bplus\b|\bas well as\b|\balong with\b)\s*/i;
  const LEAD_FILLER = /^(also|then|and|plus|with|including|incl\.?)$/i;
  function listCount(s) {
    const parts = s.replace(/(\d),(\d)/g, '$1$2').split(SEP_RE).map((x) => x.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    let total = 0, counted = 0, unknown = false, generic = false, vagueQ = false;
    for (const part of parts) {
      let words = part.replace(/[()"“”]/g, ' ').split(/\s+/).filter(Boolean);
      while (words.length && LEAD_FILLER.test(words[0])) words.shift();
      if (!words.length) continue;
      let qty = 0, i = 0;
      if (/^pair$/i.test(words[0]) && /^of$/i.test(words[1] || '')) { qty = PAIR_EXCL.test(words[2] || '') ? 1 : 2; i = 2; }
      else if (/^(\d{1,3}|[a-z]+)$/i.test(words[0]) && (toN(words[0]) >= 2 || DET_ONE.test(words[0]) || /^\d{1,3}$/.test(words[0]))) { qty = DET_ONE.test(words[0]) ? 1 : toN(words[0]); i = 1; }
      const rest = words.slice(i); const explicit = i > 0;
      // head noun within 3 describing words, none of them a unit or joiner
      let hit = -1;
      for (let k = 0; k < Math.min(rest.length, 4); k++) { const w = rest[k].replace(/[^\w'’-]/g, ''); if (GAP_STOP.test(w) || /\d/.test(w)) break; const sing = singular(w); if (PLURAL_RE.test(w) || SINGULAR_SET.has(sing) || SINGULAR_SET.has(w.toLowerCase())) { hit = k; break; } }
      if (hit < 0) continue;
      const w = rest[hit].replace(/[^\w'’-]/g, '').toLowerCase(); const isPlural = PLURAL_RE.test(w) && !SINGULAR_SET.has(w);
      if (SUBJECT_NOUN.test((rest[hit + 1] || '').replace(/[^\w'’-]/g, ''))) continue; // "Mirror and vase painting": the vase is what the painting shows, not another piece (round 3d)
      if (GENERIC.test(w)) { generic = true; continue; }
      if (explicit) { if (isPlural && qty === 1) continue; total += qty || 1; counted++; continue; }
      // no number or article
      if (isPlural) { unknown = true; counted++; if (/^(several|many|some|multiple|various|assorted|numerous|few|lots|plenty)$/i.test(rest[0])) vagueQ = true; continue; }
      if (BARE_OK.has(w) && rest.length <= 2) { total += 1; counted++; }
    }
    if (generic || counted < 2) return null; // "Chandelier, 3 pieces": the lead noun is the thing being counted, so the count hits decide
    return { n: unknown ? null : total, min: total, parts: counted, vagueQ };
  }
  const toN = (s) => { const t = String(s).toLowerCase().replace(/\s+/g, ' ').trim(); return /^\d+$/.test(t) ? parseInt(t, 10) : (WORDS[t] || 0); };
  const ONES_RE = new RegExp(`(^|[^\\w$.,×x/#'"-])(1|one)\\s+((?:[a-zà-ÿ'’-]+\\s+){0,2}?)(${[...SINGULAR_SET].filter((w) => !ATTACHED.test(w + 's') && !/^(piece|pc|item|object|objet|work|panel)$/.test(w)).join('|')})\\b`, 'gi');
  const unitAfter = (rest) => /^\s*(?:x|×|by|"|”|''|'|in\b|inch|ft\b|feet|foot|cm\b|mm\b|lb|lbs|kg|%|th\b|st\b|nd\b|rd\b)/i.test(rest);

  // Returns null (looks like one piece) or { n: number|null, text: matched words, kind }. n is null when the count is unclear ("several paintings").
  function detect(desc, opts = {}) {
    try {
      let s = String(desc || '').replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/([a-zà-ÿ\)]),(?=[^\s])/gi, '$1, ').replace(/\s+/g, ' ').trim();
      if (s.length < 4) return null;
      s = s.replace(new RegExp(`\\b(${NUM_WORD})\\s*\\((\\d{1,3})\\)`, 'gi'), (x, w, d) => (toN(w) === Number(d) ? d : x)) // "Three (3) prints"
        .replace(new RegExp(`\\b(\\d{1,3})\\s*\\((${NUM_WORD})\\)`, 'gi'), (x, d, w) => (toN(w) === Number(d) ? d : x)) // "3 (three) prints"
        .replace(new RegExp(`\\b(${NOUNS})\\s*\\((\\d{1,3})\\)`, 'gi'), '$2 $1'); // "prints (3)"
      const skipSets = !!opts.skipSets; // furniture/decor already offers "Set of N" kinds and pairs as one item
      const hits = [];
      let m;
      for (const RE of [COUNT_RE, SING_RE]) {
      RE.lastIndex = 0;
      while ((m = RE.exec(s))) {
        const start = m.index + m[1].length;
        RE.lastIndex = start + m[2].length; // a rejected match must not swallow a later count ("Apollo 13 poster and 2 mirrors")
        const n = toN(m[2]);
        const before = s.slice(Math.max(0, start - 3), start);
        const gapWords = (m[3] || '').trim().split(/\s+/).filter(Boolean);
        if (n < 2) continue;
        if (RE === SING_RE && (n > 20 || !/^\d/.test(m[2]) || !phraseStart(s, start) || gapWords.some((w) => SING_GAP_BAN.test(w)) || hits.some((h) => h.at === start))) continue; // round 3d: a singular noun only counts for "3 framed print" typed as a count (digits, starting a phrase), never "Untitled 3 painting", "Room 2 mirror", "Seven Samurai poster"
        if (NUMWORD_COMPOUND.test(gapWords[0] || '') && !/^\d/.test(m[2])) continue; // "two tone painting(s)", "two sided print": a compound, not a count
        if (/[x×]\s*$/i.test(before) || /\d\s*$/.test(before)) continue; // tail of a size: 10 x 12 prints
        if (unitAfter(s.slice(start + m[2].length))) continue;
        if (gapWords.some((w) => GAP_STOP.test(w) || (/\d/.test(w) && !/^\d+(?:\.\d+)?[x×]\d+(?:\.\d+)?(?:"|”|in)?$/i.test(w)))) continue;
        if (/^(?:model|no\.?|number|#|item|style|size|series|lot|ref)\s*$/i.test(s.slice(Math.max(0, start - 8), start).trim().split(/\s+/).pop() || '')) continue;
        // "with 4 candle sconces", "in 2 frames": parts of one piece, not more pieces
        const before2 = s.slice(0, start).trim().split(/\s+/); const prevWord = (before2.pop() || '').toLowerCase(); const prev2 = (before2.pop() || '').toLowerCase();
        if (/^(with|in|within|inside|has|features|featuring)$/.test(prevWord) && ATTACHED.test(m[4])) continue;
        // "painting of 2 mirrors", "oil painting depicting 5 chairs": what the piece shows, not more pieces
        if (/^(depicting|depicts|showing|shows|portraying|portrays|picturing)$/.test(prevWord) || (prevWord === 'of' && SUBJECT_NOUN.test(prev2))) continue;
        // "N panels" (diptych, triptych, a 3-panel painting): one artwork or separate pieces? The customer answers; never silently 1 or N.
        hits.push({ n, text: s.slice(start, m.index + m[0].length).trim(), kind: /^panels$/i.test(m[4]) ? 'panels' : 'count', at: start });
      }
      }
      SET_RE.lastIndex = 0;
      while ((m = SET_RE.exec(s))) {
        const n = toN(m[2]);
        if (n < 2 || skipSets) continue;
        if (hits.some((h) => h.at >= m.index && h.at <= m.index + m[0].length + 1)) continue; // "set of 3 prints" already counted
        hits.push({ n, text: m[0], kind: 'set', at: m.index });
      }
      if (!skipSets) { PAIR_RE.lastIndex = 0; while ((m = PAIR_RE.exec(s))) { if (s.slice(m.index + m[0].length).trim().split(/\s+/).slice(0, 2).some((w) => PAIR_EXCL.test(w.replace(/[^\w]/g, '')))) continue; hits.push({ n: 2, text: m[0].trim(), kind: 'pair', at: m.index }); } }
      PAIRS_N_RE.lastIndex = 0;
      if (!skipSets) while ((m = PAIRS_N_RE.exec(s))) { const n = toN(m[2]); if (n >= 2 && PAIR_EXCL.test(m[3])) hits.push({ n, text: m[0].slice(m[1].length).trim(), kind: 'pair', at: m.index + m[1].length }); }
      TIMES_RE.lastIndex = 0;
      while ((m = TIMES_RE.exec(s))) {
        const n = toN(m[2] || m[3]);
        const start = m.index + m[1].length;
        if (n < 2) continue;
        if (/(?:\d|ft|feet|foot|in|inch|inches|cm|mm|m|"|”|')\s*$/i.test(s.slice(0, start))) continue;
        if (unitAfter(s.slice(m.index + m[0].length))) continue;
        hits.push({ n, text: s.slice(start, m.index + m[0].length).trim(), kind: 'times', at: start });
      }
      QTY_RE.lastIndex = 0;
      while ((m = QTY_RE.exec(s))) { const n = toN(m[1]); if (n >= 2) hits.push({ n, text: m[0], kind: 'qty', at: m.index }); }
      BIG_RE.lastIndex = 0;
      while ((m = BIG_RE.exec(s))) {
        const start = m.index + m[1].length; const n = toN(m[2]);
        const gapWords = (m[3] || '').trim().split(/\s+/).filter(Boolean);
        const pw = (s.slice(0, start).trim().split(/\s+/).pop() || '').toLowerCase().replace(/[^\w.]/g, '');
        if (/^(circa|c|ca|c\.|ca\.|dated|from|since|year|model|no|ref|item|style|before|after|in|of|the|lot)$/.test(pw)) continue;
        if (unitAfter(s.slice(start + m[2].length))) continue;
        if (gapWords.some((w) => GAP_STOP.test(w) || /\d/.test(w))) continue;
        hits.push({ n, text: s.slice(start, m.index + m[0].length).trim(), kind: 'count', at: start });
      }
      NPIECE_RE.lastIndex = 0;
      while ((m = NPIECE_RE.exec(s))) {
        const start = m.index + m[1].length; const n = toN(m[2]); if (n < 2 || n > 99) continue;
        if (hits.some((h) => Math.abs(h.at - start) < 3)) continue;
        if (unitAfter(s.slice(m.index + m[0].length))) continue;
        if (/^(?:panel|panels)$/i.test(m[3]) && /^\s*(?:folding\s+|room\s+)?(?:screens?|dividers?|doors?|windows?|shutters?|mirrors?|shades?|blinds?|sliders?)\b/i.test(s.slice(m.index + m[0].length))) continue; // "3 panel screen": one folding screen, not three pieces (round 3d)
        hits.push({ n, text: s.slice(start, m.index + m[0].length).trim(), kind: 'panels', noun: /^panel$/i.test(m[3]) ? 'panels' : 'pieces', at: start });
      }
      if (!hits.some((h) => h.kind === 'panels')) {
        TRIP_RE.lastIndex = 0;
        while ((m = TRIP_RE.exec(s))) { const n = /^di/i.test(m[1]) ? 2 : 3; if (!hits.some((h) => h.n === n)) hits.push({ n, text: m[0], kind: 'panels', noun: 'panels', word: true, at: m.index }); }
      }
      // "1 painting 1 mirror": single pieces named one after another are still more than one piece
      const ones = []; ONES_RE.lastIndex = 0;
      while ((m = ONES_RE.exec(s))) {
        const start = m.index + m[1].length;
        if (unitAfter(s.slice(start + m[2].length))) continue;
        const gapWords = (m[3] || '').trim().split(/\s+/).filter(Boolean); if (gapWords.some((w) => GAP_STOP.test(w) || /\d/.test(w))) continue;
        const pw = (s.slice(0, start).trim().split(/\s+/).pop() || '').toLowerCase(); if (/^(with|in|within|inside|has|of|depicting|showing)$/.test(pw)) continue;
        ones.push({ n: 1, text: s.slice(start, m.index + m[0].length).trim(), kind: 'count', at: start });
      }
      if (ones.length >= 2 || (ones.length >= 1 && hits.length >= 1)) hits.push(...ones.filter((o) => !hits.some((h) => Math.abs(h.at - o.at) < 2)));
      let list = listCount(s);
      if (list && list.n == null && !list.vagueQ && hits.length === 1) list = null; // "Family photos, 9 frames": a bare plural next to one counted phrase is a descriptor
      // "Qty 2 prints" is one count, not two: a qty / x2 hit that repeats a counted hit is dropped
      for (let k = hits.length - 1; k >= 0; k--) if ((hits[k].kind === 'qty' || hits[k].kind === 'times') && hits.some((o, j) => j !== k && (o.kind === 'count' || o.kind === 'set' || o.kind === 'panels') && o.n === hits[k].n)) hits.splice(k, 1);
      if (hits.length || list) {
        hits.sort((a, b) => a.at - b.at);
        const sum = hits.reduce((a, h) => a + h.n, 0);
        // Mixed list (different kinds of piece: "two mirrors and a sculpture", "2 mirrors, several chairs"): never one count for identical copies.
        if (list || hits.length >= 2) {
          const known = !list || list.n != null;
          const n = known ? Math.max(sum, list ? list.n : 0) : null;
          return { n, min: Math.max(sum, list ? list.min : 0), text: s.slice(0, 80), kind: 'list', mixed: true, parts: list ? list.parts : hits.length };
        }
        return { n: hits[0].n, text: hits[0].text, kind: hits[0].kind, ...(hits[0].noun ? { noun: hits[0].noun } : {}) };
      }
      VAGUE_RE.lastIndex = 0;
      if ((m = VAGUE_RE.exec(s))) return { n: null, text: m[0].trim(), kind: 'vague' };
      if (!skipSets) { VAGUE_OF_RE.lastIndex = 0; if ((m = VAGUE_OF_RE.exec(s))) return { n: null, text: m[0].trim(), kind: 'vague' }; }
      return null;
    } catch (_) { return null; }
  }

  // ---- team flag (CHECK PIECE COUNT) built from structured checks, so a long description can never push a count or a later piece out ----
  // check: { piece, pieces, choice: 'ignored'|'one'|'joined'|'split', n, min, over, included, cap, partial, desc, valueTbc: [piece numbers] }
  const clip = (t, k) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return k <= 0 ? '' : x.length > k ? x.slice(0, Math.max(1, k - 1)).trimEnd() + '…' : x; };
  const rangeText = (nums) => { const a = [...new Set(nums)].sort((x, y) => x - y); const out = []; for (let i = 0; i < a.length;) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(j > i + 1 ? `${a[i]}-${a[j]}` : a.slice(i, j + 1).join(', ')); i = j + 1; } return out.join(', '); };
  const flagged = (checks) => (Array.isArray(checks) ? checks : []).filter((c) => c && (c.choice === 'ignored' || c.choice === 'one' || c.over > 0 || (c.valueTbc && c.valueTbc.length)));
  // The order must wait for the team (quote path) while a count is unanswered or pieces beyond the cap are not in the order, unless the customer chose a partial booking.
  const needsHold = (checks) => (Array.isArray(checks) ? checks : []).some((c) => c && (c.choice === 'ignored' || (c.over > 0 && !c.partial)));
  // Round 3: what the order actually holds decides, not which button was tapped. A split whose count is still unclear ("several chairs") with fewer than two pieces is
  // unanswered; a split that holds fewer pieces than the text says (the customer lowered the count or removed pieces) is flagged unless they chose to book only those.
  // Round 3c: the shortfall is derived first (from n / a prefilled `over`, and the pieces held), and the label (`short` = COUNT SHORT, else OVER LIMIT) is computed fresh every
  // time from (count, included, total, cap). Nothing the caller passes in (`short`, `over`) can decide the label.
  //  - Main page: the cap (60) is for the whole order. COUNT SHORT = the customer can still fix it by adding pieces: the described count fits under the cap AND the order is below it
  //    (total = pieces in the order; unknown total = judged by the count alone). Otherwise OVER LIMIT.
  //  - Paloma's (opts.perLine): 99 is a per-LINE Qty limit and customers can add lines, so the order total is never compared to 99. A short count is COUNT SHORT (raise the Qty or add
  //    another line); OVER LIMIT only when the count is more than the form offers online (PAL_ONLINE_MAX; the form itself sends 1,000+ to a quote request).
  const PAL_ONLINE_MAX = 999;
  const normalize = (checks, total, opts) => {
    const perLine = !!(opts && opts.perLine);
    const tot = total == null || total === '' || !Number.isFinite(Number(total)) ? null : Number(total);
    return (Array.isArray(checks) ? checks : []).map((c) => {
      if (!c || c.choice !== 'split') return c;
      const o = { ...c }; const inc = Math.max(1, Number(o.included) || Number(o.pieces) || 1);
      const cap = Number(o.cap) || (perLine ? 99 : 60); const n = Number(o.n) > 0 ? Number(o.n) : null;
      const count = n || (Number(o.over) > 0 ? Number(o.over) : 0); // round 3d: the current count (n) is authoritative; a stale larger `over` only stands in when the count is unknown
      o.included = inc; delete o.over; delete o.short;
      if (count >= 2 && inc < count) { // the order holds fewer pieces than the text says
        o.over = count;
        o.short = perLine ? count <= PAL_ONLINE_MAX : (count <= cap && (tot == null || tot < cap));
        if (perLine && !o.short) o.cap = PAL_ONLINE_MAX; // the line limit (99) is not the limit that was exceeded: say "limit 999"
        return o;
      }
      if (n == null) { if (o.partial) return o; if (inc < Math.max(2, o.kind === 'list' ? (o.min || 0) + 1 : (o.min || 0))) o.choice = 'ignored'; }
      return o;
    });
  };
  const priority = (c) => (c.choice === 'ignored' ? 0 : (c.over > 0 && !c.partial) ? 1 : (c.over > 0) ? 3 : (c.valueTbc && c.valueTbc.length) ? 4 : 2);
  function flagLine(checks, opts = {}) {
    const L = opts.label || 'Piece', budget = opts.budget || 480;
    const fl = flagged(checks).map((c, i) => ({ c, i })).sort((a, b) => priority(a.c) - priority(b.c) || a.i - b.i).map((x) => x.c);
    const sug = (c) => (c.n ? String(c.over || c.n) : c.min >= 2 ? `at least ${c.min}` : 'more than one');
    const one = (c, q) => {
      const where = `${L} ${c.piece}${c.pieces > 1 ? `-${c.piece + c.pieces - 1}` : ''}`; const quote = q > 0 ? `: '${clip(c.desc, q)}'` : '';
      const out = [];
      if (c.choice === 'ignored') out.push(`NOT ANSWERED: ${where} customer went past the piece-count notice (text looks like ${sug(c)}); order held as a quote${quote}`);
      else if (c.choice === 'one') out.push(`KEPT AS ONE: ${where} customer confirmed 1 piece; text looks like ${sug(c)}${quote}`);
      if (c.over > 0 && c.short) out.push(`COUNT SHORT: ${where} text says ${c.over}, order has ${c.included}; ${c.over - c.included} not included, ${c.partial ? 'customer chose to book only these' : 'order held as a quote'}${quote}`);
      else if (c.over > 0) out.push(`OVER LIMIT: ${where} customer asked for ${c.over}, order has ${c.included} (limit ${c.cap}); ${c.over - c.included} not included, ${c.partial ? 'customer chose to book only these' : 'order held as a quote'}${quote}`);
      if (c.valueTbc && c.valueTbc.length) out.push(`VALUE TBC: ${L.toLowerCase()}s ${rangeText(c.valueTbc)} have no declared value (customer gave a total only)`);
      return out.join('; ');
    };
    for (const q of [80, 40, 20, 0]) { const t = fl.map((c) => one(c, q)).join('; '); if (t.length <= budget) return t; }
    // Many notices: group by kind of flag, so the unanswered and over-limit ones can never be pushed out by a long list. The full per-piece detail is saved on the order.
    const groups = [
      ['NOT ANSWERED', (c) => c.choice === 'ignored', (c) => ''],
      ['OVER LIMIT / COUNT SHORT (held)', (c) => c.choice !== 'ignored' && c.over > 0 && !c.partial, (c) => `${c.n || c.over}`],
      ['BOOKING ONLY PART (customer chose)', (c) => c.over > 0 && c.partial, (c) => `${c.over}`],
      ['KEPT AS ONE', (c) => c.choice === 'one', (c) => ''],
      ['VALUE TBC', (c) => c.valueTbc && c.valueTbc.length, (c) => ''],
    ];
    const parts = groups.map(([name, test, ask]) => { const m = fl.filter(test); if (!m.length) return ''; const asks = ask(m[0]) ? ` (asked for ${[...new Set(m.map(ask))].slice(0, 6).join(', ')})` : ''; return `${name}: ${L.toLowerCase()}s ${rangeText(m.map((c) => c.piece))}${asks}`; }).filter(Boolean);
    return clip(parts.join('; ') + '; many notices, see order checks', budget + 100);
  }
  return { detect, flagLine, flagged, needsHold, normalize, rangeText, PAL_ONLINE_MAX };
});
