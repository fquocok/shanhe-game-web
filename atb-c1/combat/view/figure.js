// figure.js — Canvas 火柴人（水墨線條，風格對齊正式版的 rig/walk：骨架＋兵器）。
// 純繪圖，不碰戰鬥狀態。角度：0 = 朝前，90° = 向下，-90° = 向上。
// Stage C1：第六個參數 look（view/look.js 解析結果）。四層圖都載好才疊圖；缺任何一層一律退回這套墨線（永遠的後備）。
import { layersReady } from './look.js';
const INK = '#2a2118';
const rad = (d) => (d * Math.PI) / 180;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const mix = (hex, amt) => { // 往白色混
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(v + (255 - v) * amt);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};

const CLOTH = { P: '#3f8f78', E: '#4a4658', C: '#b0703a' };
const WEAPON = {
  pole:  { len: 0.95, base: -0.22, idle: -62 },
  blade: { len: 0.34, base: 0, idle: -35 },
  bar:   { len: 0.52, base: -0.08, idle: -20 },
  club:  { len: 0.32, base: 0, idle: -30 },
  sword: { len: 0.5, base: 0, idle: -40 },
  spear: { len: 0.9, base: -0.25, idle: -65 },
  staff: { len: 0.8, base: -0.35, idle: -70 },
  dart:  { len: 0.1, base: 0, idle: 10 },
  fist:  { len: 0, base: 0, idle: 20 },
  palm:  { len: 0, base: 0, idle: 20 },
  none:  { len: 0, base: 0, idle: 30 },
};

/**
 * @param c ctx；(px,py) 腳底中心；s 身高(px)
 * p: { face:±1, walk:相位, walkAmt:0..1, pose:'idle'|'windup'|'swing'|'hurt'|'dash'|'dead', t:0..1 動作進度,
 *      charge:0..1, flash:0..1, alpha:1, team, weapon, boss, lead, seed, now }
 */
export function drawFigure(c, p, px, py, s, look = null) {
  if (look && layersReady(look)) return drawLayered(c, p, px, py, s, look);
  return drawVector(c, p, px, py, s);
}

/** 四層貼圖：同一個腳底錨點、同一個身高，依層序疊上去（身體→衣服→表情→飾品→道具）。 */
function drawLayered(c, p, px, py, s, look) {
  const sc = p.boss ? 1.14 : 1;
  s *= sc;
  c.save();
  c.translate(px, py);
  c.globalAlpha = p.alpha ?? 1;
  c.fillStyle = 'rgba(42,33,24,.18)';
  c.beginPath(); c.ellipse(0, 1, s * 0.26, s * 0.07, 0, 0, Math.PI * 2); c.fill();
  if (p.pose === 'dead') c.globalAlpha *= 1 - 0.55 * Math.min(1, p.t ?? 0);
  c.scale(p.face, 1);
  const crouch = p.pose === 'crouch' ? s * 0.1 : 0;
  for (const img of look.images) c.drawImage(img, -s * 0.5, -s + crouch, s, s - crouch);
  c.restore();
}

