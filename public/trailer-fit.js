/* CAD 14-ft enclosed trailer clearance (Chad). Shared by the browser (window.CADTrailerFit) and the server (require).
 * Paintings, wall art, mirrors, and travel frames always travel upright, never flat.
 * Weight is never part of this check: a heavy piece that fits still books; only dimensions can trip this gate. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.CADTrailerFit = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const TRAILER = {
    name: '14-foot enclosed trailer',
    interiorHeightIn: 90,
    interiorWidthIn: 81,
    interiorLengthIn: 167,
    doorHeightIn: 86,
    doorWidthIn: 75,
  };
  // Door opening is the tighter constraint for getting a piece in (about 4 in lower than interior height).
  const VERTICAL_IN = TRAILER.doorHeightIn;
  const DOOR_WIDTH_IN = TRAILER.doorWidthIn;
  const LENGTH_IN = TRAILER.interiorLengthIn;
  const INTERIOR_WIDTH_IN = TRAILER.interiorWidthIn;
  const INTERIOR_HEIGHT_IN = TRAILER.interiorHeightIn;

  const UPRIGHT_TYPES = ['painting', 'photograph', 'mirror', 'wallart'];
  const HUNG_DECOR = ['Wall Decor', 'Wall sculptures', 'Tapestries & textiles', 'Mirror'];
  const CLIENT_NOTE = 'Due to its size, this piece requires a custom quote. Our team will review the details and send you a quote. Nothing is charged until you authorize payment.';
  const CLIENT_NOTE_PLURAL = 'Due to their size, one or more pieces require a custom quote. Our team will review the details and send you a quote. Nothing is charged until you authorize payment.';
  const QUOTE_NOTE = CLIENT_NOTE_PLURAL;
  function clientNote(orderOrCount) {
    const n = typeof orderOrCount === 'number'
      ? orderOrCount
      : (Array.isArray(orderOrCount && orderOrCount.items) ? orderOrCount.items.filter(Boolean).length : 1);
    return n > 1 ? CLIENT_NOTE_PLURAL : CLIENT_NOTE;
  }

  const DEC_RX = /^(\d+(\.\d+)?|\.\d+)$/;
  function parseDim(raw) {
    let t;
    if (typeof raw === 'number') { if (!Number.isFinite(raw)) return null; t = String(raw); }
    else if (typeof raw === 'string') t = raw.trim();
    else return null;
    if (!DEC_RX.test(t)) return null;
    const n = Number(t);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  function dimsOf(it) {
    const w = parseDim((it || {}).w), h = parseDim((it || {}).h), d = parseDim((it || {}).d);
    if (w == null || h == null || d == null) return null;
    return { w, h, d };
  }
  const isMirror = (it) => {
    const t = (it && it.type) || 'painting';
    return t === 'mirror' || (t === 'decor' && it.furnitureKind === 'Mirror');
  };
  function travelsUpright(it) {
    if (!it) return false;
    const t = it.type || 'painting';
    if (UPRIGHT_TYPES.includes(t) || isMirror(it)) return true;
    if (t === 'decor' && HUNG_DECOR.includes(it.furnitureKind || '')) return true;
    const desc = String(it.description || '');
    return /travel\s*frame/i.test(desc);
  }
  function fitsSorted(sides, box) {
    const a = sides.slice().sort((x, y) => x - y);
    const b = box.slice().sort((x, y) => x - y);
    return a[0] <= b[0] && a[1] <= b[1] && a[2] <= b[2];
  }
  // Wall pieces stand on the longer face edge, so the shorter of width/height is the vertical dimension.
  function fitsUpright(dims) {
    const vertical = Math.min(dims.w, dims.h);
    const along = Math.max(dims.w, dims.h);
    const depth = dims.d;
    if (vertical > VERTICAL_IN) return false;
    if (vertical > INTERIOR_HEIGHT_IN) return false;
    if (along > LENGTH_IN) return false;
    if (depth > DOOR_WIDTH_IN) return false;
    if (depth > INTERIOR_WIDTH_IN) return false;
    return true;
  }
  // Sculpture, furniture, and other pieces may be oriented to fit the door and the interior envelope.
  function fitsEnvelope(dims) {
    const sides = [dims.w, dims.h, dims.d];
    const sorted = sides.slice().sort((x, y) => x - y);
    if (!(sorted[0] <= DOOR_WIDTH_IN && sorted[1] <= VERTICAL_IN)) return false;
    return fitsSorted(sides, [INTERIOR_WIDTH_IN, INTERIOR_HEIGHT_IN, LENGTH_IN]);
  }
  function pieceFits(it) {
    const dims = dimsOf(it);
    if (!dims) return true; // incomplete sizes are handled by the existing dimension checks
    return travelsUpright(it) ? fitsUpright(dims) : fitsEnvelope(dims);
  }
  function pieceNeedsCustomQuote(it) {
    return !pieceFits(it);
  }
  function orderNeedsCustomQuote(order) {
    if (!order) return false;
    const svc = order.service || 'pickup_delivery';
    if (svc === 'install_only' || svc === 'crating_shipping') return false;
    const items = Array.isArray(order.items) ? order.items : [];
    return items.some((it) => it && pieceNeedsCustomQuote(it));
  }
  function unfitPieces(order) {
    const items = Array.isArray(order && order.items) ? order.items : [];
    return items.map((it, i) => (it && pieceNeedsCustomQuote(it) ? i : -1)).filter((i) => i >= 0);
  }

  return {
    TRAILER, VERTICAL_IN, DOOR_WIDTH_IN, LENGTH_IN, CLIENT_NOTE, CLIENT_NOTE_PLURAL, QUOTE_NOTE, clientNote,
    parseDim, dimsOf, travelsUpright, pieceFits, pieceNeedsCustomQuote, orderNeedsCustomQuote, unfitPieces,
  };
});
