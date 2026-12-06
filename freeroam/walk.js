/*
 * 自由走動層：蓋在區域圖上面，讓人物在地面上走；走進地點的小範圍，就呼叫遊戲原本的「走過去」。
 * 地點、路、旗標、劇情、擋路（夜裡、上鎖）都用遊戲原本的資料與流程，這裡只讀畫面上已經排好的點與風景零件。
 * 沒有怪、沒有戰鬥、沒有新文字。
 */
(() => {
  "use strict";
  const W = 1000, H = 1500;          // 世界大小（比螢幕大）；地點與零件的位置是百分比，直接換算
  const R = 12, SPEED = 130, CELL = 20, Z = 0.75, FIG = 2;   // Z：畫面縮小一點；FIG：人物放大，手機上比較看得見
  const ZONE_OPEN = 46, ZONE_BLOCK = 64, SOLID = 30;   // 進入範圍；擋住的地點外圈與實心半徑
  const WATER_Y = H * 0.875;
  const $ = (id) => document.getElementById(id);
  const screen = $("world-screen"), sheet = $("world-sheet");
  const WM = () => window.ShanheWorldMap;
  if (!screen || !sheet || !WM()) return;

  const cv = document.createElement("canvas"); cv.id = "fr-canvas"; screen.appendChild(cv);
  const ctx = cv.getContext("2d");
  const back = document.createElement("a"); back.id = "fr-back"; back.href = "./"; back.textContent = "回舊版"; screen.appendChild(back);

  // ---- 從畫面讀出目前的地點與風景零件（遊戲每次重畫區域圖就會更新）
  let catalog = null;
  fetch("assets/world/parts/catalog.json").then((r) => r.json()).then((c) => { catalog = c; refresh(); }).catch(() => {});
  const model = { nodes: [], parts: [], tint: null, overlays: [], night: false };
  const imgs = new Map();
  function img(src) {
    let im = imgs.get(src);
    if (!im) { im = new Image(); im.src = src; imgs.set(src, im); }
    return im;
  }
  /*
   * 分層（對過 catalog 全部零件；overlay_* 是季節罩，另外畫）：
   *   far    遠景，永遠在最後面：mountain_far, mist_band, hill_near, tree_pine（這張圖的松在遠山）
   *   ground 扁的地面，人站在上面，永遠畫在腳下，不擋路、不跟人物比高低：
   *          path_*, field_*, bank_curve, water_bar, bridge_*, pier_steps,
   *          lm_qinghedu_ferry（渡口大石階／碼頭）
   *   mid    有高度、用腳線比前後：房子 house_* / lm_*hut / stall_shed / shed_open，
   *          門 lm_*_gate，樹 tree_leafy / tree_willow（樹幹擋路，樹冠可擋住後面的人），
   *          竹 bamboo_clump、叢 bush、碑 stele_plain、牆 wall_yard、
   *          石頭 rock_low / rock_pile、船 boat_skiff，以及其他 lm_*（石碑、匾、簷）
   *   near   永遠在最前面：reed_clump
   */
  function layerOf(id) {
    if (id === "mountain_far" || id === "mist_band" || id === "hill_near" || id === "tree_pine") return "far";
    if (id === "reed_clump") return "near";
    if (/^(path_|field_|bridge_)/.test(id)) return "ground";
    if (id === "bank_curve" || id === "water_bar" || id === "pier_steps" || id === "lm_qinghedu_ferry") return "ground";
    return "mid";
  }
  const STEP_IDS = { pier_steps: 1, lm_qinghedu_ferry: 1, bridge_wood: 1, bridge_stone: 1 };

  function readModel() {
    if (WM().mode() !== "area" || sheet.classList.contains("is-region")) return false;
    const nodes = [...sheet.querySelectorAll(".world-node")].map((b) => ({
      id: b.getAttribute("data-id"),
      x: parseFloat(b.style.left) * W / 100, y: parseFloat(b.style.top) * H / 100,
      label: (b.querySelector(".world-node-label") || {}).textContent || "",
      here: b.classList.contains("is-here"), locked: b.classList.contains("is-locked"),
      closed: b.classList.contains("is-closed"), target: b.classList.contains("is-target"),
    }));
    if (!nodes.length) return false;
    const parts = [...sheet.querySelectorAll(".world-part")].map((el) => {
      const src = el.getAttribute("src"), tf = el.style.transform || "";
      const m = tf.match(/translate\(-50%,\s*(-?\d+)%\)/);
      const id = (src.split("/").pop() || "").replace(/\.png$/, "");
      return { id, src, x: parseFloat(el.style.left) * W / 100, y: parseFloat(el.style.top) * H / 100,
        w: parseFloat(el.style.width) * W / 100, flip: /scaleX\(-1\)/.test(tf), centered: m && m[1] === "-50" };
    });
    const tintEl = sheet.querySelector(".world-parts-tint");
    model.tint = tintEl ? { color: tintEl.style.background, a: parseFloat(tintEl.style.opacity) || 0 } : null;
    model.overlays = [...sheet.querySelectorAll(".world-parts-overlay")].map((el) => ({ src: el.getAttribute("src"), a: parseFloat(el.style.opacity) || 1 }));
    model.night = sheet.classList.contains("is-night");
    model.nodes = nodes; model.parts = parts;
    return true;
  }

  // ---- 障礙：由零件種類推出腳下的範圍；上鎖或暫時走不到的地點外加一圈實心
  let obs = [];
  function buildObstacles() {
    const o = [];
    const rect = (x0, y0, x1, y1) => o.push({ t: "r", x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    const circ = (x, y, r) => o.push({ t: "c", x, y, r });
    rect(-60, -60, W + 60, 0.09 * H); rect(-60, WATER_Y, W + 60, H + 60);   // 山腳邊界、水邊
    rect(-60, -60, 24, H + 60); rect(W - 24, -60, W + 60, H + 60);
    for (const p of model.parts) {
      const meta = catalog && catalog.parts && catalog.parts[p.id];
      if (!meta) continue;
      const h = p.w * meta.h / meta.w, by = p.centered ? p.y + h / 2 : p.y, bx = p.x, w = p.w;
      if (layerOf(p.id) === "ground" || layerOf(p.id) === "far" || layerOf(p.id) === "near") continue; // 地面可走，不擋
      // 碰撞底邊對齊畫出來的屋腳（by），人在屋前會停在基準線之下（較大的 y），才會畫在房子前面。
      if (/^(lm_wahuang_gate|lm_wang_gate)$/.test(p.id)) rect(bx - 0.2 * w, by - 0.15 * h, bx + 0.2 * w, by);
      else if (p.id === "stall_shed") rect(bx - 0.40 * w, by - 0.50 * h, bx + 0.40 * w, by); // 桌面與桌腳都擋，人不能站到攤桌上
      else if (/^(lm_|house_|shed_open)/.test(p.id)) rect(bx - 0.36 * w, by - 0.22 * h, bx + 0.36 * w, by);

      else if (/^tree_(leafy|willow)$/.test(p.id)) circ(bx, by - 4, Math.max(10, 0.06 * w));
      else if (/^rock_/.test(p.id)) circ(bx, by - 0.18 * h, 0.3 * w);
      else if (p.id === "bush") circ(bx, by - 0.2 * h, 0.25 * w);
      else if (p.id === "bamboo_clump") circ(bx, by - 6, 0.12 * w);
      else if (p.id === "stele_plain") circ(bx, by - 0.2 * h, 0.14 * w);
      else if (p.id === "wall_yard") rect(bx - 0.45 * w, by - 12, bx + 0.45 * w, by);
    }
    for (const n of model.nodes) if (n.locked || n.closed) circ(n.x, n.y + 16, SOLID);
    obs = o;
  }
  function pushOut(px, py) {
    for (const o of obs) {
      if (o.t === "r") {
        const cx = Math.max(o.x, Math.min(px, o.x + o.w)), cy = Math.max(o.y, Math.min(py, o.y + o.h));
        const dx = px - cx, dy = py - cy, d2 = dx * dx + dy * dy;
        if (d2 < R * R) {
          if (d2 > 1e-6) { const d = Math.sqrt(d2); px = cx + dx / d * R; py = cy + dy / d * R; }
          else {
            const l = px - o.x, r = o.x + o.w - px, t = py - o.y, b = o.y + o.h - py, m = Math.min(l, r, t, b);
            if (m === l) px = o.x - R; else if (m === r) px = o.x + o.w + R; else if (m === t) py = o.y - R; else py = o.y + o.h + R;
          }
        }
      } else {
        const dx = px - o.x, dy = py - o.y, d = Math.hypot(dx, dy), min = o.r + R;
        if (d < min) { if (d > 1e-6) { px = o.x + dx / d * min; py = o.y + dy / d * min; } else px = o.x + min; }
      }
    }
    return [px, py];
  }
  const blockedAt = (x, y) => { const q = pushOut(x, y); return Math.hypot(q[0] - x, q[1] - y) > 0.5; };

  // ---- 點地面走：格子上找路，再拉直
  const GW = Math.ceil(W / CELL), GH = Math.ceil(H / CELL);
  let grid = new Uint8Array(GW * GH);
  function nearLocked(x, y, allowId) {
    for (const n of model.nodes) {
      if (!(n.locked || n.closed) || n.id === allowId) continue;
      if (Math.hypot(x - n.x, y - (n.y + 16)) < ZONE_BLOCK + 8) return true;
    }
    return false;
  }
  function buildGrid(allowId) {
    for (let cy = 0; cy < GH; cy += 1) for (let cx = 0; cx < GW; cx += 1) {
      const x = cx * CELL + CELL / 2, y = cy * CELL + CELL / 2;
      grid[cy * GW + cx] = (blockedAt(x, y) || nearLocked(x, y, allowId)) ? 1 : 0;
    }
  }
  const cellOf = (x, y) => [Math.max(0, Math.min(GW - 1, Math.floor(x / CELL))), Math.max(0, Math.min(GH - 1, Math.floor(y / CELL)))];
  function freeNear(cx, cy) {
    if (!grid[cy * GW + cx]) return [cx, cy];
    for (let r = 1; r < 12; r += 1) for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
      const x = cx + dx, y = cy + dy;
      if (Math.max(Math.abs(dx), Math.abs(dy)) === r && x >= 0 && y >= 0 && x < GW && y < GH && !grid[y * GW + x]) return [x, y];
    }
    return null;
  }
  const clearLine = (a, b) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6);
    for (let i = 1; i < n; i += 1) {
      const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n, c = cellOf(x, y);
      if (grid[c[1] * GW + c[0]]) return false;
    }
    return true;
  };
  function findPath(sx, sy, tx, ty) {
    const dest = model.nodes.find((n) => Math.hypot(tx - n.x, ty - (n.y + 16)) < ZONE_BLOCK);
    buildGrid(dest && (dest.locked || dest.closed) ? dest.id : null);
    const s0 = freeNear(...cellOf(sx, sy));
    const cellFree = (c) => c && c[0] >= 0 && c[1] >= 0 && c[0] < GW && c[1] < GH && !grid[c[1] * GW + c[0]];
    // 目標格子要用真的走得進去的格子（點本身沒擋住，不代表格子中心沒擋住）。優先往南（屋前）。
    let g = null;
    for (const [dx, dy] of [[0, 0], [0, 1], [0, 2], [1, 1], [-1, 1], [0, 3], [2, 1], [-2, 1], [1, 0], [-1, 0], [0, -1]]) {
      const c = cellOf(tx + dx * CELL, ty + dy * CELL);
      if (cellFree(c)) { g = c; break; }
    }
    if (!g) g = freeNear(...cellOf(tx, ty));
    if (!s0 || !g) return null;
    const prev = new Int32Array(GW * GH).fill(-1), q = [s0[1] * GW + s0[0]];
    prev[q[0]] = q[0];
    const goal = g[1] * GW + g[0];
    for (let qi = 0; qi < q.length && prev[goal] < 0; qi += 1) {
      const cur = q[qi], cx = cur % GW, cy = (cur / GW) | 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        if (!dx && !dy) continue;
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
        const i = y * GW + x;
        if (prev[i] >= 0 || grid[i]) continue;
        if (dx && dy && (grid[cy * GW + x] || grid[y * GW + cx])) continue;
        prev[i] = cur; q.push(i);
      }
    }
    if (prev[goal] < 0) return null;
    const cells = [];
    for (let c = goal; c !== q[0]; c = prev[c]) cells.push(c);
    cells.reverse();
    const pts = cells.map((c) => ({ x: (c % GW) * CELL + CELL / 2, y: ((c / GW) | 0) * CELL + CELL / 2 }));
    const out = []; let a = { x: sx, y: sy }, i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      while (j > i && !clearLine(a, pts[j])) j -= 1;
      out.push(pts[j]); a = pts[j]; i = j + 1;
    }
    return out;
  }

  // ---- 人物與輸入
  const me = { x: 0, y: 0, dir: "down", turn: 0, walk: 0, moving: false };
  let path = null, target = null, frozen = false, lastZone = null, spawned = false, dragging = false, lastGoal = "";
  const keys = {}, cam = { x: 0, y: 0 };
  let vw = 360, vh = 480, dpr = 1;
  const toWorld = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / Z + cam.x, y: (e.clientY - r.top) / Z + cam.y }; };
  function aim(e) {
    const p = toWorld(e), key = Math.round(p.x / CELL) + "," + Math.round(p.y / CELL);
    if (key === lastGoal) return;
    lastGoal = key; target = p; path = findPath(me.x, me.y, p.x, p.y);
  }
  cv.addEventListener("pointerdown", (e) => { dragging = true; try { cv.setPointerCapture(e.pointerId); } catch (_) {} lastGoal = ""; aim(e); });
  cv.addEventListener("pointermove", (e) => { if (dragging) aim(e); });
  const up = () => { dragging = false; };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  addEventListener("keydown", (e) => { keys[e.key.toLowerCase()] = true; if (e.key.startsWith("Arrow") && !screen.hidden) e.preventDefault(); });
  addEventListener("keyup", (e) => { keys[e.key.toLowerCase()] = false; });
  const faceOf = (dx, dy) => (Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "up" : "down"));

  function update(dt) {
    const ix = (keys.d || keys.arrowright ? 1 : 0) - (keys.a || keys.arrowleft ? 1 : 0);
    const iy = (keys.s || keys.arrowdown ? 1 : 0) - (keys.w || keys.arrowup ? 1 : 0);
    let dx = 0, dy = 0;
    if (!frozen) {
      if (ix || iy) { path = null; target = null; const l = Math.hypot(ix, iy); dx = ix / l; dy = iy / l; }
      else if (path && path.length) {
        const p = path[0], tx = p.x - me.x, ty = p.y - me.y, d = Math.hypot(tx, ty);
        if (d < 5) path.shift(); else { dx = tx / d; dy = ty / d; }
        if (!path.length) { path = null; target = null; }
      }
    }
    me.moving = Boolean(dx || dy);
    if (me.moving) {
      const nd = faceOf(dx, dy);
      if (nd !== me.dir) { me.dir = nd; me.turn = 0.18; }
      const step = Math.min(SPEED * dt, 10), ox = me.x, oy = me.y;
      const q = pushOut(me.x + dx * step, me.y + dy * step);
      me.x = q[0]; me.y = q[1];
      if (path && Math.hypot(me.x - ox, me.y - oy) < step * 0.2) { path.stuck = (path.stuck || 0) + dt; if (path.stuck > 0.4) { path = null; target = null; } }
      me.walk += dt * 9;
    } else me.walk = 0;
    if (me.turn > 0) me.turn = Math.max(0, me.turn - dt);
    const cx = Math.max(0, Math.min(W - vw / Z, me.x - vw / Z / 2)), cy = Math.max(0, Math.min(H - vh / Z, me.y - vh / Z / 2));
    const k = 1 - Math.pow(0.0001, dt);
    cam.x += (cx - cam.x) * k; cam.y += (cy - cam.y) * k;
  }

  // ---- 走進地點：交給遊戲原本的「走過去」；有擋（夜裡、上鎖）就由遊戲自己說原因，人物也被擋在外面
  const here = () => model.nodes.find((n) => n.here);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function destNode() {
    const pt = target || (path && path.length ? path[path.length - 1] : null);
    if (!pt) return null;
    let best = null, bd = ZONE_OPEN;
    for (const n of model.nodes) {
      const d = Math.hypot(pt.x - n.x, pt.y - (n.y + 16));
      if (d < bd) { best = n; bd = d; }
    }
    return best;
  }
  function zoneAt() {
    let best = null, bd = 1e9;
    for (const n of model.nodes) {
      const d = Math.hypot(me.x - n.x, me.y - (n.y + 16));
      if (d < (n.locked || n.closed ? ZONE_BLOCK : ZONE_OPEN) && d < bd) { best = n; bd = d; }
    }
    return best;
  }
  function nudgeOut(z) {
    const tx = z.x, ty = z.y + 16;
    const tries = [];
    for (const dist of [ZONE_BLOCK + 24, ZONE_BLOCK + 48, 110, 140]) {
      tries.push([tx, ty + dist], [tx - 50, ty + dist], [tx + 50, ty + dist], [tx - 90, ty + dist * 0.6], [tx + 90, ty + dist * 0.6]);
    }
    let placed = false;
    for (const [x0, y0] of tries) {
      const q = pushOut(x0, y0);
      if (blockedAt(q[0], q[1])) continue;
      if (Math.hypot(q[0] - tx, q[1] - ty) < ZONE_BLOCK + 16) continue;
      me.x = q[0]; me.y = q[1]; placed = true; break;
    }
    if (!placed) { me.x = tx; me.y = ty + ZONE_BLOCK + 24; const q = pushOut(me.x, me.y); me.x = q[0]; me.y = q[1]; }
    path = null; target = null;
  }
  async function enter(z) {
    frozen = true; path = null; target = null;
    try {
      if (z.locked || z.closed) { await WM().walkTo(z.id); nudgeOut(z); lastZone = "~" + z.id; setTimeout(() => { if (lastZone === "~" + z.id) lastZone = zoneAt() && zoneAt().id; }, 800); return; }
      if (z.here) return;
      await WM().walkTo(z.id);
      await sleep(450);
      if (screen.hidden || WM().mode() !== "area") return;   // 劇情、教學或戰鬥已經接手
      refresh();
      const h = here();
      if (!h || h.id !== z.id) return;
      const btns = [...document.querySelectorAll("#world-actions button.world-act")].filter((b) => !b.disabled);
      if (btns.length === 1) btns[0].click();   // 只有一個動作就直接做；有幾個就留給畫面下方的按鈕
    } finally { frozen = false; }
  }

  // ---- 畫
  function onSteps() {
    for (const p of model.parts) {
      if (!STEP_IDS[p.id]) continue;
      const im = img(p.src);
      if (!im.naturalWidth) continue;
      const h = p.w * im.naturalHeight / im.naturalWidth;
      const top = p.centered ? p.y - h / 2 : p.y - h;
      const base = p.centered ? p.y + h / 2 : p.y;
      if (me.x >= p.x - p.w * 0.42 && me.x <= p.x + p.w * 0.42 && me.y >= top + h * 0.12 && me.y <= base + 10) return true;
    }
    return false;
  }
  function drawStick() {
    const t = performance.now() / 1000, sw = me.moving ? Math.sin(me.walk) : 0;
    const bob = me.moving ? Math.abs(Math.sin(me.walk)) * -2 : Math.sin(t * 2) * -0.8; // 只往上抬，不越過腳線
    const squash = me.turn > 0 ? 1 - 0.6 * Math.sin((me.turn / 0.18) * Math.PI) : 1;
    const side = me.dir === "left" || me.dir === "right", sx = side ? 3 : 7;
    ctx.save(); ctx.translate(me.x, me.y);
    if (onSteps()) ctx.translate(0, -3); // 站在石階／橋上時人稍微墊高一點
    // 影子與腳都停在 me.y（腳線），不畫到基準線下面，避免人在屋後時腳從屋腳漏出來。
    ctx.fillStyle = "rgba(43,42,39,.18)"; ctx.beginPath(); ctx.ellipse(0, -2, 12, 4, 0, 0, 7); ctx.fill();
    ctx.scale((me.dir === "left" ? -1 : 1) * squash * FIG, FIG); ctx.translate(0, bob);
    ctx.strokeStyle = "#2b2a27"; ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.fillStyle = "#e9e4d6";
    ctx.beginPath();
    ctx.moveTo(0, -8); ctx.lineTo(side ? sw * 7 : -sx, (side ? 0 : Math.max(0, sw) * -3));
    ctx.moveTo(0, -8); ctx.lineTo(side ? -sw * 7 : sx, (side ? 0 : Math.max(0, -sw) * -3));
    ctx.moveTo(0, -8); ctx.lineTo(0, -24);
    ctx.moveTo(0, -22); ctx.lineTo(side ? -sw * 6 : -sx - 1, -13 + (side ? 0 : sw * 3));
    ctx.moveTo(0, -22); ctx.lineTo(side ? sw * 6 : sx + 1, -13 + (side ? 0 : -sw * 3));
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -31, 7, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#2b2a27";
    if (me.dir === "down") { ctx.fillRect(-3, -32, 1.8, 1.8); ctx.fillRect(1.5, -32, 1.8, 1.8); }
    else if (side) ctx.fillRect(2.5, -32, 1.8, 1.8);
    ctx.restore();
  }
  function drawPart(p) {
    const im = img(p.src);
    if (!im.complete || !im.naturalWidth) return;
    const h = p.w * im.naturalHeight / im.naturalWidth;
    ctx.save(); ctx.translate(p.x, p.y);
    if (p.flip) ctx.scale(-1, 1);
    ctx.drawImage(im, -p.w / 2, p.centered ? -h / 2 : -h, p.w, h);
    ctx.restore();
  }
  const baseY = (p) => (p.centered ? p.y + p.w * (catalog && catalog.parts[p.id] ? catalog.parts[p.id].h / catalog.parts[p.id].w : 0.7) / 2 : p.y);

  let drawOpts = {};
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#d8cdb4"; ctx.fillRect(0, 0, vw, vh);
    ctx.save(); ctx.scale(Z, Z); ctx.translate(-Math.round(cam.x), -Math.round(cam.y));
    const vwZ = vw / Z, vhZ = vh / Z;
    ctx.fillStyle = "rgba(22,51,58,.45)"; ctx.fillRect(0, WATER_Y, W, H - WATER_Y);
    ctx.fillStyle = "rgba(43,42,39,.07)";
    for (let gx = Math.floor(cam.x / 70) * 70; gx < cam.x + vwZ + 70; gx += 70) for (let gy = Math.floor(cam.y / 70) * 70; gy < cam.y + vhZ + 70; gy += 70) ctx.fillRect(gx + ((gy / 70 * 37) % 50), gy + ((gx / 70 * 53) % 50), 3, 3);
    const allow = (L) => !drawOpts.layers || drawOpts.layers.indexOf(L) >= 0;
    if (allow("far")) for (const p of model.parts) if (layerOf(p.id) === "far") drawPart(p);
    if (allow("ground")) for (const p of model.parts) if (layerOf(p.id) === "ground") drawPart(p);
    const mid = allow("mid") ? model.parts.filter((p) => layerOf(p.id) === "mid").map((p) => ({ y: baseY(p), f: () => drawPart(p) })) : [];
    if (!drawOpts.skipStick) mid.push({ y: me.y, f: drawStick }); // 用腳線 me.y 跟屋腳比高低：較小的先畫（在後面）
    mid.sort((a, b) => a.y - b.y).forEach((m) => m.f());
    if (allow("near")) for (const p of model.parts) if (layerOf(p.id) === "near") drawPart(p);
    if (drawOpts.skipLabels) { ctx.restore(); return; }
    // 地點：小點與名稱（名稱是遊戲原本的字）
    ctx.textAlign = "center"; ctx.font = '12px "LXGW WenKai TC","Noto Serif TC",serif';
    for (const n of model.nodes) {
      ctx.beginPath(); ctx.arc(n.x, n.y + 16, 5, 0, 7);
      if (n.locked) { ctx.setLineDash([3, 2]); ctx.strokeStyle = "#5c5348"; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]); }
      else { ctx.fillStyle = n.closed ? "rgba(92,83,72,.55)" : (n.here ? "#7a2e2a" : "#1c1814"); ctx.fill(); }
      if (n.target) { ctx.beginPath(); ctx.arc(n.x, n.y + 16, 11, 0, 7); ctx.strokeStyle = "#7a2e2a"; ctx.lineWidth = 2; ctx.stroke(); }
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(240,232,214,.9)"; ctx.strokeText(n.label, n.x, n.y + 36);
      ctx.fillStyle = n.closed || n.locked ? "#5c5348" : "#1c1814"; ctx.fillText(n.label, n.x, n.y + 36);
    }
    if (target && path) { ctx.strokeStyle = "rgba(43,42,39,.5)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(target.x, target.y, 8, 0, 7); ctx.stroke(); }
    ctx.restore();
    if (model.tint && model.tint.a) { ctx.globalAlpha = model.tint.a; ctx.fillStyle = model.tint.color; ctx.fillRect(0, 0, vw, vh); ctx.globalAlpha = 1; }
    for (const o of model.overlays) {
      const im = img(o.src);
      if (im.complete && im.naturalWidth) { ctx.globalAlpha = o.a; ctx.drawImage(im, 0, 0, vw, vh); ctx.globalAlpha = 1; }
    }
    if (model.night) { ctx.fillStyle = "rgba(24,32,44,.22)"; ctx.fillRect(0, 0, vw, vh); }
  }

  // ---- 同步：畫布蓋在區域圖上；重畫區域圖時重新讀點與零件
  let timer = 0, active = false;
  function refresh() {
    if (!readModel()) return;
    buildObstacles(); buildGrid();
    if (!spawned) {
      const h = here() || model.nodes[0];
      me.x = h.x; me.y = h.y + 16; lastZone = h.id; spawned = true;
      cam.x = Math.max(0, Math.min(W - vw / Z, me.x - vw / Z / 2)); cam.y = Math.max(0, Math.min(H - vh / Z, me.y - vh / Z / 2));
    }
  }
  new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(refresh, 0); })
    .observe(sheet, { childList: true, attributes: true, attributeFilter: ["class"] });

  function layout() {
    const on = !screen.hidden && WM().mode() === "area" && !sheet.classList.contains("is-region");
    document.body.classList.toggle("fr-walk", on);
    if (sheet.offsetWidth) {
      const l = sheet.offsetLeft, t = sheet.offsetTop, w = sheet.offsetWidth, h = sheet.offsetHeight;
      back.style.left = (l + w - back.offsetWidth - 10) + "px"; back.style.top = (t + 10) + "px";
      if (w !== vw || h !== vh || dpr !== Math.min(devicePixelRatio || 1, 2) || cv.style.left !== l + "px") {
        vw = w; vh = h; dpr = Math.min(devicePixelRatio || 1, 2);
        cv.style.left = l + "px"; cv.style.top = t + "px"; cv.style.width = w + "px"; cv.style.height = h + "px";
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      }
    }
    if (on && !active) {   // 劇情或戰鬥回來：人物若不在遊戲目前所在的地點，就放回那裡
      refresh();
      const h = here();
      if (h && spawned && Math.hypot(me.x - h.x, me.y - (h.y + 16)) > ZONE_BLOCK) { me.x = h.x; me.y = h.y + 16; path = null; target = null; }
      if (h) lastZone = h.id;
      frozen = false;
    }
    active = on;
    return on;
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (layout() && spawned) {
      update(dt);
      // 路過中途的地點不要打斷找路。走到這次要去的地點，一進範圍就進去觸發；沒有目標、只是停在某個範圍裡，也一樣。
      const z = zoneAt();
      const dest = destNode();
      const arriving = z && !frozen && ((dest && z.id === dest.id) || (!me.moving && !(path && path.length)));
      if (arriving) {
        if (lastZone !== z.id) { lastZone = z.id; enter(z); }
      } else if (!z) {
        lastZone = null;
      }
      draw();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // 給無頭檢查用（不影響遊戲）
  function partGeom(p) {
    const im = img(p.src), h = (im.naturalWidth ? p.w * im.naturalHeight / im.naturalWidth : p.w);
    return { x: p.x, w: p.w, h, base: p.centered ? p.y + h / 2 : p.y, top: p.centered ? p.y - h / 2 : p.y - h, id: p.id, src: p.src };
  }
  function snapCam() {
    cam.x = Math.max(0, Math.min(W - vw / Z, me.x - vw / Z / 2));
    cam.y = Math.max(0, Math.min(H - vh / Z, me.y - vh / Z / 2));
  }
  function pickHouse() {
    const list = model.parts.filter((p) => /^(house_tile|house_tile_side|house_thatch|lm_qinghedu_hut)$/.test(p.id));
    return list.sort((a, b) => Math.abs(a.x - 520) + Math.abs((a.centered ? a.y : a.y) - 540) - (Math.abs(b.x - 520) + Math.abs(b.y - 540)))[0] || list[0];
  }
  function probeDepth(which) {
    const house = pickHouse();
    if (!house || !img(house.src).naturalWidth) return { ok: false, reason: "no-house" };
    const g = partGeom(house);
    const behind = { x: g.x, y: g.base - Math.max(48, g.h * 0.22) };
    const front = { x: g.x, y: g.base + 36 };
    const pos = which === "front" ? front : behind;
    me.x = pos.x; me.y = pos.y; me.dir = "down"; me.moving = false; me.walk = 0; path = null; target = null;
    snapCam(); layout();
    drawOpts = { skipLabels: true, skipStick: true }; draw();
    const empty = ctx.getImageData(0, 0, cv.width, cv.height);
    // house alpha on an isolated pass: clear, draw only this part
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    ctx.save(); ctx.scale(Z, Z); ctx.translate(-Math.round(cam.x), -Math.round(cam.y));
    drawPart(house); ctx.restore();
    const housePx = ctx.getImageData(0, 0, cv.width, cv.height);
    drawOpts = { skipLabels: true, skipStick: false }; draw();
    const withF = ctx.getImageData(0, 0, cv.width, cv.height);
    // figure mask: solid bg + stick
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#00ff00"; ctx.fillRect(0, 0, vw, vh);
    ctx.save(); ctx.scale(Z, Z); ctx.translate(-Math.round(cam.x), -Math.round(cam.y));
    drawStick(); ctx.restore();
    const fig = ctx.getImageData(0, 0, cv.width, cv.height);
    // restore normal frame
    drawOpts = {}; draw();
    const n = empty.data.length;
    let leak = 0, figPix = 0, housePix = 0, overlap = 0, visible = 0;
    for (let i = 0; i < n; i += 4) {
      const isFig = Math.abs(fig.data[i] - 0) + Math.abs(fig.data[i + 1] - 255) + Math.abs(fig.data[i + 2] - 0) > 40 && fig.data[i + 3] > 8;
      if (!isFig) continue;
      figPix += 1;
      const hA = housePx.data[i + 3];
      if (hA > 200) {
        housePix += 1; overlap += 1;
        // leaked if the composited pixel moved toward the figure (not still the house)
        const d = Math.abs(withF.data[i] - empty.data[i]) + Math.abs(withF.data[i + 1] - empty.data[i + 1]) + Math.abs(withF.data[i + 2] - empty.data[i + 2]);
        if (d > 18) leak += 1;
      } else if (hA < 16) {
        const d = Math.abs(withF.data[i] - empty.data[i]) + Math.abs(withF.data[i + 1] - empty.data[i + 1]) + Math.abs(withF.data[i + 2] - empty.data[i + 2]);
        if (d > 18) visible += 1;
      }
    }
    return { ok: true, which, id: house.id, base: g.base, pos, figPix, overlap, leak, visible, w: g.w, h: g.h };
  }
  function pickSteps() {
    return model.parts.find((p) => p.id === "lm_qinghedu_ferry") || model.parts.find((p) => p.id === "pier_steps") || null;
  }
  function stepStandPos(step) {
    const g = partGeom(step);
    // 渡口大石階的階梯在圖的左側，站在那兒，避開右邊的柳樹
    const x = step.id === "lm_qinghedu_ferry" ? g.x - g.w * 0.22 : g.x;
    const y = g.base - Math.max(14, g.h * 0.08);
    return { x, y };
  }
  function probeSteps() {
    const step = pickSteps();
    if (!step || !img(step.src).naturalWidth) return { ok: false, reason: "no-steps" };
    const g = partGeom(step), pos = stepStandPos(step);
    me.x = pos.x; me.y = pos.y; me.dir = "down"; me.moving = false; me.walk = 0; path = null; target = null;
    snapCam(); layout();
    // 只用遠景＋地面＋人物，不讓樹冠干擾「是不是被石階擋住」的判斷
    drawOpts = { skipLabels: true, skipStick: true, layers: ["far", "ground"] }; draw();
    const empty = ctx.getImageData(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    ctx.save(); ctx.scale(Z, Z); ctx.translate(-Math.round(cam.x), -Math.round(cam.y));
    drawPart(step); ctx.restore();
    const stepPx = ctx.getImageData(0, 0, cv.width, cv.height);
    drawOpts = { skipLabels: true, skipStick: false, layers: ["far", "ground"] }; draw();
    const withF = ctx.getImageData(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#00ff00"; ctx.fillRect(0, 0, vw, vh);
    ctx.save(); ctx.scale(Z, Z); ctx.translate(-Math.round(cam.x), -Math.round(cam.y));
    drawStick(); ctx.restore();
    const fig = ctx.getImageData(0, 0, cv.width, cv.height);
    drawOpts = {}; draw();
    const n = empty.data.length;
    let figPix = 0, overlap = 0, hidden = 0, shown = 0;
    for (let i = 0; i < n; i += 4) {
      const isFig = Math.abs(fig.data[i] - 0) + Math.abs(fig.data[i + 1] - 255) + Math.abs(fig.data[i + 2] - 0) > 40 && fig.data[i + 3] > 8;
      if (!isFig) continue;
      figPix += 1;
      const d = Math.abs(withF.data[i] - empty.data[i]) + Math.abs(withF.data[i + 1] - empty.data[i + 1]) + Math.abs(withF.data[i + 2] - empty.data[i + 2]);
      const changed = d > 18;
      if (changed) shown += 1;
      if (stepPx.data[i + 3] > 200) {
        overlap += 1;
        if (!changed) hidden += 1;
      }
    }
    return { ok: true, id: step.id, base: g.base, pos, figPix, overlap, hidden, shown, w: g.w, h: g.h, on: onSteps() };
  }
  window.__fr = { me, model, W, H, R, refresh, blockedAt, findPath, baseY, partGeom, pickHouse, probeDepth, pickSteps, probeSteps, layerOf, snapCam,
    goTo: (x, y) => { path = findPath(me.x, me.y, x, y); target = { x, y }; },
    place: (x, y) => { me.x = x; me.y = y; path = null; target = null; }, isFrozen: () => frozen, zoneAt };
})();
