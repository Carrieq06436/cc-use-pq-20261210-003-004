import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { catalog, fabric, languages, source } from './weave/catalog.js';
import { lamps } from './weave/light.js';
import { hall } from './floor/space.js';
import { Problem, requireValue } from './floor/plan.js';
import { openLedger } from './editions/ledger.js';
import { suggestions } from './floor/alternatives.js';
import { differences } from './editions/difference.js';
import { compareSnapshots, evidenceFor } from './editions/compare.js';

const media = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8' };

function encodeBody(request, body) {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const accept = request.headers['accept-encoding'] ?? '';
  if (raw.length < 300 || !/gzip|br/.test(accept)) return { body: raw };
  if (/\bbr\b/.test(accept)) return { body: brotliCompressSync(raw, { level: 5 }), encoding: 'br' };
  if (/\bgzip\b/.test(accept)) return { body: gzipSync(raw, { level: 6 }), encoding: 'gzip' };
  return { body: raw };
}

function result(request, response, status, body, type, caching = 'no-store') {
  const encoded = encodeBody(request, body);
  const headers = {
    'content-type': type,
    'cache-control': caching,
    'x-content-type-options': 'nosniff',
    vary: 'Accept-Encoding',
  };
  if (encoded.encoding) headers['content-encoding'] = encoded.encoding;
  response.writeHead(status, headers);
  response.end(encoded.body);
}

function json(request, response, status, data) {
  result(request, response, status, JSON.stringify(data), 'application/json; charset=utf-8');
}

async function input(request) {
  requireValue((request.headers['content-type'] ?? '').split(';')[0] === 'application/json',
    'media', '请求应使用 JSON', 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 8192) chunks.push(chunk);
  }
  requireValue(size <= 8192, 'body', '请求超过大小限制', 413);
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
    requireValue(body && typeof body === 'object' && !Array.isArray(body), 'body', '需要提交对象');
    return body;
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('json', '请求的 JSON 无法读取');
  }
}

function editionNumber(value) {
  requireValue(value && /^[1-9][0-9]{0,8}$/.test(value), 'edition', '展本编号无效');
  return Number(value);
}

function get(ledger, path, query) {
  switch (path) {
    case '/api/catalog': return { fabrics: catalog(), languages, lamps, hall };
    case '/api/draft': return ledger.draft();
    case '/api/editions': return ledger.editions();
    case '/api/visit': {
      const number = editionNumber(query.get('number'));
      return ledger.visit(number, query.get('locale') ?? 'zh');
    }
    case '/api/difference': {
      const before = editionNumber(query.get('before'));
      const after = editionNumber(query.get('after'));
      const locale = query.get('locale') ?? 'zh';
      return differences(ledger.visit(before, locale), ledger.visit(after, locale));
    }
    case '/api/compare': {
      const before = editionNumber(query.get('before'));
      const after = editionNumber(query.get('after'));
      return compareSnapshots(ledger.read(before), ledger.read(after));
    }
    case '/api/evidence': {
      const before = editionNumber(query.get('before'));
      const after = editionNumber(query.get('after'));
      const id = query.get('id');
      requireValue(fabric(id), 'fabric', '未登记的织样', 404);
      return evidenceFor(ledger.read(before), ledger.read(after), id);
    }
    case '/api/motif': {
      const id = query.get('id');
      requireValue(fabric(id), 'fabric', '未登记的织样', 404);
      return source(id);
    }
    default: throw new Problem('path', '接口不存在', 404);
  }
}

async function api(ledger, request, response, url) {
  if (request.method === 'GET') {
    json(request, response, 200, get(ledger, url.pathname, url.searchParams));
    return;
  }
  requireValue(request.method === 'POST', 'method', '请求方法不受支持', 405);
  const body = await input(request);
  if (url.pathname === '/api/draft') {
    json(request, response, 200, ledger.save(body.revision, body.action));
  } else if (url.pathname === '/api/suggestions') {
    const draft = ledger.draft();
    requireValue(body.revision === draft.revision, 'stale', '草案已更新，请重新查看', 409,
      { current: draft.revision });
    json(request, response, 200, suggestions(draft, body.place));
  } else if (url.pathname === '/api/publish') {
    const value = ledger.publish(body.revision, body.request);
    json(request, response, value.replayed ? 200 : 201, value);
  } else {
    throw new Problem('path', '接口不存在', 404);
  }
}

async function asset(request, response, url, directory) {
  requireValue(request.method === 'GET', 'method', '请求方法不受支持', 405);
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  requireValue(file === 'station.css' || file === 'index.html' || /^chunks\/[\w-]+\.js$/.test(file),
    'path', '页面不存在', 404);
  const bytes = await readFile(resolve(directory, file)).catch(error => {
    if (error.code === 'ENOENT') throw new Problem('path', '资源不存在，请先构建工作台', 404);
    throw error;
  });
  result(request, response, 200, bytes, media[extname(file)], file.startsWith('chunks/') ?
    'public, max-age=31536000, immutable' : 'no-cache');
}

export function createStation({ ledger, directory }) {
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await api(ledger, request, response, url);
      else await asset(request, response, url, directory);
    } catch (error) {
      if (error instanceof Problem) {
        json(request, response, error.status, { code: error.code, message: error.message, details: error.details });
      } else {
        console.error(error);
        json(request, response, 500, { code: 'server', message: '工作台暂时无法办理' });
      }
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const ledger = openLedger(process.env.EXHIBIT_DB ?? 'var/exhibits.sqlite3');
  const server = createStation({ ledger, directory: process.env.STATION_BUILD ?? 'build/split' });
  server.on('close', () => ledger.close());
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close());
  server.listen(Number(process.env.PORT ?? 4186), '127.0.0.1', () =>
    console.log('http://127.0.0.1:' + server.address().port));
}
