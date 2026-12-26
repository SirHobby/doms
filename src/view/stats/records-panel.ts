import { Component } from "obsidian";
import { formatFullDate } from "../../data/dates";
import type {
  ActivityTotal,
  NeglectedPart,
  TrainingRecords,
} from "../../data/records";
import type { MuscleTotal } from "../../data/stats";
import { formatMinutes } from "../week/duration-picker";

export interface RecordsPanelOptions {
  records: TrainingRecords;
  /** Shown once, in place of both short lists, when no sets were logged. */
  emptyText: string;
  expanded: boolean;
  onToggle: (expanded: boolean) => void;
}

/**
 * What was trained over the range: the five body parts with the most sets, the
 * five with the fewest, and everything else one tap away.
 *
 * One bar per body part stopped working once a body part could be anything. The
 * two lists look nothing alike on purpose, because they answer different
 * questions. The top is a ranking, so the number leads. The bottom is about
 * what to do next, so the gap leads, in the ordinary text colour and without
 * comment: it is information, not a telling off.
 */
export class RecordsPanel extends Component {
  constructor(
    private readonly parent: HTMLElement,
    private readonly options: RecordsPanelOptions,
  ) {
    super();
  }

  override onload(): void {
    const { records, emptyText } = this.options;
    const root = this.parent.createDiv({ cls: "doms-records" });
    this.register(() => {
      root.detach();
    });

    // Nothing at the top means every row at the bottom would be a zero.
    if (records.top.length === 0) {
      root.createDiv({ cls: "doms-empty", text: emptyText });
    } else {
      const lists = root.createDiv({ cls: "doms-records-lists" });
      renderTop(lists, records.top);
      renderBottom(lists, records.bottom);
    }

    const { main, accessory, activities } = records;
    if (main.length + accessory.length + activities.length === 0) return;
    this.renderAll(root);
  }

  /**
   * The button keeps its place and its focus, and the records open under it, so
   * nothing already on screen moves in either direction.
   */
  private renderAll(root: HTMLElement): void {
    const { records, onToggle } = this.options;
    let { expanded } = this.options;

    const button = root.createEl("button", {
      cls: "doms-button doms-records-toggle",
    });
    button.type = "button";
    button.createSpan({ text: "View all records" });
    const caret = button.createSpan({ cls: "doms-records-caret", text: "›" });
    caret.setAttribute("aria-hidden", "true");

    const all = root.createDiv({ cls: "doms-records-all" });
    const paint = () => {
      button.setAttribute("aria-expanded", String(expanded));
      button.toggleClass("is-open", expanded);
      all.empty();
      if (!expanded) return;
      renderParts(all, "Main body parts", records.main);
      renderParts(all, "Rehab and accessory", records.accessory);
      renderActivities(all, records.activities);
    };

    this.registerDomEvent(button, "click", () => {
      expanded = !expanded;
      paint();
      onToggle(expanded);
    });
    paint();
  }
}

function renderTop(parent: HTMLElement, rows: readonly MuscleTotal[]): void {
  const section = parent.createDiv({ cls: "doms-top" });
  heading(section, "Top 5", "Most sets logged.");

  const list = section.createEl("ol", { cls: "doms-top-list" });
  rows.forEach((row, index) => {
    const item = list.createEl("li", { cls: "doms-top-row" });
    item.createSpan({ cls: "doms-top-rank", text: String(index + 1) });
    item.createSpan({ cls: "doms-top-label", text: row.label });
    item.createSpan({ cls: "doms-top-sets", text: String(row.sets) });
    item.createSpan({ cls: "doms-top-unit", text: setsWord(row.sets) });
  });
}

function renderBottom(parent: HTMLElement, rows: readonly NeglectedPart[]): void {
  const section = parent.createDiv({ cls: "doms-bottom" });
  heading(section, "Bottom 5", "Fewest sets, and when you last trained them.");

  const list = section.createEl("ul", { cls: "doms-bottom-list" });
  for (const row of rows) {
    const item = list.createEl("li", { cls: "doms-bottom-row" });
    item.createSpan({ cls: "doms-bottom-label", text: row.label });
    item.createSpan({ cls: "doms-bottom-gap", text: describeGap(row.daysSince) });
    item.createSpan({
      cls: "doms-bottom-sets",
      text: `${row.sets} ${setsWord(row.sets)}`,
    });
  }
}

function heading(parent: HTMLElement, title: string, note: string): void {
  parent.createEl("h4", { cls: "doms-records-title", text: title });
  parent.createDiv({ cls: "doms-section-note", text: note });
}

function setsWord(sets: number): string {
  return sets === 1 ? "set" : "sets";
}

function describeGap(days: number | null): string {
  if (days === null) return "Not trained yet";
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
}

/** Tables, because that is what these are: the same few facts for every row. */
function renderParts(
  parent: HTMLElement,
  title: string,
  rows: readonly MuscleTotal[],
): void {
  if (rows.length === 0) return;
  const body = table(parent, title, ["Sets", "Days", "Last"]);
  for (const row of rows) {
    record(body, row.label, [
      String(row.sets),
      String(row.days),
      formatFullDate(row.last),
    ]);
  }
}

function renderActivities(
  parent: HTMLElement,
  rows: readonly ActivityTotal[],
): void {
  if (rows.length === 0) return;
  const body = table(parent, "Activities", ["Sessions", "Time", "Last"]);
  for (const row of rows) {
    record(body, row.label, [
      String(row.sessions),
      describeTime(row),
      formatFullDate(row.last),
    ]);
  }
}

/** Text, or text with a quieter line under it. */
type Cell = string | { text: string; note: string };

/** A session without a duration is unknown, so a total says how much it saw. */
function describeTime({ minutes, sessions, timed }: ActivityTotal): Cell {
  if (timed === 0) return "Not timed";
  const text = formatMinutes(minutes);
  return timed === sessions
    ? text
    : { text, note: `${timed} of ${sessions} timed` };
}

function table(
  parent: HTMLElement,
  title: string,
  columns: readonly string[],
): HTMLElement {
  const root = parent.createEl("table", { cls: "doms-record-table" });
  root.createEl("caption", { cls: "doms-records-title", text: title });

  const head = root.createEl("thead").createEl("tr");
  for (const name of ["Name", ...columns]) {
    head.createEl("th", { text: name }).setAttribute("scope", "col");
  }
  return root.createEl("tbody");
}

function record(
  body: HTMLElement,
  name: string,
  cells: readonly Cell[],
): void {
  const row = body.createEl("tr", { cls: "doms-record" });
  row.createEl("th", { text: name }).setAttribute("scope", "row");
  for (const cell of cells) {
    if (typeof cell === "string") {
      row.createEl("td", { text: cell });
      continue;
    }
    row
      .createEl("td", { text: cell.text })
      .createDiv({ cls: "doms-record-note", text: cell.note });
  }
}
