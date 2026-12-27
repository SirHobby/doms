import { Component, type App } from "obsidian";
import {
  formatLongDate,
  formatShortDate,
  isSameDate,
  today,
  type CivilDate,
  type WeekDay,
} from "../../data/dates";
import { DatePickerModal } from "../../ui/date-picker-modal";
import { iconButton } from "../../ui/icon";

interface HeaderOptions {
  title: string;
  onBack: () => void;
}

/** A sheet that logs a workout, so it has to say for which day. */
interface DatedHeaderOptions extends HeaderOptions {
  undated?: false;
  app: App;
  weekStart: WeekDay;
  /** The day the sheet opens on. Today, unless the flow already picked one. */
  date?: CivilDate;
  /**
   * Fires after the user picks a different day. Drafts are keyed by workout and
   * date, so a change here has to move the draft rather than orphan it under the
   * old key.
   */
  onDateChange?: (date: CivilDate, previous: CivilDate) => void;
}

/** A sheet that logs nothing, such as "New day", and so has no date. */
interface UndatedHeaderOptions extends HeaderOptions {
  undated: true;
}

export type SheetHeaderOptions = DatedHeaderOptions | UndatedHeaderOptions;

const BACK_TO_WEEK = "Back to the week";

/**
 * Back, title, date — the row every sheet opens with (spec §4.2).
 *
 * The date lives here rather than next to the commit button because it is
 * context for the whole sheet, not a step in it: you decide *when* this workout
 * happened before you start counting sets, and forgetting to log yesterday is
 * common enough that the answer has to be visible without a tap.
 */
export class SheetHeader extends Component {
  private date: CivilDate;
  private dateEl: HTMLButtonElement | null = null;
  private backEl: HTMLButtonElement | null = null;
  private titleEl: HTMLElement | null = null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: SheetHeaderOptions,
  ) {
    super();
    this.date = (options.undated ? undefined : options.date) ?? today();
  }

  /** The day the sheet will log for. Today unless the user has said otherwise. */
  get value(): CivilDate {
    return this.date;
  }

  onload(): void {
    const header = this.parent.createDiv({ cls: "doms-sheet-header" });
    this.register(() => header.detach());

    const back = iconButton(header, {
      icon: "back",
      label: BACK_TO_WEEK,
      cls: "doms-sheet-back",
    });
    this.backEl = back;
    this.registerDomEvent(back, "click", () => this.options.onBack());

    // Reachable by script only: a new step moves focus to its title, so a screen
    // reader says where you are and the next Tab starts from the top.
    this.titleEl = header.createEl("h3", {
      cls: "doms-sheet-title",
      text: this.options.title,
      attr: { tabindex: "-1" },
    });

    if (this.options.undated) return;

    const date = header.createEl("button", { cls: "doms-sheet-date" });
    date.type = "button";
    this.dateEl = date;
    this.registerDomEvent(date, "click", () => this.openPicker());

    this.paint();
  }

  /**
   * Steps of one sheet share one header, so the arrow and the date stay exactly
   * where they are while the words change.
   */
  setStep(title: string, first: boolean): void {
    this.titleEl?.setText(title);
    this.backEl?.setAttribute("aria-label", first ? BACK_TO_WEEK : "Back");
  }

  /** Moves the sheet to another day without anybody having picked it. */
  setDate(date: CivilDate): void {
    this.date = date;
    this.paint();
  }

  /** The date is the same, but "Today" may no longer be the word for it. */
  repaint(): void {
    this.paint();
  }

  focusTitle(): void {
    this.titleEl?.focus({ preventScroll: true });
  }

  private openPicker(): void {
    const { options } = this;
    if (options.undated) return;

    new DatePickerModal(options.app, {
      selected: this.date,
      weekStart: options.weekStart,
      onPick: (picked) => {
        const previous = this.date;
        this.date = picked;
        this.paint();
        if (!isSameDate(picked, previous)) {
          options.onDateChange?.(picked, previous);
        }
      },
    }).open();
  }

  private paint(): void {
    const date = this.dateEl;
    if (!date) return;

    const isToday = isSameDate(this.date, today());
    date.setText(isToday ? "Today" : formatShortDate(this.date));
    // Backdating is a deliberate choice, so it should look like one.
    date.toggleClass("is-backdated", !isToday);
    date.setAttribute(
      "aria-label",
      `Logging for ${formatLongDate(this.date)}. Change the date.`,
    );
  }
}
