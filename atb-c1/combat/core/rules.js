// core/rules.js — RulesAdapter：解析一次命中（傷害、破架、透勁、標記加成）與勝負判定。
// Stage A 先放原型的「假傷害」，行為與拆分前逐位元相同；正式規則（Stage B 以後）換掉這個物件即可。
// 純函式：不 import 空間層或時間層，也不碰 DOM。

export const fakeRules = {
  id: 'fake-v0',
  qiPerTurn: 10, // 原型手感：正式回合回 10 氣（正式規則 shanhe-v1 為 0，與 Python 一致）
  /** 一次命中。注意：rng() 只呼叫一次且在最前面（種子化重播依賴這個順序）。 */
  hit({ att, target, skill, combo = false, now, rng }) {
    let mult = 0.9 + 0.2 * rng();
    const r = { pierce: false, shred: false, markBonus: false, dmg: 0 };
    if (target.guard > 0) {
      if (skill.pierceGuard) r.pierce = true;
      else mult *= 0.55;
      if (skill.shred) r.shred = true;
    }
    if (target.markedUntil > now) { mult *= 1.3; r.markBonus = true; }
    if (combo) mult *= 1.4;
    r.dmg = Math.max(1, Math.round(att.atk * skill.power * mult));
    return r;
  },
  /** 給戰報的力道字（不出數字）。 */
  describe(target, dmg) {
    const r = dmg / target.hpMax;
    return r < 0.12 ? '輕傷' : r < 0.3 ? '掛彩' : '重創';
  },
  /** 這一擊能不能打斷對方的蓄力。 */
  // Yuki 2026-12-12：只看招式明確的 interrupts 旗標；不看傷害，阿禾喊招也不直接打斷。
  canInterrupt(skill) { return !!skill.interrupts; },
  /** 勝負：只看會武功的人；阿禾不會讓這一仗輸掉。回傳 { result, reason } 或 null。 */
  judge({ enemyMartial, partyMartial, leadAlive }) {
    if (!enemyMartial) return { result: 'win', reason: 'ALL_ENEMY_DOWN' };
    if (!partyMartial) return { result: 'lose', reason: 'PARTY_DOWN' };
    if (!leadAlive) return { result: 'lose', reason: 'LEAD_DOWN' };
    return null;
  },
};
