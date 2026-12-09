export const hall = Object.freeze({
  columns: 10,
  rows: 6,
  windows: Object.freeze([8, 9]),
  keepClear: Object.freeze([
    Object.freeze({ x: 0, y: 0, w: 10, h: 1, name: '入口通道' }),
    Object.freeze({ x: 0, y: 1, w: 1, h: 5, name: '西侧过道' }),
    Object.freeze({ x: 5, y: 4, w: 1, h: 2, name: '配电位' }),
  ]),
});

export function intersects(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function footprint(fabric, place, signRows) {
  const rotated = place.angle === 90;
  return {
    x: place.x, y: place.y,
    w: rotated ? fabric.height : fabric.width,
    h: (rotated ? fabric.width : fabric.height) + Math.ceil(signRows / 3),
  };
}

export function roomIssues(box, others) {
  const issues = [];
  if (box.x < 0 || box.y < 0 || box.x + box.w > hall.columns || box.y + box.h > hall.rows) {
    issues.push({ code: 'bounds', message: '展件与展签所需范围超出展墙' });
  }
  for (const reserved of hall.keepClear) {
    if (intersects(box, reserved)) issues.push({ code: 'clearance', message: '占用了' + reserved.name });
  }
  for (const item of others) {
    if (intersects(box, item.box)) issues.push({ code: 'overlap', message: '与另一展件或展签重叠', other: item.id });
  }
  return issues;
}

export function touchesWindow(box) {
  return hall.windows.some(column => column >= box.x && column < box.x + box.w);
}

export function walkingOrder(pieces) {
  return [...pieces].sort((left, right) =>
    left.box.y - right.box.y || left.box.x - right.box.x || left.id.localeCompare(right.id));
}
