// safety/player-safe.js — assertPlayerSafe：玩家看得到的資料（含 runtime 層）出門前的檢查（藍圖 3.1）。
// 執行期與 CI 都用：載入玩家資料時呼叫一次；測試與 verify/clean_scan.mjs 也呼叫。
import { FORBIDDEN_WORDS, FORBIDDEN_IDS, SPOILER_MAX_CHAPTER } from './lint-words.js';

const BANNED_SEGMENTS = new Set(['token', 'tokens', 'budget', 'budgets', 'cap', 'caps']);
const BANNED_KEYS = new Set(['_back'+'end', 'approved_'+'total', 'engine_'+'tier']);
const segmentsOf = (k) => String(k).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const FW = /[０-９]/g;
const toAscii = (s) => s.replace(FW, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/** 檢查一個字串；回傳問題清單。 */
export function scanText(text) {
  const out = [];
  const s = String(text);
  for (const w of FORBIDDEN_WORDS) if (s.includes(w)) out.push('禁用詞');
  for (const w of FORBIDDEN_IDS) if (s.toLowerCase().includes(w)) out.push('內部代號');
  if (/\btokens?\b/i.test(s) || s.includes('代幣')) out.push('內部額度字樣');
  for (const m of toAscii(s).matchAll(/第\s*(\d+)\s*[章回]/g)) if (Number(m[1]) > SPOILER_MAX_CHAPTER) out.push('引用第' + m[1] + '章（超過已寫章節）');
  return out;
}

/** 深度掃描，回傳 [{ path, reason }]（空＝安全）。opts.playerLayer：player 層不得有數值。 */
export function scanPlayerSafe(payload, opts = {}) {
  const issues = [];
  const seen = new Set();
  const walk = (v, path, inPlayer) => {
    if (v === null || v === undefined) return;
    if (typeof v === 'string') { for (const r of scanText(v)) issues.push({ path, reason: r }); return; }
    if (typeof v === 'number') { if (inPlayer && opts.playerLayer !== false) issues.push({ path, reason: 'player 層出現數值' }); return; }
    if (typeof v !== 'object') return;
    if (seen.has(v)) return;
    seen.add(v);
    const entries = v instanceof Map ? [...v.entries()] : Object.entries(v);
    for (const [k, child] of entries) {
      const key = String(k);
      const p = path + (Array.isArray(v) ? '[' + key + ']' : '.' + key);
      if (!Array.isArray(v)) {
        if (BANNED_KEYS.has(key.toLowerCase()) || key.toLowerCase().startsWith('_back'+'end')) issues.push({ path: p, reason: '後台欄位 ' + key });
        else if (segmentsOf(key).some((sg) => BANNED_SEGMENTS.has(sg))) issues.push({ path: p, reason: '內部額度欄位 ' + key });
        for (const r of scanText(key)) issues.push({ path: p, reason: '鍵名：' + r });
      }
      walk(child, p, inPlayer || key === 'player');
    }
  };
  walk(payload, '$', false);
  return issues;
}

/** 有任何問題就丟例外（拒絕把資料交給玩家端）。 */
export function assertPlayerSafe(payload, opts = {}) {
  const issues = scanPlayerSafe(payload, opts);
  if (issues.length) {
    const e = new Error('PLAYER_UNSAFE: ' + issues.slice(0, 8).map((i) => i.path + ' ' + i.reason).join('；'));
    e.issues = issues;
    throw e;
  }
  return true;
}
