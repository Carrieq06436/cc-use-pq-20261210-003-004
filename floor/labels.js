const localized = /[^\p{Script=Latin}\u0000-\u00ff]/u;
const segmenters = new Map(['zh', 'en'].map(locale =>
  [locale, new Intl.Segmenter(locale, { granularity: 'grapheme' })]));

function width(text) {
  return localized.test(text) ? 2 : 1;
}

function split(value, locale, max) {
  const words = locale === 'en' ? value.split(/\s+/u).filter(Boolean) :
    [...segmenters.get(locale).segment(value)].map(item => item.segment);
  const lines = [];
  let text = '';
  let used = 0;
  for (const token of words) {
    const join = locale === 'en' && text ? ' ' : '';
    const size = [...segmenters.get(locale).segment(join + token)]
      .reduce((sum, unit) => sum + width(unit.segment), 0);
    if (used + size > max && text) {
      lines.push(text);
      text = token;
      used = size - join.length;
    } else {
      text += join + token;
      used += size;
    }
  }
  if (text) lines.push(text);
  return lines;
}

export function signage(fabric, labels, locales, cells) {
  const lines = {};
  const issues = [];
  const columns = cells * 18;
  for (const locale of locales) {
    const text = labels[locale];
    if (!text) {
      issues.push({ code: 'translation', locale, message: '缺少本场语言展签' });
      continue;
    }
    const content = split(text, locale, columns);
    if (content.some(line => [...line].reduce((n, unit) => n + width(unit), 0) > columns)) {
      issues.push({ code: 'label-word', locale, message: '展签包含无法放入版面的长词' });
    }
    lines[locale] = { title: fabric.names[locale], content };
  }
  const rows = Object.values(lines).reduce((sum, line) => sum + 1 + line.content.length, 0);
  if (rows > 9) issues.push({ code: 'label-space', message: '展签合计超过九行' });
  return { rows, columns, lines, issues };
}
