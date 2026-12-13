// core/ai.js — 自動戰鬥決策（隊友、敵人、自動的褚六、阿禾的躲位）。
// 策略可換：createBattle({ policy: 'baseline' })。Stage D 的蒙地卡羅會再加 weak／strong。
// 這裡不 import 空間層或時間層：所需的查詢一律由 orchestrator 透過 ctx 提供，
// 所以「只有 orchestrator 同時接觸空間與時間」的規則仍成立。
//
// ctx: { rng, now(), chargingOf(id), pendingOf(eventId), skill(id), foesOf(u), martialOf(team),
//        dangerOf(team): Map<cellKey,…>, reachOf(u, withBlocks), keyOf, cheb, manhattan, inReach,
//        canUse(u, skillId), cellsFor(skill, origin, aim), at(cells, pos), posOf(u), rules }

const DIRS = [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 }];

/** 原型的基準策略（與拆分前逐位元相同；rng 呼叫順序不能動）。 */
export const baselinePolicy = {
  id: 'baseline',
  plan(ctx, u) {
    const foes = ctx.foesOf(u);
    const danger = new Set([...ctx.dangerOf(u.team).keys()]);
    const reach = ctx.reachOf(u, true);
    const now = ctx.now();
    let best = null;
    for (const tile of reach) {
      const tDanger = danger.has(ctx.keyOf(tile)) ? 1 : 0;
      for (const sid of u.skills) {
        if (!ctx.canUse(u, sid)) continue;
        const sk = ctx.skill(sid);
        let aims;
        if (sk.shape.type === 'single') aims = foes.map(ctx.posOf);
        else if (sk.aim === 'self') aims = [null];
        else if (sk.ranged) aims = foes.filter((f) => ctx.inReach(tile, f, sk.ranged.min, sk.ranged.max)).map(ctx.posOf);
        else aims = [...DIRS, ...foes.filter((f) => ctx.cheb(tile, f) <= 4).map(ctx.posOf)];
        for (const aim of aims) {
          const cells = ctx.cellsFor(sk, tile, aim);
          if (!cells.length) continue;
          const hitFoes = foes.filter((o) => ctx.at(cells, o));
          if (!hitFoes.length) continue;
          let bonus = 0;
          for (const f of hitFoes) {
            const ch = ctx.chargingOf(f.id);
            if (ch !== null) { const p = ctx.pendingOf(ch); if (p && ctx.rules.canInterrupt(sk, ctx.skill(p.skillId), p.called) && now < p.castTick) bonus += 8; }
            if (f.markedUntil > now) bonus += 3;
            if (f.guard > 0 && (sk.shred || sk.pierceGuard)) bonus += 2;
          }
          const score = hitFoes.length * 10 + sk.power * 2 + (sk.pref ?? 0) + bonus - tDanger * 18 - tile.cost * 0.1 - (sk.windup ?? 0) * 0.06 + ctx.rng() * 0.5;
          if (!best || score > best.score) best = { score, moveTo: tile, skillId: sid, aim };
        }
      }
    }
    if (best) return best;
    // 打不到任何人：離開危險區，否則貼近最近的敵人
    let move = null;
    for (const tile of reach) {
      const d = Math.min(...foes.map((f) => ctx.manhattan(tile, f)));
      const score = -d - (danger.has(ctx.keyOf(tile)) ? 20 : 0) - tile.cost * 0.05 + ctx.rng() * 0.3;
      if (!move || score > move.score) move = { score, moveTo: tile, skillId: null, aim: null };
    }
    return move ?? { moveTo: null, skillId: null };
  },
  /** 阿禾：離開危險區，待在隊友身後兩格內，盡量離敵人遠。回傳要去的格子（或 null＝不動）。 */
  aheTile(ctx, a) {
    const danger = ctx.dangerOf(a.team);
    const foes = ctx.foesOf(a);
    const allies = ctx.martialOf('P');
    const reach = ctx.reachOf(a, false);
    let best = null;
    for (const t of reach) {
      const dF = Math.min(...foes.map((f) => ctx.manhattan(t, f)), 9);
      const dA = Math.min(...allies.map((m) => ctx.manhattan(t, m)), 9);
      const score = -(danger.has(ctx.keyOf(t)) ? 50 : 0) + Math.min(dF, 5) * 1.2 - Math.max(0, dA - 2) * 1.5 - t.cost * 0.15 + ctx.rng() * 0.2;
      if (!best || score > best.score) best = { score, t };
    }
    return best ? best.t : null;
  },
};

export const POLICIES = { baseline: baselinePolicy };
export function getPolicy(p) {
  if (p && typeof p === 'object' && typeof p.plan === 'function') return p;
  const found = POLICIES[p ?? 'baseline'];
  if (!found) throw new Error('UNKNOWN_POLICY: ' + p);
  return found;
}
