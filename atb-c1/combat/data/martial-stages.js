// data/martial-stages.js — Stage C：自帶武學三段解鎖的玩家顯示資料（整合藍圖 3.4；Yuki 2026-12-12 確認）。
// 玩家只看「初階／進階／鎮派」（一印／二印／三印），不露數字，不另插第四段。
// 後台階位對應只在 tools/export_atb_data.py（STAGE_OF_TIER）與私人資料的 後台層；這個檔不寫後台階位字。
// 純資料，不 import 空間層或時間層。
import { MARTIAL_STAGES } from './content.js';

export const MARTIAL_KINDS = Object.freeze(['武功', '內功', '輕功']);
export const STAGE_NAMES = Object.freeze(MARTIAL_STAGES.map((s) => s.stage));
/** 印章圖示編號：用字，不用數字。 */
export const SEAL_ICONS = Object.freeze({ '初階': 'seal_one', '進階': 'seal_two', '鎮派': 'seal_three' });

/** 驗證一門自帶武學定義；回傳錯誤清單。 */
export function validateInnateMartial(m) {
  const err = [];
  const id = m?.martial_id ?? '(無 id)';
  if (!m?.martial_id) err.push('缺 martial_id');
  if (!MARTIAL_KINDS.includes(m?.kind)) err.push(id + ' 種類要是武功／內功／輕功');
  if (!m?.exclusive_to) err.push(id + ' 要指定專屬角色');
  const st = m?.stages ?? [];
  if (st.length !== STAGE_NAMES.length) err.push(id + ' 要剛好三段');
  st.forEach((s, i) => {
    if (s.stage !== STAGE_NAMES[i]) err.push(id + ' 第' + '一二三'[i] + '段要叫「' + STAGE_NAMES[i] + '」');
    const want = i === 0 ? 'join' : 'story';
    if (s.unlock?.type !== want) err.push(id + ' ' + s.stage + ' 解鎖方式要是 ' + want);
    if (want === 'story' && !s.unlock?.flag) err.push(id + ' ' + s.stage + ' 要有劇情旗標');
    if (!Array.isArray(s.skills) || !s.skills.length) err.push(id + ' ' + s.stage + ' 要有技能');
  });
  return err;
}

/** 依劇情旗標算目前解到第幾段（只會連續往上解；中間沒解就停）。回傳 0..3（內部用，不給玩家）。 */
export function unlockedStageCount(m, flags = {}) {
  let n = 0;
  for (const s of m.stages) {
    const ok = s.unlock.type === 'join' || !!flags[s.unlock.flag];
    if (!ok) break;
    n++;
  }
  return n;
}

/** 玩家顯示資料：只有名稱、種類、三段階位名與印章、是否已解、目前階位；不帶任何數字與後台欄位。 */
export function martialPlayerView(m, flags = {}) {
  const errors = validateInnateMartial(m);
  if (errors.length) { const e = new Error('MARTIAL_INVALID: ' + errors.join('；')); e.code = 'MARTIAL_INVALID'; e.errors = errors; throw e; }
  const n = unlockedStageCount(m, flags);
  const seal = (name) => MARTIAL_STAGES.find((s) => s.stage === name).seal;
  return {
    martial_id: m.martial_id,
    player: {
      name: m.player?.name ?? '',
      kind: m.kind,
      current_stage: n ? m.stages[n - 1].stage : '',
      current_seal: n ? seal(m.stages[n - 1].stage) : '',
      stages: m.stages.map((s, i) => ({
        stage: s.stage, seal: seal(s.stage), seal_icon: SEAL_ICONS[s.stage],
        unlocked: i < n, desc: s.player?.desc ?? '',
      })),
    },
  };
}
