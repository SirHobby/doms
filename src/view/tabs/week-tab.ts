import { Component, type App } from "obsidian";
import { TAB_LABELS, TabId } from "../../constants";
import { activitiesOf } from "../../data/activities";
import {
  compareDates,
  formatIsoDate,
  formatShortDate,
  isSameDate,
  today,
  type CivilDate,
  type WeekDay,
} from "../../data/dates";
import { isCustomDayId, readyMadeDays, sameDay } from "../../data/custom-days";
import { DayBook, type DayContents } from "../../data/day-book";
import { OwnBook } from "../../data/own-book";
import { bonusTemplatesFor, isCustomPlan } from "../../data/plans";
import {
  CUSTOM_TEMPLATE_ID,
  findTemplate,
  OTHER_TEMPLATE_ID,
  type MuscleGroup,
} from "../../data/templates";
import {
  DAY_DRAFT_ID,
  draftActivities,
  draftDate,
  draftTotal,
  keyOf,
  movedTo,
  type SessionDraft,
} from "../../data/drafts";
import { orderSlots, suggestNext } from "../../data/suggest";
import { lastLift } from "../../data/lifts";
import type { LiftSets } from "../../data/types";
import type { SessionRecord, StreakState, WeekState } from "../../data/types";
import { sessionLabel } from "../../data/week-state";
import { describeAmount, suggestDayName } from "../../data/workout";
import type { AsciiKey } from "../../ui/ascii-fonts";
import { pickCelebrationImage } from "../../data/celebration-media";
import { Celebration, type CelebrationTier } from "../../ui/celebration";
import { ConfirmModal } from "../../ui/confirm-modal";
import { textButton } from "../../ui/text-button";
import { UndoToast, type UndoToastOptions } from "../../ui/undo-toast";
import {
  friendsOn,
  shareSwitch,
  workoutLogged,
  workoutUndone,
  type SheetExtra,
} from "../friends/outside";
import { BonusCard } from "../week/bonus-card";
import { DaySheet } from "../week/day-sheet";
import { DaysSection } from "../week/days-section";
import { LogCard } from "../week/log-card";
import { ProgressCard } from "../week/progress-card";
import { renderDoneRow, whatWasLogged, type DoneRow } from "../week/session-meta";
import { SessionSheet, type SaveDay } from "../week/session-sheet";
import type { PickServices, StartPage } from "../week/sheet-pages";
import { SlotCard } from "../week/slot-card";
import { WeekSummary } from "../week/week-summary";
import { MotivationModal } from "../../ui/motivation-modal";
import { DomsTab, type TabContext } from "./doms-tab";

export class WeekTab extends DomsTab {
  readonly id: TabId = "week";
  readonly heading = TAB_LABELS.week;
  readonly asciiKey: AsciiKey = "WEEK";

  private bodyEl: HTMLElement | null = null;
  /** Children of the body only, so a re-render does not tear down the banner. */
  private bodyChildren: Component[] = [];
  /** Lives in the banner, so the body cannot rebuild it. Hidden on sheets. */
  private motivateEl: HTMLElement | null = null;
  /** True while the body shows a sheet rather than the week. */
  private sheetOpen = false;
  /** The one line with an Undo button. A new one replaces it. */
  private toast: UndoToast | null = null;
  private days: DaysSection | null = null;
  /** The workout being counted, while there is one. */
  private sheet: SessionSheet | null = null;
  private summary: WeekSummary | null = null;
  /**
   * Whether saved days show what can be done to them. Kept here so it outlives a
   * redraw when notes change, and the trip to the day sheet and back. Starting a
   * workout or leaving the tab ends it.
   */
  private editingDays = false;
  /** Path of the workout just logged, which can still be kept as a day. */
  private justLogged: string | null = null;

  /**
   * An open sheet holds a workout being counted, and leaving it goes through
   * showWeek, which reads everything fresh anyway. The same goes for a page with
   * a name half typed on it.
   */
  override get isBusy(): boolean {
    return this.sheetOpen || (this.days?.isBusy ?? false);
  }

