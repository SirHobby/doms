import { Component, Platform } from "obsidian";
import {
  catalogue,
  catalogueSections,
  checkName,
  commonItems,
  hintFor,
  itemKey,
  MAX_ITEM_NAME,
  ownItems,
  searchItems,
  sentenceCase,
  tidyName,
  type Item,
  type Kind,
} from "../../data/catalogue";
import type { Picks } from "../../data/workout";
import { Fold } from "../../ui/fold";
import { iconButton, renderIcon } from "../../ui/icon";
import { editAddButton, textButton } from "../../ui/text-button";

export const KIND_NAMES: Record<Kind, { one: string; many: string }> = {
  part: { one: "body part", many: "body parts" },
  activity: { one: "activity", many: "activities" },
};

export interface PickListOptions {
  kind: Kind;
  picks: Picks;
  recent: readonly Item[];
  /** Offer what fits a cardio slot first. */
  cardio: boolean;
  onToggle: (item: Item) => void;
  /** Adds something new to the user's own list. Resolves once it can be picked. */
  onCreate: (kind: Kind, name: string) => Promise<void>;
  /** Opens the user's own list, to change it or add to it. */
  onOwn: () => void;
}

/** One line of the checklist. */
interface Row {
  item: Item;
  button: HTMLButtonElement;
  box: HTMLElement;
}

/** At most this many matches. Past it, typing one more letter beats scrolling. */
const MAX_HITS = 12;

/**
 * Step two: pick as many as you like.
 *
 * Search, what you did lately, the common ones, and two closed rows: the whole
 * list, and your own. What is under Recent is left out of Common, so nothing is
 * listed twice on the open page. The two folded lists are complete, and a thing
 * that shows in more than one place always shows the same tick in all of them.
 */
