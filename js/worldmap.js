(() => {
  /**
   * 第 3 期青禾渡區域圖（畫面與流程）。邏輯在 world.js；對話用 event.js；戰鬥與教學沿用 app.js 既有入口。
   * 點一下選中，再點一下（或按「走過去」）才走。可點範圍至少 44×44。減少動態時不播走路動畫。
   */
  const $ = (id) => document.getElementById(id);
  const W = () => window.ShanheWorld;
  const S = () => window.ShanheSave;

  let data = null; // { map, copy, quests, encounters, manifest }
  let hooks = {};
  let selected = null;
  let walking = false;
  let pendingArrival = null;
  let active = false;
  let mode = "area"; // area：區域圖；region：大地圖（第 3 步，只在私人頻道開）
  let pendingRegion = false; // 第 5 步：路上小事播完，接著播到點的劇情

  function big() { return data && data.bigmap ? data.bigmap : null; }

  /** 時節補丁（臘月、年節……）依序疊上去；舊資料只有 patch 一份。 */
  function patches() {
    const b = big();
    if (!b) return [];
    if (Array.isArray(b.patches)) return b.patches.filter(Boolean);
    return b.patch ? [b.patch] : [];
  }

  function firstHit(fn) {
    for (const p of patches()) {
      const hit = fn(p);
      if (hit) return hit;
    }
    return null;
  }

  /** 大地圖疊上補丁（第 5 步：依旗標解鎖、單向的路）。 */
  function G(save) {
    const b = big();
    return b ? W().overlayGraph(b.graph, patches(), save || S().load()) : null;
  }

  /** 目前所在的大地圖點有沒有區域圖（青禾渡有；第 5 步路上的點沒有，只在大地圖上）。 */
  function regionHasArea(save) {
    const b = big();
    if (!b) return true;
    const s = save || S().load();
    const r = (b.graph.regions || []).find((x) => (x.area || x.id) === s.world.region);
    return !r || Boolean(r.area);
  }

  /** 第 5 步：人在路上（所在的大地圖點沒有區域圖）。 */
  function onRoad(save) {
    // 沒有第 5 步補丁（公開頻道）時不算在路上：退回青禾渡區域圖，不把人困在大地圖。
    return patches().some((p) => p && p.region) && !regionHasArea(save);
  }

  /** 目前的區域圖：補丁依存檔併進去。 */
  function M(save) {
    const s = save || S().load();
    return patches().reduce((m, p) => W().applyAreaPatch(m, p, s), data.map);
  }

  function hintKeyFor(save) { return firstHit((p) => W().pickQuestHint(p, save)); }
  function patchTarget(save) { return firstHit((p) => W().pickTarget(p, save)); }

  /** 這一步在等日子（當天的事做完了，下一步的日子還沒到）：要去阿禾的茅棚。 */
  function waiting(save, step) { return Boolean(step) && !W().stepReady(step, save); }

  function stepTarget(save, step) {
    if (!step) return null;
    if (waiting(save, step)) return data.map.start_node;
    return step.target_node || patchTarget(save);
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function reducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function ui(key) { return (data && data.copy.ui[key]) || ""; }

  function withSave(fn) {
    let out;
    const next = S().update((save) => {
      out = fn(save);
      W().progressQuests(save, data.quests);
      return save;
    });
    return { save: next, out };
  }

  function toast(message) {
    const el = $("world-toast");
    if (!el) return;
    el.textContent = message || "";
    el.hidden = !message;
    window.clearTimeout(toast._t);
    if (message) toast._t = window.setTimeout(() => { el.hidden = true; }, 2600);
  }

  function nodeCopy(id) { return data.copy.nodes[id] || {}; }

  function reachInfo(save, id) {
    const here = save.world.node;
    if (id === here) return { ok: false, reason: "same" };
    return W().findPath(M(save), save, here, id);
  }

  function edgeClass(edge, save) {
    if (edge.locked) return "is-locked";
    return W().edgeOpen(edge, save) ? "is-open" : "is-closed";
  }

  function renderQuest(save) {
    const cur = renderQuestText(save);
    const host = $("world-quest-text");
    const bar = $("world-quest");
    if (bar && host) bar.hidden = host.textContent.trim() === "";
    return cur;
  }

  function renderQuestText(save) {
    const host = $("world-quest-text");
    if (!host) return null;
    const cur = W().currentQuest(save, data.quests);
    if (cur.quest && cur.step) {
      const qc = data.copy.quests[cur.quest.id] || { steps: {} };
      host.innerHTML = `<strong>${escapeHtml(qc.title)}</strong><span>${escapeHtml(qc.steps[cur.step.id] || "")}</span>`;
      return cur;
    }
    // 補丁提示（例如臘月還沒去渡口看一眼）：只有一句，不加粗標題。
    const hintKey = hintKeyFor(save);
    if (hintKey && ui(hintKey)) {
      host.innerHTML = `<span>${escapeHtml(ui(hintKey))}</span>`;
      return cur;
    }
    // 沒有進行中的任務：最後做完的任務若有收尾句就顯示。
    // 第 3 期的舊收尾「青禾渡這一段先到這裡。往官道分岔的路，還沒開。」不再顯示（安安 2026-12-04：清掉之前的尾巴）。
    const list = (data.quests && data.quests.quests) || [];
    const lastDone = list.slice().reverse().find((q) => save.quests[q.id] && save.quests[q.id].status === "done");
    const doneLine = lastDone && data.copy.quests[lastDone.id] && data.copy.quests[lastDone.id].done_line;
    if (doneLine) host.innerHTML = `<span>${escapeHtml(doneLine)}</span>`;
    else host.innerHTML = "";
    return cur;
  }

  function renderDay(save) {
    const el = $("world-day");
    if (!el) return;
    const text = dayText(save);
    el.textContent = text;
    el.hidden = !text;
  }

  function dayText(save) {
    // 大地圖第 5 步：補丁可以在某段時間只寫時節（例如「過了一年。」後、灶邊那一段播完前只寫「正月」）。
    const over = W().dayLabel(patches(), save);
    if (over && ui(over)) return ui(over);
    let text = "";
    if (save.world.season) {
      // 有定稿日子字的那天就用那天；沒有就沿用前面最近一個有字的日子，再沒有就只寫時節。
      const day = Math.max(1, Math.floor(Number(save.world.day || 1)));
      const s = save.world.season;
      for (let d = day; d >= 1 && !text; d -= 1) text = ui("day." + s + "." + d);
      if (!text) text = ui("season." + s);
    }
    return text;
  }

  function renderFoot(save) {
    const btn = $("btn-world-bigmap");
    const b = big();
    if (!btn) return;
    // 第 5 步走在路上（所在的點沒有區域圖）：沒有「回青禾渡」。
    btn.hidden = !b || onRoad(save);
    if (b) btn.textContent = mode === "region" ? b.copy.ui.back_area : b.copy.ui.bigmap;
    // 任務下一處在大地圖上：在「大地圖」按鈕上做記號（心裡的帳開著時）。
    const cur = b && ql() && mode === "area" ? W().currentQuest(save, data.quests) : null;
    btn.classList.toggle("has-target", Boolean(cur && cur.step && cur.step.target_region && !waiting(save, cur.step)));
  }

  function actionLabel(action) {
    if (action.label && ui(action.label)) return ui(action.label);
    if (action.type === "talk") return ui("talk");
    if (action.type === "inspect") return ui("inspect");
    if (action.type === "rest") return ui("rest");
    if (action.type === "stage") return ui("enter");
    return ui("walk");
  }

  function renderDrawer(save) {
    const id = selected || save.world.node;
    const node = W().nodeById(M(save), id);
    const nc = nodeCopy(id);
    const name = $("world-node-name");
    const blurb = $("world-node-blurb");
    const actions = $("world-actions");
    if (name) name.textContent = nc.label || "";
    if (blurb) blurb.textContent = node && node.locked ? (nc.locked_text || "") : W().pickBlurb(nc, save);
    if (!actions) return;
    actions.innerHTML = "";
    if (!node) return;
    if (id !== save.world.node) {
      if (node.locked) {
        const tag = document.createElement("span");
        tag.className = "world-locked-tag";
        tag.textContent = ui("locked");
        actions.appendChild(tag);
        return;
      }
      const reach = reachInfo(save, id);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn seal world-act";
      btn.textContent = ui("walk");
      btn.disabled = !reach.ok || walking;
      btn.onclick = () => walkTo(id);
      actions.appendChild(btn);
      return;
    }
    W().actionsFor(node, save).forEach((action) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = actionLabel(action);
      // 跳日子這類長按鈕字（例如「天亮了，是正月初一。」）用寬一點的印章鈕，不擠成三行。
      btn.className = "btn seal world-act" + (btn.textContent.length > 3 ? " is-wide" : "");
      btn.disabled = walking;
      btn.onclick = () => runAction(action);
      actions.appendChild(btn);
    });
  }


  function catalog() { return data && data.catalog ? data.catalog : null; }
  function areaScene() { return data && data.scene ? data.scene : null; }
  function regionScene() { return data && data.regionScene ? data.regionScene : null; }
  function sceneForMode() { return mode === "region" ? regionScene() : areaScene(); }
  function patchForScene() { return big() && big().patch ? big().patch : null; }

  function escapeAttr(value) { return escapeHtml(value).replace(/`/g, ""); }

  /** 風景層在路與點下面。沒有場景檔就回空字串，維持原本紙面。 */
  function renderPartsLayer(scene, save, sheet) {
    const cat = catalog();
    if (!scene || !cat || !W().applyScenePatch) return "";
    const resolved = W().applyScenePatch(scene, patchForScene(), save);
    const ref = Number(resolved.ref_width || cat.ref_width || 800);
    const sw = sheet.clientWidth || 1;
    const sh = sheet.clientHeight || 1;
    const buckets = { far: [], ground: [], mid: [], near: [] };
    (resolved.parts || []).forEach((part) => {
      const meta = cat.parts && cat.parts[part.id];
      if (!meta || meta.kind === "overlay") return;
      const scale = Number(part.scale != null ? part.scale : 1);
      const widthPct = (Number(meta.w) / ref) * scale * 100;
      const x = Number(part.x) + ((Number(part.ox) || 0) / ref) * 100;
      const y = Number(part.y) + ((Number(part.oy) || 0) * (sw / ref) / sh) * 100;
      const anchor = meta.anchor || "bottom-center";
      const ty = anchor === "center" ? "-50%" : "-100%";
      const flip = part.flip ? " scaleX(-1)" : "";
      const src = "assets/world/parts/" + (meta.file || (part.id + ".png"));
      buckets[part.layer] && buckets[part.layer].push(
        `<img class="world-part" alt="" draggable="false" src="${escapeAttr(src)}" style="left:${x}%;top:${y}%;width:${widthPct}%;transform:translate(-50%,${ty})${flip}">`
      );
    });
    const season = save && save.world ? save.world.season : null;
    const tint = season && resolved.season_tints ? resolved.season_tints[season] : null;
    let extras = "";
    if (tint && tint.tint) {
      extras += `<div class="world-parts-tint" style="background:${escapeAttr(tint.tint)};opacity:${Number(tint.opacity != null ? tint.opacity : 0.28)}"></div>`;
    }
    if (tint && tint.overlay && cat.parts && cat.parts[tint.overlay]) {
      const file = cat.parts[tint.overlay].file || (tint.overlay + ".png");
      const src = "assets/world/parts/" + file;
      let op = Number(tint.overlay_opacity != null ? tint.overlay_opacity : 1);
      if (!(op > 0)) op = 1;
      const times = Math.max(1, Math.min(3, Math.ceil(op)));
      const each = Math.min(1, op / times);
      for (let i = 0; i < times; i += 1) {
        extras += `<img class="world-parts-overlay" alt="" draggable="false" src="${escapeAttr(src)}" style="opacity:${each}">`;
      }
    }
    const body = buckets.far.join("") + buckets.ground.join("") + buckets.mid.join("") + buckets.near.join("");
    if (!body && !extras) return "";
    return `<div class="world-parts" aria-hidden="true"><div class="world-parts-stack">${body}</div>${extras}</div>`;
  }

  function render() {
    if (!data) return;
    const save = S().load();
    const sheet = $("world-sheet");
    if (!sheet) return;
    renderDay(save);
    renderFoot(save);
    renderLogButton(save);
    renderStoryButton();
    if (mode === "region") {
      renderRegion(save, sheet);
      return;
    }
    const title = $("world-title");
    if (title) title.textContent = data.copy.area_name || "";
    sheet.classList.remove("is-region");
    const map = M(save);
    const cur = renderQuest(save);
    const target = (cur && cur.step ? stepTarget(save, cur.step) : null) || patchTarget(save);
    const pos = Object.fromEntries(map.nodes.map((n) => [n.id, n]));
    const lines = map.edges.map((e) => {
      const a = pos[e.a];
      const b = pos[e.b];
      return `<line class="world-edge ${edgeClass(e, save)}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" vector-effect="non-scaling-stroke"/>`;
    }).join("");
    const scene = areaScene();
    const hideRiver = Boolean(scene && scene.hide_river);
    const river = hideRiver ? "" : `<path class="world-river" d="M -4 90 C 16 82, 30 96, 50 89 C 70 82, 82 94, 104 86" vector-effect="non-scaling-stroke"/>`;
    const svg = `<svg class="world-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${river}${lines}</svg>`;
    const here = save.world.node;
    const markTarget = ql() && target && target !== here ? target : null;
    const nodes = map.nodes.map((n) => {
      const nc = nodeCopy(n.id);
      const cls = ["world-node"];
      if (n.id === here) cls.push("is-here");
      if (n.id === selected) cls.push("is-selected");
      if (n.id === target) cls.push("is-target");
      if (n.locked) cls.push("is-locked");
      else if (n.id !== here && !reachInfo(save, n.id).ok) cls.push("is-closed");
      return `<button type="button" class="${cls.join(" ")}" data-id="${escapeHtml(n.id)}" style="left:${n.x}%;top:${n.y}%;"
        aria-pressed="${n.id === selected ? "true" : "false"}" aria-label="${escapeHtml((nc.label || n.id) + (n.id === markTarget ? "，" + qlUi("marker.label") : ""))}">
        <span class="world-dot" aria-hidden="true"></span>${n.id === markTarget ? '<span class="world-marker" aria-hidden="true"></span>' : ""}
        <span class="world-node-label">${escapeHtml(nc.label || "")}</span>
      </button>`;
    }).join("");
    const herePos = pos[here] || pos[map.start_node];
    let token = sheet.querySelector(".world-token");
    const tokenLeft = herePos.x + "%";
    const tokenTop = herePos.y + "%";
    sheet.innerHTML = renderPartsLayer(scene, save, sheet) + svg + nodes;
    token = token || document.createElement("span");
    token.className = "world-token" + (reducedMotion() ? " no-motion" : "");
    token.setAttribute("aria-hidden", "true");
    token.textContent = "禾";
    sheet.appendChild(token);
    // 先在舊位置掛上，下一幀再移，CSS transition 才會走。
    if (typeof requestAnimationFrame === "function" && !reducedMotion()) {
      requestAnimationFrame(() => { token.style.left = tokenLeft; token.style.top = tokenTop; });
    } else {
      token.style.left = tokenLeft;
      token.style.top = tokenTop;
    }
    sheet.querySelectorAll(".world-node").forEach((btn) => {
      btn.addEventListener("click", () => onTap(btn.getAttribute("data-id")));
    });
    sheet.classList.toggle("is-night", save.world.time === "night");
    const seed = $("world-seed");
    if (seed) seed.textContent = ui("seed").replace("{seed}", String(save.world.explore_seed));
    renderDrawer(save);
  }

  function onTap(id) {
    if (walking) return;
    if (mode === "region") {
      onRegionTap(id);
      return;
    }
    const save = S().load();
    if (id !== selected) {
      selected = id;
      render();
      const node = W().nodeById(M(save), id);
      if (node && node.locked) toast(nodeCopy(id).locked_text || ui("locked"));
      else if (id !== save.world.node && !reachInfo(save, id).ok && save.world.time === "night") toast(ui("night_blocked"));
      else toast("");
      return;
    }
    if (id === save.world.node) return;
    walkTo(id);
  }

  async function walkTo(id) {
    if (walking) return;
    const save0 = S().load();
    const res = reachInfo(save0, id);
    if (!res.ok) {
      if (res.reason === "locked") toast(nodeCopy(id).locked_text || ui("locked"));
      else if (save0.world.time === "night") toast(ui("night_blocked"));
      return;
    }
    walking = true;
    toast("");
    const stepMs = reducedMotion() ? 0 : 260;
    for (let i = 0; i < res.path.length; i += 1) {
      const nodeId = res.path[i];
      const edge = res.edges[i];
      const { out: enc } = withSave((save) => {
        const hit = W().rollEncounter(save, edge, data.encounters);
        save.world.step_count += 1;
        save.world.node = nodeId;
        return hit;
      });
      selected = nodeId;
      render();
      if (stepMs) await sleep(stepMs * (edge.steps || 1));
      const after = S().load();
      const trig = W().arrivalFor(W().nodeById(M(after), nodeId), after);
      if (enc) {
        walking = false;
        pendingArrival = trig ? nodeId : null;
        playEncounter(enc);
        return;
      }
      if (trig) {
        walking = false;
        runTrigger(trig);
        return;
      }
    }
    walking = false;
    selected = S().load().world.node;
    render();
    logTick();
  }

  function runTrigger(trig) {
    if (trig.effects && trig.effects.length) {
      withSave((save) => { W().applyEffects(save, trig.effects, data.quests); });
    }
    if (trig.script) {
      playScript(data.copy.scripts[trig.script], { title: data.copy.scripts[trig.script].title });
      return;
    }
    if (trig.stage_id) {
      launchStage(trig.stage_id);
      return;
    }
    render();
  }

  function playEncounter(entry) {
    if (entry.type === "event") {
      const script = data.copy.events[entry.event];
      playScript(script, { title: script.title, meta: ui("encounter") });
      return;
    }
    if (entry.type === "battle" && entry.stage_id) launchStage(entry.stage_id);
  }

  function runAction(action) {
    const save = S().load();
    if (action.type === "talk") {
      const npc = data.copy.npcs[action.npc];
      const talk = W().pickTalk(npc, save);
      if (!talk) return;
      playScript(talk.script, { title: npc.name, talkId: talk.id });
      return;
    }
    if (action.type === "inspect") {
      const script = data.copy.inspects[action.inspect];
      playScript(script, { title: script.title });
      return;
    }
    if (action.type === "rest") {
      const script = data.copy.scripts[action.script];
      playScript(script, { title: script.title });
      return;
    }
    if (action.type === "stage") launchStage(action.stage_id);
    if (action.type === "pass") {
      // 跳日子（大地圖第 4 步）：只換日子，不開劇情畫面。
      withSave((s) => { W().applyEffects(s, action.effects, data.quests); });
      selected = S().load().world.node;
      render();
      logTick();
      runAuto();
    }
  }

  function playScript(script, opts) {
    const o = opts || {};
    if (!script) return;
    active = true;
    hooks.showScreen("event");
    // 第 5 步的劇情（script.show_day）：右上角寫當天日子，段落中途換日子時跟著換。
    const showDay = !o.meta && script.show_day === true;
    const syncDay = () => {
      if (!showDay) return;
      const el = $("event-meta");
      if (el) el.textContent = dayText(S().load());
    };
    window.ShanheEvent.start({
      script,
      title: o.title || "",
      meta: showDay ? dayText(S().load()) : (o.meta || ""),
      onSceneEffects: (effects) => {
        withSave((save) => { W().applyEffects(save, effects, data.quests); });
        syncDay();
      },
      onFinished: (payload) => {
        const { out: battle } = withSave((save) => {
          if (o.talkId) save.flags["talked." + o.talkId] = true;
          return W().applyEffects(save, payload.effects, data.quests).battle;
        });
        syncDay();
        if (battle) {
          launchStage(battle);
          return;
        }
        if (payload.auto_return) back();
      },
    }).catch((err) => hooks.showFatal && hooks.showFatal(err.message));
  }

  function launchStage(stageId) {
    const node = ((data.manifest && data.manifest.nodes) || []).find((n) => n.id === stageId);
    if (!node) return;
    active = true;
    hooks.enterStage(node, { onReturn: (result) => stageReturned(stageId, result) });
  }

  function stageReturned(stageId, result) {
    const save = S().load();
    const scripted = ((data.encounters && data.encounters.scripted) || []).find((s) => s.stage_id === stageId
      && s.node === save.world.node && (!s.quest_step || W().evalCond({ quest_step: s.quest_step }, save)));
    if (scripted && result) {
      const fx = (scripted.after_effects || {})[result] || (scripted.after_effects || {})["*"];
      if (fx) withSave((s) => { W().applyEffects(s, fx, data.quests); });
      const key = (scripted.after || {})[result];
      if (key && data.copy.scripts[key]) {
        playScript(data.copy.scripts[key], { title: data.copy.scripts[key].title });
        return;
      }
    }
    show();
  }

  function back() {
    if (pendingRegion) {
      pendingRegion = false;
      runRegionArrival();
      return;
    }
    show();
    if (pendingArrival) {
      const id = pendingArrival;
      pendingArrival = null;
      const save = S().load();
      if (save.world.node === id) {
        const trig = W().arrivalFor(W().nodeById(M(save), id), save);
        if (trig) {
          runTrigger(trig);
          return;
        }
      }
    }
    runAuto();
  }

  /** 補丁的自動段（例如合買帖「收齊」）：條件成立就播一次。 */
  function runAuto() {
    if (!patches().length) return false;
    const save = S().load();
    const auto = firstHit((p) => W().pickAuto(p, save));
    if (!auto) return false;
    withSave((s) => { s.flags["auto." + auto.id] = true; });
    const script = data.copy.scripts[auto.script];
    if (!script) return false;
    playScript(script, { title: script.title });
    return true;
  }

  // ---- 大地圖 ----

  function regionCopy(id) { return (big().copy.regions || {})[id] || {}; }

  function currentRegion(save) {
    const g = big().graph;
    const r = (g.regions || []).find((x) => (x.area || x.id) === save.world.region);
    return r ? r.id : g.start_region;
  }

  function regionVisited(save, id) {
    return id === currentRegion(save) || Boolean(save.flags["visited." + id]);
  }

  function regionTarget(save) {
    const cur = W().currentQuest(save, data.quests);
    return cur && cur.step && cur.step.target_region && !waiting(save, cur.step) ? cur.step.target_region : null;
  }

  function renderRegion(save, sheet) {
    const b = big();
    const g = G(save);
    const title = $("world-title");
    if (title) title.textContent = b.copy.ui.bigmap;
    renderQuest(save);
    sheet.classList.add("is-region");
    sheet.classList.remove("is-night");
    const here = currentRegion(save);
    const pos = Object.fromEntries(g.regions.map((r) => [r.id, r]));
    const lines = g.routes.map((e) => {
      const a = pos[e.a];
      const c = pos[e.b];
      const cls = (pos[e.a].locked || pos[e.b].locked || e.locked) ? "is-closed" : (W().edgeOpen(e, save) ? "is-open" : "is-closed");
      return `<line class="world-edge ${cls}" x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" vector-effect="non-scaling-stroke"/>`;
    }).join("");
    const svg = `<svg class="world-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>`;
    const regionParts = renderPartsLayer(regionScene(), save, sheet);
    if (!selected || !pos[selected]) selected = here;
    const target = ql() ? regionTarget(save) : null;
    const nodes = g.regions.map((r) => {
      const rc = regionCopy(r.id);
      const cls = ["world-node"];
      const mark = target && r.id === target && r.id !== here;
      if (r.id === here) cls.push("is-here");
      if (r.id === selected) cls.push("is-selected");
      if (mark) cls.push("is-target");
      if (r.locked) cls.push("is-locked");
      return `<button type="button" class="${cls.join(" ")}" data-id="${escapeHtml(r.id)}" style="left:${r.x}%;top:${r.y}%;"
        aria-pressed="${r.id === selected ? "true" : "false"}" aria-label="${escapeHtml((rc.label || r.id) + (mark ? "，" + qlUi("marker.label") : ""))}">
        <span class="world-dot" aria-hidden="true"></span>${mark ? '<span class="world-marker" aria-hidden="true"></span>' : ""}
        <span class="world-node-label">${escapeHtml(rc.label || "")}</span>
      </button>`;
    }).join("");
    sheet.innerHTML = regionParts + svg + nodes;
    const token = document.createElement("span");
    token.className = "world-token no-motion";
    token.setAttribute("aria-hidden", "true");
    token.textContent = "禾";
    token.style.left = pos[here].x + "%";
    token.style.top = pos[here].y + "%";
    sheet.appendChild(token);
    sheet.querySelectorAll(".world-node").forEach((btn) => {
      btn.addEventListener("click", () => onTap(btn.getAttribute("data-id")));
    });
    renderRegionDrawer(save);
  }

  function renderRegionDrawer(save) {
    const b = big();
    const g = G(save);
    const id = selected;
    const r = W().nodeById({ nodes: g.regions }, id);
    const rc = regionCopy(id);
    const name = $("world-node-name");
    const blurb = $("world-node-blurb");
    const actions = $("world-actions");
    if (name) name.textContent = rc.label || "";
    let text = "";
    const extra = id === currentRegion(save) ? W().regionEntries(patches(), save, "blurbs", id)[0] : null;
    if (r && r.locked) text = b.copy.ui.locked_text;
    else if (extra && ui(extra.ui)) text = ui(extra.ui);
    else if (regionVisited(save, id)) text = rc.note || "";
    else {
      const res = W().regionPath(g, save, currentRegion(save), id);
      if (res.ok) text = res.half_days >= 2 ? b.copy.ui.one_day : b.copy.ui.half_day;
    }
    if (blurb) blurb.textContent = text;
    if (!actions) return;
    actions.innerHTML = "";
    if (!r) return;
    if (r.locked) {
      const tag = document.createElement("span");
      tag.className = "world-locked-tag";
      tag.textContent = b.copy.ui.locked;
      actions.appendChild(tag);
      return;
    }
    if (id === currentRegion(save) && onRoad(save)) {
      // 第 5 步路上的點：只有補丁給的按鈕（例如集鎮「屋簷下蹲一夜」）；到點劇情沒播完，也留一顆按鈕再播。
      const pending = W().regionArrival(patches(), save, id);
      const list = (pending && pending.label ? [pending] : []).concat(W().regionEntries(patches(), save, "actions", id));
      list.forEach((a) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = ui(a.label);
        btn.className = "btn seal world-act" + (btn.textContent.length > 3 ? " is-wide" : "");
        btn.disabled = walking;
        btn.onclick = () => {
          const script = data.copy.scripts[a.script];
          if (script) playScript(script, { title: script.title });
        };
        actions.appendChild(btn);
      });
      return;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn seal world-act";
    if (id === currentRegion(save)) {
      btn.textContent = b.copy.ui.back_area;
      btn.onclick = () => leaveRegion();
    } else {
      btn.textContent = b.copy.ui.walk;
      btn.disabled = walking || !W().regionPath(g, save, currentRegion(save), id).ok;
      btn.onclick = () => travelRegion(id);
    }
    actions.appendChild(btn);
  }

  /**
   * 第 5 步：在大地圖上走一段路（一次只走到下一個點，半日一段照播）。
   * 走完套路的 effects（對齊正文時辰），有路上小事先播，再播到點的劇情。不開打。
   */
  async function travelRegion(id) {
    if (walking || !big()) return;
    const save0 = S().load();
    const g = G(save0);
    const res = W().regionPath(g, save0, currentRegion(save0), id);
    if (!res.ok) {
      const r = W().nodeById({ nodes: g.regions }, id);
      toast(r && r.locked ? big().copy.ui.locked_text : "");
      return;
    }
    const edge = res.edges[0];
    const dest = res.path[0];
    const seg = W().regionSegment(patches(), save0, edge.id);
    walking = true;
    toast("");
    withSave((s) => {
      W().applyTravel(s, g, { ok: true, path: [dest], edges: [edge], half_days: Math.max(1, Number(edge.half_days) || 1) });
      if (seg && seg.effects.length) W().applyEffects(s, seg.effects, data.quests);
      s.flags["visited." + dest] = true;
      return null;
    });
    selected = dest;
    render();
    if (!reducedMotion()) await sleep(420);
    walking = false;
    if (seg && seg.event && data.copy.events[seg.event]) {
      pendingRegion = true;
      const script = data.copy.events[seg.event];
      playScript(script, { title: script.title, meta: ui("encounter") });
      return;
    }
    runRegionArrival();
  }

  function runRegionArrival() {
    const save = S().load();
    const trig = W().regionArrival(patches(), save, currentRegion(save));
    const script = trig && trig.script ? data.copy.scripts[trig.script] : null;
    if (script) {
      playScript(script, { title: script.title });
      return;
    }
    show();
    logTick();
  }

  function onRegionTap(id) {
    const save = S().load();
    const r = W().nodeById({ nodes: big().graph.regions }, id);
    if (id !== selected) {
      selected = id;
      render();
      toast(r && r.locked ? big().copy.ui.locked_text : "");
      return;
    }
    if (id === currentRegion(save)) leaveRegion();
    else travelRegion(id);
  }

  function enterRegion() {
    if (!big()) return;
    mode = "region";
    selected = null;
    toast("");
    render();
  }

  function leaveRegion() {
    if (onRoad()) return;
    mode = "area";
    withSave((s) => { s.flags["bigmap.back"] = true; });
    selected = S().load().world.node;
    toast("");
    render();
  }

  function toggleRegion() {
    if (mode === "region") leaveRegion();
    else enterRegion();
  }

  function show() {
    active = true;
    hooks.showScreen("world");
    if (hooks.setHash) hooks.setHash("world");
    const save = withSave(() => null).save;
    mode = mode === "region" && big() ? "region" : "area";
    // 第 5 步走在路上：所在的點沒有區域圖，只看大地圖。
    if (big() && onRoad(save)) mode = "region";
    if (!selected) selected = mode === "region" ? null : save.world.node;
    render();
    if (!save.flags["seen.opening"] && W().evalCond({ quest_step: ["q-qh-night", "go_shed"] }, save)) {
      playScript(data.copy.scripts.opening, { title: data.copy.scripts.opening.title });
    }
    startLogTimer();
    logTick();
  }

  // ---- 心裡的帳（大地圖第 4 步）：任務記錄、目標小記號、阿禾的提醒 ----

  function QL() { return window.ShanheQuestLog; }
  function ql() { return data && data.questlog && QL() ? data.questlog : null; }
  function qlUi(key) { const c = ql(); return (c && c.ui && c.ui[key]) || ""; }

  // ---- 江湖故事（任務記錄；字在 assets/world/jianghu.story.json，邏輯在 story.js） ----

  function SY() { return window.ShanheStory; }
  function story() { return data && data.story && SY() ? data.story : null; }
  function syUi(key) { const c = story(); return (c && c.ui && c.ui[key]) || ""; }
  let storyTab = "main";

  function renderStoryButton() {
    const btn = $("btn-world-story");
    if (!btn) return;
    if (!story()) { btn.hidden = true; return; }
    btn.hidden = false;
    btn.textContent = syUi("button");
  }

  function storyStepHtml(x) {
    if (x.kind === "done") {
      return `<li class="story-step is-done"><p class="story-line">${escapeHtml(x.line)}</p></li>`;
    }
    const checks = x.checks ? `<ul class="story-checks">${x.checks.map((c) => `<li class="${c.done ? "is-done" : "is-todo"}">`
      + `<span class="story-check-name">${escapeHtml(c.label)}</span><span class="story-check-state">${escapeHtml(c.done ? x.checkDone : x.checkTodo)}</span></li>`).join("")}</ul>` : "";
    return `<li class="story-step is-now" data-step="${escapeHtml(x.id)}">`
      + `<span class="story-now-tag">${escapeHtml(syUi("now"))}</span>`
      + (x.waiting ? `<p class="story-wait">${escapeHtml(syUi("wait"))}</p>` : "")
      + `<p class="story-hint">${escapeHtml(x.hint)}</p>${checks}</li>`;
  }

  function storyQuestHtml(card) {
    const steps = (card.summary ? `<p class="story-summary">${escapeHtml(card.summary)}</p>` : "")
      + `<ol class="story-steps">${card.steps.map(storyStepHtml).join("")}</ol>`;
    const fin = card.finalLine ? `<p class="story-final">${escapeHtml(card.finalLine)}</p>` : "";
    if (card.status === "done") {
      return `<details class="story-quest is-done" data-quest="${escapeHtml(card.id)}"><summary><strong>${escapeHtml(card.title)}</strong></summary>${steps}${fin}</details>`;
    }
    return `<article class="story-quest is-current" data-quest="${escapeHtml(card.id)}"><h3 class="story-quest-name">${escapeHtml(card.title)}</h3>${steps}</article>`;
  }

  function storyTabHtml(tab, content) {
    const parts = [];
    if (content.current.length) parts.push(content.current.map(storyQuestHtml).join(""));
    else if (content.done.length) parts.push(`<p class="story-empty">${escapeHtml(syUi("empty." + tab))}</p>`);
    if (content.done.length) parts.push(`<h3 class="story-group">${escapeHtml(syUi("done_group"))}</h3>` + content.done.map(storyQuestHtml).join(""));
    if (!parts.length) return `<p class="story-empty">${escapeHtml(syUi("empty." + tab))}</p>`;
    return parts.join("");
  }

  function renderStory() {
    const sc = story();
    if (!sc) return;
    const save = S().load();
    const built = SY().build(save, sc, {
      questDefs: data.quests,
      evalCond: W().evalCond,
      stepReady: W().stepReady,
    });
    const tabs = ["main", "side", "errand"];
    $("world-story-title").textContent = syUi("title");
    $("world-story-tabs").innerHTML = tabs.map((t) => `<button type="button" role="tab" class="story-tab${t === storyTab ? " is-on" : ""}" `
      + `data-tab="${t}" aria-selected="${t === storyTab}">${escapeHtml(syUi("tab." + t))}</button>`).join("");
    $("world-story-tabs").querySelectorAll("button").forEach((b) => { b.onclick = () => { storyTab = b.dataset.tab; renderStory(); }; });
    $("world-story-body").innerHTML = storyTabHtml(storyTab, built[storyTab]);
    const draft = $("world-story-draft");
    // 畫面上只要有一句還是暫用稿，就在下面小字註明；全是定稿就不顯示。
    const shown = built[storyTab];
    const anyDraft = shown.current.concat(shown.done).some((c) => c.steps.some((x) => x.draft) || (c.summary && c.summaryDraft));
    if (draft) { draft.textContent = anyDraft ? syUi("draft_mark") : ""; draft.hidden = !anyDraft; }
    $("btn-world-story-close").textContent = syUi("close");
  }

  function openStory() {
    if (!story()) return;
    storyTab = "main";
    renderStory();
    $("world-story").hidden = false;
    const body = $("world-story-body");
    const now = body.querySelector(".is-now");
    if (now && now.scrollIntoView) now.scrollIntoView({ block: "nearest" });
    $("btn-world-story-close").focus();
  }

  function closeStory() {
    const el = $("world-story");
    if (el) el.hidden = true;
    const btn = $("btn-world-story");
    if (btn && !btn.hidden) btn.focus();
  }

  function questHintKey(save) { return hintKeyFor(save); }

  function targetFor(save, questId, step) {
    const cur = W().currentQuest(save, data.quests);
    if (step && waiting(save, step)) return data.map.start_node;
    if (step && step.target_node) return step.target_node;
    if (step && step.target_region) return step.target_region;
    if (cur && cur.quest && cur.quest.id === questId) return patchTarget(save);
    return null;
  }

  function logEntries(save) {
    const hintKey = questHintKey(save);
    return QL().entries(save, {
      questDefs: data.quests,
      copy: data.copy,
      targetFor,
      nodeLabel: (id) => nodeCopy(id).label || (big() ? regionCopy(id).label || "" : ""),
      hint: hintKey ? { text: ui(hintKey), target: patchTarget(save) } : null,
    });
  }

  function renderLogButton(save) {
    const btn = $("btn-world-log");
    if (!btn) return;
    if (!ql() || (mode === "region" && !onRoad(save))) { btn.hidden = true; return; }
    btn.hidden = false;
    btn.textContent = qlUi("log.button");
    const e = logEntries(save);
    btn.classList.toggle("has-new", e.active.some((x) => x.isNew));
  }

  function openLog() {
    if (!ql()) return;
    const save = S().load();
    const e = logEntries(save);
    const body = $("world-log-body");
    const item = (x, withNext) => `<div class="world-log-item">`
      + (x.title ? `<p class="world-log-name"><strong>${escapeHtml(x.title)}</strong>${x.isNew ? `<span class="tag-new">${escapeHtml(qlUi("log.new"))}</span>` : ""}</p>` : "")
      + ((x.hint || x.line) ? `<p class="world-log-line">${escapeHtml(x.hint || x.line)}${!x.title && x.isNew ? `<span class="tag-new">${escapeHtml(qlUi("log.new"))}</span>` : ""}</p>` : "")
      + (withNext ? `<p class="world-log-next">${escapeHtml(x.next ? qlUi("log.next") + x.next : qlUi("log.next_any"))}</p>` : "")
      + "</div>";
    let html = `<h3>${escapeHtml(qlUi("log.active"))}</h3>`;
    html += e.active.length ? e.active.map((x) => item(x, true)).join("") : `<div class="world-log-item"><p class="world-log-line">${escapeHtml(qlUi("log.empty"))}</p></div>`;
    if (e.done.length) html += `<h3>${escapeHtml(qlUi("log.done"))}</h3>` + e.done.slice().reverse().map((x) => item(x, false)).join("");
    $("world-log-title").textContent = qlUi("log.title");
    body.innerHTML = html;
    $("btn-world-log-close").textContent = qlUi("log.close");
    $("world-log").hidden = false;
    S().update((s) => { QL().markSeen(s, e.active.map((x) => x.id)); return s; });
    $("btn-world-log-close").focus();
  }

  function closeLog() {
    const el = $("world-log");
    if (el) el.hidden = true;
    render();
    const btn = $("btn-world-log");
    if (btn && !btn.hidden) btn.focus();
  }

  function showRemind(text) {
    const el = $("world-remind");
    if (!el) return;
    $("world-remind-who").textContent = qlUi("log.speaker");
    $("world-remind-text").textContent = text;
    el.hidden = false;
    window.clearTimeout(showRemind._t);
    showRemind._t = window.setTimeout(() => { el.hidden = true; }, 6000);
  }

  /**
   * 任務有沒有往前：有就重新起算；沒有而且走夠或停夠了，阿禾說一句。
   * addMs：計時器每次加的「地圖看得見」的時間（劇情、選項、心裡的帳開著、分頁在背景時不加）。
   */
  function logTick(addMs) {
    if (!ql() || !data) return;
    let rem = null;
    S().update((save) => {
      const key = QL().progressKey(save, data.quests, W().currentQuest, questHintKey(save), (step) => waiting(save, step));
      if (QL().noteProgress(save, key)) {
        const el = $("world-remind");
        if (el) el.hidden = true;
        return save;
      }
      if (addMs) QL().addIdle(save, addMs);
      rem = QL().dueReminder(save, ql().reminders, ql().timing);
      return save;
    });
    if (rem) showRemind(rem.text);
    renderLogButton(S().load());
  }

  function pageVisible() {
    return typeof document === "undefined" || !document.visibilityState || document.visibilityState === "visible";
  }

  function worldVisible() {
    const el = $("world-screen");
    const ev = $("event-screen");
    const log = $("world-log");
    const sty = $("world-story");
    return Boolean(el && !el.hidden && (!ev || ev.hidden) && (!log || log.hidden) && (!sty || sty.hidden)) && (mode === "area" || onRoad()) && !walking && pageVisible();
  }

  const TICK_MS = 5000;
  function startLogTimer() {
    if (startLogTimer._t || !ql()) return;
    let last = Date.now();
    startLogTimer._t = window.setInterval(() => {
      const now = Date.now();
      const dt = Math.min(TICK_MS, Math.max(0, now - last));
      last = now;
      if (worldVisible()) logTick(dt);
    }, TICK_MS);
  }

  function isActive() { return active; }
  function deactivate() { active = false; }

  function resetView() {
    selected = null;
    pendingArrival = null;
    walking = false;
  }

  function mount(options) {
    hooks = options.hooks || {};
    data = options.data;
    if ($("btn-world-log")) $("btn-world-log").onclick = openLog;
    if ($("btn-world-log-close")) $("btn-world-log-close").onclick = closeLog;
    if ($("world-log")) $("world-log").addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeLog(); });
    if ($("btn-world-story")) $("btn-world-story").onclick = openStory;
    if ($("btn-world-story-close")) $("btn-world-story-close").onclick = closeStory;
    if ($("world-story")) $("world-story").addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeStory(); });
    if (data.story) {
      // 字表有誤就不開按鈕（不影響其他功能），錯誤印在主控台。
      const errs = SY() ? SY().validate(data.story, data.quests, W().COND_KEYS) : ["story.js 沒載入"];
      if (errs.length) { console.warn("江湖故事字表有誤：" + errs.join("；")); data.story = null; }
    }
    const title = $("world-title");
    if (title) title.textContent = data.copy.area_name || "";
    const qk = $("world-quest-k");
    if (qk) qk.textContent = ui("quest_bar");
    const validateScript = window.ShanheEvent && window.ShanheEvent.validateScript;
    let checkMap = data.map;
    const b = big();
    if (b) {
      let errs = W().validateRegionGraph(b.graph);
      // 補丁依序併入後一起檢查（用一份假存檔讓各補丁的時節條件都成立）。
      const fake = { world: { season: "layue", day: 1, time: "morning" }, flags: { "nianjie.on": true, "s5.on": true }, quests: {}, stages: {}, inventory: {} };
      patches().forEach((p) => {
        errs = errs.concat(W().validateAreaPatch(checkMap, p));
        checkMap = W().applyAreaPatch(checkMap, p, fake);
        (p.autos || []).forEach((a) => {
          if (!data.copy.scripts[a.script]) throw new Error("大地圖檔有誤：找不到事件稿 " + a.script);
        });
        (p.day_labels || []).forEach((h) => {
          if (!data.copy.ui[h.ui]) throw new Error("大地圖檔有誤：找不到日子字 " + h.ui);
        });
        (p.quest_hints || []).concat(p.always_quest_hints || []).forEach((h) => {
          if (!data.copy.ui[h.ui]) throw new Error("大地圖檔有誤：找不到提示字 " + h.ui);
        });
      });
      patches().forEach((p) => { errs = errs.concat(W().validateRegionPatch(b.graph, p, data.copy)); });
      const rids = new Set((b.graph.regions || []).map((r) => r.id));
      ((data.quests && data.quests.quests) || []).forEach((q) => q.steps.forEach((st) => {
        if (st.target_region && !rids.has(st.target_region)) errs.push("任務目標大地圖點不存在：" + q.id + "/" + st.id);
      }));
      if (errs.length) throw new Error("大地圖檔有誤：" + errs[0]);
    }
    const errors = W().validateWorld({ ...data, map: checkMap, validateScript });
    if (data.scene || data.catalog) {
      W().validateScene(data.scene, data.catalog).forEach((e) => errors.push(e));
    }
    if (data.regionScene || data.catalog) {
      W().validateScene(data.regionScene, data.catalog).forEach((e) => errors.push(e));
    }
    if (b && b.patch && data.catalog) {
      W().validatePatchParts(b.patch, data.catalog).forEach((e) => errors.push(e));
    }
    if (errors.length) throw new Error("世界檔有誤：" + errors[0]);
  }

  function resetMode() { mode = "area"; }

  window.ShanheWorldMap = { mount, show, render, back, isActive, deactivate, resetView, walkTo, onTap,
    toggleRegion, enterRegion, leaveRegion, resetMode, mode: () => mode, openLog, closeLog, logTick, openStory, closeStory };
})();
