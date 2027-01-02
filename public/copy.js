(function (root) {
  const COPY = {
    OUT_OF_STATE_NOTE: 'Pickups and deliveries outside California are custom quoted as Shipping. Within California we always provide white glove delivery. Our shipping team prices your job and emails you a quote; nothing is charged until you authorize payment.',
    UNKNOWN_KIND_NOTE: 'We don’t have a set price for this item type yet, so it needs a custom quote. Nothing is charged until you authorize payment.',
    HEAVY_WALL_NOTE: 'Wall pieces of 300 lb and over need a custom quote. Nothing is charged until you authorize payment.',
    HEAVY_WALL_NOTE_CAD: 'Wall pieces of 300 lb and over need a custom quote. Nothing is charged until you authorize payment.',
    HANG_HEIGHT_NOTE: 'Installation height is measured to the top of the piece and added to the installation price.',
    HANG_HEIGHT_NEEDED_NOTE: 'Install height needed for an exact quote.',
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = COPY;
  if (root) root.CADCopy = COPY;
})(typeof window !== 'undefined' ? window : null);
