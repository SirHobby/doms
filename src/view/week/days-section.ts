import { Component } from "obsidian";
import { daySetTotal, MAX_DAY_NAME, readyMadeDays, type CustomDay } from "../../data/custom-days";
import type { DayBook, DayContents } from "../../data/day-book";
import type { SessionDraft } from "../../data/drafts";
import { findTemplate, templateSetsWithLifts, type Template } from "../../data/templates";
import { shortAmount } from "../../data/workout";
import { Fold } from "../../ui/fold";
import { iconButton, renderIcon } from "../../ui/icon";
import { editAddButton, textButton } from "../../ui/text-button";
import { ProgressCard } from "./progress-card";
import type { Notify } from "./sheet-pages";
import { OpenCard } from "./slot-card";

export interface DaysSectionOptions {
  book: DayBook;
  /** Saved days and built-in ones, as something that can be logged. */
  templates: readonly Template[];
  editing: boolean;
  onEditing: (editing: boolean) => void;
  draftFor: (id: string) => SessionDraft | null;
  onStart: (id: string) => void;
  onDiscard: (draft: SessionDraft) => void;
  /** Null for a new one. */
  onChange: (day: CustomDay | null) => void;
  notify: Notify;
}

/**
 * Your days, on the custom routine.
 *
 * Two modes, so that neither gets in the way of the other. Normally each day is
 * one card and tapping it starts it. Behind "Edit | Add" the same days show what
 * can be done to them, and tapping one starts nothing.
 *
 * Until there is a day of your own, the ready-made ones are here instead, and
 * work exactly like saved ones.
 */
