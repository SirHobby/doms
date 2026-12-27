import {
  addDays,
  CivilDate,
  compareDates,
  daysLeftInWeek,
  endOfWeek,
  formatIsoDate,
  startOfWeek,
  today,
  weekKeyFor,
  WeekDay,
} from "./dates";
import {
  clampCustomSessions,
  findPlan,
  isCustomPlan,
  planTemplates,
  slotCount,
  type Plan,
} from "./plans";
import { activitiesOf } from "./activities";
import { describeWorkout, withActivities } from "./workout";
import { CUSTOM_TEMPLATE_ID, MuscleGroup, Template } from "./templates";
import type { SessionRecord, SlotState, StreakState, WeekState } from "./types";

export interface DeriveOptions {
  weekStart: WeekDay;
  templates: readonly Template[];
  /**
   * The routine in force now. It lays out the week's slots. How many days the
   * week asks for comes from the plan it was run under, see `planForWeek`.
   */
  plan: Plan;
  /** Target days on the custom plan, which has no slots to take it from. */
  customSessions: number;
}

/**
 * Does a day with only "a different workout" on it (a hike, basketball) count
 * as trained? The rule is "did you log a workout that day", so yes. These are
 * older notes, `template: other`; a hike logged now is a custom workout.
 *
 * This is the only place that decides. Set it to false and those workouts are
 * still logged and listed, but their day stops counting.
 */
const DIFFERENT_WORKOUT_COUNTS: boolean = true;

/**
 * The days that count: distinct dates with at least one workout, whatever the
 * workout was. Dates rather than sessions, so training twice in a day is one
 * day, and turning up is what is measured rather than following the plan.
 */
function trainedDays(
  sessions: readonly SessionRecord[],
  templates: readonly Template[],
): Set<string> {
  const ignored = new Set(
    DIFFERENT_WORKOUT_COUNTS
      ? []
      : templates.filter((t) => t.kind === "other").map((t) => t.id),
  );
  return new Set(
    sessions.filter((s) => !ignored.has(s.templateId)).map((s) => s.dateIso),
  );
}

/**
 * How far along a week is, and whether it is complete.
 *
 * The one judge of both. The Week tab and the streak read it, so a week cannot
 * look finished on the page and still break the streak.
 *
 * The plan supplies nothing but the target: its number of slots, or the user's
 * own number on the custom routine. That number is the setting as it stands
 * today, not one stamped per week: it is changed deliberately, and a history
 * that disagreed with the setting in front of you would be harder to explain
 * than one that moves with it.
 */
function weekProgress(
  weekKey: string,
  sessions: readonly SessionRecord[],
  options: DeriveOptions,
): Pick<WeekState, "requiredDone" | "requiredTotal" | "complete"> {
  const plan = planForWeek(weekKey, sessions, options.plan);
  // Clamped here as well as in settings: above seven no week could be finished.
  const target = isCustomPlan(plan)
    ? clampCustomSessions(options.customSessions)
    : plan.slots.length;
  const days = trainedDays(
    sessions.filter((s) => s.weekKey === weekKey),
    options.templates,
  ).size;

  return {
    // Extra days never raise the bar, so they never read as "8 of 7" either.
    requiredDone: Math.min(days, target),
    requiredTotal: target,
    complete: target > 0 && days >= target,
  };
}

/**
 * Derives everything the Week tab needs from the raw session list.
 *
 * Two separate questions. Slots answer "what is next": a session fills a slot
 * of its own template, so a push replaced by a rehab day stays open. Progress
 * answers "how is the week going", and that is days trained (`weekProgress`).
 *
 * The `slot` field written to frontmatter is for external queries (Dataview,
 * Bases). It is deliberately *not* trusted here: required/bonus is recomputed
 * so that hand-edited notes, or notes moved between weeks, still produce a
 * coherent week.
 */
