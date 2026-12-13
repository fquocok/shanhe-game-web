// view/float-queue.js — 浮字接力排隊（純邏輯，不碰 DOM／canvas，Node 可直接測）。
// （2026-12-14 起由 combat-text.js 的三組分類——技能／狀態／回饋——各自用一條本佇列；規則不變：同一人同一刻只顯示一個字。）
// 規則：同一個人（或畫面上相鄰的人：左右約 2 格、上下約 1.5 格內；字寬約兩格、浮字又會往上飄，所以放寬）同一時間只顯示一個浮字；
// 後面的字排隊，前一個字加快淡出消失，淡完才換下一個跳出來（字 A 顯示 → 淡出 → 字 B 接力）。
// 隊伍最長 4 個，滿了就丟掉最舊的（過時的字不值得再顯示）；同一人連續重複的同一個字會被合併。
export const FLOAT_NEAR_X = 2.0;     // 同一組：畫面左右距離（格）
export const FLOAT_NEAR_Y = 1.5;     // 同一組：畫面上下距離（格）。座標一律是「畫面上的格」（手機轉直向後已換算）
export const FLOAT_MAX_QUEUE = 4;    // 每組最多排幾個等候
export const FLOAT_HANDOFF = 0.4;    // 有人排隊時，前一個字從跳出到換手的總時間（秒）
export const FLOAT_HANDOFF_BUSY = 0.32; // 排了兩個以上時更快一點，避免追不上戰鬥
export const FLOAT_FADE = 0.14;      // 加速淡出時的淡出時間（秒）
export const FLOAT_DEDUP = 0.25;     // 這麼短時間內同一人的同一個字視為重複

// opts（三軌浮字各自一條佇列時用，見 combat-text.js）：nearX／nearY 相鄰範圍、maxQueue、
// handoff／handoffBusy 有人排隊時的換手時間、fade 加速淡出時間、fadeTail（給了就固定在結尾前這麼多秒開始淡出，否則用 dur×0.7）。
export function createFloatQueue(opts = {}) {
  const nearX = opts.nearX ?? FLOAT_NEAR_X, nearY = opts.nearY ?? FLOAT_NEAR_Y;
  const maxQueue = opts.maxQueue ?? FLOAT_MAX_QUEUE;
  const T = { handoff: opts.handoff ?? FLOAT_HANDOFF, handoffBusy: opts.handoffBusy ?? FLOAT_HANDOFF_BUSY, fade: opts.fade ?? FLOAT_FADE, fadeTail: opts.fadeTail ?? null };
  const start = (item, now) => startItem(item, now, T);
  const speedUp = (lane, now) => speedUpLane(lane, now, T);
  const lanes = []; // { gx, gy, active, queue: [] }
  const api = {
    lanes,
    /** 排入一個浮字。f = { text, id, gx, gy（畫面上的格座標）, dur, color, size }；回傳 'shown' | 'queued' | 'merged'。 */
    push(f, now) {
      const item = { ...f, text: f.text, id: f.id, color: f.color, size: f.size ?? 1, dur: f.dur ?? 0.9, gx: f.gx, gy: f.gy, queuedAt: now, t0: 0, end: 0, fadeStart: 0 };
      let lane = lanes.find((l) => l.id === f.id) || lanes.find((l) => Math.abs(l.gx - f.gx) <= nearX && Math.abs(l.gy - f.gy) <= nearY);
      if (!lane) { lane = { id: f.id, gx: f.gx, gy: f.gy, active: null, queue: [] }; lanes.push(lane); }
      lane.gx = f.gx; lane.gy = f.gy;
      const tail = lane.queue.length ? lane.queue[lane.queue.length - 1] : lane.active;
      if (tail && tail.text === item.text && tail.id === item.id && now - (tail.queuedAt ?? tail.t0) < FLOAT_DEDUP) return 'merged';
      if (!lane.active) { start(item, now); lane.active = item; return 'shown'; }
      lane.queue.push(item);
      while (lane.queue.length > maxQueue) lane.queue.shift();
      speedUp(lane, now);
      return 'queued';
    },
    /** 每格呼叫：淡完的字換下一個。 */
    update(now) {
      for (let i = lanes.length - 1; i >= 0; i--) {
        const lane = lanes[i];
        if (lane.active && now >= lane.active.end) lane.active = null;
        if (!lane.active && lane.queue.length) { const nx = lane.queue.shift(); start(nx, now); lane.active = nx; speedUp(lane, now); }
        if (!lane.active && !lane.queue.length) lanes.splice(i, 1);
      }
    },
    /** 目前正在顯示的字（每組最多一個）。 */
    visible() { return lanes.filter((l) => l.active).map((l) => l.active); },
    clear() { lanes.length = 0; },
  };
  return api;
}

function startItem(item, now, T) {
  item.t0 = now; item.end = now + item.dur;
  item.fadeStart = T.fadeTail != null ? Math.max(now, item.end - T.fadeTail) : now + item.dur * 0.7;
}
// 有人在等：前一個字最晚在「開始後 FLOAT_HANDOFF 秒」（已經顯示更久就是「立刻開始快淡」）換手
function speedUpLane(lane, now, T) {
  const a = lane.active;
  if (!a || !lane.queue.length) return;
  const total = lane.queue.length >= 2 ? T.handoffBusy : T.handoff;
  const end = Math.min(a.end, Math.max(a.t0 + total, now + T.fade));
  a.end = end; a.fadeStart = Math.max(a.t0, Math.min(a.fadeStart, end - T.fade));
}

/** 浮字目前的透明度與彈出縮放（跟 drawFloats 共用，測試也用它）。 */
export function floatLook(f, now) {
  const span = Math.max(1e-6, f.end - f.t0);
  const k = Math.min(1, Math.max(0, (now - f.t0) / span));
  const popK = Math.min(1, (now - f.t0) / 0.12);
  const pop = popK < 1 ? 0.6 + popK * 0.6 : 1.2 - Math.min(0.2, (now - f.t0 - 0.12) * 0.4);
  const alpha = now < f.fadeStart ? 1 : Math.max(0, 1 - (now - f.fadeStart) / Math.max(1e-6, f.end - f.fadeStart));
  return { k, pop, alpha };
}

/** 把浮字的水平中心夾在 [minX, maxX]（棋盤範圍）內、兩邊各留 pad，整個字都不會被切掉；字比範圍還寬就置中。 */
export function clampFloatX(x, textW, minX, maxX, pad = 4) {
  const lo = minX + pad + textW / 2, hi = maxX - pad - textW / 2;
  if (lo > hi) return (minX + maxX) / 2;
  return Math.min(hi, Math.max(lo, x));
}
