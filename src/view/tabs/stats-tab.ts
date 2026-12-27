import { Component } from "obsidian";
import { TAB_LABELS, TabId } from "../../constants";
import {
  monthLabel,
  today,
  type CivilDate,
  type DateRange,
} from "../../data/dates";
import { trainingRecords } from "../../data/records";
import {
  DEFAULT_STATS_RANGE,
  rangeDates,
  summarize,
  weeklySets,
  type StatsOptions,
  type StatsRange,
  type StatsSummary,
} from "../../data/stats";
import type { SessionRecord } from "../../data/types";
import type { AsciiKey } from "../../ui/ascii-fonts";
import { addFriendsCard } from "../friends/outside";
import { BarList } from "../stats/bar-list";
import { LiftPanel } from "../stats/lift-panel";
import { MonthCalendar, type CalendarMonth } from "../stats/month-calendar";
import { MetricCards, type MetricCard } from "../stats/metric-cards";
import { RANGE_NAMES, RangeSelector } from "../stats/range-selector";
import { RecordsPanel } from "../stats/records-panel";
import { DomsTab, type TabContext } from "./doms-tab";

const TRAINING_COPY: Record<StatsRange, { title: string; empty: string }> = {
  mtd: { title: "Training this month", empty: "No sets logged this month yet." },
  ytd: { title: "Training this year", empty: "No sets logged this year yet." },
  all: { title: "All time training", empty: "No sets logged yet." },
};

/** The two places on the page the selector controls. */
interface RangeZones {
  /** Beside the streaks. */
  counts: HTMLElement;
  /** Under the calendar. */
  detail: HTMLElement;
}

/**
 * Top to bottom: the range selector, streaks beside the counts for the range,
 * the calendar, friends if there are any, then lifts and training for the range,
 * and this week.
 *
 * Streaks, the calendar and this week do not follow the selector. They sit among
 * the parts that do because that is the order you want to read them in, so
 * everything that does follow it says which range it is showing.
 */
export class StatsTab extends DomsTab {
  readonly id: TabId = "stats";
  readonly heading = TAB_LABELS.stats;
  readonly asciiKey: AsciiKey = "STATS";

  /**
   * Owns everything the selector controls and nothing else, so one removeChild
   * unloads all of it and the rest of the tab is never touched.
   */
  private rangeBody: Component | null = null;

  // What you picked. Kept here so it outlives a redraw when the notes change,
  // but not the tab: opening Stats again starts from these.
  private range: StatsRange = DEFAULT_STATS_RANGE;
  private showAllRecords = false;
  private month: CalendarMonth | null = null;

  protected renderBody(root: HTMLElement, context: TabContext): void {
    const body = root.createDiv({ cls: "doms-stats" });
    const { data } = context.plugin;

    const sessions = data.sessions();
    const options: StatsOptions = data.options;
    const summary = summarize(sessions, options);

    const streaks = [
      { label: "Week streak", value: summary.currentStreak },
      // Best streak stays permanently visible even after a reset — no shaming.
      { label: "Best streak", value: summary.bestStreak },
    ];

    if (sessions.length === 0) {
      // Nothing to filter, so no selector either.
      this.addChild(new MetricCards(body, [...streaks, ...totalCards(summary)]));
      body.createDiv({
        cls: "doms-empty",
        text: "No sessions logged yet. The Week tab is where this starts.",
      });
      this.renderFriends(body);
      return;
    }

    const selector = this.addChild(
      new RangeSelector(body, {
        value: this.range,
        onChange: (range) => {
          this.showRange(zones, selector, range);
        },
      }),
    );

    // No range changes a streak, so these stay put while the rest is swapped. On
    // January 1 they are also what says the history is still there.
    this.addChild(new MetricCards(body, streaks));
    const counts = body.createDiv({ cls: "doms-range-zone" });
    this.renderActivity(body, sessions, options);
    this.renderFriends(body);
    const detail = body.createDiv({ cls: "doms-range-zone" });
    const zones = { counts, detail };
    this.showRange(zones, selector, this.range);

    this.renderWeeklySets(body, sessions, options);
  }

  /**
   * Replaces what the selector controls, and only that. The selector itself
   * stays put, so focus does too, and nothing above it moves.
   */
  private showRange(
    zones: RangeZones,
    selector: RangeSelector,
    range: StatsRange,
  ): void {
    this.range = range;
    const { data } = this.context.plugin;
    const now = today();
    const sessions = data.sessions();
    const within = rangeDates(range, sessions, now);

    if (this.rangeBody) this.removeChild(this.rangeBody);
    const owner = this.addChild(new Component());
    this.rangeBody = owner;
    const counts = zones.counts.createDiv({ cls: "doms-range-body" });
    const detail = zones.detail.createDiv({ cls: "doms-range-body" });
    owner.register(() => {
      counts.detach();
      detail.detach();
    });

    const summary = summarize(sessions, data.options, now, within);
    const empty = summary.totalSessions === 0;
    if (empty) {
      this.renderFreshStart(owner, counts, selector, {
        range,
        within,
        logged: sessions.length,
      });
    } else {
      owner.addChild(new MetricCards(counts, totalCards(summary)));
    }
    this.renderMainLifts(owner, detail, range, within);
    // The fresh start has already said that nothing was logged.
    if (!empty) this.renderRecords(owner, detail, sessions, range, within, now);
  }