  /** Midnight, with a sheet open. */
  dayChanged(): void {
    this.sheet?.dayChanged();
  }

  /**
   * Entry point for quick log. An unknown or missing session lands on the week
   * rather than failing, so a bad URL still gets you somewhere useful.
   */
  openSession(templateId?: string): void {
    if (!templateId) {
      this.showWeek();
      return;
    }
    const template = findTemplate(templateId, this.context.plugin.data.templates);
    // "other" is what links and buttons made before activities joined the custom
    // workout ask for. The first question is answered; the second is which one.
    if (template?.id === OTHER_TEMPLATE_ID) {
      this.showSheet(CUSTOM_TEMPLATE_ID, { start: ["what", "activity"] });
    } else if (template) this.showSheet(template.id);
    else this.showWeek();
  }

  protected renderTitleAdornment(row: HTMLElement, context: TabContext): void {
    const button = row.createEl("button", {
      cls: "doms-motivate",
      text: "Need motivation?",
    });
    button.type = "button";
    this.motivateEl = button;
    this.registerDomEvent(button, "click", () => {
      new MotivationModal(context.plugin).open();
    });
  }

  /**
   * The banner survives a body swap, so the nudge would otherwise follow you
   * into the logging sheet. Motivation belongs on the week you are looking at,
   * not on the workout you have already turned up for.
   *
   * Every sheet hides it and the week shows it, which makes this the one place
   * that always knows which of the two is on screen.
   */
  private showMotivate(visible: boolean): void {
    this.sheetOpen = !visible;
    this.motivateEl?.toggleClass("is-hidden", !visible);
  }

  protected renderBody(root: HTMLElement, _context: TabContext): void {
    this.bodyEl = root.createDiv({ cls: "doms-week" });
    this.showWeek();
  }

  /** Unloads everything the body owns before rebuilding it. */
  private resetBody(): HTMLElement | null {
    for (const child of this.bodyChildren) this.removeChild(child);
    this.bodyChildren = [];
    this.toast = null;
    this.days = null;
    this.sheet = null;
    this.summary = null;
    this.bodyEl?.empty();
    return this.bodyEl;
  }

  private mount<T extends Component>(child: T): T {
    this.addChild(child);
    this.bodyChildren.push(child);
    return child;
  }

  private showWeek(): void {
    const body = this.resetBody();
    if (!body) return;
    this.showMotivate(true);

    const { data } = this.context.plugin;
    const week = data.weekState();
    const streaks = data.streaks();

    this.summary = this.mount(new WeekSummary(body, week, streaks));
    if (isCustomPlan(data.plan)) this.renderCustomWeek(body, week);
    else this.renderPlannedWeek(body, week);

    // One way in for anything outside the routine, and always the last thing.
    this.mount(
      new LogCard(body, () => {
        this.showSheet(CUSTOM_TEMPLATE_ID, { start: ["what"] });
      }),
    );
    this.markDrawn();
  }

  private renderPlannedWeek(body: HTMLElement, week: WeekState): void {
    const { data } = this.context.plugin;
    this.renderDrafts(body, new Set(week.slots.filter((s) => !s.done).map((s) => s.templateId)));

    // Plan-aware: the slot that salvages a short week is full body on the
    // three day routine and a light day on powerlifting.
    const suggestion = suggestNext(week, data.plan);
    // One unfinished push is one workout, though the week has two pushes open.
    const counting = new Set<string>();
    for (const slot of orderSlots(week, data.plan)) {
      const unfinished =
        slot.done || counting.has(slot.templateId) ? null : this.draftFor(slot.templateId);
      if (unfinished) counting.add(slot.templateId);
      this.mount(
        new SlotCard(body, {
          slot,
          template: findTemplate(slot.templateId, data.templates),
          nudge: suggestion?.slot === slot ? suggestion.nudge : null,
          draft: unfinished,
          onOpen: (templateId) => this.showSheet(templateId),
          onDiscard: (draft) => this.confirmDiscard(draft),
        }),
      );
    }

    this.mount(
      new BonusCard(body, {
        unlocked: week.bonusUnlocked,
        templates: bonusTemplatesFor(data.plan, data.templates),
        existing: week.bonusSessions,
        nameOf: (session) => sessionLabel(session, data.templates),
        onOpen: (templateId) => this.showSheet(templateId),
      }),
    );

    // Logged as `template: other` by an earlier version. They fill no slot and
    // are no bonus, so they keep the plain mark they have always had.
    for (const session of week.otherSessions) this.mountDone(body, this.doneRow(session));
  }

