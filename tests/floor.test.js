import assert from 'node:assert/strict';
import test from 'node:test';
import { fabric, catalog } from '../weave/catalog.js';
import { contrast, exposure, palette } from '../weave/light.js';
import { comparison, rendition } from '../weave/raster.js';
import { edit, initialDraft, inspect, validatePlace } from '../floor/plan.js';
import { footprint, intersects, roomIssues, touchesWindow, walkingOrder } from '../floor/space.js';
import { signage } from '../floor/labels.js';
import { suggestions } from '../floor/alternatives.js';

function brook(extra = {}) {
  return {
    id: 'brook',
    x: 1,
    y: 1,
    angle: 0,
    lamp: 'conservation',
    quality: 'detail',
    labels: { zh: '溪水回纹', en: 'Brook bending' },
    ...extra,
  };
}

function positioned(...pieces) {
  return pieces.reduce((draft, place) => edit(draft, { type: 'place', place }), initialDraft());
}

test('目录只返回展件参数，织样渲染使用另行提供的矩阵', () => {
  const all = catalog();
  assert.equal(all.length, 6);
  assert.deepEqual(all.map(row => row.id), ['brook', 'mulberry', 'lantern', 'reed', 'cloud', 'granary']);
  assert.equal(all[1].rights.en, 'sample');
  assert.equal(all[4].rights.en, 'none');
  assert.equal(all[0].fragile, 95);
  assert.ok(!Object.hasOwn(all[0], 'repeat'));
  assert.ok(!Object.hasOwn(all[0], 'colors'));
  assert.equal(fabric('unknown'), undefined);
  assert.ok(Object.isFrozen(fabric('brook').repeat));
});

test('展签使用旋转后的宽度、实际语言与多行面积', () => {
  const motif = fabric('brook');
  const text = { zh: '沿着石岸缓缓弯曲', en: 'Bending water follows the sand and the bank of the river' };
  const narrow = signage(motif, text, ['en', 'zh'], 1);
  const wide = signage(motif, text, ['en', 'zh'], 3);
  assert.ok(narrow.rows > wide.rows);
  assert.equal(narrow.columns, 18);
  assert.equal(wide.columns, 54);
  assert.equal(narrow.lines.en.content.join(' '), text.en);
  assert.equal(narrow.lines.zh.content.join(''), text.zh);
  assert.deepEqual(Object.keys(narrow.lines), ['en', 'zh']);
  assert.equal(narrow.lines.en.title, motif.names.en);
  assert.deepEqual(footprint(motif, brook(), narrow.rows), { x: 1, y: 1, w: 2, h: 3 + Math.ceil(narrow.rows / 3) });
  assert.equal(footprint(motif, brook({ angle: 90 }), wide.rows).w, 3);
});

test('既有长词不能因换行而消失，缺语种和墙面受限可同时反馈', () => {
  const word = 'unbroken'.repeat(12);
  const missing = signage(fabric('reed'), { en: word }, ['zh', 'en'], 1);
  assert.deepEqual(missing.issues.map(issue => [issue.code, issue.locale]), [
    ['translation', 'zh'], ['label-word', 'en'],
  ]);
  assert.deepEqual(missing.lines.en.content, [word]);
  assert.equal(missing.rows, 2);
  assert.ok(!Object.hasOwn(missing.lines, 'zh'));
  const long = signage(fabric('reed'), { zh: '汉'.repeat(75), en: 'weave '.repeat(15) }, ['zh', 'en'], 1);
  assert.ok(long.issues.some(row => row.code === 'label-space'));
  assert.ok(long.rows > 9);
});

test('边界相切允许，预留通道、窗口和位置顺序来自同一格图', () => {
  const edge = { x: 7, y: 1, w: 1, h: 3 };
  const window = { x: 8, y: 1, w: 2, h: 3 };
  assert.equal(intersects(edge, window), false);
  assert.equal(touchesWindow(edge), false);
  assert.equal(touchesWindow(window), true);
  assert.deepEqual(roomIssues(edge, [{ id: 'other', box: window }]), []);
  const restricted = { x: 4, y: 4, w: 2, h: 3 };
  assert.deepEqual(roomIssues(restricted, [{ id: 'other', box: restricted }]).map(row => row.code),
    ['bounds', 'clearance', 'overlap']);
  assert.equal(roomIssues(restricted, [{ id: 'other', box: restricted }])[2].other, 'other');
  const ordered = walkingOrder([{ id: 'first', box: window }, { id: 'second', box: edge }]);
  assert.equal(ordered[0].id, 'second');
});

test('预览同时判定顶部通道、双语授权和照度，修改语言不更改实物占用', () => {
  const draft = positioned(brook(), {
    ...brook(), id: 'cloud', x: 8, y: 0,
    lamp: 'daylight', labels: { zh: '云缝', en: 'Cloud border' },
  });
  const first = inspect(draft);
  assert.equal(first.canPublish, false);
  const item = first.pieces.find(row => row.id === 'cloud');
  assert.equal(item.light.total, 179);
  assert.ok(item.issues.some(row => row.code === 'light'));
  assert.ok(item.issues.some(row => row.code === 'clearance'));
  assert.ok(item.issues.some(row => row.code === 'rights' && row.locale === 'en'));
  const chinese = inspect(edit(draft, { type: 'languages', locales: ['zh'] }));
  const row = chinese.pieces.find(row => row.id === 'cloud');
  assert.equal(row.x, item.x);
  assert.equal(row.y, item.y);
  assert.equal(row.box.w, item.box.w);
  assert.ok(row.box.h < item.box.h);
  assert.ok(!row.issues.some(issue => issue.code === 'rights'));
  assert.equal(chinese.canPublish, false);
});

