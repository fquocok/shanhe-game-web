// orchestrator.js — 唯一同時看得到空間與時間的地方。
// 規則：時間層只給「誰、何時」，空間層只給「哪些格」；這裡把兩邊接起來，
// 並以「假傷害」代替正式引擎（P3 才接 settle_action）。
import * as S from './spatial.js';
import { createTimeline, EV } from './timeline.js';

// ---------- 資料 ----------
export const SKILLS = {
  basic:    { id: 'basic', name: '普通攻擊', shape: { type: 'single' }, reach: 1, cost: 0, cd: 0, power: 1.0, windup: 0 },
  yirao:    { id: 'yirao', name: '一繞', desc: '長桿直刺，前方三格', shape: { type: 'line', range: 3 }, cost: 20, cd: 0, power: 1.5, windup: 0 },
  sanrao:   { id: 'sanrao', name: '三繞', desc: '繞身一圈，四周皆打；能打斷蓄力', shape: { type: 'ring', radius: 1 }, cost: 35, cd: 3, power: 1.2, windup: 0, interrupt: true, aim: 'self' },
  tianma:   { id: 'tianma', name: '天馬繫纜', desc: '一線貫穿到底，擊退並打斷', shape: { type: 'pierce' }, cost: 60, cd: 5, power: 2.2, windup: 0, knock: 1, interrupt: true },
  tieqiao:  { id: 'tieqiao', name: '鐵撬一掄', desc: '大幅橫掄，前搖長', shape: { type: 'fan', range: 3, maxHalf: 2 }, cost: 30, cd: 4, power: 2.4, windup: 36, knock: 2, pref: 3 },
  ci:       { id: 'ci', name: '刺', desc: '雜兵直刺，前搖短', shape: { type: 'line', range: 2 }, cost: 0, cd: 2, power: 1.0, windup: 12, fragile: true, pref: 1 },
  qiang:    { id: 'qiang', name: '槍', desc: '老把式借來的槍法', shape: { type: 'line', range: 3 }, cost: 20, cd: 2, power: 1.3, windup: 0 },
  hengzhan: { id: 'hengzhan', name: '橫斬', desc: '刀客的橫掃', shape: { type: 'fan', range: 2, start: 1, maxHalf: 1 }, cost: 20, cd: 3, power: 1.3, windup: 0 },
};

