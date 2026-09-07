import { Component, type App } from "obsidian";
import { today, type CivilDate, type WeekDay } from "../../data/dates";
import type { LiftEntry } from "../../data/lifts";
import type { MuscleGroup, Template } from "../../data/templates";
import { findMainLift, sumSets, templateSetsWithLifts } from "../../data/templates";
import type { LiftSets } from "../../data/types";
import type { WeightUnit } from "../../settings/units";
import { LiftCard } from "./lift-card";
import { SheetHeader } from "./sheet-header";
import { Stepper } from "./stepper";

export interface SessionSheetOptions {
  template: Template;
  /** For the date picker the header opens. */
  app: App;
  weekStart: WeekDay;
  /** Unit new lift weights are recorded in. */
  unit: WeightUnit;
  /**
   * The last time a lift was trained before `date`. Resolved on demand so a
   * backdated sheet compares against the workout that actually preceded it,
   * rather than against one logged later.
   */
  lastLift: (liftId: string, date: CivilDate) => LiftEntry | null;
  onBack: () => void;
  onCommit: (
    sets: Record<MuscleGroup, number>,
    note: string,
    date: CivilDate,
    lifts: LiftSets,
  ) => Promise<void>;
}

/**
 * The session sheet (spec §4.2).
 *
 * Nothing is written to disk until "Log as planned" is pressed. That is what
 * makes cancel and undo trivial, and it means one celebration per gym visit
 * rather than one per rack.
 */
