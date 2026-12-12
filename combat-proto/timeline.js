// timeline.js — 純時間層：整數 tick、集氣條、排程事件。不認識格子與座標。
// 事件：TURN（集氣滿，可行動）、RELEASE（蓄力招式到點落地）、REACTION（插隊反應，不算正式回合）。
export const EV = { TURN: 'TURN', RELEASE: 'RELEASE', REACTION: 'REACTION' };

export function createTimeline({ units, threshold = 100, reactionBudget = 2, reactionRegen = 150 }) {
  let clock = 0;
  let paused = false;
  let seq = 0;
  let queue = []; // {id,tick,kind,actor,payload,seq}
  const U = new Map();
  for (const u of units) {
    U.set(u.id, {
      id: u.id, speed: u.speed, gauge: u.gauge ?? 0, ready: false, overshoot: 0, alive: true,
      charging: null, formalTurns: 0, cooldowns: {},
      reactions: u.reactionBudget ?? reactionBudget, reactionMax: u.reactionBudget ?? reactionBudget,
      regenAt: 0,
    });
  }
  const get = (id) => {
    const u = U.get(id);
    if (!u) throw new Error(`unknown unit ${id}`);
    return u;
  };

  function tick() {
    if (paused) return [];
    clock += 1;
    const events = [];
    // 1) 到點的 RELEASE（依 tick、排程序）
    const due = queue.filter((e) => e.kind === EV.RELEASE && e.tick <= clock).sort((a, b) => a.tick - b.tick || a.seq - b.seq);
    for (const e of due) {
      queue = queue.filter((q) => q.id !== e.id);
      const u = U.get(e.actor);
      if (u) { u.charging = null; u.gauge = 0; u.ready = false; }
      events.push({ kind: EV.RELEASE, tick: clock, id: e.id, actor: e.actor, payload: e.payload });
    }
    // 2) 集氣（準備好、蓄力中、已陣亡的人不累積），反應次數回復
    const nowReady = [];
    for (const u of U.values()) {
      if (!u.alive) continue;
      if (u.reactions < u.reactionMax && clock >= u.regenAt) {
        u.reactions += 1;
        u.regenAt = clock + reactionRegen;
      }
      if (u.ready || u.charging !== null) continue;
      u.gauge += u.speed;
      if (u.gauge >= threshold) {
        u.overshoot = u.gauge - threshold;
        u.gauge = threshold;
        u.ready = true;
        // 回合開始：自己的冷卻 −1（只有自己的正式回合會減；REACTION 不碰；被拖慢重滿的那次不重複減）
        if (u.skipCd) u.skipCd = false;
        else for (const k of Object.keys(u.cooldowns)) if (u.cooldowns[k] > 0) u.cooldowns[k] -= 1;
        nowReady.push(u);
      }
    }
    // 同刻同時滿：超出量大者先，再看速度，最後 id（全確定性）
    nowReady.sort((a, b) => b.overshoot - a.overshoot || b.speed - a.speed || (a.id < b.id ? -1 : 1));
    for (const u of nowReady) events.push({ kind: EV.TURN, tick: clock, actor: u.id });
    return events;
  }

  /** 正式回合：集氣歸零、回合數 +1。只有 TURN 走這裡。 */
  function takeTurn(id) {
    const u = get(id);
    if (!u.ready) throw new Error(`${id} is not ready`);
    u.ready = false;
    u.gauge = 0;
    u.formalTurns += 1;
    return { formalTurn: u.formalTurns };
  }

  /** 宣告蓄力：排一個 RELEASE 在 clock + windup。蓄力期間不累積集氣。 */
  function declare(id, { windup, payload = {} }) {
    const u = get(id);
    if (u.charging !== null) throw new Error(`${id} already charging`);
    const ev = { id: ++seq, tick: clock + windup, kind: EV.RELEASE, actor: id, payload: { ...payload, startTick: clock }, seq };
    queue.push(ev);
    u.charging = ev.id;
    u.gauge = 0;
    return ev.id;
  }

  /** 取消排程中的 RELEASE（被打斷或失效）。成功回 true。 */
  function cancelRelease(eventId) {
    const e = queue.find((q) => q.id === eventId);
    if (!e) return false;
    queue = queue.filter((q) => q.id !== eventId);
    const u = U.get(e.actor);
    if (u && u.charging === eventId) { u.charging = null; u.gauge = 0; }
    return true;
  }

  /** 插隊反應：花一次反應次數，立刻發生；不動集氣、不算正式回合、不減冷卻、不回氣。 */
  function reaction(id, payload = {}) {
    const u = get(id);
    if (!u.alive || u.reactions <= 0) return null;
    if (u.reactions === u.reactionMax) u.regenAt = clock + reactionRegen;
    u.reactions -= 1;
    return { kind: EV.REACTION, tick: clock, actor: id, payload };
  }

  /** 慢一拍：集氣往回退 ticks 個刻度的量（已滿的人退回未滿）。回退回的量。 */
  function delay(id, ticks) {
    const u = get(id);
    if (!u.alive || ticks <= 0) return 0;
    const amt = u.speed * ticks;
    if (u.ready) { u.ready = false; u.gauge = threshold - amt; u.skipCd = true; }
    else u.gauge -= amt;
    return amt;
  }

  /** 補一次反應次數（不超過上限）。 */
  function grantReaction(id, n = 1) {
    const u = get(id);
    const before = u.reactions;
    u.reactions = Math.min(u.reactionMax, u.reactions + n);
    return u.reactions - before;
  }

  function remove(id) {
    const u = get(id);
    u.alive = false;
    u.ready = false;
    for (const e of queue.filter((q) => q.actor === id)) cancelRelease(e.id);
    u.charging = null;
  }

  const setCooldown = (id, skill, turns) => { get(id).cooldowns[skill] = turns; };
  const cooldownOf = (id, skill) => get(id).cooldowns[skill] ?? 0;

  /** 預估順序：給時間軸條用。eta 單位 tick。 */
  function upcoming() {
    const list = [];
    for (const u of U.values()) {
      if (!u.alive) continue;
      if (u.charging !== null) continue;
      list.push({ kind: EV.TURN, actor: u.id, eta: u.ready ? 0 : Math.ceil((threshold - u.gauge) / u.speed) });
    }
    for (const e of queue) list.push({ kind: EV.RELEASE, id: e.id, actor: e.actor, eta: Math.max(0, e.tick - clock), payload: e.payload });
    return list.sort((a, b) => a.eta - b.eta || (a.kind === EV.RELEASE ? -1 : 1));
  }

  return {
    tick, takeTurn, declare, cancelRelease, reaction, delay, grantReaction, remove, setCooldown, cooldownOf, upcoming,
    setPaused: (p) => { paused = !!p; },
    isPaused: () => paused,
    get clock() { return clock; },
    unit: get,
    units: () => [...U.values()],
    queueLength: () => queue.length,
    threshold,
  };
}
