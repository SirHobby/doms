import { Component } from "obsidian";
import { describeLastLift, prefillWeight, type LiftEntry } from "../../data/lifts";
import type { MainLift } from "../../data/templates";
import { formatWeight, WEIGHT_STEP, type WeightUnit } from "../../settings/units";

/**
 * One main lift on a logging sheet: squat, bench or deadlift.
 *
 * Shaped like a Stepper on purpose — a row with minus, a count and plus — so
 * the lift days feel like every other day. The difference is that each set
 * carries the weight on the bar, and the card shows what was lifted last time
 * so the number does not have to be remembered.
 *
 * Weight only, never reps: sets are the unit this whole app counts.
 */
export interface LiftCardOptions {
  lift: MainLift;
  /** Sets the template suggests, shown as a goal. */
  goal: number;
  /**
   * The workout that preceded the sheet's date, or null when there is none.
   * Re-supplied by the sheet when the user backdates, so the line always
   * describes the session that actually came before this one.
   */
  last: LiftEntry | null;
  unit: WeightUnit;
  /** Sets already logged on this sheet, restored from an in-progress draft. */
  initial?: readonly number[];
  /** Fires on every add, remove or weight edit, with one weight per set. */
  onChange: (weights: number[]) => void;
}

export class LiftCard extends Component {
  /**
   * Sets actually logged this session, in the order they were done. Empty on a
   * fresh sheet, or whatever a resumed draft had already counted.
   *
   * Seeding it with the prefill instead would be a lie the whole sheet then
   * repeats: the card would open reading one set done, the session total would
   * open at "1 of 15", and the "Log as planned" one-tap path (principle 3 of
   * the spec) would never be reachable on a lift day.
   */
  private readonly sets: number[];
  /**
   * The weight in the box when no logged set is selected: what the next added
   * set will use. This is where the prefill lives.
   */
  private draft: number | null;
  /** Index of the logged set being corrected, or null while editing `draft`. */
  private active: number | null = null;
  private last: LiftEntry | null;

