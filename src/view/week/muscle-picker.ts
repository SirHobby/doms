import { Component } from "obsidian";
import type { MuscleGroup } from "../../data/templates";

/**
 * "Add a body part" — the affordance that turns a blank sheet into a real one.
 *
 * A light day prescribes nothing, but someone who did three sets of core should
 * be able to say so without it becoming a whole template. Collapsed to a single
 * button until tapped, so an empty sheet stays empty-looking.
 */
export interface MusclePickerOptions {
  /** Groups still available. Ones already on the sheet are passed out. */
  available: readonly MuscleGroup[];
  label?: string;
  onPick: (muscle: MuscleGroup) => void;
}

export class MusclePicker extends Component {
  private root: HTMLElement | null = null;
  private available: MuscleGroup[];
  private open = false;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: MusclePickerOptions,
  ) {
    super();
    this.available = [...options.available];
  }

  onload(): void {
    this.root = this.parent.createDiv({ cls: "doms-muscle-picker" });
    this.register(() => this.root?.detach());
    this.paint();
  }

  /** Called after a pick lands, so the same group is not offered twice. */
  remove(muscle: MuscleGroup): void {
    this.available = this.available.filter((m) => m !== muscle);
    this.paint();
  }

  private paint(): void {
    const root = this.root;
    if (!root) return;
    root.empty();

    if (this.available.length === 0) return;

    if (!this.open) {
      const toggle = root.createEl("button", {
        cls: "doms-button doms-button-secondary doms-muscle-toggle",
        text: this.options.label ?? "Add a body part",
      });
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", "false");
      this.registerDomEvent(toggle, "click", () => {
        this.open = true;
        this.paint();
      });
      return;
    }

    const grid = root.createDiv({ cls: "doms-chips doms-muscle-options" });
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", "Body parts");

    for (const muscle of this.available) {
      const chip = grid.createEl("button", { cls: "doms-chip", text: muscle });
      chip.type = "button";
      this.registerDomEvent(chip, "click", () => {
        this.options.onPick(muscle);
        this.remove(muscle);
      });
    }

    const close = root.createEl("button", {
      cls: "doms-button doms-button-secondary doms-muscle-toggle",
      text: "Done adding",
    });
    close.type = "button";
    close.setAttribute("aria-expanded", "true");
    this.registerDomEvent(close, "click", () => {
      this.open = false;
      this.paint();
    });
  }

  onunload(): void {
    this.root = null;
  }
}
