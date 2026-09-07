import { Component } from "obsidian";
import { formatShortDate } from "../../data/dates";
import type { LiftSummary } from "../../data/lifts";
import { formatWeight, type WeightUnit } from "../../settings/units";
import { LiftChart } from "./lift-chart";

/**
 * The "Main lifts" section of the Stats tab: one chart per lift with its
 * numbers underneath.
 *
 * Shown whenever the vault holds any lift history at all, not only while the
 * powerlifting plan is selected — switching away from a routine should never
 * hide what was already done on it.
 */
export interface LiftPanelOptions {
  summaries: readonly LiftSummary[];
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
    if (summary.entries.length === 0) {
      card.createDiv({ cls: "doms-empty", text: "Nothing logged yet." });
      return;
    }

    // The chart is decorative: the numbers below it carry the information.
    // If drawing ever fails, the lift still reports itself rather than taking
    // the rest of the tab down with it.
    try {
      this.addChild(new LiftChart(card, { summary }));
    } catch (error) {
      console.error("D.O.M.S: lift chart failed to draw", error);
      card.createDiv({ cls: "doms-empty", text: "Chart unavailable." });
    }

    const stats = card.createDiv({ cls: "doms-lift-stats" });

    // The PR leads: on a plan built around three lifts it is the number the
    // whole routine is pointed at.
    this.stat(
      stats,
      formatWeight(summary.best, summary.unit),
      summary.bestDate ? `PR · ${formatShortDate(summary.bestDate)}` : "PR",
    );

    const goal = describeGoal(summary);
    this.stat(stats, goal.text, goal.label, goal.cls);

    this.stat(
      stats,
      formatWeight(summary.latest, summary.unit),
      summary.latestDate
        ? `Latest top set · ${formatShortDate(summary.latestDate)}`
        : "Latest top set",
    );

    const change = describeChange(summary.change, summary.unit);
    this.stat(stats, change.text, "Change since last", change.cls);

    this.stat(
      stats,
      formatWeight(summary.averageWeight, summary.unit),
      "Average per set",
    );
    this.stat(stats, String(summary.totalSets), "Total sets logged");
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
    return { text: "—", label: "No goal set", cls: "doms-lift-change-none" };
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

/**
 * A drop is normal training, not a failure — deloads happen. The colour and
 * copy stay neutral for a decrease; only an improvement gets the positive
 * treatment. True minus sign, not a hyphen, to match the plus sign it sits
 * across from.
 */
function describeChange(
  change: number | null,
  unit: WeightUnit,
): { text: string; cls: string } {
  if (change === null) return { text: "—", cls: "doms-lift-change-none" };
  if (change === 0) return { text: "No change", cls: "doms-lift-change-none" };
  if (change > 0) {
    return { text: `+${formatWeight(change, unit)}`, cls: "doms-lift-change-up" };
  }
  return {
    text: `−${formatWeight(Math.abs(change), unit)}`,
    cls: "doms-lift-change-down",
  };
}
