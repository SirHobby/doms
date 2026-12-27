import { Component, type App } from "obsidian";
import {
  isSameDate,
  today,
  type CivilDate,
  type WeekDay,
} from "../../data/dates";
import type { DayContents } from "../../data/day-book";
import {
  draftDate,
  isWorthKeeping,
  newDraft,
  type SessionDraft,
} from "../../data/drafts";
import type { LiftEntry } from "../../data/lifts";
import { countSets, type MuscleGroup } from "../../data/muscles";
import { nth } from "../../data/nth";
import {
  CUSTOM_TEMPLATE_ID,
  findMainLift,
  sumSets,
  templateSetsWithLifts,
  type Template,
} from "../../data/templates";
import type { LiftSets } from "../../data/types";
import { describeAmount, Picks, suggestDayName } from "../../data/workout";
import type { WeightUnit } from "../../settings/units";
import { textButton } from "../../ui/text-button";
import { CountGrid } from "./count-grid";
import type { SheetExtra } from "../friends/outside";
import { LiftCard } from "./lift-card";
import { SheetHeader } from "./sheet-header";
import { SheetPages, type PickServices, type StartPage } from "./sheet-pages";

/** Everything a sheet hands over to be logged. */
export interface Workout {
  sets: Record<MuscleGroup, number>;
  activities: Record<string, number>;
  lifts: LiftSets;
  note: string;
  date: CivilDate;
  /** The draft it was kept in, which has done its job. */
  draft: SessionDraft;
}

/** Keeping what is on the sheet as a saved day, where saved days are shown. */
export interface SaveDay {
  isSaved: (contents: DayContents) => boolean;
  save: (contents: DayContents) => Promise<void>;
}

export interface SessionSheetOptions {
  template: Template;
  /** For the date picker the header opens. */
  app: App;
  weekStart: WeekDay;
  /** Seeds the header when the flow already chose a day. */
  date?: CivilDate | undefined;
  /** An in-progress session to pick back up, if there is one. */
  draft?: SessionDraft | null;
  /** Where to open, for a way in that already answered the first question. */
  start?: readonly StartPage[] | undefined;
  picking: PickServices;
  onBack: () => void;
  /** Drawn above the button that logs it. */
  extra?: SheetExtra | undefined;
  /**
   * Fires on every edit. The sheet holds nothing on disk, so this is what makes
   * a half-counted workout survive leaving the view.
   */
  onDraft?: (draft: SessionDraft) => void;
  /** Files the draft under another day and returns it as it is filed now. */
  onMove?: (draft: SessionDraft, date: CivilDate) => SessionDraft;
  /** Unit new lift weights are recorded in. */
  unit: WeightUnit;
  /**
   * The last time a lift was trained before `date`. Resolved on demand so a
   * backdated sheet compares against the workout that actually preceded it.
   */
  lastLift: (liftId: string, date: CivilDate) => LiftEntry | null;
  saveDay?: SaveDay | undefined;
  onCommit: (workout: Workout) => Promise<void>;
}

/**
 * The session sheet (spec §4.2), for every kind of workout there is.
 *
 * A prescribed day and a saved day open on their cards, counting up from zero
 * toward a goal. A custom workout has no plan, so it asks what you did first and
 * then shows the same cards without goals. A cardio slot asks which activity.
 *
 * Nothing is written to the *log* until the button at the bottom is pressed.
 * That is what makes cancel and undo trivial, and it means one celebration per
 * gym visit rather than one per rack.
 *
 * Counting, though, is saved continuously. The two are not in tension: a draft
 * is plugin state that produces no note, no week credit and no stats, so undo
 * stays a single file deletion — while walking away mid-session, which is the
 * normal way this screen gets used, no longer costs you the workout.
 */
export class SessionSheet extends Component {
  private readonly picks: Picks;
  /** One card per main lift this template tracks. Empty on every other day. */
  private readonly liftCards = new Map<string, LiftCard>();
  /** The draft being written to. Its key moves if the date changes. */
  private draft: SessionDraft;

