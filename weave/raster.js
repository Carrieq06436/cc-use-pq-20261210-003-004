import { palette } from './light.js';

const modulation = [
  [0.87, 0.96, 1.02, 0.98],
  [0.93, 1.05, 1.10, 1.00],
  [0.90, 1.00, 1.06, 0.96],
  [0.85, 0.92, 0.97, 0.91],
];

function checkedMatrix(row) {
  if (!row || !Array.isArray(row.colors) || !row.colors.length ||
      row.colors.length > 10 || row.colors.some(color => !/^[0-9a-f]{6}$/i.test(color))) {
    throw new RangeError('织样色表无效');
  }
  const dimensions = row.repeat?.[0]?.length;
  if (!Array.isArray(row.repeat) || !row.repeat.length || row.repeat.length > 64 ||
      !dimensions || dimensions > 64 || row.repeat.some(line => typeof line !== 'string' ||
        line.length !== dimensions || [...line].some(mark => !/^\d$/.test(mark) || Number(mark) >= row.colors.length))) {
    throw new RangeError('织样纹路矩阵无效');
  }
  return row.repeat;
}

export function rendition(row, quality, lamp, angle, size) {
  if (!['detail', 'sample'].includes(quality)) throw new RangeError('展件画面密度无效');
  if (!Number.isInteger(size) || size < 32 || size > 512) throw new RangeError('画布尺寸超出范围');
  if (![0, 90].includes(angle)) throw new RangeError('旋转角度无效');
  const repeat = checkedMatrix(row);
  const colors = palette(row.colors, lamp);
  const pitch = quality === 'detail' ? 8 : 16;
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = angle === 90 ? y : x;
      const v = angle === 90 ? size - 1 - x : y;
      const line = repeat[Math.floor(v / pitch) % repeat.length];
      const rgb = colors[Number(line[Math.floor(u / pitch) % line.length])];
      const texture = quality === 'detail' ? modulation[v % 4][u % 4] : 1;
      const offset = (y * size + x) * 4;
      pixels[offset] = rgb[0] * texture;
      pixels[offset + 1] = rgb[1] * texture;
      pixels[offset + 2] = rgb[2] * texture;
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}

export function paint(canvas, row, settings) {
  if (canvas.width !== canvas.height) throw new RangeError('展图画布必须为正方形');
  const context = canvas.getContext('2d', { alpha: false });
  const pixels = rendition(row, settings.quality, settings.lamp, settings.angle, canvas.width);
  context.putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0);
}

export function comparison(left, right) {
  if (!left.length || left.length !== right.length || left.length % 4) throw new RangeError('画面对比尺寸不一致');
  let different = 0;
  let magnitudes = 0;
  for (let offset = 0; offset < left.length; offset += 4) {
    const difference = Math.abs(left[offset] - right[offset]) +
      Math.abs(left[offset + 1] - right[offset + 1]) +
      Math.abs(left[offset + 2] - right[offset + 2]);
    if (difference) different++;
    magnitudes += difference;
  }
  return { different, meanDelta: Math.round(magnitudes / (left.length / 4) * 100) / 100 };
}