  /**
   * The custom routine has no slots to fill, so the week is your own days and
   * then what you have actually done. Every session shows, including a second
   * one on the same day and any past the bar — turning up more than you promised
   * should not make a workout disappear.
   */
  private renderCustomWeek(body: HTMLElement, week: WeekState): void {
    const { plugin } = this.context;
    const { data } = plugin;
    const book = new DayBook(plugin);
    // Ready-made days have a card of their own until there is a saved one.
    const cards = book.days.length > 0 ? book.days : readyMadeDays(data.templates);
    this.renderDrafts(body, new Set(cards.map(({ id }) => id)));

    this.days = this.mount(
      new DaysSection(body, {
        book,
        templates: data.templates,
        editing: this.editingDays,
        onEditing: (editing) => {
          this.editingDays = editing;
        },
        draftFor: (id) => this.draftFor(id),
        onStart: (id) => this.showSheet(id),
        onDiscard: (draft) => this.confirmDiscard(draft),
        onChange: (day) => this.showDaySheet(day?.id ?? null),
        notify: (message, onUndo) => this.notify(message, onUndo),
      }),
    );

    const done = [
      ...week.slots.flatMap(({ session }) => session ?? []),
      ...week.bonusSessions,
      ...week.otherSessions,
    ].sort((a, b) => compareDates(a.date, b.date));
    if (done.length === 0) return;

    body.createEl("h3", { cls: "doms-list-heading", text: "This week" });
    for (const session of done) this.mountDone(body, this.doneRow(session));
  }

  private doneRow(session: SessionRecord): DoneRow {
    const old = session.templateId === OTHER_TEMPLATE_ID;
    const label = sessionLabel(session, this.context.plugin.data.templates);
    return {
      mark: old ? "•" : "✓",
      name: old && !session.activity && session.totalSets === 0 ? "Different workout" : label,
      session,
    };
  }

  private mountDone(body: HTMLElement, done: DoneRow): void {
    const row = renderDoneRow(body, done);
    const owner = this.mount(new Component());
    owner.register(() => row.detach());

    // Straight after logging is when you know it is one you will do again. Not one
    // that came from a saved day: that would offer to keep half of it again.
    const { file, templateId } = done.session;
    if (file.path !== this.justLogged || isCustomDayId(templateId)) return;
    const contents = contentsOf(done.session);
    if (this.isSavedDay(contents)) return;
    row.addClass("has-action");
    const keep = textButton(row, {
      text: "Save as a day",
      cls: "doms-link",
      label: `Save ${done.name} as a day`,
    });
    owner.registerDomEvent(keep, "click", () => {
      keep.disabled = true;
      void this.saveDay(contents);
    });
  }

  // --- unfinished workouts ----------------------------------------------------------

  /**
   * Everything started and not finished that has no card of its own further down,
   * most recent first. One for an earlier date is here with its date: without
   * that it was saved, and there was no way to know or to get back to it.
   */
  private renderDrafts(body: HTMLElement, onPage: ReadonlySet<string>): void {
    const { plugin } = this.context;
    const loose = Object.values(plugin.drafts)
      .filter(
        (draft) =>
          !(onPage.has(draft.templateId) && this.draftFor(draft.templateId) === draft),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);

    for (const draft of loose) {
      this.mount(
        new ProgressCard(body, {
          name: this.draftName(draft),
          draft,
          onContinue: () => this.resume(draft),
          onDiscard: (gone) => this.confirmDiscard(gone),
        }),
      );
    }
  }

