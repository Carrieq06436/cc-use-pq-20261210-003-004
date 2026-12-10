import { rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openLedger } from '../editions/ledger.js';
import { inspect } from '../floor/plan.js';
import { intersects } from '../floor/space.js';
import { fabric } from '../weave/catalog.js';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '..');
export const DEFAULT_DB = resolve(REPO_ROOT, 'var', 'exhibits.sqlite3');

// 争议对照的前两本：第 1 本仅发行中文，回水纹在左墙旧格位且展签较长；
// 第 2 本中英双语，回水纹移到右墙，另两件撤出、两件增设。全部格位经 inspect 校验。
export const PAIR_EDITION_1 = {
  number: 1,
  title: '纹样巡展·旧册 第一辑',
  locales: ['zh'],
  publishedAt: '2026-01-05T09:00:00.000Z',
  pieces: [
    { id: 'brook', x: 1, y: 1, angle: 0, lamp: 'conservation', quality: 'detail',
      labels: { zh: '回水纹：迁展争议所指的旧展位，展签较长，记录第一册格位与绕石走向。' } },
    { id: 'mulberry', x: 3, y: 1, angle: 0, lamp: 'gallery', quality: 'sample',
      labels: { zh: '桑叶小径旧位' } },
    { id: 'cloud', x: 6, y: 1, angle: 0, lamp: 'conservation', quality: 'detail',
      labels: { zh: '薄云边·仅中文旧册收录' } },
    { id: 'granary', x: 6, y: 4, angle: 0, lamp: 'gallery', quality: 'sample',
      labels: { zh: '谷仓斜纹旧位' } },
  ],
};

export const PAIR_EDITION_2 = {
  number: 2,
  title: '纹样巡展·迁展册 第二辑',
  locales: ['zh', 'en'],
  publishedAt: '2026-01-08T09:00:00.000Z',
  pieces: [
    { id: 'brook', x: 6, y: 1, angle: 0, lamp: 'conservation', quality: 'detail',
      labels: { zh: '回水纹新位',
        en: 'Brook bends moved from the left wall to the right booth; this English label is deliberately longer.' } },
    { id: 'mulberry', x: 1, y: 1, angle: 0, lamp: 'gallery', quality: 'sample',
      labels: { zh: '桑叶小径移至左墙', en: 'Mulberry lane moved' } },
    { id: 'lantern', x: 8, y: 1, angle: 0, lamp: 'gallery', quality: 'detail',
      labels: { zh: '双灯格新收录', en: 'Lantern squares added' } },
    { id: 'reed', x: 4, y: 1, angle: 0, lamp: 'conservation', quality: 'sample',
      labels: { zh: '苇脊', en: 'Reed ridges' } },
  ],
};

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, rng) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const ZH_NOTES = ['旧录', '迁展记录', '格位注记', '巡展档案', '展件注', '方位备忘'];
const EN_NOTES = ['archival note', 'relocation record', 'booth note', 'tour archive'];

function makePlace(id, locales, rng) {
  const motif = fabric(id);
  const restrictedQuality = locales.some(locale =>
    motif.rights[locale] === 'sample' || motif.rights[locale] === 'none');
  const quality = restrictedQuality ? 'sample' : (rng() < 0.55 ? 'detail' : 'sample');
  const lamp = rng() < 0.55 ? 'gallery' : 'conservation';
  const labels = {};
  if (locales.includes('zh')) {
    labels.zh = rng() < 0.28
      ? motif.names.zh + '·' + ZH_NOTES[Math.floor(rng() * ZH_NOTES.length)]
      : motif.names.zh;
  }
  if (locales.includes('en')) {
    labels.en = rng() < 0.28
      ? motif.names.en + ' ' + EN_NOTES[Math.floor(rng() * EN_NOTES.length)]
      : motif.names.en;
  }
  return { id, x: 0, y: 0, angle: 0, lamp, quality, labels };
}

function slotCandidates(locales, place, rng) {
  const candidates = [];
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 10; x++) {
      const candidate = { ...place, x, y };
      const row = inspect({ title: 'seed', revision: 0, locales, pieces: [candidate] }).pieces[0];
      if (!row.issues.length) candidates.push({ place: candidate, box: { ...row.box } });
    }
  }
  return rng ? shuffle(candidates, rng) : candidates;
}

function publishable(locales, pieces) {
  return inspect({ title: 'seed', revision: 0, locales, pieces }).canPublish;
}

// Complete backtracking packer using the same inspection and overlap rules
// as publication; deterministic order keeps the ledger reproducible.
function packDfs(locales, places, rng) {
  const prepared = places.map(place => ({ place, candidates: slotCandidates(locales, place, rng) }));
  if (prepared.some(item => item.candidates.length === 0)) return null;
  const order = prepared.sort((a, b) => a.candidates.length - b.candidates.length);
  const assigned = new Map();
  let nodes = 0;
  const dfs = index => {
    if (++nodes > 120000) return null;
    if (index === order.length) {
      const pieces = order.map(item => assigned.get(item.place.id).place);
      return publishable(locales, pieces) ? pieces : null;
    }
    const item = order[index];
    for (const candidate of item.candidates) {
      let clash = false;
      for (const previous of assigned.values()) {
        if (intersects(candidate.box, previous.box)) { clash = true; break; }
      }
      if (clash) continue;
      assigned.set(item.place.id, candidate);
      const result = dfs(index + 1);
      if (result) return result;
      assigned.delete(item.place.id);
    }
    return null;
  };
  return dfs(0);
}

