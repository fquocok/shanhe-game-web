// core/party.js — Stage C：上場隊伍快照（整合藍圖 3.2）。純資料，不碰空間層或時間層。
// 完成版上場 4–5 人（含阿禾）；早期遭遇的上限由「遭遇規則資料」給（limits），不寫死在程式裡。
// 阿禾是 support_civ：不能被瞄準、沒有控制領域、不當援護者或反擊來源、永遠不造成敗北、預留 can_fight:false。

export const PARTY_SNAPSHOT_CONTRACT = 'PARTY_SNAPSHOT_V1';
export const ROLES = Object.freeze({ COMBATANT: 'combatant', SUPPORT_CIV: 'support_civ' });
/** 完成版預設上限；遭遇可傳入較小的 limits（例如早期 1–2 名會武隊友）。 */
export const FULL_PARTY_LIMITS = Object.freeze({ min_total: 4, max_total: 5, exactly_one_support_civ: true, exactly_one_lead: true });
export const AHE_ID = 'ahe';

const roleOf = (u) => (u?.runtime?.civ ? ROLES.SUPPORT_CIV : ROLES.COMBATANT);

/** 驗證；回傳錯誤清單（空＝通過）。units：content 的角色定義陣列。 */
export function validatePartySnapshot({ fielded, units, limits = FULL_PARTY_LIMITS }) {
  const err = [];
  const byId = new Map((units ?? []).map((u) => [u.unit_id, u]));
  const ids = fielded ?? [];
  if (new Set(ids).size !== ids.length) err.push('上場名單重複');
  for (const id of ids) if (!byId.has(id)) err.push('角色不存在：' + id);
  if (ids.length < limits.min_total || ids.length > limits.max_total) err.push('上場人數不在範圍內');
  const list = ids.map((id) => byId.get(id)).filter(Boolean);
  for (const u of list) if (u.runtime?.team !== 'P') err.push('不是我方：' + u.unit_id);
  const civ = list.filter((u) => roleOf(u) === ROLES.SUPPORT_CIV);
  if (limits.exactly_one_support_civ && civ.length !== 1) err.push('要剛好一位非戰鬥輔助位（阿禾）');
  if (limits.exactly_one_support_civ && civ.length === 1 && civ[0].unit_id !== AHE_ID) err.push('非戰鬥輔助位只能是阿禾');
  for (const c of civ) if ((c.runtime?.skills ?? []).length) err.push(c.unit_id + ' 是不會武的人，不得有技能');
  const leads = list.filter((u) => u.runtime?.lead);
  if (limits.exactly_one_lead && leads.length !== 1) err.push('要剛好一位帶頭的人');
  if (leads.some((u) => roleOf(u) === ROLES.SUPPORT_CIV)) err.push('帶頭的人不能是不會武的人');
  if (!list.some((u) => roleOf(u) === ROLES.COMBATANT)) err.push('我方沒有會武的人');
  return err;
}

/** 建立凍結的隊伍快照；不合法就丟例外（PARTY_INVALID）。 */
export function buildPartySnapshot({ party_id = 'party:main', fielded, units, limits = FULL_PARTY_LIMITS, recruited = [] }) {
  const errors = validatePartySnapshot({ fielded, units, limits });
  if (errors.length) { const e = new Error('PARTY_INVALID: ' + errors.join('；')); e.code = 'PARTY_INVALID'; e.errors = errors; throw e; }
  const byId = new Map(units.map((u) => [u.unit_id, u]));
  const members = fielded.map((id, slot) => {
    const u = byId.get(id);
    const civ = roleOf(u) === ROLES.SUPPORT_CIV;
    return Object.freeze({
      unit_id: id, slot, role: roleOf(u), lead: !!u.runtime.lead,
      targetable: !civ, has_zone: !civ, can_guard: !civ, can_counter: !civ,
      can_cause_defeat: !civ, can_fight: civ ? false : true,
    });
  });
  return Object.freeze({
    contract: PARTY_SNAPSHOT_CONTRACT, party_id,
    fielded: Object.freeze([...fielded]),
    members: Object.freeze(members),
    limits: Object.freeze({ ...limits }),
    recruited: Object.freeze([...new Set([...recruited, ...fielded])]),
  });
}

/** 敗北只看會武功的人：support_civ 倒不倒都不影響。 */
export const defeatRelevantMembers = (snap) => snap.members.filter((m) => m.can_cause_defeat);
