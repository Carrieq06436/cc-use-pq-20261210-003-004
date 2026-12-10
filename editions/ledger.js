import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { edit, initialDraft, inspect, locales, requireValue, text, validatePlace } from '../floor/plan.js';
import { certify, checksum, freezeEdition, publicEdition, receipt } from './pages.js';

const schema = `
CREATE TABLE IF NOT EXISTS draft (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  body TEXT NOT NULL CHECK(json_valid(body))
) STRICT;
CREATE TABLE IF NOT EXISTS edition (
  number INTEGER PRIMARY KEY,
  revision INTEGER NOT NULL UNIQUE,
  body TEXT NOT NULL CHECK(json_valid(body))
) STRICT;
CREATE TABLE IF NOT EXISTS publication (
  request TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  number INTEGER NOT NULL REFERENCES edition(number)
) STRICT;
`;

function requestKey(key) {
  requireValue(typeof key === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(key), 'request', '发布办理号无效');
  return key;
}

function persistedDraft(body) {
  try {
    const draft = JSON.parse(body);
    requireValue(text(draft.title, 55, '展览名称') === draft.title, 'title', '草案名称未规范化');
    locales(draft.locales);
    requireValue(Number.isSafeInteger(draft.revision) && draft.revision >= 0 &&
      Array.isArray(draft.pieces), 'schema', '草案结构无法读取');
    const ids = new Set();
    for (const item of draft.pieces) {
      validatePlace(item);
      requireValue(!ids.has(item.id), 'duplicate', '草案中存在重复展件');
      ids.add(item.id);
    }
    return draft;
  } catch (error) {
    throw new Error('草案完整性检查失败：' + error.message, { cause: error });
  }
}

function persistedEdition(row) {
  const snapshot = certify(JSON.parse(row.body));
  requireValue(row.number === snapshot.number && row.revision === snapshot.revision,
    'storage', '展本索引与内容不一致', 500);
  return snapshot;
}

function matching(draft, expected) {
  requireValue(Number.isSafeInteger(expected) && expected >= 0, 'revision', '修订号无效');
  requireValue(expected === draft.revision, 'stale', '草案已更新，请重新查看', 409,
    { current: draft.revision });
}

export function openLedger(path, clock = () => new Date()) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    requireValue(version === 0 || version === 1, 'storage', '账册版本不受支持', 500);
    db.exec('BEGIN IMMEDIATE;' + schema);
    db.prepare('INSERT OR IGNORE INTO draft(slot,body) VALUES (1,?)').run(JSON.stringify(initialDraft()));
    if (!version) db.exec('PRAGMA user_version=1');
    db.exec('COMMIT');
    requireValue(db.prepare('PRAGMA quick_check').get().quick_check === 'ok' &&
      !db.prepare('PRAGMA foreign_key_check').get(), 'storage', '账册完整性检查失败', 500);
    persistedDraft(db.prepare('SELECT body FROM draft WHERE slot=1').get().body);
  } catch (error) {
    db.close();
    throw error;
  }
  const drafting = db.prepare('SELECT body FROM draft WHERE slot=1');
  const change = db.prepare('UPDATE draft SET body=? WHERE slot=1');
  const fetchEdition = db.prepare('SELECT number,revision,body FROM edition WHERE number=?');
  const already = db.prepare('SELECT number,revision,body FROM edition WHERE revision=?');
  const listing = db.prepare('SELECT number,revision,body FROM edition ORDER BY number DESC');
  const nextNumber = db.prepare('SELECT coalesce(max(number),0)+1 AS value FROM edition');
  const insert = db.prepare('INSERT INTO edition(number,revision,body) VALUES (?,?,?)');
  const publication = db.prepare('SELECT revision,number FROM publication WHERE request=?');
  const remember = db.prepare('INSERT INTO publication(request,revision,number) VALUES (?,?,?)');

  function get() {
    return JSON.parse(drafting.get().body);
  }

  function txn(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = operation();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function save(expected, action) {
    return txn(() => {
      const draft = get();
      matching(draft, expected);
      const next = edit(draft, action);
      if (checksum(next) !== checksum(draft)) {
        next.revision++;
        change.run(JSON.stringify(next));
      }
      return inspect(next);
    });
  }

  function read(number) {
    requireValue(Number.isSafeInteger(number) && number > 0, 'edition', '展本编号无效');
    const row = fetchEdition.get(number);
    requireValue(row, 'edition', '未找到该展本', 404);
    return persistedEdition(row);
  }

  function publish(expected, request) {
    requestKey(request);
    return txn(() => {
      const replay = publication.get(request);
      if (replay) {
        requireValue(replay.revision === expected, 'request', '此办理号已用于另一草案修订', 409);
        return { ...receipt(read(replay.number)), replayed: true };
      }
      const draft = get();
      matching(draft, expected);
      const row = already.get(draft.revision);
      if (row) {
        const snapshot = persistedEdition(row);
        remember.run(request, expected, snapshot.number);
        return { ...receipt(snapshot), replayed: true };
      }
      const number = nextNumber.get().value;
      const snapshot = freezeEdition(draft, number, clock().toISOString());
      insert.run(number, expected, JSON.stringify(snapshot));
      remember.run(request, expected, number);
      return { ...receipt(snapshot), replayed: false };
    });
  }

  return {
    draft: () => inspect(get()),
    save, publish,
    editions: () => listing.all().map(row => receipt(persistedEdition(row))),
    read,
    visit: (number, locale) => publicEdition(read(number), locale),
    close: () => db.close(),
  };
}
