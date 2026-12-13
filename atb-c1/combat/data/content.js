// data/content.js — 沙盒的遊戲資料（Stage A：從 orchestrator.js 搬出來）。
// 每筆資料分三層（整合藍圖 3.1）：
//   player   — 玩家看得到的字（名稱、描述、蓄力標籤、兵器字）；不放任何數值
//   runtime  — 引擎要算的數值（血、攻、速、形狀、前搖 tick…）；畫面不顯示成數字
//   後台層 — 後台備註；只在私人資料裡，loader 產出玩家資料時一律剝掉
// 招名與「甩鏢手」：Yuki 2026-12-12 正式定名（逐字）。可打斷蓄力只看招式的 interrupts 旗標（Yuki 2026-12-12）。
// 這個檔不 import 空間層或時間層：純資料。
import { SHANHE_RUNTIME } from './shanhe-runtime.gen.js';

// 蓄力長短（tick）：短／中／長／敵方大招
export const CHARGE = { short: 5, mid: 12, long: 22, big: 34 };
/** 顯示標籤：總前搖＋延遲 ≤6 為「蓄力短」，≤16 為「蓄力中」，其餘為「蓄力長」。 */
export const chargeLabel = (w) => (w <= 0 ? '' : w <= 6 ? '蓄力短' : w <= 16 ? '蓄力中' : '蓄力長');

const P = (name, extra = {}) => ({ name, ...extra });