  private draftName(draft: SessionDraft): string {
    if (draft.day) {
      const picked = Object.keys(draft.sets);
      const suggested = suggestDayName(picked, Object.keys(draftActivities(draft)));
      return draft.day.name || suggested || "New day";
    }
    const template = findTemplate(draft.templateId, this.context.plugin.data.templates);
    const custom = findTemplate(CUSTOM_TEMPLATE_ID)?.name ?? "";
    return template && template.kind !== "other" ? template.name : custom;
  }

  private resume(draft: SessionDraft): void {
    if (draft.day) this.showDaySheet(draft.day.id, draft);
    else this.showSheet(draft.templateId, { draft });
  }

  /** The draft for a workout as it would be logged today, which its card shows. */
  private draftFor(templateId: string): SessionDraft | null {
    return this.context.plugin.getDraft(templateId, formatIsoDate(today()));
  }

  /** Throwing away counted sets is worth one tap of friction. */
  private confirmDiscard(draft: SessionDraft): void {
    const { plugin } = this.context;
    const drop = () => {
      plugin.clearDraft(draft);
      this.redrawWeek();
    };

    const activities = draftActivities(draft);
    const sets = draftTotal(draft);
    if (sets === 0 && Object.keys(activities).length === 0) {
      drop();
      return;
    }

    new ConfirmModal(plugin.app, {
      title: draft.day ? "Discard this day?" : "Discard this workout?",
      body: [
        draft.day
          ? "What you picked for it has not been saved, so this cannot be undone."
          : `${describeAmount(sets, activities)} so far. Nothing has been logged yet, so this cannot be undone.`,
      ],
      confirmText: "Discard",
      onConfirm: drop,
    }).open();
  }

  // --- sheets -------------------------------------------------------------------------

  /** Everything a sheet needs in order to offer things to pick. */
  private picking(): PickServices {
    const { plugin, viewEl } = this.context;
    return {
      book: new OwnBook(plugin),
      history: plugin.data.sessions(),
      notify: (message, onUndo) => this.notify(message, onUndo),
      viewEl,
    };
  }

  /** A clean body, scrolled to the top: the way in is often at the very bottom. */
  private openSheet(): HTMLElement | null {
    const body = this.resetBody();
    if (!body) return null;
    this.showMotivate(false);
    this.toTop();
    return body;
  }

  private toTop(): void {
    this.context.viewEl.querySelector(".doms-content")?.scrollTo({ top: 0 });
  }

  /** What every logging sheet needs to draw its header and open the date picker. */
  private sheetChrome(templateId: string): {
    app: App;
    weekStart: WeekDay;
    onBack: () => void;
    extra: SheetExtra | undefined;
  } {
    const { plugin } = this.context;
    return {
      app: plugin.app,
      weekStart: plugin.settings.weekStart,
      onBack: () => this.leaveSheet(),
      extra: shareSwitch(plugin, templateId),
    };
  }

  private leaveSheet(): void {
    this.redrawWeek();
    this.toTop();
  }

  /** For when the button that was just pressed goes with the old page. */
  private redrawWeek(): void {
    this.showWeek();
    this.summary?.focus();
  }

  private showSheet(
    templateId: string,
    way: { draft?: SessionDraft; start?: readonly StartPage[] } = {},
  ): void {
    const { plugin } = this.context;
    const { data } = plugin;
    // A draft can outlast the day it was started from. It is still a workout.
    const template =
      findTemplate(templateId, data.templates) ??
      (way.draft ? findTemplate(CUSTOM_TEMPLATE_ID) : null);
    if (!template) {
      this.showWeek();
      return;
    }

    this.editingDays = false;
    const body = this.openSheet();
    if (!body) return;

    this.sheet = this.mount(
      new SessionSheet(body, {
        template,
        draft: way.draft ?? this.draftFor(templateId),
        start: way.start,
        picking: this.picking(),
        unit: data.weightUnit,
        // Resolved per call rather than captured, so backdating the sheet
        // compares against the workout that actually preceded it.
        lastLift: (liftId, on) => lastLift(data.sessions(), liftId, on),
        saveDay: this.saveDayFor(),
        ...this.sheetChrome(templateId),
        onDraft: (draft) => plugin.saveDraft(draft),
        onMove: (draft, date) => {
          // Taken out first, so it never makes room for itself.
          plugin.clearDraft(draft);
          const moved = movedTo(draft, date, plugin.drafts);
          plugin.saveDraft(moved);
          return moved;
        },
        onCommit: (workout) =>
          this.commit({
            // Nothing new is filed as "other": see OTHER_TEMPLATE_ID.
            templateId: template.kind === "other" ? CUSTOM_TEMPLATE_ID : template.id,
            ...workout,
          }),
      }),
    );
  }

