import { paint } from '../weave/raster.js';
import { heading, node } from './ui.js';

const strings = {
  zh: { edition: '展本', place: '位置', sample: '缩样', detail: '细节', index: '展件索引', map: '历史展墙平面', view: '查看' },
  en: { edition: 'Edition', place: 'Position', sample: 'Sample', detail: 'Detail', index: 'Exhibits', map: 'Archived floor map', view: 'View ' },
};

function artifact(item, text) {
  const caption = item.sign.title;
  const canvas = node('canvas', { class: 'swatch', width: 160, height: 160, 'aria-label': caption });
  paint(canvas, item.image, item);
  return node('article', { class: 'card', id: 'work-' + item.id, 'data-item': item.id, 'data-quality': item.quality, tabindex: '-1' },
    node('h2', {}, caption),
    node('p', {}, text.place + ' ' + (item.box.x + 1) + ',' + (item.box.y + 1) + ' · ' + text[item.quality]),
    canvas, item.sign.content.map(line => node('p', { 'data-label': '' }, line)));
}

function floorMap(entry, text) {
  const { columns, rows, keepClear } = entry.hall;
  const staged = node('div', { class: 'grid', 'aria-label': text.map,
    style: 'grid-template-columns: repeat(' + columns + ', 1fr); grid-template-rows: repeat(' +
      rows + ', minmax(24px, auto))' });
  for (const box of keepClear) staged.append(node('div', { class: 'map-block', 'aria-hidden': 'true',
    style: gridArea(box) }));
  for (const item of entry.pieces) {
    const target = 'work-' + item.id;
    staged.append(node('button', {
      type: 'button', class: 'map-work', style: gridArea(item.box), 'aria-label': text.view + item.sign.title,
      onclick: () => {
        const detail = document.getElementById(target);
        detail.focus({ preventScroll: true });
        detail.scrollIntoView({ block: 'nearest' });
      },
    }, item.sign.title));
  }
  return staged;
}

function gridArea(box) {
  return 'grid-area: ' + (box.y + 1) + ' / ' + (box.x + 1) + ' / span ' + box.h + ' / span ' + box.w;
}

export async function render({ read, query }) {
  const entry = await read('visit', { number: query.get('number'), locale: query.get('locale') ?? 'zh' });
  const text = strings[entry.locale];
  return [node('section', { lang: entry.locale, 'data-visit': entry.number },
    heading(entry.title, text.edition + ' ' + entry.number + ' · ' + entry.publishedAt),
    node('nav', { 'aria-label': text.index }, entry.locales.map(locale =>
      node('a', { href: '/?view=visit&number=' + entry.number + '&locale=' + locale,
        lang: locale, 'aria-current': entry.locale === locale ? 'page' : null },
      locale === 'en' ? 'English' : '简体中文'))),
    floorMap(entry, text),
    node('div', { class: 'display' }, entry.pieces.map(item => artifact(item, text))),
    node('p', { class: 'digest', 'data-digest': entry.digest }, entry.digest))];
}