export function deriveWeekState(
  sessions: readonly SessionRecord[],
  date: CivilDate,
  options: DeriveOptions,
): WeekState {
  const { weekStart, templates, plan } = options;
  const weekKey = weekKeyFor(date, weekStart);
  const required = planTemplates(plan, templates);

  const all = sessions.filter((s) => s.weekKey === weekKey);
  const otherIds = new Set(
    templates.filter((t) => t.kind === "other").map((t) => t.id),
  );
  const otherSessions = all.filter((s) => otherIds.has(s.templateId));
  const inWeek = all.filter((s) => !otherIds.has(s.templateId));

  const progress = weekProgress(weekKey, sessions, options);

  if (isCustomPlan(plan)) {
    return customWeekState(inWeek, otherSessions, date, options, progress);
  }

  const claimed = new Set<string>();
  const seen = new Map<string, number>();

  const slots: SlotState[] = required.map((template) => {
    // Sessions fill slots of their template in order, so a plan asking for two
    // push days is satisfied by two push sessions rather than one plus a bonus.
    const session =
      inWeek.find(
        (s) => s.templateId === template.id && !claimed.has(s.file.path),
      ) ?? null;
    if (session) claimed.add(session.file.path);

    const occurrence = (seen.get(template.id) ?? 0) + 1;
    seen.set(template.id, occurrence);
    const repeats = slotCount(plan, template.id);

    return {
      templateId: template.id,
      // "Push 1" and "Push 2" only when the plan actually asks for both.
      name: slotName(
        repeats > 1 ? `${template.name} ${occurrence}` : template.name,
        template,
        session,
      ),
      done: session !== null,
      session,
    };
  });

  const bonusSessions = inWeek.filter((s) => !claimed.has(s.file.path));

  const volume: Record<MuscleGroup, number> = {};
  let totalSets = 0;
  for (const session of inWeek) {
    for (const [muscle, count] of Object.entries(session.sets)) {
      volume[muscle] = (volume[muscle] ?? 0) + count;
      totalSets += count;
    }
  }

  return {
    weekKey,
    startIso: formatIsoDate(startOfWeek(date, weekStart)),
    endIso: formatIsoDate(endOfWeek(date, weekStart)),
    daysLeft: daysLeftInWeek(date, weekStart),
    slots,
    ...progress,
    bonusSessions,
    otherSessions,
    // Either way of being done. Someone who fits seven sessions into six days
    // has nothing left to tap, and still needs a way to log a seventh day.
    bonusUnlocked: progress.complete || slots.every((s) => s.done),
    volume,
    totalSets,
  };
}

/**
 * A push day with a bike ride on the end is "Push & bike ride". A cardio slot is
 * an activity already, so its name says enough.
 */
function slotName(
  name: string,
  template: Template,
  session: SessionRecord | null,
): string {
  if (!session || template.kind === "cardio") return name;
  return withActivities(name, session, template.activities);
}

/**
 * A readable name for a logged session.
 *
 * Custom workouts carry no stored name, so they are described by what is in them
 * — "Chest & shoulders" rather than five identical "Custom workout" rows. Cardio
 * and other activity are described the same way. A day with a name goes by it.
 *
 * An activity never stands in for the sets logged beside it. Both show.
 */
export function sessionLabel(
  session: SessionRecord,
  templates: readonly Template[],
): string {
  const template = templates.find((t) => t.id === session.templateId);
  const named =
    template?.kind === "strength" && template.id !== CUSTOM_TEMPLATE_ID;
  if (named) return withActivities(template.name, session, template.activities);

  const did = activitiesOf(session).map((entry) => entry.name);
  if (did.length === 0 && template) {
    if (template.id !== CUSTOM_TEMPLATE_ID) return template.name;
  }
  return describeWorkout(session.sets, did);
}

/**
 * The custom routine's week.
 *
 * There are no slots to match sessions against, so `slots` is simply the week's
 * workouts in order, one each, and whatever does not fit is a bonus. It lists
 * sessions while the progress counts days: two workouts on one day are both on
 * the page and still one day.
 */
