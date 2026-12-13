// core/talents.js — Stage C：每人一個鎖定天賦與 9 個掛點（整合藍圖 3.3、6 Stage C）。
// 純規則層：不 import 空間層或時間層；tick 由呼叫端（引擎橋接層）傳入。
// 防連鎖不變式：
//   1. 同一 tick 內，同一人、同一掛點最多觸發一次（防重入）。
//   2. 連鎖只在同一 tick 內處理完；不得排到下一個 tick，也不接受比目前更早的 tick（不跨 tick）。
//   3. 「閃身」是反應（REACTION），不是正式回合：不觸發回氣、不扣冷卻、不加行動值。
//   4. 天賦改閃身次數／恢復時間只能透過掛點的 qinggong_mod 效果，不直接改引擎。

export const TALENT_HOOKS = Object.freeze([
  'onBattleStart', 'onDeclare', 'onReaction', 'onInterrupt', 'onRelease',
  'onHitLanded', 'onHitTaken', 'onAllyDown', 'onCallout',
]);
const HOOK_SET = new Set(TALENT_HOOKS);
/** 玩家看到的觸發圖示（不放數字）。 */
export const HOOK_TRIGGER_ICON = Object.freeze({
  onBattleStart: 'on_battle_start', onDeclare: 'on_declare', onReaction: 'on_dodge', onInterrupt: 'on_interrupt',
  onRelease: 'on_release', onHitLanded: 'on_hit_landed', onHitTaken: 'on_hit_taken', onAllyDown: 'on_ally_down', onCallout: 'on_callout',
});
/** 阿禾（不會武）只能掛不涉及出手的掛點。 */
export const CIV_ALLOWED_HOOKS = Object.freeze(['onBattleStart', 'onAllyDown', 'onCallout']);

/** 行動種類：只有 TURN 是正式回合。 */
export const ACTION_KIND = Object.freeze({ TURN: 'TURN', REACTION: 'REACTION', INTERRUPT: 'INTERRUPT', CALLOUT: 'CALLOUT' });
const ACTION_OF = Object.freeze({ declare: ACTION_KIND.TURN, release: ACTION_KIND.TURN, move: ACTION_KIND.TURN, wait: ACTION_KIND.TURN, dodge: ACTION_KIND.REACTION, reaction: ACTION_KIND.REACTION, interrupt: ACTION_KIND.INTERRUPT, callout: ACTION_KIND.CALLOUT });
/** 這個動作算不算正式回合、要不要回氣、要不要扣冷卻。閃身（REACTION）三項一律 false。 */
export function actionAccounting(action) {
  const kind = ACTION_OF[action];
  if (!kind) throw Object.assign(new Error('ACTION_UNKNOWN: ' + action), { code: 'ACTION_UNKNOWN' });
  const turn = kind === ACTION_KIND.TURN;
  return Object.freeze({ kind, counts_as_turn: turn, regen_qi: turn, tick_cooldowns: turn, reset_gauge: turn });
}

/** 掛點效果裡「白送回合」類型：在任何掛點都不允許（天賦不得送回合、回氣、轉冷卻）。 */
export const TURN_GRANTING_EFFECTS = Object.freeze(['grant_turn', 'refill_gauge', 'tick_cooldowns', 'regen_qi']);
export const EFFECT_TYPES = Object.freeze(['none', 'qinggong_mod', 'guard', 'mark', 'slow', 'heal_small', 'calm', 'chain',
  // Stage C1（Yuki 第一批天賦）：看破／心定／站樁／搶先／緩氣
  'insight', 'steady', 'brace', 'haste_next', 'breath']);
/** 回氣類效果：不得掛在閃身（onReaction）掛點，閃身永遠不回氣。 */
export const QI_EFFECTS = Object.freeze(['breath', 'heal_small']);
/** 只能改「下一次宣告的蓄力長度」的效果；不碰集氣條、冷卻、回合數。 */
export const WINDUP_EFFECTS = Object.freeze(['haste_next', 'steady']);

/** 驗證天賦定義與分配；回傳錯誤清單。assign：{ unit_id: talent_id }；units：角色定義。 */
export function validateTalents({ talents, assign, units, fielded }) {
  const err = [];
  const byId = new Map();
  for (const t of talents ?? []) {
    const id = t.talent_id;
    if (!id) { err.push('天賦缺 talent_id'); continue; }
    if (byId.has(id)) err.push('天賦重複：' + id);
    byId.set(id, t);
    if (t.locked !== true) err.push(id + ' 要鎖定（locked:true）');
    if (t.unique !== true) err.push(id + ' 要唯一（unique:true）');
    const hook = t.runtime?.hook;
    if (!HOOK_SET.has(hook)) err.push(id + ' 掛點不明：' + hook);
    const ty = t.runtime?.effect?.type;
    if (TURN_GRANTING_EFFECTS.includes(ty)) err.push(id + ' 天賦不得白送回合／回氣／冷卻：' + ty);
    else if (!EFFECT_TYPES.includes(ty)) err.push(id + ' 效果不明：' + ty);
    if (t.runtime?.effect?.next_tick || t.runtime?.effect?.delay) err.push(id + ' 天賦效果不得延到下一個 tick');
    if (hook === 'onReaction' && QI_EFFECTS.includes(ty)) err.push(id + ' 閃身掛點不得回氣');
    if (!t.player?.name) err.push(id + ' 缺名稱');
    if (t.player && t.player.trigger_icon !== HOOK_TRIGGER_ICON[hook]) err.push(id + ' 觸發圖示要和掛點一致');
  }
  const unitById = new Map((units ?? []).map((u) => [u.unit_id, u]));
  const used = new Map();
  for (const uid of fielded ?? Object.keys(assign ?? {})) {
    const tid = assign?.[uid];
    if (!tid) { err.push(uid + ' 沒有天賦（每人一個）'); continue; }
    if (Array.isArray(tid)) { err.push(uid + ' 只能有一個天賦'); continue; }
    if (!byId.has(tid)) { err.push(uid + ' 天賦不在登錄表：' + tid); continue; }
    if (used.has(tid)) err.push('天賦不得重複分配：' + tid + '（' + used.get(tid) + '、' + uid + '）');
    used.set(tid, uid);
    if (unitById.get(uid)?.runtime?.civ && !CIV_ALLOWED_HOOKS.includes(byId.get(tid).runtime.hook)) err.push(uid + ' 不會武，天賦不能掛在出手相關掛點');
  }
  return err;
}