test('场景授权随画面档变化，实物相交影响两处布展', () => {
  const mulberry = { ...brook(), id: 'mulberry', labels: { zh: '叶', en: 'Leaves' } };
  const overlapped = inspect(positioned(brook(), mulberry));
  for (const item of overlapped.pieces) assert.ok(item.issues.some(row => row.code === 'overlap'));
  assert.ok(overlapped.pieces.find(row => row.id === 'mulberry').issues.some(row => row.code === 'rights'));
  const repositioned = inspect(edit(overlapped, { type: 'place', place: {
    ...mulberry, x: 6, quality: 'sample', lamp: 'gallery',
  } }));
  assert.equal(repositioned.canPublish, true);
  const item = repositioned.pieces.find(row => row.id === 'mulberry');
  assert.equal(item.light.total, 122);
  assert.equal(item.light.pass, true);
  assert.equal(item.sign.rows, 4);
  assert.deepEqual(item.issues, []);
  assert.deepEqual(repositioned.pieces.map(row => row.id), ['brook', 'mulberry']);
});

test('替代格位沿用修订和授权，修复窗口与占地冲突', () => {
  const draft = { ...positioned(brook({ id: 'lantern', x: 6, y: 1 })), revision: 7 };
  const origin = brook({ x: 9, angle: 90 });
  const proposal = suggestions(draft, origin);
  assert.equal(proposal.revision, 7);
  assert.deepEqual(proposal.fixed, []);
  assert.ok(proposal.candidates.length > 0 && proposal.candidates.length <= 5);
  for (const found of proposal.candidates) {
    const checked = inspect(edit(draft, { type: 'place', place: { ...origin, ...found } }));
    assert.equal(checked.canPublish, true);
    assert.deepEqual(checked.pieces.find(row => row.id === origin.id).box, found.box);
    assert.ok(found.light.pass);
  }
  assert.deepEqual(draft.pieces.map(row => row.id), ['lantern']);
  const fixed = suggestions(draft, { ...origin, id: 'cloud' });
  assert.deepEqual(fixed.fixed.map(row => row.code), ['rights']);
  assert.deepEqual(fixed.candidates, []);
});

test('动作验证整数坐标、有限语言、档位及文本，保留旧输入对象', () => {
  assert.throws(() => validatePlace(brook({ x: 0.5 })), { code: 'cell' });
  assert.throws(() => validatePlace(brook({ y: -1 })), { code: 'cell' });
  assert.throws(() => validatePlace(brook({ angle: 180 })), { code: 'angle' });
  assert.throws(() => validatePlace(brook({ lamp: 'toString' })), { code: 'lamp' });
  assert.throws(() => validatePlace(brook({ quality: 'raw' })), { code: 'quality' });
  assert.throws(() => validatePlace(brook({ labels: { fr: 'Texte' } })), { code: 'locale' });
  assert.throws(() => validatePlace(brook({ labels: { zh: '序\u0001言' } })), { code: 'text' });
  const initial = initialDraft();
  const titled = edit(initial, { type: 'rename', title: '  e\u0301  ' });
  assert.equal(titled.title, 'é');
  assert.equal(initial.title, '织纹与光');
  assert.throws(() => edit(initial, { type: 'languages', locales: ['zh', 'zh'] }), { code: 'locale' });
  assert.throws(() => edit(initial, { type: 'remove', id: 'brook' }), { code: 'placed' });
});

test('灯具变更只校正色谱，窗口附加照度有独立判定', () => {
  const item = fabric('brook');
  assert.deepEqual(exposure(item, 'conservation', false), { total: 64, limit: 95, pass: true });
  assert.deepEqual(exposure(item, 'conservation', true), { total: 98, limit: 95, pass: false });
  assert.equal(exposure(item, 'bad', false), null);
  assert.deepEqual(palette(['ffffff', '000000'], 'daylight'), [[232, 255, 255], [0, 0, 0]]);
  assert.equal(contrast(['ffffff', '000000'], 'gallery'), 21);
  assert.throws(() => palette(item.colors, 'invalid'), RangeError);
  assert.notEqual(contrast(item.colors, 'conservation'), contrast(item.colors, 'gallery'));
});

test('旋转、照明和缩样生成可辨的画面，非法矩阵拒绝进入画布', () => {
  const item = fabric('brook');
  const base = rendition(item, 'detail', 'gallery', 0, 64);
  const rotate = rendition(item, 'detail', 'gallery', 90, 64);
  const brighter = rendition(item, 'detail', 'daylight', 0, 64);
  const coarse = rendition(item, 'sample', 'gallery', 0, 64);
  assert.equal(base.length, 64 * 64 * 4);
  const off = (x, y) => (y * 64 + x) * 4;
  assert.deepEqual(rotate.slice(off(11, 13), off(11, 13) + 4), base.slice(off(13, 52), off(13, 52) + 4));
  assert.equal(base[3], 255);
  assert.deepEqual(comparison(base, base), { different: 0, meanDelta: 0 });
  for (const target of [rotate, brighter, coarse]) {
    const stat = comparison(base, target);
    assert.ok(stat.different > 2000);
    assert.ok(stat.meanDelta > 1);
  }
  assert.throws(() => comparison(base, coarse.slice(0, 400)), RangeError);
  assert.throws(() => rendition(item, 'detail', 'gallery', 0, 513), RangeError);
  assert.throws(() => rendition({ ...item, repeat: ['093'] }, 'detail', 'gallery', 0, 64), RangeError);
});
