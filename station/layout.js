import { button, heading, label, node, options, problems } from './ui.js';

function contains(box, x, y) {
  return x >= box.x && y >= box.y && x < box.x + box.w && y < box.y + box.h;
}

function wall(hall, pieces) {
  const cells = [];
  for (let y = 0; y < hall.rows; y++) {
    for (let x = 0; x < hall.columns; x++) {
      const reserved = hall.keepClear.find(box => contains(box, x, y));
      const covered = pieces.filter(piece => contains(piece.box, x, y));
      const color = covered.length > 1 || (covered.length && reserved) ? 'conflict' :
        covered.length ? 'occupied' : reserved ? 'block' : hall.windows.includes(x) ? 'window' : '';
      const position = (x + 1) + ',' + (y + 1);
      const name = covered.length ? covered.map(piece => piece.names.zh).join('、') : reserved?.name ?? '空位';
      cells.push(node('span', { class: 'cell ' + color, title: position + ' ' + name,
        'data-cell': x + ',' + y }, covered.length ? covered[0].names.zh[0] : ''));
    }
  }
  return node('div', { class: 'grid', 'aria-label': '展墙格位' }, cells);
}

function placeForm(selected, catalog, draft, change, suggest) {
  const row = draft.pieces.find(item => item.id === selected);
  const motif = catalog.fabrics.find(item => item.id === selected) ?? catalog.fabrics[0];
  const field = (name, min, max, value) =>
    node('input', { type: 'number', name, min, max, value, required: true });
  const names = [['zh', '中文展签'], ['en', '英文展签']];
  const choices = node('div', { 'aria-live': 'polite', 'data-options': '' });
  const submit = node('button', { type: 'submit' }, '核对并保存');
  const find = button('查找可用展位', async () => {
    if (!form.reportValidity()) return;
    find.disabled = true;
    choices.replaceChildren();
    const request = fields();
    const next = await suggest(request);
    if (next && JSON.stringify(fields()) === JSON.stringify(request)) {
      choices.replaceChildren(problems(next.fixed) ??
        (next.candidates.length ? node('div', { class: 'line' }, next.candidates.map(result =>
          button('列 ' + (result.x + 1) + ' 行 ' + (result.y + 1) + ' · ' + result.angle + '°', () => {
            form.elements.x.value = result.x + 1;
            form.elements.y.value = result.y + 1;
            form.elements.angle.value = result.angle;
            choices.replaceChildren(node('p', {}, '已填入格位，保存后才会写入草案。'));
          }))) : node('p', {}, '没有符合当前灯光、展签及展示条件的替代格位。')));
    }
    find.disabled = false;
  });
  const fields = () => {
    const values = new FormData(form);
    return {
      id: motif.id, x: Number(values.get('x')) - 1, y: Number(values.get('y')) - 1,
      angle: Number(values.get('angle')), lamp: values.get('lamp'), quality: values.get('quality'),
      labels: Object.fromEntries(names.map(([locale]) => [locale, values.get(locale)])),
    };
  };
  const form = node('form', { id: 'placement', oninput: () => choices.replaceChildren(), onsubmit: async event => {
    event.preventDefault();
    submit.disabled = true;
    await change({ type: 'place', place: fields() });
    submit.disabled = false;
  } },
  node('h2', {}, '布置' + motif.names.zh),
  node('div', { class: 'pair' },
    label('列', field('x', 1, catalog.hall.columns, (row?.x ?? 1) + 1)),
    label('行', field('y', 1, catalog.hall.rows, (row?.y ?? 1) + 1))),
  label('旋转', options('angle', [[0, '原方向'], [90, '顺时针 90°']], row?.angle ?? 0)),
  label('灯光', options('lamp', Object.entries(catalog.lamps).map(([id, item]) => [id, item.caption]),
    row?.lamp ?? 'gallery')),
  label('展图', options('quality', [['sample', '缩样'], ['detail', '细节']], row?.quality ?? 'sample')),
  names.map(([locale, name]) => label(name,
    node('input', { type: 'text', name: locale, maxlength: 160, value: row?.labels[locale] ?? motif.names[locale] }))),
  node('div', { class: 'line' }, submit, find), choices);
  return form;
}

function cards(pieces, change) {
  if (!pieces.length) return node('p', {}, '展墙暂无展件。');
  return node('div', { class: 'edit-list' }, pieces.map(row => node('article',
    { class: 'card', 'data-placement': row.id },
    node('div', { class: 'title-row' }, node('h3', {}, row.names.zh),
      node('a', { href: '/?view=layout&fabric=' + row.id }, '调整展位')),
    node('p', {}, '格位 ' + (row.x + 1) + ',' + (row.y + 1) + ' · 照度 ' + row.light.total +
      '/' + row.light.limit + ' lx · 展签 ' + row.sign.rows + ' 行'),
    problems(row.issues),
    button('移出展墙', () => change({ type: 'remove', id: row.id })))));
}

export async function render({ read, write, query, report, refresh }) {
  const [catalog, draft] = await Promise.all([read('catalog'), read('draft')]);
  const requested = query.get('fabric');
  const selected = catalog.fabrics.some(row => row.id === requested) ? requested : catalog.fabrics[0].id;
  let busy = false;
  const change = async action => {
    if (busy) return;
    busy = true;
    try {
      await write('draft', { revision: draft.revision, action });
      refresh();
    } catch (error) {
      report(error.message, true);
    } finally {
      busy = false;
    }
  };
  const suggest = async place => {
    try {
      return await write('suggestions', { revision: draft.revision, place });
    } catch (error) {
      report(error.message, true);
      return null;
    }
  };
  const settings = node('div', { class: 'line' },
    '公众展签语言',
    button('中文与英文', () => change({ type: 'languages', locales: ['zh', 'en'] })),
    button('仅中文', () => change({ type: 'languages', locales: ['zh'] })),
    node('a', { href: '/?view=layout&fabric=' + selected }, '重新读取草案'));
  const choose = node('div', { class: 'line' }, catalog.fabrics.map(row =>
    node('a', { href: '/?view=layout&fabric=' + row.id,
      'aria-current': row.id === selected ? 'true' : null }, row.names.zh)));
  return [heading('展墙布置', '草案修订 ' + draft.revision + ' · ' + draft.locales.join(' / ')),
    settings, node('div', { class: 'columns', 'data-revision': draft.revision },
      node('section', { class: 'frame' }, node('h2', {}, draft.title), wall(catalog.hall, draft.pieces),
        node('p', { class: 'muted' }, '浅蓝为近窗格，灰色为预留通道与设备位。'), cards(draft.pieces, change)),
      node('section', {}, node('div', { class: 'frame' }, choose), placeForm(selected, catalog, draft, change, suggest)))];
}