export class DaysSection extends Component {
  private root: HTMLElement | null = null;
  /** Owns everything drawn, which is replaced after every change. */
  private drawn: Component | null = null;
  private editing: boolean;
  private renaming: string | null = null;
  private readyOpen = false;
  /** Controls by what they do, so focus can go back to the one just used. */
  private readonly controls = new Map<string, HTMLElement>();

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: DaysSectionOptions,
  ) {
    super();
    this.editing = options.editing && options.book.days.length > 0;
  }

  /** A name is being typed, so this is not the moment to redraw the page. */
  get isBusy(): boolean {
    return this.renaming !== null;
  }

  override onload(): void {
    this.root = this.parent.createDiv({ cls: "doms-days" });
    this.register(() => {
      this.root?.detach();
      this.root = null;
    });
    this.draw();
  }

  private draw(focus?: string): void {
    const { root } = this;
    if (!root) return;
    if (this.drawn) this.removeChild(this.drawn);
    const owner = this.addChild(new Component());
    this.drawn = owner;
    this.controls.clear();
    root.empty();

    const { days } = this.options.book;
    if (days.length === 0) this.setEditing(false);
    this.renderHeading(root, owner, days.length === 0);
    if (this.editing) this.renderEditing(root, owner, days);
    else if (days.length > 0) this.renderDays(root, owner, days);
    else this.renderReadyMade(root, owner);

    if (focus) {
      (this.controls.get(focus) ?? this.controls.get("heading"))?.focus({
        preventScroll: true,
      });
    }
  }

  private setEditing(editing: boolean): void {
    if (this.editing === editing) return;
    this.editing = editing;
    this.options.onEditing(editing);
  }

  private renderHeading(root: HTMLElement, owner: Component, empty: boolean): void {
    const row = root.createDiv({ cls: "doms-days-top" });
    row.createEl("h3", {
      cls: "doms-list-heading",
      text: empty ? "Ready-made days" : "Your days",
    });

    if (this.editing) {
      const done = textButton(row, {
        text: "Done",
        cls: "doms-link",
        label: "Done editing days",
      });
      this.controls.set("heading", done);
      owner.registerDomEvent(done, "click", () => {
        this.renaming = null;
        this.setEditing(false);
        this.draw("heading");
      });
      return;
    }

    const edit = editAddButton(row, { empty, things: "days", thing: "a day" });
    this.controls.set("heading", edit);
    owner.registerDomEvent(edit, "click", () => {
      if (empty) {
        this.options.onChange(null);
        return;
      }
      this.setEditing(true);
      this.draw("new");
    });
  }

  // --- to train ------------------------------------------------------------------

  private renderDays(root: HTMLElement, owner: Component, days: readonly CustomDay[]): void {
    const { draftFor, onStart, onDiscard, templates } = this.options;
    for (const day of days) {
      const start = () => {
        onStart(day.id);
      };
      const draft = draftFor(day.id);
      owner.addChild(
        draft
          ? new ProgressCard(root, { name: day.name, draft, onContinue: start, onDiscard })
          : new OpenCard(root, {
              name: day.name,
              template: findTemplate(day.id, templates),
              onOpen: start,
            }),
      );
    }
  }

  private renderReadyMade(root: HTMLElement, owner: Component): void {
    const { draftFor, onStart, onDiscard, templates } = this.options;
    for (const template of readyMadeDays(templates)) {
      const start = () => {
        onStart(template.id);
      };
      const draft = draftFor(template.id);
      owner.addChild(
        draft
          ? new ProgressCard(root, { name: template.name, draft, onContinue: start, onDiscard })
          : new OpenCard(root, { name: template.name, template, onOpen: start }),
      );
    }
  }

  // --- to edit -------------------------------------------------------------------

  private renderEditing(root: HTMLElement, owner: Component, days: readonly CustomDay[]): void {
    const add = root.createEl("button", { cls: "doms-button doms-create" });
    add.type = "button";
    renderIcon(add, "add");
    add.createSpan({ text: "New day" });
    this.controls.set("new", add);
    owner.registerDomEvent(add, "click", () => {
      this.options.onChange(null);
    });

    days.forEach((day, index) => {
      this.renderDay(root, owner, day, { first: index === 0, last: index === days.length - 1 });
    });

    owner.addChild(
      new Fold(root, {
        label: "Ready-made days",
        open: this.readyOpen,
        fill: (body, inside) => {
          for (const template of readyMadeDays(this.options.templates)) {
            this.renderCopy(body, inside, template);
          }
        },
        onToggle: (open) => {
          this.readyOpen = open;
        },
      }),
    );
  }

  private renderDay(
    root: HTMLElement,
    owner: Component,
    day: CustomDay,
    place: { first: boolean; last: boolean },
  ): void {
    const card = root.createDiv({ cls: "doms-day-edit" });
    if (this.renaming === day.id) {
      this.renderRename(card, owner, day);
      return;
    }

    const { book, onChange } = this.options;
    const top = card.createDiv({ cls: "doms-day-edit-top" });
    top.createSpan({ cls: "doms-slot-name", text: day.name });
    const amount = shortAmount(daySetTotal(day), day.activities);
    if (amount) top.createSpan({ cls: "doms-slot-meta", text: amount });

    for (const [icon, by, off] of [
      ["up", -1, place.first],
      ["down", 1, place.last],
    ] as const) {
      const button = iconButton(top, {
        icon,
        label: `Move ${day.name} ${icon}`,
        cls: "doms-day-move",
      });
      button.disabled = off;
      this.controls.set(`${icon} ${day.id}`, button);
      owner.registerDomEvent(button, "click", () => {
        this.run(() => book.move(day.id, by), `${icon} ${day.id}`, `up ${day.id}`, `down ${day.id}`);
      });
    }

    const actions = card.createDiv({ cls: "doms-day-edit-actions" });
    const action = (text: string, onClick: () => void) => {
      const button = textButton(actions, {
        text,
        cls: "doms-link",
        label: `${text} ${day.name}`,
      });
      this.controls.set(`${text} ${day.id}`, button);
      owner.registerDomEvent(button, "click", onClick);
    };
    action("Change", () => {
      onChange(day);
    });
    action("Rename", () => {
      this.renaming = day.id;
      this.draw("rename");
    });
    action("Duplicate", () => {
      this.run(() => book.duplicate(day), `Duplicate ${day.id}`);
    });
    action("Delete", () => {
      void this.remove(day);
    });
  }

  private renderRename(card: HTMLElement, owner: Component, day: CustomDay): void {
    const field = card.createEl("input", {
      cls: "doms-input",
      attr: {
        type: "text",
        autocomplete: "off",
        enterkeyhint: "done",
        maxlength: String(MAX_DAY_NAME),
        "aria-label": `New name for ${day.name}`,
      },
    });
    field.value = day.name;
    this.controls.set("rename", field);

    const actions = card.createDiv({ cls: "doms-pair" });
    const save = textButton(actions, { text: "Save", cls: "doms-button doms-button-primary" });
    const cancel = textButton(actions, { text: "Cancel", cls: "doms-button doms-button-secondary" });

    const stop = () => {
      this.renaming = null;
      this.draw(`Rename ${day.id}`);
    };
    const commit = () => {
      const name = field.value.trim();
      // An empty name is a change of mind, not a day without one.
      if (!name || name === day.name) {
        stop();
        return;
      }
      this.renaming = null;
      this.run(() => this.options.book.rename(day, name), `Rename ${day.id}`);
    };
    owner.registerDomEvent(save, "click", commit);
    owner.registerDomEvent(cancel, "click", stop);
    owner.registerDomEvent(field, "keydown", (event) => {
      if (event.key === "Enter") commit();
      else if (event.key === "Escape") stop();
      else return;
      event.preventDefault();
    });
  }

  private renderCopy(body: HTMLElement, owner: Component, template: Template): void {
    const sets = templateSetsWithLifts(template);
    const row = body.createDiv({ cls: "doms-ready-row" });
    row.createSpan({ cls: "doms-slot-name", text: template.name });
    row.createSpan({
      cls: "doms-slot-meta",
      text: shortAmount(daySetTotal({ sets })),
    });
    const add = textButton(row, {
      text: "Add",
      cls: "doms-link",
      label: `Add ${template.name} to your days`,
    });
    this.controls.set(`copy ${template.id}`, add);
    owner.registerDomEvent(add, "click", () => {
      void this.copy({ name: template.name, sets }, `copy ${template.id}`);
    });
  }

  // --- doing it ----------------------------------------------------------------------

  private async copy(contents: DayContents, focus: string): Promise<void> {
    const { book, notify } = this.options;
    const day = await book.add(contents);
    this.draw(focus);
    notify(`Added ${day.name}`, async () => {
      await book.remove(day);
      this.draw(focus);
    });
  }

  private async remove(day: CustomDay): Promise<void> {
    const { book, notify } = this.options;
    const undo = await book.remove(day);
    this.draw("new");
    notify(`Deleted ${day.name}. Logged workouts stay.`, async () => {
      await undo();
      // Deleting the last one left edit mode. Undo puts that back as well.
      this.setEditing(true);
      this.draw(`Delete ${day.id}`);
    });
  }

  /**
   * Makes the change, redraws, and puts focus back where it was. At the top of
   * the list "up" is switched off, so focus goes to the first that is not.
   */
  private run(change: () => Promise<unknown>, ...focus: string[]): void {
    void change().then(() => {
      this.draw();
      const targets = focus.flatMap((key) => this.controls.get(key) ?? []);
      const target = targets.find((el) => !("disabled" in el && el.disabled));
      target?.focus({ preventScroll: true });
    });
  }

  override onunload(): void {
    this.controls.clear();
    this.drawn = null;
  }
}
