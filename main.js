/*
 * TaskChuteお助け（自分専用・公開しない）
 *
 * することは 2 つだけ:
 *   1. ONにしたタスクを ■ で止めたら、コメント画面を開いて「現在地」「次の一手」を聞く
 *   2. 次に始める時、そのタスクの行に前回の「次の一手」を見せる
 * if-then モードでは代わりに、設定に書いた「終わったら → 〇〇」をいつも行に見せる（2つは聞かない）
 * 「次のタスク」を選んでおくと、■ で止めた時に「次はこれ」と出し、押したらそのタスクを始める
 * レシピがつながったタスクは、実行中だけ行の下にレシピを出す（お助けが OFF のタスクでも。設定画面で切れる）。
 * 行の 📄 を押した時も、小窓ではなく行の下に出す（もう一度押すと閉じる）
 *
 * 完了したタスクの行に色を付ける（設定画面で色を変える・切る）
 *
 * 設定画面から、今日の未実行を一覧から消す・ルーティンを全部外す（どちらもノートと記録は残る）
 *
 * TaskChute Plus 本体は書き換えない。画面の目印（class）を頼りに足すだけ。
 * 目印が見つからない時は何も足さず、TaskChute はいつも通り動く。
 * 書いた言葉は TaskChute の普通のコメントとして保存される（お助けを消しても残る）。
 */
"use strict";
const { Plugin, PluginSettingTab, Modal, FuzzySuggestModal, Setting, Notice, TFile, setIcon } = require("obsidian");

const DEFAULT_ASK = ["現在地", "次の一手"];
// 書き方: 止めた時の欄に薄い文字で出す見本。タスクごとに変えられる
const DEFAULT_HINT = ["〇〇まではできた。でも△△がまだ。", "〇〇を開いて、△△を1つ□□する。"];
// プラグイン全体の設定（data.json）。hint が空なら DEFAULT_HINT を使う
const DEFAULT_COLOR = "#2e9e5b";
const DEFAULT_OPTS = { year: true, yearText: "", recipe: true, goal: true, hint: ["", ""], done: true, color: DEFAULT_COLOR, skip: [] };
const ROUTINE_KEYS = ["isRoutine", "routine_end", "obsidian_sync", "開始時刻"]; // ルーティンを外す時に変える所
const DEFAULT_THEN = "例：デイリーノートに1分しゃべる";
const ROW = ".task-item[data-task-path]";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const oneLine = (s) => String(s || "").replace(/\s*\n\s*/g, " ").trim();

const MARKS = ["🧭", "👣"]; // お助けで書いたコメントの、1つ目と2つ目の行の頭に付ける印

/** コメントの本文を「1つ目・2つ目・残りの感想」に分ける。行の頭の言葉で見分ける（印は有っても無くても読める） */
function splitComment(text, ask) {
  const found = ["", ""];
  const rest = [];
  for (const line of String(text || "").split("\n")) {
    const i = ask.findIndex((label, k) => !found[k] && new RegExp(`^(?:(?:${MARKS.join("|")})\\s*)?${esc(label)}\\s*[:：]\\s*\\S`).test(line));
    if (i >= 0) found[i] = line.replace(/^[^:：]*[:：]\s*/, "").trim();
    else rest.push(line);
  }
  return { answers: found, rest: rest.join("\n").trim() };
}

function joinComment(answers, rest, ask) {
  const head = ask.map((label, i) => (oneLine(answers[i]) ? `${MARKS[i]} ${label}: ${oneLine(answers[i])}` : "")).filter(Boolean).join("\n");
  return [head, String(rest || "").trim()].filter(Boolean).join("\n\n");
}

const nameOf = (path) => String(path || "").split("/").pop().replace(/\.md$/, "");

/** 「次のタスク」を選ぶ画面。今日の一覧にあるものを上に出す */
class PickModal extends FuzzySuggestModal {
  constructor(plugin, file, done) {
    super(plugin.app);
    this.plugin = plugin;
    this.file = file;
    this.done = done;
    this.setPlaceholder("次のタスクを選ぶ（文字で探せます）");
  }
  getItems() {
    const today = this.plugin.todayPaths();
    const files = this.plugin.taskFiles().filter((f) => f.path !== this.file.path);
    const rank = (f) => (today.includes(f.path) ? today.indexOf(f.path) : Infinity);
    files.sort((a, b) => (rank(a) === rank(b) ? a.basename.localeCompare(b.basename, "ja") : rank(a) - rank(b)));
    return ["", ...files.map((f) => f.path)];
  }
  getItemText(path) {
    return path ? nameOf(path) : "つながない";
  }
  onChooseItem(path) {
    this.done(path);
  }
}

/** ■ で止めた時に出す「次はこれ」 */
class NextModal extends Modal {
  constructor(plugin, from, conf, id) {
    super(plugin.app);
    Object.assign(this, { plugin, from, conf, id });
  }
  onOpen() {
    this.modalEl.addClass("otasuke-go");
    this.setTitle(`「${nameOf(this.from)}」おわり`);
    if (this.conf.then) this.contentEl.createDiv({ text: `🧭 終わったら → ${this.conf.then}` });
    this.contentEl.createDiv({ text: "次はこれ" });
    this.contentEl.createDiv({ cls: "otasuke-go-name", text: nameOf(this.conf.next) });
    const add = this.plugin.stateOf(this.conf.next) === "none";
    const go = this.contentEl.createEl("button", { cls: "mod-cta", text: add ? "▶ 今日の一覧に足して始める" : "▶ 始める" });
    go.addEventListener("click", () => { this.close(); this.plugin.startNext(this.conf.next, this.id); });
    this.contentEl.createEl("button", { text: "あとで" }).addEventListener("click", () => this.close());
    this.plugin.addGoal(this.contentEl, this.plugin.shownGoal(this.from));
  }
  onClose() {
    this.contentEl.empty();
  }
}

