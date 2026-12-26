import { Component } from "obsidian";

export interface MetricCard {
  label: string;
  value: number;
}

/**
 * A row of readouts on the Stats tab (spec §4.4). The tab mounts two: streaks,
 * which never change with the time range, and totals, which do.
 */
export class MetricCards extends Component {
  constructor(
    private readonly parent: HTMLElement,
    private readonly cards: readonly MetricCard[],
  ) {
    super();
  }

  onload(): void {
    const grid = this.parent.createDiv({ cls: "doms-metrics" });
    this.register(() => grid.detach());

    for (const { label, value } of this.cards) {
      const card = grid.createDiv({ cls: "doms-metric" });
      card.createDiv({ cls: "doms-metric-value", text: String(value) });
      card.createDiv({ cls: "doms-metric-label", text: label });
    }
  }
}
