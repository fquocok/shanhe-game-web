// view/battle-view.js — ATB 戰鬥畫面（Canvas 棋盤、輸入、動畫）。Stage B 從沙盒 app.js 抽出。
// 規則全部在 core/engine.js；這裡只訂閱 BattleEvent v1 並畫出來。不顯示任何血量／傷害數字
// （「數值」開關只在開發頻道，按鈕帶 data-dev）。
// 用法：const view = mountBattleView({ dev, onRestart }); enterBattle(inv, { driver: view.driver, battleOptions: view.battleOptions, ... })
import { COLS, ROWS, keyOf, facing_of } from '../core/spatial.js';
import { drawFigure } from './figure.js';
// Stage C1：技能卡（蓄力／力道檔位／階位印／效果圖示／相對箭頭）、天賦徽章、四層外觀（缺圖退回墨線）。都不出數字。
import { SKILL_DEFS } from '../data/content.js';
import { skillCardView, compareIndicator, FORCE_BANDS } from '../data/cards.js';
import { resolveLookFor, loadLook } from './look.js';
// 浮字接力：每人（或畫面上相鄰的人）同時只顯示一個字，前一個淡出消失後下一個才跳出來；水平位置夾在棋盤內不被切掉。
import { floatLook } from './float-queue.js';
// 戰鬥字幕三軌（2026-12-14）：招式＝側上方鋸齒喊招氣泡／閃過・招架・破防・打斷＝身側粗字／天賦・狀態＝頭頂接力。三軌各排各的、互不疊。
import { createCombatText, skillLook, actionLook, channelFont, bubbleSize, layoutCombatText, jaggedBubblePoints, hasDigits, separateRects } from './combat-text.js';
const SKILL_DEF = new Map(SKILL_DEFS.map((s) => [s.skill_id, s]));
const TRIGGER_TEXT = { on_battle_start: '開戰時', on_declare: '起手時', on_dodge: '閃身時', on_interrupt: '打斷時', on_release: '落招時', on_hit_landed: '命中時', on_hit_taken: '受擊時', on_ally_down: '同伴倒下時', on_callout: '喊招時' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

const TEMPLATE = `<div id="atb-app">
  <header id="atb-top">
    <b class="title" id="atb-title">戰鬥</b>
    <span class="grow"></span>
    <button id="atb-btnSpeed" class="mini" title="戰鬥速度">速度 中</button>
    <button id="atb-btnAuto" class="mini on" title="敵人蓄力瞄準帶頭的人時自動暫停">自動暫停 開</button>
    <button id="atb-btnDebug" class="mini hidden" data-dev="1" title="開發頻道：顯示測試用數字">數值 關</button>
    <button id="atb-btnWithdraw" class="mini hidden" title="點到為止，不算戰敗">收手</button>
    <button id="atb-btnRestart" class="mini">重來</button>
    <button id="atb-btnHelp" class="mini">說明</button>
  </header>

  <div id="atb-stage">
    <canvas id="atb-board"></canvas>
    <div id="atb-banner"></div>
    <div id="atb-log" title="點一下展開戰報"></div>
    <div id="atb-aimBar" class="hidden">
      <button id="atb-btnConfirm" class="big go">施展</button>
      <button id="atb-btnCancel" class="big">取消</button>
    </div>
    <div id="atb-over" class="hidden"><div><h2 id="atb-overTitle"></h2><button id="atb-btnLeave" class="big go">收下結果</button> <button id="atb-btnAgain" class="big">重來</button></div></div>
    <div id="atb-tip" class="hidden" role="dialog"></div>
    <div id="atb-help" class="hidden">
      <div class="card">
        <h3>怎麼玩</h3>
        <p><b>集氣：</b>上方時間軸由左（現在）往右（未來）。綠圈是我方、藍黑圈是敵方，紅菱形是已經宣告、即將落地的招式。</p>
        <p><b>輪到帶頭的人：</b>金色光圈。點綠色空格移動；點敵人就走過去打；或按「招式」選一招再點方向／落點、按「施展」。不想動就「待機」。</p>
        <p><b>自動／手動：</b>右下角切換。自動時帶頭的人自己走位出招、自己閃身，阿禾也會自己喊招；隨時點格子或按回「手動」就接手。</p>
        <p><b>七種兵器：</b>劍可斜折、刀扇形削護架、槍貫穿並封路、拳突進擊退、暗器遠處延遲落點留標記、掌慢但透勁、棍繞身或前後掃。招式上寫著蓄力長短。</p>
        <p><b>預警：</b>敵人蓄力時，地上亮起紅區，越紅越近落地。落地時<em>仍站在紅區裡</em>的人才會被打中。敵人大招蓄力比較久。</p>
        <p><b>閃身：</b>輕功是每個人的身法：帶頭的人直線竄、老把式折角、刀客原地閃一步。人在紅區時按「閃身」再點淺綠格，不算正式回合，次數有限。隊友會自己閃。</p>
        <p><b>喊招：</b>阿禾不出手，只躲、看、算。敵人蓄力時按「喊招」，那片紅區描金，罩住的隊友多一次閃身、閃得更早、也更容易打斷。阿禾被紅區掃到不會受傷，只會記一筆帳：這一輪喊不出來，離她最近的隊友回頭護她、慢一拍。</p>
        <p><b>戰術暫停：</b>時間停住，仍可下指令。手動時，敵人蓄力瞄準帶頭的人會自動暫停。</p>
        <button id="atb-btnHelpClose" class="big go">知道了</button>
      </div>
    </div>
  </div>

  <div id="atb-hud">
    <div id="atb-party"></div>
    <div class="bars"><span>氣血</span><div class="bar hp"><i id="atb-hpFill"></i></div><span>內力</span><div class="bar qi"><i id="atb-qiFill"></i></div><span id="atb-reactPips" title="閃身次數"></span></div>
    <div id="atb-skills" class="hidden"></div>
  </div>

  <footer id="atb-actions">
    <button id="atb-btnPause" class="act">暫停</button>
    <button id="atb-btnDodge" class="act dodge" disabled>閃身</button>
    <button id="atb-btnCall" class="act call" disabled>喊招</button>
    <button id="atb-btnSkill" class="act">招式</button>
    <button id="atb-btnWait" class="act">待機</button>
    <button id="atb-btnAutoLead" class="act auto" title="帶頭的人自動戰鬥開關">手動</button>
  </footer>
</div>`;

export function mountBattleView(host = {}) {
const root = document.createElement('div');
root.className = 'atb-root';
root.innerHTML = TEMPLATE;
(host.mountEl || document.body).appendChild(root);
let alive = true;
let SKILLS = {};
let pendingLeave = null;
const $ = (id) => root.querySelector('#atb-' + id);
const leadName = () => (battle && battle.lead() ? battle.lead().name : '帶頭的人');
if (host.dev) $('btnDebug').classList.remove('hidden');
const canvas = $('board');
const ctx = canvas.getContext('2d');
const FONT = '"Noto Serif TC","Noto Serif CJK TC","PingFang TC","Microsoft JhengHei",serif';
const PAL = { paper: '#f1e6cd', paper2: '#e8dbb8', ink: '#2a2118', ink2: '#5a4a38', red: '#c8402b', jade: '#3f8f78', gold: '#d9a441', indigo: '#3a3f5c' };

let battle, vis, fx, ui, view;
let tps = 8, acc = 0, hitstop = 0, shake = 0, now = 0, lastBannerKey = '';
const SPEEDS = [[5, '慢'], [8, '中'], [13, '快']];
let speedIdx = 1;
let debug = false;
let autoLead = !!host.autoLead; // 帶頭的人自動戰鬥（重新開始也保留）
const later = [];
const schedule = (sec, fn) => later.push({ t: now + sec, fn });

// ---------- 初始化一場 ----------
function attach(b) {
  battle = b;
  SKILLS = b.SKILLS;
  $('title').textContent = b.encounterName || '戰鬥';
  $('btnWithdraw').classList.toggle('hidden', !b.allowWithdraw);
  vis = new Map();
  fx = { cells: [], bursts: [], text: createCombatText(), ghosts: [], arcs: [], trails: [] };
  ui = { mode: 'move', skill: null, aim: null };
  acc = 0; hitstop = 0; shake = 0;
  for (const u of battle.units.values()) {
    vis.set(u.id, {
      id: u.id, vx: u.x, vy: u.y, queue: [], cur: null, face: u.team === 'P' ? 1 : -1, walk: Math.random() * 6, walkAmt: 0,
      hpVis: 1, hpTrail: 1, qiVis: u.qiMax ? u.qi / u.qiMax : 0, crouch: 0, flash: 0, hurt: 0, dying: -1, charging: null, pinned: null, seed: Math.random() * 10,
    });
  }
  $('log').innerHTML = '';
  buildParty();
  for (const u of battle.units.values()) { // 四層外觀：沒交付或載入失敗的一律走墨線
    const v = vis.get(u.id);
    v.look = resolveLookFor(u.id);
    loadLook(v.look, { createImage: () => new Image(), base: new URL('../../', import.meta.url).href });
  }
  $('over').classList.add('hidden');
  $('aimBar').classList.add('hidden');
  $('skills').classList.add('hidden');
  battle.on(onEvent);
  battle.cfg.autoPause = $('btnAuto').classList.contains('on');
  onEvent({ type: 'log', text: b.intro || '', cls: '' });
  window.__atb = { leave: () => leave(), restart: () => host.onRestart && host.onRestart(), withdraw: () => battle.withdraw(), battle, vis, ui, fx, view: () => view, step: (n = 1) => { for (let i = 0; i < n; i++) battle.advance(); }, handleTap, setAuto, get hitstop() { return hitstop; } };
}
function setAuto(on) {
  autoLead = !!on;
  battle.setAutoLead(autoLead);
  if (autoLead) { ui.mode = 'move'; ui.skill = null; ui.aim = null; $('skills').classList.add('hidden'); }
  banner(autoLead ? `自動戰鬥：${leadName()}自己打、自己閃身（隨時可接手）` : `手動：輪到${leadName()}時由你下指令`, 'good', 2);
  syncButtons();
}

// ---------- 事件 → 動畫 ----------
const uname = (id) => battle.units.get(id).name;
function sgn(v) { return v === 0 ? 0 : Math.sign(v); }
function screenDirX(d) { return view.rotated ? d.dy : d.dx; } // 格子方向 → 螢幕左右
function setFace(v, d) { const sx = screenDirX(d); if (sx) v.face = sgn(sx); }

function onEvent(e) {
  switch (e.type) {
    case 'log': {
      const div = document.createElement('div');
      div.textContent = e.text; if (e.cls) div.className = e.cls;
      const box = $('log'); box.appendChild(div);
      while (box.children.length > 80) box.removeChild(box.firstChild);
      box.scrollTop = box.scrollHeight;
      break;
    }
    case 'move': {
      const v = vis.get(e.id);
      if (e.kind === 'dodge' || e.kind === 'lunge') {
        v.queue.length = 0; v.cur = null;
        const path = e.path.map((c) => ({ ...c }));
        path[0] = { x: v.vx, y: v.vy };
        v.queue.push({ type: 'dash', path, dur: e.kind === 'dodge' ? 0.16 + 0.07 * path.length : 0.16, dodge: e.kind === 'dodge' });
        v.pinned = null;
        if (e.kind === 'dodge') fx.trails.push({ id: e.id, path: e.path.map((c) => ({ ...c })), t0: now, team: battle.units.get(e.id).team });
      } else v.queue.push({ type: 'walk', path: e.path.map((c) => ({ ...c })), i: 0, f: 0 });
      break;
    }
    case 'declare': {
      const v = vis.get(e.actor);
      v.charging = { eventId: e.eventId, name: e.skillName };
      v.queue.push({ type: 'face', facing: e.facing });
      fx.cells.push({ kind: 'declare', cells: e.cells, t0: now, dur: 0.5 });
      break;
    }
    case 'autopause': {
      banner(`${e.skillName}！紅區罩住了${leadName()} — 按「閃身」或自己走位`, 'warn', 4);
      shake = 4;
      break;
    }
    case 'strike': onStrike(e); break;
    case 'reaction': {
      const v = vis.get(e.id);
      say('action', '閃身！', v, { tone: 'white' });
      if (e.styleName) say('skill', e.styleName + '！', v); // 身法名＝招式組氣泡
      break;
    }
    case 'callout': {
      const v = vis.get(e.id);
      say('skill', '喊招！', v);
      fx.bursts.push({ kind: 'ring', id: e.id, t0: now, dur: 0.6, color: PAL.gold });
      fx.cells.push({ kind: 'call', cells: battle.pending.get(e.eventId)?.cells ?? [], t0: now, dur: 0.7 });
      for (const id of e.allies) fx.bursts.push({ kind: 'ring', id, t0: now, dur: 0.5, color: PAL.gold });
      banner(`阿禾喊招！${battle.units.get(e.actor).name}的紅區描金了`, 'good', 1.8);
      break;
    }
    case 'aheHit': {
      const v = vis.get(e.id);
      v.crouch = 1.1;
      if (e.to) { v.queue.length = 0; v.cur = null; v.queue.push({ type: 'dash', path: [{ x: v.vx, y: v.vy }, e.to], dur: 0.25 }); }
      schedule(0.15, () => say('skill', `「${e.line}」`, v, { dur: 1.4 }));
      break;
    }
    case 'distracted': {
      const v = vis.get(e.id);
      schedule(0.35, () => say('status', '回頭', v, { color: '#c9b48a', size: 0.55, dur: 1.0 }));
      break;
    }
    case 'autoLead': syncButtons(); break;
    case 'dodge': {
      const v = vis.get(e.id);
      schedule(0.12, () => {
        say('action', '閃過！', v, { tone: 'white' });
        fx.bursts.push({ kind: 'ring', id: e.id, t0: now, dur: 0.5, color: PAL.gold });
      });
      break;
    }
    case 'interrupt': {
      const v = vis.get(e.id);
      v.charging = null;
      say('action', '打斷！', v, { tone: 'red' });
      fx.bursts.push({ kind: 'ring', id: e.id, t0: now, dur: 0.5, color: PAL.red });
      hitstop = Math.max(hitstop, 0.08);
      break;
    }
    case 'ready': {
      if (battle.lead() && e.id === battle.lead().id) banner(`輪到${leadName()}：點空格移動，點敵人攻擊`, 'good', 2.2);
      break;
    }
    case 'over': {
      $('overTitle').textContent = e.result === 'win' ? '勝' : e.result === 'withdrawn' ? '收手' : '敗';
      schedule(0.9, () => $('over').classList.remove('hidden'));
      break;
    }
    case 'pause': syncButtons(); break;
    case 'talent': {
      const v = vis.get(e.id);
      say('status', '〔' + e.name + '〕', v, { color: PAL.gold, size: 0.75, dur: 1.4 });
      fx.bursts.push({ kind: 'ring', id: e.id, t0: now, dur: 0.7, color: PAL.gold });
      if (e.target && e.target !== e.id) fx.bursts.push({ kind: 'ring', id: e.target, t0: now, dur: 0.7, color: PAL.gold });
      const chip = $('party').querySelector('[data-unit="' + e.id + '"]');
      if (chip) { chip.classList.remove('lit'); void chip.offsetWidth; chip.classList.add('lit'); schedule(1.3, () => chip.classList.remove('lit')); }
      break;
    }
  }
}

function onStrike(e) {
  const att = vis.get(e.actor);
  att.charging = null;
  // 一招喊一次：每次出招（含貼身連擊的第二下）都在出招者側上方彈一個鋸齒氣泡，同一人連續出招就一個接一個喊。
  if (e.skillName) say('skill', (e.combo ? '連招・' : '') + e.skillName + '！', att);
  const sdx = e.facing;
  const doImpact = () => {
    fx.cells.push({ kind: e.locked ? 'release' : 'hit', cells: e.cells, t0: now, dur: 0.38, shape: e.shape });
    fx.arcs.push({ actor: e.actor, shape: e.shape, facing: e.facing, t0: now, dur: 0.3, boss: battle.units.get(e.actor).boss, cells: e.cells });
    if (e.hits.length) { hitstop = Math.max(hitstop, e.locked ? 0.11 : 0.07); shake = Math.max(shake, e.locked ? 9 : 4); }
    for (const h of e.hits) {
      const tv = vis.get(h.id);
      tv.pinned = null;
      tv.flash = 1; tv.hurt = 0.35;
      tv.hpVis = h.hpFrac;
      fx.bursts.push({ kind: 'splat', id: h.id, t0: now, dur: 0.35 });
      if (h.shred) say('action', '破防！', tv, { tone: 'red' });
      const tag = h.pierce ? '透勁' : h.marked ? '標記' : h.markBonus ? '準' : '';
      if (tag) say('status', tag, tv, { color: h.marked || h.markBonus ? '#e88a6a' : '#f1e6cd', size: 0.6, dur: 0.9 });
      if (h.knockTo) say('status', '擊退', tv, { color: '#e8a14a', size: 0.6, dur: 0.9 });
      if (h.killed) tv.dying = 0;
      if (h.interrupted) tv.charging = null;
      if (h.knockTo) tv.queue.length = 0, (tv.cur = null);
    }
  };
  // 打擊落下前，被擊退的人先釘在原位，避免畫面比邏輯早動
  for (const h of e.hits) if (h.knockTo) vis.get(h.id).pinned = { x: h.from.x, y: h.from.y };
  att.queue.push({ type: 'swing', facing: e.facing, dur: e.locked ? 0.42 : 0.38, impactAt: 0.4, cb: doImpact, done: false });
  void sdx;
}

// channel：'skill'（鋸齒喊招氣泡）／'action'（身側粗字）／'status'（頭頂天賦與狀態）。含數字的字一律不顯示。
function say(channel, text, v, o = {}) {
  if (!text || hasDigits(text)) return;
  const p = cellCenter(v.vx, v.vy); // 以畫面上的格計算「相鄰」（手機轉直向時左右上下會換）
  fx.text.push(channel, { text, id: v.id, gx: p.x / view.cs, gy: p.y / view.cs, dur: o.dur, color: o.color ?? '#f1e6cd', size: o.size ?? 1, tone: o.tone, seed: Math.random() * 1000 + 1 }, now);
}

// ---------- 版面 ----------
function layout() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  const SH = Math.max(64, Math.min(74, H * 0.11)); // 64 起跳：時間軸底下要放兩排招式名
  const availH = H - SH - (W < 600 ? 84 : 66); // 底下留給戰報
  const rotated = W < 600 && W < availH * 0.85;
  const cols = rotated ? ROWS : COLS, rows = rotated ? COLS : ROWS;
  const cs = Math.floor(Math.min(W / cols, availH / rows));
  const ox = Math.round((W - cs * cols) / 2);
  const oy = Math.round(SH + 8 + Math.max(0, (availH - cs * rows) / 2));
  view = { W, H, dpr, SH, rotated, cs, ox, oy, cols, rows };
  root.style.setProperty('--bannerTop', `${SH + 6}px`);
}
const cellCenter = (gx, gy) => view.rotated
  ? { x: view.ox + (gy + 0.5) * view.cs, y: view.oy + (COLS - gx - 0.5) * view.cs }
  : { x: view.ox + (gx + 0.5) * view.cs, y: view.oy + (gy + 0.5) * view.cs };
function cellAt(px, py) {
  const cs = view.cs;
  if (view.rotated) {
    const gy = Math.floor((px - view.ox) / cs), gx = COLS - 1 - Math.floor((py - view.oy) / cs);
    return gx >= 0 && gx < COLS && gy >= 0 && gy < ROWS ? { x: gx, y: gy } : null;
  }
  const gx = Math.floor((px - view.ox) / cs), gy = Math.floor((py - view.oy) / cs);
  return gx >= 0 && gx < COLS && gy >= 0 && gy < ROWS ? { x: gx, y: gy } : null;
}
function tilePath(x, y, inset = 0) {
  const c = cellCenter(x, y), h = view.cs / 2 - inset;
  ctx.beginPath(); ctx.rect(c.x - h, c.y - h, h * 2, h * 2);
}

// ---------- 輸入 ----------
function handleTap(cell) {
  if (!cell || battle.over) return;
  const u = battle.lead();
  if (!u || !u.alive) return;
  if (ui.mode === 'dodge') {
    const ok = battle.dodgeOptions(u.id).some((c) => c.x === cell.x && c.y === cell.y);
    if (ok) battle.playerDodge(cell);
    ui.mode = 'move'; syncButtons();
    return;
  }
  const occId = battle.grid.occupied.get(keyOf(cell));
  const occ = occId ? battle.units.get(occId) : null;
  if (ui.mode === 'aim') {
    const sk = SKILLS[ui.skill];
    if (sk.aim === 'self') { if (occ && occ.id === u.id) confirmAim(); return; }
    if (sk.shape.type === 'single') {
      if (occ && occ.team !== u.team) { ui.aim = { x: cell.x, y: cell.y }; confirmAim(); }
      return;
    }
    if (ui.aim && ui.aim.x === cell.x && ui.aim.y === cell.y) { confirmAim(); return; }
    ui.aim = { x: cell.x, y: cell.y };
    syncButtons();
    return;
  }
  if (!battle.leadReady()) { banner(`${leadName()}還在集氣，等金色光圈亮起`, '', 1.4); return; }
  if (occ && occ.team !== u.team) {
    if (!battle.playerAttackTarget(occ.id)) banner('走不到那裡，或已經移動過了', '', 1.4);
  } else if (!occ) {
    if (!battle.playerMove(cell)) banner('那格走不到（敵人身邊會被攔住）', '', 1.4);
  }
}
function confirmAim() {
  if (!ui.skill) return;
  const ok = battle.playerAct(ui.skill, ui.aim);
  if (ok) { ui.mode = 'move'; ui.skill = null; ui.aim = null; $('skills').classList.add('hidden'); }
  else banner('這個方向打不到人／招式還不能用', '', 1.4);
  syncButtons();
}
canvas.addEventListener('pointerdown', (ev) => {
  const r = canvas.getBoundingClientRect();
  handleTap(cellAt(ev.clientX - r.left, ev.clientY - r.top));
});

function buildSkills() {
  const u = battle.lead();
  const box = $('skills'); box.innerHTML = '';
  const selCard = ui.skill && SKILL_DEF.get(ui.skill) ? skillCardView(SKILL_DEF.get(ui.skill)).player : null;
  for (const id of u.skills) {
    const sk = SKILLS[id];
    const def = SKILL_DEF.get(id);
    const card = def ? skillCardView(def).player : { name: sk.name, charge_label: sk.chargeName || '即出', force_band: '', tier_seal: '', tier_stage: '', tags: [] };
    const b = document.createElement('button');
    b.className = 'skill' + (ui.skill === id ? ' sel' : '');
    b.dataset.skill = id;
    const cd = battle.timeline.cooldownOf(u.id, id);
    const dots = '●'.repeat(Math.round(sk.cost / 20)) || '無耗';
    b.disabled = !battle.canUse(u, id) || !battle.leadReady();
    const state = cd > 0 ? '調息中' : u.qi < sk.cost ? '內力不足' : dots;
    // 相對箭頭：和目前選中的招比力道檔位（只給 ▲／—／▼，不給數字）；同一套元件之後給裝備用
    const cmp = selCard && ui.skill !== id && card.force_band ? compareIndicator(FORCE_BANDS.indexOf(card.force_band), FORCE_BANDS.indexOf(selCard.force_band), 0) : null;
    b.title = card.desc || card.name;
    b.innerHTML = '<span class="sk-head"><b class="sk-name">' + esc(card.name) + '</b>' + (card.tier_seal ? '<i class="seal" title="' + esc(card.tier_stage) + '">' + esc(card.tier_seal) + '</i>' : '') + '</span>'
      + '<span class="sk-meta"><em class="charge">' + esc(card.charge_label) + '</em>' + (card.force_band ? '<em class="band band-' + FORCE_BANDS.indexOf(card.force_band) + '">力道' + esc(card.force_band) + '</em>' : '') + (cmp ? '<em class="cmp ' + cmp.cls + '" title="比選中的招">' + cmp.arrow + esc(cmp.label) + '</em>' : '') + '</span>'
      + (card.tags.length ? '<span class="sk-tags">' + card.tags.map((t) => '<em class="tag tag-' + t.id + '">' + esc(t.label) + '</em>').join('') + '</span>' : '')
      + '<small>' + esc(state) + '</small>';
    b.addEventListener('click', () => {
      ui.mode = 'aim'; ui.skill = id; ui.aim = null; buildSkills(); syncButtons();
    });
    box.appendChild(b);
  }
}
/** 隊伍列：每人名牌＋鎖定天賦徽章；點一下看天賦（名稱、何時觸發、描述；沒有數字）。 */
function buildParty() {
  const box = $('party'); box.innerHTML = '';
  const members = [...battle.units.values()].filter((u) => u.team === 'P');
  box.classList.toggle('hidden', !members.some((u) => battle.talentOf && battle.talentOf(u.id)));
  for (const u of members) {
    const t = battle.talentOf ? battle.talentOf(u.id) : null;
    const b = document.createElement('button');
    b.className = 'chip' + (u.civ ? ' civ' : '') + (u.lead ? ' lead' : '');
    b.dataset.unit = u.id;
    b.innerHTML = '<b>' + esc(u.name) + '</b>' + (t ? '<span class="badge">' + esc(t.name) + '</span>' : '');
    if (t) b.addEventListener('click', () => {
      const tip = $('tip');
      const same = !tip.classList.contains('hidden') && tip.dataset.unit === u.id;
      tip.dataset.unit = u.id;
      tip.innerHTML = '<b>' + esc(u.name) + '・' + esc(t.name) + '</b><small>' + esc(TRIGGER_TEXT[t.trigger_icon] || '') + '發動・鎖定天賦</small><p>' + esc(t.desc) + '</p>';
      tip.classList.toggle('hidden', same);
    });
    box.appendChild(b);
  }
}
$('tip').addEventListener('click', () => $('tip').classList.add('hidden'));
$('btnSkill').addEventListener('click', () => {
  const box = $('skills');
  if (box.classList.contains('hidden')) { buildSkills(); box.classList.remove('hidden'); }
  else { box.classList.add('hidden'); ui.mode = 'move'; ui.skill = null; ui.aim = null; }
  syncButtons();
});
$('btnWait').addEventListener('click', () => { if (battle.playerWait()) { ui.mode = 'move'; syncButtons(); } });
$('btnPause').addEventListener('click', () => { battle.setPaused(!battle.paused, 'manual'); });
$('btnDodge').addEventListener('click', () => {
  const u = battle.lead();
  if (ui.mode === 'dodge') { // 再按一次＝自動選最佳落點
    const o = battle.dodgeOptions(u.id)[0];
    if (o) battle.playerDodge(o);
    ui.mode = 'move';
  } else ui.mode = 'dodge';
  syncButtons();
});
$('btnRestart').addEventListener('click', () => host.onRestart && host.onRestart());
$('btnAutoLead').addEventListener('click', () => setAuto(!autoLead));
$('btnCall').addEventListener('click', () => { if (battle.playerCallout()) syncButtons(); });
$('btnAgain').addEventListener('click', () => host.onRestart && host.onRestart());
$('btnLeave').addEventListener('click', () => leave());
$('btnWithdraw').addEventListener('click', () => { if (battle && battle.withdraw()) syncButtons(); });
$('btnConfirm').addEventListener('click', confirmAim);
$('btnCancel').addEventListener('click', () => { ui.mode = 'move'; ui.skill = null; ui.aim = null; $('skills').classList.add('hidden'); syncButtons(); });
$('log').addEventListener('click', () => $('log').classList.toggle('open'));
$('btnSpeed').addEventListener('click', () => { speedIdx = (speedIdx + 1) % SPEEDS.length; tps = SPEEDS[speedIdx][0]; $('btnSpeed').textContent = `速度 ${SPEEDS[speedIdx][1]}`; });
$('btnAuto').addEventListener('click', () => { const b = $('btnAuto'); b.classList.toggle('on'); b.textContent = `自動暫停 ${b.classList.contains('on') ? '開' : '關'}`; battle.cfg.autoPause = b.classList.contains('on'); });
$('btnDebug').addEventListener('click', () => { debug = !debug; $('btnDebug').classList.toggle('on', debug); $('btnDebug').textContent = `數值 ${debug ? '開' : '關'}`; });
$('btnHelp').addEventListener('click', () => $('help').classList.remove('hidden'));
$('btnHelpClose').addEventListener('click', () => $('help').classList.add('hidden'));
const onKey = (e) => { if (e.code === 'Space' && battle && !battle.over) { e.preventDefault(); battle.setPaused(!battle.paused, 'manual'); } };
window.addEventListener('keydown', onKey);

function syncButtons() {
  const u = battle.lead();
  const pb = $('btnPause');
  pb.textContent = battle.paused ? '▶ 繼續' : '暫停';
  pb.classList.toggle('on', battle.paused);
  const th = u && u.alive && battle.isThreatened(u.id);
  const reacts = u ? battle.timeline.unit(u.id).reactions : 0;
  const can = th && reacts > 0 && battle.dodgeOptions(u.id).length > 0 && !battle.over;
  const db = $('btnDodge');
  db.disabled = !can;
  db.classList.toggle('on', ui.mode === 'dodge');
  db.innerHTML = ui.mode === 'dodge' ? '閃身<small>再按自動選</small>' : '閃身';
  const a = battle.ahe();
  const cb = $('btnCall');
  cb.disabled = !battle.calloutReady();
  cb.innerHTML = `喊招<small>${!a ? '' : a.muted ? '記帳中' : a.calls > 0 ? '阿禾' : '下一輪'}</small>`;
  const ab = $('btnAutoLead');
  ab.classList.toggle('on', autoLead);
  ab.innerHTML = `${autoLead ? '自動' : '手動'}<small>${autoLead ? '點我接手' : '點我自動'}</small>`;
  $('btnWait').disabled = !battle.leadReady();
  $('btnSkill').classList.toggle('on', !$('skills').classList.contains('hidden'));
  const aiming = ui.mode === 'aim';
  $('aimBar').classList.toggle('hidden', !aiming);
  const sk = ui.skill ? SKILLS[ui.skill] : null;
  $('btnConfirm').classList.toggle('hidden', !(aiming && sk && (sk.aim === 'self' || ui.aim)));
  $('btnConfirm').textContent = sk ? `施展〈${sk.name}〉` : '施展';
  if (!$('skills').classList.contains('hidden')) buildSkills();
  cb.classList.toggle('hidden', !a);
  $('btnWithdraw').disabled = !!battle.over;
}

let bannerTimer = 0;
function banner(text, cls = '', sec = 2) {
  const b = $('banner');
  b.textContent = text; b.className = `show ${cls}`;
  bannerTimer = now + sec;
}

// ---------- 更新 ----------
function updateUnit(v, dt) {
  const u = battle.units.get(v.id);
  v.flash = Math.max(0, v.flash - dt * 4);
  v.hurt = Math.max(0, v.hurt - dt);
  v.crouch = Math.max(0, (v.crouch ?? 0) - dt);
  v.hpTrail += (v.hpVis - v.hpTrail) * Math.min(1, dt * 2.2);
  if (u.qiMax) v.qiVis += (u.qi / u.qiMax - v.qiVis) * Math.min(1, dt * 5);
  if (v.dying >= 0) { v.dying += dt * 1.6; return; }
  if (!u.alive && v.dying < 0 && !v.cur && !v.queue.some((q) => q.type === 'swing')) { /* 等 cb 觸發 dying */ }
  v.anim = 'idle'; v.animT = 0; v.walkAmt = 0;
  if (!v.cur && v.queue.length) v.cur = v.queue.shift();
  const q = v.cur;
  if (q) {
    if (q.type === 'face') { setFace(v, q.facing); v.cur = null; }
    else if (q.type === 'walk') {
      const speed = 5.2; // 格/秒
      let rem = speed * dt;
      v.anim = 'walk'; v.walkAmt = 1;
      v.walk += dt * 11;
      while (rem > 0 && q.i < q.path.length - 1) {
        const a = q.path[q.i], b = q.path[q.i + 1];
        const seg = 1 - q.f;
        const step = Math.min(seg, rem);
        q.f += step; rem -= step;
        v.vx = a.x + (b.x - a.x) * q.f; v.vy = a.y + (b.y - a.y) * q.f;
        setFace(v, { dx: b.x - a.x, dy: b.y - a.y });
        if (q.f >= 0.999) { q.i++; q.f = 0; }
      }
      if (q.i >= q.path.length - 1) { const e = q.path[q.path.length - 1]; v.vx = e.x; v.vy = e.y; v.cur = null; }
    } else if (q.type === 'dash') {
      q.t = (q.t ?? 0) + dt / q.dur;
      const k = Math.min(1, q.t), e = k * k * (3 - 2 * k);
      const P = q.path, segs = P.length - 1;
      const sp = Math.min(segs - 1e-6, e * segs), si = Math.floor(sp), sf = sp - si;
      const A = P[si], B = P[si + 1];
      v.vx = A.x + (B.x - A.x) * sf; v.vy = A.y + (B.y - A.y) * sf;
      if (k >= 1) { v.vx = P[segs].x; v.vy = P[segs].y; }
      v.anim = 'dash'; v.animT = k;
      setFace(v, { dx: Math.sign(B.x - A.x), dy: Math.sign(B.y - A.y) });
      if (!q.last || now - q.last > (q.dodge ? 0.02 : 0.03)) { q.last = now; fx.ghosts.push({ id: v.id, x: v.vx, y: v.vy, t0: now, face: v.face }); }
      if (k >= 1) v.cur = null;
    } else if (q.type === 'swing') {
      q.t = (q.t ?? 0) + dt / q.dur;
      v.anim = 'swing'; v.animT = q.t;
      if (q.t === dt / q.dur) setFace(v, q.facing);
      if (!q.done && q.t >= q.impactAt) { q.done = true; q.cb(); }
      if (q.t >= 1) v.cur = null;
    }
  }
  if (!v.cur) {
    if (v.pinned) { /* 位置釘住，等待打擊落下 */ }
    else if (!u.alive) {/* 倒下者留在原地 */}
    else {
      const k = Math.min(1, dt * 14);
      v.vx += (u.x - v.vx) * k; v.vy += (u.y - v.vy) * k;
    }
    if (v.charging && u.alive) v.anim = 'windup';
  }
  if (v.hurt > 0 && v.anim === 'idle') v.anim = 'hurt';
}

function update(dt) {
  now += dt;
  for (let i = later.length - 1; i >= 0; i--) if (now >= later[i].t) { const f = later[i].fn; later.splice(i, 1); f(); }
  if (hitstop > 0) { hitstop -= dt; }
  else {
    if (!battle.paused && !battle.over && !document.hidden) {
      acc += dt * tps;
      let guard = 8;
      while (acc >= 1 && guard--) { acc -= 1; battle.advance(); }
      if (guard <= 0) acc = 0;
    }
    for (const v of vis.values()) updateUnit(v, dt);
  }
  shake = Math.max(0, shake - dt * 30);
  fx.cells = fx.cells.filter((c) => now - c.t0 < c.dur + (c.kind === 'declare' ? 0 : 0));
  fx.bursts = fx.bursts.filter((b) => now - b.t0 < b.dur);
  fx.text.update(now);
  fx.ghosts = fx.ghosts.filter((g) => now - g.t0 < 0.55);
  fx.trails = fx.trails.filter((g) => now - g.t0 < 0.7);
  fx.arcs = fx.arcs.filter((a) => now - a.t0 < a.dur);
  if (bannerTimer && now > bannerTimer) { $('banner').className = ''; bannerTimer = 0; }
  contextBanner();
  hud();
}

let lastHudKey = '';
function hud() {
  const u = battle.lead();
  if (!u) return;
  $('hpFill').style.width = `${Math.max(0, (u.hp / u.hpMax) * 100)}%`;
  $('qiFill').style.width = `${(u.qi / u.qiMax) * 100}%`;
  const tu = battle.timeline.unit(u.id);
  const a = battle.ahe();
  const key = [a?.calls, a?.muted, battle.calloutReady(), autoLead, tu.reactions, battle.paused, battle.isThreatened(u.id), battle.leadReady() ? 1 : 0, ui.mode, ui.aim?.x, ui.aim?.y, battle.over].join('|');
  if (key !== lastHudKey) { lastHudKey = key; $('reactPips').textContent = '閃身' + '◆'.repeat(tu.reactions) + '◇'.repeat(tu.reactionMax - tu.reactions); syncButtons(); }
}
function contextBanner() {
  if (bannerTimer) return;
  const u = battle.lead();
  if (!u || battle.over) return;
  let text = '', cls = '';
  if (battle.paused) { text = battle.pausedBy === 'auto' ? '自動暫停中：可以先下指令，再按「繼續」' : '戰術暫停中（仍可下指令）'; cls = ''; }
  else if (ui.mode === 'dodge') { text = '點亮起的淺綠格閃開'; cls = 'good'; }
  else if (ui.mode === 'aim') { text = SKILLS[ui.skill].aim === 'self' ? `點自己或按「施展」放出〈${SKILLS[ui.skill].name}〉` : SKILLS[ui.skill].shape.type === 'single' ? '點要打的敵人' : ui.aim ? '再點一次同格或按「施展」' : '點一個方向（落點會亮起）'; cls = 'good'; }
  else if (battle.isThreatened(u.id) && !autoLead) { text = '紅區在腳下！按「閃身」或走位'; cls = 'warn'; }
  else if (autoLead) { text = `自動戰鬥中：${leadName()}自己打（按「手動」接手）`; cls = ''; }
  else if (battle.leadReady()) { text = u.moved ? '已移動：點敵人攻擊、選「招式」或「待機」' : `輪到${leadName()}：點空格移動，點敵人攻擊`; cls = 'good'; }
  const b = $('banner');
  const k = text + cls;
  if (k !== lastBannerKey) { lastBannerKey = k; b.textContent = text; b.className = text ? `show ${cls}` : ''; }
}

// ---------- 繪製 ----------
function render() {
  const c = ctx;
  c.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  c.clearRect(0, 0, view.W, view.H);
  drawBackdrop(c);
  drawStrip(c);
  c.save();
  if (shake > 0.1) c.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  drawBoard(c);
  drawZones(c);
  drawOverlays(c);
  drawUnits(c);
  drawEffects(c);
  c.restore();
  drawCombatText(c);
}

function drawBackdrop(c) {
  const g = c.createLinearGradient(0, 0, 0, view.H);
  g.addColorStop(0, '#f6edd6'); g.addColorStop(1, '#eadcb9');
  c.fillStyle = g; c.fillRect(0, 0, view.W, view.H);
  // 遠山（淡墨）
  c.fillStyle = 'rgba(42,33,24,.06)';
  const by = view.SH + 26;
  c.beginPath(); c.moveTo(0, by + 40);
  for (let i = 0; i <= 8; i++) c.lineTo((view.W / 8) * i, by - 8 - ((i * 37) % 5) * 7 - (i % 2) * 14);
  c.lineTo(view.W, by + 60); c.lineTo(0, by + 60); c.fill();
}

function drawBoard(c) {
  const { cs } = view;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    tilePath(x, y);
    c.fillStyle = (x + y) % 2 ? 'rgba(232,219,184,.78)' : 'rgba(244,234,208,.78)';
    c.fill();
    c.strokeStyle = 'rgba(42,33,24,.22)'; c.lineWidth = 1; c.stroke();
  }
  // 墨框
  const tl = cellCenter(0, 0), br = cellCenter(COLS - 1, ROWS - 1);
  const x0 = Math.min(tl.x, br.x) - cs / 2, y0 = Math.min(tl.y, br.y) - cs / 2;
  const w = view.cols * cs, h = view.rows * cs;
  c.strokeStyle = PAL.ink; c.lineWidth = 3; c.strokeRect(x0 - 1, y0 - 1, w + 2, h + 2);
  c.strokeStyle = 'rgba(42,33,24,.35)'; c.lineWidth = 1; c.strokeRect(x0 - 5, y0 - 5, w + 10, h + 10);
}

