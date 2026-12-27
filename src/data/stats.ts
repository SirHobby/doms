import {
  CivilDate,
  compareDates,
  dayIndexInWeek,
  daysInMonth,
  formatIsoDate,
  isInRange,
  monthLabel,
  today,
  weekdayLabels,
  weekKeyFor,
  type DateRange,
} from "./dates";
import type { SessionRecord } from "./types";
import { muscleLabel, muscleRank, partOf, type MuscleGroup } from "./muscles";
import { computeStreaks, planForWeek, type DeriveOptions } from "./week-state";
import { trackedTargets } from "./volume";

/**
 * Stats needs exactly what week derivation needs, so it is one shape rather than
 * two that have to be kept in step.
 */
export type StatsOptions = DeriveOptions;

/** What the selector on the Stats tab can show, in the order it shows them. */
export const STATS_RANGES = ["mtd", "ytd", "all"] as const;

export type StatsRange = (typeof STATS_RANGES)[number];

/** The current year. Not a setting: the tab opens here every time. */
export const DEFAULT_STATS_RANGE: StatsRange = "ytd";

/**
 * The days a range covers. Calendar dates, never weeks, so January 1 starts a
 * new year even in the middle of a training week.
 *
 * Month and year to date end today, which leaves out a note dated ahead. All
 * time stretches to include one, because "all" that skips a session is not all.
 */
export function rangeDates(
  range: StatsRange,
  history: readonly SessionRecord[],
  now: CivilDate = today(),
): DateRange {
  switch (range) {
    case "mtd":
      return { from: { ...now, day: 1 }, to: now };
    case "ytd":
      return { from: { year: now.year, month: 1, day: 1 }, to: now };
    case "all": {
      let from: CivilDate | null = null;
      let to = now;
      for (const { date } of history) {
        if (!from || compareDates(date, from) < 0) from = date;
        if (compareDates(date, to) > 0) to = date;
      }
      return { from: from ?? now, to };
    }
  }
}

/**
 * Private on purpose. Everything exported here takes the full history plus the
 * days to count, and does its own filtering, so no caller ever holds a filtered
 * list that it could hand to a streak by mistake.
 */
function sessionsWithin(
  history: readonly SessionRecord[],
  within: DateRange | null,
): readonly SessionRecord[] {
  if (!within) return history;
  return history.filter((session) => isInRange(session.date, within));
}

export interface StatsSummary {
  /** Sessions and sets inside the range asked for. */
  totalSessions: number;
  totalSets: number;
  /** Always read from the full history, whatever the range. */
  currentStreak: number;
  bestStreak: number;
}

/**
 * The headline numbers. Pass every session there is and say which days to count
 * with `within`; never pass a list that is already filtered.
 *
 * Streaks ignore `within`. They are counted in whole weeks, and a range starts
 * on a date: cutting history at January 1 would leave half of the week that
 * straddles New Year, and reset everyone's streak along with it.
 */
export function summarize(
  history: readonly SessionRecord[],
  options: StatsOptions,
  now: CivilDate = today(),
  within: DateRange | null = null,
): StatsSummary {
  const streaks = computeStreaks(history, options, now);
  const counted = sessionsWithin(history, within);
  let totalSets = 0;
  for (const session of counted) totalSets += session.totalSets;

  return {
    totalSessions: counted.length,
    totalSets,
    currentStreak: streaks.current,
    bestStreak: streaks.best,
  };
}

/** One square in the activity calendar. */
export interface DayCell {
  date: CivilDate;
  dateIso: string;
  sets: number;
  /** Minutes recorded across the day's sessions. 0 when none carried any. */
  minutes: number;
  sessions: SessionRecord[];
  /**
   * 0-4. A day with a session always scores at least 1, so "a different
   * workout" (which logs no sets) still shows up as activity.
   */
  level: 0 | 1 | 2 | 3 | 4;
}

