import { heading, label, node, options } from './ui.js';

const LAMP_CAPTION = {
  gallery: '展墙中光 88 lx', daylight: '近窗亮光 145 lx', conservation: '柔和保护光 64 lx',
};
const QUALITY_NAME = { sample: '缩样', detail: '细节' };
const ASPECT_NAME = {
  anchor: '格位移动', box: '占地变化', rotation: '方向调整', lighting: '照明变化', rendition: '展图变化',
};

const cache = new Map();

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
    class: 'mini-map', 'aria-hidden': 'true',
    style: 'grid-template-columns: repeat(' + hall.columns + ', minmax(0,1fr));' +
      'grid-template-rows: repeat(' + hall.rows + ', minmax(0,1fr));',
  });
  for (const block of hall.keepClear) {
    map.append(node('span', { class: 'mini-block', style: area(block) }));
  }
  if (piece) {
    map.append(node('span', { class: 'mini-piece', style: area(piece.box), title: piece.id },
      piece.id.slice(0, 2)));
  }
  return map;
}

function pill(text, tone) {
  return node('span', { class: 'pill pill-' + tone }, text);
}

function evidenceHref(model, id, locale) {
  const params = new URLSearchParams({
    view: 'evidence', before: String(model.before.number), after: String(model.after.number),
    id, locale,
  });
  return '/?' + params.toString();
}

function evidenceLink(model, row, locale, extraClass = '') {
  const name = row.name.zh || row.id;
  return node('a', {
    class: 'evidence-link ' + extraClass, 'data-evidence': '', 'data-id': row.id,
    href: evidenceHref(model, row.id, locale),
    'aria-label': '打开「' + name + '」在两本展本中的冻结证据',
  }, '查看两侧证据');
}

function mapSide(model, side, row) {
  const isBefore = side === 'before';
  const edition = isBefore ? model.before : model.after;
  const view = isBefore ? row.before : row.after;
  const title = isBefore ? '原展本 ' : '对照展本 ';
  const head = node('div', { class: 'map-side-head' },
    node('strong', {}, title + edition.number),
    node('span', { class: 'muted map-edition-title' }, edition.title));
  if (!view) {
    return node('figure', { class: 'map-side is-absent', 'data-map-side': side, 'data-status': 'absent' },
      head, miniMap(model.hall, null),
      node('figcaption', { class: 'state-note state-absent' }, '这件展件在第 ' + edition.number + ' 本中不存在'));
  }
  return node('figure', { class: 'map-side', 'data-map-side': side, 'data-status': 'available' },
    head, miniMap(model.hall, view),
    node('figcaption', { class: 'map-facts' },
      '格位 ' + (view.x + 1) + ',' + (view.y + 1) +
      ' · 占地 ' + view.box.w + '×' + view.box.h + ' · ' + view.angle + '°',
      node('br'),
      (LAMP_CAPTION[view.lamp] ?? view.lamp) + ' · ' + (QUALITY_NAME[view.quality] ?? view.quality) +
      ' · 照度 ' + view.light.total + '/' + view.light.limit + ' lx'));
}

function diffRow(model, row, locale) {
  const name = row.name.zh || row.id;
  const badges = [];
  if (row.kind === 'added') badges.push(pill('增设', 'added'));
  else if (row.kind === 'removed') badges.push(pill('撤出', 'removed'));
  else if (row.group === 'moved') {
    badges.push(pill('展位调整', 'move'));
    for (const aspect of row.layoutAspects) badges.push(pill(ASPECT_NAME[aspect] ?? aspect, 'aspect'));
  } else if (row.group === 'label') badges.push(pill('展签变化', 'changed'));
  else badges.push(pill('一致', 'same'));
  return node('article', {
    class: 'diff-row', 'data-diff-row': '', 'data-id': row.id,
    'data-kind': row.kind, 'data-group': row.group,
    'data-position-delta': row.positionDelta ? '' : null,
    id: 'row-' + row.id, tabindex: '-1',
  },
  node('header', { class: 'diff-row-head' },
    node('div', { class: 'diff-row-title' },
      node('h3', {}, name + (row.name.en && row.name.en !== name ? ' · ' + row.name.en : '')),
      node('div', { class: 'pill-line' }, badges)),
    evidenceLink(model, row, locale)),
  node('div', { class: 'pair maps' }, mapSide(model, 'before', row), mapSide(model, 'after', row)));
}

