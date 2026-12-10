import { fabric } from '../weave/catalog.js';
import { requireValue } from '../floor/plan.js';

const LOCALE_ORDER = ['zh', 'en'];
const LOCALE_NAMES = { zh: '简体中文', en: 'English' };

export function localeName(locale) {
  return LOCALE_NAMES[locale] ?? locale;
}

function orderedLocales(locales) {
  const known = LOCALE_ORDER.filter(locale => locales.includes(locale));
  const rest = locales.filter(locale => !LOCALE_ORDER.includes(locale));
  return [...known, ...rest];
}

export function pairSummary(snapshot) {
  return {
    number: snapshot.number,
    revision: snapshot.revision,
    publishedAt: snapshot.publishedAt,
    title: snapshot.title,
    locales: [...snapshot.locales],
    count: snapshot.pieces.length,
    digest: snapshot.digest,
  };
}

function layoutFlags(before, after) {
  if (!before || !after) {
    return { anchor: false, box: false, rotation: false, lighting: false, rendition: false };
  }
  return {
    anchor: before.box.x !== after.box.x || before.box.y !== after.box.y,
    box: JSON.stringify(before.box) !== JSON.stringify(after.box),
    rotation: before.angle !== after.angle,
    lighting: before.lamp !== after.lamp || JSON.stringify(before.light) !== JSON.stringify(after.light),
    rendition: before.quality !== after.quality ||
      JSON.stringify(before.image) !== JSON.stringify(after.image),
  };
}

function layoutView(piece) {
  if (!piece) return null;
  return {
    id: piece.id, box: { ...piece.box }, x: piece.box.x, y: piece.box.y,
    angle: piece.angle, lamp: piece.lamp, light: piece.light,
    quality: piece.quality, contrast: piece.contrast,
  };
}

// A label cell never guesses across editions: absent piece and unpublished
// language are distinct states, and text is only compared when both sides
// actually issued that language for this exact frozen piece.
function labelCell(piece, editionLocales, locale) {
  if (!piece) return { status: 'absent', title: null, lines: null, text: null };
  if (!editionLocales.includes(locale)) {
    return { status: 'not-issued', title: null, lines: null, text: null };
  }
  const sign = piece.sign?.[locale];
  if (!sign) return { status: 'not-issued', title: null, lines: null, text: null };
  return { status: 'available', title: sign.title, lines: [...sign.content], text: sign.content.join('\n') };
}

function compareCells(beforeCell, afterCell) {
  if (beforeCell.status === 'available' && afterCell.status === 'available') {
    const same = beforeCell.title === afterCell.title &&
      JSON.stringify(beforeCell.lines) === JSON.stringify(afterCell.lines);
    return same ? 'same' : 'changed';
  }
  if (beforeCell.status === 'absent' || afterCell.status === 'absent') return 'absent-side';
  return 'unilateral-language';
}

function walkingRank(piece) {
  return piece ? piece.box.y * 10 + piece.box.x : 999;
}

export function compareSnapshots(before, after) {
  requireValue(before.number !== after.number, 'compare', '请选择不同展本');
  const first = new Map(before.pieces.map(piece => [piece.id, piece]));
  const next = new Map(after.pieces.map(piece => [piece.id, piece]));
  const ids = [];
  for (const piece of [...before.pieces, ...after.pieces]) {
    if (!ids.includes(piece.id)) ids.push(piece.id);
  }
  const locales = orderedLocales([...new Set([...before.locales, ...after.locales])]);
  const commonLocales = before.locales.filter(locale => after.locales.includes(locale));

  const rows = ids.map(id => {
    const left = first.get(id) ?? null;
    const right = next.get(id) ?? null;
    const flags = layoutFlags(left, right);
    const kind = !left ? 'added' : !right ? 'removed' : 'updated';
    const layoutAspects = Object.entries(flags).filter(([, changed]) => changed).map(([name]) => name);
    const labels = {};
    for (const locale of locales) {
      const beforeCell = labelCell(left, before.locales, locale);
      const afterCell = labelCell(right, after.locales, locale);
      labels[locale] = { before: beforeCell, after: afterCell, comparison: compareCells(beforeCell, afterCell) };
    }
    const name = {
      zh: left?.sign?.zh?.title ?? right?.sign?.zh?.title ?? null,
      en: left?.sign?.en?.title ?? right?.sign?.en?.title ?? null,
    };
    const labelChanged = locales.some(locale => compareCells(labelCell(left, before.locales, locale),
      labelCell(right, after.locales, locale)) === 'changed');
    const group = kind === 'added' ? 'added' : kind === 'removed' ? 'removed' :
      layoutAspects.length ? 'moved' : labelChanged ? 'label' : 'same';
    return {
      id, kind, name, group,
      layoutAspects,
      positionDelta: Boolean(flags.anchor || flags.rotation || flags.box),
      before: layoutView(left), after: layoutView(right),
      labels,
      rankBefore: walkingRank(left), rankAfter: walkingRank(right),
    };
  });

  const groupOrder = { moved: 0, label: 1, removed: 2, added: 3, same: 4 };
  rows.sort((a, b) => {
    if (groupOrder[a.group] !== groupOrder[b.group]) return groupOrder[a.group] - groupOrder[b.group];
    if (a.group === 'removed') return a.rankBefore - b.rankBefore || a.id.localeCompare(b.id);
    if (a.group === 'added') return a.rankAfter - b.rankAfter || a.id.localeCompare(b.id);
    return a.rankBefore - b.rankBefore || a.id.localeCompare(b.id);
  });

  const labelChanges = {};
  const notIssued = {};
  for (const locale of locales) {
    labelChanges[locale] = rows.filter(row => row.labels[locale].comparison === 'changed').map(row => row.id);
    notIssued[locale] = {
      beforeOnly: rows.filter(row => row.before && !before.locales.includes(locale)).map(row => row.id),
      afterOnly: rows.filter(row => row.after && !after.locales.includes(locale)).map(row => row.id),
    };
  }
  const counts = {
    moved: rows.filter(row => row.group === 'moved').length,
    labelOnly: rows.filter(row => row.group === 'label').length,
    added: rows.filter(row => row.kind === 'added').length,
    removed: rows.filter(row => row.kind === 'removed').length,
    same: rows.filter(row => row.group === 'same').length,
    labelChanged: Object.fromEntries(locales.map(locale => [locale, labelChanges[locale].length])),
  };

  return {
    before: pairSummary(before),
    after: pairSummary(after),
    hall: before.hall,
    locales,
    localeNames: Object.fromEntries(locales.map(locale => [locale, localeName(locale)])),
    commonLocales,
    renamed: before.title !== after.title,
    titleBefore: before.title,
    titleAfter: after.title,
    counts,
    labelChanges,
    notIssued,
    rows,
  };
}

export function evidenceFor(before, after, id) {
  requireValue(fabric(id), 'fabric', '未登记的织样', 404);
  const left = before.pieces.find(piece => piece.id === id) ?? null;
  const right = after.pieces.find(piece => piece.id === id) ?? null;
  requireValue(left || right, 'piece', '指定两本展本中都没有这件展件', 404);
  return {
    id,
    hall: before.hall,
    before: { edition: pairSummary(before), piece: left },
    after: { edition: pairSummary(after), piece: right },
  };
}
