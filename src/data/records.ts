import {
  compareDates,
  daysBetween,
  isInRange,
  today,
  type CivilDate,
  type DateRange,
} from "./dates";
import { activitiesOf, activityLabel, type LoggedActivity } from "./activities";
import { isTracked, partOf, trackedMuscles, type MuscleGroup } from "./muscles";
import { cumulativeVolume, rangeDates, type MuscleTotal } from "./stats";
import type { SessionRecord } from "./types";

/** How many rows the two short lists show at most. */
export const SHORT_LIST = 5;

/** One of the main body parts, with how long it has been waiting. */
export interface NeglectedPart {
  muscle: MuscleGroup;
  label: string;
  /**
   * Sets inside the range, finer body parts included: rear delts are upper back
   * work. Can be zero, which is the row most worth seeing.
   */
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
  const worked = wholeParts(totals);
  const taken = new Set(top.map((total) => total.muscle));

  // Up to today: a note dated ahead is a plan, and has not ended any gap yet.
  const { from } = rangeDates("all", history, now);
  const ever = wholeParts(cumulativeVolume(history, { from, to: now }));

  return trackedMuscles()
    .filter((part) => !taken.has(part.id))
    .map((part) => {
      const trained = ever.get(part.id)?.last;
      return {
        muscle: part.id,
        label: part.label,
        sets: worked.get(part.id)?.sets ?? 0,
        daysSince: trained ? daysBetween(trained, now) : null,
      };
    })
    .sort((a, b) => a.sets - b.sets || waited(b) - waited(a))
    .slice(0, SHORT_LIST);
}

/**
 * Totals with every finer body part added to the one it belongs to.
 *
 * Only for asking how a main body part is doing. The finer ones are folded away
 * here, so nothing that lists or adds up body parts may read this: Top 5 and the
 * full records use the plain totals, where each set is counted once.
 */
function wholeParts(
  totals: readonly MuscleTotal[],
): Map<MuscleGroup, { sets: number; last: CivilDate }> {
  const out = new Map<MuscleGroup, { sets: number; last: CivilDate }>();
  for (const { muscle, sets, last } of totals) {
    const whole = partOf(muscle) ?? muscle;
    const seen = out.get(whole);
    out.set(whole, {
      sets: (seen?.sets ?? 0) + sets,
      last: seen && compareDates(seen.last, last) > 0 ? seen.last : last,
    });
  }
  return out;
}

/** Never trained is the longest wait there is. */
function waited(part: NeglectedPart): number {
  return part.daysSince ?? Number.MAX_SAFE_INTEGER;
}

/**
 * The activities a session records, by the name they go by now and each with its
 * own time: an hour of yoga after a half hour walk is not ninety minutes of both.
 */
function activitiesIn(session: SessionRecord): LoggedActivity[] {
  return activitiesOf(session).map(({ name, minutes }) => ({
    name: activityLabel(name),
    minutes,
  }));
}

/**
 * Every session with an activity, whichever kind of workout it was part of,
 * merged so that "Hike" and "hike " are one thing you do.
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
    for (const { name: label, minutes } of activitiesIn(session)) {
      const key = label.toLowerCase();
      let total = totals.get(key);
      if (!total) {
        total = { label, sessions: 0, timed: 0, minutes: 0, last: session.date };
        totals.set(key, total);
      }
      total.sessions++;
      if (minutes !== null) {
        total.timed++;
        total.minutes += minutes;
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
