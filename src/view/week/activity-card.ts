import { Component } from "obsidian";
import { formatMinutes, MAX_MINUTES } from "../../data/activities";
import { iconButton } from "../../ui/icon";

/** The times most sessions come to. Anything else is typed. */
const TIME_CHOICES = [20, 30, 45, 60, 90] as const;

export interface ActivityCardOptions {
  label: string;
  /** 0 for not timed. */
  minutes: number;
  onChange: (minutes: number) => void;
  onRemove: () => void;
}

/**
 * One activity on a counting sheet: the same card a body part gets, the full
 * width of the grid, with how long it took in place of how many sets.
 *
 * The time is always optional. Cardio logs no sets, so without one the calendar
 * scores four hours on a bike like a ten minute walk, but not knowing is no
 * reason to be unable to log it.
 */
export class ActivityCard extends Component {
  private minutes: number;
  private field: HTMLInputElement | null = null;
  private readonly choices = new Map<number, HTMLButtonElement>();

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: ActivityCardOptions,
  ) {
    super();
    this.minutes = options.minutes;
  }

  override onload(): void {
    const { label } = this.options;
    const card = this.parent.createDiv({
      cls: "doms-stepper doms-activity-card is-extra",
    });
    this.register(() => {
      card.detach();
    });

    const head = card.createDiv({ cls: "doms-stepper-head" });
    head.createSpan({ cls: "doms-stepper-label", text: label });
    const remove = iconButton(head, {
      icon: "remove",
      label: `Remove ${label}`,
      cls: "doms-stepper-remove",
    });
    this.registerDomEvent(remove, "click", () => {
      this.options.onRemove();
    });

    const times = card.createDiv({ cls: "doms-times" });
    times.setAttribute("role", "group");
    times.setAttribute("aria-label", `How long was ${label}? Optional.`);
    for (const choice of TIME_CHOICES) {
      const button = times.createEl("button", {
        cls: "doms-time",
        text: formatMinutes(choice),
      });
      button.type = "button";
      this.choices.set(choice, button);
      // Tapping the chosen one again takes it back: no time is a fine answer.
      this.registerDomEvent(button, "click", () => {
        this.setMinutes(this.minutes === choice ? 0 : choice);
        if (this.field) this.field.value = "";
      });
    }

    const field = times.createEl("input", {
      cls: "doms-time-field",
      attr: {
        type: "text",
        inputmode: "numeric",
        maxlength: "4",
        placeholder: "min",
        "aria-label": `Minutes of ${label}`,
      },
    });
    this.field = field;
    if (this.minutes > 0 && !this.choices.has(this.minutes)) {
      field.value = String(this.minutes);
    }
    this.registerDomEvent(field, "input", () => {
      field.value = field.value.replace(/\D/g, "");
      this.setMinutes(Math.min(MAX_MINUTES, Number(field.value)));
    });
    this.paint();
  }

  private setMinutes(minutes: number): void {
    if (minutes === this.minutes) return;
    this.minutes = minutes;
    this.paint();
    this.options.onChange(minutes);
  }

  private paint(): void {
    for (const [choice, button] of this.choices) {
      const active = choice === this.minutes;
      button.toggleClass("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  override onunload(): void {
    this.choices.clear();
    this.field = null;
  }
}
