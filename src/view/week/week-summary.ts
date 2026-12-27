import { Component } from "obsidian";
import type { StreakState, WeekState } from "../../data/types";

/** Status line and one pip per target day (spec §4.1). */
export class WeekSummary extends Component {
  private lineEl: HTMLElement | null = null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly week: WeekState,
    private readonly streaks: StreakState,
  ) {
    super();
  }

  onload(): void {
    const root = this.parent.createDiv({ cls: "doms-summary" });
    this.register(() => root.detach());

    this.lineEl = root.createDiv({
      cls: "doms-summary-line",
      text: this.statusText(),
      attr: { tabindex: "-1" },
    });
    this.renderPips(root);
  }

  /**
   * Where focus lands when a sheet closes. The button that closed it is gone, and
   * how the week stands is the first thing worth hearing.
   */
  focus(): void {
    this.lineEl?.focus({ preventScroll: true });
  }

  private statusText(): string {
    const { requiredDone, requiredTotal, daysLeft } = this.week;

    const parts = [
      `${requiredDone} of ${requiredTotal} ${requiredTotal === 1 ? "day" : "days"}`,
      `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`,
    ];

    // "6 week streak" — the count modifies "week", so it never pluralizes.
    if (this.streaks.current > 0) {
      parts.push(`${this.streaks.current} week streak`);
    }

    return parts.join(" · ");
  }

  private renderPips(root: HTMLElement): void {
    const pips = root.createDiv({ cls: "doms-pips" });
    // The status line already says "1 of 3 days"; the pips repeat it visually.
    pips.setAttribute("aria-hidden", "true");

    const { requiredDone, requiredTotal } = this.week;
    for (let day = 0; day < requiredTotal; day++) {
      const pip = pips.createDiv({ cls: "doms-pip" });
      pip.toggleClass("is-done", day < requiredDone);
    }
  }
}
