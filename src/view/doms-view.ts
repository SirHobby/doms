import { debounce, ItemView, WorkspaceLeaf, type TAbstractFile } from "obsidian";
import {
  DEFAULT_TAB,
  DOMS_DISPLAY_NAME,
  DOMS_ICON,
  TabId,
  VIEW_TYPE_DOMS,
} from "../constants";
import { normalizeRoot } from "../data/paths";
import type DomsPlugin from "../main";
import { FriendsTab } from "./friends/friends-tab";
import { friendsOn } from "./friends/outside";
import type { Route } from "./friends/page";
import { TabStrip } from "./tab-strip";
import { createTab } from "./tabs";
import { WeekTab } from "./tabs/week-tab";
import type { DomsTab } from "./tabs/doms-tab";

export class DomsView extends ItemView {
  private activeTabId: TabId = DEFAULT_TAB;
  private strip: TabStrip | null = null;
  private tab: DomsTab | null = null;
  private panelHost: HTMLElement | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: DomsPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_DOMS;
  }

  getDisplayText(): string {
    return DOMS_DISPLAY_NAME;
  }

  getIcon(): string {
    return DOMS_ICON;
  }

  async onOpen(): Promise<void> {
    this.build();
    this.watchVault();
  }

  /**
   * Keeps an open view true to the vault.
   *
   * Everything on screen is read from Obsidian's metadata cache, which fills in
   * the background. A view restored at startup therefore draws before its notes
   * are indexed and shows an empty week, and without this it stayed empty. Sync
   * bringing in a workout from your phone is the same problem later in the day.
   *
   * Registered on the view, so closing it takes the listeners with it.
   */
  private watchVault(): void {
    // Indexing and sync both arrive as bursts, one event per file.
    const settle = debounce(
      () => {
        this.redrawIfStale();
      },
      300,
      true,
    );
    const inRoot = (path: string) =>
      path.startsWith(`${normalizeRoot(this.plugin.settings.rootFolder)}/`);
    const onFile = (file: TAbstractFile) => {
      if (inRoot(file.path)) settle();
    };

    const { metadataCache, vault } = this.app;
    this.registerEvent(metadataCache.on("changed", onFile));
    this.registerEvent(vault.on("delete", onFile));
    this.registerEvent(
      vault.on("rename", (file, oldPath) => {
        // Moving a note out of the folder matters as much as moving one in.
        if (inRoot(file.path) || inRoot(oldPath)) settle();
      }),
    );
    // Fires when the initial index is complete, which "changed" does not
    // promise to announce for notes that were already cached on disk.
    this.registerEvent(metadataCache.on("resolved", settle));
  }

  /**
   * Redraws the current tab in place, only if its notes really changed.
   *
   * The same tab object, not a new one: a new one starts from its defaults, so
   * a workout arriving from your phone would flip Stats from All time back to
   * the current year while you were reading it.
   */
  private redrawIfStale(): void {
    if (this.tab?.isStale()) this.redraw();
  }

  /** Midnight. A sheet decides for itself what that means for its workout. */
  dayChanged(): void {
    const { tab } = this;
    if (tab instanceof FriendsTab) tab.dayChanged();
    else if (tab instanceof WeekTab && tab.isBusy) tab.dayChanged();
    else this.redraw();
  }

  /** Draws the current tab again where it stands, unless it is being used. */
  redraw(): void {
    const { tab } = this;
    if (!tab || tab.isBusy) return;
    this.applyAccent();
    const { scrollTop } = this.contentEl;
    this.keepingUndo(() => {
      this.removeChild(tab);
      this.showTab(tab);
    });
    this.contentEl.scrollTop = scrollTop;
  }

  async onClose(): Promise<void> {
    this.teardown();
    this.containerEl.removeClass("doms-view");
    this.containerEl.removeAttribute("data-doms-theme");
    this.contentEl.removeClass("doms-content");
  }

  /** Called by the plugin when settings change, so edits show up live. */
  refresh(): void {
    this.keepingUndo(() => {
      this.build();
    });
  }

  /** Draws, and puts back the Undo that was on the week before it did. */
  private keepingUndo(draw: () => void): void {
    const undo = this.tab instanceof WeekTab ? this.tab.openUndo : null;
    draw();
    if (undo && this.tab instanceof WeekTab) this.tab.keepUndo(undo);
  }

  /** Jumps to the Week tab and opens a session sheet. */
  quickLog(session?: string): void {
    this.selectTab("week");
    if (this.tab instanceof WeekTab) this.tab.openSession(session);
  }

  /** The Friends page sits behind Stats, so that is the tab that stays lit. */
  openFriends(route: Route): void {
    const { friends } = this.plugin;
    if (!friends) return;
    this.mount(
      "stats",
      new FriendsTab(friends, route, () => {
        this.selectTab("stats");
      }),
    );
    this.contentEl.scrollTop = 0;
  }

  private build(): void {
    // A setting changed under the Friends page should not throw you out of it,
    // unless the setting was Friends.
    const onFriends = this.tab instanceof FriendsTab && friendsOn(this.plugin);
    this.teardown();

    // The variable and theme host is the leaf container, not the scrolling
    // content: overlays (celebration, undo toast) mount outside the scroller so
    // they stay put, and they still need to inherit --doms-*.
    this.containerEl.addClass("doms-view");
    this.applyAccent();

    const root = this.contentEl;
    root.addClass("doms-content");

    const strip = new TabStrip(root, (id) => this.selectTab(id));
    this.addChild(strip);
    this.strip = strip;

    this.panelHost = root.createDiv({ cls: "doms-panelhost" });
    if (onFriends) this.openFriends({ screen: "home" });
    else this.mountTab(this.activeTabId);
  }

  /**
   * "Inherit" is the absence of the attribute, not a value — that is what keeps
   * user themes and CSS snippets working untouched (spec §6).
   */
  private applyAccent(): void {
    const { accent } = this.plugin.settings;
    if (accent === "inherit") {
      this.containerEl.removeAttribute("data-doms-theme");
    } else {
      this.containerEl.setAttribute("data-doms-theme", accent);
    }
  }

  private selectTab(id: TabId): void {
    if (id === this.activeTabId && this.tab && !(this.tab instanceof FriendsTab)) {
      return;
    }
    this.activeTabId = id;
    this.mountTab(id);
    this.contentEl.scrollTop = 0;
  }

  private mountTab(id: TabId): void {
    this.mount(id, createTab(id));
  }

  private mount(id: TabId, tab: DomsTab): void {
    this.activeTabId = id;
    if (this.tab) {
      this.removeChild(this.tab);
      this.tab = null;
    }
    this.showTab(tab);
    this.strip?.setActive(id);
  }

  private showTab(tab: DomsTab): void {
    if (!this.panelHost) return;

    // The host holds exactly one panel, so enforce that rather than trusting
    // every tab's unload chain to detach its own root. A single child whose
    // onunload throws would otherwise abort the chain before the panel is
    // removed, and the next tab renders underneath the one that should have
    // gone — which is precisely what stacking Stats and Week looked like.
    this.panelHost.empty();

    this.addChild(tab);
    // A throw inside a panel's render used to escape here, so `this.tab` and
    // the strip update below never ran: the old tab stayed mounted and the
    // strip kept pointing at the previous tab while a different one was on
    // screen. A broken panel is a bug worth seeing, but it must not take the
    // navigation with it.
    try {
      tab.render(this.panelHost, {
        plugin: this.plugin,
        viewEl: this.containerEl,
      });
    } catch (error) {
      this.plugin.reportError(error);
    }
    this.tab = tab;
  }

  private teardown(): void {
    if (this.tab) {
      this.removeChild(this.tab);
      this.tab = null;
    }
    if (this.strip) {
      this.removeChild(this.strip);
      this.strip = null;
    }
    this.panelHost = null;
    this.contentEl.empty();
  }
}
