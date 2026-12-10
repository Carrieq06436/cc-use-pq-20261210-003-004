import { paint } from '../weave/raster.js';
import { heading, node } from './ui.js';

const LAMP_CAPTION = {
  gallery: '展墙中光', daylight: '近窗亮光', conservation: '柔和保护光',
};
const LOCALE_ORDER = ['zh', 'en'];
const LOCALE_NAME = { zh: '中文', en: 'English' };

function dateLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = unit => String(unit).padStart(2, '0');
  return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate()) +
    ' ' + pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes()) + ' UTC';
}

function area(box) {
  return 'grid-area: ' + (box.y + 1) + ' / ' + (box.x + 1) + ' / span ' + box.h + ' / span ' + box.w + ';';
}

function miniMap(hall, piece) {
  const map = node('div', {
    class: 'mini-map evidence-map', 'aria-hidden': 'true',
    style: 'grid-template-columns: repeat(' + hall.columns + ', minmax(0,1fr));' +
      'grid-template-rows: repeat(' + hall.rows + ', minmax(0,1fr));',
  });
  for (const block of hall.keepClear) {
    map.append(node('span', { class: 'mini-block', style: area(block) }));
  }
  if (piece) map.append(node('span', { class: 'mini-piece', style: area(piece.box) }, piece.id.slice(0, 2)));
  return map;
}

function labelBlock(locale, sign, editionLocales) {
  const title = locale === 'en' ? 'English label' : '中文展签';
  if (sign) {
    return node('section', { class: 'evidence-label', lang: locale },
      node('h3', {}, (locale === 'en' ? 'English · ' : '中文 · ') + sign.title),
      ...sign.content.map(line => node('p', { 'data-label-line': '' }, line)));
  }
  const reason = editionLocales.includes(locale)
    ? '这件展品不在该版中，没有属于这一侧的展签。'
    : '该展本这次未发行' + (LOCALE_NAME[locale] ?? locale) + '版本，无法核对这一语言的展签。';
  return node('section', { class: 'evidence-label is-missing', lang: locale },
    node('h3', {}, title),
    node('p', { class: 'state-note state-not-issued' }, reason));
}

function sideCard(data, side, locale) {
  const envelope = data[side];
  const edition = envelope.edition;
  const piece = envelope.piece;
  const head = node('header', { class: 'evidence-side-head' },
    node('p', { class: 'evidence-side-tag' }, side === 'before' ? '原对照侧（起始展本）' : '对照侧（目标展本）'),
    node('h2', {}, '展本 ' + edition.number + ' · ' + edition.title),
    node('p', { class: 'muted' }, dateLabel(edition.publishedAt) + ' · 草案修订 ' + edition.revision +
      ' · 发行语言 ' + edition.locales.join(' / ')));
  if (!piece) {
    return node('article', {
      class: 'card evidence-side is-absent', 'data-evidence-side': side, 'data-status': 'absent',
    }, head, miniMap(data.hall, null),
      node('p', { class: 'state-note state-absent' },
        '「' + data.id + '」在第 ' + edition.number + ' 本中原本不存在，这一侧没有可复核的证据。'));
  }
  const canvas = node('canvas', {
    class: 'swatch evidence-canvas', width: 200, height: 200,
    'aria-label': edition.number + ' 本中 ' + (piece.sign?.[locale]?.title ?? piece.id) + ' 的冻结织样画面',
  });
  paint(canvas, piece.image, piece);
  return node('article', {
    class: 'card evidence-side', 'data-evidence-side': side, 'data-status': 'available',
    'data-edition': edition.number,
  }, head,
  node('div', { class: 'evidence-layout' },
    miniMap(data.hall, piece),
    node('div', { class: 'evidence-facts' },
      node('p', {}, '格位 ' + (piece.box.x + 1) + ',' + (piece.box.y + 1) +
        ' · 占地 ' + piece.box.w + '×' + piece.box.h + ' 格 · 方向 ' + piece.angle + '°'),
      node('p', {}, '灯光 ' + (LAMP_CAPTION[piece.lamp] ?? piece.lamp) +
        ' · 照度 ' + piece.light.total + '/' + piece.light.limit + ' lx'),
      node('p', {}, '画面 ' + (piece.quality === 'detail' ? '细节' : '缩样') +
        ' · 色阶对比 ' + piece.contrast))),
  node('div', { class: 'evidence-art' }, canvas),
  node('div', { class: 'evidence-labels' },
    ...LOCALE_ORDER.map(code => labelBlock(code, piece.sign?.[code] ?? null, edition.locales))),
  node('p', { class: 'digest', 'data-digest': edition.digest }, 'digest ' + edition.digest));
}

export async function render({ read, query }) {
  const before = query.get('before');
  const after = query.get('after');
  const id = query.get('id');
  const locale = ['zh', 'en'].includes(query.get('locale')) ? query.get('locale') : 'zh';
  const data = await read('evidence', { before, after, id });
  const backHref = '/?view=difference&before=' + data.before.edition.number +
    '&after=' + data.after.edition.number + '&locale=' + locale + '&locate=' + encodeURIComponent(data.id);
  const back = node('a', { class: 'evidence-back', href: backHref, 'data-back': '', rel: 'prev' },
    '← 返回对照位置（' + data.id + ' 所在行）');
  return [
    node('section', { class: 'evidence-workspace', 'data-evidence': data.id,
      'data-before': data.before.edition.number, 'data-after': data.after.edition.number },
      heading('差异两侧证据 · ' + data.id,
        '只展示链接指定的第 ' + data.before.edition.number + ' 本与第 ' + data.after.edition.number +
        ' 本的冻结记录，供决定以哪一处复核。'),
      node('div', { class: 'evidence-nav' }, back),
      node('div', { class: 'pair evidence-pair' }, sideCard(data, 'before', locale), sideCard(data, 'after', locale)),
      node('p', { class: 'pin-note' },
        '证据绑定最初选定的两本；即使之后出版了新展本，这里也不会引用新刊或用新刊补旧刊缺项。'),
      node('div', { class: 'evidence-nav' }, back))
  ];
}
