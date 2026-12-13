// safety/lint-words.js — 禁用詞表（lint 設定）。以碼位存放，避免詞本身出現在任何文字檔裡被誤掃到。
const CP = [[0x8284],[0x4e0a,0x8f29,0x5b50],[0x524d,0x4e16],[0x8d85,0x5546],[0x4fbf,0x5229,0x5e97],[0x6ce1,0x9eb5]];
export const FORBIDDEN_WORDS = Object.freeze(CP.map((w) => String.fromCodePoint(...w)));
// 不得出現的內部代號（以碼位存放，理由同上）
export const FORBIDDEN_IDS = Object.freeze([[0x79,0x61,0x6e,0x79,0x75]].map((w) => String.fromCodePoint(...w)));
// 小說已寫到的最後一章；玩家資料不得引用之後的章節
export const SPOILER_MAX_CHAPTER = 240;
