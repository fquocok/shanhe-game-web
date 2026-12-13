// view/combat-text.js — 戰鬥字幕「三組分類」（純邏輯，不碰 DOM／canvas，Node 可直接測）。
// 安安 2026-12-14（t225u）拍板的總歸納；本檔是「哪個字進哪一組」的唯一來源（Single Source of Truth）：
//   skill    技能組  ：人物側上方的小巧宣紙微尖氣泡。只收正式武學出招與連招（「連招・xxx」）。
//   state    狀態組  ：人物身側，嚴格接力排隊（同一人同一刻只顯示 1 個字）。
//                      防禦＝閃身！／閃過！／招架！　破招與控制＝打斷！／破防！／擊退／封位
//                      異常＝中毒／流血／灼燒／內傷／標記　角色天賦＝〔對得上〕〔霧裡認燈〕〔壓船底〕〔搶先半步〕〔順著紋來〕
//   feedback 回饋組  ：人物正頭頂往上飄（對應原本的數字區，玩家端零數字）。重創！／透勁！／回氣／氣血回穩／護架穩。
//                      普通命中不噴字，只靠血條與受擊抖動。
//   log_only 只進戰報：閃身步法名（直線竄／折角／原地閃一步）、普攻（順手一擊）、阿禾台詞、零碎系統字（回頭／準／喊招）。
//                      這一組永遠不會畫到棋盤上；沒登記過的字也一律當 log_only（寧可安靜，不要亂冒字）。
// 三組各自一條佇列、各自一個錨點，互不卡、互不疊：版面由上而下固定是 feedback（頭頂）→ skill（側上）→ state（身側偏低）。
import { createFloatQueue } from './float-queue.js';

export const BUCKETS = ['skill', 'state', 'feedback', 'log_only'];
export const CHANNELS = ['skill', 'state', 'feedback']; // 會上棋盤的三組（log_only 沒有佇列）

// ---- 登記表（要加新狀態只改這裡） ----
const INK = '#1f1914', PAPER = '#fbf6ea';
export const STATE_WORDS = Object.freeze({
  閃身: { kind: 'defense', fill: '#fffdf6' }, 閃過: { kind: 'defense', fill: '#fffdf6' }, 招架: { kind: 'defense', fill: '#fffdf6' },
  打斷: { kind: 'break', fill: '#c83226' }, 破防: { kind: 'break', fill: '#c83226' },
  擊退: { kind: 'break', fill: '#e0701f' }, 封位: { kind: 'break', fill: '#e0701f' },
  中毒: { kind: 'ailment', fill: '#5fa83a' }, 流血: { kind: 'ailment', fill: '#8c1c26' }, 灼燒: { kind: 'ailment', fill: '#ee7a2a' },
  內傷: { kind: 'ailment', fill: '#5b5f9e' }, 標記: { kind: 'ailment', fill: '#e6a62a' },
});
export const FEEDBACK_WORDS = Object.freeze({
  重創: { kind: 'heavy', fill: '#c83226' }, 透勁: { kind: 'heavy', fill: '#c83226' },
  回氣: { kind: 'recover', fill: '#2f9e82' }, 氣血回穩: { kind: 'recover', fill: '#2f9e82' }, 護架穩: { kind: 'recover', fill: '#2f9e82' },
});
export const LOG_ONLY_WORDS = Object.freeze(['順手一擊', '直線竄', '折角', '原地閃一步', '回頭', '準', '喊招']);
export const TALENT_FILL = '#f3c85a';
/** 天賦觸發時，額外在頭頂補一個回饋字（只登記真的會回氣／穩架的兩個天賦）。 */
export const TALENT_FEEDBACK = Object.freeze({ 'talent:shun_zhe_wen_lai': '回氣', 'talent:ya_chuan_di': '護架穩' });
/** 單次命中打掉的血量占最大血量這個比例以上，算「重創」（跟戰報的「重創」同一條線）。 */
export const HEAVY_FRAC = 0.3;

