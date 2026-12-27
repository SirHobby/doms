import { debounce, Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { DOMS_DISPLAY_NAME, DOMS_ICON, VIEW_TYPE_DOMS } from "./constants";
import { today, weekKeyFor } from "./data/dates";
import { DomsData } from "./data/doms-data";
import { readOwnListsFrom } from "./data/own";
import {
  draftKey,
  isWorthKeeping,
  keyOf,
  normalizeDrafts,
  sweepDrafts,
  type DraftMap,
  type SessionDraft,
} from "./data/drafts";
import { DomsSettingTab } from "./settings/settings-tab";
import { DomsSettings, normalizeSettings } from "./settings/types";
import { DomsView } from "./view/doms-view";
import { registerWidgets } from "./widgets/register";

export default class DomsPlugin extends Plugin {
  settings: DomsSettings = normalizeSettings(null);

  /**
   * In-progress sessions, keyed by workout and day. Lives beside the settings in
   * data.json rather than in the vault: a draft is plugin state, not training
   * history, and nothing about it should show up in a folder the user reads.
   */
  drafts: DraftMap = {};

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

  /**
   * Every stepper tap would otherwise be a write to data.json. Counting a set is
   * the highest frequency action in the plugin, and it happens on a phone.
   */
  private readonly flushDrafts = debounce(() => void this.persist(), 400, false);

  async onload(): Promise<void> {
    // Labels are needed everywhere a body part is named, notes included, so they
    // are read from the settings as they stand rather than handed around.
    readOwnListsFrom(() => this.settings);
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
      if (params.session) void this.quickLog(params.session);
      else void this.activateView();
    });

    registerWidgets(this);

    this.addSettingTab(new DomsSettingTab(this.app, this));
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
    const message = error instanceof Error ? error.message : String(error);
    console.error("D.O.M.S:", error);
    new Notice(message.startsWith("D.O.M.S") ? message : `D.O.M.S: ${message}`);
  }

  async loadSettings(): Promise<void> {
    const raw = (await this.loadData()) as Record<string, unknown> | null;
    this.settings = normalizeSettings(raw);
    // Swept on load, so an abandoned draft costs nothing and never needs its own
    // write to clear.
    this.drafts = sweepDrafts(normalizeDrafts(raw?.drafts));
  }

  /**
   * Settings and drafts share one file. They are written together so that saving
   * either cannot drop the other.
   */
  private persist(): Promise<void> {
    return this.saveData({ ...this.settings, drafts: this.drafts });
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
    this.flushDrafts();
  }

  getDraft(templateId: string, dateIso: string): SessionDraft | null {
    return this.drafts[draftKey(templateId, dateIso)] ?? null;
  }

  /** Push a settings change into every open view without a reload. */
  private refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DOMS)) {
      const view = leaf.view;
      if (view instanceof DomsView) view.refresh();
    }
  }
}
