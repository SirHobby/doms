import { Component } from "obsidian";
import { STATS_RANGES, type StatsRange } from "../../data/stats";

/** On the control. Short enough for three across at 360px. */
const SHORT_NAMES: Record<StatsRange, string> = {
  mtd: "MTD",
  ytd: "YTD",
  all: "All time",
};

/** Written out, for anywhere with room and for a screen reader. */
export const RANGE_NAMES: Record<StatsRange, string> = {
  mtd: "Month to date",
  ytd: "Year to date",
  all: "All time",
};

export interface RangeSelectorOptions {
  value: StatsRange;
  onChange: (range: StatsRange) => void;
}

/**
 * The time range on the Stats tab: one choice of three, all of them visible.
 *
 * It outlives the numbers it controls. A change repaints this control in place
 * and rebuilds only what it controls, which is what keeps focus on the option
 * that was just pressed.
 */
export class RangeSelector extends Component {
  private readonly root: HTMLElement;
  private readonly buttons = new Map<StatsRange, HTMLButtonElement>();
  private value: StatsRange;

  constructor(
    parent: HTMLElement,
    private readonly options: RangeSelectorOptions,
  ) {
    super();
    this.value = options.value;

    this.root = parent.createDiv({ cls: "doms-range-options" });
    this.root.setAttribute("role", "radiogroup");
    this.root.setAttribute("aria-label", "Time range");

    for (const range of STATS_RANGES) {
      const button = this.root.createEl("button", {
        cls: "doms-range-option",
        text: SHORT_NAMES[range],
      });
      button.type = "button";
      button.setAttribute("role", "radio");
      if (SHORT_NAMES[range] !== RANGE_NAMES[range]) {
        // Starts with the visible text, so asking for "YTD" by voice works.
        button.setAttribute(
          "aria-label",
          `${SHORT_NAMES[range]}, ${RANGE_NAMES[range].toLowerCase()}`,
        );
      }

      this.registerDomEvent(button, "click", () => {
        this.select(range);
      });
      this.registerDomEvent(button, "keydown", (event) => {
        this.onKeydown(event, range);
      });
      this.buttons.set(range, button);
    }

    this.paint();
  }

  /**
   * Moves to a range and puts focus on it. Focus goes first: whatever asked for
   * the change may be inside the part of the page that is about to be replaced.
   */
  select(range: StatsRange): void {
    this.buttons.get(range)?.focus();
    if (range === this.value) return;
    this.value = range;
    this.paint();
    this.options.onChange(range);
  }

  private paint(): void {
    for (const [range, button] of this.buttons) {
      const checked = range === this.value;
      button.setAttribute("aria-checked", String(checked));
      button.toggleClass("is-active", checked);
      // Roving tabindex: the control is a single tab stop.
      button.tabIndex = checked ? 0 : -1;
    }
  }

  /** Arrows move and choose in one go, as they do on any set of radios. */
  private onKeydown(event: KeyboardEvent, from: StatsRange): void {
    // Alt with an arrow is Obsidian's back and forward.
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    const last = STATS_RANGES.length - 1;
    const at = STATS_RANGES.indexOf(from);
    let to: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        to = at === last ? 0 : at + 1;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        to = at === 0 ? last : at - 1;
        break;
      case "Home":
        to = 0;
        break;
      case "End":
        to = last;
        break;
      default:
        return;
    }

    event.preventDefault();
    const next = STATS_RANGES.find((_, index) => index === to);
    if (next) this.select(next);
  }

  override onunload(): void {
    this.buttons.clear();
    this.root.detach();
  }
}
