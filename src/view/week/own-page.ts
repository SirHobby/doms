import { Component } from "obsidian";
import { MAX_ITEM_NAME, ownItems, type Item, type Kind } from "../../data/catalogue";
import type { OwnBook } from "../../data/own-book";
import { textButton } from "../../ui/text-button";
import { KIND_NAMES } from "./pick-list";

export interface OwnPageOptions {
  kind: Kind;
  book: OwnBook;
  /** An entry that was never logged gets a new id with its new name. */
  onRenamed: (from: Item, to: Item) => void;
  notify: (message: string, onUndo: () => Promise<void>) => void;
}

/**
 * Your own body parts, or your own activities: add one at the top, then rename
 * or delete the ones you have.
 */
export class OwnPage extends Component {
  private listEl: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;
  private field: HTMLInputElement | null = null;
  /** Owns the rows, which are redrawn after every change. */
  private rows: Component | null = null;
  /** The Rename button of each row, by id: somewhere for focus to go back to. */
  private readonly renames = new Map<string, HTMLButtonElement>();
  private addButton: HTMLButtonElement | null = null;
  private renaming: string | null = null;
  private busy = false;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: OwnPageOptions,
  ) {
    super();
  }

  override onload(): void {
    const { one } = KIND_NAMES[this.options.kind];
    const root = this.parent.createDiv({ cls: "doms-own" });
    this.register(() => {
      root.detach();
    });

    const line = root.createDiv({ cls: "doms-own-add" });
    const field = line.createEl("input", {
      cls: "doms-input",
      attr: {
        type: "text",
        enterkeyhint: "done",
        autocomplete: "off",
        maxlength: String(MAX_ITEM_NAME),
        placeholder: `Name a new ${one}`,
        "aria-label": `Name a new ${one}`,
      },
    });
    this.field = field;
    const add = textButton(line, {
      text: "Add",
      cls: "doms-button doms-button-primary",
      label: `Add this ${one}`,
    });
    this.addButton = add;
    this.errorEl = root.createDiv({ cls: "doms-error is-hidden" });
    this.errorEl.setAttribute("role", "alert");
    this.listEl = root.createEl("ul", { cls: "doms-checklist doms-own-list" });

    this.registerDomEvent(add, "click", () => {
      void this.add();
    });
    this.registerDomEvent(field, "keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      void this.add();
    });
    this.registerDomEvent(field, "input", () => {
      this.showError("");
    });
    this.draw();
  }

  /** Adds what is in the field, if anything is. False when it cannot be added. */
  async addTyped(): Promise<boolean> {
    return !this.field?.value.trim() || (await this.add());
  }

  private async add(): Promise<boolean> {
    const { field } = this;
    if (!field || this.busy) return false;
    this.busy = true;
    const result = await this.options.book.add(this.options.kind, field.value);
    this.busy = false;
    if ("error" in result) {
      this.showError(result.error);
      field.focus();
      return false;
    }
    field.value = "";
    this.showError("");
    this.draw();
    field.focus();
    return true;
  }

  private showError(message: string): void {
    this.errorEl?.setText(message);
    this.errorEl?.toggleClass("is-hidden", !message);
  }

  private draw(): void {
    const { listEl } = this;
    if (!listEl) return;
    if (this.rows) this.removeChild(this.rows);
    const rows = this.addChild(new Component());
    this.rows = rows;
    this.renames.clear();
    listEl.empty();

    // Newest first, so what you just added is right under the field.
    const items = [...ownItems(this.options.kind)].reverse();
    listEl.toggleClass("is-hidden", items.length === 0);
    for (const item of items) {
      const row = listEl.createEl("li", { cls: "doms-own-row" });
      if (item.id === this.renaming) this.renderRename(row, rows, item);
      else this.renderRow(row, rows, item);
    }
  }

  private renderRow(row: HTMLElement, rows: Component, item: Item): void {
    row.createSpan({ cls: "doms-check-name", text: item.label });
    const rename = textButton(row, {
      text: "Rename",
      cls: "doms-link",
      label: `Rename ${item.label}`,
    });
    this.renames.set(item.id, rename);
    const remove = textButton(row, {
      text: "Delete",
      cls: "doms-link",
      label: `Delete ${item.label}`,
    });
    rows.registerDomEvent(rename, "click", () => {
      this.renaming = item.id;
      this.showError("");
      this.draw();
    });
    rows.registerDomEvent(remove, "click", () => {
      void this.remove(item);
    });
  }

  private renderRename(row: HTMLElement, rows: Component, item: Item): void {
    row.addClass("is-renaming");
    const field = row.createEl("input", {
      cls: "doms-input",
      attr: {
        type: "text",
        enterkeyhint: "done",
        autocomplete: "off",
        maxlength: String(MAX_ITEM_NAME),
        "aria-label": `New name for ${item.label}`,
      },
    });
    field.value = item.label;
    const error = row.createDiv({ cls: "doms-error is-hidden" });
    error.setAttribute("role", "alert");
    if (this.options.book.isLogged(item)) {
      row.createDiv({ cls: "doms-pick-note", text: "Notes keep the word they were written with." });
    }

    const actions = row.createDiv({ cls: "doms-pair" });
    const save = textButton(actions, {
      text: "Save",
      cls: "doms-button doms-button-primary",
    });
    const cancel = textButton(actions, {
      text: "Cancel",
      cls: "doms-button doms-button-secondary",
    });

    const commit = async () => {
      const result = await this.options.book.rename(item, field.value);
      if ("error" in result) {
        error.setText(result.error);
        error.removeClass("is-hidden");
        field.focus();
        return;
      }
      this.options.onRenamed(item, result.item);
      this.stopRenaming(result.item.id);
    };
    rows.registerDomEvent(save, "click", () => {
      void commit();
    });
    rows.registerDomEvent(cancel, "click", () => {
      this.stopRenaming(item.id);
    });
    rows.registerDomEvent(field, "keydown", (event) => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault();
      // Escape leaves the name alone. It must not also leave the page.
      event.stopPropagation();
      if (event.key === "Enter") void commit();
      else this.stopRenaming(item.id);
    });
    field.focus();
    field.select();
  }

  private stopRenaming(id: string): void {
    this.renaming = null;
    this.draw();
    this.focusRow(id);
  }

  /** A button, never the field: on a phone that would bring the keyboard back. */
  private focusRow(id?: string): void {
    const row = id === undefined ? undefined : this.renames.get(id);
    (row ?? this.addButton)?.focus({ preventScroll: true });
  }

  private async remove(item: Item): Promise<void> {
    const undo = await this.options.book.remove(item);
    this.draw();
    this.focusRow();
    this.options.notify(`Deleted ${item.label}. Your notes are untouched.`, async () => {
      await undo();
      this.draw();
      this.focusRow(item.id);
    });
  }

  override onunload(): void {
    this.listEl = null;
    this.errorEl = null;
    this.field = null;
    this.rows = null;
    this.addButton = null;
    this.renames.clear();
  }
}
