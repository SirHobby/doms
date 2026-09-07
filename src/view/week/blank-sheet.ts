import { Component, type App } from "obsidian";
import { today, type CivilDate, type WeekDay } from "../../data/dates";
import type { MuscleGroup, Template } from "../../data/templates";
import { DurationPicker } from "./duration-picker";
import { MusclePicker } from "./muscle-picker";
import { SheetHeader } from "./sheet-header";
import { Stepper } from "./stepper";

/**
 * The sheet for a session the plan schedules but does not prescribe — a light
 * day on the powerlifting split.
 *
 * A blank slate on purpose. It fills its required slot like any other session,
 * which is what separates it from "a different workout", but nothing is
 * pre-filled: it carries the template's prompt, activity chips, a duration, and
 * an optional "add a body part" picker for anyone whose light day involved real
 * work.
 */
export interface BlankSheetOptions {
  /** Carries `blankPrompt` and its `activities` suggestions. */
  template: Template;
  /** Groups offered by the "add a body part" picker. */
  muscles: readonly MuscleGroup[];
  /** For the date picker the header opens. */
  app: App;
  weekStart: WeekDay;
  onBack: () => void;
  onCommit: (
    sets: Record<MuscleGroup, number>,
    activity: string,
    note: string,
    date: CivilDate,
    minutes: number | null,
  ) => Promise<void>;
}

export class BlankSheet extends Component {
  private selected = "";
  private customEl: HTMLInputElement | null = null;
  private noteEl: HTMLTextAreaElement | null = null;
  private header: SheetHeader | null = null;
  private duration: DurationPicker | null = null;
  private chips = new Map<string, HTMLButtonElement>();
  /** Only the groups the user actually added, and only while they hold one. */
  private readonly sets: Record<MuscleGroup, number> = {};
  private committing = false;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: BlankSheetOptions,
  ) {
    super();
  }

  onload(): void {
    const root = this.parent.createDiv({ cls: "doms-sheet" });
    this.register(() => root.detach());

    this.renderHeader(root);
    this.renderPrompt(root);
    // Body parts first. Sets are what this app counts, so the thing that might
    // actually be real work leads; mobility and easy conditioning follow as
    // the softer options rather than crowding it out.
    this.renderMusclePicker(root);
    this.renderChips(root);
    this.renderCustom(root);
    this.renderDuration(root);
    this.renderNote(root);
    this.renderActions(root);
    this.paint();
  }

  private renderHeader(root: HTMLElement): void {
    this.header = new SheetHeader(root, {
      title: this.options.template.name,
      app: this.options.app,
      weekStart: this.options.weekStart,
      onBack: () => this.options.onBack(),
    });
    this.addChild(this.header);
  }

  private renderPrompt(root: HTMLElement): void {
    if (!this.options.template.blankPrompt) return;
    root.createDiv({
      cls: "doms-blank-prompt",
      text: this.options.template.blankPrompt,
    });
  }

  private renderChips(root: HTMLElement): void {
    const group = root.createDiv({ cls: "doms-chips" });
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Activity");

    for (const activity of this.options.template.activities ?? []) {
      const chip = group.createEl("button", {
        cls: "doms-chip",
        text: activity,
      });
      chip.type = "button";
      chip.setAttribute("aria-pressed", "false");

      this.registerDomEvent(chip, "click", () => {
        this.selected = this.selected === activity ? "" : activity;
        if (this.customEl) this.customEl.value = "";
        this.paint();
      });

      this.chips.set(activity, chip);
    }
  }

  private renderCustom(root: HTMLElement): void {
    const field = root.createEl("input", {
      cls: "doms-input",
      attr: {
        type: "text",
        placeholder: "Or type something else",
        "aria-label": "Other activity",
      },
    });
    this.customEl = field;

    this.registerDomEvent(field, "input", () => {
      // Typing wins over a chip; they are two ways to fill one value.
      if (field.value.trim()) this.selected = "";
      this.paint();
    });
  }

  private renderDuration(root: HTMLElement): void {
    this.duration = new DurationPicker(root, {});
    this.addChild(this.duration);
  }

  private renderMusclePicker(root: HTMLElement): void {
    const list = root.createDiv({ cls: "doms-sheet-list" });

    this.addChild(
      new MusclePicker(root, {
        available: this.options.muscles,
        onPick: (muscle) => {
          this.sets[muscle] = 0;
          this.addChild(
            new Stepper(list, {
              label: muscle,
              value: 0,
              // A light day prescribes nothing, so there is no goal to hit.
              onChange: (value) => {
                this.sets[muscle] = value;
              },
            }),
          );
        },
      }),
    );
  }

  private renderNote(root: HTMLElement): void {
    this.noteEl = root.createEl("textarea", {
      cls: "doms-sheet-textarea",
      attr: {
        rows: "3",
        placeholder: "Add a note about today",
        "aria-label": "Note about today",
      },
    });
  }

  private renderActions(root: HTMLElement): void {
    const actions = root.createDiv({ cls: "doms-sheet-actions" });

    const commit = actions.createEl("button", {
      cls: "doms-button doms-button-primary",
      text: "Log it",
    });
    commit.type = "button";

    this.registerDomEvent(commit, "click", async () => {
      // A light day fills its slot just by showing up, so there is nothing to
      // guard here beyond the usual double-tap protection.
      if (this.committing) return;

      this.committing = true;
      commit.disabled = true;
      commit.setText("Logging…");

      try {
        await this.options.onCommit(
          this.loggedSets(),
          this.value(),
          this.noteEl?.value.trim() ?? "",
          this.header?.value ?? today(),
          this.duration?.value ?? null,
        );
      } finally {
        this.committing = false;
      }
    });
  }

  /** Only groups actually stepped above zero — an added-then-untouched pick logs nothing. */
  private loggedSets(): Record<MuscleGroup, number> {
    const out: Record<MuscleGroup, number> = {};
    for (const [muscle, value] of Object.entries(this.sets)) {
      if (value > 0) out[muscle] = value;
    }
    return out;
  }

  private value(): string {
    return (this.customEl?.value.trim() || this.selected).trim();
  }

  private paint(): void {
    for (const [activity, chip] of this.chips) {
      const active = activity === this.selected;
      chip.toggleClass("is-selected", active);
      chip.setAttribute("aria-pressed", String(active));
    }
    // Unlike ActivitySheet, the button starts enabled: turning up to a light
    // day fills its slot even with nothing to say about it.
  }
}
