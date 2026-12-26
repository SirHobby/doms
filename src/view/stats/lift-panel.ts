import { Component } from "obsidian";
import { formatFullDate } from "../../data/dates";
import type { LiftSummary } from "../../data/lifts";
import { formatWeight } from "../../settings/units";
import { LiftChart } from "./lift-chart";

/**
 * The "Main lifts" section of the Stats tab: one card per lift, with the PR
 * and the goal first, then a chart and the work done over the time range.
 *
 * Shown whenever the vault holds any lift history at all, not only while the
 * powerlifting plan is selected — switching away from a routine should never
 * hide what was already done on it.
 */
export interface LiftPanelOptions {
  summaries: readonly LiftSummary[];
  /**
   * Names the range the summaries were read over, e.g. "Year to date". Absent
   * when they cover everything, and then one "All time" heads the whole card.
   */
  rangeName?: string | null;
}

export class LiftPanel extends Component {
  constructor(
    private readonly parent: HTMLElement,
    private readonly options: LiftPanelOptions,
  ) {
    super();
  }

  onload(): void {
    const root = this.parent.createDiv({ cls: "doms-lifts" });
    this.register(() => root.detach());

    for (const summary of this.options.summaries) {
      this.renderLift(root, summary);
    }
  }

  private renderLift(root: HTMLElement, summary: LiftSummary): void {
    // Not "doms-lift": the logging sheet's lift card owns that name, and both
    // are scoped to .doms-view, so a bare shared class would cross-apply.
    const card = root.createDiv({ cls: "doms-lift-summary" });
    // Namespaced to the summary card: the logging sheet's lift card owns
    // doms-lift-name, and both live under .doms-view.
    card.createEl("h4", { cls: "doms-lift-summary-name", text: summary.name });

    // All three lifts render even with nothing logged: a new powerlifting
    // user should see what will be tracked, not just the ones already
    // touched. A chart of zeros would misreport that as a session.
    if (summary.bestDate === null) {
      card.createDiv({ cls: "doms-empty", text: "Nothing logged yet." });
      return;
    }

    const stats = card.createDiv({ cls: "doms-lift-stats" });

    // Four numbers, in the order they get asked about: what can I lift, how
    // far off the target am I, what do I actually work at, how much have I
    // done. The PR leads — on a plan built around three lifts it is the
    // number the whole routine is pointed at.
    //
    // The first two never follow the time range, so they sit under their own
    // heading: a PR is all time by definition, and one that vanished on
    // January 1 would be wrong. It carries its year for the same reason.
    this.scope(stats, "All time");
    const allTime = stats.createDiv({ cls: "doms-lift-numbers" });
    this.stat(
      allTime,
      formatWeight(summary.best, summary.unit),
      `PR · ${formatFullDate(summary.bestDate)}`,
    );
    const goal = describeGoal(summary);
    this.stat(allTime, goal.text, goal.label, goal.cls);

    const { rangeName } = this.options;
    if (rangeName) this.scope(stats, rangeName);

    if (summary.entries.length === 0) {
      stats.createDiv({
        cls: "doms-empty",
        text: "Nothing logged in this range.",
      });
      return;
    }

    // The chart is decorative: the numbers below it carry the information. If
    // drawing ever fails the lift still reports itself, and it does so in
    // silence — a "chart unavailable" notice took up as much room as the chart
    // and told the reader nothing they could act on. The console gets the
    // error, which is where a fix would start from anyway.
    try {
      this.addChild(new LiftChart(stats, { summary }));
    } catch (error) {
      console.error("D.O.M.S: lift chart failed to draw", error);
    }

    const inRange = stats.createDiv({ cls: "doms-lift-numbers" });
    this.stat(
      inRange,
      formatWeight(summary.averageWeight, summary.unit),
      "Average per set",
    );
    this.stat(inRange, String(summary.totalSets), "Total sets");
  }

  /** Says which stretch of time the numbers under it cover. */
  private scope(parent: HTMLElement, text: string): void {
    parent.createDiv({ cls: "doms-lift-scope", text });
  }

  private stat(
    parent: HTMLElement,
    value: string,
    label: string,
    valueCls?: string,
  ): void {
    const stat = parent.createDiv({ cls: "doms-lift-stat" });
    stat.createDiv({
      cls: valueCls ? `doms-lift-stat-value ${valueCls}` : "doms-lift-stat-value",
      text: value,
    });
    stat.createDiv({ cls: "doms-lift-stat-label", text: label });
  }
}

/**
 * Distance from the PR to the goal.
 *
 * Reaching it is the one unambiguously good number on the card, so it gets the
 * positive treatment. Falling short of a goal you set yourself is not a
 * failure — it is the reason the goal exists — so it stays neutral, and a lift
 * with no goal says so plainly rather than showing a zero that would read as
 * "achieved".
 */
function describeGoal(summary: LiftSummary): {
  text: string;
  label: string;
  cls: string;
} {
  const { goal, toGoal, unit } = summary;
  if (goal === null || toGoal === null) {
    return { text: "Not set", label: "No goal set", cls: "doms-lift-change-none" };
  }
  if (toGoal <= 0) {
    return {
      text: "Reached",
      label: `Goal · ${formatWeight(goal, unit)}`,
      cls: "doms-lift-change-up",
    };
  }
  return {
    text: formatWeight(toGoal, unit),
    label: `To goal · ${formatWeight(goal, unit)}`,
    cls: "doms-lift-change-none",
  };
}

