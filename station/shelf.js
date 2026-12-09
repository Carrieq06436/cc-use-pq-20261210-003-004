import { heading, label, node, problems } from './ui.js';

function editionCard(row) {
  return node('article', { class: 'card', 'data-edition': row.number },
    node('h3', {}, '展本 ' + row.number + ' · ' + row.title),
    node('p', {}, '草案修订 ' + row.revision + ' · ' + row.count + ' 件 · ' + row.publishedAt),
    node('div', { class: 'line' }, row.locales.map(locale =>
      node('a', { href: '/?view=visit&number=' + row.number + '&locale=' + locale },
        locale === 'zh' ? '查看中文展本' : 'View English edition'))),
    node('p', { class: 'digest' }, row.digest));
}

export async function render({ read, write, report, refresh }) {
  const [draft, editions] = await Promise.all([read('draft'), read('editions')]);
  const errors = draft.pieces.flatMap(row => row.issues.map(issue => ({
    ...issue, message: row.names.zh + '：' + issue.message,
  })));
  const published = editions.some(row => row.revision === draft.revision);
  const open = !published && draft.canPublish;
  const request = 'station-' + crypto.randomUUID();
  const publish = node('button', { type: 'button', disabled: !open, onclick: async () => {
    publish.disabled = true;
    try {
      await write('publish', { revision: draft.revision, request });
      refresh();
    } catch (error) {
      report(error.message, true);
      publish.disabled = false;
    }
  } }, '发布当前草案');
  const name = node('input', { name: 'title', value: draft.title, maxlength: 55, required: true });
  const rename = node('button', { type: 'submit' }, '保存展名');
  const renameForm = node('form', { onsubmit: async event => {
    event.preventDefault();
    rename.disabled = true;
    try {
      await write('draft', { revision: draft.revision, action: { type: 'rename', title: name.value } });
      refresh();
    } catch (error) {
      report(error.message, true);
      rename.disabled = false;
    }
  } }, label('展览名称', name), rename);
  const note = published ? '本修订已有正式展本。' :
    draft.canPublish ? '展位、展签和公开展示范围已通过核对。' : '请先处理布置核对结果。';
  const compare = editions.length > 1 ? node('a', {
    href: '/?view=difference&before=' + editions[1].number + '&after=' + editions[0].number,
  }, '比较历史展本') : null;
  return [heading('发布展本', '当前草案修订 ' + draft.revision),
    node('section', { class: 'columns' }, renameForm, node('div', { class: 'card' },
      node('p', {}, note), problems(errors), publish)),
    node('section', { class: 'frame' }, node('h2', {}, '已发布展本'), compare,
      editions.length ? node('div', { class: 'edit-list' }, editions.map(editionCard)) :
        node('p', {}, '暂无公开展本。'))];
}
