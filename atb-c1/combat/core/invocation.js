// core/invocation.js — 接收 EncounterInvocation v0.2（藍圖 2.3）。邀請只帶識別，不帶參戰者／血量／目標。
export const INVOCATION_CONTRACT = 'ENCOUNTER_INVOCATION_REQUEST_V0_2';
export const ENGINES = ['atb-grid/1', 'legacy-turn'];
export const SOURCES = ['node_map', 'freeroam', 'dev'];
// 邀請不得夾帶的戰鬥內容（遭遇內容由載入器負責，事件不能覆蓋）
export const FORBIDDEN_INVOCATION_FIELDS = ['participants', 'party', 'units', 'roster', 'combatants', 'hp', 'targets', 'battle', 'enemies'];

/** 驗證並正規化；不合法就丟例外（code 欄位給呼叫端判斷）。 */
export function normalizeInvocation(inv) {
  const fail = (code, msg) => { const e = new Error(code + (msg ? ': ' + msg : '')); e.code = code; throw e; };
  if (!inv || typeof inv !== 'object') fail('INVOCATION_INVALID', '不是物件');
  if (inv.contract !== INVOCATION_CONTRACT) fail('INVOCATION_CONTRACT_MISMATCH', String(inv.contract));
  if (typeof inv.invocation_id !== 'string' || !inv.invocation_id) fail('INVOCATION_INVALID', '缺 invocation_id');
  if (typeof inv.encounter_id !== 'string' || !inv.encounter_id) fail('INVOCATION_INVALID', '缺 encounter_id');
  for (const f of FORBIDDEN_INVOCATION_FIELDS) if (f in inv) fail('INVOCATION_CARRIES_BATTLE_DATA', f);
  const engine = inv.engine ?? 'atb-grid/1';
  if (!ENGINES.includes(engine)) fail('INVOCATION_INVALID', 'engine ' + engine);
  const source = inv.source ?? 'node_map';
  if (!SOURCES.includes(source)) fail('INVOCATION_INVALID', 'source ' + source);
  if (source === 'freeroam' && !inv.spawn_ref && !inv.event_instance_id) fail('INVOCATION_INVALID', '自由走動要有 spawn_ref 或 event_instance_id');
  if (inv.seed !== undefined && inv.seed !== null && !Number.isInteger(inv.seed)) fail('INVOCATION_INVALID', 'seed 要是整數');
  return Object.freeze({
    contract: INVOCATION_CONTRACT,
    invocation_id: inv.invocation_id,
    event_instance_id: inv.event_instance_id ?? null,
    event_id: inv.event_id ?? null,
    encounter_id: inv.encounter_id,
    seed: inv.seed ?? null,
    engine, source,
    spawn_ref: inv.spawn_ref ?? null,
  });
}
export const sameInvocation = (a, b) => JSON.stringify(a) === JSON.stringify(b);
