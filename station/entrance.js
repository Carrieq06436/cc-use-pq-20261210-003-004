import { heading, node, request } from './ui.js';

const areas = {
  layout: () => import('./layout.js'),
  light: () => import('./light-table.js'),
  editions: () => import('./shelf.js'),
  visit: () => import('./visit.js'),
  difference: () => import('./difference.js'),
  evidence: () => import('./evidence.js'),
};
const main = document.querySelector('#main');
const status = document.querySelector('#status');
let navigation;

function announce(message, error = false) {
  status.textContent = message;
  status.dataset.error = String(error);
}

async function catalogView(read) {
  const { fabrics } = await read('catalog');
  return [heading('纹样巡展编排台', '从织样目录开始安排展位、展签与灯光。'),
    node('section', { class: 'catalog', 'aria-label': '织样目录' }, fabrics.map(item =>
      node('article', { class: 'card', 'data-fabric': item.id },
        node('h2', {}, item.names.zh),
        node('p', {}, item.names.en),
        node('p', {}, '基础尺寸 ' + item.width + ' × ' + item.height + ' 格 · 限值 ' + item.fragile + ' lx'),
        node('a', { href: '/?view=layout&fabric=' + item.id }, '布置' + item.names.zh))))];
}

function activate(url, push = false) {
  if (push) history.pushState(null, '', url);
  void render();
}

async function render() {
  navigation?.abort();
  const controller = navigation = new AbortController();
  const live = () => navigation === controller;
  const query = new URL(location.href).searchParams;
  const route = query.get('view');
  const view = Object.hasOwn(areas, route) ? route : 'catalog';
  const read = (path, params) => request(path, params, { signal: controller.signal });
  const report = (text, error) => { if (live()) announce(text, error); };
  const write = (path, body) => request(path, {}, { body });
  const refresh = () => { if (live()) void render(); };
  main.setAttribute('aria-busy', 'true');
  main.removeAttribute('data-view');
  main.replaceChildren();
  announce('');
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  try {
    const content = view === 'catalog' ? await catalogView(read) :
      await (await areas[view]()).render({ read, write, query, report, refresh, live });
    if (!live()) return;
    main.replaceChildren(...content);
    main.dataset.view = view;
    performance.mark(view + ':ready');
  } catch (error) {
    if (live()) {
      main.replaceChildren(heading('无法打开工作区', error.message), node('a', { href: '/' }, '返回目录'));
      report(error.message, true);
    }
  } finally {
    if (live()) main.setAttribute('aria-busy', 'false');
  }
}

document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey ||
      event.altKey || link.origin !== location.origin || link.target || link.hash || event.button !== 0) return;
  event.preventDefault();
  activate(link.href, true);
});
addEventListener('popstate', () => activate(location.href));
void render();