  /** Making a day, or changing one. Custom routine only: nothing else has a gap. */
  private showDaySheet(id: string | null, resumed?: SessionDraft): void {
    const { plugin } = this.context;
    const book = new DayBook(plugin);
    const day = book.days.find((d) => d.id === id) ?? null;
    const draft =
      resumed ??
      Object.values(plugin.drafts).find(
        (d) => d.templateId === DAY_DRAFT_ID && d.day?.id === id,
      ) ??
      null;

    // Back to where this was opened from: the list being edited, so the new day
    // is there to see, or the week when there was no list yet.
    const editing = this.editingDays;
    const body = this.openSheet();
    if (!body) return;
    const back = () => {
      this.editingDays = editing;
      this.leaveSheet();
    };

    this.mount(
      new DaySheet(body, {
        day,
        draft,
        picking: this.picking(),
        onBack: back,
        onDraft: (next) => plugin.saveDraft(next),
        onSave: async (contents, used) => {
          let undo: () => Promise<void>;
          let name = contents.name;
          try {
            if (day) {
              await book.update(day.id, contents);
              undo = () => book.update(day.id, day);
            } else {
              const made = await book.add(contents);
              ({ name } = made);
              undo = async () => {
                await book.remove(made);
              };
            }
          } catch (error) {
            plugin.reportError(error);
            back();
            return;
          }
          plugin.clearDraft(used);
          back();
          this.notify(`Saved ${name}`, async () => {
            await undo();
            this.redrawWeek();
          });
        },
      }),
    );
  }

  /** Saved days only show on the custom routine, so only there is one offered. */
  private saveDayFor(): SaveDay | undefined {
    if (!isCustomPlan(this.context.plugin.data.plan)) return undefined;
    return {
      isSaved: (contents) => this.isSavedDay(contents),
      save: (contents) => this.saveDay(contents),
    };
  }

  private isSavedDay(contents: DayContents): boolean {
    return this.context.plugin.settings.customDays.some((day) =>
      sameDay(day, { sets: { ...contents.sets }, activities: { ...contents.activities } }),
    );
  }

  private async saveDay(contents: DayContents): Promise<void> {
    const book = new DayBook(this.context.plugin);
    try {
      const day = await book.add(contents);
      // On the week it belongs in the list above straight away. A sheet stays as
      // it is: the workout is still going on.
      if (!this.sheetOpen) this.redrawWeek();
      this.notify(`Saved ${day.name} to your days`, async () => {
        await book.remove(day);
        if (!this.sheetOpen) this.redrawWeek();
      });
    } catch (error) {
      this.context.plugin.reportError(error);
    }
  }

  private notify(message: string, onUndo: () => void | Promise<void>): void {
    this.showUndo({ message, raised: this.sheetOpen, onUndo });
  }

  private showUndo(options: UndoToastOptions): void {
    if (this.toast) {
      this.removeChild(this.toast);
      this.bodyChildren = this.bodyChildren.filter((child) => child !== this.toast);
    }
    this.toast = this.mount(new UndoToast(this.context.viewEl, options));
  }

  /** The Undo still on screen, for the view to hand back after drawing again. */
  get openUndo(): UndoToastOptions | null {
    return this.sheetOpen ? null : (this.toast?.remaining ?? null);
  }

  /**
   * A workout syncing in draws the week again, a few seconds after you logged
   * yours or not. That is no reason to take back the offer to undo it.
   */
  keepUndo(undo: UndoToastOptions): void {
    const first = undo.first ?? undo.onUndo;
    this.showUndo({
      ...undo,
      first,
      onUndo: async () => {
        await first();
        // It was made by a page that may be gone. This one is on screen.
        this.redrawWeek();
      },
    });
  }