function customWeekState(
  inWeek: readonly SessionRecord[],
  otherSessions: readonly SessionRecord[],
  date: CivilDate,
  options: DeriveOptions,
  progress: ReturnType<typeof weekProgress>,
): WeekState {
  const { weekStart, templates } = options;
  const listed = progress.requiredTotal;

  const ordered = [...inWeek].sort((a, b) => compareDates(a.date, b.date));

  const slots: SlotState[] = [];
  for (let i = 0; i < listed; i++) {
    const session = ordered[i] ?? null;
    slots.push({
      templateId: session?.templateId ?? CUSTOM_TEMPLATE_ID,
      name: session ? sessionLabel(session, templates) : `Workout ${i + 1}`,
      done: session !== null,
      session,
    });
  }

  const volume: Record<MuscleGroup, number> = {};
  let totalSets = 0;
  for (const session of ordered) {
    for (const [muscle, count] of Object.entries(session.sets)) {
      volume[muscle] = (volume[muscle] ?? 0) + count;
      totalSets += count;
    }
  }

  return {
    weekKey: weekKeyFor(date, weekStart),
    startIso: formatIsoDate(startOfWeek(date, weekStart)),
    endIso: formatIsoDate(endOfWeek(date, weekStart)),
    daysLeft: daysLeftInWeek(date, weekStart),
    slots,
    ...progress,
    bonusSessions: ordered.slice(listed),
    otherSessions: [...otherSessions],
    // Nothing to unlock: the custom routine offers one way to log and it is
    // available from the first session of the week.
    bonusUnlocked: false,
    volume,
    totalSets,
  };
}

/**
 * The plan a given week was actually run under.
 *
 * Sessions carry the plan in force when they were logged, so switching routines
 * does not retroactively rewrite whether past weeks were complete. Where the
 * sessions in a week disagree — a switch mid-week — the plan the majority were
 * logged under wins. Weeks with nothing logged, or notes predating plans, fall
 * back to the current one.
 */
export function planForWeek(
  weekKey: string,
  sessions: readonly SessionRecord[],
  fallback: Plan,
): Plan {
  const counts = new Map<string, number>();
  for (const session of sessions) {
    if (session.weekKey !== weekKey || !session.planId) continue;
    counts.set(session.planId, (counts.get(session.planId) ?? 0) + 1);
  }
  if (counts.size === 0) return fallback;

  let best = fallback.id;
  let bestCount = -1;
  for (const [id, count] of counts) {
    if (count > bestCount) {
      best = id;
      bestCount = count;
    }
  }
  return findPlan(best);
}

/**
 * Streaks count weeks that reached their target days, never consecutive days: a
 * day based streak would punish the rest days the plan requires (spec §2).
 */
export function computeStreaks(
  sessions: readonly SessionRecord[],
  options: DeriveOptions,
  now: CivilDate = today(),
): StreakState {
  const { weekStart } = options;
  const complete = completeWeekKeys(sessions, options);

  if (complete.size === 0) return { current: 0, best: 0 };

  const thisWeekStart = startOfWeek(now, weekStart);

  // Current streak. The in-progress week counts if it is already done, but an
  // unfinished one does not break the run — there is still time.
  let current = 0;
  let cursor = complete.has(weekKeyFor(thisWeekStart, weekStart))
    ? thisWeekStart
    : addDays(thisWeekStart, -7);

  while (complete.has(weekKeyFor(cursor, weekStart))) {
    current++;
    cursor = addDays(cursor, -7);
  }

  // Best streak: walk forward from the earliest logged week so that gaps
  // between weeks with no sessions at all correctly break the run.
  const earliest = sessions.reduce<CivilDate>(
    (min, s) => (compareDates(s.date, min) < 0 ? s.date : min),
    sessions[0].date,
  );

  let best = 0;
  let run = 0;
  let walk = startOfWeek(earliest, weekStart);
  while (compareDates(walk, thisWeekStart) <= 0) {
    if (complete.has(weekKeyFor(walk, weekStart))) {
      run++;
      best = Math.max(best, run);
    } else {
      run = 0;
    }
    walk = addDays(walk, 7);
  }

  return { current, best: Math.max(best, current) };
}

/**
 * Each week is judged against the plan it was logged under, so switching
 * routines never invalidates a week that was genuinely completed.
 */
function completeWeekKeys(
  sessions: readonly SessionRecord[],
  options: DeriveOptions,
): Set<string> {
  // Grouped once, so a long history is not scanned again for every week in it.
  const byWeek = new Map<string, SessionRecord[]>();
  for (const session of sessions) {
    const week = byWeek.get(session.weekKey);
    if (week) week.push(session);
    else byWeek.set(session.weekKey, [session]);
  }

  const complete = new Set<string>();
  for (const [weekKey, week] of byWeek) {
    if (weekProgress(weekKey, week, options).complete) complete.add(weekKey);
  }
  return complete;
}
