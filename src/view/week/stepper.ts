import { Component } from "obsidian";
import { iconButton, type ControlIcon } from "../../ui/icon";

export interface StepperOptions {
  label: string;
  value: number;
  /** Sets the template suggests. Shown alongside the count as a target. */
  goal?: number;
  min?: number;
  max?: number;
  /**
   * Present only on rows the user added themselves, which is what makes them
   * removable — and what marks them as extra rather than part of the plan.
   */
  onRemove?: () => void;
  onChange: (value: number) => void;
}

/** So that two cards never share an id. */
let stepperCount = 0;

/**
 * One body part: a card with minus, count, plus. The only way sets are counted,
 * on every sheet that counts them.
 *
 * With a goal, the count starts at zero and you tally sets as you do them, so
 * the number on screen is what actually happened rather than what was planned.
 * Without one there is no plan to be compared with, so the sheet opens it at a
 * number worth adjusting instead.
 */
export class Stepper extends Component {
  private value: number;
  private countEl: HTMLElement | null = null;
  private goalEl: HTMLElement | null = null;
  private minusEl: HTMLButtonElement | null = null;
  private plusEl: HTMLButtonElement | null = null;
  private rowEl: HTMLElement | null = null;

  private readonly min: number;
  private readonly max: number;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: StepperOptions,
  ) {
    super();
    this.value = options.value;
    this.min = options.min ?? 0;
    this.max = options.max ?? 30;
  }

  onload(): void {
    const row = this.parent.createDiv({ cls: "doms-stepper" });
    this.register(() => row.detach());
    this.rowEl = row;

    const head = row.createDiv({ cls: "doms-stepper-head" });
    // Labels carry punctuation now ("Lats & lower back"), so strip anything
    // that has no business in an id rather than emitting one and hoping.
    const slug = this.options.label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    // Numbered too: a name typed in another alphabet leaves nothing behind.
    const labelId = `doms-stepper-${slug}-${++stepperCount}`;
    head.createSpan({
      cls: "doms-stepper-label",
      text: this.options.label,
      attr: { id: labelId },
    });

    if (this.options.goal !== undefined) {
      this.goalEl = head.createSpan({
        cls: "doms-stepper-goal",
        text: `goal ${this.options.goal}`,
      });
    }

    // Added by hand, so it can be taken away by hand. Subtle rather than loud:
    // an extra row is a normal row, it just was not on the plan.
    if (this.options.onRemove) {
      row.addClass("is-extra");
      const remove = iconButton(head, {
        icon: "remove",
        label: `Remove ${this.options.label}`,
        cls: "doms-stepper-remove",
      });
      this.registerDomEvent(remove, "click", () => this.options.onRemove?.());
    }

    const controls = row.createDiv({ cls: "doms-stepper-controls" });
    this.minusEl = this.button(controls, "less", `One less set of ${this.options.label}`, -1);

    this.countEl = controls.createSpan({ cls: "doms-stepper-count" });
    this.countEl.setAttribute("role", "status");
    this.countEl.setAttribute("aria-labelledby", labelId);

    this.plusEl = this.button(controls, "more", `One more set of ${this.options.label}`, 1);

    this.paint();
  }

  private button(
    parent: HTMLElement,
    icon: ControlIcon,
    label: string,
    delta: number,
  ): HTMLButtonElement {
    const button = iconButton(parent, { icon, label, cls: "doms-stepper-button" });
    this.registerDomEvent(button, "click", () => this.nudge(delta));
    return button;
  }

  private nudge(delta: number): void {
    const next = Math.min(this.max, Math.max(this.min, this.value + delta));
    if (next === this.value) return;
    const focused = document.activeElement;
    this.value = next;
    this.paint();
    this.options.onChange(next);
    // At either end the button just pressed is switched off, and a button that is
    // off drops the keyboard's place on the page. The other one is always on.
    if (focused && focused === this.minusEl && this.minusEl.disabled) this.plusEl?.focus();
    if (focused && focused === this.plusEl && this.plusEl.disabled) this.minusEl?.focus();
  }

  private paint(): void {
    const { goal } = this.options;

    this.countEl?.setText(String(this.value));
    if (this.minusEl) this.minusEl.disabled = this.value <= this.min;
    if (this.plusEl) this.plusEl.disabled = this.value >= this.max;

    if (goal === undefined) return;

    // Hitting the goal is the small win worth showing; going past it is fine.
    const met = this.value >= goal && goal > 0;
    this.rowEl?.toggleClass("is-met", met);
    this.goalEl?.setText(met ? `goal ${goal} ✓` : `goal ${goal}`);
  }
}