  private header: SheetHeader | null = null;
  /** The date is today's because it was today, not because somebody chose it. */
  private isForToday: boolean;
  private pages: SheetPages | null = null;
  private grid: CountGrid | null = null;
  private totalEl: HTMLElement | null = null;
  private noteEl: HTMLTextAreaElement | null = null;
  private saveDayEl: HTMLButtonElement | null = null;
  private commitEl: HTMLButtonElement | null = null;
  private committing = false;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: SessionSheetOptions,
  ) {
    super();
    const { template, draft } = options;
    this.draft = draft ?? newDraft(template.id, options.date ?? today());
    this.isForToday = isSameDate(draftDate(this.draft), today());
    // Count up during the session rather than editing a pre-filled plan down. A
    // restored draft brings back both the planned rows and any body parts the
    // user added before they walked away.
    this.picks = new Picks(template.sets, {
      sets: this.draft.sets,
      activities:
        this.draft.activities ??
        (this.draft.activity ? { [this.draft.activity]: 0 } : template.activities),
    });
  }

  override onload(): void {
    const root = this.parent.createDiv({ cls: "doms-sheet" });
    this.register(() => {
      root.detach();
    });

    const { template, picking, onBack } = this.options;
    const header = new SheetHeader(root, {
      title: template.name,
      app: this.options.app,
      weekStart: this.options.weekStart,
      date: draftDate(this.draft),
      onBack: () => {
        this.pages?.back();
      },
      onDateChange: (date) => {
        this.onDateChanged(date);
      },
    });
    this.header = header;
    this.addChild(header);

    const host = root.createDiv({ cls: "doms-pages" });
    const count = root.createDiv({ cls: "doms-count" });
    this.renderCounting(count);

    const start = this.options.start ?? this.startPages();
    const guided = start.includes("what");
    this.pages = new SheetPages({
      ...picking,
      root,
      host,
      header,
      count,
      picks: this.picks,
      start,
      guided,
      cardio: template.kind === "cardio",
      countTitle: this.isCustom ? "How much?" : template.name,
      whatTitle: guided ? "What did you do?" : "What else did you do?",
      onPicked: () => {
        this.grid?.draw();
        this.onChanged();
      },
      onCounting: () => {
        this.grid?.draw();
      },
      onLeave: onBack,
    });
    this.addChild(this.pages);
    this.paint();
  }

  /** The whole plan with main lifts folded in: what "as planned" logs. */
  private get whole(): Record<MuscleGroup, number> {
    return templateSetsWithLifts({ ...this.options.template, sets: this.picks.plan });
  }

  /** A workout with no plan behind it: whatever you say you did. */
  private get isCustom(): boolean {
    const { template } = this.options;
    return template.id === CUSTOM_TEMPLATE_ID || template.kind === "other";
  }

  /** Anything with something on it already opens on the cards. */
  private startPages(): readonly StartPage[] {
    const { template, draft } = this.options;
    if (draft) return ["count"];
    if (this.isCustom) return ["what"];
    return template.kind === "cardio" ? ["activity"] : ["count"];
  }

  // --- the counting page ---------------------------------------------------------

  private renderCounting(root: HTMLElement): void {
    this.renderLiftCards(root);
    this.grid = new CountGrid(root, {
      picks: this.picks,
      onChange: () => {
        this.onChanged();
      },
      onAdd: () => {
        this.pages?.addMore();
      },
      onRemove: (kind, id, label) => {
        this.pages?.remove(kind, id, label);
        this.grid?.focusAdd();
      },
    });
    this.addChild(this.grid);

    this.totalEl = root.createDiv({ cls: "doms-sheet-total" });
    this.renderNote(root);
    this.renderSaveDay(root);
    this.renderActions(root);
  }

  /** One card per main lift this template tracks. A no-op on every other day. */
  private renderLiftCards(root: HTMLElement): void {
    const { lifts } = this.options.template;
    if (!lifts || lifts.length === 0) return;

    const wrap = root.createDiv({ cls: "doms-sheet-lifts" });
    const date = draftDate(this.draft);

    for (const entry of lifts) {
      const lift = findMainLift(entry.id);
      if (!lift) continue; // Templates are trusted data, but never crash a sheet.
      const initial = Object.entries(this.draft.lifts).find(([id]) => id === entry.id);
      const card = new LiftCard(wrap, {
        lift,
        goal: entry.sets,
        last: this.options.lastLift(entry.id, date),
        unit: this.options.unit,
        // Bar weights entered before the sheet was closed. Restoring them is
        // the whole point of a draft on a lift day.
        ...(initial ? { initial: initial[1] } : {}),
        onChange: () => {
          this.onChanged();
        },
      });
      this.liftCards.set(entry.id, card);
      this.addChild(card);
    }
  }

  private renderNote(root: HTMLElement): void {
    const wrapper = root.createDiv({ cls: "doms-sheet-note" });
    const toggle = textButton(wrapper, {
      text: "Add a note about today",
      cls: "doms-button doms-button-secondary",
    });
    toggle.setAttribute("aria-expanded", "false");

    const open = () => {
      const field = wrapper.createEl("textarea", {
        cls: "doms-sheet-textarea",
        attr: {
          rows: "3",
          placeholder: "Felt strong. Knee twinge on the last set.",
          "aria-label": "Note about today",
        },
      });
      field.value = this.draft.note;
      this.noteEl = field;
      toggle.detach();
      this.registerDomEvent(field, "input", () => {
        this.onChanged();
      });
      return field;
    };

    // A restored note is the whole reason to reopen the field unprompted:
    // hiding typed text behind a button reads as having lost it.
    if (this.draft.note) open();
    this.registerDomEvent(toggle, "click", () => {
      open().focus();
    });
  }

  private renderSaveDay(root: HTMLElement): void {
    const { saveDay } = this.options;
    if (!saveDay) return;
    const button = textButton(root, {
      text: "Save as a day",
      cls: "doms-button doms-button-secondary",
    });
    this.saveDayEl = button;
    this.registerDomEvent(button, "click", () => {
      // Off while it saves, or a double tap would keep the same day twice.
      button.disabled = true;
      void saveDay.save(this.dayContents()).then(() => {
        button.disabled = false;
        this.paint();
        // It is gone now that the day is saved, and it had the keyboard's place.
        this.commitEl?.focus({ preventScroll: true });
      });
    });
  }

  private renderActions(root: HTMLElement): void {
    this.options.extra?.(root, this);
    const bar = root.createDiv({ cls: "doms-bar doms-sheet-actions" });
    const commit = textButton(bar, {
      text: "Log",
      cls: "doms-button doms-button-primary",
    });
    this.commitEl = commit;
    this.registerDomEvent(commit, "click", () => {
      void this.commit(commit);
    });
  }

  private async commit(button: HTMLButtonElement): Promise<void> {
    // A double tap on a slow vault would otherwise write two notes.
    if (this.committing) return;
    this.committing = true;
    button.disabled = true;
    button.setText("Logging…");

    try {
      await this.options.onCommit({
        sets: this.picks.toLog(this.whole, this.liftSetCount()),
        activities: this.picks.activities,
        lifts: this.liftValues(),
        note: this.noteEl?.value.trim() ?? "",
        date: this.header?.value ?? today(),
        draft: this.draft,
      });
    } finally {
      this.committing = false;
    }
  }

  // --- what is on the sheet --------------------------------------------------------

  /** Weight per set for each lift that had anything logged against it. */
  private liftValues(): LiftSets {
    const out: LiftSets = {};
    for (const [id, card] of this.liftCards) {
      const weights = card.value;
      if (weights.length > 0) out[id] = weights;
    }
    return out;
  }

  /** Sets logged on lift cards — real sets, so every total has to count them. */
  private liftSetCount(): number {
    let total = 0;
    for (const card of this.liftCards.values()) total += card.value.length;
    return total;
  }

  /**
   * What this would be as a saved day: the plan and whatever was added to it, or
   * just what was counted when there was no plan. How far through a planned day
   * you are says nothing about what the day is.
   */
  private dayContents(): DayContents {
    const { picks } = this;
    const added = picks.extras.map((id) => [id, picks.amount("part", id)] as const);
    const all: ReadonlyArray<readonly [string, number]> = [
      ...Object.entries(this.whole),
      ...added,
    ];
    return {
      name: suggestDayName(all.map(([id]) => id), picks.names()),
      sets: Object.fromEntries(all.filter(([, count]) => count > 0)),
      activities: picks.activities,
    };
  }

  /** Records the edit, then repaints the total and the button. */
  private onChanged(): void {
    const { picks } = this;
    const usual = this.options.template.activities ?? {};
    const same = JSON.stringify(picks.activities) === JSON.stringify(usual);
    const draft: SessionDraft = {
      ...this.draft,
      sets: picks.sets,
      lifts: this.liftValues(),
      note: this.noteEl?.value ?? this.draft.note,
      activity: same ? "" : (nth(picks.names(), 0) ?? ""),
      updatedAt: Date.now(),
    };
    if (same) delete draft.activities;
    else draft.activities = picks.activities;
    if (picks.extras.length > 0) draft.added = picks.extras;
    else delete draft.added;

    this.draft = draft;
    this.options.onDraft?.(draft);
    this.paint();
  }

  /**
   * Midnight, or the morning after. A sheet opened yesterday and never touched is
   * for whenever it does get used, so it moves on. One with anything on it stays
   * with the day it was started, and says so instead of "Today".
   */
  dayChanged(): void {
    if (this.isForToday && !isWorthKeeping(this.draft)) {
      this.header?.setDate(today());
      this.onDateChanged(today());
    } else this.header?.repaint();
  }

  /** The draft follows the day it is for, rather than staying under the old key. */
  private onDateChanged(date: CivilDate): void {
    this.isForToday = isSameDate(date, today());
    this.draft = this.options.onMove?.(this.draft, date) ?? this.draft;

    // A lift card's history line is relative to the sheet's date, so a
    // backdate has to re-resolve it or the line quietly goes stale. Only the
    // line changes; sets already entered are left alone.
    for (const [id, card] of this.liftCards) {
      card.setLast(this.options.lastLift(id, date));
    }
  }

  private paint(): void {
    const { picks, whole } = this;
    // Lift sets are real sets, and the goal they are compared against has to
    // include the lift or a completed lift day reads as a shortfall.
    const lifted = this.liftSetCount();
    const counted = picks.setTotal + lifted;
    const goal = sumSets(whole);

    this.totalEl?.setText(goal > 0 ? `${counted} of ${countSets(goal)}` : "");
    this.totalEl?.toggleClass("is-hidden", goal === 0);
    this.totalEl?.toggleClass("is-met", counted >= goal && goal > 0);

    const { saveDay } = this.options;
    if (saveDay && this.saveDayEl) {
      const contents = this.dayContents();
      const empty =
        Object.keys(contents.sets).length === 0 && picks.names().length === 0;
      this.saveDayEl.toggleClass("is-hidden", empty || saveDay.isSaved(contents));
    }

    if (!this.commitEl || this.committing) return;
    // The button says what pressing it writes down, the plan included, so the
    // number is never a surprise afterwards.
    const planned = picks.asPlanned(lifted);
    const total = sumSets(picks.toLog(whole, lifted)) + lifted;
    const nothing = total === 0 && picks.names().length === 0;
    const amount = nothing ? countSets(0) : describeAmount(total, picks.activities);
    this.commitEl.disabled = nothing;
    this.commitEl.setText(planned ? `Log as planned · ${amount}` : `Log ${amount}`);
  }

  override onunload(): void {
    this.liftCards.clear();
    this.header = null;
    this.pages = null;
    this.grid = null;
    this.totalEl = null;
    this.noteEl = null;
    this.saveDayEl = null;
    this.commitEl = null;
  }
}