function drawVector(c, p, px, py, s) {
  const sc = p.boss ? 1.14 : 1;
  s *= sc;
  const lw = Math.max(2, s * 0.058);
  c.save();
  c.translate(px, py);
  c.globalAlpha = p.alpha ?? 1;
  // 影子
  c.fillStyle = 'rgba(42,33,24,.18)';
  c.beginPath(); c.ellipse(0, 1, s * 0.26, s * 0.07, 0, 0, Math.PI * 2); c.fill();

  if (p.pose === 'dead') {
    const t = ease(Math.min(1, p.t));
    c.rotate(rad(80) * t * -p.face);
    c.translate(0, -s * 0.03 * t);
    c.globalAlpha *= 1 - 0.55 * t;
  }
  c.scale(p.face, 1);

  const bob = Math.sin((p.now ?? 0) * 2.2 + (p.seed ?? 0)) * s * 0.008;
  let lean = 0, lunge = 0, crouch = 0;
  let armθ = 70, wθ = WEAPON[p.weapon].idle, backθ = 95;
  let legA = Math.sin(p.walk) * 0.5 * p.walkAmt;
  let legSpread = 0.0;
  switch (p.pose) {
    case 'windup': {
      const k = p.charge ?? 0;
      lean = lerp(-0.12, -0.42, ease(Math.min(1, k * 2)));
      armθ = lerp(-20, -150, ease(Math.min(1, k * 2.5)));
      wθ = lerp(-60, -175, ease(Math.min(1, k * 2.5)));
      backθ = -110 - k * 20;
      crouch = s * 0.04 * k;
      legSpread = 0.35;
      c.translate(Math.sin((p.now ?? 0) * 40) * k * s * 0.012, 0); // 蓄力發抖
      break;
    }
    case 'swing': {
      const t = Math.min(1, p.t);
      const q = t < 0.35 ? ease(t / 0.35) : 1;
      armθ = lerp(-150, 35, q);
      wθ = lerp(-175, 20, q);
      lean = lerp(-0.35, 0.5, q);
      lunge = Math.sin(Math.min(1, t * 1.15) * Math.PI) * s * 0.26;
      backθ = lerp(-120, 150, q);
      legSpread = 0.45;
      break;
    }
    case 'hurt': {
      lean = -0.4; armθ = 100; wθ = 30; backθ = 120; legSpread = 0.2;
      break;
    }
    case 'dash': {
      lean = 0.6; armθ = 150; wθ = 160; backθ = 170; legSpread = 0.9;
      legA = 0.2;
      break;
    }
    case 'crouch': { // 阿禾被掃到：蹲低護住懷裡的東西（不倒地）
      lean = -0.25; armθ = 25; backθ = 40; crouch = s * 0.13; legSpread = 0.6;
      c.translate(Math.sin((p.now ?? 0) * 30) * s * 0.01, 0);
      break;
    }
    case 'dead': { lean = 0.2; armθ = 100; wθ = 60; backθ = 100; break; }
    default: {
      armθ = 70 + Math.sin(p.walk) * 28 * p.walkAmt;
      backθ = 95 - Math.sin(p.walk) * 28 * p.walkAmt;
      if (p.walkAmt > 0.1) lean = 0.12;
    }
  }
  c.translate(lunge, 0);

  const flash = p.flash ?? 0;
  const ink = flash > 0 ? mix('#2a2118', flash) : INK;
  const baseCloth = p.civ ? CLOTH.C : CLOTH[p.team];
  const cloth = flash > 0 ? mix(baseCloth, flash) : baseCloth;
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.strokeStyle = ink;

  const hip = { x: 0, y: -s * 0.4 + crouch + bob };
  const L = s * 0.21;
  const leg = (a, side) => {
    const a1 = a + legSpread * side;
    const k = { x: hip.x + Math.sin(a1) * L, y: hip.y + Math.cos(a1) * L };
    const a2 = a1 - (a1 > 0 ? 0.15 : 0.55) * (p.pose === 'dash' ? 0.4 : 1);
    const f = { x: k.x + Math.sin(a2) * L, y: Math.min(0, k.y + Math.cos(a2) * L) };
    c.lineWidth = lw; c.beginPath(); c.moveTo(hip.x, hip.y); c.lineTo(k.x, k.y); c.lineTo(f.x, f.y); c.stroke();
    c.lineWidth = lw * 1.25; c.beginPath(); c.moveTo(f.x, f.y); c.lineTo(f.x + s * 0.045, f.y); c.stroke();
  };
  leg(-legA, -1);
  leg(legA, 1);

  const torsoLen = s * 0.27;
  const neck = { x: hip.x + Math.sin(lean) * torsoLen, y: hip.y - Math.cos(lean) * torsoLen };
  const sh = { x: hip.x + Math.sin(lean) * torsoLen * 0.88, y: hip.y - Math.cos(lean) * torsoLen * 0.88 };
  const arm = (θ, len = s * 0.29) => ({ x: sh.x + Math.cos(rad(θ)) * len, y: sh.y + Math.sin(rad(θ)) * len });

  // 後手
  const bh = arm(backθ);
  c.lineWidth = lw * 0.9; c.beginPath(); c.moveTo(sh.x, sh.y); c.lineTo(bh.x, bh.y); c.stroke();

  // 軀幹：墨邊 + 衣色
  const wide = p.boss ? 2.9 : 2.3;
  c.lineWidth = lw * wide + 2; c.strokeStyle = ink;
  c.beginPath(); c.moveTo(hip.x, hip.y); c.lineTo(neck.x, neck.y); c.stroke();
  c.lineWidth = lw * wide - 1; c.strokeStyle = cloth;
  c.beginPath(); c.moveTo(hip.x, hip.y); c.lineTo(neck.x, neck.y); c.stroke();
  c.strokeStyle = ink;
  // 腰帶／褚六金帶
  c.lineWidth = lw * 0.9; c.strokeStyle = p.lead ? '#d9a441' : ink;
  c.beginPath(); c.moveTo(hip.x - lw * 1.2, hip.y - lw * 0.2); c.lineTo(hip.x + lw * 1.2, hip.y - lw * 0.2); c.stroke();
  c.strokeStyle = ink;

  // 頭
  const hr = s * (p.boss ? 0.085 : 0.075);
  const head = { x: neck.x + Math.sin(lean) * hr * 1.15, y: neck.y - Math.cos(lean) * hr * 1.15 };
  c.fillStyle = flash > 0 ? mix('#f1e6cd', flash) : '#f6eedb';
  c.lineWidth = lw * 0.9;
  c.beginPath(); c.arc(head.x, head.y, hr, 0, Math.PI * 2); c.fill(); c.stroke();
  c.lineWidth = lw * 0.7;
  if (p.civ) { // 阿禾：兩條小辮
    c.fillStyle = ink;
    c.beginPath(); c.arc(head.x - hr * 0.9, head.y + hr * 0.2, hr * 0.28, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(head.x - hr * 0.3, head.y - hr * 0.95, hr * 0.3, 0, Math.PI * 2); c.fill();
  } else if (p.lead) { // 髮髻
    c.beginPath(); c.arc(head.x - hr * 0.2, head.y - hr * 1.1, hr * 0.35, 0, Math.PI * 2); c.fillStyle = ink; c.fill();
  } else if (p.boss) { // 濃眉＋鬍碴
    c.beginPath(); c.moveTo(head.x + hr * 0.1, head.y - hr * 0.2); c.lineTo(head.x + hr * 0.8, head.y - hr * 0.35); c.stroke();
    c.beginPath(); c.moveTo(head.x + hr * 0.2, head.y + hr * 0.55); c.lineTo(head.x + hr * 0.7, head.y + hr * 0.5); c.stroke();
  } else { // 頭巾
    c.strokeStyle = p.team === 'E' ? '#8a3a2a' : '#2f6e5c';
    c.lineWidth = lw * 0.9;
    c.beginPath(); c.moveTo(head.x - hr, head.y - hr * 0.3); c.lineTo(head.x + hr, head.y - hr * 0.3); c.stroke();
    c.strokeStyle = ink;
  }
  // 眼（朝前）
  c.fillStyle = ink; c.beginPath(); c.arc(head.x + hr * 0.45, head.y + hr * 0.05, Math.max(1, hr * 0.12), 0, Math.PI * 2); c.fill();

  // 前手＋兵器
  const W = WEAPON[p.weapon];
  const hand = arm(armθ);
  c.lineWidth = lw; c.strokeStyle = ink;
  c.beginPath(); c.moveTo(sh.x, sh.y); c.lineTo(hand.x, hand.y); c.stroke();
  if (p.civ) { // 懷裡的包袱
    const bx = (sh.x + hip.x) / 2 + s * 0.06, by = (sh.y + hip.y) / 2;
    c.fillStyle = '#e9d7a8'; c.strokeStyle = ink; c.lineWidth = lw * 0.6;
    c.beginPath(); c.ellipse(bx, by, s * 0.07, s * 0.055, 0, 0, Math.PI * 2); c.fill(); c.stroke();
  } else drawWeapon(c, p, hand, wθ, W, s, lw, ink);

  c.restore();
}

function drawWeapon(c, p, hand, θ, W, s, lw, ink) {
  const d = { x: Math.cos(rad(θ)), y: Math.sin(rad(θ)) };
  const len = W.len * s;
  const a = { x: hand.x + d.x * W.base * s, y: hand.y + d.y * W.base * s };
  const b = { x: hand.x + d.x * len, y: hand.y + d.y * len };
  const glow = p.pose === 'windup' ? p.charge ?? 0 : 0;
  if (glow > 0.05 && p.weapon === 'bar') {
    const g = c.createRadialGradient(b.x, b.y, 1, b.x, b.y, s * 0.4);
    g.addColorStop(0, `rgba(200,64,43,${0.55 * glow})`); g.addColorStop(1, 'rgba(200,64,43,0)');
    c.fillStyle = g; c.beginPath(); c.arc(b.x, b.y, s * 0.4, 0, Math.PI * 2); c.fill();
  }
  c.lineCap = 'round';
  if (p.weapon === 'none') return;
  if (p.weapon === 'fist' || p.weapon === 'palm') {
    c.fillStyle = ink; c.beginPath(); c.arc(hand.x, hand.y, lw * 1.1, 0, Math.PI * 2); c.fill();
    return;
  }
  if (p.weapon === 'dart') {
    c.fillStyle = '#cfd6dc'; c.strokeStyle = ink; c.lineWidth = lw * 0.4;
    c.beginPath(); c.moveTo(b.x + d.x * lw * 2, b.y + d.y * lw * 2); c.lineTo(b.x - d.y * lw, b.y + d.x * lw); c.lineTo(b.x + d.y * lw, b.y - d.x * lw); c.closePath(); c.fill(); c.stroke();
    return;
  }
  if (p.weapon === 'sword') {
    c.strokeStyle = ink; c.lineWidth = lw * 0.7; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.strokeStyle = '#e4eaee'; c.lineWidth = lw * 0.35; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.strokeStyle = ink; c.lineWidth = lw * 0.8; c.beginPath(); c.moveTo(hand.x - d.y * lw * 1.4, hand.y + d.x * lw * 1.4); c.lineTo(hand.x + d.y * lw * 1.4, hand.y - d.x * lw * 1.4); c.stroke();
    return;
  }
  if (p.weapon === 'staff') {
    c.strokeStyle = '#7a5532'; c.lineWidth = lw * 0.9; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    return;
  }
  if (p.weapon === 'pole' || p.weapon === 'spear') {
    c.strokeStyle = '#6b4a2b'; c.lineWidth = lw * 0.85;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    const t2 = { x: b.x + d.x * s * 0.1, y: b.y + d.y * s * 0.1 };
    c.fillStyle = '#cfd6dc'; c.strokeStyle = ink; c.lineWidth = lw * 0.5;
    c.beginPath(); c.moveTo(b.x - d.y * lw * 0.8, b.y + d.x * lw * 0.8); c.lineTo(t2.x, t2.y); c.lineTo(b.x + d.y * lw * 0.8, b.y - d.x * lw * 0.8); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#c8402b'; c.beginPath(); c.arc(b.x - d.x * lw * 1.2, b.y - d.y * lw * 1.2, lw * 0.7, 0, Math.PI * 2); c.fill(); // 紅纓
  } else if (p.weapon === 'blade') {
    c.strokeStyle = ink; c.lineWidth = lw * 1.1;
    c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo((a.x + b.x) / 2 - d.y * s * 0.05, (a.y + b.y) / 2 + d.x * s * 0.05, b.x, b.y); c.stroke();
    c.strokeStyle = '#dfe5ea'; c.lineWidth = lw * 0.6;
    c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo((a.x + b.x) / 2 - d.y * s * 0.05, (a.y + b.y) / 2 + d.x * s * 0.05, b.x, b.y); c.stroke();
  } else if (p.weapon === 'bar') {
    c.strokeStyle = ink; c.lineWidth = lw * 1.5;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.strokeStyle = '#59596a'; c.lineWidth = lw * 1.0;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.strokeStyle = ink; c.lineWidth = lw * 1.4; // 撬頭彎鉤
    c.beginPath(); c.moveTo(b.x, b.y); c.lineTo(b.x - d.y * s * 0.09 + d.x * s * 0.03, b.y + d.x * s * 0.09 + d.y * s * 0.03); c.stroke();
  } else {
    c.strokeStyle = ink; c.lineWidth = lw * 1.5;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.strokeStyle = '#8a6a44'; c.lineWidth = lw * 0.95;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
  }
}
