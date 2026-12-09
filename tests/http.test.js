import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openLedger } from '../editions/ledger.js';
import { createStation } from '../server.js';

async function serve(t) {
  const root = await mkdtemp(join(tmpdir(), 'weave-http-'));
  const directory = join(root, 'site');
  await mkdir(join(directory, 'chunks'), { recursive: true });
  await writeFile(join(directory, 'index.html'), '<title>纹样巡展</title>');
  await writeFile(join(directory, 'chunks', 'start-1.js'), 'export {};');
  const ledger = openLedger(join(root, 'station.sqlite3'), () => new Date('2026-12-01T00:00:00Z'));
  const server = createStation({ ledger, directory });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    ledger.close();
    await rm(root, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const http = async (path, body) => {
    const target = await fetch(origin + path, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {});
    return { status: target.status, body: await target.json() };
  };
  return { origin, http };
}

const creek = {
  id: 'brook', x: 8, y: 1, angle: 90, lamp: 'conservation', quality: 'detail',
  labels: { zh: '水转回织', en: 'Turning waters' },
};

test('HTTP 从失效草案、替代格位到双语展本和刊后对照', async t => {
  const { http } = await serve(t);
  const initial = (await http('/api/draft')).body;
  assert.equal(initial.revision, 0);
  assert.equal(initial.canPublish, false);
  const wrong = await http('/api/draft', { revision: 0, action: { type: 'place', place: creek } });
  assert.equal(wrong.status, 200);
  assert.equal(wrong.body.revision, 1);
  assert.deepEqual(wrong.body.pieces[0].issues.map(row => row.code), ['bounds', 'light']);
  const invalid = await http('/api/publish', { revision: 1, request: 'http-publication' });
  assert.equal(invalid.status, 422);
  assert.equal(invalid.body.code, 'unready');
  assert.equal(invalid.body.details.length, 2);
  assert.deepEqual((await http('/api/editions')).body, []);
  const stale = await http('/api/suggestions', { revision: 0, place: creek });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.details.current, 1);
  const proposed = await http('/api/suggestions', { revision: 1, place: creek });
  assert.equal(proposed.status, 200);
  assert.ok(proposed.body.candidates.length);
  assert.equal((await http('/api/draft')).body.revision, 1);
  const resolved = await http('/api/draft', { revision: 1, action: {
    type: 'place', place: { ...creek, ...proposed.body.candidates[0] },
  } });
  assert.equal(resolved.body.canPublish, true);
  assert.equal(resolved.body.revision, 2);
  const posted = await http('/api/publish', { revision: 2, request: 'http-publication' });
  assert.equal(posted.status, 201);
  assert.equal(posted.body.number, 1);
  assert.equal(posted.body.replayed, false);
  const visit = (await http('/api/visit?number=1&locale=en')).body;
  assert.equal(visit.pieces[0].sign.title, 'Brook bends');
  assert.equal(visit.pieces[0].sign.content[0], 'Turning waters');
  assert.equal(visit.digest, posted.body.digest);
  const revised = await http('/api/draft', { revision: 2, action: { type: 'rename', title: '巡展次版' } });
  assert.equal(revised.body.revision, 3);
  assert.equal((await http('/api/publish', { revision: 3, request: 'http-publication-2' })).status, 201);
  const compared = await http('/api/difference?before=1&after=2&locale=en');
  assert.equal(compared.status, 200);
  assert.equal(compared.body.renamed, true);
  assert.deepEqual(compared.body.changes, []);
  assert.deepEqual((await http('/api/visit?number=1&locale=en')).body, visit);
  const replayed = await http('/api/publish', { revision: 2, request: 'http-publication' });
  assert.deepEqual(replayed, { status: 200, body: { ...posted.body, replayed: true } });
});

test('HTTP 非法输入保留事务状态，并区分资源缓存和 API 缓存', async t => {
  const { origin, http } = await serve(t);
  const noType = await fetch(origin + '/api/draft', { method: 'POST', body: '{}' });
  assert.equal(noType.status, 415);
  const badlyFormed = await fetch(origin + '/api/draft', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{no',
  });
  assert.equal(badlyFormed.status, 400);
  assert.equal((await badlyFormed.json()).code, 'json');
  const heavy = await http('/api/draft', { title: '荡'.repeat(5000) });
  assert.equal(heavy.status, 413);
  assert.equal(heavy.body.code, 'body');
  const absent = await http('/api/visit?number=2');
  assert.equal(absent.status, 404);
  assert.equal(absent.body.code, 'edition');
  const zero = await http('/api/visit?number=0');
  assert.equal(zero.status, 400);
  const artifact = await fetch(origin + '/chunks/start-1.js');
  assert.equal(artifact.status, 200);
  assert.match(artifact.headers.get('cache-control'), /immutable/);
  assert.match(artifact.headers.get('content-type'), /^text\/javascript/);
  assert.equal(await artifact.text(), 'export {};');
  const index = await fetch(origin + '/');
  assert.equal(index.headers.get('cache-control'), 'no-cache');
  assert.match(await index.text(), /纹样巡展/);
  const raw = await fetch(origin + '/api/draft');
  assert.equal(raw.headers.get('cache-control'), 'no-store');
  assert.equal(raw.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual((await raw.json()).pieces, []);
  assert.equal((await http('/package.json')).status, 404);
  assert.equal((await http('/api/motif?id=toString')).status, 404);
  assert.equal((await fetch(origin + '/api/catalog', { method: 'DELETE' })).status, 405);
});
