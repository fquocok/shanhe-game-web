// orchestrator.js — 唯一同時看得到空間與時間的地方。
// 規則：時間層只給「誰、何時」，空間層只給「哪些格」；這裡把兩邊接起來，
// 並以「假傷害」代替正式引擎（P3 才接 settle_action）。
// P2：七種兵器形狀與蓄力、輕功身法層（直線竄／折角／原地閃一步）、全場自動閃身、
//     褚六自動戰鬥、阿禾（不出手；躲、看、算＋喊招；被掃到只記帳）。
import * as S from './spatial.js';
import { createTimeline, EV } from './timeline.js';

// 蓄力長短（tick）：短／中／長／敵方大招
export const CHARGE = { short: 5, mid: 12, long: 22, big: 34 };
const CHARGE_NAME = (w) => (w <= 0 ? '' : w <= 6 ? '蓄力短' : w <= 16 ? '蓄力中' : '蓄力長');

// ---------- 資料（新招名都是暫名） ----------
export const SKILLS = {
  basic:    { id: 'basic', name: '普通攻擊', shape: { type: 'single' }, reach: 1, cost: 0, cd: 0, power: 1.0, windup: 0 },
  yirao:    { id: 'yirao', name: '一繞', weapon: '槍', desc: '長桿直刺，前方三格', shape: { type: 'line', range: 3 }, cost: 20, cd: 0, power: 1.5, windup: 0 },
  sanrao:   { id: 'sanrao', name: '三繞', weapon: '棍', desc: '繞身一圈，四周皆打；能打斷蓄力', shape: { type: 'ring', radius: 1 }, cost: 35, cd: 3, power: 1.2, windup: 0, interrupt: true, aim: 'self' },
  tianma:   { id: 'tianma', name: '天馬繫纜', weapon: '槍', desc: '一線貫穿到底，擊退並打斷', shape: { type: 'pierce' }, cost: 60, cd: 5, power: 2.2, windup: 0, knock: 1, interrupt: true },
  jian:     { id: 'jian', name: '劍・直刺', weapon: '劍', desc: '直刺三格，最後一格可斜折；單點重、範圍窄', shape: { type: 'crook', range: 3 }, cost: 15, cd: 2, power: 1.9, windup: CHARGE.short },
  qiang:    { id: 'qiang', name: '槍・貫刺', weapon: '槍', desc: '貫穿四格，槍尖前方封路', shape: { type: 'pierce', length: 4 }, cost: 25, cd: 3, power: 1.4, windup: CHARGE.mid, block: { len: 2, ticks: 30 } },
  dao:      { id: 'dao', name: '刀・橫削', weapon: '刀', desc: '前方扇形三格寬；削掉護架', shape: { type: 'fan', range: 2, start: 1, maxHalf: 1 }, cost: 20, cd: 2, power: 1.2, windup: CHARGE.mid, shred: true },
  quan:     { id: 'quan', name: '拳・突進', weapon: '拳', desc: '突進兩格貼身打，擊退一格；貼身時連擊', shape: { type: 'dash', range: 2 }, cost: 15, cd: 2, power: 1.1, windup: CHARGE.short, knock: 1 },
  anqi:     { id: 'anqi', name: '暗器・飛點', weapon: '暗器', desc: '三到五格外指定一格，延遲落點；打中留標記', shape: { type: 'cross', range: 0 }, ranged: { min: 3, max: 5 }, cost: 15, cd: 2, power: 0.9, windup: CHARGE.mid, delay: 10, mark: true },
  zhang:    { id: 'zhang', name: '掌・推掌', weapon: '掌', desc: '前方短錐；慢，但穿透護架', shape: { type: 'fan', range: 2, maxHalf: 1 }, cost: 30, cd: 3, power: 2.0, windup: CHARGE.long, pierceGuard: true, knock: 1 },
  gun:      { id: 'gun', name: '棍・前後掃', weapon: '棍', desc: '前後各兩格橫掃，守住路線', shape: { type: 'frontback', range: 2 }, cost: 15, cd: 2, power: 1.1, windup: CHARGE.mid },
  // 敵方
  tieqiao:  { id: 'tieqiao', name: '鐵撬一掄', weapon: '撬', desc: '大幅橫掄，前搖長', shape: { type: 'fan', range: 3, maxHalf: 2 }, cost: 30, cd: 4, power: 2.4, windup: CHARGE.big + 2, knock: 2, pref: 3 },
  zhongzhang:{ id: 'zhongzhang', name: '重掌', weapon: '掌', desc: '蔣的重掌，前搖長，穿透護架', shape: { type: 'fan', range: 2, maxHalf: 1 }, cost: 25, cd: 4, power: 2.2, windup: CHARGE.big, pierceGuard: true, knock: 1, pref: 2 },
  ci:       { id: 'ci', name: '刺', weapon: '棍', desc: '雜兵直刺，前搖短', shape: { type: 'line', range: 2 }, cost: 0, cd: 2, power: 1.0, windup: 12, fragile: true, pref: 1 },
  lanlu:    { id: 'lanlu', name: '槍・攔路', weapon: '槍', desc: '雜兵的槍，貫穿三格並封路', shape: { type: 'pierce', length: 3 }, cost: 0, cd: 3, power: 1.0, windup: 16, block: { len: 1, ticks: 24 }, fragile: true, pref: 1 },
  lianzhu:  { id: 'lianzhu', name: '暗器・連珠', weapon: '暗器', desc: '遠處十字小範圍，延遲落點', shape: { type: 'cross', range: 1 }, ranged: { min: 3, max: 5 }, cost: 0, cd: 3, power: 1.2, windup: 20, delay: 12, mark: true, pref: 2 },
};
for (const s of Object.values(SKILLS)) s.chargeName = CHARGE_NAME((s.windup ?? 0) + (s.delay ?? 0));

