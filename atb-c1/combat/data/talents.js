// data/talents.js — Stage C1：第一批鎖定天賦（Yuki 2026-12-13 正式定稿，名稱／掛點／描述逐字）。
// 逐字存檔：docs/review/yuki-atb-talents-batch1-2026-12-13.md。效果是 Yuki 方向內最保守的實作，數值留到 Stage D。
// 三層：player（逐字，不放數值）／runtime（掛點與效果，引擎用）／後台層（定稿狀態；匯出玩家資料時剝掉）。
// 純資料：不 import 空間層或時間層。
const ICON = { onCallout: 'on_callout', onInterrupt: 'on_interrupt', onHitTaken: 'on_hit_taken', onReaction: 'on_dodge', onHitLanded: 'on_hit_landed' };
const T = (talent_id, name, desc, hook, effect, extra = {}) => ({
  talent_id, locked: true, unique: true,
  player: { name, desc, icon: talent_id, trigger_icon: ICON[hook] },
  runtime: { hook, effect, ...extra },
});

export const TALENT_DEFS = Object.freeze([
  T('talent:dui_de_shang', '對得上', '阿禾喊出對手的起手式後，離得最近的隊友更容易看清破綻，這會兒閃身或破招都更順手。',
    'onCallout', { type: 'insight', params: { reaction_add: 1, calm_ticks: 30 } }),
  T('talent:wu_li_ren_deng', '霧裡認燈', '只要打斷了對手的蓄力，褚六心裡就有數，緊接著出手更穩，不容易被旁邊人帶偏。',
    'onInterrupt', { type: 'steady', params: { windup_cut: 2, calm_ticks: 24 } }),
  T('talent:ya_chuan_di', '壓船底', '老把式腳下生根，硬吃下對手的招之後反而站得更牢，旁人更難把他推離原位。',
    'onHitTaken', { type: 'brace', params: { ticks: 40 } }, { max_per_battle: 4 }),
  T('talent:qiang_xian_ban_bu', '搶先半步', '胡三閃身後順勢搶位，落腳就起手，總能搶在別人前頭遞招。',
    'onReaction', { type: 'haste_next', params: { windup_cut: 2 } }, { max_per_battle: 4 }),
  T('talent:shun_zhe_wen_lai', '順著紋來', '霍平不跟對手硬拗，招式打實之後架勢越走越順，氣息也跟著緩過來。',
    'onHitLanded', { type: 'breath', params: { qi_add: 5 } }, { max_per_battle: 4 }),
]);

/** 每人一個（鎖定、不重複）。 */
export const TALENT_ASSIGN = Object.freeze({
  ahe: 'talent:dui_de_shang',
  chu6: 'talent:wu_li_ren_deng',
  laoba: 'talent:ya_chuan_di',
  husan: 'talent:qiang_xian_ban_bu',
  huoping: 'talent:shun_zhe_wen_lai',
});
