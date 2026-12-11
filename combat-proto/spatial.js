// spatial.js — 純空間層：格子、佔位、移動範圍（含 ZOC）、尋路、招式形狀。
// 不認識時間、刻度、集氣；只吃座標、吐座標。
export const COLS = 10;
export const ROWS = 7;

export const key = (x, y) => `${x},${y}`;
export const keyOf = (c) => key(c.x, c.y);

// ---------- 格子與佔位 ----------
export function makeGrid(cols = COLS, rows = ROWS) {
  return { cols, rows, occupied: new Map() }; // cellKey -> unitId
}
export const inBounds = (grid, x, y) => x >= 0 && y >= 0 && x < grid.cols && y < grid.rows;
export const unitAt = (grid, x, y) => grid.occupied.get(key(x, y)) ?? null;
export const isFree = (grid, x, y) => inBounds(grid, x, y) && !grid.occupied.has(key(x, y));
export function place(grid, id, x, y) {
  if (!isFree(grid, x, y)) throw new Error(`cell ${x},${y} not free`);
  grid.occupied.set(key(x, y), id);
}
export function removeUnit(grid, id) {
  for (const [k, v] of grid.occupied) if (v === id) grid.occupied.delete(k);
}
export function moveUnit(grid, id, x, y) {
  removeUnit(grid, id);
  place(grid, id, x, y);
}
export function units_in(grid, cells) {
  const out = [];
  for (const c of cells) {
    const id = unitAt(grid, c.x, c.y);
    if (id !== null) out.push(id);
  }
  return out;
}

// ---------- 移動、ZOC、尋路 ----------
const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
export const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** 該格是否在任一敵人的控制領域（八方相鄰）內 */
export function inZoc(cell, enemies) {
  return enemies.some((e) => cheb(cell, e) <= 1 && !(cell.x === e.x && cell.y === e.y));
}

// 內部：BFS，回傳 Map(key -> {x,y,cost,prev})
function search(grid, start, movePoints, enemies, opts = {}) {
  const ignoreZoc = !!opts.ignoreZoc;
  const seen = new Map();
  seen.set(key(start.x, start.y), { x: start.x, y: start.y, cost: 0, prev: null });
  const queue = [start];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    const curNode = seen.get(key(cur.x, cur.y));
    // 起點以外，進入敵人相鄰格就必須停下
    if (curNode.cost > 0 && !ignoreZoc && inZoc(cur, enemies)) continue;
    if (curNode.cost >= movePoints) continue;
    for (const [dx, dy] of DIRS4) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!isFree(grid, nx, ny)) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.set(k, { x: nx, y: ny, cost: curNode.cost + 1, prev: key(cur.x, cur.y) });
      queue.push({ x: nx, y: ny });
    }
  }
  return seen;
}

/** 可到達的格子（含起點，cost=0）。ZOC：進入敵人相鄰格即停；輕功 ignoreZoc 無視。 */
export function move_range(grid, unitPos, movePoints, enemies = [], opts = {}) {
  const seen = search(grid, unitPos, movePoints, enemies, opts);
  return [...seen.values()]
    .map(({ x, y, cost }) => ({ x, y, cost }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/** 最短合法路徑（含起點與終點）；到不了回 null。 */
export function find_path(grid, start, goal, enemies = [], opts = {}) {
  const mp = opts.movePoints ?? Infinity;
  const seen = search(grid, start, mp, enemies, opts);
  const g = seen.get(key(goal.x, goal.y));
  if (!g) return null;
  const path = [];
  let node = g;
  while (node) {
    path.push({ x: node.x, y: node.y });
    node = node.prev ? seen.get(node.prev) : null;
  }
  return path.reverse();
}

// ---------- 招式形狀（危險區就是它的輸出） ----------
/** 取四向朝向：dirOrTarget 可以是 {dx,dy} 或目標格 {x,y}；取主軸。 */
export function facing_of(origin, t) {
  let dx, dy;
  if (t && 'dx' in t) { dx = t.dx; dy = t.dy; } else { dx = t.x - origin.x; dy = t.y - origin.y; }
  if (dx === 0 && dy === 0) return { dx: 1, dy: 0 };
  if (Math.abs(dx) >= Math.abs(dy)) return { dx: Math.sign(dx), dy: 0 };
  return { dx: 0, dy: Math.sign(dy) };
}

/**
 * shape_cells(origin, dirOrTarget, spec, bounds)
 * spec.type:
 *  single  目標格（給方向時取 origin + dir*range）
 *  line    朝向 range 格；width 可取 1 / 3 / 5
 *  pierce  貫穿：直線一路到邊界（可 width）
 *  fan     扇形：深度 d 的橫幅半寬 = min(maxHalf, start + d - 1)，深度 1..range
 *  ring    自身周圍 radius 圈（Chebyshev），預設不含自身
 *  cross   十字：以目標格（或 origin）為中心，四臂各 range 格
 * 超出邊界的格子被裁掉；結果去重並依 y,x 排序。
 */
export function shape_cells(origin, dirOrTarget, spec, bounds = { cols: COLS, rows: ROWS }) {
  const f = facing_of(origin, dirOrTarget);
  const out = new Map();
  const add = (x, y) => {
    if (x >= 0 && y >= 0 && x < bounds.cols && y < bounds.rows) out.set(key(x, y), { x, y });
  };
  const side = { dx: -f.dy, dy: f.dx }; // 左右向量
  const range = spec.range ?? 1;
  switch (spec.type) {
    case 'single': {
      if (dirOrTarget && !('dx' in dirOrTarget)) add(dirOrTarget.x, dirOrTarget.y);
      else add(origin.x + f.dx * range, origin.y + f.dy * range);
      break;
    }
    case 'line':
    case 'pierce': {
      const len = spec.type === 'pierce' ? Math.max(bounds.cols, bounds.rows) : range;
      const half = Math.floor(((spec.width ?? 1) - 1) / 2);
      for (let d = 1; d <= len; d++)
        for (let l = -half; l <= half; l++)
          add(origin.x + f.dx * d + side.dx * l, origin.y + f.dy * d + side.dy * l);
      break;
    }
    case 'fan': {
      const maxHalf = spec.maxHalf ?? Infinity;
      const start = spec.start ?? 0;
      for (let d = 1; d <= range; d++) {
        const half = Math.min(maxHalf, start + d - 1);
        for (let l = -half; l <= half; l++)
          add(origin.x + f.dx * d + side.dx * l, origin.y + f.dy * d + side.dy * l);
      }
      break;
    }
    case 'ring': {
      const r = spec.radius ?? 1;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (dx === 0 && dy === 0 && !spec.includeSelf) continue;
          add(origin.x + dx, origin.y + dy);
        }
      break;
    }
    case 'cross': {
      const c = dirOrTarget && !('dx' in dirOrTarget) ? dirOrTarget : origin;
      if (spec.includeCenter !== false) add(c.x, c.y);
      for (const [dx, dy] of DIRS4) for (let d = 1; d <= range; d++) add(c.x + dx * d, c.y + dy * d);
      break;
    }
    default:
      throw new Error(`unknown shape ${spec.type}`);
  }
  return [...out.values()].sort((a, b) => a.y - b.y || a.x - b.x);
}
