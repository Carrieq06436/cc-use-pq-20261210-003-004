import { inspect, validatePlace } from './plan.js';
import { hall } from './space.js';

function distance(origin, result) {
  return Math.abs(origin.x - result.x) + Math.abs(origin.y - result.y);
}

function rank(anchor, a, b) {
  return (a.angle !== anchor.angle) - (b.angle !== anchor.angle) ||
    distance(anchor, a) - distance(anchor, b) || a.y - b.y || a.x - b.x;
}

export function suggestions(draft, raw) {
  const anchor = validatePlace(raw);
  const existing = draft.pieces.filter(item => item.id !== anchor.id);
  const examined = inspect({ ...draft, pieces: [...existing, anchor] });
  const current = examined.pieces.find(item => item.id === anchor.id);
  const movable = new Set(['bounds', 'clearance', 'overlap', 'light', 'label-word', 'label-space']);
  const fixed = current.issues.filter(issue => !movable.has(issue.code));
  if (fixed.length) return { revision: draft.revision, fixed, candidates: [] };
  const candidates = [];
  for (const angle of [0, 90]) {
    for (let y = 0; y < hall.rows; y++) {
      for (let x = 0; x < hall.columns; x++) {
        if (x === anchor.x && y === anchor.y && angle === anchor.angle) continue;
        const candidate = { ...anchor, x, y, angle };
        const checked = inspect({ ...draft, pieces: [...existing, candidate] }).pieces.find(item =>
          item.id === anchor.id);
        if (!checked.issues.length) {
          candidates.push({ x, y, angle, box: checked.box, light: checked.light, signRows: checked.sign.rows });
        }
      }
    }
  }
  candidates.sort((a, b) => rank(anchor, a, b));
  return { revision: draft.revision, fixed, candidates: candidates.slice(0, 5) };
}
