import {
  compareDates,
  daysBetween,
  isInRange,
  today,
  type CivilDate,
  type DateRange,
} from "./dates";
import { isTracked, trackedMuscles, type MuscleGroup } from "./muscles";
import { cumulativeVolume, rangeDates, type MuscleTotal } from "./stats";
import type { SessionRecord } from "./types";

/** How many rows the two short lists show at most. */
export const SHORT_LIST = 5;

/** One of the main body parts, with how long it has been waiting. */
export interface NeglectedPart {
  muscle: MuscleGroup;
  label: string;
  /** Sets inside the range. Can be zero, which is the row most worth seeing. */
  sets: number;
  /**
   * Days since it was last trained, whatever the range: a month that has only
   * just begun should not claim you have never done legs. Null if you have not.
   */
  daysSince: number | null;
}

/** Everything logged under one activity name, e.g. "Pickleball". */
export interface ActivityTotal {
  /** Spelled the way it was most recently. */
  label: string;
  sessions: number;
  /** Sessions that recorded a duration. The rest are unknown, not zero. */
  timed: number;
  /** Minutes across the timed sessions. */
  minutes: number;
  last: CivilDate;
}

/**
 * Sets and minutes stay in separate lists and are never added up or ranked
 * against each other: there is no rate at which a hike becomes squats.
 */
export interface TrainingRecords {
  /** Most sets first. Any body part can be here, custom ones included. */
  top: MuscleTotal[];
  /** Fewest sets first, main body parts only, never one that is in `top`. */
  bottom: NeglectedPart[];
  /** Every body part logged, in two groups. Between them, all of the sets. */
  main: MuscleTotal[];
  accessory: MuscleTotal[];
  activities: ActivityTotal[];
}

/**
 * What was trained over a range, as two short lists and the whole of it.
 *
 * Pass every session there is, and the days to count as `within`, as everywhere
 * else in Stats. The gaps in `bottom` need the full history to be true.
 */
export function trainingRecords(
  history: readonly SessionRecord[],
  within: DateRange,
  now: CivilDate = today(),
): TrainingRecords {
  const totals = cumulativeVolume(history, within);
  const top = totals.slice(0, SHORT_LIST);
  return {
    top,
    bottom: leastTrained(history, totals, top, now),
    main: totals.filter((total) => isTracked(total.muscle)),
    // Core and ids the plugin has never heard of land here rather than nowhere.
    accessory: totals.filter((total) => !isTracked(total.muscle)),
    activities: activityTotals(history, within),
  };
}

/**
 * Only the main body parts qualify. Anything can be logged once, so with rehab
 * and custom entries included, one rotator cuff session would hold the last
 * place for good and the list would never say anything useful.
 *
 * Ties go to whichever has waited longest, never trained first, then to the
 * order of the body part list.
 */
function leastTrained(
  history: readonly SessionRecord[],
  totals: readonly MuscleTotal[],
  top: readonly MuscleTotal[],
  now: CivilDate,
): NeglectedPart[] {
  const sets = new Map(totals.map((total) => [total.muscle, total.sets]));
  const taken = new Set(top.map((total) => total.muscle));

  // Up to today: a note dated ahead is a plan, and has not ended any gap yet.
  const { from } = rangeDates("all", history, now);
  const last = new Map(
    cumulativeVolume(history, { from, to: now }).map((total) => [
      total.muscle,
      total.last,
    ]),
  );

  return trackedMuscles()
    .filter((part) => !taken.has(part.id))
    .map((part) => {
      const trained = last.get(part.id);
      return {
        muscle: part.id,
        label: part.label,
        sets: sets.get(part.id) ?? 0,
        daysSince: trained ? daysBetween(trained, now) : null,
      };
    })
    .sort((a, b) => a.sets - b.sets || waited(b) - waited(a))
    .slice(0, SHORT_LIST);
}

/** Never trained is the longest wait there is. */
function waited(part: NeglectedPart): number {
  return part.daysSince ?? Number.MAX_SAFE_INTEGER;
}

/**
 * The activities a session records. The one place that knows how they are
 * stored: a note with sets and an activity counts in both halves already, and
 * a note with several activities only has to return them all from here.
 */
function activitiesIn(session: SessionRecord): string[] {
  const name = session.activity?.trim();
  return name ? [name] : [];
}

/**
 * Every session with an activity, from a cardio slot or a different workout
 * alike, merged so that "Hike" and "hike " are one thing you do.
 *
 * Most sessions first, then most recent, then by name.
 */
function activityTotals(
  history: readonly SessionRecord[],
  within: DateRange,
): ActivityTotal[] {
  const totals = new Map<string, ActivityTotal>();

  for (const session of history) {
    if (!isInRange(session.date, within)) continue;
    for (const label of activitiesIn(session)) {
      const key = label.toLowerCase();
      let total = totals.get(key);
      if (!total) {
        total = { label, sessions: 0, timed: 0, minutes: 0, last: session.date };
        totals.set(key, total);
      }
      total.sessions++;
      if (session.minutes !== null) {
        total.timed++;
        total.minutes += session.minutes;
      }
      if (compareDates(session.date, total.last) >= 0) {
        total.last = session.date;
        total.label = label;
      }
    }
  }

  return [...totals.values()].sort(
    (a, b) =>
      b.sessions - a.sessions ||
      compareDates(b.last, a.last) ||
      a.label.localeCompare(b.label),
  );
}
