import { debounce, Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { DOMS_DISPLAY_NAME, DOMS_ICON, VIEW_TYPE_DOMS } from "./constants";
import { formatIsoDate, today, weekKeyFor } from "./data/dates";
import { DomsData } from "./data/doms-data";
import { plainError } from "./data/errors";
import { readOwnListsFrom } from "./data/own";
import { normalizeRoot } from "./data/paths";
import {
  draftKey,
  isWorthKeeping,
  keyOf,
  sweepDrafts,
  type DraftMap,
  type SessionDraft,
} from "./data/drafts";
import type { Friends } from "./friends/friends";
import { loadFriends } from "./friends/load";
import { DomsSettingTab } from "./settings/settings-tab";
import {
  mergeStored,
  readStored,
  sameStored,
  toFile,
  type Stored,
} from "./settings/stored";
import { DomsSettings, normalizeSettings } from "./settings/types";
import { readThemeFrom, themeChanged } from "./ui/theme";
import { DomsView } from "./view/doms-view";
import { cameBack, settingsArrived } from "./view/friends/outside";
import type { Route } from "./view/friends/page";
import { registerWidgets } from "./widgets/register";

export default class DomsPlugin extends Plugin {
  settings: DomsSettings = normalizeSettings(null);

  /**
   * In-progress sessions, keyed by workout and day. Lives beside the settings in
   * data.json rather than in the vault: a draft is plugin state, not training
   * history, and nothing about it should show up in a folder the user reads.
   */
  drafts: DraftMap = {};

  /** Null in a build that has no Friends service, which hides all of it. */
  friends: Friends | null = null;
  /** Friends could not be loaded, so nothing of it is anywhere to be seen. */
  isWithoutFriends = false;

  /**
   * The data layer. Public so it can be driven from the console before any UI
   * depends on it: app.plugins.plugins.doms.data
   */
  readonly data = new DomsData(this.app, () => ({
    root: this.settings.rootFolder,
    weekStart: this.settings.weekStart,
    planId: this.settings.planId,
    customSessions: this.settings.customSessions,
    customDays: this.settings.customDays,
    weightUnit: this.settings.weightUnit,
    liftGoals: this.settings.liftGoals,
  }));

  /** Settings written by a newer version on another device. Kept, never read. */
  private unknown: Record<string, unknown> = {};
  /** The file as this device last read or wrote it: what a merge starts from. */
  private saved: Stored | null = null;
  /** Saves wait for each other, or two could each miss what the other wrote. */
  private saving: Promise<unknown> = Promise.resolve();
  /** One notice per run of failed saves, not one per tap. */
  private saveFailed = false;
  /** The day it was when anybody last looked. */
  private day = formatIsoDate(today());

  /**
   * Every stepper tap would otherwise be a write to data.json. Counting a set is
   * the highest frequency action in the plugin, and it happens on a phone.
   */
  private readonly flushDrafts = debounce(() => void this.persist(), 400, false);

  async onload(): Promise<void> {
    // Labels are needed everywhere a body part is named, notes included, so they
    // are read from the settings as they stand rather than handed around.
    readOwnListsFrom(() => this.settings);
    readThemeFrom(() => this.settings);
    await this.loadSettings();
    await this.resolvePendingPlan();

    this.registerView(
      VIEW_TYPE_DOMS,
      (leaf: WorkspaceLeaf) => new DomsView(leaf, this),
    );

    this.addRibbonIcon(DOMS_ICON, `Open ${DOMS_DISPLAY_NAME}`, () => {
      void this.activateView();
    });

    this.addCommand({
      id: "open-view",
      name: `Open ${DOMS_DISPLAY_NAME}`,
      callback: () => {
        void this.activateView();
      },
    });

    this.addCommand({
      id: "quick-log",
      name: "Quick log a session",
      callback: () => {
        void this.quickLog();
      },
    });

    // A real URL, so an Apple Shortcut on the home screen can reach it without
    // the Advanced URI plugin. It still cold-launches Obsidian: this is "one
    // tap from the home screen to the logging screen", not logging in the
    // background, which a plugin cannot do.
    //
    // Told apart by `session`, not by `action`: Obsidian puts the "doms" of the
    // link itself in params.action, over the action=log the link asked for.
    this.registerObsidianProtocolHandler("doms", (params) => {
      // An invite is told apart by its id, for the same reason. A link to a
      // workout stays one, whatever else is in it.
      if ("id" in params && !params.session && this.friends) {
        void this.openFriends({ screen: "add", text: params.id });
        return;
      }
      if (params.session) void this.quickLog(params.session);
      else void this.activateView();
    });

    registerWidgets(this);

    this.addSettingTab(new DomsSettingTab(this.app, this));

    this.watchClockAndFile();
    this.followRootFolder();

    // Last, and not waited for: the tracker is up whatever this does.
    void loadFriends(this);
  }

  /**
   * Renaming or moving the training folder in Obsidian moves the setting with it.
   * Without this every workout vanished from every screen, without a word, and
   * the next one started an empty folder under the old name.
   */
  private followRootFolder(): void {
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        const root = normalizeRoot(this.settings.rootFolder);
        if (root !== oldPath && !root.startsWith(`${oldPath}/`)) return;
        this.settings.rootFolder = file.path + root.slice(oldPath.length);
        void this.saveSettings();
      }),
    );
  }

  /** Obsidian saw data.json change without us: another device, through sync. */
  override async onExternalSettingsChange(): Promise<void> {
    await this.takeInFile();
  }

  /**
   * Obsidian stays open for days, on a phone in the background and on a computer
   * in plain sight, so "today" and data.json both change under an open view.
   */
  private watchClockAndFile(): void {
    this.registerInterval(
      window.setInterval(() => void this.noticeNewDay(), 60_000),
    );
    // Obsidian does not say on every platform that the file changed, so coming
    // back to the app is when we look.
    const back = () => {
      void this.takeInFile()
        .then(() => this.noticeNewDay())
        .then(() => {
          cameBack(this);
        });
    };
    this.registerDomEvent(window, "focus", back);
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") back();
      // A phone may never wake the app again: write what is still waiting.
      else this.flushDrafts.run();
    });
    this.register(() => {
      this.flushDrafts.run();
    });
  }

  private async noticeNewDay(): Promise<void> {
    const now = formatIsoDate(today());
    if (now === this.day) return;
    this.day = now;
    await this.resolvePendingPlan();
    this.eachView((view) => {
      view.dayChanged();
    });
  }

  // No onunload: registerView, registerEvent and the register* helpers already
  // tear everything down. Detaching leaves here would destroy the user's layout
  // on every update, which the plugin guidelines call out specifically.

  /**
   * Straight to the logging screen. Shared by the in-note button, the command
   * palette and the obsidian://doms URL so all three behave identically.
   */
  async quickLog(session?: string): Promise<void> {
    await this.activateView();

    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_DOMS)[0];
    const view = leaf?.view;
    if (view instanceof DomsView) view.quickLog(session);
  }

  /** Opens the Friends page, on one of its screens if asked. */
  async openFriends(route: Route = { screen: "home" }): Promise<void> {
    await this.activateView();
    for (const { view } of this.app.workspace.getLeavesOfType(VIEW_TYPE_DOMS)) {
      if (view instanceof DomsView) {
        view.openFriends(route);
        return;
      }
    }
  }

  /**
   * Promotes a scheduled routine change once its week has arrived.
   *
   * Switching plan mid-week would re-lay the current week under a routine none
   * of its sessions were logged for, so every slot of it reads as open on a week
   * that was going fine. So a switch can be deferred to the next week boundary,
   * and this is what lands it.
   *
   * Week keys are zero padded `YYYY-Www`, so a plain string compare orders them
   * correctly, including across a year boundary.
   */
  async resolvePendingPlan(): Promise<boolean> {
    const { pendingPlanId, pendingPlanFrom } = this.settings;
    if (!pendingPlanId || !pendingPlanFrom) return false;

    const current = weekKeyFor(today(), this.settings.weekStart);
    if (current < pendingPlanFrom) return false;

    this.settings.planId = pendingPlanId;
    this.settings.pendingPlanId = null;
    this.settings.pendingPlanFrom = null;
    // Not saveData(settings): the drafts share this file, and writing the settings
    // alone would drop a half counted workout from disk.
    await this.persist();
    return true;
  }

  /** Opens in the main workspace area, reusing an existing leaf if there is one. */
  async activateView(): Promise<void> {
    // Obsidian can sit open for days on a phone, so a switch scheduled for
    // "next Monday" would otherwise wait for a restart to land.
    await this.resolvePendingPlan();

    const { workspace } = this.app;

    const existing = workspace.getLeavesOfType(VIEW_TYPE_DOMS);
    if (existing.length > 0) {
      await workspace.revealLeaf(existing[0]);
      return;
    }

    const leaf = workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE_DOMS, active: true });
    await workspace.revealLeaf(leaf);
  }

  /** Surfaces a failed write instead of leaving it in the console. */
  reportError(error: unknown): void {
    const message = plainError(error);
    console.error("D.O.M.S:", error);
    new Notice(message.startsWith("D.O.M.S") ? message : `D.O.M.S: ${message}`);
  }

  async loadSettings(): Promise<void> {
    const raw: unknown = await this.loadData();
    // Obsidian answers null for no file and undefined for one it cannot read.
    if (raw === undefined) await this.keepUnreadable();
    // Read twice, on purpose. Settings are changed in place, and a base that
    // changed along with them would make every change look like none.
    this.saved = readStored(raw);
    const stored = readStored(raw);
    this.settings = stored?.settings ?? normalizeSettings(null);
    this.unknown = stored?.unknown ?? {};
    // Swept on load, so an abandoned draft costs nothing and never needs its own
    // write to clear.
    this.drafts = sweepDrafts(stored?.drafts ?? {});
  }

  /**
   * A settings file that was cut short, or edited into something that is not
   * JSON. The next save writes over it, so it is copied first: a person can still
   * read the routine and the days in it.
   */
  private async keepUnreadable(): Promise<void> {
    const { adapter } = this.app.vault;
    const path = `${this.manifest.dir ?? ""}/data.json`;
    const copy = path.replace(/\.json$/, ".unreadable.json");
    try {
      await adapter.write(copy, await adapter.read(path));
    } catch (error) {
      this.reportError(error);
    }
    new Notice(
      `D.O.M.S could not read its settings and started with new ones. The old file is ${copy}. Your workouts are not affected.`,
      0,
    );
  }

  /**
   * Settings and drafts share one file. They are written together so that saving
   * either cannot drop the other, and only after taking in whatever another
   * device has written there since.
   *
   * Never rejects. What is in memory is still right when a write fails, and the
   * next save tries again, so all there is to do is say so.
   */
  private async persist(): Promise<void> {
    let news = false;
    try {
      news = await this.inTurn(async () => {
        const merged = await this.mergeFile();
        const mine = this.stored();
        const file = JSON.parse(JSON.stringify(toFile(mine))) as unknown;
        await this.saveData(file);
        await this.checkSaved(file);
        this.saved = readStored(file);
        return merged;
      });
      this.saveFailed = false;
    } catch (error) {
      if (!this.saveFailed) this.reportError(error);
      this.saveFailed = true;
    }
    if (news) this.redrawViews();
  }

  /**
   * Throws if the file is still what it was.
   *
   * Obsidian keeps a failed save to itself: saveData resolves either way. Taking
   * its word for it did more than leave the user in the dark. The next merge found
   * a file without the workout in it, took that for another device having finished
   * it, and dropped every set counted so far.
   */
  private async checkSaved(file: unknown): Promise<void> {
    const wanted = readStored(file);
    const landed = readStored(await this.loadData());
    if (landed && wanted && sameStored(landed, wanted)) return;
    // Something else entirely is another device, a moment later. The next merge
    // takes that in.
    if (landed && this.saved && !sameStored(landed, this.saved)) return;
    throw new Error(
      "Your settings and unfinished workouts are not being saved. Obsidian cannot write to its plugin folder.",
    );
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.saving.then(work);
    this.saving = next.catch(() => undefined);
    return next;
  }

  private stored(): Stored {
    return { settings: this.settings, drafts: this.drafts, unknown: this.unknown };
  }

  /** Reads what another device saved. True if there was anything new in it. */
  private async takeInFile(): Promise<void> {
    if (!(await this.inTurn(() => this.mergeFile()))) return;
    await this.resolvePendingPlan();
    this.redrawViews();
  }

  private async mergeFile(): Promise<boolean> {
    let theirs: Stored | null;
    try {
      theirs = readStored(await this.loadData());
    } catch {
      // Caught half written by a sync service. It will be whole next time.
      theirs = null;
    }
    // Nothing saved yet can also mean a new device, up before its settings have
    // synced. What it holds then is only the defaults, and must not win.
    const saved = this.saved ?? readStored({});
    if (!theirs || !saved || sameStored(theirs, saved)) return false;

    const merged = mergeStored(saved, this.stored(), theirs);
    this.settings = merged.settings;
    this.drafts = merged.drafts;
    this.unknown = merged.unknown;
    this.saved = theirs;
    return true;
  }

  async saveSettings(): Promise<void> {
    await this.persist();
    this.refreshViews();
  }

  /**
   * Saves without rebuilding open views.
   *
   * For settings changed *from* the view rather than from the settings tab: a
   * refresh would tear down the sheet the change was made on and drop the user
   * back on the week mid-flow. The caller repaints itself instead.
   */
  persistSettings(): Promise<void> {
    return this.persist();
  }

  /**
   * Records an in-progress session.
   *
   * Deliberately does *not* refresh the views: a rebuild would tear down the
   * very sheet the user is counting on, which is the bug this whole feature
   * exists to fix.
   */
  saveDraft(draft: SessionDraft): void {
    const key = keyOf(draft);

    // An empty draft is not worth a card on the week, so emptying one back out
    // — counting to three and back to zero — clears it rather than leaving an
    // "In progress" marker on a workout nobody started.
    if (isWorthKeeping(draft)) this.drafts[key] = draft;
    else delete this.drafts[key];

    this.flushDrafts();
  }

  /** Drops a draft: committed, moved to another day, or discarded. */
  clearDraft(draft: SessionDraft): void {
    delete this.drafts[keyOf(draft)];
    // At once: closing the app right after logging would otherwise bring the
    // workout back as unfinished, one tap from being logged again.
    this.flushDrafts();
    this.flushDrafts.run();
  }

  getDraft(templateId: string, dateIso: string): SessionDraft | null {
    return this.drafts[draftKey(templateId, dateIso)] ?? null;
  }

  /** Push a settings change into every open view without a reload. */
  private refreshViews(): void {
    themeChanged();
    this.eachView((view) => {
      view.refresh();
    });
  }

  /** The same, for news that arrived by itself: nothing in use is disturbed. */
  private redrawViews(): void {
    settingsArrived(this);
    themeChanged();
    this.eachView((view) => {
      view.friendsSwitched();
      view.redraw();
    });
  }

  /** Friends was turned on or off, or is there now, so the tabs may be others. */
  friendsSwitched(): void {
    this.eachView((view) => {
      view.friendsSwitched();
    });
  }

  private eachView(run: (view: DomsView) => void): void {
    for (const { view } of this.app.workspace.getLeavesOfType(VIEW_TYPE_DOMS)) {
      if (view instanceof DomsView) run(view);
    }
  }
}