function hatch(c, x, y, size, a) {
  c.save();
  c.beginPath(); c.rect(x - size / 2, y - size / 2, size, size); c.clip();
  c.strokeStyle = `rgba(120,20,10,${a})`; c.lineWidth = 2;
  for (let i = -size; i < size * 2; i += 9) { c.beginPath(); c.moveTo(x - size / 2 + i, y + size / 2); c.lineTo(x - size / 2 + i + size, y - size / 2); c.stroke(); }
  c.restore();
}

function drawZones(c) {
  const pulse = 0.5 + 0.5 * Math.sin(now * 7);
  const clk = battle.timeline.clock + (battle.paused ? 0 : acc);
  // 封路（槍尖前方）
  for (const z of battle.zones) {
    if (z.until <= battle.timeline.clock) continue;
    const ally = z.team === 'P';
    for (const cell of z.cells) {
      tilePath(cell.x, cell.y, 4);
      c.fillStyle = ally ? 'rgba(58,63,92,.16)' : 'rgba(140,40,20,.14)'; c.fill();
      c.setLineDash([5, 4]); c.strokeStyle = ally ? 'rgba(58,63,92,.8)' : 'rgba(140,40,20,.8)'; c.lineWidth = 2; c.stroke(); c.setLineDash([]);
      const cc = cellCenter(cell.x, cell.y);
      c.font = `700 ${view.cs * 0.28}px ${FONT}`; c.textAlign = 'center'; c.fillStyle = ally ? 'rgba(58,63,92,.85)' : 'rgba(140,40,20,.85)';
      c.fillText('封', cc.x, cc.y + view.cs * 0.1);
    }
  }
  for (const p of battle.pending.values()) {
    const prog = Math.min(1, (clk - p.startTick) / (p.releaseTick - p.startTick));
    const mine = battle.units.get(p.actor)?.team === 'P';
    for (const cell of p.cells) {
      tilePath(cell.x, cell.y, 1);
      const a = 0.16 + 0.42 * prog + 0.12 * pulse * prog;
      c.fillStyle = mine ? `rgba(70,110,180,${a * 0.7})` : `rgba(214,70,36,${a})`; c.fill();
      const cc = cellCenter(cell.x, cell.y);
      if (!mine) hatch(c, cc.x, cc.y, view.cs - 2, 0.12 + 0.3 * prog);
      c.strokeStyle = mine ? 'rgba(40,70,140,.8)' : `rgba(160,30,14,${0.5 + 0.4 * pulse * prog})`; c.lineWidth = 2; tilePath(cell.x, cell.y, 2); c.stroke();
      if (p.called) { c.strokeStyle = PAL.gold; c.lineWidth = 3.5; tilePath(cell.x, cell.y, 3); c.stroke(); }
    }
    if (p.castTick < p.releaseTick && clk >= p.castTick) {
      const k = Math.min(1, (clk - p.castTick) / (p.releaseTick - p.castTick));
      const o = cellCenter(p.origin.x, p.origin.y), tg = p.aim ? cellCenter(p.aim.x, p.aim.y) : o;
      const x = o.x + (tg.x - o.x) * k, y = o.y + (tg.y - o.y) * k - Math.sin(k * Math.PI) * view.cs * 0.8;
      c.fillStyle = PAL.ink; c.beginPath(); c.arc(x, y, Math.max(3, view.cs * 0.07), 0, Math.PI * 2); c.fill();
    }
  }
}

