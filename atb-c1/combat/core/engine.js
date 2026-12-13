// orchestrator.js — 唯一同時看得到空間與時間的地方。
// 規則：時間層只給「誰、何時」，空間層只給「哪些格」；這裡把兩邊接起來，
// 並以「假傷害」代替正式引擎（P3 才接 settle_action）。
// P2：七種兵器形狀與蓄力、輕功身法層（直線竄／折角／原地閃一步）、全場自動閃身、
//     褚六自動戰鬥、阿禾（不出手；躲、看、算＋喊招；被掃到只記帳）。
import * as S from './spatial.js';
import { createTimeline, EV } from './timeline.js';

// Stage A（2026-12-12）：資料搬到 data/（三層 player／runtime／後台層＋載入驗證），
// AI 搬到 core/ai.js（策略可換），命中與勝負搬到 core/rules.js（RulesAdapter）。
// 這個檔仍是對外的門面：export 的名字與行為和拆分前完全相同（app.js、測試不用改）。
import { CHARGE, LEDGER, LEDGER_OVERFLOW, DISTRACT_TICKS, ENCOUNTER_DEFS } from '../data/content.js';
import { loadContent, legacySkills, legacyRoster } from '../data/loader.js';
import { getPolicy } from './ai.js';
import { fakeRules } from './rules.js';
import { shanheRules, slowDelayTicks } from './rules-shanhe.js';
// Stage C1：隊伍快照（4–5 人含阿禾）＋每人一個鎖定天賦（9 掛點）。兩者都是純規則層，不碰空間／時間層；
// tick 由這裡傳入（引擎是唯一同時看得到兩層的地方）。
import { buildPartySnapshot, FULL_PARTY_LIMITS } from './party.js';
import { createTalentBus, talentPlayerView, actionAccounting } from './talents.js';
export const RULES = Object.freeze({ 'fake-v0': fakeRules, 'shanhe-v1': shanheRules });
export { BATTLE_EVENT_TYPES, BATTLE_EVENT_VERSION } from './events.js';

export { CHARGE, LEDGER, DISTRACT_TICKS };
export const DEFAULT_CONTENT = loadContent();
export const DEFAULT_ENCOUNTER_ID = ENCOUNTER_DEFS[0].encounter_id;
export const SKILLS = legacySkills(DEFAULT_CONTENT);
export const ROSTER = legacyRoster(DEFAULT_CONTENT);
const SKILLS_DEFAULT = SKILLS;
const ROSTER_DEFAULT = ROSTER;
const ledgerLine = (n) => LEDGER[n - 1] ?? LEDGER_OVERFLOW;

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export { mulberry32 };

/**
 * 建立一場戰鬥。opts：seed、roster、autoPause、autoLead、autoCall（同原型），
 * 另加 content（loadContent 的結果）、encounterId、policy（'baseline' 或策略物件）、rules（RulesAdapter）。
 */