  private async commit(input: {
    templateId: string;
    sets?: Record<MuscleGroup, number>;
    activities?: Record<string, number>;
    lifts?: LiftSets;
    note: string;
    date: CivilDate;
    draft?: SessionDraft;
  }): Promise<void> {
    const { templateId, date, draft } = input;
    const { plugin } = this.context;
    const { data } = plugin;

    // Streak before the write, so an extension can be detected after it.
    const streakBefore = data.streaks().current;
    // Only Friends asks, and with it off nobody should pay for the answer.
    const weekDone = friendsOn(plugin) && data.weekState().complete;

    let record: SessionRecord;
    try {
      record = await data.commit({
        templateId,
        sets: input.sets ?? {},
        lifts: input.lifts,
        activities: input.activities,
        note: input.note,
        date,
      });
    } catch (error) {
      plugin.reportError(error);
      this.showWeek();
      return;
    }

    // The draft became a session, so it has nothing left to preserve. Undo turns
    // it back into one, or taking back a slip would cost you the counting.
    const kept = draft && keyOf(draft) in plugin.drafts ? draft : null;
    if (kept) plugin.clearDraft(kept);
    this.justLogged = isCustomPlan(data.plan) ? record.file.path : null;

    const week = data.weekState();
    const streaks = data.streaks();

    this.leaveSheet();
    this.celebrate(week, streaks, streakBefore);
    this.offerUndo(record, kept);
    // Last, once the workout is saved and on screen. It never waits or throws.
    workoutLogged(this.context.plugin, record, { streak: streakBefore, weekDone });
  }

  private celebrate(
    week: WeekState,
    streaks: StreakState,
    streakBefore: number,
  ): void {
    // Milestone scaling (spec §4.3): reaching the week's target days and a
    // streak extension each get their own variant.
    let tier: CelebrationTier = "session";
    let detail: string | undefined;

    if (streaks.current > streakBefore && streaks.current > 1) {
      tier = "streak";
      detail = `${streaks.current} weeks running.`;
    } else if (week.complete) {
      tier = "week";
      // The bar is whatever the routine asks for, which is not always three.
      const days = week.requiredTotal === 1 ? "day" : "days";
      detail = `${week.requiredTotal} of ${week.requiredTotal} ${days}.`;
    }

    const { plugin } = this.context;
    const imageUrl =
      plugin.settings.celebrationMode === "folder"
        ? pickCelebrationImage(plugin.app, plugin.settings.celebrationFolder)
        : null;

    this.mount(
      new Celebration(this.context.viewEl, { tier, detail, imageUrl }),
    );
  }

  private offerUndo(record: SessionRecord, draft: SessionDraft | null): void {
    const { plugin } = this.context;

    // A backdated session may land in a week the view is not showing, so the
    // toast is the only place that can say where it went.
    const when = isSameDate(record.date, today())
      ? ""
      : ` on ${formatShortDate(record.date)}`;

    this.notify(`Logged ${whatWasLogged(record)}${when}.`, async () => {
      // First, and whether or not the note can go: pressing Undo takes it back from
      // friends, also when sync has put something else in the note by now.
      workoutUndone(plugin, record);
      try {
        await plugin.data.undo(record);
        if (draft) plugin.saveDraft(movedTo(draft, draftDate(draft), plugin.drafts));
      } catch (error) {
        plugin.reportError(error);
      }
      this.redrawWeek();
    });
  }

  onunload(): void {
    this.bodyChildren = [];
    this.bodyEl = null;
    this.motivateEl = null;
    this.toast = null;
    this.days = null;
    this.sheet = null;
    this.summary = null;
    super.onunload();
  }
}

/** A logged workout, as something to do again. */
function contentsOf(session: SessionRecord): DayContents {
  const activities = Object.fromEntries(
    activitiesOf(session).map(({ name, minutes }) => [name, minutes ?? 0]),
  );
  return {
    name: suggestDayName(Object.keys(session.sets), Object.keys(activities)),
    sets: session.sets,
    activities,
  };
}