export const ROSTER = {
  chu6:   { id: 'chu6',   name: '褚六',   short: '褚', team: 'P', lead: true, weapon: 'pole', hp: 100, qi: 100, atk: 12, speed: 5, move: 3, skills: ['basic', 'yirao', 'sanrao', 'tianma'] },
  laoba:  { id: 'laoba',  name: '老把式', short: '老', team: 'P', weapon: 'pole',  hp: 80, qi: 80, atk: 11, speed: 4, move: 3, skills: ['basic', 'qiang'] },
  daoke:  { id: 'daoke',  name: '刀客',   short: '刀', team: 'P', weapon: 'blade', hp: 80, qi: 80, atk: 11, speed: 4, move: 3, skills: ['basic', 'hengzhan'] },
  jiang:  { id: 'jiang',  name: '蔣',     short: '蔣', team: 'E', boss: true, weapon: 'bar', hp: 130, qi: 100, atk: 15, speed: 3, move: 3, skills: ['basic', 'tieqiao'] },
  zabing1:{ id: 'zabing1',name: '雜兵甲', short: '兵', team: 'E', weapon: 'club', hp: 40, qi: 50, atk: 7, speed: 5, move: 3, skills: ['basic', 'ci'] },
  zabing2:{ id: 'zabing2',name: '雜兵乙', short: '兵', team: 'E', weapon: 'club', hp: 40, qi: 50, atk: 7, speed: 5, move: 3, skills: ['basic', 'ci'] },
};
const START = {
  chu6: [2, 3], laoba: [1, 1], daoke: [1, 5],
  jiang: [7, 3], zabing1: [8, 1], zabing2: [8, 5],
};
export const DASH_RANGE = 3; // 輕功一步最多幾格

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
  const ids = opts.roster ?? ['chu6', 'laoba', 'daoke', 'jiang', 'zabing1', 'zabing2'];
  const grid = S.makeGrid();
  const units = new Map();
  const listeners = [];
  const pending = new Map(); // eventId -> 已鎖定的蓄力招式
  const aiDelay = new Map();
  const cfg = { autoPause: opts.autoPause ?? true, autoLead: !!opts.autoLead };
  let over = null;
  let pausedBy = null;

  for (const id of ids) {
    const r = ROSTER[id];
    const [x, y] = START[id];
    const u = { ...r, x, y, hpMax: r.hp, qiMax: r.qi, alive: true, moved: false, face: { dx: r.team === 'P' ? 1 : -1, dy: 0 }, skills: [...r.skills] };
    units.set(id, u);
    S.place(grid, id, x, y);
  }
  const timeline = createTimeline({ units: [...units.values()].map((u) => ({ id: u.id, speed: u.speed })) });

  const emit = (e) => listeners.forEach((f) => f(e));
  const log = (text, cls = '') => emit({ type: 'log', text, cls, tick: timeline.clock });
  const alive = (team) => [...units.values()].filter((u) => u.alive && (!team || u.team === team));
  const foesOf = (u) => alive(u.team === 'P' ? 'E' : 'P');
  const posOf = (u) => ({ x: u.x, y: u.y });
  const lead = () => [...units.values()].find((u) => u.lead);

  // ---------- 小工具 ----------
  const cellKeys = (cells) => new Set(cells.map(S.keyOf));
  function dangerFor(team) { // 對 team 而言的危險格（來自對方的蓄力）
    const m = new Map();
    for (const p of pending.values()) {
      if (units.get(p.actor).team === team) continue;
      for (const c of p.cells) {
        const k = S.keyOf(c);
        const prev = m.get(k);
        const progress = (timeline.clock - p.startTick) / (p.releaseTick - p.startTick);
        if (!prev || prev.progress < progress) m.set(k, { eventId: p.id, progress });
      }
    }
    return m;
  }
  const threatsOn = (u) => [...pending.values()].filter((p) => units.get(p.actor).team !== u.team && p.cells.some((c) => c.x === u.x && c.y === u.y));
  const isThreatened = (id) => { const u = units.get(id); return !!u && u.alive && threatsOn(u).length > 0; };

  function cellsFor(skill, origin, aim) {
    if (skill.shape.type === 'single') {
      if (!aim || (aim.x === origin.x && aim.y === origin.y) || S.cheb(origin, aim) > (skill.reach ?? 1)) return [];
      return S.shape_cells(origin, aim, skill.shape);
    }
    if (skill.aim === 'self' || !aim) return S.shape_cells(origin, { dx: 1, dy: 0 }, skill.shape);
    return S.shape_cells(origin, aim, skill.shape);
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
  const moveOptions = (id) => {
    const u = units.get(id);
    if (!u || u.moved) return [];
    return S.move_range(grid, posOf(u), u.move, foesOf(u).map(posOf)).filter((c) => c.cost > 0);
  };
  function dodgeOptions(id) {
    const u = units.get(id);
    if (!u || !u.alive) return [];
    const bad = new Set();
    for (const p of pending.values()) if (units.get(p.actor).team !== u.team) for (const c of p.cells) bad.add(S.keyOf(c));
    const foes = foesOf(u).map(posOf);
    return S.move_range(grid, posOf(u), DASH_RANGE, foes, { ignoreZoc: true })
      .filter((c) => c.cost > 0 && !bad.has(S.keyOf(c)))
      .map((c) => ({ ...c, d: Math.min(...foes.map((f) => S.manhattan(c, f)), 99) }))
      .sort((a, b) => a.cost - b.cost || a.d - b.d || a.y - b.y || a.x - b.x);
  }

  // ---------- 插隊閃避（REACTION） ----------
  function doDodge(u, to) {
    const ev = timeline.reaction(u.id, { to });
    if (!ev) return false;
    const from = posOf(u);
    const before = threatsOn(u);
    logicalMove(u, [from, to], 'dodge');
    for (const p of before) if (!p.cells.some((c) => c.x === u.x && c.y === u.y)) p.dodged.add(u.id);
    emit({ type: 'reaction', id: u.id, from, to });
    log(`${u.name} 輕功一點，插步閃開。`, 'react');
    if (pausedBy === 'auto' && !alive('P').some((x) => isThreatened(x.id) && x.lead)) setPaused(false);
    return true;
  }
  function playerDodge(to) {
    const u = lead();
    if (!u || !u.alive || over) return false;
    if (!dodgeOptions(u.id).some((c) => c.x === to.x && c.y === to.y)) return false;
    return doDodge(u, { x: to.x, y: to.y });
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
    timeline.cancelRelease(eid);
    pending.delete(eid);
    emit({ type: 'interrupt', id: t.id, eventId: eid });
    log(`${by.name} 打斷了 ${t.name} 的〈${SKILLS[p.skillId].name}〉！`, 'good');
    return true;
  }
  function strike(att, skill, cells, face, { locked = false, dodged = [], origin = posOf(att) } = {}) {
    const hits = [];
    const targets = S.units_in(grid, cells).map((id) => units.get(id)).filter((t) => t.alive && t.team !== att.team);
    for (const t of targets) {
      const from = posOf(t);
      const dmg = Math.max(1, Math.round(att.atk * skill.power * (0.9 + 0.2 * rng())));
      t.hp = Math.max(0, t.hp - dmg);
      const killed = t.hp <= 0;
      const hit = { id: t.id, dmg, hpFrac: t.hp / t.hpMax, killed, from, knockTo: null, interrupted: false };
      if (killed) {
        t.alive = false;
        S.removeUnit(grid, t.id);
        timeline.remove(t.id);
        for (const [eid, p] of pending) if (p.actor === t.id) pending.delete(eid);
        log(`${t.name} 倒下了。`, 'bad');
      } else {
        if (skill.knock) {
          const dir = ['line', 'pierce', 'fan'].includes(skill.shape.type) ? face : S.facing_of(origin, t);
          let nx = t.x, ny = t.y;
          for (let i = 0; i < skill.knock; i++) {
            if (!S.isFree(grid, nx + dir.dx, ny + dir.dy)) break;
            nx += dir.dx; ny += dir.dy;
          }
          if (nx !== t.x || ny !== t.y) {
            S.moveUnit(grid, t.id, nx, ny);
            t.x = nx; t.y = ny;
            hit.knockTo = { x: nx, y: ny };
          }
        }
        if (timeline.unit(t.id).charging !== null) {
          const p = pending.get(timeline.unit(t.id).charging);
          if (skill.interrupt || SKILLS[p.skillId].fragile) hit.interrupted = interruptCharge(t, att);
        }
      }
      hits.push(hit);
      log(`${att.name} 的〈${skill.name}〉${describeHit(t, dmg)} ${t.name}${killed ? '' : ''}。`, att.team === 'P' ? 'good' : 'bad');
    }
    if (!hits.length && !locked) log(`${att.name} 使出〈${skill.name}〉，落了空。`);
    emit({ type: 'strike', actor: att.id, skillId: skill.id, skillName: skill.name, shape: skill.shape.type, cells, facing: face, origin, locked, hits, dodged });
    checkOver();
  }

  function checkOver() {
    if (over) return;
    if (!alive('E').length) over = 'win';
    else if (!alive('P').length || !lead().alive) over = 'lose';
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
      const path = S.find_path(grid, posOf(u), moveTo, foesOf(u).map(posOf), { movePoints: u.move });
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
      const releaseTick = timeline.clock + skill.windup;
      const eid = timeline.declare(u.id, { windup: skill.windup, payload: { skillId } });
      const p = { id: eid, actor: u.id, skillId, cells, origin, facing: face, startTick: timeline.clock, releaseTick, dodged: new Set() };
      pending.set(eid, p);
      emit({ type: 'declare', actor: u.id, skillId, skillName: skill.name, cells, facing: face, origin, windup: skill.windup, eventId: eid });
      log(`${u.name} 蓄力〈${skill.name}〉！地上亮起紅區。`, 'warn');
      const foe = foesOf(u);
      if (cfg.autoPause && u.team === 'E' && foe.some((f) => f.lead && cells.some((c) => c.x === f.x && c.y === f.y))) {
        setPaused(true, 'auto');
        emit({ type: 'autopause', actor: u.id, skillName: skill.name });
      }
    } else {
      strike(u, skill, cells, face);
    }
  }

  // ---------- 玩家操作（褚六） ----------
  const leadReady = () => { const u = lead(); return u && u.alive && !over && timeline.unit(u.id).ready ? u : null; };
  function playerMove(to) {
    const u = leadReady();
    if (!u || u.moved) return false;
    const path = S.find_path(grid, posOf(u), to, foesOf(u).map(posOf), { movePoints: u.move });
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
    act(u, { skillId, aim });
    return true;
  }
  /** 點到敵人：在範圍內就直接打；否則（若還沒移動）走到旁邊再打。 */
  function playerAttackTarget(targetId) {
    const u = leadReady();
    const t = units.get(targetId);
    if (!u || !t || !t.alive || t.team === u.team) return false;
    if (S.cheb(u, t) <= 1) return playerAct('basic', posOf(t));
    if (u.moved) return false;
    const foes = foesOf(u).map(posOf);
    const cand = S.move_range(grid, posOf(u), u.move, foes).filter((c) => c.cost > 0 && S.cheb(c, t) <= 1)
      .sort((a, b) => a.cost - b.cost || S.manhattan(a, t) - S.manhattan(b, t));
    if (!cand.length) return false;
    act(u, { moveTo: cand[0], skillId: 'basic', aim: posOf(t) });
    return true;
  }
  function playerWait() {
    const u = leadReady();
    if (!u) return false;
    act(u, {});
    return true;
  }

  // ---------- AI（隊友、敵人共用；規則＝漢家的「打最多人」＋避開危險區） ----------
  function plan(u) {
    const foes = foesOf(u);
    const allies = alive(u.team).filter((a) => a.id !== u.id);
    const danger = new Set([...dangerFor(u.team).keys()]);
    const reach = S.move_range(grid, posOf(u), u.move, foes.map(posOf));
    const dirs = [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 }];
    let best = null;
    for (const tile of reach) {
      const tDanger = danger.has(S.keyOf(tile)) ? 1 : 0;
      for (const sid of u.skills) {
        if (!canUse(u, sid)) continue;
        const sk = SKILLS[sid];
        const aims = sk.shape.type === 'single' ? foes.map(posOf) : sk.aim === 'self' ? [null] : dirs;
        for (const aim of aims) {
          const cells = cellsFor(sk, tile, aim);
          if (!cells.length) continue;
          const inCells = (o) => cells.some((c) => c.x === o.x && c.y === o.y);
          const e = foes.filter(inCells).length;
          const a = allies.filter(inCells).length;
          if (!e) continue;
          const score = e * 10 - a * 14 + sk.power * 2 + (sk.pref ?? 0) - tDanger * 18 - tile.cost * 0.1 + rng() * 0.5;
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
    const still = [...p.dodged].filter((id) => { const u = units.get(id); return u.alive && !p.cells.some((c) => c.x === u.x && c.y === u.y); });
    log(`${att.name} 的〈${skill.name}〉落下！`, 'warn');
    strike(att, skill, p.cells, p.facing, { locked: true, dodged: still, origin: p.origin });
    for (const id of still) {
      emit({ type: 'dodge', id });
      log(`${units.get(id).name} 閃過了！`, 'good');
    }
  }
  function advance() {
    if (over) return [];
    const events = timeline.tick();
    for (const e of events) {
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
      if (timeline.unit(u.id).ready) aiAct(u);
    }
    // 隊友（非褚六）被蓋進危險區、落地在即時，會自己用插隊閃一下
    for (const u of alive('P')) {
      if (u.lead || over) continue;
      const th = threatsOn(u);
      if (th.length && timeline.unit(u.id).reactions > 0 && Math.min(...th.map((p) => p.releaseTick - timeline.clock)) <= 6) {
        const o = dodgeOptions(u.id);
        if (o.length) doDodge(u, { x: o[0].x, y: o[0].y });
      }
    }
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
    const p = pending.get(eid);
    timeline.cancelRelease(eid);
    pending.delete(eid);
    void p;
  }

  log('三對三，十乘七的院場。蔣在對面，手裡拖著一根鐵撬。');
  return {
    on: (f) => listeners.push(f),
    advance, setPaused, units, grid, timeline, pending, SKILLS, cfg,
    get over() { return over; },
    get paused() { return timeline.isPaused(); },
    get pausedBy() { return pausedBy; },
    lead, leadReady, alive, foesOf, dangerFor, isThreatened, threatsOn, canUse, aimCells,
    moveOptions, dodgeOptions, playerMove, playerAct, playerAttackTarget, playerWait, playerDodge,
    debugPlace, debugDeclare, debugCancel,
  };
}
