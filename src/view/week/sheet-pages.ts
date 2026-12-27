import { Component } from "obsidian";
import type { Item, Kind } from "../../data/catalogue";
import type { OwnBook } from "../../data/own-book";
import { nth } from "../../data/nth";
import type { SessionRecord } from "../../data/types";
import { describeWorkout, recentItems, startAmount, type Picks } from "../../data/workout";
import { renderIcon } from "../../ui/icon";
import { textButton } from "../../ui/text-button";
import { OwnPage } from "./own-page";
import { KIND_NAMES, PickList } from "./pick-list";
import type { SheetHeader } from "./sheet-header";

/** Shows a line with an Undo button. One at a time, the newest wins. */
export type Notify = (message: string, onUndo: () => void | Promise<void>) => void;

/** What every sheet that picks things needs from outside itself. */
export interface PickServices {
  book: OwnBook;
  /** Every session, oldest first: where recents and last time's numbers are read. */
  history: readonly SessionRecord[];
  notify: Notify;
  /** The view's outermost element, which the pinned button is laid out against. */
  viewEl: HTMLElement;
}

export interface SheetPagesOptions extends PickServices {
  /** The whole sheet, and the place in it above the counting page. */
  root: HTMLElement;
  host: HTMLElement;
  header: SheetHeader;
  /** The counting page. Hidden while picking, never rebuilt, so nothing on it is lost. */
  count: HTMLElement;
  picks: Picks;
  /** The pages the sheet opens on, the last one on top. Back goes through the rest. */
  start: readonly StartPage[];
  /** Title of the counting page, and of the first question. */
  countTitle: string;
  whatTitle: string;
  /** Says "Step 1 of 3". Only where picking is the first thing you do. */
  guided: boolean;
  cardio: boolean;
  /** Something was picked, removed or renamed. The place to save and redraw. */
  onPicked: () => void;
  /** The counting page is about to be seen. */
  onCounting: () => void;
  onLeave: () => void;
}

export type StartPage = "what" | "activity" | "count";

type Page =
  | { name: "what" }
  | { name: "count" }
  | { name: "pick"; kind: Kind; list: PickList }
  | { name: "own"; kind: Kind; page: OwnPage };

/**
 * The steps of a sheet: what kind, which ones, how much.
 *
 * A stack. Back takes the top page off and never touches what was picked, so
 * there is no step you can leave that loses something. Pages underneath stay
 * mounted but hidden, which is how a list comes back open where you left it.
 */
export class SheetPages extends Component {
  private readonly stack: Page[] = [];
  private pickEl: HTMLElement | null = null;
  private whatEl: HTMLElement | null = null;
  private stepEl: HTMLElement | null = null;
  private bar: { root: HTMLElement; summary: HTMLElement; next: HTMLButtonElement } | null = null;
  private readonly choices = new Map<Kind, HTMLElement>();

  constructor(private readonly options: SheetPagesOptions) {
    super();
  }

  override onload(): void {
    const { root, host, viewEl, start } = this.options;
    viewEl.addClass("has-sheet");
    this.register(() => {
      viewEl.removeClass("has-sheet");
    });

    this.stepEl = host.createDiv({ cls: "doms-step" });
    const pickEl = host.createDiv({ cls: "doms-pick-pages" });
    this.pickEl = pickEl;
    this.renderWhat(pickEl);
    this.renderBar(host);
    this.registerDomEvent(root, "keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      // One thing at a time: out of the search, and only then out of the page.
      if (this.top?.name === "pick" && this.top.list.clearSearch()) return;
      this.back();
    });