/** 玩家看到的天賦（只有名稱、描述、圖示、觸發圖示；不帶 runtime 數值）。 */
export const talentPlayerView = (t) => ({ talent_id: t.talent_id, player: { name: t.player.name, desc: t.player.desc ?? '', icon: t.player.icon ?? t.talent_id, trigger_icon: HOOK_TRIGGER_ICON[t.runtime.hook] } });

/**
 * 天賦掛點匯流排。fire(hook, { tick, unitId, ctx }) 在同一 tick 內處理連鎖，回傳這次實際觸發的效果清單。
 * 效果 type:'chain' 可在「同一 tick」引發另一個掛點（params.hook、params.unitId）；仍受「同人同掛點一次」限制。
 */
export function createTalentBus({ talents, assign, units, fielded, onEffect } = {}) {
  const errors = validateTalents({ talents, assign, units, fielded });
  if (errors.length) { const e = new Error('TALENTS_INVALID: ' + errors.join('；')); e.code = 'TALENTS_INVALID'; e.errors = errors; throw e; }
  const tById = new Map(talents.map((t) => [t.talent_id, t]));
  const ofUnit = (uid) => tById.get(assign[uid]) ?? null;
  let curTick = -Infinity;
  let fired = new Set();          // `${unit}|${hook}`：只在目前 tick 有效
  const perBattle = new Map();    // talent_id → 本場觸發次數
  const trace = [];
  let depth = 0;

  const beginTick = (tick) => {
    if (!Number.isInteger(tick)) throw Object.assign(new Error('TICK_INVALID'), { code: 'TICK_INVALID' });
    if (tick < curTick) throw Object.assign(new Error('TALENT_STALE_TICK: ' + tick + ' < ' + curTick), { code: 'TALENT_STALE_TICK' });
    if (tick > curTick) { curTick = tick; fired = new Set(); }
  };

  function fire(hook, { tick, unitId, ctx = {} } = {}) {
    if (!HOOK_SET.has(hook)) throw Object.assign(new Error('HOOK_UNKNOWN: ' + hook), { code: 'HOOK_UNKNOWN' });
    if (depth > 0 && tick !== curTick) throw Object.assign(new Error('TALENT_CROSS_TICK_CHAIN'), { code: 'TALENT_CROSS_TICK_CHAIN' });
    beginTick(tick);
    const out = [];
    const queue = [{ hook, unitId, ctx }];
    depth++;
    try {
      while (queue.length) {
        const job = queue.shift();
        const key = job.unitId + '|' + job.hook;
        if (fired.has(key)) { trace.push({ tick: curTick, hook: job.hook, unitId: job.unitId, blocked: 'reentry' }); continue; }
        const t = ofUnit(job.unitId);
        if (!t || t.runtime.hook !== job.hook) continue;
        const max = t.runtime.max_per_battle;
        const n = perBattle.get(t.talent_id) ?? 0;
        if (Number.isInteger(max) && n >= max) { trace.push({ tick: curTick, hook: job.hook, unitId: job.unitId, blocked: 'max_per_battle' }); continue; }
        fired.add(key);
        perBattle.set(t.talent_id, n + 1);
        const eff = Object.freeze({ tick: curTick, hook: job.hook, unitId: job.unitId, talent_id: t.talent_id, effect: t.runtime.effect, ctx: job.ctx });
        out.push(eff);
        trace.push({ tick: curTick, hook: job.hook, unitId: job.unitId, talent_id: t.talent_id });
        if (onEffect) onEffect(eff);
        if (t.runtime.effect.type === 'chain') {
          const p = t.runtime.effect.params ?? {};
          if (HOOK_SET.has(p.hook)) queue.push({ hook: p.hook, unitId: p.unitId ?? job.unitId, ctx: { ...job.ctx, chainedFrom: job.hook } });
        }
      }
    } finally { depth--; }
    return out;
  }

  /** 開戰時套用輕功修正（閃身次數／恢復時間）；只回傳新值，不改傳入物件。 */
  function qinggongFor(unitId, base) {
    const t = ofUnit(unitId);
    const q = { dodge_charges: base?.dodge_charges ?? 0, regen_ticks: base?.regen_ticks ?? null };
    if (t && t.runtime.hook === 'onBattleStart' && t.runtime.effect.type === 'qinggong_mod') {
      const p = t.runtime.effect.params ?? {};
      if (Number.isInteger(p.dodge_charges_add)) q.dodge_charges += p.dodge_charges_add;
      if (Number.isInteger(p.regen_ticks_add) && q.regen_ticks !== null) q.regen_ticks = Math.max(1, q.regen_ticks + p.regen_ticks_add);
    }
    return Object.freeze(q);
  }

  return Object.freeze({ fire, beginTick, qinggongFor, talentOf: ofUnit, get tick() { return curTick; }, trace: () => trace.slice(), timesFired: (tid) => perBattle.get(tid) ?? 0 });
}
