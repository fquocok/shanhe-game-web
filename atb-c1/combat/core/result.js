// core/result.js — 組出 EncounterResult v0.2（藍圖 2.4）。純資料，不碰 DOM。
// 保證：終局後才產生；不可變快照（deep freeze）；不含獎勵／經驗／掉落／任務／世界狀態。
export const RESULT_CONTRACT = 'ENCOUNTER_RESULT_PAYLOAD_V0_2';
export const OUTCOMES = Object.freeze(['VICTORY', 'DEFEAT', 'WITHDRAWN']); // WITHDRAWN＝收手（可選，遭遇要允許）
export const REWARD_FIELDS = ['rewards', 'reward', 'exp', 'xp', 'loot', 'drops', 'quest', 'world_state', 'flags'];

export function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}

/** 掛在戰鬥事件流上，記下每個人的出手／傷害／閃身／打斷，以及阿禾的帳。 */
export function createRecorder(battle) {
  const st = new Map();
  const of = (id) => { if (!st.has(id)) st.set(id, { actions: 0, damage_dealt: 0, damage_taken: 0, kills: 0, deaths: 0, dodges: 0, interrupts: 0, swept_count: 0, callouts_used: 0, targeted: 0 }); return st.get(id); };
  const rec = { stats: st, lastActivityTick: 0, events: 0, unknownEvents: [] };
  battle.on((e) => {
    rec.events++;
    const now = battle.timeline.clock;
    switch (e.type) {
      case 'declare': of(e.actor).actions++; rec.lastActivityTick = now; break;
      case 'strike': {
        if (!e.locked) of(e.actor).actions++;
        rec.lastActivityTick = now;
        for (const h of e.hits) {
          const tu = battle.units.get(h.id);
          if (tu?.civ) of(h.id).targeted++;
          of(e.actor).damage_dealt += h.dmg; of(h.id).damage_taken += h.dmg;
          if (h.killed) { of(e.actor).kills++; of(h.id).deaths++; }
          if (h.interrupted) of(e.actor).interrupts++;
        }
        break;
      }
      case 'reaction': of(e.id).dodges++; rec.lastActivityTick = now; break;
      case 'move': rec.lastActivityTick = now; break;
      case 'callout': of(e.id).callouts_used++; break;
      case 'aheHit': of(e.id).swept_count++; break;
      default: break;
    }
  });
  return rec;
}

/** 戰鬥終局（或逾時）後呼叫。 */
export function buildResult({ invocation, instanceId, resultId, battle, recorder, seed, contentRefs = {} }) {
  const over = battle.over;
  let outcome, reason;
  if (over === 'win') { outcome = 'VICTORY'; reason = battle.overReason ?? 'ALL_ENEMY_DOWN'; }
  else if (over === 'lose') { outcome = 'DEFEAT'; reason = battle.overReason ?? 'PARTY_DOWN'; }
  else if (over === 'withdrawn') { outcome = 'WITHDRAWN'; reason = 'WITHDRAWN'; } // 收手：只在遭遇允許時（Yuki 2026-12-12）
  else { reason = 'TIMEOUT_DRAW'; outcome = invocation.source === 'dev' ? 'DRAW_DEV_ONLY' : 'DEFEAT'; }
  const participants = [];
  let fs = 0, fa = 0, es = 0, ea = 0;
  for (const u of battle.units.values()) {
    const s = recorder.stats.get(u.id) ?? {};
    if (u.civ) {
      // 阿禾：永遠 survived=true；不計入敗北；只記帳
      participants.push({ participant_ref_id: u.id, combatant_profile_id: 'combatant:shanhe:' + u.id, side: 'FRIENDLY', role: 'support_civ', survived: true, swept_count: s.swept_count ?? 0, callouts_used: s.callouts_used ?? 0 });
      continue;
    }
    const friendly = u.team === 'P';
    if (friendly) { fs++; if (u.alive) fa++; } else { es++; if (u.alive) ea++; }
    participants.push({
      participant_ref_id: u.id, combatant_profile_id: 'combatant:shanhe:' + u.id,
      side: friendly ? 'FRIENDLY' : 'HOSTILE', role: u.lead ? 'lead' : 'combatant',
      survived: !!u.alive, final_hp: u.hp, max_hp: u.hpMax, final_shield: u.guard ?? 0,
      actions: s.actions ?? 0, damage_dealt: s.damage_dealt ?? 0, damage_taken: s.damage_taken ?? 0,
      kills: s.kills ?? 0, deaths: s.deaths ?? 0, dodges: s.dodges ?? 0, interrupts: s.interrupts ?? 0,
    });
  }
  return deepFreeze({
    contract: RESULT_CONTRACT,
    encounter_result_id: resultId,
    encounter_id: invocation.encounter_id,
    encounter_instance_id: instanceId,
    invocation_id: invocation.invocation_id,
    event_instance_id: invocation.event_instance_id,
    spawn_ref: invocation.spawn_ref,
    source: invocation.source,
    outcome, terminal_reason: reason,
    withdraw_allowed: !!battle.allowWithdraw,
    duration_ticks: battle.timeline.clock,
    round_count: null,
    seed,
    participants,
    summary: { friendly_start: fs, friendly_alive: fa, enemy_start: es, enemy_alive: ea },
    content_refs: contentRefs,
  });
}

/** 不變式檢查（契約測試與將來蒙地卡羅都用）。回傳違反清單。 */
export function resultInvariantViolations(result, recorder = null) {
  const v = [];
  const ahe = result.participants.filter((p) => p.role === 'support_civ');
  for (const a of ahe) if (a.survived !== true) v.push('阿禾 survived 不是 true');
  if (result.outcome === 'DEFEAT' && !['PARTY_DOWN', 'LEAD_DOWN', 'TIMEOUT_DRAW'].includes(result.terminal_reason)) v.push('敗北原因不合法：' + result.terminal_reason);
  if (result.outcome === 'VICTORY' && result.terminal_reason !== 'ALL_ENEMY_DOWN') v.push('勝利原因不合法');
  if (result.outcome === 'WITHDRAWN' && (result.terminal_reason !== 'WITHDRAWN' || !result.withdraw_allowed)) v.push('收手只在遭遇允許時才合法');
  if (!['VICTORY', 'DEFEAT', 'WITHDRAWN', 'DRAW_DEV_ONLY'].includes(result.outcome)) v.push('結果不明：' + result.outcome);
  for (const f of REWARD_FIELDS) if (f in result) v.push('結果夾帶 ' + f);
  if (recorder) for (const [id, s] of recorder.stats) if (s.targeted) { const p = result.participants.find((x) => x.participant_ref_id === id); if (p?.role === 'support_civ') v.push('阿禾被瞄準 ' + s.targeted + ' 次'); }
  if (!Object.isFrozen(result)) v.push('結果不是不可變快照');
  return v;
}