function labelCell(model, row, locale, side) {
  const cell = row.labels[locale][side];
  const edition = side === 'before' ? model.before : model.after;
  const attrs = { class: 'label-cell cell-' + cell.status, 'data-cell': side, 'data-status': cell.status };
  const head = node('div', { class: 'cell-head' }, node('strong', {}, '展本 ' + edition.number));
  if (cell.status === 'available') {
    return node('div', attrs, head,
      node('p', { class: 'cell-caption' }, cell.title),
      ...cell.lines.map(line => node('p', { class: 'label-line', 'data-label-line': '' }, line)));
  }
  if (cell.status === 'not-issued') {
    return node('div', attrs, head,
      node('p', { class: 'state-note state-not-issued' }, '本版这次未发行' + model.localeNames[locale] + '版本'),
      node('p', { class: 'muted state-sub' },
        '该版发行语言：' + edition.locales.map(code => model.localeNames[code]).join('、') +
        '；格位仍可核对，不以其他展本的文字补位。'));
  }
  return node('div', attrs, head,
    node('p', { class: 'state-note state-absent' }, '这件展品在该版中原本不存在'),
    node('p', { class: 'muted state-sub' }, '没有属于这一册的展签或格位记录。'));
}

function renderLabelRows(model, locale, container) {
  container.replaceChildren(...model.rows.map(row => {
    const comparison = row.labels[locale].comparison;
    const tone = comparison === 'changed' ? 'changed' : comparison === 'same' ? 'same' :
      comparison === 'absent-side' ? 'absent' : 'not-issued';
    const text = comparison === 'changed' ? '确有文字变化' : comparison === 'same' ? '文字一致' :
      comparison === 'absent-side' ? '一侧原本无此展件' : '仅一侧发行该语言';
    const displayName = locale === 'en' ? (row.name.en || row.name.zh || row.id) : (row.name.zh || row.id);
    return node('article', { class: 'label-row', 'data-label-row': '', 'data-id': row.id },
      node('header', { class: 'label-row-head' },
        node('h3', {}, displayName), pill(text, tone), evidenceLink(model, row, locale, 'evidence-link-sm')),
      node('div', { class: 'pair label-cells' },
        labelCell(model, row, locale, 'before'), labelCell(model, row, locale, 'after')));
  }));
}

function pairForm(model, read, localeSelect) {
  const before = String(model.before.number);
  const after = String(model.after.number);
  const allButton = node('button', { type: 'button', class: 'secondary', 'data-load-all': '' },
    '载入全部展本列表');
  const form = node('form', {
    class: 'frame pair-form',
    onsubmit: event => {
      event.preventDefault();
      const data = new URLSearchParams(new FormData(form));
      data.set('view', 'difference');
      data.set('locale', localeSelect.value);
      const link = node('a', { href: '/?' + data.toString() });
      form.append(link);
      link.click();
      link.remove();
    },
  },
  node('div', { class: 'pair' },
    label('起始展本（旧）', options('before', [[before, before + ' · ' + model.before.title]], before)),
    label('对照展本（新）', options('after', [[after, after + ' · ' + model.after.title]], after))),
  node('div', { class: 'line pair-actions' },
    node('button', { type: 'submit' }, '按这两本对照'), allButton));
  allButton.addEventListener('click', async () => {
    allButton.disabled = true;
    allButton.textContent = '正在读取…';
    try {
      const editions = await read('editions');
      const choices = editions.slice().sort((a, b) => a.number - b.number)
        .map(item => [String(item.number), item.number + ' · ' + item.title +
          '（' + item.locales.map(code => code === 'zh' ? '中' : '英').join('/') + '）']);
      for (const [name, current] of [['before', before], ['after', after]]) {
        const select = form.elements[name];
        select.replaceChildren(...choices.map(([value, caption]) =>
          node('option', { value, selected: value === current }, caption)));
      }
      allButton.textContent = '列表已载入';
      allButton.title = '已载入全部 ' + editions.length + ' 本展本，可在下拉框中更换对照';
      allButton.setAttribute('aria-label', '展本列表已载入，共 ' + editions.length + ' 本');
      allButton.disabled = false;
    } catch (error) {
      allButton.disabled = false;
      allButton.textContent = '列表读取失败，点此重试';
      allButton.addEventListener('click', () => allButton.click(), { once: true });
    }
  });
  return form;
}

