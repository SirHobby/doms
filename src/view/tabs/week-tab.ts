import { Component, type App } from "obsidian";
import { TAB_LABELS, TabId } from "../../constants";
import {
  formatIsoDate,
  formatShortDate,
  isSameDate,
  today,
  type CivilDate,
  type WeekDay,
} from "../../data/dates";
import { bonusTemplatesFor, isCustomPlan } from "../../data/plans";
import {
  CARDIO_ACTIVITIES,
  CUSTOM_TEMPLATE_ID,
  DEFAULT_ACTIVITIES,
  findTemplate,
  OTHER_TEMPLATE_ID,
  type MuscleGroup,
} from "../../data/templates";
import { draftTotal, type SessionDraft } from "../../data/drafts";
import { makeDayId } from "../../data/custom-days";
import { orderSlots, suggestNext } from "../../data/suggest";
import { lastLift } from "../../data/lifts";
import type { LiftSets } from "../../data/types";
import type { SessionRecord, StreakState, WeekState } from "../../data/types";
import { sessionLabel } from "../../data/week-state";
import type { AsciiKey } from "../../ui/ascii-fonts";
import { pickCelebrationImage } from "../../data/celebration-media";
import { countSets } from "../../data/muscles";
import { Celebration, type CelebrationTier } from "../../ui/celebration";
import { ConfirmModal } from "../../ui/confirm-modal";
import { UndoToast } from "../../ui/undo-toast";
import { ActivitySheet } from "../week/activity-sheet";
import { BonusCard } from "../week/bonus-card";
import { CreateDayCard, CustomCard } from "../week/custom-card";
import { CreateDaySheet } from "../week/create-day-sheet";
import { DayCard } from "../week/day-card";
import { OtherCard } from "../week/other-card";
import { SessionSheet } from "../week/session-sheet";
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

  /**
   * An open sheet is never stale. It holds a workout being counted, and leaving
   * it goes through showWeek, which reads the vault fresh anyway.
   */
  override isStale(): boolean {
    return !this.sheetOpen && super.isStale();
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
    if (template) this.showSheet(template.id);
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

    this.mount(new WeekSummary(body, week, streaks));

    if (isCustomPlan(data.plan)) this.renderCustomWeek(body, week);
    else this.renderPlannedWeek(body, week);

    this.mount(
      new OtherCard(body, {
        existing: week.otherSessions,
        onOpen: () => this.showActivitySheet(),
      }),
    );
    this.markDrawn();
  }

  private renderPlannedWeek(body: HTMLElement, week: WeekState): void {
    const { data } = this.context.plugin;

    // Plan-aware: the slot that salvages a short week is full body on the
    // three day routine and a light day on powerlifting.
    const suggestion = suggestNext(week, data.plan);
    for (const slot of orderSlots(week, data.plan)) {
      this.mount(
        new SlotCard(body, {
          slot,
          template: findTemplate(slot.templateId, data.templates),
          nudge: suggestion?.slot === slot ? suggestion.nudge : null,
          draft: this.draftFor(slot.templateId),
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

    this.mount(this.customCard(body));
  }

  /**
   * The custom routine has no slots to fill, so the week reads as what you have
   * actually done plus one way to add to it. Every session shows, including a
   * second one on the same day and any past the bar — turning up more than you
   * promised should not make a workout disappear.
   */
  private renderCustomWeek(body: HTMLElement, week: WeekState): void {
    const { data } = this.context.plugin;

    for (const slot of week.slots) {
      if (!slot.done) continue;
      this.mount(
        new SlotCard(body, {
          slot,
          template: findTemplate(slot.templateId, data.templates),
          nudge: null,
          onOpen: () => this.showCustomSheet(),
        }),
      );
    }

    for (const session of week.bonusSessions) {
      this.mount(
        new SlotCard(body, {
          slot: {
            templateId: session.templateId,
            name: sessionLabel(session, data.templates),
            done: true,
            session,
          },
          template: null,
          nudge: null,
          onOpen: () => this.showCustomSheet(),
        }),
      );
    }

    // The user's own days: tap to log one, exactly like a prescribed slot.
    for (const day of data.customDays) {
      this.mount(
        new DayCard(body, {
          day,
          draft: this.draftFor(day.id),
          onOpen: (templateId) => this.showSheet(templateId),
          onDiscard: (draft) => this.confirmDiscard(draft),
        }),
      );
    }

    this.mount(this.customCard(body));
    this.mount(
      new CreateDayCard(body, { onOpen: () => this.showCreateDay() }),
    );
  }

  /** Building a reusable day. Custom routine only — nothing else has a gap. */
  private showCreateDay(): void {
    const body = this.resetBody();
    if (!body) return;
    this.showMotivate(false);

    const { plugin } = this.context;

    this.mount(
      new CreateDaySheet(body, {
        app: plugin.app,
        existing: plugin.data.customDays,
        onBack: () => this.showWeek(),
        onCreate: async (name, sets) => {
          const taken = new Set(plugin.data.templates.map((t) => t.id));
          plugin.settings.customDays = [
            ...plugin.settings.customDays,
            { id: makeDayId(name, taken), name, sets },
          ];
          await plugin.persistSettings();
          this.showWeek();
        },
        onRemove: async (day) => {
          plugin.settings.customDays = plugin.settings.customDays.filter(
            (d) => d.id !== day.id,
          );
          await plugin.persistSettings();
          this.showCreateDay();
        },
      }),
    );
  }

  private customCard(body: HTMLElement): CustomCard {
    return new CustomCard(body, {
      draft: this.draftFor(CUSTOM_TEMPLATE_ID),
      onOpen: () => this.showCustomSheet(),
      onDiscard: (draft) => this.confirmDiscard(draft),
    });
  }

  /**
   * The draft for a workout on the day it would be logged for.
   *
   * Only today's is surfaced on the week: a draft you backdated belongs to a
   * different day, and advertising it on this week's card would be a route into
   * editing the wrong session.
   */
  private draftFor(templateId: string): SessionDraft | null {
    return this.context.plugin.getDraft(templateId, formatIsoDate(today()));
  }

  /** Throwing away counted sets is worth one tap of friction. */
  private confirmDiscard(draft: SessionDraft): void {
    const { plugin } = this.context;
    const total = draftTotal(draft);

    const drop = () => {
      plugin.clearDraft(draft.templateId, draft.dateIso);
      this.showWeek();
    };

    if (total === 0) {
      drop();
      return;
    }

    new ConfirmModal(plugin.app, {
      title: "Discard this workout?",
      body: [
        `${total} ${total === 1 ? "set" : "sets"} counted so far. Nothing has been logged yet, so this cannot be undone.`,
      ],
      confirmText: "Discard",
      onConfirm: drop,
    }).open();
  }

  /** The build-it-yourself sheet: no prescribed rows, add what you trained. */
  private showCustomSheet(date?: CivilDate): void {
    this.showSheet(CUSTOM_TEMPLATE_ID, date);
  }

  private showActivitySheet(date?: CivilDate): void {
    const body = this.resetBody();
    if (!body) return;
    this.showMotivate(false);

    this.mount(
      new ActivitySheet(body, {
        title: "A different workout",
        templateId: OTHER_TEMPLATE_ID,
        activities: DEFAULT_ACTIVITIES,
        commitText: "Log it",
        date,
        draft: this.draftAt(OTHER_TEMPLATE_ID, date),
        ...this.sheetChrome(),
        onDraft: (draft, previousKey) => this.onDraft(draft, previousKey),
        // A four hour hike is not a light day either.
        duration: true,
        onCommit: (activity, note, when, minutes) =>
          this.commit({
            templateId: OTHER_TEMPLATE_ID,
            note,
            date: when,
            activity,
            minutes,
          }),
      }),
    );
  }

  /** What every sheet needs to draw its header and open the date picker. */
  private sheetChrome(): { app: App; weekStart: WeekDay; onBack: () => void } {
    const { plugin } = this.context;
    return {
      app: plugin.app,
      weekStart: plugin.settings.weekStart,
      onBack: () => this.showWeek(),
    };
  }

  private draftAt(templateId: string, date?: CivilDate): SessionDraft | null {
    return this.context.plugin.getDraft(
      templateId,
      formatIsoDate(date ?? today()),
    );
  }

  /**
   * Persists an edit, moving the draft if the sheet's date changed. Never
   * repaints: a rebuild here would destroy the sheet being typed into.
   */
  private onDraft(draft: SessionDraft, previousKey: string): void {
    const { plugin } = this.context;

    const [templateId, dateIso] = previousKey.split("|");
    if (dateIso && dateIso !== draft.dateIso) {
      plugin.clearDraft(templateId, dateIso);
    }
    plugin.saveDraft(draft);
  }

  private showSheet(templateId: string, date?: CivilDate): void {
    const body = this.resetBody();
    if (!body) return;
    this.showMotivate(false);

    const template = findTemplate(templateId, this.context.plugin.data.templates);
    if (!template) {
      this.showWeek();
      return;
    }

    // "A different workout" has its own sheet whichever route reaches it.
    if (template.kind === "other") {
      this.showActivitySheet(date);
      return;
    }

    // A cardio slot has no muscle groups, so steppers would be an empty list.
    // It picks an activity instead, and still fills its required slot.
    if (template.kind === "cardio") {
      this.mount(
        new ActivitySheet(body, {
          title: template.name,
          templateId,
          activities: CARDIO_ACTIVITIES,
          commitText: "Log it",
          date,
          draft: this.draftAt(templateId, date),
          ...this.sheetChrome(),
          duration: true,
          onDraft: (draft, previousKey) => this.onDraft(draft, previousKey),
          onCommit: (activity, note, when, minutes) =>
            this.commit({ templateId, note, date: when, activity, minutes }),
        }),
      );
      return;
    }

    const { data } = this.context.plugin;
    this.mount(
      new SessionSheet(body, {
        template,
        date,
        draft: this.draftAt(templateId, date),
        unit: data.weightUnit,
        // Resolved per call rather than captured, so backdating the sheet
        // compares against the workout that actually preceded it.
        lastLift: (liftId, on) => lastLift(data.sessions(), liftId, on),
        ...this.sheetChrome(),
        onDraft: (draft, previousKey) => this.onDraft(draft, previousKey),
        onCommit: (sets, note, when, lifts) =>
          this.commit({ templateId, sets, note, date: when, lifts }),
      }),
    );
  }

  private async commit(input: {
    templateId: string;
    sets?: Record<MuscleGroup, number>;
    lifts?: LiftSets;
    note: string;
    date: CivilDate;
    activity?: string;
    minutes?: number | null;
  }): Promise<void> {
    const { templateId, date } = input;
    const { data } = this.context.plugin;

    // Streak before the write, so an extension can be detected after it.
    const streakBefore = data.streaks().current;

    let record: SessionRecord;
    try {
      record = await data.commit({
        templateId,
        sets: input.sets ?? {},
        lifts: input.lifts,
        note: input.note,
        date,
        activity: input.activity,
        minutes: input.minutes ?? undefined,
      });
    } catch (error) {
      this.context.plugin.reportError(error);
      this.showWeek();
      return;
    }

    // The draft became a session, so it has nothing left to preserve.
    this.context.plugin.clearDraft(templateId, formatIsoDate(date));

    const week = data.weekState();
    const streaks = data.streaks();

    this.showWeek();
    this.celebrate(week, streaks, streakBefore);
    this.offerUndo(record);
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

  private offerUndo(record: SessionRecord): void {
    const { plugin } = this.context;

    const what = record.activity ?? countSets(record.totalSets);
    // A backdated session may land in a week the view is not showing, so the
    // toast is the only place that can say where it went.
    const when = isSameDate(record.date, today())
      ? ""
      : ` on ${formatShortDate(record.date)}`;

    this.mount(
      new UndoToast(this.context.viewEl, {
        message: `Logged ${what}${when}.`,
        onUndo: async () => {
          try {
            await plugin.data.undo(record);
          } catch (error) {
            plugin.reportError(error);
          }
          this.showWeek();
        },
      }),
    );
  }

  onunload(): void {
    this.bodyChildren = [];
    this.bodyEl = null;
    this.motivateEl = null;
    super.onunload();
  }
}
