import { Component } from "obsidian";

/**
 * Undo affordance after a commit (spec §4.2). Roughly eight seconds, then it
 * gets out of the way.
 *
 * Not an Obsidian Notice: a Notice dismisses on any click, which fights an
 * Undo button living inside it.
 */
const DEFAULT_DURATION_MS = 8000;

export interface UndoToastOptions {
  message: string;
  /** Sits higher, clear of the button pinned to the bottom of a sheet. */
  raised?: boolean;
  durationMs?: number;
  onUndo: () => void | Promise<void>;
  /** The same without what was added each time the page was drawn again under it. */
  first?: () => void | Promise<void>;
}

export class UndoToast extends Component {
  private root: HTMLElement | null = null;
  private readonly endsAt: number;
  /** Used or timed out, rather than taken down with the page it was on. */
  private over = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly options: UndoToastOptions,
  ) {
    super();
    this.endsAt = performance.now() + (options.durationMs ?? DEFAULT_DURATION_MS);
  }

  /** What it takes to show it again for the time it had left, if it had any. */
  get remaining(): UndoToastOptions | null {
    const durationMs = this.endsAt - performance.now();
    return this.over || durationMs <= 0 ? null : { ...this.options, durationMs };
  }

  onload(): void {
    const root = this.host.createDiv({ cls: "doms-toast" });
    root.setAttribute("role", "status");
    root.toggleClass("is-raised", this.options.raised ?? false);
    this.root = root;
    // The page leaves room for it at the end, or the last thing on it could not
    // be reached until the line had gone.
    this.host.addClass("has-toast");
    this.register(() => {
      this.host.removeClass("has-toast");
    });

    root.createSpan({ cls: "doms-toast-message", text: this.options.message });

    const button = root.createEl("button", {
      cls: "doms-toast-undo",
      text: "Undo",
    });
    button.type = "button";

    this.registerDomEvent(button, "click", async () => {
      // Disable immediately: an undo that runs twice would try to trash a file
      // that is already gone.
      button.disabled = true;
      const { onUndo } = this.options;
      this.over = true;
      this.unload();
      await onUndo();
    });

    const timer = window.setTimeout(() => {
      this.over = true;
      this.unload();
    }, this.endsAt - performance.now());
    this.register(() => window.clearTimeout(timer));
  }

  onunload(): void {
    this.root?.detach();
    this.root = null;
  }
}