function errorPanel(error, refresh, before, after) {
  return [
    heading('无法打开对照工作区', error.message),
    node('section', { class: 'frame error-panel', 'data-compare-error': '' },
      node('p', {}, '链接指定的仍是第 ' + (before ?? '?') + ' 本与第 ' + (after ?? '?') + ' 本；重试不会改用其他展本。'),
      node('div', { class: 'line' },
        node('button', { type: 'button', onclick: () => refresh() }, '重试同一对展本'),
        node('a', { class: 'evidence-link', href: '/' }, '返回目录'))),
  ];
}

function picker(read) {
  return read('editions').then(editions => {
    if (editions.length < 2) {
      return [heading('比较历史展本', '发布两个展本后可以对照。')];
    }
    const ordered = editions.slice().sort((a, b) => b.number - a.number);
    const form = node('form', {
      class: 'frame pair-form',
      onsubmit: event => {
        event.preventDefault();
        const data = new URLSearchParams(new FormData(form));
        data.set('view', 'difference');
        const link = node('a', { href: '/?' + data.toString() });
        form.append(link);
        link.click();
        link.remove();
      },
    },
      node('div', { class: 'pair' },
        label('起始展本（旧）', options('before', ordered.map(item => [String(item.number), item.number + ' · ' + item.title]),
          String(ordered[1].number))),
        label('对照展本（新）', options('after', ordered.map(item => [String(item.number), item.number + ' · ' + item.title]),
          String(ordered[0].number)))),
      label('比较语言', options('locale', [['zh', '简体中文'], ['en', 'English']], 'zh')),
      node('button', { type: 'submit' }, '比较'));
    return [heading('对照两本旧展本', '从列表指定要核对的两本；也可以直接打开馆员收到的对照链接。'), form];
  });
}

