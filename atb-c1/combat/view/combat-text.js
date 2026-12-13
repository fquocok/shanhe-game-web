// view/combat-text.js — 戰鬥字幕三軌演出（純邏輯，不碰 DOM／canvas，Node 可直接測）。安安 2026-12-14 拍板：
//   A 招式組 skill  ：人物側上方「鋸齒爆發氣泡」（宣紙白底、墨線鋸齒框、尖角指向出招者）。一招喊一次，連招緊接著再喊一次。
//   B 動作組 action ：閃過／招架／破防／打斷——人物身側（跟氣泡相反那側、偏低）粗字印記，不加框。
//   C 回饋組 status ：天賦〔對得上〕等金字、擊退／穩住等狀態——人物正頭頂，往上飄，沿用 float-queue 的「前字淡出→下字接力」。
// 三軌各自一條佇列、各自一個錨點，互不卡、互不疊：版面由上而下固定是 C（頭頂）→ A（側上）→ B（身側偏低），
// 由同一個 layoutCombatText 依序往下排，所以就算碰到棋盤邊被夾回來也不會互相蓋到。玩家端一律不出數字。
import { createFloatQueue } from './float-queue.js';

export const CHANNELS = ['skill', 'action', 'status'];
// 招式氣泡節奏：彈入 0.10 秒（0.72→1.09→1.0）、停 0.45 秒（後面還有招在排隊就縮成 0.26 秒）、收掉 0.10 秒，下一個緊接著彈出。
export const SKILL_POP = 0.10, SKILL_HOLD = 0.45, SKILL_HOLD_QUEUED = 0.26, SKILL_OUT = 0.10;
export const ACTION_DUR = 0.45, ACTION_OUT = 0.10;
export const CHANNEL_SPEC = {
  skill: { dur: SKILL_POP + SKILL_HOLD + SKILL_OUT, queue: { nearX: 1.2, nearY: 1.2, maxQueue: 4, handoff: SKILL_POP + SKILL_HOLD_QUEUED + SKILL_OUT, handoffBusy: SKILL_POP + 0.22 + SKILL_OUT, fade: SKILL_OUT, fadeTail: SKILL_OUT } },
  action: { dur: ACTION_DUR, queue: { nearX: 1.2, nearY: 1.2, maxQueue: 3, handoff: 0.36, handoffBusy: 0.3, fade: ACTION_OUT, fadeTail: ACTION_OUT } },
  status: { dur: 1.2, queue: {} }, // 沿用 float-queue 原本的相鄰合併與接力時間
};
const DIGIT = /[0-9０-９]/;
export const hasDigits = (t) => DIGIT.test(String(t ?? ''));

/** 三條獨立佇列。push(channel, f, now)：f = { text, id, gx, gy, color, size, dur?, tone? }；含數字的字直接擋掉（回 'blocked'）。 */
export function createCombatText() {
  const q = { skill: createFloatQueue(CHANNEL_SPEC.skill.queue), action: createFloatQueue(CHANNEL_SPEC.action.queue), status: createFloatQueue(CHANNEL_SPEC.status.queue) };
  return {
    queues: q,
    push(channel, f, now) {
      if (!q[channel]) throw new Error('unknown combat-text channel ' + channel);
      if (hasDigits(f.text)) return 'blocked';
      return q[channel].push({ ...f, channel, dur: f.dur ?? CHANNEL_SPEC[channel].dur }, now);
    },
    update(now) { for (const c of CHANNELS) q[c].update(now); },
    visible(channel) { return channel ? q[channel].visible() : CHANNELS.flatMap((c) => q[c].visible()); },
    clear() { for (const c of CHANNELS) q[c].clear(); },
  };
}

/** 招式氣泡的縮放與透明度：0.72→1.09（0.06 秒）→1.0（再 0.04 秒）→停住→結尾 SKILL_OUT 內縮小到 0.8 並淡出。 */
export function skillLook(f, now) {
  const t = now - f.t0;
  let scale;
  if (t < 0.06) scale = 0.72 + (1.09 - 0.72) * Math.max(0, t) / 0.06;
  else if (t < SKILL_POP) scale = 1.09 - 0.09 * (t - 0.06) / (SKILL_POP - 0.06);
  else scale = 1;
  let alpha = 1;
  if (now >= f.fadeStart) { const k = Math.min(1, (now - f.fadeStart) / Math.max(1e-6, f.end - f.fadeStart)); alpha = 1 - k; scale *= 1 - 0.2 * k; }
  return { scale, alpha };
}
/** 粗字印記：0.07 秒從 1.35 砸到 1.0（蓋章感），結尾淡出。 */
export function actionLook(f, now) {
  const t = now - f.t0;
  const scale = t < 0.07 ? 1.35 - 0.35 * Math.max(0, t) / 0.07 : 1;
  const alpha = now < f.fadeStart ? 1 : Math.max(0, 1 - (now - f.fadeStart) / Math.max(1e-6, f.end - f.fadeStart));
  return { scale, alpha };
}

/** 字級（px）：跟格子大小走，手機上也不會小到看不清。 */
export function channelFont(channel, cs, size = 1) {
  if (channel === 'skill') return Math.max(13, cs * 0.32) * size;
  if (channel === 'action') return Math.max(13, cs * 0.42) * size;
  return Math.max(11, cs * 0.5 * size);
}
/** 氣泡外框（含鋸齒）的寬高：字寬 + 左右留白讓鋸齒尖不碰字。 */
export function bubbleSize(textW, font) { return { w: textW + font * 1.9, h: font * 2.3 }; }

