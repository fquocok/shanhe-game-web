// data/schema.js — 載入時驗證（失敗就拒絕開戰）。純資料檢查，不碰空間或時間層。
export const SHAPE_TYPES = ['single', 'line', 'pierce', 'fan', 'ring', 'cross', 'crook', 'dash', 'frontback', 'gap'];
// 兵器字 → 允許的形狀（藍圖 3.5；原型的舊招「一繞」「三繞」「刺」保留原形狀）
export const WEAPON_SHAPES = {
  '劍': ['crook', 'line'], '刀': ['fan'], '槍': ['pierce', 'line'], '拳': ['dash'], '暗器': ['cross'],
  '掌': ['fan', 'gap'], '棍': ['ring', 'frontback', 'line'], '撬': ['fan'],
};
const LAYERS = ['player', 'runtime'];

/** @returns {string[]} 錯誤清單（空＝通過） */
export function validateContent({ skills, units, encounters }) {
  const err = [];
  const skillIds = new Set();
  for (const s of skills) {
    const id = s.skill_id;
    if (!id) { err.push('skill 缺 skill_id'); continue; }
    if (skillIds.has(id)) err.push('skill 重複：' + id);
    skillIds.add(id);
    for (const l of LAYERS) if (!s[l] || typeof s[l] !== 'object') err.push(id + ' 缺 ' + l + ' 層');
    if (!s.player?.name) err.push(id + ' 缺名稱');
    const r = s.runtime ?? {};
    const t = r.shape?.type;
    if (!SHAPE_TYPES.includes(t)) err.push(id + ' 形狀不明：' + t);
    const w = s.player?.weapon;
    if (w && WEAPON_SHAPES[w] && !WEAPON_SHAPES[w].includes(t)) err.push(id + ' 兵器「' + w + '」與形狀 ' + t + ' 不相容');
    if (r.ranged && !(Number.isInteger(r.ranged.min) && Number.isInteger(r.ranged.max) && r.ranged.min <= r.ranged.max)) err.push(id + ' ranged 要有 min／max');
    if (r.block && !(r.block.len > 0 && r.block.ticks > 0)) err.push(id + ' 封路要有 len／ticks');
    for (const k of ['cost', 'cd', 'power', 'windup']) if (typeof r[k] !== 'number' || r[k] < 0) err.push(id + ' runtime.' + k + ' 不合法');
    for (const v of Object.values(s.player ?? {})) if (typeof v === 'number') err.push(id + ' player 層不可放數值');
  }
  const unitIds = new Set();
  for (const u of units) {
    const id = u.unit_id;
    if (unitIds.has(id)) err.push('unit 重複：' + id);
    unitIds.add(id);
    const r = u.runtime ?? {};
    if (!u.player?.name || !u.player?.short) err.push(id + ' 缺名稱／簡稱');
    if (!['P', 'E'].includes(r.team)) err.push(id + ' team 不明');
    for (const k of ['hp', 'qi', 'atk', 'speed', 'move']) if (typeof r[k] !== 'number') err.push(id + ' runtime.' + k + ' 缺');
    for (const sk of r.skills ?? []) if (!skillIds.has(sk)) err.push(id + ' 技能不在登錄表：' + sk);
    if (r.civ && (r.skills ?? []).length) err.push(id + ' 是不會武的人（阿禾），不得有技能');
    if (r.civ && r.team !== 'P') err.push(id + ' 不會武的人只能在我方');
    for (const v of Object.values(u.player ?? {})) if (typeof v === 'number') err.push(id + ' player 層不可放數值');
  }
  for (const e of encounters) {
    const r = e.runtime ?? {};
    const roster = [...(r.party ?? []), ...(r.enemies ?? [])];
    for (const id of roster) {
      if (!unitIds.has(id)) err.push(e.encounter_id + ' 角色不存在：' + id);
      const st = r.start?.[id];
      if (!st || st[0] < 0 || st[1] < 0 || st[0] >= r.board.cols || st[1] >= r.board.rows) err.push(e.encounter_id + ' 起點不合法：' + id);
    }
    const byId = new Map(units.map((u) => [u.unit_id, u.runtime]));
    const leads = (r.party ?? []).filter((id) => byId.get(id)?.lead);
    if (leads.length !== 1) err.push(e.encounter_id + ' 我方要剛好一位帶頭的人');
    const starts = new Set(roster.map((id) => String(r.start?.[id])));
    if (starts.size !== roster.length) err.push(e.encounter_id + ' 起點重疊');
    const martialParty = (r.party ?? []).filter((id) => !byId.get(id)?.civ);
    if (!martialParty.length) err.push(e.encounter_id + ' 我方沒有會武的人');
  }
  return err;
}