/** Five buckets for the fill ramp. Level 0 is a day with nothing logged. */
export function intensityLevel(sets: number): 0 | 1 | 2 | 3 | 4 {
  if (sets <= 0) return 0;
  if (sets <= 6) return 1;
  if (sets <= 12) return 2;
  if (sets <= 18) return 3;
  return 4;
}

/**
 * Intensity from time rather than sets.
 *
 * Cardio logs no sets, so scoring a day on set count alone painted four hours
 * on a bike the same faint square as a ten minute walk. Duration is what makes
 * a conditioning day legible, and the thresholds are the ones people actually
 * think in: half an hour is light, an hour is a full day.
 */
export function durationLevel(minutes: number): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  if (minutes <= 30) return 1;
  if (minutes < 45) return 2;
  if (minutes < 60) return 3;
  return 4;
}

/**
 * A day is as heavy as the heaviest thing in it. Squats in the morning and an
 * easy walk in the evening is a squat day, not an average of the two.
 */
export function dayLevel(sets: number, minutes: number): 0 | 1 | 2 | 3 | 4 {
  return Math.max(intensityLevel(sets), durationLevel(minutes)) as
    | 0
    | 1
    | 2
    | 3
    | 4;
}

export interface MonthGrid {
  year: number;
  /** 1-12. */
  month: number;
  label: string;
  /** Weekday headers, ordered by the configured week start. */
  weekdays: string[];
  /**
   * Exactly enough whole weeks to cover the month. Days outside it are null so
   * the 1st lands under the right weekday.
   */
  cells: Array<DayCell | null>;
  /** Sessions logged in this month. */
  sessionCount: number;
  totalSets: number;
}

/**
 * One calendar month of activity. Cells are a fixed size and differ only in
 * fill, so the grid reads as a calendar rather than a bar chart.
 */
export function buildMonth(
  sessions: readonly SessionRecord[],
  year: number,
  month: number,
  options: StatsOptions,
): MonthGrid {
  const { weekStart } = options;

  const byDay = new Map<string, SessionRecord[]>();
  for (const session of sessions) {
    const list = byDay.get(session.dateIso);
    if (list) list.push(session);
    else byDay.set(session.dateIso, [session]);
  }

  const total = daysInMonth(year, month);
  const lead = dayIndexInWeek({ year, month, day: 1 }, weekStart);

  const cells: Array<DayCell | null> = Array.from({ length: lead }, () => null);
  let sessionCount = 0;
  let totalSets = 0;

  for (let day = 1; day <= total; day++) {
    const date: CivilDate = { year, month, day };
    const dateIso = formatIsoDate(date);
    const daySessions = byDay.get(dateIso) ?? [];

    let sets = 0;
    let minutes = 0;
    for (const session of daySessions) {
      sets += session.totalSets;
      minutes += session.minutes ?? 0;
    }

    sessionCount += daySessions.length;
    totalSets += sets;

    cells.push({
      date,
      dateIso,
      sets,
      minutes,
      sessions: daySessions,
      // A logged day always shows, even with no sets and no duration behind it.
      level:
        daySessions.length === 0
          ? 0
          : (Math.max(1, dayLevel(sets, minutes)) as 1 | 2 | 3 | 4),
    });
  }

  // Pad to whole weeks so the grid never has a ragged last row.
  while (cells.length % 7 !== 0) cells.push(null);

  return {
    year,
    month,
    label: monthLabel(year, month),
    weekdays: weekdayLabels(weekStart),
    cells,
    sessionCount,
    totalSets,
  };
}

/** One tracked body part's progress toward this week's derived target. */
export interface WeeklySetRow {
  muscle: MuscleGroup;
  label: string;
  done: number;
  target: number;
}

/** A body part logged this week that carries no target. */
export interface WeeklyExtraRow {
  muscle: MuscleGroup;
  label: string;
  sets: number;
}

