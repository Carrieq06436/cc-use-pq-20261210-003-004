export function node(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (value !== null && value !== undefined && value !== false) {
      element.setAttribute(key, value === true ? '' : value);
    }
  }
  element.append(...children.flat(Infinity).filter(value => value !== undefined && value !== null && value !== false));
  return element;
}

export function label(name, input) {
  input.setAttribute('aria-label', name);
  return node('label', {}, node('span', {}, name), input);
}

export function options(name, rows, current) {
  return node('select', { name }, rows.map(([value, caption]) =>
    node('option', { value, selected: String(value) === String(current) }, caption)));
}

export function button(name, action, style = 'secondary') {
  return node('button', { type: 'button', class: style, onclick: action }, name);
}

export function heading(title, detail) {
  return node('div', {}, node('h1', {}, title), detail && node('p', { class: 'muted' }, detail));
}

export function problems(rows) {
  return rows.length ? node('ul', { class: 'issues' }, rows.map(item =>
    node('li', { 'data-code': item.code }, item.message + (item.locale ? ' · ' + item.locale : '')))) : null;
}

export async function request(path, params, { signal, body } = {}) {
  const url = new URL('/api/' + path, location.origin);
  for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
  const response = await fetch(url, {
    signal,
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message), { code: data.code, details: data.details });
  return data;
}