export const ROSTER = {
  chu6:   { id: 'chu6',   name: '褚六',   short: '褚', team: 'P', lead: true, weapon: 'pole', qinggong: 'line', hp: 110, qi: 100, atk: 12, speed: 5, move: 3, skills: ['basic', 'yirao', 'jian', 'qiang', 'sanrao', 'tianma'] },
  laoba:  { id: 'laoba',  name: '老把式', short: '老', team: 'P', weapon: 'staff', qinggong: 'angle', hp: 85, qi: 80, atk: 11, speed: 4, move: 3, skills: ['basic', 'anqi', 'gun'] },
  daoke:  { id: 'daoke',  name: '刀客',   short: '刀', team: 'P', weapon: 'blade', qinggong: 'step', hp: 90, qi: 80, atk: 11, speed: 4, move: 3, skills: ['basic', 'dao', 'quan', 'zhang'] },
  ahe:    { id: 'ahe',    name: '阿禾',   short: '禾', team: 'P', civ: true, weapon: 'none', qinggong: null, reactionBudget: 0, hp: 1, qi: 0, atk: 0, speed: 4, move: 2, skills: [] },
  jiang:  { id: 'jiang',  name: '蔣',     short: '蔣', team: 'E', boss: true, weapon: 'bar', qinggong: null, reactionBudget: 0, guard: 2, hp: 150, qi: 100, atk: 15, speed: 3, move: 3, skills: ['basic', 'tieqiao', 'zhongzhang'] },
  zabing1:{ id: 'zabing1',name: '雜兵甲', short: '兵', team: 'E', weapon: 'club', qinggong: 'step', reactionBudget: 1, guard: 1, hp: 45, qi: 50, atk: 7, speed: 5, move: 3, skills: ['basic', 'ci'] },
  zabing2:{ id: 'zabing2',name: '雜兵乙', short: '兵', team: 'E', weapon: 'spear', qinggong: 'step', reactionBudget: 1, guard: 1, hp: 45, qi: 50, atk: 7, speed: 5, move: 3, skills: ['basic', 'lanlu'] },
  biao:   { id: 'biao',   name: '鏢手',   short: '鏢', team: 'E', weapon: 'dart', qinggong: 'angle', reactionBudget: 1, hp: 50, qi: 50, atk: 8, speed: 4, move: 3, skills: ['basic', 'lianzhu'] },
};
const START = {
  chu6: [2, 3], laoba: [1, 1], daoke: [1, 5], ahe: [0, 3],
  jiang: [7, 3], zabing1: [8, 1], zabing2: [8, 5], biao: [9, 2],
};
export const LEDGER = ['被掃到，一次。', '被掃到，兩次。', '被掃到，三次。', '被掃到，四次。', '被掃到，五次。', '被掃到，六次。', '被掃到，七次。', '被掃到，八次。', '被掃到，九次。', '被掃到，十次。'];
const ledgerLine = (n) => LEDGER[n - 1] ?? '被掃到，數不清了。';
export const DISTRACT_TICKS = 8; // 離阿禾最近的隊友回頭護她：慢一拍

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createBattle(opts = {}) {
  const rng = mulberry32(opts.seed ?? 20261211);
  const ids = opts.roster ?? Object.keys(ROSTER);
  const grid = S.makeGrid();
  const units = new Map();
  const listeners = [];
  const pending = new Map(); // eventId -> 已鎖定的蓄力招式
  const zones = []; // 封路：{cells, team, until}
  const aiDelay = new Map();
  const cfg = { autoPause: opts.autoPause ?? true, autoLead: !!opts.autoLead, autoCall: opts.autoCall ?? null };
  let over = null;
  let pausedBy = null;

  for (const id of ids) {
    const r = ROSTER[id];
    const [x, y] = START[id];
    const u = { ...r, x, y, hpMax: r.hp, qiMax: r.qi, alive: true, moved: false, face: { dx: r.team === 'P' ? 1 : -1, dy: 0 }, skills: [...r.skills], guard: r.guard ?? 0, markedUntil: -1 };
    if (r.civ) { u.calls = 1; u.muted = false; u.ledger = 0; }
    units.set(id, u);
    S.place(grid, id, x, y);
  }
  const timeline = createTimeline({ units: [...units.values()].map((u) => ({ id: u.id, speed: u.speed, reactionBudget: u.reactionBudget })) });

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
    // 躲：離開危險區，待在隊友身後兩格內，盡量離敵人遠
    const danger = dangerFor(a.team);
    const foes = foesOf(a);
    const allies = martial('P');
    const reach = S.move_range(grid, posOf(a), a.move, foes.map(posOf));
    let best = null;
    for (const t of reach) {
      const dF = Math.min(...foes.map((f) => S.manhattan(t, f)), 9);
      const dA = Math.min(...allies.map((m) => S.manhattan(t, m)), 9);
      const score = -(danger.has(S.keyOf(t)) ? 50 : 0) + Math.min(dF, 5) * 1.2 - Math.max(0, dA - 2) * 1.5 - t.cost * 0.15 + rng() * 0.2;
      if (!best || score > best.score) best = { score, t };
    }
    if (best && (best.t.x !== a.x || best.t.y !== a.y)) {
      const path = S.find_path(grid, posOf(a), best.t, foes.map(posOf), { movePoints: a.move });
      if (path) logicalMove(a, path);
    } else emit({ type: 'wait', id: a.id });
  }

  // ---------- 招式結算（假傷害） ----------
  function describeHit(t, dmg) {
    const r = dmg / t.hpMax;
    return r < 0.12 ? '輕傷' : r < 0.3 ? '掛彩' : '重創';
  }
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
    return true;
  }
  function strike(att, skill, cells, face, { locked = false, dodged = [], origin = posOf(att), combo = false, lane = null } = {}) {
    const hits = [];
    const targets = S.units_in(grid, cells).map((id) => units.get(id)).filter((t) => t.alive && t.team !== att.team && !t.civ);
    for (const t of targets) {
      const from = posOf(t);
      let mult = 0.9 + 0.2 * rng();
      const hit = { id: t.id, dmg: 0, hpFrac: 1, killed: false, from, knockTo: null, interrupted: false };
      if (t.guard > 0) {
        if (skill.pierceGuard) hit.pierce = true;
        else mult *= 0.55;
        if (skill.shred) { t.guard -= 1; hit.shred = true; }
      }
      if (t.markedUntil > timeline.clock) { mult *= 1.3; hit.markBonus = true; }
      if (combo) mult *= 1.4;
      const dmg = Math.max(1, Math.round(att.atk * skill.power * mult));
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
      } else {
        if (skill.mark) { t.markedUntil = timeline.clock + 60; hit.marked = true; }
        if (skill.knock) {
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
          if (p && (skill.interrupt || SKILLS[p.skillId].fragile || p.called)) hit.interrupted = interruptCharge(t, att);
        }
      }
      hits.push(hit);
      log(`${att.name} 的〈${skill.name}〉${describeHit(t, dmg)} ${t.name}${hit.pierce ? '（透勁）' : hit.shred ? '（破架）' : ''}${combo ? '（貼身連擊）' : ''}。`, att.team === 'P' ? 'good' : 'bad');
    }
    if (!hits.length && !locked) log(`${att.name} 使出〈${skill.name}〉，落了空。`);
    emit({ type: 'strike', actor: att.id, skillId: skill.id, skillName: skill.name, shape: skill.shape.type, cells, lane, facing: face, origin, locked, hits, dodged, combo });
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
    if (!martial('E').length) over = 'win';
    else if (!martial('P').length || !lead().alive) over = 'lose'; // 只看會武功的人；阿禾不會讓這一仗輸掉
    if (over) {
      timeline.setPaused(true);
      log(over === 'win' ? '敵人潰散，這一仗打下來了。' : '褚六倒下，這一仗失手了。', over === 'win' ? 'good' : 'bad');
      emit({ type: 'over', result: over });
    }
  }

  // ---------- 行動 ----------
  function act(u, { moveTo = null, skillId = null, aim = null } = {}) {
    timeline.takeTurn(u.id);
    u.qi = Math.min(u.qiMax, u.qi + 10); // 正式回合才回氣（插隊不會）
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
      const total = skill.windup + delay;
      const startTick = timeline.clock;
      const eid = timeline.declare(u.id, { windup: total, payload: { skillId, releaseSpan: total } });
      const p = { id: eid, actor: u.id, skillId, cells, origin, facing: face, startTick, castTick: startTick + skill.windup, releaseTick: startTick + total, dodged: new Set(), called: false, aim };
      pending.set(eid, p);
      emit({ type: 'declare', actor: u.id, skillId, skillName: skill.name, cells, facing: face, origin, windup: total, eventId: eid, team: u.team });
      log(`${u.name} 蓄力〈${skill.name}〉！${u.team === 'E' ? '地上亮起紅區。' : ''}`, u.team === 'E' ? 'warn' : '');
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
  function plan(u) {
    const foes = foesOf(u);
    const danger = new Set([...dangerFor(u.team).keys()]);
    const reach = S.move_range(grid, posOf(u), u.move, foes.map(posOf), moveOpts(u));
    const dirs = [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 }];
    const now = timeline.clock;
    let best = null;
    for (const tile of reach) {
      const tDanger = danger.has(S.keyOf(tile)) ? 1 : 0;
      for (const sid of u.skills) {
        if (!canUse(u, sid)) continue;
        const sk = SKILLS[sid];
        let aims;
        if (sk.shape.type === 'single') aims = foes.map(posOf);
        else if (sk.aim === 'self') aims = [null];
        else if (sk.ranged) aims = foes.filter((f) => S.in_reach(tile, f, sk.ranged.min, sk.ranged.max)).map(posOf);
        else aims = [...dirs, ...foes.filter((f) => S.cheb(tile, f) <= 4).map(posOf)];
        for (const aim of aims) {
          const cells = cellsFor(sk, tile, aim);
          if (!cells.length) continue;
          const inCells = (o) => at(cells, o);
          const hitFoes = foes.filter(inCells);
          if (!hitFoes.length) continue;
          let bonus = 0;
          for (const f of hitFoes) {
            const ch = timeline.unit(f.id).charging;
            if (ch !== null) { const p = pending.get(ch); if (p && (sk.interrupt || SKILLS[p.skillId].fragile || p.called) && now < p.castTick) bonus += 8; }
            if (f.markedUntil > now) bonus += 3;
            if (f.guard > 0 && (sk.shred || sk.pierceGuard)) bonus += 2;
          }
          const score = hitFoes.length * 10 + sk.power * 2 + (sk.pref ?? 0) + bonus - tDanger * 18 - tile.cost * 0.1 - (sk.windup ?? 0) * 0.06 + rng() * 0.5;
          if (!best || score > best.score) best = { score, moveTo: tile, skillId: sid, aim };
        }
      }
    }
    if (best) return best;
    // 打不到任何人：離開危險區，否則貼近最近的敵人
    let move = null;
    for (const tile of reach) {
      const d = Math.min(...foes.map((f) => S.manhattan(tile, f)));
      const score = -d - (danger.has(S.keyOf(tile)) ? 20 : 0) - tile.cost * 0.05 + rng() * 0.3;
      if (!move || score > move.score) move = { score, moveTo: tile, skillId: null, aim: null };
    }
    return move ?? { moveTo: null, skillId: null };
  }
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

  log('十乘七的院場。褚六三人護著阿禾，對面蔣拖著一根鐵撬，身後還有三個人。');
  return {
    on: (f) => listeners.push(f),
    advance, setPaused, units, grid, timeline, pending, zones, SKILLS, cfg,
    get over() { return over; },
    get paused() { return timeline.isPaused(); },
    get pausedBy() { return pausedBy; },
    lead, ahe, leadReady, alive, martial, foesOf, dangerFor, blockedFor, isThreatened, threatsOn, canUse, aimCells, cellsFor,
    moveOptions, dodgeOptions, playerMove, playerAct, playerAttackTarget, playerWait, playerDodge,
    setAutoLead, calloutReady, playerCallout,
    debugPlace, debugDeclare, debugCancel,
  };
}