export interface WeeklySets {
  weekKey: string;
  /** Tracked body parts the week's plan asks for. Always rendered, even at zero. */
  tracked: WeeklySetRow[];
  /**
   * Everything else that was actually logged: abs, rehab work, and any tracked
   * group added as an extra on a plan that does not program it. Counts only,
   * never a bar — there is no goal to be short of.
   */
  extra: WeeklyExtraRow[];
}

/**
 * Sets completed against the weekly target, per body part, for the current week.
 *
 * This replaced a hit rate stat that was binary per muscle: you were inside the
 * band or you were not, so every bar was empty or full and nothing moved when
 * you logged a set. A proportion gives the page a reason to exist mid-week.
 *
 * The week is scored against the plan it was actually logged under, so switching
 * routines does not retroactively change what this week was asking for.
 *
 * A finer body part fills the bar of the one it belongs to, and is then left out
 * of the list under the bars: the same sets in both would read as done twice.
 */
export function weeklySets(
  sessions: readonly SessionRecord[],
  options: StatsOptions,
  now: CivilDate = today(),
): WeeklySets {
  const { weekStart, templates, plan } = options;
  const weekKey = weekKeyFor(now, weekStart);

  const delivered: Record<MuscleGroup, number> = {};
  for (const session of sessions) {
    if (session.weekKey !== weekKey) continue;
    for (const [muscle, count] of Object.entries(session.sets)) {
      delivered[muscle] = (delivered[muscle] ?? 0) + count;
    }
  }

  const weekPlan = planForWeek(weekKey, sessions, plan);
  const targets = trackedTargets(weekPlan, templates);

  const targeted = new Set(targets.map((t) => t.muscle));
  /** Which bar these sets fill, if any. */
  const barFor = (muscle: MuscleGroup): MuscleGroup | null => {
    if (targeted.has(muscle)) return muscle;
    const whole = partOf(muscle);
    return whole && targeted.has(whole) ? whole : null;
  };

  const tracked: WeeklySetRow[] = targets.map((t) => ({
    muscle: t.muscle,
    label: muscleLabel(t.muscle),
    done: Object.entries(delivered)
      .filter(([muscle]) => barFor(muscle) === t.muscle)
      .reduce((sum, [, sets]) => sum + sets, 0),
    target: t.target,
  }));

  // Anything logged that no bar accounts for. Rendering a row per untracked
  // body part regardless would mean twenty empty rows saying nothing.
  const extra: WeeklyExtraRow[] = Object.entries(delivered)
    .filter(([muscle, sets]) => sets > 0 && barFor(muscle) === null)
    .map(([muscle, sets]) => ({ muscle, label: muscleLabel(muscle), sets }))
    .sort((a, b) => muscleRank(a.muscle) - muscleRank(b.muscle));

  return { weekKey, tracked, extra };
}

export interface MuscleTotal {
  muscle: MuscleGroup;
  label: string;
  sets: number;
  /** Different days it was trained on. Two sessions in a day are one day. */
  days: number;
  last: CivilDate;
}

/**
 * Sets per muscle, biggest first, ties in alphabetical order of the id. All
 * time unless `within` narrows it.
 */
export function cumulativeVolume(
  history: readonly SessionRecord[],
  within: DateRange | null = null,
): MuscleTotal[] {
  const totals = new Map<MuscleGroup, { sets: number; dates: Set<string>; last: CivilDate }>();
  for (const { date, dateIso, sets } of sessionsWithin(history, within)) {
    for (const [muscle, count] of Object.entries(sets)) {
      let total = totals.get(muscle);
      if (!total) {
        total = { sets: 0, dates: new Set(), last: date };
        totals.set(muscle, total);
      }
      total.sets += count;
      total.dates.add(dateIso);
      if (compareDates(date, total.last) > 0) total.last = date;
    }
  }

  return [...totals]
    .map(([muscle, { sets, dates, last }]) => ({
      muscle,
      label: muscleLabel(muscle),
      sets,
      days: dates.size,
      last,
    }))
    .sort((a, b) => b.sets - a.sets || a.muscle.localeCompare(b.muscle));
}