function drawOverlays(c) {
  const u = battle.lead();
  if (!u || battle.over) return;
  const ready = battle.leadReady();
  // 敵人控制領域（輕微標示）
  if (ready && ui.mode === 'move') {
    c.fillStyle = 'rgba(217,164,65,.10)';
    for (const f of battle.foesOf(u)) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = f.x + dx, y = f.y + dy;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS || (dx === 0 && dy === 0)) continue;
      tilePath(x, y, 3); c.fill();
    }
    for (const o of battle.moveOptions(u.id)) {
      tilePath(o.x, o.y, 3); c.fillStyle = 'rgba(63,143,120,.22)'; c.fill();
      c.strokeStyle = 'rgba(63,143,120,.55)'; c.lineWidth = 1.5; c.stroke();
    }
    // 站著可以直接打的敵人
    for (const f of battle.foesOf(u)) if (Math.max(Math.abs(f.x - u.x), Math.abs(f.y - u.y)) <= 1) { tilePath(f.x, f.y, 3); c.strokeStyle = PAL.gold; c.lineWidth = 3; c.stroke(); }
  }
  if (ui.mode === 'dodge') {
    const opts = battle.dodgeOptions(u.id);
    opts.forEach((o, i) => {
      tilePath(o.x, o.y, 3); c.fillStyle = 'rgba(110,200,170,.42)'; c.fill();
      c.strokeStyle = i === 0 ? PAL.gold : 'rgba(40,120,95,.9)'; c.lineWidth = i === 0 ? 3.5 : 2; c.stroke();
    });
  }
  if (ui.mode === 'aim' && ui.skill) {
    const sk = SKILLS[ui.skill];
    const origin = { x: u.x, y: u.y };
    const show = (cells, a, stroke) => cells.forEach((q) => { tilePath(q.x, q.y, 3); c.fillStyle = `rgba(63,110,170,${a})`; c.fill(); if (stroke) { c.strokeStyle = 'rgba(40,80,140,.9)'; c.lineWidth = 2; c.stroke(); } });
    if (sk.ranged) {
      const reach = [];
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const d = Math.abs(x - u.x) + Math.abs(y - u.y); if (d >= sk.ranged.min && d <= sk.ranged.max) reach.push({ x, y }); }
      show(reach, 0.1, false);
      if (ui.aim) show(battle.aimCells(ui.skill, ui.aim), 0.4, true);
    } else if (sk.shape.type === 'single') {
      for (const f of battle.foesOf(u)) if (Math.max(Math.abs(f.x - u.x), Math.abs(f.y - u.y)) <= (sk.reach ?? 1)) show([f], 0.35, true);
    } else if (sk.aim === 'self') show(battle.aimCells(ui.skill, null), 0.35, true);
    else {
      const four = [[1, 0], [-1, 0], [0, 1], [0, -1]].flatMap(([dx, dy]) => battle.aimCells(ui.skill, { x: origin.x + dx, y: origin.y + dy }));
      show(four, 0.1, false);
      if (ui.aim) show(battle.aimCells(ui.skill, ui.aim), 0.4, true);
    }
  }
  if (ready) { // 輪到褚六：金色光圈
    const cc = cellCenter(vis.get(u.id).vx, vis.get(u.id).vy);
    c.strokeStyle = PAL.gold; c.lineWidth = 3; c.globalAlpha = 0.6 + 0.4 * Math.sin(now * 6);
    c.beginPath(); c.ellipse(cc.x, cc.y + view.cs * 0.36, view.cs * 0.38, view.cs * 0.12, 0, 0, Math.PI * 2); c.stroke();
    c.globalAlpha = 1;
  }
}

