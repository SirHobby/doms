import { Component } from "obsidian";
import { renderIcon } from "./icon";

export interface FoldOptions {
  label: string;
  open: boolean;
  /** Draws the inside. Called each time it opens, so closed ones cost nothing. */
  fill: (body: HTMLElement, owner: Component) => void;
  onToggle: (open: boolean) => void;
}

/** A full width row that opens what is under it. */
export class Fold extends Component {
  private open: boolean;
  private button: HTMLButtonElement | null = null;
  private noteEl: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  /** Owns the inside, so closing it takes its listeners with it. */
  private inside: Component | null = null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: FoldOptions,
  ) {
    super();
    this.open = options.open;
  }

  override onload(): void {
    const root = this.parent.createDiv({ cls: "doms-fold" });
    this.register(() => {
      root.detach();
    });

    const button = root.createEl("button", { cls: "doms-fold-button" });
    button.type = "button";
    button.createSpan({ cls: "doms-fold-label", text: this.options.label });
    this.noteEl = button.createSpan({ cls: "doms-fold-note" });
    renderIcon(button, "expand", "doms-fold-caret");
    this.button = button;
    this.registerDomEvent(button, "click", () => {
      this.setOpen(!this.open);
      this.options.onToggle(this.open);
      // Near the bottom of a page it would open out of sight, which looks like
      // nothing happened. A long list goes to the top, a short one just fits.
      if (this.open) root.scrollIntoView({ block: "nearest" });
    });

    this.body = root.createDiv({ cls: "doms-fold-body" });
    this.refresh();
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.refresh();
  }

  /** "3 · 1 picked", on the closed row where the inside cannot be seen. */
  setNote(note: string): void {
    this.noteEl?.setText(note);
  }

  refresh(): void {
    const { button, body } = this;
    if (!button || !body) return;
    button.setAttribute("aria-expanded", String(this.open));
    button.toggleClass("is-open", this.open);

    if (this.inside) this.removeChild(this.inside);
    this.inside = null;
    body.empty();
    body.toggleClass("is-hidden", !this.open);
    if (!this.open) return;

    this.inside = this.addChild(new Component());
    this.options.fill(body, this.inside);
  }

  focus(): void {
    this.button?.focus();
  }

  override onunload(): void {
    this.button = null;
    this.noteEl = null;
    this.body = null;
    this.inside = null;
  }
}
