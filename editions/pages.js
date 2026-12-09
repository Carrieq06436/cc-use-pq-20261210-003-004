import { createHash } from 'node:crypto';
import { fabric } from '../weave/catalog.js';
import { hall } from '../floor/space.js';
import { inspect, requireValue } from '../floor/plan.js';

export function checksum(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function imageFor(row, quality) {
  if (quality === 'detail') return { repeat: row.repeat, colors: row.colors };
  const repeat = row.repeat.filter((_, index) => index % 2 === 0)
    .map(line => [...line].filter((_, index) => index % 2 === 0).join(''));
  return { repeat, colors: row.colors };
}

export function freezeEdition(draft, number, publishedAt) {
  const checked = inspect(draft);
  requireValue(checked.canPublish, 'unready', '请处理展位核对结果后再发布', 422,
    checked.pieces.flatMap(row => row.issues.map(issue => ({ id: row.id, ...issue }))));
  const pieces = checked.pieces.map(item => ({
    id: item.id, box: item.box, angle: item.angle, quality: item.quality,
    lamp: item.lamp, light: item.light, sign: item.sign.lines, contrast: item.contrast,
    image: imageFor(fabric(item.id), item.quality),
  }));
  const body = { number, revision: draft.revision, publishedAt, title: draft.title,
    locales: draft.locales, hall, pieces };
  return { ...body, digest: checksum(body) };
}

export function certify(snapshot) {
  const { digest, ...body } = snapshot;
  requireValue(typeof digest === 'string' && digest === checksum(body),
    'storage', '展本校验和不一致', 500);
  return snapshot;
}

export function publicEdition(snapshot, locale) {
  certify(snapshot);
  requireValue(snapshot.locales.includes(locale), 'locale', '这一版本未发布所选语言', 404);
  const { number, revision, publishedAt, title, locales, hall, digest } = snapshot;
  return {
    number, revision, publishedAt, title, locales, hall, digest, locale,
    pieces: snapshot.pieces.map(({ sign, ...item }) => ({ ...item, sign: sign[locale] })),
  };
}

export function receipt(snapshot) {
  return { number: snapshot.number, revision: snapshot.revision, publishedAt: snapshot.publishedAt,
    title: snapshot.title, locales: snapshot.locales, count: snapshot.pieces.length, digest: snapshot.digest };
}