function unitPx(v) { return cellCenter(v.vx, v.vy); }

function drawUnits(c) {
  const order = [...vis.values()].sort((a, b) => unitPx(a).y - unitPx(b).y);
  // 閃身墨痕
  for (const tr of fx.trails) {
    const k = (now - tr.t0) / 0.7;
    c.save(); c.globalAlpha = 0.55 * (1 - k); c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = tr.team === 'P' ? '#3f8f78' : '#4a4658'; c.lineWidth = view.cs * 0.14 * (1 - k * 0.5);
    c.beginPath();
    tr.path.forEach((q, i) => { const p = cellCenter(q.x, q.y); const y = p.y + view.cs * 0.1; if (i) c.lineTo(p.x, y); else c.moveTo(p.x, y); });
    c.stroke(); c.restore();
  }
  // 殘影（輕功）
  for (const g of fx.ghosts) {
    const u = battle.units.get(g.id), v = vis.get(g.id);
    const p = cellCenter(g.x, g.y);
    const a = 0.42 * (1 - (now - g.t0) / 0.55);
    drawFigure(c, { face: g.face, walk: 0, walkAmt: 0, pose: 'dash', alpha: a, team: u.team, weapon: u.weapon, boss: u.boss, lead: u.lead, civ: u.civ, seed: v.seed, now }, p.x, p.y + view.cs * 0.4, view.cs * 0.92, v.look);
  }
  for (const v of order) {
    const u = battle.units.get(v.id);
    const p = unitPx(v);
    const feet = p.y + view.cs * 0.4;
    const s = view.cs * 0.94;
    let pose = v.anim ?? 'idle';
    let charge = 0;
    if (v.dying >= 0) pose = 'dead';
    else if (v.charging) {
      const pe = battle.pending.get(v.charging.eventId);
      if (pe) charge = Math.min(1, (battle.timeline.clock + acc - pe.startTick) / (pe.releaseTick - pe.startTick));
      if (pose === 'idle' || pose === 'hurt') pose = 'windup';
    }
    const t = pose === 'swing' ? v.animT : pose === 'dead' ? v.dying : 0;
    // 蓄力圈（腳下進度環）
    if (v.charging && v.dying < 0) {
      c.strokeStyle = 'rgba(42,33,24,.25)'; c.lineWidth = 5;
      c.beginPath(); c.ellipse(p.x, feet, view.cs * 0.42, view.cs * 0.15, 0, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = PAL.red; c.lineWidth = 5;
      c.beginPath(); c.ellipse(p.x, feet, view.cs * 0.42, view.cs * 0.15, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * charge); c.stroke();
    }
    if (u.civ && v.crouch > 0 && pose !== 'dash') pose = 'crouch';
    drawFigure(c, { face: v.face, walk: v.walk, walkAmt: v.walkAmt, pose, t, charge, flash: v.flash, alpha: 1, team: u.team, weapon: u.weapon, boss: u.boss, lead: u.lead, civ: u.civ, seed: v.seed, now }, p.x, feet, u.civ ? s * 0.86 : s, v.look);
    if (v.dying >= 0 && v.dying > 1) continue;
    if (u.civ) { // 阿禾：沒有血條，只有名牌和「喊」記號
      c.font = `700 ${Math.max(10, view.cs * 0.2)}px ${FONT}`; c.textAlign = 'center';
      c.lineWidth = 3; c.strokeStyle = 'rgba(241,230,205,.9)'; c.fillStyle = '#7a4a1e';
      c.strokeText(u.name, p.x, feet + view.cs * 0.2); c.fillText(u.name, p.x, feet + view.cs * 0.2);
      const ready = u.calls > 0 && !u.muted;
      const ty = feet - s * 0.95;
      c.beginPath(); c.arc(p.x, ty, view.cs * 0.13, 0, Math.PI * 2);
      c.fillStyle = ready ? PAL.gold : 'rgba(42,33,24,.25)'; c.fill();
      c.fillStyle = ready ? PAL.ink : 'rgba(241,230,205,.9)'; c.font = `900 ${view.cs * 0.16}px ${FONT}`; c.fillText('喊', p.x, ty + view.cs * 0.055);
      if (battle.isThreatened(u.id)) {
        c.font = `900 ${view.cs * 0.3}px ${FONT}`; c.fillStyle = PAL.red; c.strokeStyle = '#fff'; c.lineWidth = 3;
        const bounce = Math.abs(Math.sin(now * 8)) * 4;
        c.strokeText('！', p.x + view.cs * 0.3, ty - bounce); c.fillText('！', p.x + view.cs * 0.3, ty - bounce);
      }
      continue;
    }
    // 血條／內力條／名牌
    const bw = view.cs * 0.62, bx = p.x - bw / 2, by = feet - s * (u.boss ? 1.18 : 1.03) - 4;
    c.fillStyle = 'rgba(42,33,24,.75)'; c.fillRect(bx - 1, by - 1, bw + 2, 7);
    c.fillStyle = 'rgba(255,255,255,.55)'; c.fillRect(bx, by, bw * v.hpTrail, 5);
    c.fillStyle = u.team === 'P' ? '#4fae8d' : '#d4533a'; c.fillRect(bx, by, bw * v.hpVis, 5);
    for (let gi = 0; gi < (u.guard ?? 0); gi++) { c.fillStyle = '#8a7a5a'; c.strokeStyle = PAL.ink; c.lineWidth = 1; c.fillRect(bx - 9 - gi * 7, by - 1, 5, 9); c.strokeRect(bx - 9 - gi * 7, by - 1, 5, 9); }
    if (u.markedUntil > battle.timeline.clock) { c.strokeStyle = '#c8402b'; c.lineWidth = 2; c.beginPath(); c.arc(bx + bw + 8, by + 3, 5, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.arc(bx + bw + 8, by + 3, 1.5, 0, Math.PI * 2); c.stroke(); }
    if (u.qiMax > 0) { c.fillStyle = 'rgba(42,33,24,.6)'; c.fillRect(bx - 1, by + 6, bw + 2, 4); c.fillStyle = '#6f8fc4'; c.fillRect(bx, by + 7, bw * v.qiVis, 2); }
    c.font = `700 ${Math.max(10, view.cs * 0.2)}px ${FONT}`; c.textAlign = 'center';
    c.lineWidth = 3; c.strokeStyle = 'rgba(241,230,205,.9)'; c.fillStyle = PAL.ink;
    c.strokeText(u.name, p.x, feet + view.cs * 0.2); c.fillText(u.name, p.x, feet + view.cs * 0.2);
    if (debug) {
      const tu = battle.timeline.unit(v.id);
      c.font = `10px monospace`; c.fillStyle = '#000'; c.fillText(`hp${u.hp} qi${u.qi} g${tu.gauge}`, p.x, by - 4);
    }
    // 招式名牌（蓄力中）＋ 危險驚嘆號
    if (v.charging && v.dying < 0) {
      const label = v.charging.name;
      c.font = `700 ${Math.max(11, view.cs * 0.22)}px ${FONT}`;
      const tw = c.measureText(label).width + 14;
      c.fillStyle = PAL.red; c.fillRect(p.x - tw / 2, by - 22, tw, 18);
      c.fillStyle = '#fff'; c.fillText(label, p.x, by - 8);
    } else if (u.alive && battle.isThreatened(u.id) && u.team === 'P') {
      c.font = `900 ${view.cs * 0.34}px ${FONT}`; c.fillStyle = PAL.red; c.strokeStyle = '#fff'; c.lineWidth = 3;
      const bounce = Math.abs(Math.sin(now * 8)) * 4;
      c.strokeText('！', p.x + view.cs * 0.3, by - 4 - bounce); c.fillText('！', p.x + view.cs * 0.3, by - 4 - bounce);
    }
  }
}

function drawEffects(c) {
  for (const f of fx.cells) {
    const k = (now - f.t0) / f.dur;
    if (f.kind === 'call') {
      for (const q of f.cells) { tilePath(q.x, q.y, 2); c.fillStyle = `rgba(240,200,90,${0.6 * (1 - k)})`; c.fill(); }
    } else if (f.kind === 'declare') {
      for (const q of f.cells) { tilePath(q.x, q.y, 2); c.fillStyle = `rgba(255,220,120,${0.5 * (1 - k)})`; c.fill(); }
    } else {
      const col = f.kind === 'release' ? '255,246,220' : '255,255,255';
      for (const q of f.cells) { tilePath(q.x, q.y, 1); c.fillStyle = `rgba(${col},${0.85 * (1 - k)})`; c.fill(); }
    }
  }
  // 揮砍弧
  for (const a of fx.arcs) {
    const k = (now - a.t0) / a.dur;
    const v = vis.get(a.actor), p = unitPx(v);
    const f = a.facing, sd = view.rotated ? { x: f.dy, y: -f.dx } : { x: f.dx, y: f.dy };
    const ang = Math.atan2(sd.y, sd.x);
    c.save(); c.translate(p.x, p.y); c.rotate(ang);
    c.globalAlpha = 1 - k; c.strokeStyle = a.boss ? '#c8402b' : '#2a2118'; c.lineCap = 'round';
    if (a.shape === 'fan') {
      c.lineWidth = view.cs * 0.16; c.beginPath(); c.arc(0, 0, view.cs * (1.2 + 1.2 * k), -1.0, 1.0); c.stroke();
    } else if (a.shape === 'ring') {
      c.lineWidth = view.cs * 0.1; c.beginPath(); c.arc(0, 0, view.cs * (0.6 + 0.7 * k), 0, Math.PI * 2); c.stroke();
    } else if (a.shape === 'line' || a.shape === 'pierce') {
      c.lineWidth = view.cs * 0.09;
      for (const off of [-0.12, 0.12]) { c.beginPath(); c.moveTo(view.cs * 0.4, off * view.cs); c.lineTo(view.cs * (0.8 + 2.4 * k), off * view.cs); c.stroke(); }
    } else { c.lineWidth = view.cs * 0.08; c.beginPath(); c.arc(0, 0, view.cs * 0.6, -0.9, 0.9); c.stroke(); }
    c.restore();
  }
  for (const b of fx.bursts) {
    const k = (now - b.t0) / b.dur;
    const v = vis.get(b.id), p = unitPx(v);
    c.save(); c.globalAlpha = 1 - k;
    if (b.kind === 'ring') {
      c.strokeStyle = b.color; c.lineWidth = 4; c.beginPath(); c.arc(p.x, p.y, view.cs * (0.3 + 0.8 * k), 0, Math.PI * 2); c.stroke();
    } else { // 墨濺
      c.strokeStyle = PAL.ink; c.lineWidth = 3; c.lineCap = 'round';
      for (let i = 0; i < 8; i++) { const a = i * 0.8 + 0.3, r1 = view.cs * (0.15 + 0.25 * k), r2 = r1 + view.cs * 0.22 * (1 - k); c.beginPath(); c.moveTo(p.x + Math.cos(a) * r1, p.y - view.cs * 0.2 + Math.sin(a) * r1); c.lineTo(p.x + Math.cos(a) * r2, p.y - view.cs * 0.2 + Math.sin(a) * r2); c.stroke(); }
    }
    c.restore();
  }
}

// 三軌字幕：同一個人身上的三軌由 layoutCombatText 一次排好（頭頂 C → 側上 A → 身側 B），全部夾在棋盤範圍內。
function textBounds() {
  return { x0: Math.max(0, view.ox), x1: Math.min(view.W, view.ox + view.cs * view.cols), y0: view.SH + 2, y1: Math.min(view.H, view.oy + view.cs * view.rows) };
}
function drawCombatText(c) {
  const cs = view.cs, B = textBounds();
  const byUnit = new Map();
  for (const ch of ['status', 'skill', 'action']) for (const f of fx.text.visible(ch)) { if (!byUnit.has(f.id)) byUnit.set(f.id, {}); byUnit.get(f.id)[ch] = f; }
  const fS = channelFont('skill', cs), fA = channelFont('action', cs);
  const jobs = [];
  for (const [id, set] of byUnit) {
    const v = vis.get(id); if (!v) continue;
    const p = unitPx(v);
    const st = set.status, sk = set.skill, ac = set.action;
    const fSt = channelFont('status', cs, st ? st.size : 0.75);
    // 量字寬（版面用「最大彈出倍率」的大小預留，彈到最大也不會被切邊）
    c.font = '900 ' + fSt + 'px ' + FONT; const wSt = st ? (c.measureText(st.text).width + 8) * 1.2 : 0;
    c.font = '900 ' + fS + 'px ' + FONT; const kb = bubbleSize(sk ? c.measureText(sk.text).width : 0, fS);
    c.font = '900 ' + fA + 'px ' + FONT; const wA = ac ? (c.measureText(ac.text).width + fA * 0.5) * 1.35 : 0;
    const rise = st ? floatLook(st, now).k * cs * 0.35 : 0;
    const L = layoutCombatText(p, cs, B, { status: { w: wSt, h: fSt * 1.25 }, skill: { w: kb.w * 1.09, h: kb.h * 1.09 }, action: { w: wA, h: fA * 1.4 } }, rise);
    jobs.push({ p, st, sk, ac, L, fSt });
  }
  // 相鄰兩個人的字幕也互相躲開：先放所有頭頂字，再放氣泡，最後放粗字；撞到就往旁邊／上下挪。
  const items = [];
  for (const j of jobs) if (j.st) items.push({ r: j.L.status, dir: -1 });
  for (const j of jobs) if (j.sk) { const r = j.L.skill; items.push({ r, dir: -1, alt: { ...r, x: Math.min(B.x1 - 3 - r.w, Math.max(B.x0 + 3, 2 * j.p.x - r.x - r.w)) } }); }
  for (const j of jobs) if (j.ac) { const r = j.L.action; items.push({ r, dir: 1, alt: { ...r, x: Math.min(B.x1 - 3 - r.w, Math.max(B.x0 + 3, 2 * j.p.x - r.x - r.w)) } }); }
  separateRects(items, B, Math.max(3, cs * 0.08));
  for (const j of jobs) {
    if (j.st) drawStatusText(c, j.st, j.L.status, j.fSt);
    if (j.sk) drawShoutBubble(c, j.sk, j.L.skill, fS);
    if (j.ac) drawActionStamp(c, j.ac, j.L.action, fA);
  }
}
function drawStatusText(c, f, r, font) {
  const { pop, alpha } = floatLook(f, now);
  c.save(); c.globalAlpha = alpha;
  c.translate(r.x + r.w / 2, r.y + r.h * 0.82); c.scale(pop, pop);
  c.font = '900 ' + font + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  c.lineJoin = 'round'; c.lineWidth = Math.max(4, font * 0.24); c.strokeStyle = PAL.ink; c.strokeText(f.text, 0, 0);
  c.fillStyle = f.color; c.fillText(f.text, 0, 0);
  c.restore();
}
function drawShoutBubble(c, f, r, font) {
  const { scale, alpha } = skillLook(f, now);
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const inner = { x: cx - r.w / 2 / 1.09, y: cy - r.h / 2 / 1.09, w: r.w / 1.09, h: r.h / 1.09 }; // 預留的 1.09 倍是給彈出用的
  const pts = jaggedBubblePoints(inner, r.tip, f.seed, Math.max(12, Math.min(22, Math.round(inner.w / font * 3.2))));
  c.save(); c.globalAlpha = alpha;
  c.translate(cx, cy); c.scale(scale, scale); c.translate(-cx, -cy);
  c.beginPath(); pts.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y))); c.closePath();
  c.fillStyle = '#fbf6ea'; c.fill();
  c.lineJoin = 'miter'; c.miterLimit = 6; c.lineWidth = Math.max(2, font * 0.14); c.strokeStyle = '#1f1914'; c.stroke();
  c.font = '900 ' + font + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = '#1f1914'; c.fillText(f.text, cx, cy + font * 0.04);
  c.restore();
}
function drawActionStamp(c, f, r, font) {
  const { scale, alpha } = actionLook(f, now);
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  c.save(); c.globalAlpha = alpha;
  c.translate(cx, cy); c.scale(scale, scale);
  c.font = '900 ' + font + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  if (f.tone === 'red') { // 破防／打斷：朱紅字＋墨線外框＋宣紙內框（雙描邊）
    c.lineWidth = Math.max(6, font * 0.42); c.strokeStyle = '#1f1914'; c.strokeText(f.text, 0, 0);
    c.lineWidth = Math.max(3, font * 0.2); c.strokeStyle = '#fbf6ea'; c.strokeText(f.text, 0, 0);
    c.fillStyle = '#c83226'; c.fillText(f.text, 0, 0);
  } else { // 閃過／招架／閃身：白字粗墨邊
    c.lineWidth = Math.max(5, font * 0.3); c.strokeStyle = '#1f1914'; c.strokeText(f.text, 0, 0);
    c.fillStyle = '#fffdf6'; c.fillText(f.text, 0, 0);
  }
  c.restore();
}