export class SessionSheet extends Component {
  /** What the user has actually counted. Starts at zero for every group. */
  private readonly sets: Record<MuscleGroup, number>;
  /** What the template suggests, shown as a per-group goal. */
  private readonly goals: Record<MuscleGroup, number>;
  private totalEl: HTMLElement | null = null;
  private commitEl: HTMLButtonElement | null = null;
  private noteEl: HTMLTextAreaElement | null = null;
  private header: SheetHeader | null = null;
  /** One card per main lift this template tracks. Empty on every other day. */
  private readonly liftCards = new Map<string, LiftCard>();
  private committing = false;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: SessionSheetOptions,
  ) {
    super();
    this.goals = { ...options.template.sets };
    // Count up during the session rather than editing a pre-filled plan down.
    this.sets = Object.fromEntries(
      Object.keys(this.goals).map((muscle) => [muscle, 0]),
    );
  }

  onload(): void {
    const root = this.parent.createDiv({ cls: "doms-sheet" });
    this.register(() => root.detach());

    this.renderHeader(root);
    this.renderLiftCards(root);

    const list = root.createDiv({ cls: "doms-sheet-list" });
    for (const muscle of Object.keys(this.goals)) {
      this.addChild(
        new Stepper(list, {
          label: muscle,
          value: 0,
          goal: this.goals[muscle],
          onChange: (value) => {
            this.sets[muscle] = value;
            this.paintTotal();
          },
        }),
      );
    }

    this.totalEl = root.createDiv({ cls: "doms-sheet-total" });
    this.paintTotal();

    this.renderNote(root);
    this.renderActions(root);
  }

  private renderHeader(root: HTMLElement): void {
    this.header = new SheetHeader(root, {
      title: this.options.template.name,
      app: this.options.app,
      weekStart: this.options.weekStart,
      onBack: () => this.options.onBack(),
      // A lift card's history line is relative to the sheet's date, so a
      // backdate has to re-resolve it or the line quietly goes stale.
      onDateChange: (date) => {
        for (const [id, card] of this.liftCards) {
          card.setLast(this.options.lastLift(id, date));
        }
      },
    });
    this.addChild(this.header);
  }

  /** One card per main lift this template tracks. A no-op on every other day. */
  private renderLiftCards(root: HTMLElement): void {
    const lifts = this.options.template.lifts;
    if (!lifts || lifts.length === 0) return;

    const wrap = root.createDiv({ cls: "doms-sheet-lifts" });
    const date = this.header?.value ?? today();
    for (const entry of lifts) {
      const lift = findMainLift(entry.id);
      if (!lift) continue; // Templates are trusted data, but never crash a sheet over it.
      const card = new LiftCard(wrap, {
        lift,
        goal: entry.sets,
        last: this.options.lastLift(entry.id, date),
        unit: this.options.unit,
        onChange: () => this.paintTotal(),
      });
      this.liftCards.set(entry.id, card);
      this.addChild(card);
    }
  }

  private renderNote(root: HTMLElement): void {
    const wrapper = root.createDiv({ cls: "doms-sheet-note" });

    const toggle = wrapper.createEl("button", {
      cls: "doms-button doms-button-secondary",
      text: "Add a note about today",
    });
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");

    this.registerDomEvent(toggle, "click", () => {
      if (this.noteEl) {
        this.noteEl.focus();
        return;
      }
      const field = wrapper.createEl("textarea", {
        cls: "doms-sheet-textarea",
        attr: {
          rows: "3",
          placeholder: "Felt strong. Knee twinge on the last set.",
          "aria-label": "Note about today",
        },
      });
      this.noteEl = field;
      toggle.setAttribute("aria-expanded", "true");
      toggle.detach();
      field.focus();
    });
  }

  private renderActions(root: HTMLElement): void {
    const actions = root.createDiv({ cls: "doms-sheet-actions" });

    const commit = actions.createEl("button", {
      cls: "doms-button doms-button-primary",
      text: "Log as planned",
    });
    commit.type = "button";
    this.commitEl = commit;

    this.registerDomEvent(commit, "click", async () => {
      // A double tap on a slow vault would otherwise write two notes.
      if (this.committing) return;
      this.committing = true;
      commit.disabled = true;
      commit.setText("Logging…");

      try {
        await this.options.onCommit(
          this.plannedSets(),
          this.noteEl?.value.trim() ?? "",
          this.header?.value ?? today(),
          this.liftValues(),
        );
      } finally {
        this.committing = false;
      }
    });
  }

  /**
   * What to write, given how much the user actually touched.
   *
   * Three cases, and the middle one is why this is not a one-liner:
   *
   * - **Steppers touched** — log what was counted. Unchanged behaviour.
   * - **Steppers untouched, lift sets logged** — log the accessory *goals*.
   *   The lift's real sets are folded in by the store, so passing the folded
   *   goals here would count them twice.
   * - **Nothing touched at all** — the one-tap fast path, and the case that
   *   needs the fold. "Log as planned" on a bench day has to mean the whole
   *   plan, which is five bench sets plus the accessories. Logging only the
   *   accessories would under-record the day by exactly the lift, and since
   *   the weekly band is derived from the folded count, every bench day
   *   logged this way would read as a chest shortfall — the precise failure
   *   the derived-target design exists to prevent.
   *
   * No weights are invented for that last case. Sets without weights is what
   * every other session in this app records anyway, and the lift chart simply
   * gets no point for a day whose weight was never entered.
   */
  private plannedSets(): Record<MuscleGroup, number> {
    if (sumSets(this.sets) > 0) return { ...this.sets };
    if (this.liftSetCount() > 0) return { ...this.goals };
    return templateSetsWithLifts(this.options.template);
  }

  /** Weight per set for each lift that had anything logged against it. */
  private liftValues(): LiftSets {
    const out: LiftSets = {};
    for (const [id, card] of this.liftCards) {
      const weights = card.value;
      if (weights.length > 0) out[id] = weights;
    }
    return out;
  }

  /** Sets logged on lift cards so far — real sets, so the total has to count them. */
  private liftSetCount(): number {
    let total = 0;
    for (const card of this.liftCards.values()) total += card.value.length;
    return total;
  }

  private paintTotal(): void {
    const total = sumSets(this.sets) + this.liftSetCount();
    // The per-muscle goals a Stepper shows exclude the lift day's main lift on
    // purpose (the card shows its own goal), but the session total has to
    // include it or a completed lift day reads as a shortfall.
    const goal = sumSets(templateSetsWithLifts(this.options.template));

    this.totalEl?.setText(`${total} of ${goal} sets`);
    this.totalEl?.toggleClass("is-met", total >= goal && goal > 0);

    // Untouched, the button logs the plan. Once you have counted anything, it
    // logs what you counted.
    if (this.commitEl && !this.committing) {
      this.commitEl.setText(
        total === 0 ? "Log as planned" : `Log ${total} ${total === 1 ? "set" : "sets"}`,
      );
    }
  }
}
