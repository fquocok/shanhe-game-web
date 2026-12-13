// core/events.js — BattleEvent v1：引擎對外只發這些事件（畫面層、音效層、紀錄器都只訂閱這條流）。
export const BATTLE_EVENT_VERSION = 1;
export const BATTLE_EVENT_TYPES = Object.freeze([
  'log', 'move', 'declare', 'zone', 'dodge', 'reaction', 'interrupt', 'strike', 'callout',
  'aheHit', 'distracted', 'ready', 'wait', 'pause', 'autopause', 'autoLead', 'over',
  'talent', // Stage C1：天賦觸發（玩家看得到名字與觸發圖示，不帶數字）
]);
const SET = new Set(BATTLE_EVENT_TYPES);
export const isBattleEvent = (e) => !!e && typeof e === 'object' && SET.has(e.type);