export async function render({ read, query, refresh }) {
  const rawBefore = query.get('before');
  const rawAfter = query.get('after');
  if (!rawBefore || !rawAfter) return picker(read);

  const key = rawBefore + '|' + rawAfter;
  let model = cache.get(key);
  if (!model) {
    try {
      model = await read('compare', { before: rawBefore, after: rawAfter });
      cache.set(key, model);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return errorPanel(error, refresh, rawBefore, rawAfter);
    }
  }

  const initialLocale = ['zh', 'en'].includes(query.get('locale'))
    ? query.get('locale') : (model.commonLocales[0] ?? model.locales[0]);
  const state = { locale: initialLocale };

  const localeChoices = model.locales.map(code => {
    const issuedBy = [model.before, model.after].filter(edition => edition.locales.includes(code)).length;
    return [code, model.localeNames[code] + (issuedBy === 2 ? ' · 两本均发行' : ' · 仅一本发行')];
  });
  const localeSelect = options('locale', localeChoices, state.locale);
  localeSelect.dataset.locale = '';
  localeSelect.setAttribute('aria-label', '按到场语言核对展签');

  const labelContainer = node('div', { 'data-label-rows': '' });
  const summaryLabels = node('span', { 'data-summary-labels': '' });

  function switchLocale(code) {
    state.locale = code;
    const url = new URL(location.href);
    url.searchParams.set('locale', code);
    history.replaceState(null, '', url.toString());
    summaryLabels.textContent = '展签文字变化 ' + (model.counts.labelChanged[code] ?? 0) + ' 件';
    renderLabelRows(model, code, labelContainer);
    root.querySelectorAll('a[data-evidence]').forEach(link => {
      link.setAttribute('href', evidenceHref(model, link.dataset.id, code));
    });
    performance.mark('compare:locale-' + code);
  }
  localeSelect.addEventListener('change', () => switchLocale(localeSelect.value));

  const summary = node('p', { class: 'summary-strip', 'data-summary': '' },
    pill('移动展位 ' + model.counts.moved, 'move'),
    pill('撤出 ' + model.counts.removed, 'removed'),
    pill('增设 ' + model.counts.added, 'added'),
    node('span', { class: 'summary-text' }, '当前语言：' + model.localeNames[state.locale] + ' · '),
    summaryLabels);

  const availability = node('div', { class: 'availability' },
    [model.before, model.after].map(edition => node('p', { class: 'availability-item', 'data-edition-locales': edition.number },
      '展本 ' + edition.number + '《' + edition.title + '》发行语言：' +
      edition.locales.map(code => model.localeNames[code]).join('、'))));

  const layoutRows = model.rows.map(row => diffRow(model, row, state.locale));
  const layoutSection = node('section', { class: 'frame', 'data-group': 'layout' },
    node('h2', {}, '一、展位去向、增减与实物布置'),
    node('p', { class: 'muted' }, '两侧小图按同一展墙格位绘制，灰色为通道与设备空间；坐标从左上角 1 计数。'),
    node('div', { class: 'diff-list', 'data-layout-rows': '' }, layoutRows));

  const legend = node('div', { class: 'legend', 'data-legend': '' },
    pill('确有文字变化', 'changed'), pill('这次没发行该语言', 'not-issued'),
    pill('这件展品原本不存在', 'absent'), pill('文字一致', 'same'));

  const labelsSection = node('section', { class: 'frame', 'data-group': 'labels' },
    node('h2', {}, '二、按到场语言核对展签'),
    node('div', { class: 'line locale-line' }, node('label', {}, node('span', {}, '核对语言'), localeSelect)),
    legend, labelContainer);

  const digest = node('p', { class: 'digest', 'data-digest-pair': '' },
    '展本 ' + model.before.number + ' 校验和 ' + model.before.digest + ' ｜ 展本 ' + model.after.number +
    ' 校验和 ' + model.after.digest);

  const root = node('section', {
    class: 'workspace', 'data-compare': '',
    'data-before': model.before.number, 'data-after': model.after.number,
  },
  heading('对照展本 ' + model.before.number + ' → ' + model.after.number,
    model.before.title + ' · ' + dateLabel(model.before.publishedAt) + ' 对 ' +
    model.after.title + ' · ' + dateLabel(model.after.publishedAt)),
  model.renamed ? node('p', { class: 'title-change', 'data-change': 'title' }, '展名已更新。') : null,
  model.renamed ? node('p', { class: 'muted title-pair' }, '展名：' + model.titleBefore + ' → ' + model.titleAfter) : null,
  pairForm(model, read, localeSelect),
  node('p', { class: 'pin-note', 'data-pin-pair': '' },
    '这条链接固定对照第 ' + model.before.number + ' 本与第 ' + model.after.number +
    ' 本；列表更换、打开证据、重试或期间新出版展本，都不会改动这一对，也不会用新刊补旧刊的缺项。'),
  availability, summary, layoutSection, labelsSection, digest);

  switchLocale(state.locale);
  performance.mark('compare:positions-ready');

  const locateId = query.get('locate');
  if (locateId) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = root.querySelector('[data-diff-row][data-id="' + locateId + '"]');
      if (target) {
        target.scrollIntoView({ block: 'center' });
        target.focus({ preventScroll: true });
        performance.mark('compare:return-row');
      }
    }));
  }
  return [root];
}
