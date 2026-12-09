export const lamps = Object.freeze({
  gallery: Object.freeze({ caption: '展墙中光', lux: 88, factors: Object.freeze([1, 1, 1]) }),
  daylight: Object.freeze({ caption: '近窗亮光', lux: 145, factors: Object.freeze([0.91, 1.03, 1.14]) }),
  conservation: Object.freeze({ caption: '柔和保护光', lux: 64, factors: Object.freeze([1.13, 0.95, 0.79]) }),
});

export function exposure(motif, lamp, nearWindow) {
  const light = Object.hasOwn(lamps, lamp) ? lamps[lamp] : null;
  if (!light) return null;
  const total = light.lux + (nearWindow ? 34 : 0);
  return { total, limit: motif.fragile, pass: total <= motif.fragile };
}

function channel(hex, index) {
  return Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
}

export function palette(colors, lamp) {
  if (!Object.hasOwn(lamps, lamp)) throw new RangeError('灯光档位无效');
  return colors.map(hex => lamps[lamp].factors.map((factor, index) =>
    Math.min(255, Math.round(channel(hex, index) * factor))));
}

function relativeLuminance(rgb) {
  return rgb.map(value => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
}

export function contrast(colors, lamp) {
  const values = palette(colors, lamp).map(relativeLuminance);
  const max = Math.max(...values);
  const min = Math.min(...values);
  return Math.round((max + 0.05) / (min + 0.05) * 100) / 100;
}