// Greedy guarantee: keep adding pieces at the first slot that leaves the
// whole draft publishable; pieces that cannot fit are omitted.
function packGreedy(locales, places) {
  const chosen = [];
  for (const place of places) {
    const slots = slotCandidates(locales, place, null);
    for (const candidate of slots) {
      if (chosen.some(previous => intersects(candidate.box, previous.box))) continue;
      const trial = [...chosen.map(item => item.place), candidate.place];
      if (publishable(locales, trial)) { chosen.push(candidate); break; }
    }
  }
  return chosen.length ? chosen.map(item => item.place) : null;
}

function pack(locales, places, rng) {
  return packDfs(locales, places, rng) ?? packDfs(locales, places, null) ?? packGreedy(locales, places);
}

export function generateEdition(editionNo) {
  const rng = mulberry32(0x5EED + editionNo * 7919);
  const zhOnly = editionNo % 6 === 0;
  const locales = zhOnly ? ['zh'] : ['zh', 'en'];
  const pool = ['brook', 'mulberry', 'lantern', 'reed', 'cloud', 'granary']
    .filter(id => zhOnly || id !== 'cloud');
  const count = 2 + Math.floor(rng() * 3);
  const ids = shuffle(pool, rng).slice(0, Math.min(count, pool.length));
  const places = ids.map(id => makePlace(id, locales, rng));
  const pieces = pack(locales, places, rng);
  if (!pieces || pieces.length === 0) throw new Error('第 ' + editionNo + ' 本无法布置');
  const title = zhOnly
    ? '纹样巡展·中文档案 ' + String(editionNo).padStart(3, '0')
    : '纹样巡展·合刊档案 ' + String(editionNo).padStart(3, '0');
  return { title, locales, pieces };
}

function applySpec(ledger, revision, spec, sequence, publishedAt) {
  let current = revision;
  const draft = ledger.draft();
  if (draft.title !== spec.title) {
    current = ledger.save(current, { type: 'rename', title: spec.title }).revision;
  }
  if (JSON.stringify(ledger.draft().locales) !== JSON.stringify(spec.locales)) {
    current = ledger.save(current, { type: 'languages', locales: spec.locales }).revision;
  }
  const existing = ledger.draft().pieces.map(item => item.id);
  for (const id of existing) {
    current = ledger.save(current, { type: 'remove', id }).revision;
  }
  for (const place of spec.pieces) {
    current = ledger.save(current, { type: 'place', place }).revision;
  }
  const ready = ledger.draft();
  if (!ready.canPublish) {
    throw new Error('第 ' + sequence + ' 本种子展本不合规：' +
      JSON.stringify(ready.pieces.flatMap(row => row.issues.map(issue => [row.id, issue.code]))));
  }
  const receipt = ledger.publish(current, 'seed-edition-' + String(sequence).padStart(4, '0'));
  return { receipt, revision: ledger.draft().revision, publishedAt };
}

export function seedLedger(dbPath = DEFAULT_DB, count = 120) {
  for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
  let timestamp = Date.parse(PAIR_EDITION_2.publishedAt) + 3600000;
  const clock = () => new Date(timestamp);
  const ledger = openLedger(dbPath, clock);
  let revision = ledger.draft().revision;

  const first = { ...PAIR_EDITION_1, pieces: PAIR_EDITION_1.pieces.map(piece => ({ ...piece, labels: { ...piece.labels } })) };
  timestamp = Date.parse(PAIR_EDITION_1.publishedAt);
  const r1 = applySpec(ledger, revision, first, 1, PAIR_EDITION_1.publishedAt);
  revision = r1.revision;

  const second = { ...PAIR_EDITION_2, pieces: PAIR_EDITION_2.pieces.map(piece => ({ ...piece, labels: { ...piece.labels } })) };
  timestamp = Date.parse(PAIR_EDITION_2.publishedAt);
  const r2 = applySpec(ledger, revision, second, 2, PAIR_EDITION_2.publishedAt);
  revision = r2.revision;

  for (let n = 3; n <= count; n++) {
    const spec = generateEdition(n);
    timestamp = Date.UTC(2026, 0, 10) + (n - 3) * 5 * 3600 * 1000;
    const result = applySpec(ledger, revision, spec, n, new Date(timestamp).toISOString());
    revision = result.revision;
  }
  const editions = ledger.editions();
  if (editions.length !== count) throw new Error('种子展本数量不符：' + editions.length + '/' + count);
  return { ledger, dbPath, count: editions.length, pair: [editions[editions.length - 2], editions[editions.length - 1]] };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const dbPath = resolve(process.argv[2] ?? DEFAULT_DB);
  const count = Number(process.argv[3] ?? 120);
  const { ledger } = seedLedger(dbPath, count);
  try {
    const editions = ledger.editions();
    console.log(JSON.stringify({
      dbPath, count: editions.length,
      firstTwo: editions.map(row => [row.number, row.title, row.locales, row.count]).slice(0, 2),
      last: editions[0],
    }, null, 2));
  } finally {
    ledger.close();
  }
}