const DIGIT = /[0-9０-９]/;
export const hasDigits = (t) => DIGIT.test(String(t ?? ''));
/** 去掉結尾驚嘆號與空白：「閃身！」→「閃身」。 */
const core = (t) => String(t ?? '').trim().replace(/[！!。\s]+$/u, '');
const COMBO = '連招・';

/** 正式武學名單：SKILLS（id→{name,cost,cd,windup}）裡扣掉普攻（id＝basic，或 0 耗氣、0 冷卻、0 蓄力）。 */
export function skillRegistry(SKILLS) {
  const names = new Set();
  for (const [id, s] of Object.entries(SKILLS || {})) {
    if (!s || !s.name) continue;
    const basic = id === 'basic' || (!s.cost && !s.cd && !s.windup);
    if (!basic) names.add(s.name);
  }
  return names;
}

/** 一個字屬於哪一組：'skill' | 'state' | 'feedback' | 'log_only'。skills＝skillRegistry() 的結果（沒給就沒有任何技能字）。 */
export function classifyCombatText(text, skills = null) {
  const raw = String(text ?? '').trim();
  if (!raw || hasDigits(raw)) return 'log_only';
  if (/^[「『]/.test(raw)) return 'log_only'; // 阿禾／隊友的台詞
  if (/^〔[^〕]+〕$/.test(raw)) return 'state'; // 天賦
  let c = core(raw);
  const isCombo = c.startsWith(COMBO);
  if (isCombo) c = c.slice(COMBO.length);
  if (LOG_ONLY_WORDS.includes(c)) return 'log_only';
  if (!isCombo && Object.hasOwn(STATE_WORDS, c)) return 'state';
  if (!isCombo && Object.hasOwn(FEEDBACK_WORDS, c)) return 'feedback';
  if (skills && skills.has(c)) return 'skill';
  return 'log_only';
}

/** 狀態組的樣子：{ kind, fill, paper }。paper＝是否多描一層宣紙內框（深色字要靠它跟底色拉開）。非狀態組回 null。 */
export function stateStyle(text) {
  const raw = String(text ?? '').trim();
  if (/^〔[^〕]+〕$/.test(raw)) return { kind: 'talent', fill: TALENT_FILL, paper: false, size: 0.86 };
  const w = STATE_WORDS[core(raw)];
  return w ? { kind: w.kind, fill: w.fill, paper: w.kind !== 'defense', size: 1 } : null;
}
export function feedbackStyle(text) {
  const w = FEEDBACK_WORDS[core(text)];
  return w ? { kind: w.kind, fill: w.fill, size: 0.72 } : null;
}

// 招式氣泡節奏：彈入 0.10 秒（0.72→1.09→1.0）、停 0.45 秒（後面還有招在排隊就縮成 0.26 秒）、收掉 0.10 秒，下一個緊接著彈出。
export const SKILL_POP = 0.10, SKILL_HOLD = 0.45, SKILL_HOLD_QUEUED = 0.26, SKILL_OUT = 0.10;
export const STATE_DUR = 0.55, STATE_TALENT_DUR = 1.1, STATE_OUT = 0.10;
export const CHANNEL_SPEC = {
  skill: { dur: SKILL_POP + SKILL_HOLD + SKILL_OUT, queue: { nearX: 1.2, nearY: 1.2, maxQueue: 4, handoff: SKILL_POP + SKILL_HOLD_QUEUED + SKILL_OUT, handoffBusy: SKILL_POP + 0.22 + SKILL_OUT, fade: SKILL_OUT, fadeTail: SKILL_OUT } },
  // 狀態組：前一個字最晚 0.42 秒（排兩個以上 0.32 秒）內淡出，淡完下一個才跳出來——閃身！→（淡出）→〔搶先半步〕。
  state: { dur: STATE_DUR, queue: { nearX: 1.2, nearY: 1.2, maxQueue: 4, handoff: 0.42, handoffBusy: 0.32, fade: STATE_OUT, fadeTail: STATE_OUT } },
  feedback: { dur: 1.0, queue: {} }, // 沿用 float-queue 原本的相鄰合併與接力時間
};

