// data/cards.js — Stage C1：玩家看得到的「直覺強度訊號」（整合藍圖 3.7）。
// 把 runtime 數值翻成不帶數字的訊號：蓄力短／中／長、力道檔位（輕／穩／重／沉）、效果圖示、階位印、裝備相對箭頭。
// 純函式：不 import 空間層或時間層、不碰 DOM。輸出只含 player 層字串，全部要過 assertPlayerSafe。
import { chargeLabel, MARTIAL_STAGES } from './content.js';
import { SHANHE_RUNTIME } from './shanhe-runtime.gen.js';
import { talentPlayerView } from '../core/talents.js';
import { martialPlayerView } from './martial-stages.js';

export const FORCE_BANDS = Object.freeze(['輕', '穩', '重', '沉']);
/** 形狀的預期命中人數（只用來切檔位，不給玩家看）。 */
const EXPECTED_HITS = { single: 1, line: 1.1, crook: 1, dash: 1, pierce: 1.3, fan: 1.5, gap: 1.2, ring: 1.8, cross: 1.4, frontback: 1.5 };
const BAND_CUTS = [1.15, 1.6, 2.1]; // power × 預期命中：< 輕 < 穩 < 重 < 沉

/** 力道檔位（輕／穩／重／沉）。同形狀內檔位順序必與係數順序一致（單調）。 */
export function forceBand(runtime) {
  const score = (runtime?.power ?? 0) * (EXPECTED_HITS[runtime?.shape?.type] ?? 1);
  let i = 0;
  while (i < BAND_CUTS.length && score >= BAND_CUTS[i]) i++;
  return FORCE_BANDS[i];
}

/** 效果圖示（固定順序）。 */
export const EFFECT_TAGS = Object.freeze([
  { id: 'shred', label: '破防', test: (r) => !!r.shred },
  { id: 'block', label: '封位', test: (r) => !!r.block },
  { id: 'mark', label: '標記', test: (r) => !!r.mark },
  { id: 'knock', label: '擊退', test: (r) => (r.knock ?? 0) > 0 },
  { id: 'interrupt', label: '打斷', test: (r) => !!r.interrupts },
  { id: 'pierce', label: '穿透', test: (r) => !!r.pierceGuard },
]);
export const effectTags = (runtime) => EFFECT_TAGS.filter((t) => t.test(runtime ?? {})).map(({ id, label }) => ({ id, label }));

/** 蓄力標籤：沒有前搖的招叫「即出」。 */
export const chargeOf = (runtime) => chargeLabel((runtime?.windup ?? 0) + (runtime?.delay ?? 0)) || '即出';

const SEAL_OF = Object.fromEntries(MARTIAL_STAGES.map((s) => [s.stage, s.seal]));
/** 階位印：登錄表武學（匯出時已翻成初階／進階／鎮派）或自帶武學的階段；都沒有就是 null。 */
export function tierOf(skillDef, innate = []) {
  const m = skillDef?.runtime?.martial_ref && SHANHE_RUNTIME.martials[skillDef.runtime.martial_ref];
  if (m?.player?.stage && SEAL_OF[m.player.stage]) return { stage: m.player.stage, seal: SEAL_OF[m.player.stage] };
  for (const im of innate) for (const st of im.stages ?? []) if ((st.skills ?? []).includes(skillDef?.skill_id)) return { stage: st.stage, seal: SEAL_OF[st.stage] };
  return null;
}

/** 技能卡的玩家資料（無數字）。 */
export function skillCardView(skillDef, { innate = [] } = {}) {
  const r = skillDef.runtime ?? {};
  const tier = tierOf(skillDef, innate);
  return {
    skill_id: skillDef.skill_id,
    player: {
      name: skillDef.player.name,
      weapon: skillDef.player.weapon ?? '',
      desc: skillDef.player.desc ?? '',
      charge_label: chargeOf(r),
      force_band: forceBand(r),
      tier_stage: tier?.stage ?? '',
      tier_seal: tier?.seal ?? '',
      tags: effectTags(r),
    },
  };
}

/** 裝備相對比較：只給 ▲ 略勝／— 相當／▼ 略遜，不給絕對值。tolerance：差距在這個比例內算相當。 */
export function compareIndicator(candidate, current, tolerance = 0.05) {
  const a = Number(candidate) || 0, b = Number(current) || 0;
  const base = Math.max(Math.abs(a), Math.abs(b), 1e-9);
  const d = (a - b) / base;
  if (d > tolerance) return { arrow: '▲', label: '略勝', cls: 'up' };
  if (d < -tolerance) return { arrow: '▼', label: '略遜', cls: 'down' };
  return { arrow: '—', label: '相當', cls: 'even' };
}

/** 角色卡（名稱＋鎖定天賦＋自帶武學三段印）。 */
export function unitCardView(unitDef, { talent = null, innate = null, flags = {} } = {}) {
  return {
    unit_id: unitDef.unit_id,
    player: {
      name: unitDef.player.name,
      short: unitDef.player.short,
      support: !!unitDef.runtime?.civ,
      talent: talent ? talentPlayerView(talent).player : null,
      innate_martial: innate ? martialPlayerView(innate, flags).player : null,
    },
  };
}
