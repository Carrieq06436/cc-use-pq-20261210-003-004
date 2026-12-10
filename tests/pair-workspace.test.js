import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { request as httpRequest } from 'node:http';
import { freezeEdition } from '../editions/pages.js';
import { compareSnapshots, evidenceFor } from '../editions/compare.js';
import { createStation } from '../server.js';
import { seedLedger, PAIR_EDITION_1, PAIR_EDITION_2 } from '../measure/seed.js';

const time = '2026-01-08T09:00:00.000Z';

function pairSnapshots() {
  return [
    freezeEdition(PAIR_EDITION_1, 1, PAIR_EDITION_1.publishedAt),
    freezeEdition(PAIR_EDITION_2, 2, PAIR_EDITION_2.publishedAt),
  ];
}

test('对照模型把未发行语言、文字变化与展品不存在分成三种状态', () => {
  const [first, second] = pairSnapshots();
  const model = compareSnapshots(first, second);
  assert.equal(model.before.number, 1);
  assert.equal(model.after.number, 2);
  assert.deepEqual(model.commonLocales, ['zh']);
  assert.deepEqual(model.locales, ['zh', 'en']);
  assert.equal(model.renamed, true);
  assert.deepEqual(model.counts, {
    moved: 2, labelOnly: 0, added: 2, removed: 2, same: 0,
    labelChanged: { zh: 2, en: 0 },
  });
  const byId = Object.fromEntries(model.rows.map(row => [row.id, row]));

  const brook = byId.brook;
  assert.equal(brook.kind, 'updated');
  assert.equal(brook.group, 'moved');
  assert.equal(brook.positionDelta, true);
  assert.deepEqual(brook.layoutAspects, ['anchor', 'box']);
  assert.equal(brook.before.box.x, 1);
  assert.equal(brook.after.box.x, 6);
  assert.equal(brook.labels.zh.comparison, 'changed');
  assert.equal(brook.labels.zh.before.text.includes('迁展争议所指的旧展位'), true);
  assert.equal(brook.labels.zh.after.text, '回水纹新位');
  assert.equal(brook.labels.en.before.status, 'not-issued');
  assert.equal(brook.labels.en.after.status, 'available');
  assert.equal(brook.labels.en.comparison, 'unilateral-language');

  const cloud = byId.cloud;
  assert.equal(cloud.kind, 'removed');
  assert.equal(cloud.group, 'removed');
  assert.equal(cloud.after, null);
  assert.equal(cloud.labels.zh.before.status, 'available');
  assert.equal(cloud.labels.zh.after.status, 'absent');
  assert.equal(cloud.labels.en.before.status, 'not-issued');
  assert.equal(cloud.labels.en.after.status, 'absent');
  assert.equal(cloud.labels.en.comparison, 'absent-side');

  const reed = byId.reed;
  assert.equal(reed.kind, 'added');
  assert.equal(reed.before, null);
  assert.equal(reed.labels.zh.before.status, 'absent');
  assert.equal(reed.labels.zh.after.status, 'available');
  assert.deepEqual(reed.labels.en.after.lines, ['Reed ridges']);

  const evidence = evidenceFor(first, second, 'brook');
  assert.ok(evidence.before.piece.image.repeat.length > 0);
  assert.ok(evidence.after.piece.image.repeat.length > 0);
  assert.equal(evidence.before.edition.locales.includes('en'), false);
  const addedEvidence = evidenceFor(first, second, 'lantern');
  assert.equal(addedEvidence.before.piece, null);
  assert.equal(addedEvidence.after.piece.id, 'lantern');
  assert.throws(() => evidenceFor(first, second, 'not-a-motif'), { code: 'fabric', status: 404 });
  assert.throws(() => compareSnapshots(first, first), { code: 'compare' });
});

async function serveSeeded(t) {
  const root = await mkdtemp(join(tmpdir(), 'weave-pair-test-'));
  const site = join(root, 'site');
  await mkdir(site, { recursive: true });
  const seeded = seedLedger(join(root, 'ledger.sqlite3'), 120);
  const ledger = seeded.ledger;
  const server = createStation({ ledger, directory: site });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    ledger.close();
    await rm(root, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  return { origin };
}

test('HTTP 对照与证据接口固定指定两本，压缩传输并保留三分状态', async t => {
  const { origin } = await serveSeeded(t);
  const compare = await fetch(origin + '/api/compare?before=1&after=2');
  assert.equal(compare.status, 200);
  const model = await compare.json();
  assert.equal(model.before.number, 1);
  assert.equal(model.after.number, 2);
  assert.equal(model.rows.length, 6);
  assert.equal(model.rows.find(row => row.id === 'brook').labels.en.before.status, 'not-issued');

  const evidence = await fetch(origin + '/api/evidence?before=1&after=2&id=brook');
  assert.equal(evidence.status, 200);
  const evidenceBody = await evidence.json();
  assert.equal(evidenceBody.before.edition.number, 1);
  assert.equal(evidenceBody.after.edition.number, 2);
  assert.ok(evidenceBody.before.piece.sign.zh.content.length >= 2);
  assert.ok(evidenceBody.after.piece.sign.en.content.length >= 3);

  const same = await fetch(origin + '/api/compare?before=2&after=2');
  assert.equal(same.status, 400);
  assert.equal((await same.json()).code, 'compare');
  const missing = await fetch(origin + '/api/compare?before=1&after=121');
  assert.equal(missing.status, 404);
  const editions = await (await fetch(origin + '/api/editions')).json();
  assert.equal(editions.length, 120);

  const compressed = await new Promise((resolve, reject) => {
    const url = new URL(origin);
    const request = httpRequest({
      hostname: url.hostname, port: url.port, method: 'GET',
      path: '/api/compare?before=1&after=2',
      headers: { 'accept-encoding': 'br' },
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({
        encoding: response.headers['content-encoding'],
        vary: response.headers.vary,
        body: brotliDecompressSync(Buffer.concat(chunks)).toString('utf8'),
      }));
    });
    request.on('error', reject);
    request.end();
  });
  assert.equal(compressed.encoding, 'br');
  assert.match(compressed.vary, /Accept-Encoding/);
  assert.equal(JSON.parse(compressed.body).after.number, 2);
});
