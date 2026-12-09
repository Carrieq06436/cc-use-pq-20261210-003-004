import { heading, label, node, options } from './ui.js';

const aspectNames = { position: '占地', rotation: '方向', lighting: '照明', signage: '展签', rendition: '展图' };
const changes = { updated: '调整', added: '增设', removed: '撤出' };

function card(side, row) {
  if (!row) return node('div', { class: 'card' }, node('h3', {}, side), node('p', {}, '未陈列'));
  return node('article', { class: 'card' }, node('h3', {}, side + ' · ' + row.title),
    node('p', {}, '格位 ' + (row.box.x + 1) + ',' + (row.box.y + 1) +
      ' · 占地 ' + row.box.w + ' × ' + row.box.h + ' · ' + row.angle + '°'),
    node('p', {}, '照度 ' + row.light.total + ' lx · ' + (row.quality === 'sample' ? '缩样' : '细节')),
    row.text.map(line => node('p', {}, line)));
}

function selector(editions, before, after, locale) {
  const choices = editions.map(item => [item.number, item.number + ' · ' + item.title]);
  const form = node('form', { onsubmit: event => {
    event.preventDefault();
    const data = new URLSearchParams(new FormData(form));
    data.set('view', 'difference');
    const link = node('a', { href: '/?' + data });
    form.append(link);
    link.click();
  } },
  node('div', { class: 'pair' },
    label('起始展本', options('before', choices, before)),
    label('对照展本', options('after', choices, after))),
  label('比较语言', options('locale', [['zh', '简体中文'], ['en', 'English']], locale)),
  node('button', { type: 'submit' }, '比较'));
  return form;
}

export async function render({ read, query }) {
  const editions = await read('editions');
  if (editions.length < 2) return [heading('比较历史展本', '发布两个展本后可以比较。')];
  const before = query.get('before') ?? editions[1].number;
  const after = query.get('after') ?? editions[0].number;
  const locale = query.get('locale') ?? 'zh';
  const form = selector(editions, before, after, locale);
  let result;
  try {
    result = await read('difference', { before, after, locale });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return [heading('比较历史展本'), form, node('p', { class: 'issues' }, error.message)];
  }
  return [heading('比较历史展本'), form, node('section', { class: 'frame' },
    node('h2', {}, result.before.title + ' → ' + result.after.title),
    result.renamed && node('p', { 'data-change': 'title' }, '展名已更新。'),
    result.changes.length ? result.changes.map(change => node('section',
      { class: 'frame', 'data-change': change.kind }, node('h3', {}, changes[change.kind] +
        (change.aspects.length ? ' · ' + change.aspects.map(key => aspectNames[key]).join('、') : '')),
      node('div', { class: 'pair' }, card('原展本', change.before), card('对照展本', change.after)))) :
      node('p', {}, '展件布置与展签一致。'))];
}
