import { Component } from "obsidian";
import { TabId, tabButtonId, tabPanelId } from "../../constants";
import type DomsPlugin from "../../main";
import type { DomsSettings } from "../../settings/types";
import { resolveTitleSize } from "../../settings/types";
import { sessionsFingerprint } from "../../data/fingerprint";
import type { AsciiKey } from "../../ui/ascii-fonts";
import { AsciiTitle } from "../../ui/ascii-title";

export interface TabContext {
  plugin: DomsPlugin;
  /**
   * The .doms-view root. Overlays (celebration, undo toast) mount here so they
   * are not clipped by panel padding.
   */
  viewEl: HTMLElement;
}

/** Base for the four tab panels, and the Friends page: a banner plus a body. */
export abstract class DomsTab extends Component {
  abstract readonly id: TabId;
  abstract readonly heading: string;
  abstract readonly asciiKey: AsciiKey;
  /** Placeholder copy for tabs whose real body has not landed yet. */
  protected readonly blurb: string = "";

  private root: HTMLElement | null = null;
  /** Fingerprint of the notes this tab was last drawn from. */
  private drawnFrom = "";

  /** Assigned by render(), before any subclass body code runs. */
  protected context!: TabContext;

  protected get settings(): DomsSettings {
    return this.context.plugin.settings;
  }

  render(parent: HTMLElement, context: TabContext): void {
    this.context = context;

    const root = parent.createDiv({ cls: `doms-panel doms-panel-${this.id}` });
    root.id = tabPanelId(this.id);
    root.setAttribute("role", "tabpanel");
    root.setAttribute("aria-labelledby", tabButtonId(this.id));
    this.root = root;

    // The banner fits itself to whatever width it is given, so an adornment
    // beside it just makes it narrower. On a small screen the row wraps and the
    // adornment drops underneath.
    const titleRow = root.createDiv({ cls: "doms-titlerow" });
    this.addChild(
      new AsciiTitle(titleRow, {
        key: this.asciiKey,
        heading: this.heading,
        size: resolveTitleSize(context.plugin.settings),
        enabled: context.plugin.settings.asciiTitles,
      }),
    );
    this.renderTitleAdornment(titleRow, context);

    this.renderBody(root, context);
    this.markDrawn();
  }

  /** After its place in the strip changed. What is on it stays as it is. */
  protected relabel(): void {
    const { root } = this;
    if (!root) return;
    root.id = tabPanelId(this.id);
    root.setAttribute("aria-labelledby", tabButtonId(this.id));
  }

  /**
   * True when the notes behind this tab no longer match what is on screen, so
   * the view knows to redraw it.
   *
   * Compared by content rather than by "something changed": logging a workout is
   * itself a vault change, and redrawing for a change already on screen would
   * tear down the undo toast that logging just put up.
   */
  isStale(): boolean {
    return !this.isBusy && this.fingerprint() !== this.drawnFrom;
  }

  /** True while a redraw would take something out of the user's hands. */
  get isBusy(): boolean {
    return false;
  }

  /** Records that the screen now matches the vault. */
  protected markDrawn(): void {
    this.drawnFrom = this.fingerprint();
  }

  /** What this tab reads. The session log, unless a tab says otherwise. */
  protected fingerprint(): string {
    return sessionsFingerprint(this.context.plugin.data.sessions());
  }

  /** Optional control alongside the banner. Only the Week tab uses one. */
  protected renderTitleAdornment(
    _row: HTMLElement,
    _context: TabContext,
  ): void {}

  protected renderBody(root: HTMLElement, _context: TabContext): void {
    root.createDiv({ cls: "doms-placeholder", text: this.blurb });
  }

  onunload(): void {
    this.root?.detach();
    this.root = null;
  }
}