    for (const name of start) {
      if (name === "activity") this.openList(name);
      else this.stack.push({ name });
    }
    this.show();
  }

  /** Back to picking, from the "+" on the counting page. */
  addMore(): void {
    this.stack.push({ name: "what" });
    this.show();
  }

  back(): void {
    if (this.stack.length < 2) {
      this.options.onLeave();
      return;
    }
    if (this.top?.name === "own") {
      this.closeOwn();
      return;
    }
    this.pop();
    this.show();
  }

  /** Takes something off, with a way back. Shared by the checklist and the cards. */
  remove(kind: Kind, id: string, label: string): void {
    const { picks, notify } = this.options;
    const undo = picks.remove(kind, id);
    this.changed();
    notify(`Removed ${label}`, () => {
      undo();
      this.changed();
      // The Undo button is gone, and focus with it.
      this.options.header.focusTitle();
    });
  }

  private get top(): Page | undefined {
    return nth(this.stack, this.stack.length - 1);
  }

  private changed(): void {
    for (const page of this.stack) if (page.name === "pick") page.list.paint();
    this.paint();
    this.options.onPicked();
  }

  // --- moving between pages ----------------------------------------------------

  private pop(): void {
    const page = this.stack.pop();
    if (page?.name === "pick") this.removeChild(page.list);
    if (page?.name === "own") this.removeChild(page.page);
  }

  /** On to counting. If that is where picking started from, back to it. */
  private next(): void {
    const at = this.stack.findIndex((page) => page.name === "count");
    if (at === -1) this.stack.push({ name: "count" });
    else while (this.stack.length > at + 1) this.pop();
    this.show();
  }

  private openList(kind: Kind): void {
    const { pickEl } = this;
    if (!pickEl) return;
    const { picks, history, cardio } = this.options;
    const list = new PickList(pickEl, {
      kind,
      picks,
      cardio,
      recent: recentItems(history, kind),
      onToggle: (item) => {
        this.toggle(item);
      },
      onCreate: (what, name) => this.create(what, name),
      onOwn: () => {
        this.openOwn(kind);
      },
    });
    this.stack.push({ name: "pick", kind, list });
    this.addChild(list);
  }

  private openOwn(kind: Kind): void {
    const { pickEl } = this;
    if (!pickEl) return;
    const { book, notify, picks } = this.options;
    const page = new OwnPage(pickEl, {
      kind,
      book,
      notify,
      onRenamed: (from, to) => {
        picks.rename(kind, from.id, to.id);
        this.changed();
      },
    });
    this.stack.push({ name: "own", kind, page });
    this.addChild(page);
    this.show();
  }

  /** "Done" also means the name still sitting in the field. */
  private async finishOwn(page: OwnPage): Promise<void> {
    if (await page.addTyped()) this.closeOwn();
  }

  /** Back to the list, with your own still open and anything new ready to pick. */
  private closeOwn(): void {
    this.pop();
    this.show();
    const top = this.top;
    if (top?.name !== "pick") return;
    top.list.refreshOwn(true);
    top.list.focusOwn();
  }

  private show(): void {
    const { header, count, guided, countTitle, whatTitle, onCounting } = this.options;
    const top = this.top;
    if (!top) return;

    count.toggleClass("is-hidden", top.name !== "count");
    this.options.host.toggleClass("is-picking", top.name !== "count");
    this.pickEl?.toggleClass("is-hidden", top.name === "count");
    this.whatEl?.toggleClass("is-hidden", top.name !== "what");
    for (const page of this.stack) if (page.name === "pick") page.list.show(page === top);

    const many = "kind" in top ? KIND_NAMES[top.kind].many : "";
    const titles: Record<Page["name"], string> = {
      what: whatTitle,
      pick: many === KIND_NAMES.part.many ? "Which body parts?" : "Which activity?",
      own: `Your ${many}`,
      count: countTitle,
    };
    header.setStep(titles[top.name], this.stack.length === 1);

    // Coming back to an unfinished workout lands on the last page with nothing
    // before it, and "Step 3 of 3" would promise two steps that are not there.
    const step = { what: 1, pick: 2, count: 3, own: 0 }[top.name];
    const numbered = guided && step > 0 && nth(this.stack, 0)?.name === "what";
    this.stepEl?.setText(numbered ? `Step ${step} of 3` : "");
    this.stepEl?.toggleClass("is-hidden", !numbered);

    if (top.name === "count") onCounting();
    this.paint();
    // A new page starts at its top, with focus on its title: whatever was tapped
    // to get here has gone, and focus would go with it.
    this.options.viewEl.querySelector(".doms-content")?.scrollTo({ top: 0 });
    header.focusTitle();
  }

  // --- picking ------------------------------------------------------------------

  private toggle(item: Item): void {
    const { picks, history } = this.options;
    if (picks.has(item.kind, item.id)) {
      this.remove(item.kind, item.id, item.label);
      return;
    }
    picks.set(item.kind, item.id, startAmount(history, item.kind, item.id));
    this.changed();
  }

  /** From the search: new to the list, and part of this workout straight away. */
  private async create(kind: Kind, name: string): Promise<void> {
    const { book, picks } = this.options;
    const result = await book.add(kind, name);
    if ("error" in result) return;
    picks.set(kind, result.item.id, startAmount([], kind, result.item.id));

    const top = this.top;
    if (top?.name === "pick") {
      top.list.clearSearch();
      if (top.kind === kind) {
        top.list.refreshOwn(true);
        top.list.focusOwn();
      } else {
        this.options.header.focusTitle();
      }
    }
    this.changed();
  }

  // --- the first question, and the button at the bottom ---------------------------

  /** Two big choices and nothing else. What to pick is the next question. */
  private renderWhat(parent: HTMLElement): void {
    const what = parent.createDiv({ cls: "doms-kinds" });
    this.whatEl = what;
    for (const [kind, title, hint] of [
      ["part", "Body parts", "Counted in sets"],
      ["activity", "Activities", "Timed, if you like"],
    ] as const) {
      const button = what.createEl("button", { cls: "doms-kind" });
      button.type = "button";
      const words = button.createSpan({ cls: "doms-check-text" });
      words.createSpan({ cls: "doms-kind-title", text: title });
      const hintEl = words.createSpan({ cls: "doms-check-hint", text: hint });
      hintEl.dataset.hint = hint;
      this.choices.set(kind, hintEl);
      renderIcon(button, "expand");
      this.registerDomEvent(button, "click", () => {
        this.openList(kind);
        this.show();
      });
    }
  }

  private renderBar(host: HTMLElement): void {
    const bar = host.createDiv({ cls: "doms-bar" });
    const summary = bar.createDiv({ cls: "doms-bar-summary" });
    summary.setAttribute("role", "status");
    const next = textButton(bar, {
      text: "Next",
      cls: "doms-button doms-button-primary",
    });
    this.registerDomEvent(next, "click", () => {
      const { top } = this;
      if (top?.name === "own") void this.finishOwn(top.page);
      else this.next();
    });
    this.bar = { root: bar, summary, next };
  }

  private paint(): void {
    const { picks } = this.options;
    const { bar } = this;
    const name = this.top?.name;
    for (const [kind, hintEl] of this.choices) {
      const picked = picks.picked(kind);
      hintEl.setText(picked > 0 ? `${picked} picked` : (hintEl.dataset.hint ?? ""));
      hintEl.toggleClass("is-picked", picked > 0);
    }
    if (!bar) return;

    // The first question stays bare until there is something to go on with.
    const idle = name === "count" || (name === "what" && picks.isEmpty);
    bar.root.toggleClass("is-hidden", idle);
    const own = name === "own";
    bar.next.setText(own ? "Done" : "Next");
    bar.next.disabled = !own && picks.isEmpty && !this.returning;
    bar.summary.setText(own ? "" : this.summary());
  }

  /** Picking on top of a workout that is already there: Next can go back to it. */
  private get returning(): boolean {
    return this.stack.some((page) => page.name === "count");
  }

  private summary(): string {
    const { picks } = this.options;
    if (picks.isEmpty) return "Nothing picked";
    const parts = Object.fromEntries(picks.extras.map((id) => [id, 1]));
    return describeWorkout(parts, picks.names());
  }

  override onunload(): void {
    this.stack.length = 0;
    this.bar = null;
    this.pickEl = null;
    this.whatEl = null;
    this.stepEl = null;
  }
}