class SettingsModal extends Modal {
  constructor(plugin, file) {
    super(plugin.app);
    this.plugin = plugin;
    this.file = file;
  }
  onOpen() {
    const conf = this.plugin.conf(this.file.path);
    const state = { on: conf.on, mode: conf.mode, then: conf.then, next: conf.next, ask: [...conf.ask], hint: [...conf.hint] };
    const goal = this.plugin.goalOf(this.file.path);
    this.modalEl.addClass("otasuke-settings");
    this.setTitle(`🧭 「${this.file.basename}」のお助け`);
    const use = new Setting(this.contentEl)
      .setName("このタスクで使う")
      .addToggle((t) => t.setValue(state.on).onChange((v) => { state.on = v; refresh(); }));

    // ON の時だけ、すぐ下でモードを選ぶ
    const pick = this.contentEl.createDiv({ cls: "otasuke-mode" });
    pick.createDiv({ text: "どちらで使う？" });
    const buttons = [["next", "次の一手"], ["if", "if-then"]].map(([mode, text]) => {
      const b = pick.createEl("button", { text, attr: { type: "button" } });
      b.addEventListener("click", () => { state.mode = mode; refresh(); });
      return [mode, b];
    });

    const ifBox = this.contentEl.createDiv();
    new Setting(ifBox).setName("これが終わったら").setDesc("行の下に、いつも出ます").setClass("otasuke-hint").addTextArea((t) => {
      t.setPlaceholder(DEFAULT_THEN).setValue(state.then).onChange((v) => (state.then = v));
      t.inputEl.rows = 2;
      this.thenEl = t.inputEl;
    });
    new Setting(ifBox).setName("次のタスク").setDesc("止めた時に「次はこれ」と出ます。押すと始まります").setClass("otasuke-pick").addButton((b) => {
      const label = () => b.setButtonText(state.next ? nameOf(state.next) : "選んでいません");
      label();
      b.onClick(() => new PickModal(this.plugin, this.file, (path) => { state.next = path; label(); }).open());
    });

    const nextBox = this.contentEl.createDiv();
    const refresh = () => {
      const isIf = state.mode === "if";
      use.setDesc(!state.on ? "今は使っていません" : isIf ? "終わったらやることを、行の下に出します" : "止めた時に2つ聞き、次に始める時に見せます");
      pick.toggle(state.on);
      ifBox.toggle(state.on && isIf);
      nextBox.toggle(state.on && !isIf);
      for (const [mode, b] of buttons) {
        b.toggleClass("mod-cta", mode === state.mode);
        b.setAttribute("aria-pressed", String(mode === state.mode));
      }
    };
    new Setting(nextBox).setName("目標").setDesc(goal ? `🎯 ${goal}` : "まだありません。TaskChute の「🎯 ゴールを設定」でつなぎます");
    ["聞く言葉 1", "聞く言葉 2（次に始める時に見せる）"].forEach((name, i) => {
      new Setting(nextBox).setName(name).addText((t) =>
        t.setPlaceholder(DEFAULT_ASK[i]).setValue(state.ask[i]).onChange((v) => (state.ask[i] = v))
      );
      new Setting(nextBox).setName("書き方").setDesc("止めた時、欄に薄い文字で出ます").setClass("otasuke-hint").addTextArea((t) => {
        t.setPlaceholder(this.plugin.hints()[i]).setValue(state.hint[i]).onChange((v) => (state.hint[i] = v));
        t.inputEl.rows = 2;
      });
    });
    refresh();
    new Setting(this.contentEl).addButton((b) =>
      b.setButtonText("保存").setCta().onClick(async () => {
        const then = oneLine(state.then);
        if (state.on && state.mode === "if" && !then && !state.next) {
          this.thenEl.focus();
          return void new Notice("文を書くか、次のタスクを選んでください");
        }
        const ask = state.ask.map((a, i) => oneLine(a).replace(/[:：]/g, "") || DEFAULT_ASK[i]);
        if (ask[0] === ask[1]) return void new Notice("2つの言葉を別々にしてください");
        const hint = state.hint.map((h, i) => oneLine(h) || this.plugin.hints()[i]);
        await this.plugin.saveConf(this.file, state.on, ask, hint, state.mode, then, state.next);
        this.close();
        new Notice(state.on ? "お助けを ON にしました" : "お助けを OFF にしました");
      })
    );
  }
  onClose() {
    this.contentEl.empty();
  }
}

const stampOf = (progress) => (progress && progress.updatedAt) || 0;

/** 消す前の確認。何が消えるかを名前で見せる */
class ConfirmModal extends Modal {
  constructor(app, { title, text, names, button, run }) {
    super(app);
    Object.assign(this, { title, text, names, button, run });
  }
  onOpen() {
    this.modalEl.addClass("otasuke-confirm");
    this.setTitle(this.title);
    for (const line of this.text) this.contentEl.createEl("p", { text: line });
    const list = this.contentEl.createEl("ul");
    for (const name of this.names) list.createEl("li", { text: name });
    const foot = this.contentEl.createDiv({ cls: "otasuke-confirm-foot" });
    foot.createEl("button", { text: "やめる" }).addEventListener("click", () => this.close());
    const go = foot.createEl("button", { cls: "mod-warning", text: this.button });
    go.addEventListener("click", async () => { go.disabled = true; this.close(); await this.run(); });
  }
  onClose() {
    this.contentEl.empty();
  }
}

/** Obsidian の設定 → TaskChuteお助け */
class OtasukeTab extends PluginSettingTab {
  constructor(plugin) {
    super(plugin.app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl, plugin } = this;
    containerEl.empty();
    containerEl.addClass("otasuke-tab");
    const year = async (change) => { await plugin.saveOpts(change); plugin.schedule(); };
    new Setting(containerEl)
      .setName("🏔️ 今年の目標を出す")
      .setDesc("一覧の一番上（「時間指定なし」の上）に、いつも出しておきます。空なら何も出ません")
      .addToggle((t) => t.setValue(plugin.opts.year).onChange((v) => year({ year: v })));
    new Setting(containerEl).setName("今年の目標").setDesc("改行すると、いくつでも書けます").setClass("otasuke-hint").addTextArea((t) => {
      t.setPlaceholder("例：毎朝1ページ書く").setValue(plugin.opts.yearText).onChange((v) => year({ yearText: v }));
      t.inputEl.rows = 3;
    });
    new Setting(containerEl)
      .setName("レシピをタスクの下に出す")
      .setDesc("実行中のタスクの下に、チェックリストを出しておきます")
      .addToggle((t) => t.setValue(plugin.opts.recipe).onChange(async (v) => { await plugin.saveOpts({ recipe: v }); plugin.schedule(); }));
    new Setting(containerEl)
      .setName("🎯 ゴールを出す")
      .setDesc("お助けの行・「次はこれ」の一番下と、コメントを書く画面に出します。ゴールをつないだタスクだけです")
      .addToggle((t) => t.setValue(plugin.opts.goal).onChange(async (v) => { await plugin.saveOpts({ goal: v }); plugin.schedule(); }));

    const paint = async (change) => { await plugin.saveOpts(change); plugin.paintDone(); };
    let picker;
    new Setting(containerEl)
      .setName("完了した行に色を付ける")
      .setDesc("丸を押すと色を選べます。↺ で最初の色に戻ります")
      .addExtraButton((b) => b.setIcon("rotate-ccw").setTooltip("最初の色に戻す").onClick(() => { picker.setValue(DEFAULT_COLOR); paint({ color: DEFAULT_COLOR }); }))
      .addColorPicker((c) => { picker = c; c.setValue(plugin.opts.color).onChange((color) => paint({ color })); })
      .addToggle((t) => t.setValue(plugin.opts.done).onChange((done) => paint({ done })));
    containerEl.createDiv({ cls: "otasuke-sample", text: "☑ 完了したタスクの見本" });

    new Setting(containerEl).setName("書き方の見本").setDesc("止めた時の欄に、薄い文字で出ます。タスクごとに書き方を変えた所は、そちらが優先です").setHeading();
    DEFAULT_ASK.forEach((label, i) =>
      new Setting(containerEl).setName(label).setClass("otasuke-hint").addTextArea((t) => {
        t.setPlaceholder(DEFAULT_HINT[i]).setValue(plugin.hints()[i]).onChange((v) => {
          const hint = [...plugin.opts.hint];
          hint[i] = oneLine(v) === DEFAULT_HINT[i] ? "" : oneLine(v);
          plugin.saveOpts({ hint });
        });
        t.inputEl.rows = 2;
      })
    );

    new Setting(containerEl).setName("片づけ").setHeading();
    new Setting(containerEl)
      .setName("今日の未実行のタスクを消す")
      .setDesc("今日の一覧から消すだけです。実行済みと実行中は消えません。ノートも残ります")
      .addButton((b) => b.setButtonText("消す").setWarning().onClick(() => plugin.askClearIdle()));
    new Setting(containerEl)
      .setName("ルーティンを全削除")
      .setDesc("全部のタスクからルーティンを外します。ノートと記録は残ります")
      .addButton((b) => b.setButtonText("全削除").setWarning().onClick(() => plugin.askClearRoutines(() => this.display())));
    const kept = plugin.opts.routines;
    if (kept && kept.length)
      new Setting(containerEl)
        .setName("外したルーティンを元に戻す")
        .setDesc(`${kept.length}件を、外す前の設定に戻します`)
        .addButton((b) => b.setButtonText("元に戻す").onClick(async () => { b.setDisabled(true); await plugin.restoreRoutines(); this.display(); }));
    containerEl.createDiv({ cls: "otasuke-version", text: `TaskChuteお助け ${plugin.manifest.version}` });
  }
}

