import { requireValue } from '../floor/plan.js';
import { checksum } from './pages.js';

function equal(a, b) {
  return checksum(a) === checksum(b);
}

const aspects = {
  position: piece => piece.box,
  rotation: piece => piece.angle,
  lighting: piece => [piece.lamp, piece.light],
  signage: piece => piece.sign,
  rendition: piece => [piece.quality, piece.image],
};

function summary(entry) {
  return { number: entry.number, title: entry.title, locale: entry.locale,
    revision: entry.revision, digest: entry.digest };
}

function excerpt(piece) {
  return {
    title: piece.sign.title, text: piece.sign.content,
    box: piece.box, angle: piece.angle,
    quality: piece.quality, lamp: piece.lamp, light: piece.light,
  };
}

export function differences(before, after) {
  requireValue(before.number !== after.number, 'compare', '请选择不同展本');
  requireValue(before.locale === after.locale, 'compare', '展本比较须使用同一语言');
  const first = new Map(before.pieces.map(row => [row.id, row]));
  const next = new Map(after.pieces.map(row => [row.id, row]));
  const ids = new Set([...first.keys(), ...next.keys()]);
  const changes = [];
  for (const id of ids) {
    const left = first.get(id);
    const right = next.get(id);
    if (!left || !right) {
      changes.push({ id, kind: left ? 'removed' : 'added', aspects: [],
        before: left ? excerpt(left) : null, after: right ? excerpt(right) : null });
      continue;
    }
    const altered = Object.entries(aspects).filter(([, field]) => !equal(field(left), field(right)));
    if (altered.length) {
      changes.push({ id, kind: 'updated', aspects: altered.map(([name]) => name),
        before: excerpt(left), after: excerpt(right) });
    }
  }
  return { before: summary(before), after: summary(after), renamed: before.title !== after.title, changes };
}
