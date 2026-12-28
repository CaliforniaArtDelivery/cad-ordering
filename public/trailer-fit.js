/* CAD 14-ft enclosed trailer clearance (Chad, Dec 2026).
 * Paintings, wall art, mirrors, and travel frames always travel vertically.
 * Shared by the browser (window.CADTrailerFit) and the server (require).
 * Dimensions only: weight never enters this check. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.CADTrailerFit = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const TRAILER = {
    interiorHeightIn: 90,
    interiorWidthIn: 81,
    interiorLengthIn: 167, // along the sidewalls (v-nose tip is longer; usable length is 167)
    doorHeightIn: 86,
    doorWidthIn: 75,
  };
  const VERTICAL_TYPES = ['painting', 'photograph', 'mirror', 'wallart'];
  const VERTICAL_DECOR = ['Wall Decor', 'Wall sculptures', 'Tapestries & textiles', 'Mirror'];
  const QUOTE_NOTE = 'This piece exceeds our standard van and trailer dimensions, so our team needs to review the options and provide a custom quote. Nothing is charged until you approve that quote.';
  const CLIENT_TITLE = 'This piece needs a custom quote.';
  const CLIENT_BODY = 'It is larger than our standard van and enclosed trailer can carry, so we can’t book it instantly. Continue and our team will review the options and send you a custom quote.';

  const parseDim = (raw) => {
    if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
    if (typeof raw !== 'string' && typeof raw !== 'number') {
      if (raw == null) return null;
    }
    const t = String(raw ?? '').trim();
    if (!/^(\d+(\.\d+)?|\.\d+)$/.test(t)) return null;
    const n = Number(t);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const dimsOf = (it) => {
    const w = parseDim((it || {}).w), h = parseDim((it || {}).h), d = parseDim((it || {}).d);
    return w && h && d ? { w, h, d } : null;
  };
  const isTravelFrame = (it) => /travel\s*frame/i.test(String((it && (it.description || it.furnitureKind || it.type)) || ''));
  const isMirror = (it) => (it && it.type) === 'mirror' || ((it && it.type) === 'decor' && it.furnitureKind === 'Mirror');
  // CAD always transports these upright, never flat.
  const travelsVertical = (it) => {
    if (!it) return false;
    if (isTravelFrame(it) || isMirror(it)) return true;
    const t = it.type || 'painting';
    if (VERTICAL_TYPES.includes(t)) return true;
    if (t === 'decor' && VERTICAL_DECOR.includes(it.furnitureKind)) return true;
    return false;
  };
  const fitsOpening = (a, b, openH, openW) => (a <= openH && b <= openW) || (a <= openW && b <= openH);
  // Free orientation: one side along the trailer length, the other two through the rear door and inside.
  const fitsFree = (w, h, d, t = TRAILER) => {
    const dims = [w, h, d];
    for (let i = 0; i < 3; i++) {
      const length = dims[i], a = dims[(i + 1) % 3], b = dims[(i + 2) % 3];
      if (length > t.interiorLengthIn) continue;
      if (!fitsOpening(a, b, t.interiorHeightIn, t.interiorWidthIn)) continue;
      if (!fitsOpening(a, b, t.doorHeightIn, t.doorWidthIn)) continue;
      return true;
    }
    return false;
  };
  // Upright: the shorter of width/height is the standing height (the piece can be turned in its plane).
  // The longer side runs along the trailer; depth sits across the interior width. Long side is not
  // limited by the 75" door width: crews angle large but still-upright pieces through the rear doors
  // (a 72" × 95" painting still books).
  const fitsVertical = (w, h, d, t = TRAILER) => {
    const short = Math.min(w, h), long = Math.max(w, h);
    if (short > t.doorHeightIn || short > t.interiorHeightIn) return false;
    if (long > t.interiorLengthIn) return false;
    if (d > t.interiorWidthIn) return false;
    return true;
  };
  const pieceFits = (it, trailer = TRAILER) => {
    const dims = dimsOf(it);
    if (!dims) return true; // incomplete size is handled by the existing dimension checks
    const { w, h, d } = dims;
    if (travelsVertical(it)) return fitsVertical(w, h, d, trailer) && fitsFree(w, h, d, trailer);
    return fitsFree(w, h, d, trailer);
  };
  const pieceNeedsQuote = (it, trailer = TRAILER) => !pieceFits(it, trailer);
  const serviceUsesTrailer = (service) => service !== 'install_only' && service !== 'crating_shipping';
  const orderNeedsQuote = (order, trailer = TRAILER) => {
    if (!order || !serviceUsesTrailer(order.service || 'pickup_delivery')) return false;
    return (order.items || []).some((it) => pieceNeedsQuote(it, trailer));
  };

  return {
    TRAILER, VERTICAL_TYPES, QUOTE_NOTE, CLIENT_TITLE, CLIENT_BODY,
    parseDim, dimsOf, travelsVertical, pieceFits, pieceNeedsQuote, serviceUsesTrailer, orderNeedsQuote,
    fitsVertical, fitsFree,
  };
});