module.exports = class OtasukePlugin extends Plugin {
  async onload() {
    const saved = (await this.loadData()) || {};
    this.opts = { ...DEFAULT_OPTS, ...saved, hint: DEFAULT_HINT.map((_, i) => oneLine((saved.hint || [])[i])) };
    if (typeof this.opts.yearText !== "string") this.opts.yearText = "";
    if (!Array.isArray(this.opts.skip)) this.opts.skip = [];
    if (!/^#[0-9a-f]{6}$/i.test(this.opts.color)) this.opts.color = DEFAULT_COLOR;
    this.paintDone();
    this.addSettingTab(new OtasukeTab(this));
    this.records = new Map(); // 月のログ: パス → { mtime, rows }
    this.override = new Map(); // 保存した直後の設定（キャッシュが追いつくまで）
    this.starting = false; // 次のタスクを始めている途中（2回押しを防ぐ）
    this.lastView = null; // 最後に押した画面
    this.lastTap = null; // 最後に押した行（⋯ と 💬 用）
    this.writing = null; // 書いている途中のコメント画面
    this.pop = null; // 開いている小さなメニュー
    this.late = new Set(); // 開いてから止めた if-then の行。前の日の画面でも、次へつなぐ
    this.pending = null; // ■ を押して、終わるのを待っている行
    this.recipeHand = new Map(); // 📄 を手で押して開いた・閉じた（画面と行 → {open, state, at}）
    this.viewIds = new WeakMap();
    this.viewCount = 0;
    this.hooked = new Set(); // showRecipeRunPopover を受け取っている画面
    this.started = new Set(); // startInstance を受け取っている画面
    this.recipes = new Map(); // 行の下に出しているレシピ（画面と行 → 部品）
    this.warned = new Set();

    for (const type of ["pointerdown", "click"])
      this.registerDomEvent(document, type, (e) => this.onTap(e), { capture: true });

    // アプリを切り替えた時。そのまま終了されても、書いた所までは残る
    this.registerDomEvent(document, "visibilitychange", () => { if (document.hidden && this.writing) this.writing.flush(); });

    this.observer = new MutationObserver(() => this.schedule());
    this.app.workspace.onLayoutReady(() => {
      this.observer.observe(document.body, { childList: true, subtree: true });
      this.refreshRecords();
      this.schedule();
    });
    this.registerEvent(this.app.metadataCache.on("changed", (file) => {
      if (this.override.delete(file.path) || document.querySelector(ROW)) this.schedule();
    }));
    this.registerEvent(this.app.vault.on("modify", (f) => {
      if (/-tasks\.json$/.test(f.path)) this.refreshRecords();
    }));
  }

  onunload() {
    this.observer.disconnect();
    document.body.classList.remove("otasuke-done");
    document.body.style.removeProperty("--otasuke-done");
    window.clearTimeout(this.timer);
    this.hooked.forEach((view) => delete view.showRecipeRunPopover); // 元の動きに戻す
    this.closePop();
    this.started.forEach((view) => delete view.startInstance);
    [...this.recipes.keys()].forEach((id) => this.dropRecipe(id));
    if (this.writing) this.writing.stop();
    // 書きかけの画面を開いたまま止まっても、前に書いた文を失わない
    document.querySelectorAll(".otasuke-box").forEach((box) => box.otasukeRestore && box.otasukeRestore());
    document.querySelectorAll(".otasuke-box, .otasuke-next, .otasuke-menu, .otasuke-year").forEach((el) => el.remove());
    document.querySelectorAll(".otasuke-on").forEach((el) => el.classList.remove("otasuke-on"));
  }

  // ---- 全体の設定（data.json に置く） ----

  async saveOpts(change) {
    Object.assign(this.opts, change);
    await this.saveData(this.opts);
  }

  /** 完了した行の色。body に印と色を置き、塗るのは styles.css */
  paintDone() {
    const { done, color } = this.opts;
    const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).join(", ");
    document.body.classList.toggle("otasuke-done", done);
    document.body.style.setProperty("--otasuke-done", rgb);
  }

  hints() {
    return DEFAULT_HINT.map((d, i) => this.opts.hint[i] || d);
  }

  // ---- 片づけ（設定画面のボタン） ----

  /** 今日の画面にある、まだ始めていない行。今日の画面が無ければ null。消すので、夜中でも昨日は今日とみなさない */
  idleToday() {
    const view = this.views().find((v) => v.getCurrentDateString() === this.dayKey(new Date()));
    return view ? { view, day: view.getCurrentDateString(), rows: view.taskInstances.filter((i) => i && i.task && i.state === "idle") } : null;
  }

  askClearIdle() {
    const now = this.idleToday();
    if (!now) return void new Notice("🧭 TaskChute で今日の画面を開いてから、もう一度押してください", 8000);
    if (!now.rows.length) return void new Notice("🧭 今日の未実行のタスクはありません");
    const ids = new Set(now.rows.map((i) => i.instanceId));
    new ConfirmModal(this.app, {
      title: "今日の未実行を消しますか？",
      text: [`${now.day} の一覧から、次の${ids.size}件を消します。`, "実行済みと実行中は消えません。ノートも残ります。ルーティンは次の日にまた出ます。"],
      names: now.rows.map((i) => nameOf(i.task.path || "") || i.task.name),
      button: `${ids.size}件を消す`,
      run: () => this.clearIdle(now.day, ids),
    }).open();
  }

  /**
   * TaskChute の「削除」は、ルーティンでないタスクのノートをゴミ箱へ送る。それは使わず、
   * 「この日のこの行だけ消した」印（temporary）を付ける。同じタスクの実行済みの行には効かない
   */
  async clearIdle(day, ids) {
    try {
      const now = this.idleToday();
      if (!now || now.day !== day) throw new Error("画面の日付が変わった");
      const rows = now.rows.filter((i) => ids.has(i.instanceId) && i.state === "idle"); // 確認の間に始めた物は残す
      await this.hideRows(now.view, day, rows, now.view.taskInstances.filter((i) => !rows.includes(i)));
      for (const v of this.views()) await v.reloadTasksAndRestore({ runBoundaryCheck: true });
      const left = this.idleToday();
      const still = left ? left.rows.filter((i) => rows.some((r) => r.instanceId === i.instanceId)).length : 0;
      if (still) throw new Error(`${still}件が残った`);
      new Notice(`🧭 未実行の${rows.length}件を、今日の一覧から消しました`);
    } catch (e) {
      console.error("[お助け] 未実行を消す", e);
      new Notice("🧭 消せなかったタスクがあります。今日の一覧を見てください", 8000);
    }
  }

  /** その日の一覧から、渡した行だけを隠す。others は、その日に残る行。ノートには触らない */
  async hideRows(view, day, rows, others) {
    await view.ensureDayStateForDate(day);
    const state = view.dayStateManager.getStateFor(day);
    const at = Date.now();
    const gone = new Set(rows.map((i) => i.instanceId));
    const marks = rows.map((i) => ({ instanceId: i.instanceId, path: i.task.path, deletionType: "temporary", timestamp: at, deletedAt: at, taskId: i.task.taskId }));
    const dups = (state.duplicatedInstances || []).filter((d) => gone.has(d.instanceId));
    if (dups.length) state.duplicatedInstances = state.duplicatedInstances.filter((d) => !gone.has(d.instanceId));
    // あとから足し直した時に2行にならないように、TaskChute と同じ「隠した」印も付ける。
    // この印はタスク全体に効くので、実行済み・実行中の行があるタスクには付けない
    const copies = new Set(dups.map((d) => d.instanceId));
    const busy = new Set(others.map((i) => i.task.path));
    const hidden = Array.isArray(state.hiddenRoutines) ? [...state.hiddenRoutines] : [];
    for (const i of rows) {
      const path = i.task.path;
      if (copies.has(i.instanceId) || busy.has(path)) continue;
      const same = hidden.findIndex((h) => h && (typeof h === "string" ? h === path : h.path === path && !h.instanceId));
      if (same >= 0) hidden.splice(same, 1);
      hidden.push({ path, instanceId: null, hiddenAt: at });
    }
    state.hiddenRoutines = hidden;
    view.dayStateManager.setDeleted([...view.dayStateManager.getDeleted(day), ...marks], day);
    await view.persistDayState(day);
  }

  askClearRoutines(done) {
    const files = this.taskFiles().filter((f) => ((this.app.metadataCache.getFileCache(f) || {}).frontmatter || {}).isRoutine === true);
    if (!files.length) return void new Notice("🧭 ルーティンはありません");
    new ConfirmModal(this.app, {
      title: "ルーティンを全削除しますか？",
      text: [`次の${files.length}件から、ルーティンを外します。明日から自動で出なくなります。`, "ノートと記録は残ります。この画面の「元に戻す」で戻せます。"],
      names: files.map((f) => f.basename).sort((a, b) => a.localeCompare(b, "ja")),
      button: `${files.length}件を全削除`,
      run: async () => { await this.clearRoutines(files); done(); },
    }).open();
  }

  /** TaskChute の「ルーティンを外す」と同じ書き換え。変える所の元の値を先に控えておく */
  async clearRoutines(files) {
    const today = this.dayKey(new Date());
    const kept = new Map((this.opts.routines || []).map((r) => [r.path, r]));
    for (const f of files) {
      const fm = (this.app.metadataCache.getFileCache(f) || {}).frontmatter || {};
      kept.set(f.path, { path: f.path, was: Object.fromEntries(ROUTINE_KEYS.filter((k) => k in fm).map((k) => [k, fm[k]])) });
    }
    await this.saveOpts({ routines: [...kept.values()] });
    let bad = 0;
    for (const f of files) {
      try {
        await this.app.fileManager.processFrontMatter(f, (fm) => {
          fm.isRoutine = false;
          fm.routine_end = today;
          delete fm.obsidian_sync;
          delete fm["開始時刻"];
        });
      } catch (e) { bad++; console.error("[お助け] ルーティンを外す", f.path, e); }
    }
    await this.reloadViews();
    new Notice(bad ? `🧭 ${bad}件は外せませんでした。もう一度押してください` : `🧭 ${files.length}件のルーティンを外しました`, 8000);
  }

  async restoreRoutines() {
    const left = [];
    let count = 0;
    for (const r of this.opts.routines || []) {
      const file = this.app.vault.getAbstractFileByPath(r.path);
      if (!(file instanceof TFile)) { left.push(r); continue; }
      try {
        await this.app.fileManager.processFrontMatter(file, (fm) => {
          if (fm.isRoutine === true) return; // 自分でもう一度ルーティンにした物は触らない
          for (const k of ROUTINE_KEYS) { if (k in r.was) fm[k] = r.was[k]; else delete fm[k]; }
        });
        count++;
      } catch (e) { left.push(r); console.error("[お助け] ルーティンを戻す", r.path, e); }
    }
    await this.saveOpts({ routines: left });
    await this.reloadViews();
    new Notice(`🧭 ${count}件を元に戻しました${left.length ? `。${left.length}件はノートが見つからず、戻せませんでした` : ""}`, 8000);
  }

  /** ノートの読み直しが終わるのを少し待ってから、一覧を作り直す */
  async reloadViews() {
    await new Promise((ok) => window.setTimeout(ok, 500));
    for (const v of this.views()) await v.reloadTasksAndRestore({ runBoundaryCheck: true });
  }

  // ---- 設定（タスクのノートに置く） ----

  conf(path) {
    if (this.override.has(path)) return this.override.get(path);
    const file = this.app.vault.getAbstractFileByPath(path || "");
    const fm = file instanceof TFile ? (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {} : {};
    const ask = Array.isArray(fm.otasuke_ask) ? fm.otasuke_ask : [];
    const hint = Array.isArray(fm.otasuke_hint) ? fm.otasuke_hint : [];
    return {
      on: fm.otasuke === true,
      mode: fm.otasuke_mode === "if" ? "if" : "next",
      then: typeof fm.otasuke_then === "string" ? oneLine(fm.otasuke_then) : "",
      next: this.findTask(fm.otasuke_next, path),
      ask: DEFAULT_ASK.map((d, i) => oneLine(ask[i]) || d),
      hint: this.hints().map((d, i) => oneLine(hint[i]) || d),
      taskId: fm.taskId,
      goal: fm.goal,
    };
  }

  async saveConf(file, on, ask, hint = this.hints(), mode = this.conf(file.path).mode, then = this.conf(file.path).then, next = this.conf(file.path).next) {
    const before = this.conf(file.path);
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      if (on) fm.otasuke = true;
      else delete fm.otasuke;
      if (ask.some((a, i) => a !== DEFAULT_ASK[i])) fm.otasuke_ask = ask;
      else delete fm.otasuke_ask;
      if (hint.some((h, i) => h !== this.hints()[i])) fm.otasuke_hint = hint;
      else delete fm.otasuke_hint;
      // OFF にしてもモードを変えても、書いた文は残す
      if (mode === "if") fm.otasuke_mode = "if";
      else delete fm.otasuke_mode;
      if (then) fm.otasuke_then = then;
      else delete fm.otasuke_then;
      // リンクで書くと、タスクの名前を変えた時に Obsidian が直してくれる
      const name = nameOf(next);
      if (name) fm.otasuke_next = /[#^|[\]]/.test(name) ? name : `[[${name}]]`;
      else delete fm.otasuke_next;
    });
    this.override.set(file.path, { ...before, on, ask, hint: [...hint], mode, then, next });
    this.schedule();
  }

  goalOf(path) {
    const m = /^\[\[([^\]|#]+)/.exec(String(this.conf(path).goal || "").trim());
    return m ? nameOf(m[1].trim()).replace(/^Goal\s*-\s*/, "").trim() : "";
  }

  /** 画面に出すゴール。設定で OFF なら空 */
  shownGoal(path) {
    return this.opts.goal ? this.goalOf(path) : "";
  }

  addGoal(el, goal) {
    if (goal) el.createDiv({ cls: "otasuke-goal", text: `🎯 ${goal}` });
  }

  /** ノートに書いた「次のタスク」→ パス。同じフォルダを先に見る。無ければ名前のまま返す */
  findTask(value, from) {
    const raw = typeof value === "string" ? value.trim() : "";
    const m = /^\[\[([^\]|#]+)/.exec(raw);
    const link = m ? m[1].trim() : raw;
    if (!link) return "";
    const near = `${from.split("/").slice(0, -1).join("/")}/${nameOf(link)}.md`;
    if (this.app.vault.getAbstractFileByPath(near) instanceof TFile) return near;
    const file = this.app.metadataCache.getFirstLinkpathDest(link, from);
    return file ? file.path : nameOf(link);
  }

  // ---- 次のタスク（TaskChute の画面が持つ一覧と「始める」を借りる） ----

  views() {
    return this.app.workspace.getLeavesOfType("taskchute-view").map((l) => l.view)
      .filter((v) => v && Array.isArray(v.taskInstances) && typeof v.startInstance === "function" && typeof v.getCurrentDateString === "function");
  }

  /** 開いている TaskChute の画面。中身の形が違えば null */
  view() {
    const views = this.views();
    // 画面が2つ見えている時は、最後に押した方
    return views.find((v) => v === this.lastView && v.containerEl.getClientRects().length > 0) || views.find((v) => v.containerEl.getClientRects().length > 0) || views[0] || null;
  }

  dayKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  /** 今日の画面か。夜中は、TaskChute が前の日の画面のままなので、5時までは昨日も今日とみなす */
  isToday(view) {
    if (!view) return false;
    const now = new Date();
    const shown = view.getCurrentDateString();
    return shown === this.dayKey(now) || (now.getHours() < 5 && shown === this.dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)));
  }

  instancesOf(path) {
    const view = this.view();
    return view ? view.taskInstances.filter((i) => i && i.task && i.task.path === path) : [];
  }

  todayPaths() {
    const view = this.view();
    return view ? [...new Set(view.taskInstances.map((i) => i && i.task && i.task.path).filter(Boolean))] : [];
  }

  taskFiles() {
    let folder = "TaskChute/Task";
    try { folder = this.app.plugins.plugins["taskchute-plus"].pathManager.getTaskFolderPath() || folder; } catch (e) { /* いつもの場所を使う */ }
    return this.app.vault.getMarkdownFiles().filter((f) => {
      if (!f.path.startsWith(`${folder}/`)) return false;
      const fm = (this.app.metadataCache.getFileCache(f) || {}).frontmatter;
      return !(fm && fm.ai_task === true); // AI のタスクは、始めると AI が動くので出さない
    });
  }

  /** "missing" ノートが無い / "running" / "idle" / "done" / "none" 今日の一覧に無い */
  stateOf(path) {
    if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) return "missing";
    const states = this.instancesOf(path).map((i) => i.state);
    return ["running", "idle", "done"].find((s) => states.includes(s)) || "none";
  }

  /** from は、終わった行。今止めた行からなら、前の日の画面でも始める */
  async startNext(path, from) {
    if (this.starting) return;
    this.starting = true;
    try {
      const view = this.view();
      if (!this.isToday(view) && !this.late.has(from)) return void new Notice("🧭 今日の画面に戻してから押してください");
      // 夜中で、まだ昨日の画面の時は、昨日に足すと2つに増えるので、今日の画面に移ってから探す
      if (this.stateOf(path) !== "running") await this.goToday(view);
      if (this.stateOf(path) === "running") return void new Notice("🧭 もう始まっています");
      await this.startCopy(view, path);
      this.late.delete(from);
    } catch (e) {
      console.error("[お助け] 次のタスク", e);
      new Notice(`🧭 「${nameOf(path)}」を始められませんでした。一覧の ▶ を押してください`, 8000);
    } finally {
      this.starting = false;
      this.schedule();
    }
  }

  /** 画面を今日に移す。もう今日なら何もしない */
  async goToday(view) {
    const now = new Date();
    if (view.getCurrentDateString() === this.dayKey(now)) return;
    view.currentDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    await view.reloadTasksAndRestore({ runBoundaryCheck: true });
    if (view.taskHeaderController && view.taskHeaderController.refreshDateLabel) view.taskHeaderController.refreshDateLabel(); // 上の日付も今日に
  }

  /** 今日の画面で、一覧にある分を減らさずに始める。同じタスクがあれば、必ず1つ複製してから始める */
  async startCopy(view, path) {
    const rows = () => view.taskInstances.filter((i) => i && i.task && i.task.path === path);
    const state = ["idle", "running", "done"].find((s) => rows().some((i) => i.state === s));
    if (!state) {
      const day = view.getCurrentDateString();
      await view.taskReuseService.reuseTaskAtDate(path, day);
      view.invalidateDayStateCache(day);
      await view.reloadTasksAndRestore({ runBoundaryCheck: true });
    }
    let next = rows().filter((i) => i.state === (state || "idle")).pop();
    if (!next) throw new Error("一覧に見つからない");
    if (state) {
      const copy = await view.duplicateInstance(next, true, undefined, { suppressNotice: true });
      if (!copy) throw new Error("複製できなかった");
      // 未実行があれば複製の方を残す。TaskChute 3.1.9 は、複製だけが済むと元のルーティンを一覧から隠すため
      if (state !== "idle") next = copy;
    }
    await view.startInstance(next);
    if (next.state !== "running") throw new Error("始まらなかった");
  }

  // ---- 昨日に残ったタスクを始める ----

  /** ▶ を押すと、TaskChute は画面の startInstance を呼ぶ。前の日の画面の時だけ受け取る */
  hookStart() {
    const mine = this;
    for (const view of this.views()) {
      if (Object.prototype.hasOwnProperty.call(view, "startInstance")) continue;
      const original = view.startInstance;
      view.startInstance = function (inst) {
        return mine.isLeftover(view, inst) ? mine.startLeftover(view, inst) : original.call(this, inst);
      };
      this.started.add(view);
    }
  }

  /** 前の日に残った、ルーティンか複製の行か。ほかのタスクは今日の分とぶつからないので、TaskChute にまかせる */
  isLeftover(view, inst) {
    if (!inst || !inst.task || inst.state !== "idle" || view.getCurrentDateString() >= this.dayKey(new Date())) return false;
    const file = this.app.vault.getAbstractFileByPath(inst.task.path);
    if (!(file instanceof TFile)) return false;
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    if (fm.ai_task === true || fm.ai_task_session === true) return false;
    return inst.task.isRoutine === true || inst.isDuplicate === true;
  }

  /** TaskChute は今日の同じタスクの行を実行中に変えてしまう。代わりに、今日に1つ足して始め、前の日の行を消す */
  async startLeftover(view, inst) {
    if (this.starting) return;
    this.starting = true;
    const day = view.getCurrentDateString();
    const others = view.taskInstances.filter((i) => i !== inst);
    let began = false;
    try {
      await this.goToday(view);
      await this.startCopy(view, inst.task.path);
      began = true;
      await this.hideRows(view, day, [inst], others); // 始まってから消す。失敗しても、タスクは無くならない
      for (const v of this.views()) if (v !== view && v.getCurrentDateString() === day) await v.reloadTasksAndRestore({ runBoundaryCheck: true });
    } catch (e) {
      console.error("[お助け] 前の日のタスク", e);
      const name = nameOf(inst.task.path);
      new Notice(began ? `🧭 「${name}」は始まりましたが、${day} の一覧に残っています` : `🧭 「${name}」を始められませんでした。${day} の一覧に残っています`, 8000);
    } finally {
      this.starting = false;
      this.schedule();
    }
  }

  /** 止めた時に2つ聞くタスクか（if-then は聞かない） */
  asks(path) {
    const { on, mode } = this.conf(path);
    return on && mode === "next";
  }

  // ---- 前回の言葉（TaskChute のログから読むだけ） ----

  logFolder() {
    try {
      return this.app.plugins.plugins["taskchute-plus"].pathManager.getLogDataPath() || "TaskChute/Log";
    } catch (e) {
      return "TaskChute/Log";
    }
  }

  async refreshRecords() {
    if (this.reading) return void (this.readAgain = true);
    this.reading = true;
    try {
      const now = new Date();
      const paths = [0, 1, 2].map((back) => {
        const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
        return `${this.logFolder()}/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-tasks.json`;
      });
      for (const path of paths) {
        const stat = await this.app.vault.adapter.stat(path);
        if (!stat) { this.records.delete(path); continue; }
        const old = this.records.get(path);
        if (old && old.mtime === stat.mtime && old.size === stat.size) continue;
        try {
          const days = JSON.parse(await this.app.vault.adapter.read(path)).taskExecutions || {};
          const rows = [];
          for (const date of Object.keys(days))
            for (const r of Array.isArray(days[date]) ? days[date] : [])
              if (r && r.executionComment) rows.push({ date, key: `${date} ${r.startTime || ""}`, taskId: r.taskId, taskPath: r.taskPath, comment: String(r.executionComment) });
          rows.sort((a, b) => (a.key < b.key ? 1 : -1));
          this.records.set(path, { mtime: stat.mtime, size: stat.size, rows });
        } catch (e) {
          console.warn("[お助け] ログを読めませんでした（書き込みの途中かもしれません）", path, e);
        }
      }
    } finally {
      this.reading = false;
      if (this.readAgain) { this.readAgain = false; this.refreshRecords(); }
    }
    this.schedule();
  }

  /** そのタスクで、いちばん新しく書いた「次の一手」 */
  lastOf(path) {
    const { ask, taskId } = this.conf(path);
    for (const month of [...this.records.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)))
      for (const r of month[1].rows) {
        if (!(taskId && r.taskId ? r.taskId === taskId : r.taskPath === path)) continue;
        const { answers } = splitComment(r.comment, ask);
        if (answers[1]) return { next: answers[1], now: answers[0], date: r.date };
      }
    return null;
  }

  // ---- 書いた文を失わない ----

  /**
   * 欄を移った時・画面が消えた時・アプリを離れた時に、TaskChute の保存を呼ぶ。
   * 「キャンセル」を押した時だけは、開く前の内容に戻す
   */
  keepWriting(modal, tap, textNow, restore, saveButton) {
    const view = this.view();
    const saver = view && view.taskCompletionController;
    const find = () => view.taskInstances.find((i) => i.instanceId === tap.id);
    let inst = view && find();
    const able = !!inst && saver && typeof saver.saveTaskComment === "function";
    const stars = [...modal.querySelectorAll(".star-rating")];
    const now = () => {
      const [focus, energy] = stars.map((s) => parseInt(s.getAttribute("data-rating") || "0", 10));
      return { comment: textNow().trim(), focus: focus || 0, energy: energy || 0 };
    };
    const first = now();
    let last = JSON.stringify(first);
    let ended = false;
    let timer = 0;
    let queue = Promise.resolve();
    const put = (data) => {
      const key = JSON.stringify(data);
      if (!able || key === last) return queue;
      last = key;
      queue = queue.then(async () => {
        document.querySelectorAll(".notice").forEach((n) => n.otasukeSaved && n.remove()); // 「保存しました」を重ねない
        const before = new Set(document.querySelectorAll(".notice"));
        inst = find() || inst;
        await saver.saveTaskComment(inst, data);
        document.querySelectorAll(".notice").forEach((n) => { if (!before.has(n)) n.otasukeSaved = true; });
      }).catch((err) => {
        last = ""; // 次の機会にもう一度試す
        console.error("[お助け] コメントの保存", err);
        new Notice("🧭 途中の保存ができませんでした。「保存」を押してください", 8000);
      });
      return queue;
    };
    const flush = () => { window.clearTimeout(timer); return ended ? queue : put(now()); };
    // 「保存」「キャンセル」を押しても欄を離れたことになるので、少し待ってから保存する
    modal.addEventListener("focusout", (e) => {
      if (!(e.target instanceof HTMLTextAreaElement)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 300);
    });
    const end = () => { ended = true; window.clearTimeout(timer); this.writing = null; };
    let busy = false;
    saveButton.addEventListener("click", (e) => {
      if (busy) return;
      end();
      e.stopImmediatePropagation();
      e.preventDefault();
      // 途中の保存が終わってから、1 つの文にまとめて TaskChute に渡す
      queue.then(() => { busy = true; restore(); saveButton.click(); });
    }, { capture: true });
    const cancel = [...modal.querySelectorAll("button")].find((b) => b.matches(".mod-cancel, .cancel"));
    if (cancel) cancel.addEventListener("click", () => {
      end();
      put(first).then(() => view.renderTaskList());
    }, { capture: true });
    this.writing = {
      modal, flush,
      closed: () => { const done = flush(); end(); done.then(() => view.renderTaskList()); },
      stop: end,
    };
  }

  /** 保存もキャンセルも押さずに、コメント画面が消えた時 */
  afterClose() {
    if (this.writing && !this.writing.modal.isConnected) this.writing.closed();
  }

  // ---- 押した所を覚える ----

  onTap(e) {
    const el = e.target instanceof Element ? e.target : null;
    // 行のボタンは押したことを外に伝えないので、開いたレシピが残る。代わりに外を押して閉じる
    const recipe = e.type === "pointerdown" && el && document.querySelector(".recipe-run-popover");
    if (recipe && !recipe.contains(el) && !el.closest(".recipe-task-badge")) document.body.click();
    const row = el && el.closest(ROW);
    if (!row) return;
    this.lastView = this.views().find((v) => v.containerEl.contains(row)) || null;
    const tap = { path: row.getAttribute("data-task-path"), id: row.getAttribute("data-instance-id"), at: Date.now() };
    if (el.closest(".comment-button, .settings-task-button")) this.lastTap = tap;
    const conf = this.conf(tap.path);
    if (el.closest(".play-stop-button.stop") && conf.on && (conf.mode === "next" || conf.next)) this.pending = tap;
  }

  rowOf(id, view = this.view()) {
    return [...(view ? view.containerEl : document).querySelectorAll(ROW)].find((r) => r.getAttribute("data-instance-id") === id && r.getClientRects().length > 0);
  }

  // ---- 画面に足す ----

  schedule() {
    if (this.timer) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      for (const step of ["showYear", "decorateRows", "decorateRecipes", "afterStop", "addMenu", "afterClose", "fillModal"]) {
        // 1 つが壊れても、他は動かす
        try { this[step](); } catch (err) { console.error(`[お助け] ${step}`, err); this.warn(step, "お助けの一部が動いていません。TaskChute はそのまま使えます"); }
      }
    }, 60);
  }

  warn(key, text) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    new Notice(`🧭 ${text}`, 8000);
  }

  /** 今年の目標。TaskChute が描き直す一覧の中ではなく、すぐ上に置く（描き直しで消えず、送っても見えている） */
  showYear() {
    const text = this.opts.year ? this.opts.yearText.trim() : "";
    for (const view of this.views()) {
      const list = view.containerEl.querySelector(".task-list-container > .task-list");
      if (!list) continue;
      let el = list.parentElement.querySelector(":scope > .otasuke-year");
      if (!text) { if (el) el.remove(); continue; }
      if (!el) {
        el = document.createElement("div");
        el.className = "otasuke-year";
        el.createSpan({ text: "🏔️" });
        el.createDiv();
        list.before(el);
      }
      if (el.lastChild.textContent !== text) el.lastChild.textContent = text;
    }
  }

  decorateRows() {
    document.querySelectorAll(ROW).forEach((row) => {
      const path = row.getAttribute("data-task-path");
      const { on, mode, then, next, ask } = this.conf(path);
      const isIf = mode === "if";
      const show = on && (isIf ? !!(then || next) : !row.classList.contains("completed")); // if-then は終わった後も見せる
      let el = row.querySelector(".otasuke-next");
      row.classList.toggle("otasuke-on", show);
      if (!show) { if (el) el.remove(); return; }
      const last = isIf ? null : this.lastOf(path);
      const day = last ? last.date.split("-").slice(1).map(Number).join("/") : "";
      const text = isIf ? "" : last ? `🧭 ${ask[1]}（${day}）: ${last.next}` : "🧭 お助けON";
      if (!el) {
        el = document.createElement("div");
        el.className = "otasuke-next";
        row.appendChild(el);
      }
      el.classList.toggle("otasuke-then", isIf);
      const goal = this.shownGoal(path);
      if (isIf) return this.drawThen(el, then, next, row, goal);
      const key = JSON.stringify([text, goal]);
      if (el.dataset.key === key) return;
      el.dataset.key = key;
      el.hidden = false;
      el.textContent = text;
      this.addGoal(el, goal);
    });
  }

  /** この行が終わった後に、次のタスクをもう始めたか */
  followed(row, next) {
    const view = this.view();
    const me = view && view.taskInstances.find((i) => i.instanceId === row.getAttribute("data-instance-id"));
    if (!me || !me.stopTime) return false;
    const end = new Date(me.stopTime).getTime();
    return this.instancesOf(next).some((i) => i !== me && i.startTime && new Date(i.startTime).getTime() >= end);
  }

  /** ⋯ のすぐ下に、TaskChute の ⋯ と同じ形の小さなメニューを出す。もう一度押すか、外を押すと閉じる */
  openPop(button, text, run) {
    const again = this.pop && this.pop.button === button;
    this.closePop();
    if (again) return;
    const el = document.body.createDiv({ cls: "otasuke-pop" });
    const item = el.createEl("button", { attr: { type: "button" } });
    setIcon(item.createSpan(), "x");
    item.createSpan({ text });
    item.addEventListener("click", (e) => { e.stopPropagation(); this.closePop(); run(); });
    const b = button.getBoundingClientRect();
    const { width, height } = el.getBoundingClientRect();
    const below = b.bottom + 4;
    el.style.left = `${Math.max(8, Math.min(b.right, window.innerWidth - 8) - width)}px`;
    el.style.top = `${below + height > window.innerHeight - 90 ? Math.max(8, b.top - height - 4) : below}px`; // 下のバーに重なる時は上に出す
    const outside = (e) => { if (!el.contains(e.target) && !button.contains(e.target)) this.closePop(); };
    for (const type of ["pointerdown", "scroll"]) document.addEventListener(type, outside, true);
    this.pop = { button, close: () => { el.remove(); for (const type of ["pointerdown", "scroll"]) document.removeEventListener(type, outside, true); } };
  }

  closePop() {
    if (this.pop) this.pop.close();
    this.pop = null;
  }

  /** 終わった行の「次のタスク」だけを消す。つないだ設定は残るので、次の回はまた出る */
  async skipNext(id) {
    await this.saveOpts({ skip: [...this.opts.skip.filter((x) => x !== id), id].slice(-200) });
    this.schedule();
    new Notice("🧭 今回だけ消しました。次の回はまた出ます");
  }

  /** if-then の行: 文と「次のタスク」。終わったら「次」はボタンになる。一番下にゴール */
  drawThen(el, then, next, row, goal) {
    const id = row.getAttribute("data-instance-id");
    if (this.opts.skip.includes(id)) next = "";
    const state = next ? this.stateOf(next) : "";
    const button = row.classList.contains("completed") && ["idle", "none", "done"].includes(state) && (this.isToday(this.view()) || this.late.has(id)) && !this.followed(row, next);
    const key = JSON.stringify([then, next, state, button, goal]);
    if (el.dataset.key === key) return; // 同じなら描き直さない
    el.dataset.key = key;
    el.textContent = "";
    el.hidden = !then && !next && !goal; // 消した後に、すき間を残さない
    if (then) el.createDiv({ text: `🧭 終わったら → ${then}` });
    const name = nameOf(next);
    if (button) {
      const line = el.createDiv({ cls: "otasuke-next-line" });
      const b = line.createEl("button", { cls: "otasuke-next-go mod-cta", text: `▶ 次：${name}`, attr: { type: "button" } });
      b.addEventListener("click", (e) => { e.stopPropagation(); this.startNext(next, id); });
      // 触っただけで消えないように、メニューで選んでから消す
      const more = line.createEl("button", { cls: "otasuke-next-more", attr: { type: "button", "aria-label": "次のタスクのメニュー" } });
      setIcon(more, "more-horizontal");
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openPop(more, "今回だけ消す", () => this.skipNext(id));
      });
    } else if (next) {
      const note = { running: "（実行中）", missing: "（見つかりません）" }[state] || "";
      el.createDiv({ text: `🧭 次のタスク → ${name}${note}` });
    }
    this.addGoal(el, goal);
  }

  /** ■ で終わったら、次の一手は 💬 を代わりに押す。if-then は「次はこれ」を出す */
  afterStop() {
    const p = this.pending;
    if (!p) return;
    if (Date.now() - p.at > 15000) return void (this.pending = null);
    const row = this.rowOf(p.id);
    if (row && !row.classList.contains("completed")) return; // まだ止まっていない
    this.pending = null;
    const conf = this.conf(p.path);
    if (conf.mode === "if") {
      const stopped = this.instancesOf(p.path).some((i) => i.instanceId === p.id && i.state === "done");
      if (stopped && ["idle", "none", "done"].includes(this.stateOf(conf.next))) {
        this.late.add(p.id); // 日付をまたいで、朝になってから止めた時のため
        this.schedule();
        new NextModal(this, p.path, conf, p.id).open();
      }
      return;
    }
    window.setTimeout(() => {
      const r = this.rowOf(p.id);
      const button = r && r.querySelector(".comment-button:not([disabled])");
      if (button && !document.querySelector(".taskchute-comment-modal")) button.click();
      window.setTimeout(() => {
        if (!document.querySelector(".taskchute-comment-modal")) new Notice("🧭 コメント画面を開けませんでした。終わったタスクの 💬 を押すと書けます", 8000);
      }, 2500);
    }, 250);
  }

  /** レシピの部品を借りられる時だけ、その host を返す */
  recipeBase(view) {
    const pop = view && view.recipeRunPopover;
    return pop && pop.host && typeof view.isRecipeFeatureEnabled === "function" && view.isRecipeFeatureEnabled() ? pop.host : null;
  }

  /** 画面ごとに分けて覚えるための名前（同じタスクが2つの画面に出ることがある） */
  keyOf(view, id) {
    if (!this.viewIds.has(view)) this.viewIds.set(view, ++this.viewCount);
    return `${this.viewIds.get(view)}|${id}`;
  }

  /** 行の下にレシピを出すか。手で押したらそれに従う。始めた・止めた時は、元の決まりに戻す */
  wantsRecipe(view, inst) {
    if (!inst.task || !inst.task.recipePath) return false;
    const running = inst.state === "running";
    const key = this.keyOf(view, inst.instanceId);
    const hand = this.recipeHand.get(key);
    if (hand && (hand.state === inst.state || (hand.open && running))) return hand.open;
    if (hand) this.recipeHand.delete(key);
    return running && this.opts.recipe;
  }

  /**
   * 📄 を押すと、TaskChute は画面の showRecipeRunPopover を呼ぶ。それを受け取り、小窓の代わりに行の下で開け閉めする。
   * 押したことを見張る方法だと、端末によって押し方（click / touchend）が違い、取りこぼす
   */
  hookRecipe() {
    const mine = this;
    for (const { view } of this.app.workspace.getLeavesOfType("taskchute-view")) {
      if (!this.recipeBase(view) || typeof view.showRecipeRunPopover !== "function" || !Array.isArray(view.taskInstances)) continue;
      if (Object.prototype.hasOwnProperty.call(view, "showRecipeRunPopover")) continue;
      const original = view.showRecipeRunPopover;
      view.showRecipeRunPopover = function (inst, anchor) {
        if (!mine.toggleRecipe(view, inst)) return original.call(this, inst, anchor);
      };
      this.hooked.add(view);
    }
  }

  /** 開け閉めする。行の下に出せない時は false を返し、TaskChute の小窓にまかせる */
  toggleRecipe(view, inst) {
    if (!inst || !inst.task || !inst.task.recipePath || !this.rowOf(inst.instanceId, view)) return false;
    const key = this.keyOf(view, inst.instanceId);
    const hand = this.recipeHand.get(key);
    if (hand && Date.now() - hand.at < 350) return true; // 1回押したのが2回届いた
    this.recipeHand.set(key, { open: !this.wantsRecipe(view, inst), state: inst.state, at: Date.now() });
    this.schedule();
    return true;
  }

  /** 行の下に、レシピを出しておく。行は作り直されるので、そのたびに同じ部品を付け直す */
  decorateRecipes() {
    this.hookStart();
    this.hookRecipe();
    const live = new Set();
    for (const view of this.views()) {
      const base = this.recipeBase(view);
      for (const inst of base ? view.taskInstances : []) {
        if (!this.wantsRecipe(view, inst)) continue;
        const path = inst.task.recipePath;
        const key = this.keyOf(view, inst.instanceId);
        live.add(key);
        const row = this.rowOf(inst.instanceId, view);
        if (!row) continue;
        const file = this.app.vault.getAbstractFileByPath(path);
        const mtime = file instanceof TFile ? file.stat.mtime : 0;
        const r = this.recipes.get(key);
        // レシピを書き直した・日付が変わった・ほかの所でチェックした時は、作り直す
        const same = r && r.path === path && r.mtime === mtime && r.date === base.getDateKey() && r.stamp === stampOf(base.getProgress(r.key, r.date));
        if (!same && !(r && r.loading)) this.buildRecipe(view, inst, { path, mtime }).catch((err) => { console.error("[お助け] レシピ", err); this.warn("recipe", "レシピを出せませんでした。TaskChute はそのまま使えます"); });
        const shown = this.recipes.get(key);
        const el = shown.el || (shown.old && shown.old.el);
        if (el && el.parentElement !== row) row.appendChild(el);
        row.classList.toggle("otasuke-has-recipe", !!el);
      }
    }
    for (const key of [...this.recipes.keys()]) if (!live.has(key)) this.dropRecipe(key);
  }

  /** TaskChute のレシピの小窓と同じ部品を作り、行の中へ移す。チェックは TaskChute と同じ所に残る */
  async buildRecipe(view, inst, { path, mtime }) {
    const id = this.keyOf(view, inst.instanceId);
    const { host: base, constructor: Popover } = view.recipeRunPopover;
    const old = this.recipes.get(id);
    const r = { path, mtime, date: base.getDateKey(), key: "", stamp: 0, el: null, old, loading: true };
    this.recipes.set(id, r);
    r.pop = new Popover({
      ...base,
      getProgress: (key, date) => {
        const now = base.getProgress(key, date);
        Object.assign(r, { key, date, stamp: stampOf(now) });
        return now;
      },
      setProgress: (key, value, date) => { r.stamp = stampOf(value); base.setProgress(key, value, date); },
      onProgressChanged: () => {}, // 一覧を作り直さない（画面が動かないように）
      openRecipeEditor: (p) => { this.dropRecipe(id); base.openRecipeEditor(p); this.schedule(); },
    });
    try {
      await r.pop.show(inst, document.createElement("span"));
    } finally {
      r.loading = false;
      if (old) { old.pop.close(); r.old = null; }
    }
    const el = r.pop.popover;
    if (this.recipes.get(id) !== r) return void r.pop.close(); // 待つ間に終わった
    if (!el) return;
    // 小窓は外を押すと閉じる。行の下では閉じないので、その仕掛けを外す
    const doc = r.pop.outsideHandlerDocument || document;
    for (const type of ["click", "touchend"]) doc.removeEventListener(type, r.pop.outsideHandler);
    (r.pop.escapeKeyDocument || document).removeEventListener("keydown", r.pop.escapeKeyHandler);
    r.pop.outsideHandler = r.pop.escapeKeyHandler = null;
    el.className = "otasuke-recipe";
    el.setAttribute("role", "group");
    ["aria-modal", "tabindex", "style"].forEach((a) => el.removeAttribute(a));
    ["click", "contextmenu"].forEach((type) => el.addEventListener(type, (e) => e.stopPropagation()));
    r.el = el;
    const row = this.rowOf(inst.instanceId, view);
    if (!row) return void el.remove(); // 行が出た時に付ける
    row.appendChild(el);
    row.classList.add("otasuke-has-recipe");
    // 始めた・開いたばかりで画面の下に隠れる時は、見える所まで動かす
    const hand = this.recipeHand.get(id);
    const begun = Math.max(inst.startTime ? new Date(inst.startTime).getTime() : 0, hand ? hand.at : 0);
    if (!old && Date.now() - begun < 10000) window.setTimeout(() => el.isConnected && el.scrollIntoView({ block: "nearest" }), 400);
  }

  dropRecipe(id) {
    const r = this.recipes.get(id);
    if (!r) return;
    this.recipes.delete(id);
    for (const x of [r, r.old]) {
      if (x && x.el) { const row = x.el.closest(ROW); if (row) row.classList.remove("otasuke-has-recipe"); }
      if (x && x.pop) x.pop.close();
    }
  }

  addMenu() {
    const menu = document.querySelector(".task-settings-tooltip");
    if (!menu || menu.querySelector(".otasuke-menu") || !this.lastTap) return;
    const file = this.app.vault.getAbstractFileByPath(this.lastTap.path || "");
    if (!(file instanceof TFile)) return;
    const item = document.createElement("div");
    item.className = "tooltip-item otasuke-menu";
    item.textContent = this.conf(file.path).on ? "🧭 お助けを設定（ON）" : "🧭 お助けを設定";
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.remove();
      new SettingsModal(this, file).open();
    });
    const goal = menu.querySelector(".task-goal-menu-item");
    if (goal) goal.after(item);
    else menu.appendChild(item);
    // 1 行増えた分、画面の下にはみ出さないように上げる
    const over = menu.getBoundingClientRect().bottom - window.innerHeight + 8;
    if (over > 0) menu.style.setProperty("--taskchute-tooltip-top", `${Math.max(0, menu.getBoundingClientRect().top - over)}px`);
  }

  fillModal() {
    const modal = document.querySelector(".taskchute-comment-modal");
    if (!modal || modal.querySelector(".otasuke-box")) return;
    const tap = this.lastTap;
    if (!tap || !this.asks(tap.path)) return;
    if (modal.otasukeSkip || (!modal.otasukeSeen && Date.now() - tap.at > 5000)) return void (modal.otasukeSkip = true); // 別の所から開いた画面
    modal.otasukeSeen = true;
    const area = modal.querySelector(".taskchute-comment-setting textarea");
    const save = modal.querySelector("button.form-button.create");
    if (!area || !save) return; // まだ描いている途中。次の変化でもう一度来る

    const { ask, hint } = this.conf(tap.path);
    const { answers, rest } = splitComment(area.value, ask);
    const box = document.createElement("div");
    box.className = "otasuke-box";
    this.addGoal(box, this.shownGoal(tap.path));
    const fields = ask.map((label, i) => {
      const wrap = box.createEl("label", { cls: "otasuke-field" });
      wrap.createSpan({ text: label });
      const input = wrap.createEl("textarea", { attr: { rows: "2", placeholder: hint[i] } });
      input.value = answers[i];
      return input;
    });
    area.value = rest;
    const restore = () => { area.value = joinComment(fields.map((f) => f.value), area.value, ask); };
    box.otasukeRestore = restore;
    this.keepWriting(modal, tap, () => joinComment(fields.map((f) => f.value), area.value, ask), restore, save);
    area.closest(".modal-content, .taskchute-comment-modal").prepend(box);
    window.setTimeout(() => fields[0].focus(), 50);
  }
};
