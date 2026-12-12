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
  const blocked = opts.blocked ?? null; // Set<cellKey>：不敢踏進的格子（例如被槍尖封住的路）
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
      if (blocked && blocked.has(k)) continue;
      seen.set(k, { x: nx, y: ny, cost: curNode.cost + 1, prev: key(cur.x, cur.y) });
      queue.push({ x: nx, y: ny });
    }
  }
  return seen;
}

/** 可到達的格子（含起點，cost=0）。ZOC：進入敵人相鄰格即停；輕功 ignoreZoc 無視；opts.blocked 的格子不進。 */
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
 *  cross   十字：以目標格（或 origin）為中心，四臂各 range 格（range 0 = 只有中心一格）
 *  crook   劍：直刺 range 格；crook=±1 時最後一格往左/右斜折一格
 *  dash    拳：突進線，range 格衝刺 + 前方一格出拳（危險區＝整條線）
 *  frontback 棍：前後各 range 格橫掃
 *  gap     掌：隔一格打，只打正前方第 range 格（預設 2）
 *  pierce 可給 length 限制長度（槍 3–4 格）；不給則一路到邊界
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
      const len = spec.type === 'pierce' ? (spec.length ?? Math.max(bounds.cols, bounds.rows)) : range;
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
    case 'crook': {
      const r = spec.range ?? 3;
      const bend = Math.sign(spec.crook ?? 0);
      for (let d = 1; d < r; d++) add(origin.x + f.dx * d, origin.y + f.dy * d);
      add(origin.x + f.dx * r + side.dx * bend, origin.y + f.dy * r + side.dy * bend);
      break;
    }
    case 'dash': {
      for (let d = 1; d <= range + 1; d++) add(origin.x + f.dx * d, origin.y + f.dy * d);
      break;
    }
    case 'frontback': {
      for (let d = 1; d <= range; d++) {
        add(origin.x + f.dx * d, origin.y + f.dy * d);
        add(origin.x - f.dx * d, origin.y - f.dy * d);
      }
      break;
    }
    case 'gap': {
      const r = spec.range ?? 2;
      add(origin.x + f.dx * r, origin.y + f.dy * r);
      break;
    }
    default:
      throw new Error(`unknown shape ${spec.type}`);
  }
  return [...out.values()].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** 劍的斜折方向：目標格偏左/偏右回 ±1，正前方回 0（以 shape_cells 的左右向量為準）。 */
export function crook_side(origin, target) {
  const f = facing_of(origin, target);
  const side = { dx: -f.dy, dy: f.dx };
  const lat = (target.x - origin.x) * side.dx + (target.y - origin.y) * side.dy;
  return Math.sign(lat);
}

/** 曼哈頓距離是否落在 [min, max]（暗器的射程）。 */
export const in_reach = (origin, t, min, max) => { const d = manhattan(origin, t); return d >= min && d <= max; };

// ---------- 位移小工具（拳的突進、擊退、槍尖封路） ----------
/** 沿方向往前衝，最多 maxSteps 格，遇到人或邊界就停在前一格。回 {x,y,path}（path 含起點）。 */
export function dash_landing(grid, origin, dir, maxSteps) {
  const f = facing_of(origin, dir);
  let x = origin.x, y = origin.y;
  const path = [{ x, y }];
  for (let i = 0; i < maxSteps; i++) {
    if (!isFree(grid, x + f.dx, y + f.dy)) break;
    x += f.dx; y += f.dy;
    path.push({ x, y });
  }
  return { x, y, path };
}
/** 被擊退：往 dir 推 n 格，撞到人或邊界就停。回落點。 */
export function knock_cell(grid, from, dir, n = 1) {
  let x = from.x, y = from.y;
  for (let i = 0; i < n; i++) {
    if (!isFree(grid, x + dir.dx, y + dir.dy)) break;
    x += dir.dx; y += dir.dy;
  }
  return { x, y };
}
/** 槍尖前方：從 origin 往前第 length+1 … length+n 格（裁邊）。 */
export function tip_ahead(origin, dir, length, n, bounds = { cols: COLS, rows: ROWS }) {
  const f = facing_of(origin, dir);
  const out = [];
  for (let d = length + 1; d <= length + n; d++) {
    const x = origin.x + f.dx * d, y = origin.y + f.dy * d;
    if (x >= 0 && y >= 0 && x < bounds.cols && y < bounds.rows) out.push({ x, y });
  }
  return out;
}

// ---------- 輕功身法層（不算兵器；無視控制領域） ----------
export const QINGGONG = {
  line: { id: 'line', name: '直線竄' },
  angle: { id: 'angle', name: '折角' },
  step: { id: 'step', name: '原地閃一步' },
};
/**
 * qinggong_options(grid, origin, style, opts) → [{x,y,path}]
 *  line  直線竄：四向直竄 opts.min..opts.max 格（預設 2..3），可越過人頭，落點要空
 *  angle 折角：先往一軸 1–2 格再折 1–2 格（L 形），轉角格只需在場內
 *  step  原地閃一步：八方相鄰一格
 * path 含起點、（折角的）轉角與落點，給殘影用。無視 ZOC。
 */
export function qinggong_options(grid, origin, style, opts = {}) {
  const out = new Map();
  const push = (mid, to) => {
    if (!inBounds(grid, to.x, to.y) || !isFree(grid, to.x, to.y)) return;
    if (mid && !inBounds(grid, mid.x, mid.y)) return;
    const k = key(to.x, to.y);
    if (out.has(k)) return;
    out.set(k, { x: to.x, y: to.y, path: mid ? [{ x: origin.x, y: origin.y }, mid, to] : [{ x: origin.x, y: origin.y }, to] });
  };
  if (style === 'line') {
    const min = opts.min ?? 2, max = opts.max ?? 3;
    for (const [dx, dy] of DIRS4) for (let d = min; d <= max; d++) push(null, { x: origin.x + dx * d, y: origin.y + dy * d });
  } else if (style === 'angle') {
    for (const [ax, ay] of DIRS4) {
      const perp = [[-ay, ax], [ay, -ax]];
      for (const [la, lb] of [[1, 1], [1, 2], [2, 1]])
        for (const [bx, by] of perp) {
          const mid = { x: origin.x + ax * la, y: origin.y + ay * la };
          push(mid, { x: mid.x + bx * lb, y: mid.y + by * lb });
        }
    }
  } else if (style === 'step') {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) push(null, { x: origin.x + dx, y: origin.y + dy });
  } else throw new Error(`unknown qinggong ${style}`);
  return [...out.values()].sort((a, b) => a.y - b.y || a.x - b.x);
}