export class PickList extends Component {
  private root: HTMLElement | null = null;
  private lists: HTMLElement | null = null;
  private results: HTMLElement | null = null;
  private field: HTMLInputElement | null = null;
  private clear: HTMLButtonElement | null = null;
  private folds: { all: Fold; own: Fold } | null = null;
  /** Owns what the search found, which is replaced on every letter. */
  private found: Component | null = null;
  private rows: Row[] = [];

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: PickListOptions,
  ) {
    super();
  }

  override onload(): void {
    const { kind, recent, cardio } = this.options;
    const root = this.parent.createDiv({ cls: "doms-pick" });
    this.root = root;
    this.register(() => {
      root.detach();
    });

    this.renderSearch(root);
    this.results = root.createDiv({ cls: "doms-pick-page is-hidden" });
    const lists = root.createDiv({ cls: "doms-pick-page" });
    this.lists = lists;

    if (recent.length > 0) this.section(lists, this, "Recent", recent);
    const shown = new Set(recent.map((item) => itemKey(item.kind, item.id)));
    const common = commonItems(kind, cardio).filter(
      (item) => !shown.has(itemKey(item.kind, item.id)),
    );
    this.section(lists, this, "Common", common);
    this.renderFolds(lists);
    this.paint();
  }

  /** Picks changed, here or somewhere else. */
  paint(): void {
    const { picks, kind } = this.options;
    for (const { item, button, box } of this.rows) {
      const on = picks.has(item.kind, item.id);
      if (button.getAttribute("aria-pressed") === String(on)) continue;
      button.setAttribute("aria-pressed", String(on));
      button.toggleClass("is-on", on);
      box.empty();
      if (on) renderIcon(box, "picked");
    }

    const picked = (items: readonly Item[]) =>
      items.filter(
        ({ id }) => picks.has(kind, id) && !(kind === "part" && picks.isPlanned(id)),
      ).length;
    const note = (count: number) => (count > 0 ? [`${count} picked`] : []);
    const own = ownItems(kind);
    this.folds?.all.setNote(note(picked(catalogue(kind))).join(""));
    this.folds?.own.setNote([String(own.length), ...note(picked(own))].join(" · "));
  }

  /** The user's own list may have changed while this was out of sight. */
  refreshOwn(open?: boolean): void {
    if (open !== undefined) this.folds?.own.setOpen(open);
    else this.folds?.own.refresh();
    this.paint();
  }

  focusOwn(): void {
    this.folds?.own.focus();
  }

  /** Empties the search. False when there was nothing to empty. */
  clearSearch(): boolean {
    const { field } = this;
    if (!field?.value) return false;
    field.value = "";
    this.search();
    return true;
  }

  show(visible: boolean): void {
    this.root?.toggleClass("is-hidden", !visible);
  }

  // --- the lists -------------------------------------------------------------

  private renderFolds(lists: HTMLElement): void {
    const { kind, onOwn } = this.options;
    const { one, many } = KIND_NAMES[kind];

    const all = this.addChild(
      new Fold(lists, {
        label: `All ${catalogue(kind).length} ${many}`,
        open: false,
        fill: (body, owner) => {
          for (const { label, items } of catalogueSections(kind)) {
            this.section(body, owner, label, items);
          }
          this.paint();
        },
        onToggle: () => {
          this.paint();
        },
      }),
    );

    const own = this.addChild(
      new Fold(lists, {
        label: `Your ${many}`,
        open: false,
        fill: (body, owner) => {
          const mine = [...ownItems(kind)].reverse();
          const line = body.createDiv({ cls: "doms-fold-line" });
          line.createSpan({
            cls: "doms-fold-hint",
            text: mine.length === 0 ? "Not on the list? Make your own." : "",
          });
          const edit = editAddButton(line, {
            empty: mine.length === 0,
            things: `your own ${many}`,
            thing: `your own ${one}`,
          });
          owner.registerDomEvent(edit, "click", () => {
            onOwn();
          });
          if (mine.length > 0) this.list(body, owner, mine);
          this.paint();
        },
        onToggle: () => {
          this.paint();
        },
      }),
    );
    this.folds = { all, own };
  }

  private section(
    parent: HTMLElement,
    owner: Component,
    label: string,
    items: readonly Item[],
  ): void {
    const section = parent.createDiv({ cls: "doms-pick-section" });
    section.createEl("h4", { cls: "doms-list-heading", text: label });
    this.list(section, owner, items);
  }

  private list(
    parent: HTMLElement,
    owner: Component,
    items: readonly Item[],
    hints: ReadonlyMap<Item, string> = new Map(),
  ): void {
    const list = parent.createEl("ul", { cls: "doms-checklist" });
    for (const item of items) {
      this.row(list, owner, item, hints.get(item) ?? hintFor(item));
    }
  }

  private row(list: HTMLElement, owner: Component, item: Item, hint: string): void {
    const { picks, onToggle } = this.options;
    const planned = item.kind === "part" && picks.isPlanned(item.id);

    const button = list.createEl("li").createEl("button", { cls: "doms-check" });
    button.type = "button";
    const words = button.createSpan({ cls: "doms-check-text" });
    words.createSpan({ cls: "doms-check-name", text: item.label });
    // Already on the day, with a goal. Ticked so it is not looked for, and fixed
    // because the plan is not changed from here.
    const note = planned ? "already in this workout" : hint;
    if (note) words.createSpan({ cls: "doms-check-hint", text: note });
    const box = button.createSpan({ cls: "doms-check-box" });
    button.disabled = planned;

    owner.registerDomEvent(button, "click", () => {
      onToggle(item);
    });
    this.rows.push({ item, button, box });
    owner.register(() => {
      this.rows = this.rows.filter((row) => row.button !== button);
    });
  }

  // --- search ----------------------------------------------------------------

  private renderSearch(root: HTMLElement): void {
    // A label, so that tapping the magnifying glass is tapping the field.
    const wrap = root.createEl("label", { cls: "doms-search" });
    renderIcon(wrap, "search", "doms-search-icon");
    const field = wrap.createEl("input", {
      cls: "doms-input doms-search-field",
      attr: {
        type: "text",
        enterkeyhint: "done",
        autocomplete: "off",
        autocapitalize: "off",
        spellcheck: "false",
        maxlength: String(MAX_ITEM_NAME * 2),
        placeholder: "Search everything",
        "aria-label": "Search everything",
      },
    });
    this.field = field;

    const clear = iconButton(wrap, {
      icon: "remove",
      label: "Clear search",
      cls: "doms-search-clear",
    });
    clear.addClass("is-hidden");
    this.clear = clear;
    this.registerDomEvent(clear, "click", () => {
      this.clearSearch();
      field.focus();
    });

    this.registerDomEvent(field, "input", () => {
      this.search();
    });
    this.registerDomEvent(field, "keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      this.toggleFirst();
    });
    this.registerDomEvent(field, "focus", () => {
      // A phone keyboard takes the bottom half, so what is found has to start
      // near the top. The keyboard is on its way up when this fires.
      if (Platform.isMobile) wrap.scrollIntoView({ block: "start" });
    });
  }

  private toggleFirst(): void {
    const first = searchItems(this.field?.value ?? "").hits.find(
      ({ item }) => !(item.kind === "part" && this.options.picks.isPlanned(item.id)),
    );
    if (first) this.options.onToggle(first.item);
  }

  private search(): void {
    const { results, lists, field } = this;
    if (!results || !lists || !field) return;
    const text = field.value.trim();

    if (this.found) this.removeChild(this.found);
    this.found = null;
    results.empty();
    results.toggleClass("is-hidden", !text);
    lists.toggleClass("is-hidden", Boolean(text));
    this.clear?.toggleClass("is-hidden", !text);
    if (!text) return;

    const found = this.addChild(new Component());
    this.found = found;
    const { hits, close } = searchItems(text);
    const check = checkName(text);

    if (hits.length === 0) {
      const nothing = `Nothing is called “${sentenceCase(tidyName(text) || text)}” yet.`;
      results
        .createDiv({
          cls: "doms-pick-note",
          text: check.ok || check.twin ? nothing : `${nothing} ${check.error}`,
        })
        .setAttribute("role", "status");
      if (check.ok) this.renderCreate(results, found, check.name);
    }

    const offered = (hits.length > 0 ? hits : close).slice(0, MAX_HITS);
    if (offered.length > 0) {
      const section = results.createDiv({ cls: "doms-pick-section" });
      if (hits.length === 0) {
        section.createEl("h4", { cls: "doms-list-heading", text: "Did you mean" });
      }
      this.list(
        section,
        found,
        offered.map(({ item }) => item),
        new Map(offered.map(({ item, hint }) => [item, hint])),
      );
    }

    // Something matched, so wanting a new one is the rarer case: one quiet line
    // that turns into the same two buttons.
    if (hits.length > 0 && check.ok) {
      const { name } = check;
      const more = textButton(results, {
        text: `Not here? Add “${name}”`,
        cls: "doms-link doms-pick-more",
      });
      found.registerDomEvent(more, "click", () => {
        more.detach();
        this.renderCreate(results, found, name).focus();
      });
    }
    this.paint();
  }

  /** The kind you were looking through comes first. Returns that button. */
  private renderCreate(
    parent: HTMLElement,
    owner: Component,
    name: string,
  ): HTMLButtonElement {
    const { kind, onCreate } = this.options;
    const wrap = parent.createDiv({ cls: "doms-pick-create" });
    const make = (what: Kind) => {
      const button = wrap.createEl("button", { cls: "doms-button doms-create" });
      button.type = "button";
      renderIcon(button, "add");
      button.createSpan({ text: `New ${KIND_NAMES[what].one}: ${name}` });
      owner.registerDomEvent(button, "click", () => {
        button.disabled = true;
        void onCreate(what, name);
      });
      return button;
    };
    const first = make(kind);
    make(kind === "part" ? "activity" : "part");
    return first;
  }

  override onunload(): void {
    this.rows = [];
    this.folds = null;
    this.found = null;
    this.field = null;
  }
}