/** 技能（順序即登錄順序）。runtime 的欄位名與原型 orchestrator 一致，方便 legacy 平面化。 */
export const SKILL_DEFS = [
  { skill_id: 'basic', player: P('順手一擊', { desc: '氣不夠時也能用；不耗氣' }), runtime: { martial_ref: 'shanhe:martial:fallback_basic', shape: { type: 'single' }, reach: 1, cost: 0, cd: 0, power: 1.0, windup: 0 } },
  { skill_id: 'yirao', player: P('一繞', { weapon: '槍', desc: '長桿直刺，前方三格' }), runtime: { martial_ref: 'shanhe:martial:yi_rao', shape: { type: 'line', range: 3 }, cost: 20, cd: 0, power: 1.5, windup: 0 } },
  { skill_id: 'sanrao', player: P('三繞', { weapon: '棍', desc: '繞身一圈，四周皆打；可打斷蓄力' }), runtime: { martial_ref: 'shanhe:martial:san_rao', shape: { type: 'ring', radius: 1 }, cost: 35, cd: 3, power: 1.2, windup: 0, interrupts: true, aim: 'self' } },
  { skill_id: 'tianma', player: P('天馬繫纜', { weapon: '槍', desc: '一線貫穿到底，擊退，可打斷蓄力' }), runtime: { martial_ref: 'shanhe:martial:tian_ma_xi_lan', shape: { type: 'pierce' }, cost: 60, cd: 5, power: 2.2, windup: 0, knock: 1, interrupts: true } },
  { skill_id: 'jian', player: P('折鋒一刺', { weapon: '劍', desc: '直刺三格，最後一格可斜折；單點重、範圍窄' }), runtime: { shape: { type: 'crook', range: 3 }, cost: 15, cd: 2, power: 1.9, windup: CHARGE.short } },
  { skill_id: 'qiang', player: P('長槍釘路', { weapon: '槍', desc: '貫穿四格，槍尖前方封路' }), runtime: { shape: { type: 'pierce', length: 4 }, cost: 25, cd: 3, power: 1.4, windup: CHARGE.mid, block: { len: 2, ticks: 30 } } },
  { skill_id: 'dao', player: P('橫拖一刀', { weapon: '刀', desc: '前方扇形三格寬；削掉護架' }), runtime: { shape: { type: 'fan', range: 2, start: 1, maxHalf: 1 }, cost: 20, cd: 2, power: 1.2, windup: CHARGE.mid, shred: true } },
  { skill_id: 'quan', player: P('搶步撞拳', { weapon: '拳', desc: '突進兩格貼身打，擊退一格；貼身時連擊；可打斷蓄力' }), runtime: { shape: { type: 'dash', range: 2 }, cost: 15, cd: 2, power: 1.1, windup: CHARGE.short, knock: 1, interrupts: true } },
  { skill_id: 'anqi', player: P('飛釘點記', { weapon: '暗器', desc: '三到五格外指定一格，延遲落點；打中留標記' }), runtime: { shape: { type: 'cross', range: 0 }, ranged: { min: 3, max: 5 }, cost: 15, cd: 2, power: 0.9, windup: CHARGE.mid, delay: 10, mark: true } },
  { skill_id: 'zhang', player: P('沉肩推掌', { weapon: '掌', desc: '前方短錐；慢，但穿透護架' }), runtime: { shape: { type: 'fan', range: 2, maxHalf: 1 }, cost: 30, cd: 3, power: 2.0, windup: CHARGE.long, pierceGuard: true, knock: 1 } },
  { skill_id: 'gun', player: P('兩頭掄棍', { weapon: '棍', desc: '前後各兩格橫掃，守住路線' }), runtime: { shape: { type: 'frontback', range: 2 }, cost: 15, cd: 2, power: 1.1, windup: CHARGE.mid } },
  // 敵方
  { skill_id: 'tieqiao', player: P('鐵撬一掄', { weapon: '撬', desc: '大幅橫掄，前搖長' }), runtime: { martial_ref: 'shanhe:martial:tie_qiao_yi_lun', shape: { type: 'fan', range: 3, maxHalf: 2 }, cost: 30, cd: 4, power: 2.4, windup: CHARGE.big + 2, knock: 2, pref: 3 } },
  { skill_id: 'zhongzhang', player: P('壓掌一拍', { weapon: '掌', desc: '蔣的重掌，前搖長，穿透護架' }), runtime: { shape: { type: 'fan', range: 2, maxHalf: 1 }, cost: 25, cd: 4, power: 2.2, windup: CHARGE.big, pierceGuard: true, knock: 1, pref: 2 } },
  { skill_id: 'ci', player: P('刺', { weapon: '棍', desc: '雜兵直刺，前搖短；可打斷蓄力' }), runtime: { shape: { type: 'line', range: 2 }, cost: 0, cd: 2, power: 1.0, windup: 12, interrupts: true, pref: 1 } },
  { skill_id: 'lanlu', player: P('挺槍攔路', { weapon: '槍', desc: '雜兵的槍，貫穿三格並封路' }), runtime: { shape: { type: 'pierce', length: 3 }, cost: 0, cd: 3, power: 1.0, windup: 16, block: { len: 1, ticks: 24 }, pref: 1 } },
  { skill_id: 'lianzhu', player: P('十字甩鏢', { weapon: '暗器', desc: '遠處十字小範圍，延遲落點' }), runtime: { shape: { type: 'cross', range: 1 }, ranged: { min: 3, max: 5 }, cost: 0, cd: 3, power: 1.2, windup: 20, delay: 12, mark: true, pref: 2 } },
].map((s) => ({ ...s, player: { ...s.player, charge_label: chargeLabel((s.runtime.windup ?? 0) + (s.runtime.delay ?? 0)) } }));

