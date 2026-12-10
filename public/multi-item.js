/* CAD multi-item check (Dec 9 2026). One piece's description that names several items ("15 oil paintings", "set of 3 prints")
 * gets a soft prompt to split it into separate pieces, since every piece is priced and protected on its own.
 * Dec 9 2026 (fixes): mixed lists ("two mirrors and a sculpture" = 3), and fewer false positives ("with 4 sconces", "in 2 frames", "Diptych 2 panels").
 * Pure text check, no DOM. Shared by the browser (window.CADMulti) and node tests (require). Sizes, years, prices and model numbers are ignored. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.CADMulti = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, dozen: 12, 'a dozen': 12, 'a couple': 2, 'a couple of': 2, 'couple of': 2 };
  const NOUNS = 'paintings|pieces|pcs|prints|photos|photographs|pictures|works|artworks|artwork pieces|canvases|canvasses|frames|framed pieces|mirrors|sculptures|statues|busts|items|posters|drawings|sketches|lithographs|etchings|serigraphs|watercolors|watercolours|engravings|giclees|giclées|panels|plates|platters|tapestries|textiles|rugs|chairs|stools|barstools|tables|nightstands|lamps|sconces|vases|urns|pots|bowls|boxes|crates|ceramics|figurines|objects|objets|masks|pieces of art|art pieces|wall pieces|wall hangings|weavings|quilts|maps|signs|clocks|benches|ottomans|dressers|cabinets|consoles|desks|shelves|bookcases|planters|lanterns|candlesticks|candelabras|chandeliers|globes|trunks|chests';
  const NUM_WORD = Object.keys(WORDS).sort((a, b) => b.length - a.length).map((w) => w.replace(/ /g, '\\s+')).join('|');
  // Up to 3 describing words between the count and the noun ("15 large framed oil paintings"). Never units or joiners.
  const ATTACHED = /^(frames|panels|sconces|shelves)$/i; // parts of one piece when they follow with/in
  const GAP_STOP = /^(x|by|in|inch|inches|ft|feet|foot|cm|mm|m|lb|lbs|pounds|kg|of|and|or|with|for|on|at|to|from|per|each|year|years|yr|yrs|old|tall|wide|deep|high|long|percent|dollars|usd|k|th|st|nd|rd)$/i;
  const COUNT_RE = new RegExp(`(^|[^\\w$.,×x/#'"-])(\\d{1,3}|${NUM_WORD})\\s+((?:[^\\s,.;:()]+\\s+){0,3}?)(${NOUNS})\\b`, 'gi');
  const SET_RE = /\b(set|lot|group|series|collection|suite)\s+of\s+(\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\b/gi;
  const PAIR_RE = /\b(?:a\s+)?pair\s+of\b/gi;
  const TIMES_RE = /(^|[^\w.×x\/"'-])(?:x\s?(\d{1,2})|(\d{1,2})\s?x)(?=$|[\s,.;:)!?])(?!\s*\d)/gi;
  const QTY_RE = /\b(?:qty|quantity)\s*[:#=]?\s*(\d{1,3})\b/gi;
  const VAGUE_RE = new RegExp(`\\b(several|multiple|various|assorted|numerous|a\\s+few|a\\s+bunch\\s+of|bunch\\s+of|a\\s+number\\s+of|lots\\s+of|many)\\s+((?:[a-zà-ÿ'’-]+\\s+){0,3}?)(${NOUNS})\\b`, 'gi');
  const VAGUE_OF_RE = /\b(?:a\s+)?(lot|collection|group)\s+of\b/gi;
  // --- mixed lists ("two mirrors and a sculpture", "a mirror, a painting and a sculpture", "2 mirrors, 1 painting") ---
  // Each part of the list needs its own count: a number or number word, "a/an/one/the/another", "pair of", or a short bare object ("mirror and painting").
  // Mediums that are also pieces (print, photo, drawing...) only count with a number or article, so "Painting, oil on canvas" and "Poster, print" stay single.
  const singular = (w) => { const l = w.toLowerCase(); if (/ies$/.test(l)) return l.replace(/ies$/, 'y'); if (/(ch|sh|x|ss|z)es$/.test(l)) return l.replace(/es$/, ''); if (/ses$/.test(l)) return l.replace(/s$/, ''); return l.replace(/s$/, ''); };
  const NOUN_LIST = NOUNS.split('|');
  const ONE_WORD = NOUN_LIST.filter((n) => !/\s/.test(n) && !/^(works|items|objects|objets|pieces|pcs|signs|maps|plates|panels|frames|plates|textiles|boxes|crates|globes|canvases|canvasses|giclees|giclées)$/.test(n));
  const PLURAL_RE = new RegExp(`^(${NOUN_LIST.filter((n) => !/\s/.test(n)).join('|')})$`, 'i');
  const SINGULAR_SET = new Set(ONE_WORD.map(singular));
  const BARE_OK = new Set('mirror sculpture statue bust painting lamp vase urn bowl figurine mask clock rug chandelier lantern chair stool barstool table nightstand bench ottoman dresser cabinet console desk bookcase planter trunk chest tapestry quilt sconce candlestick'.split(' '));
  const DET_ONE = /^(a|an|one|the|another|1)$/i;
  const SEP_RE = /\s*(?:,|;|&|\+|\band\b|\bplus\b|\bas well as\b|\balong with\b)\s*/i;
  const LEAD_FILLER = /^(also|then|and|plus|with|including|incl\.?)$/i;
  function listCount(s) {
    const parts = s.replace(/(\d),(\d)/g, '$1$2').split(SEP_RE).map((x) => x.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    let total = 0, counted = 0, unknown = false;
    for (const part of parts) {
      let words = part.replace(/[()"“”]/g, ' ').split(/\s+/).filter(Boolean);
      while (words.length && LEAD_FILLER.test(words[0])) words.shift();
      if (!words.length) continue;
      let qty = 0, i = 0;
      if (/^pair$/i.test(words[0]) && /^of$/i.test(words[1] || '')) { qty = 2; i = 2; }
      else if (/^(\d{1,3}|[a-z]+)$/i.test(words[0]) && (toN(words[0]) >= 2 || DET_ONE.test(words[0]) || /^\d{1,3}$/.test(words[0]))) { qty = DET_ONE.test(words[0]) ? 1 : toN(words[0]); i = 1; }
      const rest = words.slice(i); const explicit = i > 0;
      // head noun within 3 describing words, none of them a unit or joiner
      let hit = -1;
      for (let k = 0; k < Math.min(rest.length, 4); k++) { const w = rest[k].replace(/[^\w'’-]/g, ''); if (GAP_STOP.test(w) || /\d/.test(w)) break; const sing = singular(w); if (PLURAL_RE.test(w) || SINGULAR_SET.has(sing) || SINGULAR_SET.has(w.toLowerCase())) { hit = k; break; } }
      if (hit < 0) continue;
      const w = rest[hit].replace(/[^\w'’-]/g, '').toLowerCase(); const isPlural = PLURAL_RE.test(w) && !SINGULAR_SET.has(w);
      if (explicit) { if (isPlural && qty === 1) continue; total += qty || 1; counted++; continue; }
      // no number or article
      if (isPlural) { unknown = true; counted++; continue; }
      if (BARE_OK.has(w) && rest.length <= 2) { total += 1; counted++; }
    }
    if (counted < 2) return null;
    return { n: unknown ? null : total, parts: counted };
  }
  const toN = (s) => { const t = String(s).toLowerCase().replace(/\s+/g, ' ').trim(); return /^\d+$/.test(t) ? parseInt(t, 10) : (WORDS[t] || 0); };
  const unitAfter = (rest) => /^\s*(?:x|×|by|"|”|''|'|in\b|inch|ft\b|feet|foot|cm\b|mm\b|lb|lbs|kg|%|th\b|st\b|nd\b|rd\b)/i.test(rest);

  // Returns null (looks like one piece) or { n: number|null, text: matched words, kind }. n is null when the count is unclear ("several paintings").
  function detect(desc, opts = {}) {
    try {
      const s = String(desc || '').replace(/\s+/g, ' ').trim();
      if (s.length < 4) return null;
      const skipSets = !!opts.skipSets; // furniture/decor already offers "Set of N" kinds and pairs as one item
      const hits = [];
      let m;
      COUNT_RE.lastIndex = 0;
      while ((m = COUNT_RE.exec(s))) {
        const start = m.index + m[1].length;
        const n = toN(m[2]);
        const before = s.slice(Math.max(0, start - 3), start);
        const gapWords = (m[3] || '').trim().split(/\s+/).filter(Boolean);
        if (n < 2 || n > 200) continue;
        if (/[x×]\s*$/i.test(before) || /\d\s*$/.test(before)) continue; // tail of a size: 10 x 12 prints
        if (unitAfter(s.slice(start + m[2].length))) continue;
        if (gapWords.some((w) => GAP_STOP.test(w) || (/\d/.test(w) && !/^\d+(?:\.\d+)?[x×]\d+(?:\.\d+)?(?:"|”|in)?$/i.test(w)))) continue;
        if (/^(?:model|no\.?|number|#|item|style|size|series|lot|ref)\s*$/i.test(s.slice(Math.max(0, start - 8), start).trim().split(/\s+/).pop() || '')) continue;
        // "with 4 candle sconces", "in 2 frames": parts of one piece, not more pieces
        const prevWord = (s.slice(0, start).trim().split(/\s+/).pop() || '').toLowerCase();
        if (/^(with|in|within|inside|has|features|featuring)$/.test(prevWord) && ATTACHED.test(m[4])) continue;
        // "Diptych 2 panels", "Triptych, 3 panels": the panels of one artwork
        const pt = s.match(/\b(di|tri|quadri|poly)ptych\b/i);
        if (pt && /^(panels|sections|parts)$/i.test(m[4]) && (/^poly$/i.test(pt[1]) || n === ({ di: 2, tri: 3, quadri: 4 })[pt[1].toLowerCase()])) continue;
        hits.push({ n, text: s.slice(start, m.index + m[0].length).trim(), kind: 'count', at: start });
      }
      SET_RE.lastIndex = 0;
      while ((m = SET_RE.exec(s))) {
        const n = toN(m[2]);
        if (n < 2 || skipSets) continue;
        if (hits.some((h) => h.at >= m.index && h.at <= m.index + m[0].length + 1)) continue; // "set of 3 prints" already counted
        hits.push({ n, text: m[0], kind: 'set', at: m.index });
      }
      if (!skipSets) { PAIR_RE.lastIndex = 0; while ((m = PAIR_RE.exec(s))) hits.push({ n: 2, text: m[0].trim(), kind: 'pair', at: m.index }); }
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
      const list = listCount(s);
      if (hits.length) {
        hits.sort((a, b) => a.at - b.at);
        let n = hits.reduce((a, h) => a + h.n, 0);
        if (list && list.n && list.n > n) n = list.n; // "2 mirrors, 1 painting": the lone "1 painting" is a piece too
        return { n: Math.min(n, 200), text: hits.map((h) => h.text).join(', '), kind: hits[0].kind };
      }
      if (list) return list.n ? { n: Math.min(list.n, 200), text: s.slice(0, 80), kind: 'list' } : { n: null, text: s.slice(0, 80), kind: 'vague' };
      VAGUE_RE.lastIndex = 0;
      if ((m = VAGUE_RE.exec(s))) return { n: null, text: m[0].trim(), kind: 'vague' };
      if (!skipSets) { VAGUE_OF_RE.lastIndex = 0; if ((m = VAGUE_OF_RE.exec(s))) return { n: null, text: m[0].trim(), kind: 'vague' }; }
      return null;
    } catch (_) { return null; }
  }
  return { detect };
});
