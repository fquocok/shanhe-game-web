(() => {
  /**
   * 心裡的帳（大地圖第 4 步：任務記錄與提醒）。只放邏輯；字在 assets/world/questlog.copy.json。
   * - entries：進行中的任務＋下一處、做完的任務。
   * - noteProgress／dueReminder：任務沒往前時，阿禾自己嘀咕一句（走了幾步或停了一陣，每一步最多幾次）。
   * 進度記在存檔 log（schema v4）：progress = { key, steps, idle }、reminded = { key: 次數 }、seen = { 任務 id: true }。
   */
  const DEFAULTS = { steps: 8, ms: 90000, max: 2, quiet: [] };

  function isObj(v) { return Boolean(v) && typeof v === "object" && !Array.isArray(v); }

  function ensureLog(save) {
    if (!isObj(save.log)) save.log = {};
    if (!isObj(save.log.progress)) save.log.progress = { key: null, steps: 0, idle: 0 };
    if (!(Number(save.log.progress.idle) >= 0)) save.log.progress.idle = 0;
    if (!isObj(save.log.reminded)) save.log.reminded = {};
    if (!isObj(save.log.seen)) save.log.seen = {};
    return save.log;
  }

  /**
   * 目前「該做的事」的鍵：任務.步驟；等日子時是 任務.步驟@wait（各算各的）；
   * 沒有任務時用補丁提示鍵；都沒有就是 none。waiting(step) 回傳這一步是不是在等日子。
   */
  function progressKey(save, questDefs, currentQuest, hintKey, waiting) {
    const cur = currentQuest(save, questDefs);
    if (cur && cur.quest && cur.step) {
      const base = cur.quest.id + "." + cur.step.id;
      return typeof waiting === "function" && waiting(cur.step) ? base + "@wait" : base;
    }
    if (hintKey) return "hint." + hintKey;
    return "none";
  }

  /** 鍵變了就重新起算（步數與停著的時間都歸零）。回傳 true 表示有推進。 */
  function noteProgress(save, key) {
    const log = ensureLog(save);
    if (log.progress.key === key) return false;
    log.progress = { key, steps: Number(save.world && save.world.step_count) || 0, idle: 0 };
    return true;
  }

  /** 停著的時間只在地圖真的看得見時才累加（劇情、選項、心裡的帳、分頁在背景時都不算）。 */
  function addIdle(save, ms) {
    const log = ensureLog(save);
    const n = Number(ms);
    if (n > 0) log.progress.idle = (Number(log.progress.idle) || 0) + n;
  }

  function quietKey(key, quiet) {
    return (quiet || []).some((q) => key === q || key.indexOf(q + ".") === 0);
  }

  function reminderText(key, reminders) {
    if (!reminders) return "";
    if (/@wait$/.test(key)) return reminders.wait || reminders.generic || "";
    // 稿裡明寫成空字串的鍵＝這一步不嘀咕（不退回 generic）。
    if (Object.prototype.hasOwnProperty.call(reminders, key)) return reminders[key] || "";
    return reminders.generic || "";
  }

  /** 走夠步數或停夠久、而且這一步還沒提醒滿，就回傳要說的話（並記一次，重新起算）。 */
  function dueReminder(save, reminders, opts) {
    const o = { ...DEFAULTS, ...(opts || {}) };
    const log = ensureLog(save);
    const key = log.progress.key;
    if (!key || key === "none" || quietKey(key, o.quiet)) return null;
    const used = Number(log.reminded[key]) || 0;
    if (used >= o.max) return null;
    const walked = (Number(save.world && save.world.step_count) || 0) - (Number(log.progress.steps) || 0);
    const idle = Number(log.progress.idle) || 0;
    if (walked < o.steps && idle < o.ms) return null;
    const text = reminderText(key, reminders);
    if (!text) return null;
    log.reminded[key] = used + 1;
    log.progress = { ...log.progress, steps: Number(save.world && save.world.step_count) || 0, idle: 0 };
    return { key, text };
  }

  /**
   * 帖子內容。ctx：{ questDefs, copy, currentQuest, targetFor(save, questId, stepId), nodeLabel(id), hint }。
   * hint：{ text, target }（臘月還沒看渡口那一條，沒有任務名）。
   */
  function entries(save, ctx) {
    const list = (ctx.questDefs && ctx.questDefs.quests) || [];
    const active = [];
    const done = [];
    const seen = (save.log && save.log.seen) || {};
    list.forEach((q) => {
      const st = save.quests && save.quests[q.id];
      if (!st) return;
      const qc = (ctx.copy.quests && ctx.copy.quests[q.id]) || { steps: {} };
      if (st.status === "done") {
        done.push({ id: q.id, title: qc.title || "", line: qc.done_line || "" });
        return;
      }
      if (st.status !== "active") return;
      const step = (q.steps || []).find((s) => s.id === st.step) || null;
      const target = ctx.targetFor(save, q.id, step);
      active.push({
        id: q.id,
        title: qc.title || "",
        hint: step ? (qc.steps[step.id] || "") : "",
        next: target ? ctx.nodeLabel(target) : "",
        target: target || null,
        isNew: !seen[q.id],
      });
    });
    if (!active.length && ctx.hint && ctx.hint.text) {
      active.push({ id: "hint", title: "", hint: ctx.hint.text, next: ctx.hint.target ? ctx.nodeLabel(ctx.hint.target) : "", target: ctx.hint.target || null, isNew: false });
    }
    return { active, done };
  }

  function markSeen(save, ids) {
    const log = ensureLog(save);
    ids.forEach((id) => { if (id !== "hint") log.seen[id] = true; });
  }

  /** 開關：私人頻道，而且定稿（final: true）或網址帶 dev=questlog（看佔位字用）。公開站要安安點頭才開。 */
  function enabled(copy, channel, search) {
    if (!copy || channel !== "private") return false;
    if (Array.isArray(copy.channels) && !copy.channels.includes(channel)) return false;
    if (copy.final === true) return true;
    return /(?:^|[?&])dev=questlog(?:&|$)/.test(String(search || ""));
  }

  const api = { DEFAULTS, ensureLog, progressKey, noteProgress, addIdle, dueReminder, entries, markSeen, enabled };
  if (typeof window !== "undefined") window.ShanheQuestLog = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})();