/** 角色（順序即上場／行動表順序，影響種子化重播，不要隨便換）。 */
export const UNIT_DEFS = [
  { unit_id: 'chu6', player: P('褚六', { short: '褚' }), runtime: { team: 'P', lead: true, weapon: 'pole', qinggong: 'line', hp: 110, qi: 100, atk: 12, speed: 5, move: 3, skills: ['basic', 'yirao', 'jian', 'qiang', 'sanrao', 'tianma'] } },
  { unit_id: 'laoba', player: P('老把式', { short: '老' }), runtime: { team: 'P', weapon: 'staff', qinggong: 'angle', hp: 85, qi: 80, atk: 11, speed: 4, move: 3, skills: ['basic', 'anqi', 'gun'] } },
  { unit_id: 'daoke', player: P('刀客', { short: '刀' }), runtime: { team: 'P', weapon: 'blade', qinggong: 'step', hp: 90, qi: 80, atk: 11, speed: 4, move: 3, skills: ['basic', 'dao', 'quan', 'zhang'] } },
  { unit_id: 'ahe', player: P('阿禾', { short: '禾' }), runtime: { team: 'P', civ: true, weapon: 'none', qinggong: null, dodge_charges: 0, hp: 1, qi: 0, atk: 0, speed: 4, move: 2, skills: [] } },
  { unit_id: 'jiang', player: P('蔣', { short: '蔣' }), runtime: { team: 'E', boss: true, weapon: 'bar', qinggong: null, dodge_charges: 0, guard: 2, hp: 150, qi: 100, atk: 15, speed: 3, move: 3, skills: ['basic', 'tieqiao', 'zhongzhang'] } },
  { unit_id: 'zabing1', player: P('雜兵甲', { short: '兵' }), runtime: { team: 'E', weapon: 'club', qinggong: 'step', dodge_charges: 1, guard: 1, hp: 45, qi: 50, atk: 7, speed: 5, move: 3, skills: ['basic', 'ci'] } },
  { unit_id: 'zabing2', player: P('雜兵乙', { short: '兵' }), runtime: { team: 'E', weapon: 'spear', qinggong: 'step', dodge_charges: 1, guard: 1, hp: 45, qi: 50, atk: 7, speed: 5, move: 3, skills: ['basic', 'lanlu'] } },
  { unit_id: 'biao', player: P('甩鏢手', { short: '鏢' }), runtime: { team: 'E', weapon: 'dart', qinggong: 'angle', dodge_charges: 1, hp: 50, qi: 50, atk: 8, speed: 4, move: 3, skills: ['basic', 'lianzhu'] } },
  // Stage C1：快刀門外院前期上場隊友（名字依 Yuki 2026-12-13 天賦定稿；數值是佔位，Stage D 才平衡）
  { unit_id: 'husan', player: P('胡三', { short: '胡' }), runtime: { team: 'P', weapon: 'blade', qinggong: 'line', hp: 85, qi: 80, atk: 11, speed: 5, move: 3, skills: ['basic', 'dao', 'quan'] } },
  { unit_id: 'huoping', player: P('霍平', { short: '霍' }), runtime: { team: 'P', weapon: 'blade', qinggong: 'step', hp: 90, qi: 80, atk: 11, speed: 4, move: 3, skills: ['basic', 'dao', 'zhang'] } },
].map((u) => ({ ...u }));


// ---- 正式：第 15 章 青禾渡・鏢船夜盜（Stage B，ATB 版；數值由 tools/export_atb_data.py 從正式資料匯出）----
const BARGE = 'encounter:shanhe:qinghedu_barge_night_raid';
const prof = (ref) => {
  const p = SHANHE_RUNTIME.encounters[BARGE].participants.find((x) => x.ref === ref);
  const s = SHANHE_RUNTIME.profiles[p.stat];
  return { hp: s.hp, qi: s.qi, atk: s.atk, def: s.def, speed: s.atb_speed };
};
export const FORMAL_UNIT_DEFS = [
  { unit_id: 'pole-escort', player: P('未具名瘦高鏢師', { short: '鏢' }), runtime: { team: 'P', lead: true, weapon: 'pole', qinggong: 'line', ...prof('pole-escort'), move: 3, skills: ['basic', 'yirao', 'sanrao'] } },
  { unit_id: 'night-thief-a', player: P('夜盜甲', { short: '甲' }), runtime: { team: 'E', weapon: 'club', qinggong: 'step', dodge_charges: 1, ...prof('night-thief-a'), move: 3, skills: ['basic', 'ci'] } },
  { unit_id: 'night-thief-b', player: P('夜盜乙', { short: '乙' }), runtime: { team: 'E', weapon: 'spear', qinggong: 'step', dodge_charges: 1, ...prof('night-thief-b'), move: 3, skills: ['basic', 'lanlu'] } },
].map((u) => ({ ...u }));

