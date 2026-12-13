(() => {
  /**
   * 江湖故事（任務記錄）。只放邏輯與畫面組字；字都在 assets/world/jianghu.story.json（一張表：任務 → 步驟 → { title, doneLine, currentHint }）。
   * 不寫存檔、不加新的遊戲規則：全部看既有的任務狀態與旗標（world.js 的 evalCond／stepReady）。
   * 「真任務」＝任務表（*.quests.json）裡的任務；「空檔」（virtual）＝任務之間玩家會卡的一段，用字表裡的 starts_when／done_when 判斷。
   */
  function isObj(v) { return Boolean(v) && typeof v === "object" && !Array.isArray(v); }

  /** 開關：定稿（final: true）一律開；否則看 channels（沒寫就只開私人）。網址帶 dev=story 也可開。
   * 安安 2026-12-07 同意把按鈕放到公開測試版試玩；字還沒全部定稿，暫用稿步驟下方仍註明「字為暫用稿」。 */
  function enabled(story, channel, search) {
    if (!story || !isObj(story.quests)) return false;
    if (story.final === true) return true;
    const allowed = Array.isArray(story.channels) ? story.channels
      : (Array.isArray(story.channels_when_draft) ? story.channels_when_draft : ["private"]);
    if (allowed.includes(channel)) return true;
    return /(?:^|[?&])dev=story(?:&|$)/.test(String(search || ""));
  }

  /** 這一步的字：先看 variants（條件成立就換句），其餘用 currentHint。 */
  function hintOf(state, save, evalCond) {
    const v = (state.variants || []).find((x) => evalCond(x.when, save));
    return (v && v.currentHint) || state.currentHint || "";
  }

  function stepCard(id, state, save, evalCond, kind, waiting) {
    const s = state || {};
    const card = { id, kind, line: "", hint: "", checks: null, waiting: false, draft: s.draft !== false };
    if (kind === "done") card.line = s.doneLine || "";
    if (kind === "current") {
      card.hint = hintOf(s, save, evalCond);
      card.waiting = Boolean(waiting);
      if (Array.isArray(s.checks) && s.checks.length) {
        card.checks = s.checks.map((c) => ({ label: c.label, done: Boolean(save.flags && save.flags[c.flag]) }));
        card.checkDone = s.checkDone || "";
        card.checkTodo = s.checkTodo || "";
        if (s.checkDraft) card.draft = true;
      }
    }
    return card;
  }

  /** 一個任務的卡片：做完的步驟只剩故事句，輪到的這一步有詳細提醒，後面的步驟不顯示（不劇透）。 */
  function questCard(qid, entry, save, ctx) {
    const evalCond = ctx.evalCond;
    const real = ((ctx.questDefs && ctx.questDefs.quests) || []).find((q) => q.id === qid) || null;
    const states = entry.states || {};
    let steps = null; // [{ id, doneNow, step? }]
    let status = null;
    if (entry.virtual) {
      if (!evalCond(entry.virtual.starts_when, save)) return null;
      steps = entry.virtual.steps.map((s) => ({ id: s.id, done: evalCond(s.done_when, save), step: null }));
      status = steps.every((s) => s.done) ? "done" : "active";
    } else {
      const qs = save.quests && save.quests[qid];
      if (!real || !qs) return null;
      status = qs.status === "done" ? "done" : qs.status === "active" ? "active" : null;
      if (!status) return null;
      const at = real.steps.findIndex((s) => s.id === qs.step);
      steps = real.steps.map((s, i) => ({ id: s.id, done: status === "done" || (at >= 0 && i < at), step: s }));
    }
    const card = { id: qid, title: entry.title || "", status, steps: [], summary: "", finalLine: status === "done" ? (entry.finalLine || "") : "" };
    // states.active：任務入帳（存檔 status 是 active 或 done）。完成記錄排在最前面；任務還沒做完時，進行中提示當總述放在目前這一步上方。
    if (!entry.virtual && states.active) {
      card.steps.push(stepCard("active", states.active, save, evalCond, "done"));
      if (status === "active") card.summary = hintOf(states.active, save, evalCond);
      card.summaryDraft = states.active.draft !== false;
    }
    let marked = false;
    steps.forEach((s) => {
      if (s.done) { card.steps.push(stepCard(s.id, states[s.id], save, evalCond, "done")); return; }
      if (marked) return;
      marked = true;
      const waiting = s.step ? !ctx.stepReady(s.step, save) : false;
      card.steps.push(stepCard(s.id, states[s.id], save, evalCond, "current", waiting));
    });
    return card;
  }

  /** 三個分頁的內容。每個分頁：current（眼下的任務卡片，沒有就 null）、done（做完的任務，新的在前）。 */
  function build(save, story, ctx) {
    const tabs = ["main", "side", "errand"];
    const out = {};
    tabs.forEach((tab) => {
      const order = (story.tabs && story.tabs[tab]) || [];
      const cards = order.map((qid) => (story.quests[qid] ? questCard(qid, story.quests[qid], save, ctx) : null)).filter(Boolean);
      out[tab] = {
        current: cards.filter((c) => c.status === "active"),
        done: cards.filter((c) => c.status === "done").reverse(),
      };
    });
    return out;
  }

  /** 檢查字表：任務代號要在任務表裡、條件用得到、步驟字都有。回傳錯誤字串陣列（空＝沒問題）。 */
  function validate(story, questDefs, condKeys) {
    const errs = [];
    const defs = (questDefs && questDefs.quests) || [];
    const used = new Set();
    Object.keys(story.tabs || {}).forEach((t) => (story.tabs[t] || []).forEach((q) => {
      used.add(q);
      if (!story.quests[q]) errs.push("分頁寫了但字表沒有：" + q);
    }));
    const keysOf = (c, out) => {
      if (!isObj(c)) return out;
      Object.keys(c).forEach((k) => { out.push(k); if (k === "all" || k === "any") (c[k] || []).forEach((x) => keysOf(x, out)); if (k === "not") keysOf(c[k], out); });
      return out;
    };
    Object.entries(story.quests || {}).forEach(([qid, e]) => {
      if (!used.has(qid)) errs.push("字表有但沒進任何分頁：" + qid);
      if (!e.title) errs.push("缺任務名：" + qid);
      const need = e.virtual ? e.virtual.steps.map((s) => s.id) : (defs.find((d) => d.id === qid) || { steps: [] }).steps.map((s) => s.id);
      if (!e.virtual && !defs.find((d) => d.id === qid)) {
        // 這一層任務表沒載入（例如某層補丁在這個頻道沒開），這條先略過，不要整份字表作廢。
        return;
      }
      need.forEach((sid) => {
        const s = (e.states || {})[sid];
        if (!s) errs.push("缺步驟字：" + qid + "." + sid);
        else {
          if (!s.doneLine) errs.push("缺 doneLine：" + qid + "." + sid);
          if (!s.currentHint) errs.push("缺 currentHint：" + qid + "." + sid);
        }
      });
      Object.keys(e.states || {}).forEach((sid) => { if (!need.includes(sid) && !(sid === "active" && !e.virtual)) errs.push("字表多出的步驟：" + qid + "." + sid); });
      if (condKeys) {
        const conds = [];
        if (e.virtual) { conds.push(e.virtual.starts_when); e.virtual.steps.forEach((s) => conds.push(s.done_when)); }
        Object.values(e.states || {}).forEach((s) => (s.variants || []).forEach((v) => conds.push(v.when)));
        conds.forEach((c) => keysOf(c, []).forEach((k) => { if (!condKeys.includes(k)) errs.push("未知條件：" + k + " @" + qid); }));
      }
    });
    defs.forEach((d) => { if (!story.quests[d.id]) errs.push("任務表有但字表沒有：" + d.id); });
    return errs;
  }

  const api = { enabled, build, validate, hintOf };
  if (typeof window !== "undefined") window.ShanheStory = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})();
