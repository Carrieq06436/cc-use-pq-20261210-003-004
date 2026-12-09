import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fabric } from '../weave/catalog.js';
import { openLedger } from '../editions/ledger.js';
import { checksum, freezeEdition, publicEdition } from '../editions/pages.js';
import { differences } from '../editions/difference.js';

const time = '2026-11-29T10:00:00.000Z';
const clock = () => new Date(time);
const place = (id = 'brook', more = {}) => ({
  type: 'place',
  place: {
    id, x: 1, y: 1, angle: 0, lamp: 'conservation', quality: 'sample',
    labels: { zh: '织纹展件', en: 'Woven exhibit' }, ...more,
  },
});

async function database(t) {
  const temp = await mkdtemp(join(tmpdir(), 'weave-edition-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  return join(temp, 'ledger.sqlite');
}

test('发布记录在重启后重放，后来改动展名和展签不会改变既有展本', async t => {
  const path = await database(t);
  const before = openLedger(path, clock);
  assert.deepEqual(before.editions(), []);
  assert.equal(before.save(0, place()).revision, 1);
  const first = before.publish(1, 'replay-edition-1');
  assert.equal(first.replayed, false);
  assert.equal(first.number, 1);
  assert.equal(first.revision, 1);
  assert.equal(first.publishedAt, time);
  assert.deepEqual(first.locales, ['zh', 'en']);
  const original = before.visit(1, 'zh');
  before.close();
  const after = openLedger(path, clock);
  try {
    assert.deepEqual(after.publish(1, 'replay-edition-1'), { ...first, replayed: true });
    assert.equal(after.save(1, { type: 'rename', title: '新版展览' }).revision, 2);
    assert.equal(after.save(2, place('brook', {
      labels: { zh: '新回水展签', en: 'Updated caption' },
    })).revision, 3);
    const second = after.publish(3, 'replay-edition-2');
    assert.equal(second.number, 2);
    assert.notEqual(second.digest, first.digest);
    assert.equal(second.revision, 3);
    assert.equal(after.visit(2, 'zh').title, '新版展览');
    assert.deepEqual(after.visit(2, 'zh').pieces[0].sign.content, ['新回水展签']);
    assert.deepEqual(after.visit(1, 'zh'), original);
    assert.deepEqual(after.publish(1, 'replay-edition-1'), { ...first, replayed: true });
    assert.throws(() => after.publish(3, 'replay-edition-1'), { code: 'request', status: 409 });
    assert.deepEqual(after.editions().map(row => [row.number, row.revision]), [[2, 3], [1, 1]]);
  } finally {
    after.close();
  }
});

test('两个账册连接的竞争基于最新修订，同一草案只登记一次展本', async t => {
  const path = await database(t);
  const a = openLedger(path, clock);
  const b = openLedger(path, clock);
  t.after(() => { a.close(); b.close(); });
  assert.equal(a.draft().revision, 0);
  assert.equal(b.draft().revision, 0);
  assert.equal(a.save(0, place()).revision, 1);
  assert.throws(() => b.save(0, { type: 'rename', title: '迟到更名' }), error => {
    assert.equal(error.code, 'stale');
    assert.deepEqual(error.details, { current: 1 });
    return true;
  });
  assert.equal(b.draft().title, '织纹与光');
  const leading = b.publish(1, 'connection-b-1');
  const following = a.publish(1, 'connection-a-1');
  assert.equal(leading.number, 1);
  assert.equal(leading.replayed, false);
  assert.deepEqual(following, { ...leading, replayed: true });
  assert.equal(a.editions().length, 1);
  assert.equal(a.save(1, place()).revision, 1);
  assert.equal(a.save(1, { type: 'languages', locales: ['zh'] }).revision, 2);
  assert.deepEqual(a.publish(1, 'connection-a-1'), following);
  assert.throws(() => b.publish(1, 'connection-b-2'), { code: 'stale' });
  assert.equal(b.publish(2, 'connection-b-2').number, 2);
  assert.throws(() => a.visit(2, 'en'), { code: 'locale', status: 404 });
  assert.equal(a.visit(1, 'en').locale, 'en');
});

test('失败出版不占办理号或展号，纠正授权和格位后可提交同一号', () => {
  const ledger = openLedger(':memory:', clock);
  try {
    assert.throws(() => ledger.publish(0, 'blocked-issuance'), { code: 'unready', status: 422 });
    const invalid = ledger.save(0, place('mulberry', { x: 0, y: 0, quality: 'detail' }));
    assert.equal(invalid.canPublish, false);
    assert.throws(() => ledger.publish(1, 'blocked-issuance'), error => {
      assert.equal(error.status, 422);
      assert.deepEqual(error.details.map(row => [row.id, row.code]), [
        ['mulberry', 'clearance'], ['mulberry', 'clearance'], ['mulberry', 'rights'],
      ]);
      return true;
    });
    assert.equal(ledger.editions().length, 0);
    const adjusted = ledger.save(1, place('mulberry', { quality: 'sample' }));
    assert.equal(adjusted.canPublish, true);
    assert.equal(ledger.publish(2, 'blocked-issuance').number, 1);
    assert.throws(() => ledger.publish(2, 'bad'), { code: 'request' });
    assert.deepEqual(ledger.editions().map(row => row.number), [1]);
  } finally {
    ledger.close();
  }
});

test('缩样只冻结降采样矩阵，细节和跨语种关联保留相同展本身份', () => {
  const draft = {
    title: '微观展陈', revision: 4, locales: ['zh', 'en'],
    pieces: [place('brook', { quality: 'detail' }).place, place('mulberry', { x: 6 }).place],
  };
  const snapshot = freezeEdition(draft, 2, time);
  assert.equal(snapshot.number, 2);
  assert.equal(snapshot.pieces.length, 2);
  const zh = publicEdition(snapshot, 'zh');
  const en = publicEdition(snapshot, 'en');
  assert.equal(zh.digest, en.digest);
  assert.equal(zh.pieces[0].sign.title, '回水纹');
  assert.equal(en.pieces[0].sign.title, 'Brook bends');
  assert.equal(en.pieces[0].sign.zh, undefined);
  assert.deepEqual(zh.pieces[0].image.repeat, fabric('brook').repeat);
  assert.equal(zh.pieces[1].image.repeat.length, 4);
  assert.notDeepEqual(zh.pieces[1].image.repeat, fabric('mulberry').repeat);
  assert.ok(!JSON.stringify(zh.pieces[1]).includes(fabric('mulberry').repeat[0]));
  assert.deepEqual(en.pieces.map(row => row.image), zh.pieces.map(row => row.image));
  assert.ok(!Object.hasOwn(en.pieces[0], 'labels'));
  const { digest, ...body } = snapshot;
  assert.equal(checksum(body), digest);
  assert.throws(() => publicEdition({ ...snapshot, revision: 19 }, 'zh'), { code: 'storage' });
});

test('持久化校验区分快照正文损坏、索引损坏和原草案内容损坏', async t => {
  const path = await database(t);
  const original = openLedger(path, clock);
  original.save(0, place());
  original.publish(1, 'stored-snapshot');
  original.close();
  const db = new DatabaseSync(path);
  const payload = db.prepare('SELECT body FROM edition WHERE number=1').get().body;
  db.prepare('UPDATE edition SET body=? WHERE number=1').run(
    JSON.stringify({ ...JSON.parse(payload), title: '篡改' }));
  const damaged = openLedger(path, clock);
  assert.throws(() => damaged.visit(1, 'zh'), { code: 'storage' });
  assert.throws(() => damaged.editions(), { code: 'storage' });
  assert.equal(damaged.draft().revision, 1);
  damaged.close();
  db.prepare('UPDATE edition SET body=?,revision=7 WHERE number=1').run(payload);
  const wrongKey = openLedger(path, clock);
  assert.throws(() => wrongKey.visit(1, 'en'), /索引/);
  wrongKey.close();
  db.prepare('UPDATE draft SET body=? WHERE slot=1').run('{}');
  db.close();
  assert.throws(() => openLedger(path, clock), /草案完整性检查失败/);
});

test('展本对照按同语种真实冻结证据区分移出、增设和展签调整', () => {
  const prior = publicEdition(freezeEdition({
    title: '原展', revision: 3, locales: ['zh', 'en'],
    pieces: [place('brook').place, place('mulberry', { x: 6 }).place],
  }, 1, time), 'zh');
  const current = publicEdition(freezeEdition({
    title: '新版', revision: 6, locales: ['zh', 'en'],
    pieces: [place('brook', { labels: { zh: '改签', en: 'Woven exhibit' } }).place,
      place('lantern', { x: 6, quality: 'detail' }).place],
  }, 2, time), 'zh');
  const delta = differences(prior, current);
  assert.equal(delta.renamed, true);
  assert.equal(delta.before.title, '原展');
  assert.equal(delta.after.digest, current.digest);
  assert.deepEqual(delta.changes.map(row => [row.id, row.kind, row.aspects]), [
    ['brook', 'updated', ['signage']], ['mulberry', 'removed', []], ['lantern', 'added', []],
  ]);
  assert.equal(delta.changes[1].after, null);
  assert.equal(delta.changes[2].before, null);
  assert.deepEqual(delta.changes[0].after.text, ['改签']);
  assert.throws(() => differences(prior, { ...current, locale: 'en' }), { code: 'compare' });
  assert.throws(() => differences(prior, prior), { code: 'compare' });
});