/** 遭遇：院場（開發用切磋，允許收手）＋第 15 章鏢船夜盜（正式、只有勝／敗）。 */
export const ENCOUNTER_DEFS = [
  {
    encounter_id: 'encounter:sandbox:yuanchang',
    player: { name: '院場（開發用切磋）', intro: '十乘七的院場。褚六三人護著阿禾，對面蔣拖著一根鐵撬，身後還有三個人。', win_line: '敵人潰散，這一仗打下來了。', lose_line: '褚六倒下，這一仗失手了。' },
    runtime: {
      engine: 'atb-grid/1',
      board: { cols: 10, rows: 7, terrain: [] },
      party: ['chu6', 'laoba', 'daoke', 'ahe'],
      enemies: ['jiang', 'zabing1', 'zabing2', 'biao'],
      start: { chu6: [2, 3], laoba: [1, 1], daoke: [1, 5], ahe: [0, 3], jiang: [7, 3], zabing1: [8, 1], zabing2: [8, 5], biao: [9, 2] },
      end_rules: { win: 'all_enemy_combatants_down', lose: ['all_party_combatants_down', 'lead_down'], max_ticks: 6000, on_timeout: 'DRAW_DEV_ONLY', allow_withdraw: true },
      rules: 'fake-v0',
    },
  },
  {
    // Stage C1：完成版五人隊伍（四名會武＋阿禾）＋第一批鎖定天賦，開發用切磋（允許收手）。
    encounter_id: 'encounter:sandbox:party5',
    player: { name: '院場・五人同行（開發用切磋）', intro: '五個人一起進了院場。褚六、老把式、胡三、霍平四人站開，阿禾縮在最後頭；對面蔣帶著三個人。', win_line: '敵人潰散，這一仗打下來了。', lose_line: '褚六倒下，這一仗失手了。' },
    runtime: {
      engine: 'atb-grid/1',
      board: { cols: 10, rows: 7, terrain: [] },
      party: ['chu6', 'laoba', 'husan', 'huoping', 'ahe'],
      enemies: ['jiang', 'zabing1', 'zabing2', 'biao'],
      start: { chu6: [2, 3], laoba: [1, 1], husan: [2, 5], huoping: [1, 4], ahe: [0, 3], jiang: [7, 3], zabing1: [8, 1], zabing2: [8, 5], biao: [9, 2] },
      end_rules: { win: 'all_enemy_combatants_down', lose: ['all_party_combatants_down', 'lead_down'], max_ticks: 6000, on_timeout: 'DRAW_DEV_ONLY', allow_withdraw: true },
      party_snapshot: true,
      talents: true,
      rules: 'fake-v0',
    },
  },
  {
    encounter_id: BARGE,
    player: { name: '青禾渡・鏢船夜盜', intro: '霧夜，小舢板貼上鏢船船尾。阿禾躲在老艄公的草棚後頭偷看，不上場。', win_line: '夜盜被甩下船尾，鏢船守住了。', lose_line: '鏢師倒下，鏢船失守。' },
    runtime: {
      engine: 'atb-grid/1',
      rules: 'shanhe-v1',
      board: { cols: 10, rows: 7, terrain: [] },
      party: ['pole-escort'],
      enemies: ['night-thief-a', 'night-thief-b'],
      start: { 'pole-escort': [2, 3], 'night-thief-a': [7, 2], 'night-thief-b': [7, 4] },
      end_rules: { win: 'all_enemy_combatants_down', lose: ['all_party_combatants_down', 'lead_down'], max_ticks: 6000, on_timeout: 'DRAW_DEV_ONLY', allow_withdraw: false },
    },
  },
];

/** 自帶武學三段（Yuki 2026-12-12）：玩家只看初階／進階／鎮派（一印／二印／三印），不露數字。後台階位對應只在 tools/export_atb_data.py。 */
export const MARTIAL_STAGES = Object.freeze([{ stage: '初階', seal: '一印' }, { stage: '進階', seal: '二印' }, { stage: '鎮派', seal: '三印' }]);

/** 阿禾心裡的帳（玩家看得到的字）。 */
export const LEDGER = ['被掃到，一次。', '被掃到，兩次。', '被掃到，三次。', '被掃到，四次。', '被掃到，五次。', '被掃到，六次。', '被掃到，七次。', '被掃到，八次。', '被掃到，九次。', '被掃到，十次。'];
export const LEDGER_OVERFLOW = '被掃到，數不清了。';
export const DISTRACT_TICKS = 8; // 離阿禾最近的隊友回頭護她：慢一拍
