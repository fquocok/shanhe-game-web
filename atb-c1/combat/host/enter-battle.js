// host/enter-battle.js — enterBattle(invocation, host)：對外唯一入口（藍圖 2.2，Stage A 空殼＋契約）。
// 預設用無頭 driver 自動打完；瀏覽器畫面（view/browser-driver.js）換成 view.driver（玩家收下結果才 resolve）。
// 保證：
//   1. 同一個 invocation_id 重複呼叫 → 回傳同一個 Promise，不會開第二場（冪等）
//   2. 每場只送一次結果；consumer（host.onResult）丟例外不回滾戰鬥
//   3. 重來 restart() → 同一個 invocation_id、新的 encounter_instance_id；舊實例的結果一律擋掉
//   4. 阿禾不計入敗北（rules.judge 只看會武的人；結果裡阿禾永遠 survived=true）
import { createBattle, DEFAULT_CONTENT } from '../core/engine.js';
import { normalizeInvocation, sameInvocation } from '../core/invocation.js';
import { createRecorder, buildResult } from '../core/result.js';
import { hashOf, encounterById, exportPlayerData } from '../data/loader.js';
import { assertPlayerSafe } from '../safety/player-safe.js';

const pad = (n) => String(n).padStart(6, '0');

/** 預設無頭 driver：一直 advance 到終局或 maxTicks（零 DOM）。 */
export async function headlessDriver(battle, { maxTicks = 6000 } = {}) {
  let guard = 0;
  while (!battle.over && battle.timeline.clock < maxTicks && guard++ < maxTicks * 4) {
    if (battle.paused) battle.setPaused(false);
    battle.advance();
  }
}

export function createEncounterHost(base = {}) {
  const content = base.content ?? DEFAULT_CONTENT;
  // 交給玩家端前先過安全檢查（後台層 剝掉後不得殘留後台欄位或禁用詞）
  assertPlayerSafe(exportPlayerData(content), { playerLayer: true });
  const records = new Map();
  let instSeq = 0, resSeq = 0;
  const audit = { started: 0, delivered: 0, rejected_stale: 0, rejected_duplicate: 0, consumer_errors: 0 };

  function offer(rec, result) {
    if (result.encounter_instance_id !== rec.currentInstanceId) { audit.rejected_stale++; return { accepted: false, reason: 'STALE_INSTANCE' }; }
    if (rec.delivered) { audit.rejected_duplicate++; return { accepted: false, reason: 'ALREADY_DELIVERED' }; }
    rec.delivered = true;
    rec.result = result;
    audit.delivered++;
    try { rec.host.onResult?.(result); } catch (err) { audit.consumer_errors++; rec.consumerError = err; }
    rec.resolve(result);
    return { accepted: true };
  }

  function startInstance(rec) {
    const instanceId = 'enc:' + pad(++instSeq);
    rec.currentInstanceId = instanceId;
    audit.started++;
    const inv = rec.invocation;
    const battle = createBattle({ seed: rec.seed, content, encounterId: inv.encounter_id, autoLead: true, autoCall: true, autoPause: false, ...(typeof rec.host.battleOptions === 'function' ? rec.host.battleOptions() : (rec.host.battleOptions ?? {})) });
    const recorder = createRecorder(battle);
    const inst = { instanceId, battle, recorder, offered: null };
    rec.instances.push(inst);
    const driver = rec.host.driver ?? headlessDriver;
    Promise.resolve()
      .then(() => driver(battle, { maxTicks: rec.maxTicks, instanceId }))
      .then(() => {
        // 順序：終局為真 →（driver 演完收尾）→ 不可變快照 → 送出
        const result = buildResult({ invocation: inv, instanceId, resultId: 'res:' + pad(++resSeq), battle, recorder, seed: rec.seed, contentRefs: rec.contentRefs });
        inst.offered = offer(rec, result);
      })
      .catch((err) => { if (rec.currentInstanceId === instanceId && !rec.delivered) { rec.delivered = true; rec.reject(err); } });
    return inst;
  }

  /** 唯一入口。 */
  function enterBattle(invocation, host = {}) {
    const inv = normalizeInvocation(invocation);
    const existing = records.get(inv.invocation_id);
    if (existing) {
      if (!sameInvocation(existing.invocation, inv)) { const e = new Error('INVOCATION_ID_CONFLICT: ' + inv.invocation_id); e.code = 'INVOCATION_ID_CONFLICT'; throw e; }
      return existing.promise;
    }
    if (inv.engine !== 'atb-grid/1') { const e = new Error('ENGINE_NOT_IN_SANDBOX: ' + inv.engine); e.code = 'ENGINE_NOT_IN_SANDBOX'; throw e; }
    const enc = encounterById(content, inv.encounter_id);
    if (!enc) { const e = new Error('ENCOUNTER_NOT_FOUND: ' + inv.encounter_id); e.code = 'ENCOUNTER_NOT_FOUND'; throw e; }
    const clock = host.clock ?? base.clock ?? (() => Date.now());
    const seed = inv.seed ?? host.rngSeed ?? (clock() >>> 0);
    const rec = {
      invocation: inv, host, seed, instances: [], delivered: false, result: null, currentInstanceId: null,
      maxTicks: enc.runtime.end_rules?.max_ticks ?? 6000,
      contentRefs: { encounter_hash: hashOf(enc.runtime), profile_hashes: {}, loadout_refs: [] },
    };
    rec.promise = new Promise((res, rej) => { rec.resolve = res; rec.reject = rej; });
    records.set(inv.invocation_id, rec);
    startInstance(rec);
    return rec.promise;
  }

  /** 玩家按重來：同一個 invocation_id 開新實例；舊實例之後送來的結果會被擋掉。 */
  function restart(invocationId) {
    const rec = records.get(invocationId);
    if (!rec) { const e = new Error('UNKNOWN_INVOCATION: ' + invocationId); e.code = 'UNKNOWN_INVOCATION'; throw e; }
    if (rec.delivered) { const e = new Error('ALREADY_DELIVERED: ' + invocationId); e.code = 'ALREADY_DELIVERED'; throw e; }
    return startInstance(rec).instanceId;
  }

  return {
    enterBattle, restart, audit,
    instancesOf: (id) => records.get(id)?.instances ?? [],
    currentInstanceOf: (id) => records.get(id)?.currentInstanceId ?? null,
    /** 測試用：把某個實例已組好的結果再送一次（模擬重複送達）。 */
    _redeliver: (id, result) => offer(records.get(id), result),
  };
}

const defaultHost = createEncounterHost();
/** 預設實例的入口（之後節點圖 onBattle 與自由走動都只呼叫這個）。 */
export const enterBattle = (invocation, host) => defaultHost.enterBattle(invocation, host);