  /**
   * A range with nothing in it, which is what every user opens to on January 1.
   *
   * A pair of zeros there reads as a year of training gone missing, so this
   * says what is actually true: the range is new, and the rest is one tap away.
   */
  private renderFreshStart(
    owner: Component,
    body: HTMLElement,
    selector: RangeSelector,
    empty: { range: StatsRange; within: DateRange; logged: number },
  ): void {
    const { range, within, logged } = empty;
    const { year, month } = within.to;
    const period = range === "mtd" ? monthLabel(year, month) : String(year);

    const card = body.createDiv({ cls: "doms-fresh" });
    card.createDiv({
      cls: "doms-fresh-title",
      text: range === "mtd" ? "A fresh month" : "A fresh year",
    });
    card.createDiv({
      cls: "doms-fresh-text",
      text:
        `Nothing logged in ${period} yet. ` +
        (logged === 1
          ? "The session you have logged is still here, under All time."
          : `All ${logged} sessions you have logged are still here, under All time.`),
    });

    const button = card.createEl("button", {
      cls: "doms-button doms-button-secondary",
      text: "Show all time",
    });
    button.type = "button";
    owner.registerDomEvent(button, "click", () => {
      selector.select("all");
    });
  }

  private renderActivity(
    body: HTMLElement,
    sessions: readonly SessionRecord[],
    options: StatsOptions,
  ): void {
    this.section(body, "Activity");
    this.addChild(
      new MonthCalendar(body, {
        sessions,
        stats: options,
        month: this.month,
        onMonth: (month) => {
          this.month = month;
        },
      }),
    );
  }

  /** Nothing at all unless Friends is on. */
  private renderFriends(body: HTMLElement): void {
    const { plugin } = this.context;
    addFriendsCard(this, body, plugin, (route) => {
      void plugin.openFriends(route);
    });
  }

  /**
   * Shown whenever the vault holds any lift history at all, not only while the
   * powerlifting plan is selected — switching away from a routine should never
   * hide what was already done on it. Nor should a range with no lifts in it:
   * the PRs are still there to show.
   */
  private renderMainLifts(
    owner: Component,
    body: HTMLElement,
    range: StatsRange,
    within: DateRange,
  ): void {
    const { data } = this.context.plugin;
    if (!data.hasLifts()) return;

    this.section(body, "Main lifts");
    owner.addChild(
      new LiftPanel(body, {
        summaries: data.liftSummaries(within),
        rangeName: range === "all" ? null : RANGE_NAMES[range],
      }),
    );
  }

  private renderWeeklySets(
    body: HTMLElement,
    sessions: readonly SessionRecord[],
    options: StatsOptions,
  ): void {
    this.section(
      body,
      "This week's sets",
      "Sets logged against what your routine asks for. Diagnostic, not a goal.",
    );

    const week = weeklySets(sessions, options);

    this.addChild(
      new BarList(body, {
        emptyText: "Nothing logged this week yet.",
        rows: week.tracked.map((row) => ({
          label: row.label,
          fraction: row.target > 0 ? row.done / row.target : 0,
          value: `${row.done} / ${row.target}`,
        })),
      }),
    );

    // Untracked work is real work and belongs on the page — just not with a
    // denominator implying a goal was missed. Only rendered when there is some,
    // so the page does not carry twenty empty rows saying nothing.
    if (week.extra.length === 0) return;

    body.createDiv({
      cls: "doms-extra-note",
      text: "Also logged this week, with no weekly target:",
    });

    const list = body.createDiv({ cls: "doms-extra-list" });
    for (const row of week.extra) {
      const item = list.createDiv({ cls: "doms-extra-row" });
      item.createSpan({ cls: "doms-extra-label", text: row.label });
      item.createSpan({
        cls: "doms-extra-value",
        text: `${row.sets} ${row.sets === 1 ? "set" : "sets"}`,
      });
    }
  }

  private renderRecords(
    owner: Component,
    body: HTMLElement,
    sessions: readonly SessionRecord[],
    range: StatsRange,
    within: DateRange,
    now: CivilDate,
  ): void {
    const copy = TRAINING_COPY[range];
    this.section(body, copy.title);
    owner.addChild(
      new RecordsPanel(body, {
        records: trainingRecords(sessions, within, now),
        emptyText: copy.empty,
        expanded: this.showAllRecords,
        onToggle: (expanded) => {
          this.showAllRecords = expanded;
        },
      }),
    );
  }

  override onunload(): void {
    this.rangeBody = null;
    super.onunload();
  }

  private section(parent: HTMLElement, title: string, note?: string): void {
    const header = parent.createDiv({ cls: "doms-section" });
    // Section headers are plain text: ASCII banners are one per tab, never on
    // sections within a screen (spec §7).
    header.createEl("h3", { cls: "doms-section-title", text: title });
    if (note) header.createDiv({ cls: "doms-section-note", text: note });
  }
}

function totalCards(summary: StatsSummary): MetricCard[] {
  return [
    { label: "Sessions", value: summary.totalSessions },
    { label: "Total sets", value: summary.totalSets },
  ];
}