/**
 * 三條獨立佇列。say(text, f, now)：f = { id, gx, gy, dur?, size? }；先分類，再丟進對應那組。
 * 回傳 'log_only'（只進戰報，不上棋盤）、'blocked'（含數字，擋掉），或佇列結果 'shown' | 'queued' | 'merged'。
 */
export function createCombatText(opts = {}) {
  const skills = opts.skills ?? null;
  const q = Object.fromEntries(CHANNELS.map((c) => [c, createFloatQueue(CHANNEL_SPEC[c].queue)]));
  const api = {
    queues: q,
    classify: (text) => classifyCombatText(text, skills),
    say(text, f, now) {
      if (hasDigits(text)) return 'blocked';
      const bucket = classifyCombatText(text, skills);
      if (bucket === 'log_only') return 'log_only';
      let style = null, dur = f.dur, size = f.size;
      if (bucket === 'state') { style = stateStyle(text); dur ??= style.kind === 'talent' ? STATE_TALENT_DUR : STATE_DUR; size ??= style.size; }
      if (bucket === 'feedback') { style = feedbackStyle(text); size ??= style.size; }
      return api.push(bucket, { ...f, text, size: size ?? 1, dur, style, bucket }, now);
    },
    push(channel, f, now) {
      if (!q[channel]) throw new Error('unknown combat-text channel ' + channel);
      if (hasDigits(f.text)) return 'blocked';
      return q[channel].push({ ...f, channel, dur: f.dur ?? CHANNEL_SPEC[channel].dur }, now);
    },
    update(now) { for (const c of CHANNELS) q[c].update(now); },
    visible(channel) { return channel ? q[channel].visible() : CHANNELS.flatMap((c) => q[c].visible()); },
    clear() { for (const c of CHANNELS) q[c].clear(); },
  };
  return api;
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
/** 狀態字（粗字印記）：0.07 秒從 1.35 砸到 1.0（蓋章感），結尾淡出。 */
export function stateLook(f, now) {
  const t = now - f.t0;
  const scale = t < 0.07 ? 1.35 - 0.35 * Math.max(0, t) / 0.07 : 1;
  const alpha = now < f.fadeStart ? 1 : Math.max(0, 1 - (now - f.fadeStart) / Math.max(1e-6, f.end - f.fadeStart));
  return { scale, alpha };
}

/** 字級（px）：跟格子大小走，手機上也不會小到看不清。 */
export function channelFont(channel, cs, size = 1) {
  if (channel === 'skill') return Math.max(13, cs * 0.32) * size;
  if (channel === 'state') return Math.max(13, cs * 0.42) * size;
  return Math.max(11, cs * 0.5 * size); // feedback
}
/** 氣泡外框的寬高（含左右兩個微尖角）：緊貼字，不留海膽刺的空位。 */
export function bubbleSize(textW, font) { return { w: textW + font * 1.1, h: font * 1.5 }; }

const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
/**
 * 三組版面。p＝人物中心（畫面 px），cs＝格寬，bounds＝{x0,x1,y0,y1} 棋盤可畫範圍，
 * sizes＝{ feedback:{w,h}, skill:{w,h}, state:{w,h} }（沒顯示的組也給預設高度，位置才穩），rise＝頭頂字往上飄的距離（px）。
 * 回傳每組的矩形 {x,y,w,h}（左上角），skill 另有 side（1 右／-1 左）與 tip（尾巴指向的頭部位置），state 有 side。
 */
export function layoutCombatText(p, cs, bounds, sizes, rise = 0, pad = 3) {
  const { x0, x1, y0, y1 } = bounds;
  const S = sizes.feedback, K = sizes.skill, A = sizes.state;
  // 回饋：正頭頂（血條上方），往上飄；碰頂就停在頂。
  const fbTop0 = clamp(p.y - cs * 1.02 - S.h, y0 + pad, y1 - pad - S.h - K.h - A.h - 6);
  const feedback = { x: clamp(p.x - S.w / 2, x0 + pad, x1 - pad - S.w), y: Math.max(y0 + pad, fbTop0 - rise), w: S.w, h: S.h };
  // 技能：側上方，預設右邊；右邊放不下就翻到左邊；頂端一定在回饋最低位置之下（回饋只會往上飄，所以永遠不疊）。
  let side = 1;
  if (p.x + cs * 0.22 + K.w > x1 - pad && p.x - cs * 0.22 - K.w >= x0 + pad) side = -1;
  const kx = side > 0 ? p.x + cs * 0.22 : p.x - cs * 0.22 - K.w;
  const skill = { x: clamp(kx, x0 + pad, x1 - pad - K.w), y: Math.max(fbTop0 + S.h + 2, p.y - cs * 1.0), w: K.w, h: K.h, side };
  skill.tip = { x: p.x + side * cs * 0.06, y: p.y - cs * 0.42 };
  // 狀態：氣泡的另一側、身側偏低；頂端在氣泡的底下。
  const aside = -side;
  const ax = aside > 0 ? p.x + cs * 0.12 : p.x - cs * 0.12 - A.w;
  const state = { x: clamp(ax, x0 + pad, x1 - pad - A.w), y: Math.min(y1 - pad - A.h, Math.max(skill.y + K.h + 2, p.y - cs * 0.2)), w: A.w, h: A.h, side: aside };
  if (state.y < skill.y + K.h + 2) state.y = skill.y + K.h + 2; // 真的擠不下時寧可略超出底邊，也不准蓋到氣泡（棋盤底下還有戰報區留白）
  return { feedback, skill, state };
}

/**
 * 小巧宣紙氣泡的輪廓（順時針）：四角削成斜角、左右兩側各一個很淺的微尖，底邊一個短短的尾巴尖指向出招者。
 * rect＝整個外框（含左右微尖）；tip＝出招者頭部位置。回傳頂點陣列，尾巴尖那一點標 tail:true。
 */
export function shoutBubblePoints(rect, tip) {
  const k = rect.h * 0.1;                       // 左右微尖的突出量
  const bx = rect.x + k, bw = rect.w - 2 * k, by = rect.y, bh = rect.h;
  const c = Math.min(bh * 0.2, bw * 0.2);       // 斜角大小
  const tw = Math.min(bh * 0.2, bw * 0.12);     // 尾巴底邊的一半寬
  const maxLen = bh * 0.75;
  const bottom = by + bh;
  let tx = clamp(tip ? tip.x : bx + bw / 2, bx + c + tw + 1, bx + bw - c - tw - 1);
  let ax = tx, ay = bottom + Math.min(maxLen, Math.max(bh * 0.28, tip ? tip.y - bottom : maxLen));
  if (tip) { const len = ay - bottom; const dx = tip.x - tx; ax = tx + clamp(dx, -len, len) * 0.6; }
  return [
    { x: bx + c, y: by }, { x: bx + bw - c, y: by }, { x: bx + bw, y: by + c },
    { x: bx + bw + k, y: by + bh / 2, nib: true },
    { x: bx + bw, y: bottom - c }, { x: bx + bw - c, y: bottom },
    { x: tx + tw, y: bottom }, { x: ax, y: ay, tail: true }, { x: tx - tw, y: bottom },
    { x: bx + c, y: bottom }, { x: bx, y: bottom - c },
    { x: bx - k, y: by + bh / 2, nib: true },
    { x: bx, y: by + c },
  ];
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
