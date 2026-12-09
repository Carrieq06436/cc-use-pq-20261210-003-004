import { contrast, lamps } from '../weave/light.js';
import { comparison, paint } from '../weave/raster.js';
import { heading, label, node, options } from './ui.js';

const lightOptions = Object.entries(lamps).map(([id, light]) => [id, light.caption]);

function preview(caption, defaultLamp) {
  const lamp = options('lamp', lightOptions, defaultLamp);
  const canvas = node('canvas', { class: 'swatch', width: 192, height: 192, 'aria-label': caption + '画面' });
  const score = node('p', {});
  return {
    lamp, canvas, score,
    card: node('article', { class: 'card' }, node('h2', {}, caption), label(caption + '灯光', lamp), canvas, score),
  };
}

function draw(source, settings, target) {
  const lamp = target.lamp.value;
  paint(target.canvas, source, { ...settings, lamp });
  target.score.textContent = lamp in lamps ?
    '色阶亮度比 ' + contrast(source.colors, lamp) + ' · 基础 ' + lamps[lamp].lux + ' lx' : '';
  return target.canvas.getContext('2d').getImageData(0, 0, target.canvas.width, target.canvas.height).data;
}

export async function render({ read, query, live, report }) {
  const { fabrics } = await read('catalog');
  const selected = fabrics.find(item => item.id === query.get('fabric')) ?? fabrics[0];
  const item = options('fabric', fabrics.map(row => [row.id, row.names.zh]), selected.id);
  const quality = options('quality', [['sample', '缩样'], ['detail', '细节']], 'detail');
  const angle = options('angle', [[0, '原方向'], [90, '顺时针 90°']], 0);
  const left = preview('左侧', 'gallery');
  const right = preview('右侧', 'conservation');
  const metric = node('p', { 'data-delta': '' });
  const note = node('p', { class: 'muted' });
  let active;
  let requested = 0;
  function drawPair() {
    if (!active || !live()) return;
    const settings = { quality: quality.value, angle: Number(angle.value) };
    const a = draw(active, settings, left);
    const b = draw(active, settings, right);
    const summary = comparison(a, b);
    metric.textContent = '有色差的像素 ' + summary.different + ' · 平均通道色差 ' + summary.meanDelta;
    metric.dataset.delta = String(summary.meanDelta);
    note.textContent = active.note.zh;
    performance.mark('swatches:painted');
  }
  async function select() {
    const generation = ++requested;
    active = undefined;
    for (const side of [left, right]) {
      side.canvas.width = 192;
      side.score.textContent = '';
    }
    metric.textContent = '正在读取织样';
    metric.dataset.delta = '';
    try {
      const next = await read('motif', { id: item.value });
      if (!live() || generation !== requested) return;
      active = next;
      drawPair();
    } catch (error) {
      if (generation === requested && error.name !== 'AbortError') report(error.message, true);
    }
  }
  item.addEventListener('change', () => void select());
  for (const selector of [quality, angle, left.lamp, right.lamp]) selector.addEventListener('change', drawPair);
  await select();
  return [heading('色光比对', '在两档照明下检查同一合成织样。'),
    node('div', { class: 'frame pair' }, label('织样', item), label('预览密度', quality), label('预览方向', angle)),
    node('section', { class: 'display' }, left.card, right.card), metric, note];
}