// 時間軸條：左＝現在，右＝未來
function drawStrip(c) {
  const { W, SH } = view;
  c.fillStyle = 'rgba(42,33,24,.9)'; c.fillRect(0, 0, W, SH);
  const padL = 34, padR = 16, span = 60;
  const list = battle.timeline.upcoming().filter((it) => { const u = battle.units.get(it.actor); return u && u.alive; });
  const r = Math.min(13, SH * 0.2, (W - padL - padR) / (list.length * 2.1 + 1));
  const y0 = Math.max(r + 12, Math.min(SH * 0.5, SH - 26 - r)); // 軸線上移，讓出底下兩排招式名
  const labelRight = [-1e9, -1e9]; // 兩排招式名各自已用到哪裡（擠在一起時錯開到第二排，不互相蓋住）
  const X = (eta) => padL + Math.min(1, Math.max(0, eta) / span) * (W - padL - padR);
  c.strokeStyle = 'rgba(241,230,205,.25)'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(padL, y0); c.lineTo(W - padR, y0); c.stroke();
  for (let t = 0; t <= span; t += 10) { c.beginPath(); c.moveTo(X(t), y0 - 4); c.lineTo(X(t), y0 + 4); c.stroke(); }
  c.fillStyle = PAL.gold; c.font = `700 11px ${FONT}`; c.textAlign = 'center'; c.fillText('現在', 17, y0 + 4);
  const gap = Math.min(r * 2.15, (W - padL - padR) / Math.max(1, list.length));
  let prevX = padL - gap;
  for (const it of list) { // 依時間排序；太擠時往右推開，順序比精確位置重要
    const u = battle.units.get(it.actor);
    const eta = it.eta - (battle.paused ? 0 : acc);
    const x = Math.max(X(eta), prevX + gap);
    prevX = x;
    const y = y0;
    if (it.kind === 'RELEASE') {
      const sk = SKILLS[it.payload.skillId];
      const prog = 1 - Math.min(1, it.eta / Math.max(1, it.payload.releaseSpan ?? 36));
      c.fillStyle = PAL.red; c.strokeStyle = '#fff'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(x, y - r - 4); c.lineTo(x + r * 1.0, y); c.lineTo(x, y + r + 4); c.lineTo(x - r * 1.0, y); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#fff'; c.font = `700 ${Math.max(10, r * 0.8)}px ${FONT}`; c.fillText(u.short, x, y + 4);
      c.fillStyle = '#ffd9cf'; c.font = `700 10px ${FONT}`;
      const lw = c.measureText(sk.name).width, lx = Math.min(W - 2 - lw / 2, Math.max(2 + lw / 2, x));
      const row = lx - lw / 2 >= labelRight[0] + 3 ? 0 : lx - lw / 2 >= labelRight[1] + 3 ? 1 : -1;
      if (row >= 0) { labelRight[row] = lx + lw / 2; c.fillText(sk.name, lx, SH - 3 - row * 11); }
      void prog;
    } else {
      const ready = it.eta === 0;
      c.fillStyle = u.civ ? '#b0703a' : u.team === 'P' ? '#2f6e5c' : '#4a4658';
      c.strokeStyle = ready ? PAL.gold : u.lead ? '#e8c36a' : 'rgba(241,230,205,.85)'; c.lineWidth = ready || u.lead ? 3 : 1.5;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); c.stroke();
      c.fillStyle = '#fff'; c.font = `700 ${Math.max(11, r * 0.95)}px ${FONT}`; c.fillText(u.short, x, y + r * 0.34);
    }
  }
  if (debug) { c.fillStyle = '#fff'; c.font = '10px monospace'; c.textAlign = 'right'; c.fillText(`tick ${battle.timeline.clock}`, W - 6, 11); }
  c.textAlign = 'center';
}

// ---------- 主迴圈 ----------
let last = performance.now();
function frame(t) {
  if (!alive) return;
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  layout();
  if (battle) { update(dt); render(); }
  requestAnimationFrame(frame);
}
layout();
requestAnimationFrame(frame);

/** 收尾演出結束、玩家按「收下結果」：driver 的 Promise 才 resolve（結果此時才組出、只送一次）。 */
function leave() {
  if (!battle || !battle.over || !pendingLeave) return false;
  const done = pendingLeave;
  pendingLeave = null;
  done();
  return true;
}
function destroy() {
  alive = false;
  pendingLeave = null;
  window.removeEventListener('keydown', onKey);
  if (window.__atb) delete window.__atb;
  root.remove();
}
return {
  root, destroy, leave,
  battleOptions: () => ({ autoLead, autoCall: null, autoPause: $('btnAuto').classList.contains('on') }),
  /** enterBattle 的 host.driver：接上新的一場；玩家收下結果才 resolve。重來時舊的 Promise 永遠不 resolve（舊實例本來就會被擋）。 */
  driver: (b) => { attach(b); return new Promise((res) => { pendingLeave = res; }); },
};
}