  private rootEl: HTMLElement | null = null;
  private goalEl: HTMLElement | null = null;
  private lastEl: HTMLElement | null = null;
  private setsEl: HTMLElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private weightMinusEl: HTMLButtonElement | null = null;
  private removeEl: HTMLButtonElement | null = null;
  private addEl: HTMLButtonElement | null = null;
  private countEl: HTMLElement | null = null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: LiftCardOptions,
  ) {
    super();
    this.last = options.last;
    this.sets = [...(options.initial ?? [])];
    // Ramp from the same place as last time: the first set is the one number
    // worth guessing, because lifters warm up from roughly the same spot most
    // weeks. It sits in the box, not in the log, until it is added.
    //
    // Coming back to a session already under way, the better guess is the set
    // just done, exactly as if the user had never left the sheet.
    this.draft =
      this.sets.length > 0
        ? this.sets[this.sets.length - 1]
        : prefillWeight(options.last, options.unit);
  }

  /** One weight per set, in the order they were done. */
  get value(): number[] {
    return [...this.sets];
  }

  /** The weight the controls are pointed at: a selected set, or the next one. */
  private currentWeight(): number | null {
    return this.active != null ? (this.sets[this.active] ?? null) : this.draft;
  }

  private setCurrentWeight(weight: number | null): void {
    if (this.active != null && weight != null) this.sets[this.active] = weight;
    else if (this.active == null) this.draft = weight;
  }

  /**
   * Called when the sheet's date changes and the history line goes stale.
   * Only the line changes here — re-running the prefill would overwrite a
   * weight the user may already be relying on, which is exactly the
   * "discard sets" this must not do.
   */
  setLast(last: LiftEntry | null): void {
    this.last = last;
    this.paintLast();
  }

  onload(): void {
    const { lift, unit } = this.options;
    const root = this.parent.createDiv({ cls: "doms-lift" });
    this.register(() => root.detach());
    this.rootEl = root;

    const labelId = `doms-lift-${lift.id}`;

    const head = root.createDiv({ cls: "doms-lift-head" });
    head.createSpan({ cls: "doms-lift-name", text: lift.name, attr: { id: labelId } });
    this.goalEl = head.createSpan({ cls: "doms-lift-goal" });

    this.lastEl = root.createDiv({ cls: "doms-lift-last" });

    this.setsEl = root.createDiv({ cls: "doms-lift-sets" });
    this.setsEl.setAttribute("role", "group");
    this.setsEl.setAttribute("aria-label", `${lift.name} sets logged this session`);

    const weightRow = root.createDiv({ cls: "doms-lift-weight" });

    this.weightMinusEl = weightRow.createEl("button", {
      cls: "doms-lift-weight-button",
      text: "−",
    });
    this.weightMinusEl.type = "button";
    this.weightMinusEl.setAttribute(
      "aria-label",
      `${WEIGHT_STEP[unit]} ${unit} less on ${lift.name}`,
    );
    this.registerDomEvent(this.weightMinusEl, "click", () =>
      this.nudgeWeight(-WEIGHT_STEP[unit]),
    );

    this.inputEl = weightRow.createEl("input", {
      cls: "doms-lift-weight-input",
      attr: {
        type: "text",
        inputmode: "decimal",
        placeholder: "Weight",
        "aria-label": `Weight for ${lift.name}, in ${unit}`,
      },
    });
    this.registerDomEvent(this.inputEl, "input", () =>
      this.onWeightInput(this.inputEl?.value ?? ""),
    );

    weightRow.createSpan({ cls: "doms-lift-weight-unit", text: unit });

    const weightPlus = weightRow.createEl("button", {
      cls: "doms-lift-weight-button",
      text: "+",
    });
    weightPlus.type = "button";
    weightPlus.setAttribute("aria-label", `${WEIGHT_STEP[unit]} ${unit} more on ${lift.name}`);
    this.registerDomEvent(weightPlus, "click", () => this.nudgeWeight(WEIGHT_STEP[unit]));

    const controls = root.createDiv({ cls: "doms-lift-controls" });

    this.removeEl = controls.createEl("button", {
      cls: "doms-lift-set-button",
      text: "−",
    });
    this.removeEl.type = "button";
    this.removeEl.setAttribute("aria-label", `Remove the last set of ${lift.name}`);
    this.registerDomEvent(this.removeEl, "click", () => this.removeSet());

    this.countEl = controls.createSpan({ cls: "doms-lift-set-count" });
    this.countEl.setAttribute("role", "status");
    this.countEl.setAttribute("aria-labelledby", labelId);

    this.addEl = controls.createEl("button", {
      cls: "doms-lift-set-button",
      text: "+",
    });
    this.addEl.type = "button";
    this.addEl.setAttribute("aria-label", `Add a set of ${lift.name}`);
    this.registerDomEvent(this.addEl, "click", () => this.addSet());

    this.syncInput();
    this.render();
  }

  private nudgeWeight(delta: number): void {
    const current = this.currentWeight() ?? 0;
    // Floors at one step rather than zero: a bar weight of nothing is
    // meaningless, and the step is the smallest plate pair anyone loads.
    this.setCurrentWeight(Math.max(WEIGHT_STEP[this.options.unit], current + delta));
    this.syncInput();
    this.render();
    this.emit();
  }

  private onWeightInput(raw: string): void {
    const trimmed = raw.trim();
    const parsed = Number(trimmed);
    const weight =
      trimmed !== "" && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    // Clearing the box while a logged set is selected would have to delete
    // that set, which the remove button already does more clearly — so an
    // empty value only ever blanks the draft.
    if (weight != null || this.active == null) this.setCurrentWeight(weight);
    // The field keeps whatever the user is typing — re-writing it here would
    // fight the caret mid-keystroke (a trailing "." would vanish).
    this.render();
    this.emit();
  }

  /** Tapping a logged chip again deselects it, returning the box to the draft. */
  private setActive(index: number | null): void {
    this.active = this.active === index ? null : index;
    this.syncInput();
    this.render();
  }

  private addSet(): void {
    const weight = this.currentWeight();
    if (weight == null) return; // mirrored by the disabled state below

    this.sets.push(weight);
    // The next set repeats this one, so four taps log four sets at the same
    // weight and you only touch the weight control on the set that changes.
    this.draft = weight;
    this.active = null;

    this.syncInput();
    this.render();
    this.emit();
  }

  private removeSet(): void {
    if (this.sets.length === 0) return;
    this.sets.pop();
    // Keep the box on the weight just removed, so an accidental tap costs one
    // more tap to undo rather than retyping the number.
    if (this.active != null && this.active >= this.sets.length) this.active = null;
    this.syncInput();
    this.render();
    this.emit();
  }

  private emit(): void {
    this.options.onChange(this.value);
  }

  /** Pushes the current weight into the field. Only on discrete jumps. */
  private syncInput(): void {
    if (!this.inputEl) return;
    const weight = this.currentWeight();
    this.inputEl.value = weight != null ? String(weight) : "";
  }

  private paintLast(): void {
    if (!this.lastEl) return;
    const description = describeLastLift(this.last);
    this.lastEl.setText(description ?? "First time logging this one.");
    this.lastEl.toggleClass("is-empty", description === null);
  }

  private render(): void {
    this.paintLast();
    this.paintChips();
    this.paintControls();
  }

  private paintChips(): void {
    const { setsEl } = this;
    if (!setsEl) return;
    const { lift, unit } = this.options;

    // Rebuilt on every change rather than patched in place: unlike a
    // Stepper's fixed row, the number of chips itself changes.
    setsEl.empty();
    // Nothing logged yet is the honest empty state, not a placeholder chip.
    setsEl.toggleClass("is-empty", this.sets.length === 0);

    this.sets.forEach((weight, index) => {
      const chip = setsEl.createEl("button", {
        cls: "doms-lift-chip",
        text: formatWeight(weight, unit),
      });
      chip.type = "button";
      chip.toggleClass("is-active", index === this.active);
      chip.setAttribute("aria-pressed", String(index === this.active));
      chip.setAttribute(
        "aria-label",
        `Set ${index + 1} of ${lift.name}, ${formatWeight(weight, unit)}. Tap to correct.`,
      );
      this.registerDomEvent(chip, "click", () => this.setActive(index));
    });
  }

  private paintControls(): void {
    const { goal, unit } = this.options;
    const count = this.sets.length;

    // Hitting the goal is the small win worth showing; going past it is fine.
    const met = count >= goal && goal > 0;
    this.rootEl?.toggleClass("is-met", met);
    this.goalEl?.setText(met ? `goal ${goal} ✓` : `goal ${goal}`);

    this.countEl?.setText(String(count));

    const weight = this.currentWeight();
    if (this.weightMinusEl) {
      this.weightMinusEl.disabled = weight == null || weight <= WEIGHT_STEP[unit];
    }
    if (this.removeEl) this.removeEl.disabled = count === 0;
    // Can't log a set at a weight nobody has entered yet.
    if (this.addEl) this.addEl.disabled = weight == null;
  }
}
