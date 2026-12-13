// view/browser-driver.js — 瀏覽器端的 enterBattle 驅動（Stage B）。
// 舊頁面 js/app.js 在功能旗標開啟時（?engine=atb 或 node.engine === 'atb-grid/1'）才動態載入這支。
// 保證沿用 host/enter-battle.js：同一 invocation_id 只開一場、結果只送一次、重來換新實例、舊實例結果擋掉。
import { createEncounterHost } from '../host/enter-battle.js';
import { INVOCATION_CONTRACT } from '../core/invocation.js';
import { mountBattleView } from './battle-view.js';

let encounterHost = null;
function ensureCss() {
  if (document.querySelector('link[data-atb-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./battle-view.css', import.meta.url).href;
  link.dataset.atbCss = '1';
  document.head.appendChild(link);
}

/**
 * 開一場 ATB 戰鬥。回傳 { promise, view, host }；promise 在玩家「收下結果」後 resolve 成 EncounterResult v0.2。
 * onResult 是存檔層的消費者（只會被呼叫一次；丟例外也不會回滾戰鬥）。
 */
export function runAtbBattle({ encounterId, invocationId, seed = null, source = 'node_map', dev = false, onResult } = {}) {
  encounterHost = encounterHost || createEncounterHost();
  ensureCss();
  const view = mountBattleView({ dev, onRestart: () => encounterHost.restart(invocationId) });
  const invocation = {
    contract: INVOCATION_CONTRACT, invocation_id: invocationId, event_instance_id: null, event_id: null,
    encounter_id: encounterId, seed: Number.isInteger(seed) ? seed : ((Date.now() & 0xffff) || 1),
    engine: 'atb-grid/1', source,
  };
  const promise = encounterHost.enterBattle(invocation, { driver: view.driver, battleOptions: view.battleOptions, onResult });
  if (typeof window !== 'undefined') window.__ATB_HOST__ = encounterHost;
  return { promise, view, host: encounterHost };
}
