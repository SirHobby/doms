import { Component } from "obsidian";

/**
 * "How long?" — quick options plus a free entry, in minutes.
 *
 * Cardio logs no sets, so without a duration the stats calendar scored four
 * hours on a bike the same as a ten minute walk. This is the control that makes
 * a conditioning day legible. It is always optional: nothing chosen records
 * nothing, and the day is scored on its sets exactly as before.
 */
export const DURATION_PRESETS = [20, 30, 45, 60, 90] as const;

export interface DurationPickerOptions {
  /** Preselected minutes, or null for nothing chosen. */
  value?: number | null;
  /** Heading above the row. */
  label?: string;
  onChange?: (minutes: number | null) => void;
}

/** "1 h 30 m" past the hour, "45 min" below it. */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} m`;
}

export class DurationPicker extends Component {
  private minutes: number | null;
  private customEl: HTMLInputElement | null = null;
  private readonly chips = new Map<number, HTMLButtonElement>();

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: DurationPickerOptions,
  ) {
    super();
    this.minutes = options.value ?? null;
  }

  /** Minutes chosen, or null when the user left it alone. */
  get value(): number | null {
    return this.minutes;
  }

  onload(): void {
    const root = this.parent.createDiv({ cls: "doms-duration" });
    this.register(() => root.detach());

    root.createDiv({
      cls: "doms-duration-label",
      text: this.options.label ?? "How long?",
    });

    // One row holding the presets and the free entry, so "or type it" reads as
    // the last option rather than as a separate step.
    const row = root.createDiv({ cls: "doms-duration-row" });
    const group = row.createDiv({ cls: "doms-chips doms-duration-chips" });
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Duration");

    for (const preset of DURATION_PRESETS) {
      const chip = group.createEl("button", {
        cls: "doms-chip",
        text: formatMinutes(preset),
      });
      chip.type = "button";
      chip.setAttribute("aria-pressed", "false");

      this.registerDomEvent(chip, "click", () => {
        // Tapping the chosen one again clears it: duration stays optional.
        this.minutes = this.minutes === preset ? null : preset;
        if (this.customEl) this.customEl.value = "";
        this.emit();
      });

      this.chips.set(preset, chip);
    }

    const custom = row.createEl("input", {
      cls: "doms-input doms-duration-custom",
      attr: {
        type: "number",
        inputmode: "numeric",
        min: "1",
        max: "1440",
        step: "1",
        placeholder: "Or minutes",
        "aria-label": "Duration in minutes",
      },
    });
    this.customEl = custom;

    this.registerDomEvent(custom, "input", () => {
      const typed = Number(custom.value.trim());
      // Typing wins over a chip; they are two ways to fill one value.
      this.minutes =
        Number.isFinite(typed) && typed > 0
          ? Math.min(1440, Math.round(typed))
          : null;
      this.emit();
    });

    if (this.minutes !== null && !this.chips.has(this.minutes)) {
      custom.value = String(this.minutes);
    }
    this.paint();
  }

  private emit(): void {
    this.paint();
    this.options.onChange?.(this.minutes);
  }

  private paint(): void {
    for (const [preset, chip] of this.chips) {
      const active = preset === this.minutes;
      chip.toggleClass("is-selected", active);
      chip.setAttribute("aria-pressed", String(active));
    }
  }

  onunload(): void {
    this.chips.clear();
    this.customEl = null;
  }
}