const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
/**
 * 三軌版面。p＝人物中心（畫面 px），cs＝格寬，bounds＝{x0,x1,y0,y1} 棋盤可畫範圍，
 * sizes＝{ status:{w,h}, skill:{w,h}, action:{w,h} }（沒顯示的軌也給預設高度，位置才穩），rise＝頭頂字往上飄的距離（px）。
 * 回傳每軌的矩形 {x,y,w,h}（左上角），skill 另有 side（1 右／-1 左）與 tip（尖角指向的頭部位置），action 有 side。
 */
export function layoutCombatText(p, cs, bounds, sizes, rise = 0, pad = 3) {
  const { x0, x1, y0, y1 } = bounds;
  const S = sizes.status, K = sizes.skill, A = sizes.action;
  // C：正頭頂（血條上方），往上飄；碰頂就停在頂。
  const stTop0 = clamp(p.y - cs * 1.02 - S.h, y0 + pad, y1 - pad - S.h - K.h - A.h - 6);
  const status = { x: clamp(p.x - S.w / 2, x0 + pad, x1 - pad - S.w), y: Math.max(y0 + pad, stTop0 - rise), w: S.w, h: S.h };
  // A：側上方，預設右邊；右邊放不下就翻到左邊；頂端一定在 C 的最低位置之下（C 只會往上飄，所以永遠不疊）。
  let side = 1;
  if (p.x + cs * 0.22 + K.w > x1 - pad && p.x - cs * 0.22 - K.w >= x0 + pad) side = -1;
  const kx = side > 0 ? p.x + cs * 0.22 : p.x - cs * 0.22 - K.w;
  const skill = { x: clamp(kx, x0 + pad, x1 - pad - K.w), y: Math.max(stTop0 + S.h + 2, p.y - cs * 1.0), w: K.w, h: K.h, side };
  skill.tip = { x: p.x + side * cs * 0.06, y: p.y - cs * 0.42 };
  // B：氣泡的另一側、身側偏低；頂端在 A 的底下。
  const aside = -side;
  const ax = aside > 0 ? p.x + cs * 0.12 : p.x - cs * 0.12 - A.w;
  const action = { x: clamp(ax, x0 + pad, x1 - pad - A.w), y: Math.min(y1 - pad - A.h, Math.max(skill.y + K.h + 2, p.y - cs * 0.2)), w: A.w, h: A.h, side: aside };
  if (action.y < skill.y + K.h + 2) action.y = skill.y + K.h + 2; // 真的擠不下時寧可略超出底邊，也不准蓋到氣泡（棋盤底下還有戰報區留白）
  return { status, skill, action };
}

/** 鋸齒爆發氣泡的多邊形頂點（外尖／內凹交錯，帶一點固定亂度），其中最靠近 tip 方向的一個尖換成指向出招者的尾巴。 */
export function jaggedBubblePoints(rect, tip, seed = 1, spikes = 16) {
  const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2, rx = rect.w / 2, ry = rect.h / 2;
  let s = Math.abs(Math.floor(seed * 9973)) % 2147483647 || 7;
  const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const pts = [];
  const n = spikes * 2;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const outer = i % 2 === 0;
    const r = outer ? 0.93 + 0.07 * rnd() : 0.74 + 0.06 * rnd();
    pts.push({ x: cx + Math.cos(a) * rx * r, y: cy + Math.sin(a) * ry * r, outer });
  }
  if (tip) {
    const ta = Math.atan2((tip.y - cy) / ry, (tip.x - cx) / rx);
    let best = 0, bd = Infinity;
    pts.forEach((q, i) => { if (!q.outer) return; const qa = Math.atan2((q.y - cy) / ry, (q.x - cx) / rx); const d = Math.abs(Math.atan2(Math.sin(qa - ta), Math.cos(qa - ta))); if (d < bd) { bd = d; best = i; } });
    pts[best] = { x: tip.x, y: tip.y, outer: true, tail: true };
  }
  return pts;
}

const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/**
 * 不同人的字幕互相躲開（相鄰兩個人各自的三軌也不准疊）。items 依序放：{ r:{x,y,w,h}, dir: -1 往上找／1 往下找, alt?: 另一側的備用矩形 }。
 * 先試原位，再試備用側，再沿 dir（找不到再反方向、再左右、再斜）一圈圈往外挪，全程夾在 bounds 內；實在沒位置就留原位。會直接改 r。
 */
export function separateRects(items, bounds, step = 4, maxTry = 40) {
  const placed = [];
  const ok = (r) => r.x >= bounds.x0 - 1e-6 && r.x + r.w <= bounds.x1 + 1e-6 && r.y >= bounds.y0 - 1e-6 && r.y + r.h <= bounds.y1 + 1e-6 && !placed.some((q) => hit(q, r));
  for (const it of items) {
    const base = { ...it.r };
    let found = null;
    const cands = [base]; if (it.alt) cands.push({ ...it.alt });
    for (const b of cands) { if (ok(b)) { found = b; break; } }
    const dir = it.dir || -1;
    for (let k = 1; !found && k <= maxTry; k++) {
      const moves = [[0, dir * k], [0, -dir * k], [k, 0], [-k, 0], [k, dir * k], [-k, dir * k], [k, -dir * k], [-k, -dir * k]];
      for (const [mx, my] of moves) { for (const b of cands) { const r = { ...b, x: b.x + mx * step, y: b.y + my * step }; if (ok(r)) { found = r; break; } } if (found) break; }
    }
    if (found) { it.moved = found.x !== it.r.x || found.y !== it.r.y; it.flipped = !!(it.alt && found.x === it.alt.x && found.x !== base.x); Object.assign(it.r, { x: found.x, y: found.y }); }
    placed.push(it.r);
  }
  return items;
}
