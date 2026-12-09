const motifs = [
  {
    id: 'brook', names: { zh: '回水纹', en: 'Brook bends' },
    note: { zh: '转折织道以深浅蓝交替，借用溪水绕石的形象。', en: 'Alternating blue threads trace the turns of a brook.' },
    repeat: ['11110001', '12221012', '12002121', '12021120', '12012002', '12120221', '12102221', '11010001'],
    colors: ['233451', '426e91', 'b9d2d9', 'e0b878'],
    width: 2, height: 3, fragile: 95, rights: { zh: 'detail', en: 'detail' }, fiber: 'silk',
  },
  {
    id: 'mulberry', names: { zh: '桑叶小径', en: 'Mulberry lane' },
    note: { zh: '菱形叶脉逐行归拢，角上浅线表示小径。', en: 'Diamond leaves meet in rows beside pale pathways.' },
    repeat: ['0121210', '1232321', '2303032', '3232323', '2303032', '1232321', '0121210'],
    colors: ['334036', '607558', 'bac89e', 'd6bb79'],
    width: 3, height: 2, fragile: 125, rights: { zh: 'detail', en: 'sample' }, fiber: 'silk',
  },
  {
    id: 'lantern', names: { zh: '双灯格', en: 'Lantern squares' },
    note: { zh: '两组经线围合取光，金线只沿小格边缘显色。', en: 'Gold accents catch the eye along each small square.' },
    repeat: ['301030', '021120', '212212', '021120', '301030', '110011'],
    colors: ['4a302a', '903e2f', 'cf7241', 'ebca87'],
    width: 2, height: 2, fragile: 180, rights: { zh: 'detail', en: 'detail' }, fiber: 'blend',
  },
  {
    id: 'reed', names: { zh: '苇脊', en: 'Reed ridges' },
    note: { zh: '竖向起伏由细纬线形成，留白衬托叶尖。', en: 'Fine threads shape upright ridges around the reed tips.' },
    repeat: ['1200021', '0120210', '0012100', '0002000', '0012100', '0120210'],
    colors: ['263a43', '5a7974', 'c4af77', 'e1d4c0'],
    width: 1, height: 3, fragile: 75, rights: { zh: 'sample', en: 'sample' }, fiber: 'silk',
  },
  {
    id: 'cloud', names: { zh: '薄云边', en: 'Cloud hem' },
    note: { zh: '边缘织道逐步错开，排列留出一条素色缝。', en: 'Staggered threads leave a plain seam beside the hem.' },
    repeat: ['011223', '102231', '221310', '233100', '310022', '100221'],
    colors: ['5d4553', '877080', 'b998a2', 'e6c7be'],
    width: 2, height: 2, fragile: 110, rights: { zh: 'detail', en: 'none' }, fiber: 'silk',
  },
  {
    id: 'granary', names: { zh: '谷仓斜纹', en: 'Granary twill' },
    note: { zh: '暖色斜纹绕过重色底线，适合观察经纬换向。', en: 'Warm diagonal ribs cross a darker ground thread.' },
    repeat: ['012301', '123012', '230123', '301230', '012301', '123012'],
    colors: ['533929', '886044', 'c2824e', 'e6b677'],
    width: 3, height: 1, fragile: 155, rights: { zh: 'sample', en: 'sample' }, fiber: 'blend',
  },
];

function freezeMotif(motif) {
  Object.freeze(motif.repeat);
  Object.freeze(motif.colors);
  Object.freeze(motif.names);
  Object.freeze(motif.note);
  Object.freeze(motif.rights);
  return Object.freeze(motif);
}

export const fabrics = Object.freeze(motifs.map(freezeMotif));
const byId = new Map(fabrics.map(fabric => [fabric.id, fabric]));
export const languages = Object.freeze({ zh: '简体中文', en: 'English' });

export function fabric(id) {
  return byId.get(id);
}

export function catalog() {
  return fabrics.map(({ id, names, width, height, fragile, rights, fiber }) => ({
    id, names, width, height, fragile, rights, fiber,
  }));
}

export function source(id) {
  const row = fabric(id);
  if (!row) return null;
  const { repeat, colors, note, fiber } = row;
  return { repeat, colors, note, fiber };
}
