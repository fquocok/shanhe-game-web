// core/rules-shanhe.js — 正式規則層 rules-js（Stage B，2026-12-12；D1：JS 原生＋Python 對照向量）。
// 純函式：不 import 空間層或時間層、不碰 DOM。數值來源：data/shanhe-runtime.gen.js（tools/export_atb_data.py 匯出）。
//
// 單下傷害（與 Python BattleEngine._resolve_attack 一致，見 tests/atb/test_stageB.mjs 的對照向量）：
//   raw   = ATK × 武學係數
//   減傷  = min(DEF / (DEF + K), 上限)          K、上限由匯出檔帶來（battle_core/config.py）
//   傷害  = round_half_up(raw × (1 − 減傷))
// 刻意的設計差異（文件化；對照向量只比基礎命中）：
//   1. 閃避：Python 是敏捷機率閃避；ATB 改成「空間閃身」（落地時不在紅區就沒打到），所以這裡不擲閃避。
//   2. 招架：Python 是機率招架（×0.5）；ATB 改成確定的「護架」（guard>0 時 ×0.55，掌類透勁無視、刀類削架）。
//   3. 一招打多格：Python 主招多為單體；ATB 依形狀打到格內每個人，每人各自算一次單下傷害。
//   4. 標記（×1.3）、貼身連擊（×1.4）是 ATB 專屬的空間效果。
//   5. 回氣：與 Python 一致為 0（只扣不回）；氣不夠時只剩 0 耗氣的「順手一擊」。
//   6. 慢一拍 → 「遲滯」：Python 是速度 −20%、2 個自身回合；ATB 換算成集氣延後 round(0.2×2×100/速度) tick。
//   7. 打斷：只看招式的 interrupts 旗標（Yuki 2026-12-12），不看傷害；阿禾喊招不直接打斷。
//   8. 繞：rao 系招式「出招命中至少一人 +1 層」（Yuki 2026-12-12），空揮不加；三繞滿層收尾消耗並掛遲滯。
import { SHANHE_RUNTIME } from '../data/shanhe-runtime.gen.js';

export const FORMULA = SHANHE_RUNTIME.formula;
export const MARTIALS = SHANHE_RUNTIME.martials;
export const roundHalfUp = (x) => Math.floor(x + 0.5);

/** 防禦減傷（與 PlaceholderDiminishingDefenseCurve 相同）。 */
export function defenseReduction(def) {
  const d = Math.max(0, def);
  if (d === 0) return 0;
  return Math.min(d / (d + FORMULA.defense_curve_k), FORMULA.defense_reduction_max);
}
/** 純粹的單下傷害（不含 ATB 空間修正）：對照向量就是比這個。 */
export function baseHitDamage(atk, def, coef) {
  return roundHalfUp(atk * coef * (1 - defenseReduction(def)));
}
/** 遲滯換算：Python 慢一拍（速度 −20%、N 個自身回合）→ ATB 延後的 tick 數。 */
export function slowDelayTicks(speed) {
  const pct = Math.abs(FORMULA.slow_speed_percent);
  return Math.max(1, Math.round((pct * FORMULA.slow_duration_turns * 100) / Math.max(1, speed)));
}

export const shanheRules = {
  id: 'shanhe-v1',
  qiPerTurn: 0,
  /** 載入時把有 martial_ref 的招式換成正式係數與耗氣（沒有的維持原型數值，Stage C/D 再定）。 */
  prepareSkill(skill) {
    const m = skill.martial_ref ? MARTIALS[skill.martial_ref] : null;
    if (!m) return { ...skill, coef: skill.coef ?? skill.power };
    return { ...skill, coef: m.runtime.coef, cost: m.runtime.qi_cost, martial: m.runtime };
  },
  hit({ att, target, skill, combo = false, now, finisher = false }) {
    const r = { pierce: false, shred: false, markBonus: false, dmg: 0, slow: false };
    let dmg = baseHitDamage(att.atk, target.def ?? 0, skill.coef ?? skill.power);
    let mult = 1;
    if (target.guard > 0) {
      if (skill.pierceGuard) r.pierce = true;
      else mult *= 0.55;
      if (skill.shred) r.shred = true;
    }
    if (target.markedUntil > now) { mult *= 1.3; r.markBonus = true; }
    if (combo) mult *= 1.4;
    if (mult !== 1) dmg = roundHalfUp(dmg * mult);
    const m = skill.martial;
    if (m) {
      if (m.slow_on_hit || (m.slow_on_finisher && finisher)) r.slow = true;
      if (m.finisher_on_slowed && target.slowedUntil > now) {
        r.finisherExtra = baseHitDamage(att.atk, target.def ?? 0, m.finisher_coef);
        dmg += r.finisherExtra;
      }
    }
    r.dmg = Math.max(1, dmg);
    return r;
  },
  describe(target, dmg) {
    const r = dmg / target.hpMax;
    return r < 0.12 ? '輕傷' : r < 0.3 ? '掛彩' : '重創';
  },
  canInterrupt(skill) { return !!skill.interrupts; },
  judge({ enemyMartial, partyMartial, leadAlive }) {
    if (!enemyMartial) return { result: 'win', reason: 'ALL_ENEMY_DOWN' };
    if (!partyMartial) return { result: 'lose', reason: 'PARTY_DOWN' };
    if (!leadAlive) return { result: 'lose', reason: 'LEAD_DOWN' };
    return null;
  },
};