export function createBattle(opts = {}) {
  const rng = mulberry32(opts.seed ?? 20261211);
  const content = opts.content ? loadContent(opts.content) : DEFAULT_CONTENT;
  const SKILLS_BASE = opts.content ? legacySkills(content) : SKILLS_DEFAULT;
  const ROSTER = opts.content ? legacyRoster(content) : ROSTER_DEFAULT;
  const enc = content.encounters.find((e) => e.encounter_id === (opts.encounterId ?? DEFAULT_ENCOUNTER_ID)) ?? content.encounters[0];
  const START = enc.runtime.start;
  const ids = opts.roster ?? [...enc.runtime.party, ...enc.runtime.enemies];
  const policy = getPolicy(opts.policy);
  // 規則層：opts.rules ＞ 遭遇資料的 runtime.rules ＞ 原型假傷害
  const rules = opts.rules ?? RULES[enc.runtime.rules] ?? fakeRules;
  const SKILLS = rules.prepareSkill ? Object.fromEntries(Object.entries(SKILLS_BASE).map(([k, v]) => [k, rules.prepareSkill(v)])) : SKILLS_BASE;
  const allowWithdraw = !!enc.runtime.end_rules?.allow_withdraw;
  const grid = S.makeGrid(enc.runtime.board.cols, enc.runtime.board.rows);
  const units = new Map();
  const listeners = [];
  const pending = new Map(); // eventId -> 已鎖定的蓄力招式
  const zones = []; // 封路：{cells, team, until}
  const aiDelay = new Map();
  const cfg = { autoPause: opts.autoPause ?? true, autoLead: !!opts.autoLead, autoCall: opts.autoCall ?? null };
  let over = null;
  let overReason = null;
  let pausedBy = null;

  for (const id of ids) {
    const r = ROSTER[id];
    const [x, y] = START[id];
    const u = { ...r, x, y, hpMax: r.hp, qiMax: r.qi, alive: true, moved: false, face: { dx: r.team === 'P' ? 1 : -1, dy: 0 }, skills: [...r.skills], guard: r.guard ?? 0, markedUntil: -1, slowedUntil: -1, rao: 0 };
    if (r.civ) { u.calls = 1; u.muted = false; u.ledger = 0; }
    units.set(id, u);
    S.place(grid, id, x, y);
  }
  const timeline = createTimeline({ units: [...units.values()].map((u) => ({ id: u.id, speed: u.speed, reactionBudget: u.reactionBudget })) });

  // ---------- Stage C1：隊伍快照與天賦匯流排（只有遭遇資料開了 party_snapshot／talents 才啟用；舊遭遇逐位元不變）----------
  const partyIds = ids.filter((id) => units.get(id).team === 'P');
  const party = enc.runtime.party_snapshot
    ? buildPartySnapshot({ fielded: partyIds, units: content.units, limits: enc.runtime.party_limits ?? FULL_PARTY_LIMITS })
    : null;
  const talentDefs = new Map((content.talents ?? []).map((t) => [t.talent_id, t]));
  const talentAssign = {};
  if (enc.runtime.talents) for (const id of partyIds) if (content.talent_assign?.[id]) talentAssign[id] = content.talent_assign[id];
  const talentBus = enc.runtime.talents && Object.keys(talentAssign).length
    ? createTalentBus({ talents: content.talents, assign: talentAssign, units: content.units, fielded: Object.keys(talentAssign) })
    : null;
  if (talentBus) for (const id of Object.keys(talentAssign)) { // 開戰：輕功修正只透過 onBattleStart 的 qinggong_mod
    const tu = timeline.unit(id);
    const q = talentBus.qinggongFor(id, { dodge_charges: tu.reactionMax, regen_ticks: null });
    if (q.dodge_charges !== tu.reactionMax) { tu.reactionMax = q.dodge_charges; tu.reactions = q.dodge_charges; }
  }
  let battleStarted = false;
  const talentLog = [];

  const emit = (e) => listeners.forEach((f) => f(e));
  const log = (text, cls = '') => emit({ type: 'log', text, cls, tick: timeline.clock });
  const alive = (team) => [...units.values()].filter((u) => u.alive && (!team || u.team === team));
  const martial = (team) => alive(team).filter((u) => !u.civ);
  const foesOf = (u) => martial(u.team === 'P' ? 'E' : 'P'); // 阿禾不算對手：不被瞄準、沒有控制領域
  const posOf = (u) => ({ x: u.x, y: u.y });
  const lead = () => [...units.values()].find((u) => u.lead);
  const ahe = () => [...units.values()].find((u) => u.civ) ?? null;
  const autoCallOn = () => (cfg.autoCall ?? cfg.autoLead);
  const at = (cells, o) => cells.some((c) => c.x === o.x && c.y === o.y);

  // ---------- Stage C1：天賦觸發與效果 ----------
  // 不變式（core/talents.js）：同 tick 同人同掛點最多一次；連鎖只在同一 tick；閃身是反應，不給回合／回氣／冷卻。
  const calm = (u) => (u.calmUntil ?? -1) > timeline.clock;      // 心定：不會因回頭護阿禾而慢一拍
  const braced = (u) => (u.braceUntil ?? -1) > timeline.clock;   // 站樁：不被推離原位
  function applyTalent(eff) {
    const u = units.get(eff.unitId);
    const p = eff.effect.params ?? {};
    const now = timeline.clock;
    let target = u;
    switch (eff.effect.type) {
      case 'insight': { // 對得上：離阿禾最近的會武隊友多一次閃身（不超過上限）＋短暫心定；阿禾自己不出手
        let near = null;
        for (const m of martial(u.team)) { const d = S.manhattan(m, u); if (!near || d < near.d || (d === near.d && m.id < near.u.id)) near = { u: m, d }; }
        if (!near) return null;
        target = near.u;
        timeline.grantReaction(target.id, p.reaction_add ?? 1);
        target.calmUntil = Math.max(target.calmUntil ?? -1, now + (p.calm_ticks ?? 0));
        break;
      }
      case 'steady': // 霧裡認燈：下一招蓄力略快＋短暫心定
        u.hasteNext = Math.max(u.hasteNext ?? 0, p.windup_cut ?? 0);
        u.calmUntil = Math.max(u.calmUntil ?? -1, now + (p.calm_ticks ?? 0));
        break;
      case 'brace': u.braceUntil = Math.max(u.braceUntil ?? -1, now + (p.ticks ?? 0)); break; // 壓船底
      case 'haste_next': u.hasteNext = Math.max(u.hasteNext ?? 0, p.windup_cut ?? 0); break;  // 搶先半步：只改下一次蓄力長度
      case 'breath': if (u.alive && u.qiMax > 0) u.qi = Math.min(u.qiMax, u.qi + (p.qi_add ?? 0)); break; // 順著紋來
      default: break;
    }
    return target;
  }
  function fireTalent(hook, unitId, ctx = {}) {
    if (!talentBus || over) return [];
    const u = units.get(unitId);
    if (!u || (!u.alive && hook !== 'onAllyDown')) return [];
    const effs = talentBus.fire(hook, { tick: timeline.clock, unitId, ctx });
    for (const eff of effs) {
      const target = applyTalent(eff);
      const t = talentDefs.get(eff.talent_id);
      const rec = { tick: eff.tick, hook, id: unitId, talentId: eff.talent_id, name: t.player.name, trigger_icon: talentPlayerView(t).player.trigger_icon, target: target ? target.id : null };
      talentLog.push(rec);
      emit({ type: 'talent', ...rec });
      log(`${u.name}・〔${t.player.name}〕${target && target !== u ? '（' + target.name + '）' : ''}`, 'talent');
    }
    return effs;
  }

  // ---------- 小工具 ----------
  function dangerFor(team) { // 對 team 而言的危險格（來自對方的蓄力）
    const m = new Map();
    for (const p of pending.values()) {
      if (units.get(p.actor).team === team) continue;
      for (const c of p.cells) {
        const k = S.keyOf(c);
        const prev = m.get(k);
        const progress = (timeline.clock - p.startTick) / (p.releaseTick - p.startTick);
        if (!prev || prev.progress < progress) m.set(k, { eventId: p.id, progress, called: p.called });
      }
    }
    return m;
  }
  function blockedFor(team) { // 對 team 而言被封住的路（來自對方的槍尖）
    const s = new Set();
    for (const z of zones) if (z.team !== team && z.until > timeline.clock) for (const c of z.cells) s.add(S.keyOf(c));
    return s;
  }
  const threatsOn = (u) => [...pending.values()].filter((p) => units.get(p.actor).team !== u.team && at(p.cells, u));
  const isThreatened = (id) => { const u = units.get(id); return !!u && u.alive && threatsOn(u).length > 0; };

  function cellsFor(skill, origin, aim) {
    const sh = skill.shape;
    if (sh.type === 'single') {
      if (!aim || (aim.x === origin.x && aim.y === origin.y) || S.cheb(origin, aim) > (skill.reach ?? 1)) return [];
      return S.shape_cells(origin, aim, sh);
    }
    if (skill.ranged) {
      if (!aim || 'dx' in aim || !S.in_reach(origin, aim, skill.ranged.min, skill.ranged.max)) return [];
      return S.shape_cells(origin, aim, sh);
    }
    if (skill.aim === 'self' || !aim) return S.shape_cells(origin, { dx: 1, dy: 0 }, sh);
    if (sh.type === 'crook' && !('dx' in aim)) return S.shape_cells(origin, aim, { ...sh, crook: S.crook_side(origin, aim) });
    return S.shape_cells(origin, aim, sh);
  }
  const canUse = (u, skillId) => {
    const sk = SKILLS[skillId];
    return u.qi >= sk.cost && timeline.cooldownOf(u.id, skillId) <= 0 && !timeline.unit(u.id).charging;
  };

  // ---------- 移動 ----------
  function logicalMove(u, path, kind = 'walk') {
    const to = path[path.length - 1];
    if (to.x === u.x && to.y === u.y) return;
    const prev = path[path.length - 2] ?? posOf(u);
    S.moveUnit(grid, u.id, to.x, to.y);
    u.x = to.x; u.y = to.y;
    if (prev.x !== to.x || prev.y !== to.y) u.face = S.facing_of(prev, to);
    emit({ type: 'move', id: u.id, path, kind });
  }
  const moveOpts = (u) => ({ blocked: blockedFor(u.team) });
  const moveOptions = (id) => {
    const u = units.get(id);
    if (!u || u.moved) return [];
    return S.move_range(grid, posOf(u), u.move, foesOf(u).map(posOf), moveOpts(u)).filter((c) => c.cost > 0);
  };
  function dodgeOptions(id) {
    const u = units.get(id);
    if (!u || !u.alive || u.civ || !u.qinggong) return [];
    const bad = new Set();
    for (const p of pending.values()) if (units.get(p.actor).team !== u.team) for (const c of p.cells) bad.add(S.keyOf(c));
    const blk = blockedFor(u.team);
    const foes = foesOf(u).map(posOf);
    return S.qinggong_options(grid, posOf(u), u.qinggong)
      .filter((c) => !bad.has(S.keyOf(c)) && !blk.has(S.keyOf(c)))
      .map((c) => ({ ...c, cost: S.manhattan(c, u), d: Math.min(...foes.map((f) => S.manhattan(c, f)), 99) }))
      .sort((a, b) => a.cost - b.cost || a.d - b.d || a.y - b.y || a.x - b.x);
  }

  // ---------- 閃身（插隊 REACTION；依門派身法） ----------
  function doDodge(u, opt) {
    const before = threatsOn(u);
    const ev = timeline.reaction(u.id, { to: { x: opt.x, y: opt.y } });
    if (!ev) return false;
    const from = posOf(u);
    const path = opt.path ?? [from, { x: opt.x, y: opt.y }];
    logicalMove(u, path, 'dodge');
    for (const p of before) if (!at(p.cells, u)) p.dodged.add(u.id);
    const free = before.some((p) => p.called) && u.team === 'P';
    if (free) timeline.grantReaction(u.id, 1); // 阿禾喊過招：這次閃身不花次數
    const styleName = S.QINGGONG[u.qinggong].name;
    emit({ type: 'reaction', id: u.id, from, to: { x: opt.x, y: opt.y }, path, style: u.qinggong, styleName, free });
    log(`${u.name} 閃身・${styleName}！${free ? '（阿禾喊過，省了一口氣）' : ''}`, 'react');
    fireTalent('onReaction', u.id, { action: actionAccounting('dodge').kind });
    if (pausedBy === 'auto' && !martial('P').some((x) => isThreatened(x.id) && x.lead)) setPaused(false);
    return true;
  }
  function playerDodge(to) {
    const u = lead();
    if (!u || !u.alive || over) return false;
    const o = dodgeOptions(u.id).find((c) => c.x === to.x && c.y === to.y);
    if (!o) return false;
    return doDodge(u, o);
  }

  // ---------- 阿禾：喊招 ----------
  function callTargets(needAllies) {
    return [...pending.values()]
      .filter((p) => units.get(p.actor).team === 'E' && !p.called)
      .map((p) => ({ p, n: martial('P').filter((a) => at(p.cells, a)).length }))
      .filter((x) => !needAllies || x.n > 0)
      .sort((a, b) => b.n - a.n || a.p.releaseTick - b.p.releaseTick)
      .map((x) => x.p);
  }
  const calloutReady = () => { const a = ahe(); return !!a && !over && a.calls > 0 && !a.muted && callTargets(false).length > 0; };
  function callout(p) {
    const a = ahe();
    a.calls -= 1;
    p.called = true;
    const buffed = martial('P').filter((x) => at(p.cells, x));
    for (const x of buffed) timeline.grantReaction(x.id, 1);
    const t = units.get(p.actor);
    emit({ type: 'callout', id: a.id, eventId: p.id, actor: p.actor, allies: buffed.map((x) => x.id) });
    log(`阿禾喊招：「${t.name}要出〈${SKILLS[p.skillId].name}〉了，閃！」`, 'warn');
    fireTalent('onCallout', a.id, { eventId: p.id });
    return true;
  }
  function playerCallout() {
    if (!calloutReady()) return false;
    return callout(callTargets(false)[0]);
  }
  function aheCaught(a, p) {
    const from = posOf(a);
    const dir = S.facing_of(p.origin, from.x === p.origin.x && from.y === p.origin.y ? p.facing : from);
    const to = S.knock_cell(grid, from, dir, 1);
    let blown = null;
    if (to.x !== from.x || to.y !== from.y) {
      S.moveUnit(grid, a.id, to.x, to.y); a.x = to.x; a.y = to.y; blown = to;
    }
    a.ledger += 1;
    a.calls = 0;
    a.muted = true; // 這一輪喊不出來，到她下一輪才回來
    const line = ledgerLine(a.ledger);
    let near = null;
    for (const m of martial('P')) {
      const dd = S.manhattan(m, a);
      if (!near || dd < near.d) near = { u: m, d: dd };
    }
    emit({ type: 'aheHit', id: a.id, from, to: blown, crouch: !blown, line, distracted: near ? near.u.id : null });
    log(`阿禾${blown ? '被氣勁吹退一格' : '踉蹌一下，蹲低護住懷裡的東西'}。心裡記一筆：「${line}」`, 'react');
    if (near && calm(near.u)) { log(`${near.u.name} 心裡有數，沒被帶偏。`); near = null; }
    if (near) {
      timeline.delay(near.u.id, DISTRACT_TICKS);
      emit({ type: 'distracted', id: near.u.id });
      log(`${near.u.name} 回頭護了阿禾一下，慢了一拍。`);
    }
  }
  function aheAct(a) {
    timeline.takeTurn(a.id);
    if (a.muted) { a.muted = false; }
    a.calls = 1;
    // 躲位交給 AI 策略（core/ai.js）
    const foes = foesOf(a);
    const t = policy.aheTile(aiCtx, a);
    if (t && (t.x !== a.x || t.y !== a.y)) {
      const path = S.find_path(grid, posOf(a), t, foes.map(posOf), { movePoints: a.move });
      if (path) logicalMove(a, path);
    } else emit({ type: 'wait', id: a.id });
  }

  // ---------- 招式結算（假傷害） ----------
  const describeHit = (t, dmg) => rules.describe(t, dmg);
  function interruptCharge(t, by) {
    const tu = timeline.unit(t.id);
    if (tu.charging === null) return false;
    const eid = tu.charging;
    const p = pending.get(eid);
    if (p && timeline.clock >= p.castTick) return false; // 暗器已出手，飛在半空，打斷不了
    timeline.cancelRelease(eid);
    pending.delete(eid);
    emit({ type: 'interrupt', id: t.id, eventId: eid });
    log(`${by.name} 打斷了 ${t.name} 的〈${SKILLS[p.skillId].name}〉！`, 'good');
    fireTalent('onInterrupt', by.id, { victim: t.id });
    return true;
  }
  function strike(att, skill, cells, face, { locked = false, dodged = [], origin = posOf(att), combo = false, lane = null } = {}) {
    const hits = [];
    const m = skill.martial;
    // 三繞收尾：繞滿層數時這一招消耗層數、命中掛遲滯
    const finisher = !!(m && m.finisher_threshold && att.rao >= m.finisher_threshold);
    if (finisher) att.rao -= m.finisher_threshold;
    const targets = S.units_in(grid, cells).map((id) => units.get(id)).filter((t) => t.alive && t.team !== att.team && !t.civ);
    for (const t of targets) {
      const from = posOf(t);
      const hit = { id: t.id, dmg: 0, hpFrac: 1, killed: false, from, knockTo: null, interrupted: false };
      const r = rules.hit({ att, target: t, skill, combo, now: timeline.clock, rng, finisher });
      if (r.pierce) hit.pierce = true;
      if (r.shred) { t.guard -= 1; hit.shred = true; }
      if (r.markBonus) hit.markBonus = true;
      const dmg = r.dmg;
      hit.dmg = dmg;
      t.hp = Math.max(0, t.hp - dmg);
      hit.hpFrac = t.hp / t.hpMax;
      hit.killed = t.hp <= 0;
      if (hit.killed) {
        t.alive = false;
        S.removeUnit(grid, t.id);
        timeline.remove(t.id);
        for (const [eid, p] of pending) if (p.actor === t.id) pending.delete(eid);
        log(`${t.name} 倒下了。`, 'bad');
        for (const m of alive(t.team)) fireTalent('onAllyDown', m.id, { down: t.id });
      } else {
        if (skill.mark) { t.markedUntil = timeline.clock + 60; hit.marked = true; }
        if (r.slow) { // 遲滯（Python 的慢一拍）：集氣延後
          const ticks = slowDelayTicks(t.speed);
          timeline.delay(t.id, ticks);
          t.slowedUntil = timeline.clock + ticks * 2;
          hit.slowed = true;
        }
        if (r.finisherExtra) hit.finisher = true;
        if (skill.knock && braced(t)) hit.braced = true;
        else if (skill.knock) {
          const dir = ['ring', 'cross', 'frontback'].includes(skill.shape.type) ? S.facing_of(origin, t) : face;
          const k = S.knock_cell(grid, t, dir, skill.knock);
          if (k.x !== t.x || k.y !== t.y) {
            S.moveUnit(grid, t.id, k.x, k.y);
            t.x = k.x; t.y = k.y;
            hit.knockTo = k;
          }
        }
        if (timeline.unit(t.id).charging !== null) {
          const p = pending.get(timeline.unit(t.id).charging);
          if (p && rules.canInterrupt(skill, SKILLS[p.skillId], p.called)) hit.interrupted = interruptCharge(t, att);
        }
      }
      hits.push(hit);
      if (!hit.killed) fireTalent('onHitTaken', t.id, { by: att.id });
      log(`${att.name} 的〈${skill.name}〉${describeHit(t, dmg)} ${t.name}${hit.pierce ? '（透勁）' : hit.shred ? '（破架）' : ''}${combo ? '（貼身連擊）' : ''}。`, att.team === 'P' ? 'good' : 'bad');
    }
    if (hits.length && att.alive) fireTalent('onHitLanded', att.id, { hits: hits.length });
    // 繞（Yuki 2026-12-12）：rao 系招式出招命中至少一人 +1 層；空揮不加
    if (m && m.rao_family && m.rao_max > 0 && hits.length) att.rao = Math.min(m.rao_max, att.rao + 1);
    if (!hits.length && !locked) log(`${att.name} 使出〈${skill.name}〉，落了空。`);
    emit({ type: 'strike', actor: att.id, skillId: skill.id, skillName: skill.name, shape: skill.shape.type, cells, lane, facing: face, origin, locked, hits, dodged, combo, ...(finisher ? { finisher: true } : {}) });
    checkOver();
  }
  function addZone(att, cells, ticks) {
    if (!cells.length) return;
    zones.push({ cells, team: att.team, until: timeline.clock + ticks, actor: att.id });
    emit({ type: 'zone', cells, team: att.team, ticks });
    log(`${att.name} 的槍尖封住了前路。`);
  }
  function resolve(att, skill, cells, face, origin, extra = {}) {
    let hitCells = cells, o = origin, combo = false;
    if (skill.shape.type === 'dash') {
      const land = S.dash_landing(grid, origin, face, skill.shape.range);
      combo = land.path.length === 1;
      if (land.path.length > 1) logicalMove(att, land.path, 'lunge');
      o = { x: land.x, y: land.y };
      const sc = { x: o.x + face.dx, y: o.y + face.dy };
      hitCells = S.inBounds(grid, sc.x, sc.y) ? [sc] : [];
    }
    strike(att, skill, hitCells, face, { ...extra, origin: o, combo, lane: cells });
    if (skill.block && att.alive && !over) addZone(att, S.tip_ahead(origin, face, skill.shape.length ?? 1, skill.block.len), skill.block.ticks);
  }

  function checkOver() {
    if (over) return;
    // 只看會武功的人；阿禾不會讓這一仗輸掉（判定在 rules.judge）
    const j = rules.judge({ enemyMartial: martial('E').length, partyMartial: martial('P').length, leadAlive: !!lead()?.alive });
    if (j) { over = j.result; overReason = j.reason; }
    if (over) {
      timeline.setPaused(true);
      log(over === 'win' ? enc.player.win_line : enc.player.lose_line, over === 'win' ? 'good' : 'bad');
      emit({ type: 'over', result: over });
    }
  }

  // ---------- 行動 ----------
  function act(u, { moveTo = null, skillId = null, aim = null } = {}) {
    timeline.takeTurn(u.id);
    u.qi = Math.min(u.qiMax, u.qi + (rules.qiPerTurn ?? 10)); // 正式回合才回氣（插隊不會）；正式規則為 0
    if (moveTo && !u.moved) {
      const path = S.find_path(grid, posOf(u), moveTo, foesOf(u).map(posOf), { movePoints: u.move, ...moveOpts(u) });
      if (path) logicalMove(u, path);
    }
    u.moved = false;
    if (!skillId) { emit({ type: 'wait', id: u.id }); return; }
    const skill = SKILLS[skillId];
    const origin = posOf(u);
    const cells = cellsFor(skill, origin, aim);
    const face = skill.shape.type === 'single' || !aim ? S.facing_of(origin, aim ?? u.face) : S.facing_of(origin, aim);
    if (skill.shape.type !== 'ring' || aim) u.face = aim && (aim.x !== origin.x || aim.y !== origin.y) ? S.facing_of(origin, aim) : u.face;
    u.qi -= skill.cost;
    if (skill.cd) timeline.setCooldown(u.id, skill.id, skill.cd);
    if (skill.windup > 0) {
      const delay = skill.delay ?? 0;
      // 搶先半步／霧裡認燈：只縮短「下一次宣告」的蓄力（至少留一個 tick），用掉就清；不碰集氣、冷卻、回合
      const cut = u.hasteNext ? Math.min(u.hasteNext, skill.windup - 1) : 0;
      if (u.hasteNext) u.hasteNext = 0;
      const total = skill.windup - cut + delay;
      const startTick = timeline.clock;
      const eid = timeline.declare(u.id, { windup: total, payload: { skillId, releaseSpan: total } });
      const p = { id: eid, actor: u.id, skillId, cells, origin, facing: face, startTick, castTick: startTick + skill.windup - cut, releaseTick: startTick + total, dodged: new Set(), called: false, aim };
      pending.set(eid, p);
      emit({ type: 'declare', actor: u.id, skillId, skillName: skill.name, cells, facing: face, origin, windup: total, eventId: eid, team: u.team });
      log(`${u.name} 蓄力〈${skill.name}〉！${u.team === 'E' ? '地上亮起紅區。' : ''}`, u.team === 'E' ? 'warn' : '');
      fireTalent('onDeclare', u.id, { skillId, hasted: cut > 0 });
      const foe = foesOf(u);
      if (cfg.autoPause && !cfg.autoLead && u.team === 'E' && foe.some((f) => f.lead && at(cells, f))) {
        setPaused(true, 'auto');
        emit({ type: 'autopause', actor: u.id, skillName: skill.name });
      }
    } else {
      resolve(u, skill, cells, face, origin);
    }
  }

  // ---------- 玩家操作（褚六） ----------
  const leadReady = () => { const u = lead(); return u && u.alive && !over && timeline.unit(u.id).ready ? u : null; };
  function playerMove(to) {
    const u = leadReady();
    if (!u || u.moved) return false;
    const path = S.find_path(grid, posOf(u), to, foesOf(u).map(posOf), { movePoints: u.move, ...moveOpts(u) });
    if (!path || path.length < 2) return false;
    logicalMove(u, path);
    u.moved = true;
    return true;
  }
  function aimCells(skillId, aim) {
    const u = lead();
    return cellsFor(SKILLS[skillId], posOf(u), aim);
  }
  function playerAct(skillId, aim) {
    const u = leadReady();
    if (!u || !canUse(u, skillId)) return false;
    const cells = cellsFor(SKILLS[skillId], posOf(u), aim);
    if (!cells.length) return false;
    aiDelay.delete(u.id);
    act(u, { skillId, aim });
    return true;
  }
  /** 點到敵人：在範圍內就直接打；否則（若還沒移動）走到旁邊再打。 */
  function playerAttackTarget(targetId) {
    const u = leadReady();
    const t = units.get(targetId);
    if (!u || !t || !t.alive || t.team === u.team || t.civ) return false;
    if (S.cheb(u, t) <= 1) return playerAct('basic', posOf(t));
    if (u.moved) return false;
    const foes = foesOf(u).map(posOf);
    const cand = S.move_range(grid, posOf(u), u.move, foes, moveOpts(u)).filter((c) => c.cost > 0 && S.cheb(c, t) <= 1)
      .sort((a, b) => a.cost - b.cost || S.manhattan(a, t) - S.manhattan(b, t));
    if (!cand.length) return false;
    aiDelay.delete(u.id);
    act(u, { moveTo: cand[0], skillId: 'basic', aim: posOf(t) });
    return true;
  }
  function playerWait() {
    const u = leadReady();
    if (!u) return false;
    aiDelay.delete(u.id);
    act(u, {});
    return true;
  }
  /** 自動戰鬥開關：開＝褚六自己打、自己閃身；關＝立刻交回手上。 */
  function setAutoLead(on) {
    cfg.autoLead = !!on;
    const u = lead();
    if (u && u.alive && !over) {
      if (cfg.autoLead) {
        if (timeline.unit(u.id).ready && !aiDelay.has(u.id)) aiDelay.set(u.id, 2);
        if (pausedBy === 'auto') setPaused(false);
      } else {
        aiDelay.delete(u.id);
        if (timeline.unit(u.id).ready) emit({ type: 'ready', id: u.id });
      }
    }
    emit({ type: 'autoLead', on: cfg.autoLead });
    log(cfg.autoLead ? '褚六改為自動戰鬥。' : '褚六交回手動。');
  }

  // ---------- AI（隊友、敵人、自動的褚六共用） ----------
  // AI 用的查詢介面：策略模組只透過這裡讀空間與時間（core/ai.js 不 import 兩層）
  const aiCtx = {
    rng, rules,
    now: () => timeline.clock,
    chargingOf: (id) => timeline.unit(id).charging,
    pendingOf: (eid) => pending.get(eid),
    skill: (id) => SKILLS[id],
    foesOf, martialOf: (team) => martial(team), posOf, at, canUse, cellsFor,
    dangerOf: (team) => dangerFor(team),
    reachOf: (u, withBlocks) => S.move_range(grid, posOf(u), u.move, foesOf(u).map(posOf), withBlocks ? moveOpts(u) : undefined),
    keyOf: S.keyOf, cheb: S.cheb, manhattan: S.manhattan, inReach: S.in_reach,
  };
  const plan = (u) => policy.plan(aiCtx, u);
  function aiAct(u) {
    const p = plan(u);
    const moveTo = p.moveTo && (p.moveTo.x !== u.x || p.moveTo.y !== u.y) ? p.moveTo : null;
    act(u, { moveTo, skillId: p.skillId, aim: p.aim });
  }

  // ---------- 主迴圈：每呼叫一次推進一個 tick ----------
  function release(e) {
    const p = pending.get(e.id);
    if (!p) return;
    pending.delete(e.id);
    const att = units.get(p.actor);
    if (!att || !att.alive) return;
    const skill = SKILLS[p.skillId];
    const still = [...p.dodged].filter((id) => { const u = units.get(id); return u.alive && !at(p.cells, u); });
    log(`${att.name} 的〈${skill.name}〉落下！`, att.team === 'E' ? 'warn' : '');
    const a = ahe();
    const aheIn = a && a.team !== att.team && at(p.cells, a);
    resolve(att, skill, p.cells, p.facing, p.origin, { locked: true, dodged: still });
    if (att.alive) fireTalent('onRelease', att.id, { skillId: p.skillId });
    for (const id of still) {
      emit({ type: 'dodge', id });
      log(`${units.get(id).name} 閃過了！`, 'good');
    }
    if (aheIn && !over) aheCaught(a, p);
  }
  function autoDodges() {
    const now = timeline.clock;
    for (const u of [...units.values()]) {
      if (!u.alive || u.civ || !u.qinggong || over) continue;
      if (u.lead && !cfg.autoLead) continue; // 手動時，褚六的閃身交給玩家
      if (timeline.unit(u.id).reactions <= 0) continue;
      const th = threatsOn(u);
      if (!th.length) continue;
      const soon = Math.min(...th.map((p) => p.releaseTick - now));
      const win = th.some((p) => p.called) ? 14 : u.team === 'E' ? 4 : 6;
      if (soon > win) continue;
      const o = dodgeOptions(u.id);
      if (o.length) doDodge(u, o[0]);
    }
  }
  function advance() {
    if (over) return [];
    const events = timeline.tick();
    if (!events.length && timeline.isPaused()) return events;
    if (!battleStarted) { battleStarted = true; if (talentBus) for (const id of Object.keys(talentAssign)) fireTalent('onBattleStart', id); }
    for (let i = zones.length - 1; i >= 0; i--) if (zones[i].until <= timeline.clock) zones.splice(i, 1);
    for (const e of events) {
      if (over) break;
      if (e.kind === EV.RELEASE) release(e);
      else if (e.kind === EV.TURN) {
        const u = units.get(e.actor);
        u.moved = false;
        if (u.lead && !cfg.autoLead) emit({ type: 'ready', id: u.id });
        else aiDelay.set(u.id, 2 + (u.team === 'E' ? 1 : 0));
      }
    }
    for (const u of units.values()) {
      if (!u.alive || !aiDelay.has(u.id) || over) continue;
      const n = aiDelay.get(u.id) - 1;
      if (n > 0) { aiDelay.set(u.id, n); continue; }
      aiDelay.delete(u.id);
      if (!timeline.unit(u.id).ready) continue;
      if (u.civ) aheAct(u);
      else if (u.lead && !cfg.autoLead) emit({ type: 'ready', id: u.id });
      else aiAct(u);
    }
    // 阿禾自動喊招（自動戰鬥開時）：看到有人被罩住的蓄力就喊
    if (!over && autoCallOn() && calloutReady()) {
      const t = callTargets(true)[0];
      if (t && timeline.clock - t.startTick >= 3) callout(t);
    }
    if (!over) autoDodges();
    return events;
  }

  /** 收手（Yuki 2026-12-12）：只有遭遇允許（自由走動／切磋）才行；主線與頭目戰鎖定只有勝／敗。 */
  function withdraw() {
    if (over || !allowWithdraw) return false;
    over = 'withdrawn'; overReason = 'WITHDRAWN';
    timeline.setPaused(true);
    log('雙方收手，點到為止。');
    emit({ type: 'over', result: over });
    return true;
  }

  function setPaused(p, by = 'manual') {
    timeline.setPaused(p);
    pausedBy = p ? by : null;
    emit({ type: 'pause', paused: !!p, by: pausedBy });
  }

  // ---------- 測試／展示用 ----------
  function debugPlace(id, x, y) {
    const u = units.get(id);
    S.moveUnit(grid, id, x, y);
    u.x = x; u.y = y;
  }
  function debugDeclare(id, skillId, aim) {
    const u = units.get(id);
    timeline.unit(id).ready = true; // 假裝輪到他
    act(u, { skillId, aim });
  }
  function debugCancel(eid) {
    timeline.cancelRelease(eid);
    pending.delete(eid);
  }

  log(enc.player.intro);
  return {
    on: (f) => listeners.push(f),
    advance, setPaused, units, grid, timeline, pending, zones, SKILLS, cfg,
    get over() { return over; },
    get overReason() { return overReason; },
    encounterId: enc.encounter_id, policyId: policy.id, rulesId: rules.id, allowWithdraw, withdraw,
    encounterName: enc.player.name, intro: enc.player.intro,
    get paused() { return timeline.isPaused(); },
    get pausedBy() { return pausedBy; },
    lead, ahe, leadReady, alive, martial, foesOf, dangerFor, blockedFor, isThreatened, threatsOn, canUse, aimCells, cellsFor,
    moveOptions, dodgeOptions, playerMove, playerAct, playerAttackTarget, playerWait, playerDodge,
    setAutoLead, calloutReady, playerCallout,
    debugPlace, debugDeclare, debugCancel,
    // Stage C1
    party, talentBus, talentLog,
    talentOf: (id) => { const tid = talentAssign[id]; return tid ? talentPlayerView(talentDefs.get(tid)).player : null; },
  };
}
