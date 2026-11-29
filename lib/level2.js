/**
 * Install Level 2 tagging for the team schedule and team alerts only.
 * Never put staff names or "Level 2" on customer-facing copy.
 *
 * Chad (Nov 28 2026): a ladder or a Z-bar install alone is not Level 2.
 *   - "LEVEL 2 (Max must go with Alex)" when two or more factors are present
 *     (ladder or Z-bar combined with at least one other factor, or any two+ factors).
 *   - "Possible Level 2 — review" when exactly one factor is present, so the team checks.
 *   - No tag when none of the factors apply.
 *
 * Factors are unique types, unioned across hanging / install pieces on the order:
 *   ladder              — hangHeight is "higher", or hangWhere is "high"
 *                         (higher than eye level; stool or ladder needed).
 *                         mantel / stairwell are not also counted as "ladder"
 *                         unless hangHeight is higher or hangWhere is high.
 *   zbar_install        — hardware is needs_zbar (a Z-bar still has to be installed).
 *                         Already-installed z-bar (hardware "zbar") is hanging labor only.
 *   over_72             — any side (width, height, or depth) over 72 inches
 *   stairwell_or_mantel — hangWhere is stairwell or mantel
 *   heavy_frame         — frameType is "large" (large / heavy / ornate)
 *   custom_placement    — hangWhere is "other"
 *   custom_hang         — chandelier or sconces (quote-hang kinds)
 */
const config = require('../config');

const FACTOR_LABELS = {
  ladder: 'ladder',
  zbar_install: 'Z-bar install',
  over_72: 'piece over 72 in',
  stairwell_or_mantel: 'hanging over a stairwell or mantel',
  heavy_frame: 'big / heavy frame',
  custom_placement: 'custom hang placement',
  custom_hang: 'chandelier or sconces',
};

const TEAM_LEVEL2 = 'LEVEL 2 (Max must go with Alex)';
const TEAM_POSSIBLE = 'Possible Level 2 — review';

const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
const side = (it, k) => num(it && it[k]);
const over72 = (it) => Math.max(side(it, 'w'), side(it, 'h'), side(it, 'd')) > 72;
const hangKind = (it) => String((it && (it.furnitureKind || it.kind || it.description)) || '');
const quoteHangKinds = () => {
  const fromCfg = ((((config.scheduling || {}).helperRules || {}).installProxy || {}).quoteHangKinds) || ['Chandelier', 'Sconces'];
  return fromCfg.map((k) => String(k).toLowerCase());
};

function factorKeysForItem(it) {
  if (!it) return [];
  const keys = [];
  const where = String(it.hangWhere || '');
  const height = String(it.hangHeight || '');
  const hw = String(it.hardware || '');
  if (height === 'higher' || where === 'high') keys.push('ladder');
  if (hw === 'needs_zbar') keys.push('zbar_install');
  if (over72(it)) keys.push('over_72');
  if (where === 'stairwell' || where === 'mantel') keys.push('stairwell_or_mantel');
  if (String(it.frameType || '') === 'large') keys.push('heavy_frame');
  if (where === 'other') keys.push('custom_placement');
  const kind = hangKind(it).toLowerCase();
  if (quoteHangKinds().some((k) => kind === k || kind.includes(k))) keys.push('custom_hang');
  return keys;
}

function factors(order) {
  const set = new Set();
  for (const it of (order && order.items) || []) factorKeysForItem(it).forEach((k) => set.add(k));
  const keys = [...set];
  return keys.map((key) => ({ key, label: FACTOR_LABELS[key] || key }));
}

function tag(order) {
  const list = factors(order);
  if (!list.length) return null;
  const labels = list.map((f) => f.label);
  const level = list.length >= 2 ? 'level2' : 'possible';
  const headline = level === 'level2' ? TEAM_LEVEL2 : TEAM_POSSIBLE;
  const note = `${headline}: ${labels.join(' + ')}`;
  return { level, factors: list, labels, headline, note };
}

module.exports = { tag, factors, factorKeysForItem, FACTOR_LABELS, TEAM_LEVEL2, TEAM_POSSIBLE };
