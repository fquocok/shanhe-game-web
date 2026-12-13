// data/loader.js — 讀資料、驗證、產生引擎用的平面表，以及剝掉 後台層 的玩家資料。
import { SKILL_DEFS, UNIT_DEFS, FORMAL_UNIT_DEFS, ENCOUNTER_DEFS } from './content.js';
import { validateContent } from './schema.js';
import { TALENT_DEFS, TALENT_ASSIGN } from './talents.js';
import { validateTalents } from '../core/talents.js';

const def = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** 驗證後回傳 content；失敗丟例外（拒絕開戰）。 */
export function loadContent(src = { skills: SKILL_DEFS, units: [...UNIT_DEFS, ...FORMAL_UNIT_DEFS], encounters: ENCOUNTER_DEFS, talents: TALENT_DEFS, talent_assign: TALENT_ASSIGN }) {
  const errors = validateContent(src);
  // Stage C1：天賦登錄表（每人一個、鎖定、不重複）
  if (src.talents) errors.push(...validateTalents({ talents: src.talents, assign: src.talent_assign ?? {}, units: src.units, fielded: Object.keys(src.talent_assign ?? {}) }));
  if (errors.length) { const e = new Error('CONTENT_INVALID: ' + errors.join('；')); e.errors = errors; throw e; }
  return src;
}

/** 原型的平面 SKILLS 表（id／name／weapon／desc＋runtime 欄位＋chargeName），行為與舊版完全相同。 */
export function legacySkills(content) {
  const out = {};
  for (const s of content.skills) {
    out[s.skill_id] = def({ id: s.skill_id, name: s.player.name, weapon: s.player.weapon, desc: s.player.desc, ...s.runtime, chargeName: s.player.charge_label });
  }
  return out;
}
/** 原型的平面 ROSTER 表。 */
export function legacyRoster(content) {
  const out = {};
  for (const u of content.units) {
    // 資料裡叫 dodge_charges（閃身次數）；引擎沿用原型的欄位名 reactionBudget
    const { dodge_charges, ...rt } = u.runtime;
    out[u.unit_id] = def({ id: u.unit_id, name: u.player.name, short: u.player.short, ...rt, reactionBudget: dodge_charges });
  }
  return out;
}
export const encounterById = (content, id) => content.encounters.find((e) => e.encounter_id === id) ?? null;

/** 給 web/ 的玩家資料：只留 player＋runtime，後台層 一律剝掉（藍圖 3.1 export_player_data）。 */
export function exportPlayerData(content) {
  const strip = (o, idKey) => ({ [idKey]: o[idKey], player: structuredClone(o.player), runtime: structuredClone(o.runtime) });
  return {
    skills: content.skills.map((s) => strip(s, 'skill_id')),
    units: content.units.map((u) => strip(u, 'unit_id')),
    encounters: content.encounters.map((e) => strip(e, 'encounter_id')),
    talents: (content.talents ?? []).map((t) => strip(t, 'talent_id')),
  };
}

/** 內容雜湊（結果的 content_refs 用；FNV-1a） */
export function hashOf(obj) {
  const s = JSON.stringify(obj);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return 'fnv1a:' + (h >>> 0).toString(16).padStart(8, '0');
}
