import { fabric, languages } from '../weave/catalog.js';
import { contrast, exposure, lamps } from '../weave/light.js';
import { footprint, roomIssues, touchesWindow, walkingOrder } from './space.js';
import { signage } from './labels.js';

export class Problem extends Error {
  constructor(code, message, status = 400, details) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function requireValue(condition, code, message, status, details) {
  if (!condition) throw new Problem(code, message, status, details);
}

function object(input) {
  requireValue(input && typeof input === 'object' && !Array.isArray(input), 'object', '需要提交对象');
  return input;
}

export function text(input, limit, name) {
  requireValue(typeof input === 'string' && input.trim().length && input.length <= limit,
    'text', name + '为空或太长');
  requireValue(!/[\u0000-\u001f\u007f]/u.test(input), 'text', name + '包含控制字符');
  return input.trim().normalize('NFC');
}

export function locales(input) {
  requireValue(Array.isArray(input) && input.length >= 1 && input.length <= 2 &&
    input.every(locale => Object.hasOwn(languages, locale)) && new Set(input).size === input.length,
  'locale', '展览语言无效');
  return [...input];
}

export function validatePlace(input) {
  object(input);
  const item = fabric(input.id);
  requireValue(item, 'fabric', '未登记的织样', 404);
  requireValue(Number.isInteger(input.x) && Number.isInteger(input.y) &&
    input.x >= 0 && input.x < 10 && input.y >= 0 && input.y < 6, 'cell', '放置点必须是展墙上的格位');
  requireValue([0, 90].includes(input.angle), 'angle', '方向只支持 0 或 90 度');
  requireValue(Object.hasOwn(lamps, input.lamp), 'lamp', '灯光档位无效');
  requireValue(['sample', 'detail'].includes(input.quality), 'quality', '展件画面密度无效');
  const labels = {};
  for (const [key, value] of Object.entries(object(input.labels))) {
    requireValue(Object.hasOwn(languages, key), 'locale', '展签语种无效');
    if (value === '') continue;
    labels[key] = text(value, 160, '展签');
  }
  return { id: item.id, x: input.x, y: input.y, angle: input.angle, lamp: input.lamp,
    quality: input.quality, labels };
}

export function inspect(draft) {
  const items = draft.pieces.map(place => {
    const motif = fabric(place.id);
    const sign = signage(motif, place.labels, draft.locales, place.angle === 90 ? motif.height : motif.width);
    const box = footprint(motif, place, sign.rows);
    const light = exposure(motif, place.lamp, touchesWindow(box));
    return { ...place, names: motif.names, sign, box, light, contrast: contrast(motif.colors, place.lamp) };
  });
  const checks = items.map(item => {
    const issues = [...item.sign.issues, ...roomIssues(item.box, items.filter(other => other.id !== item.id))];
    if (!item.light.pass) issues.push({ code: 'light', message: '陈列照度超过织样限值' });
    const motif = fabric(item.id);
    for (const locale of draft.locales) {
      const allowed = motif.rights[locale];
      if (allowed === 'none' || (allowed !== 'detail' && item.quality === 'detail')) {
        issues.push({ code: 'rights', locale, message: '该语言的公开展示范围不含所选画面' });
      }
    }
    return { ...item, issues };
  });
  return {
    ...draft,
    pieces: walkingOrder(checks),
    canPublish: checks.length > 0 && checks.every(row => !row.issues.length),
  };
}

export function edit(draft, action) {
  object(action);
  switch (action.type) {
    case 'place': {
      const item = validatePlace(action.place);
      const pieces = [...draft.pieces.filter(row => row.id !== item.id), item];
      return { ...draft, pieces };
    }
    case 'remove': {
      requireValue(draft.pieces.some(row => row.id === action.id), 'placed', '展件尚未布置', 404);
      return { ...draft, pieces: draft.pieces.filter(row => row.id !== action.id) };
    }
    case 'languages':
      return { ...draft, locales: locales(action.locales) };
    case 'rename':
      return { ...draft, title: text(action.title, 55, '展览名称') };
    default:
      throw new Problem('action', '未知布置操作');
  }
}

export function initialDraft() {
  return { title: '织纹与光', revision: 0, locales: ['zh', 'en'], pieces: [] };
}
