import {
  convertWeight,
  formatWeight,
  roundToPlates,
  type WeightUnit,
} from "../settings/units";
import {
  compareDates,
  formatShortDate,
  isInRange,
  type CivilDate,
  type DateRange,
} from "./dates";
import { findMainLift, isMainLiftId, MAIN_LIFTS, type MainLiftId } from "./templates";
import type { LiftSets, SessionRecord } from "./types";

/**
 * Reading and summarising main lift history.
 *
 * Pure functions over the session list, exactly like week-state and stats: the
 * vault is the database, so there is no lift index to keep in step.
 */

/** Consecutive sets at the same weight, collapsed. */
export interface LiftGroup {
  weight: number;
  count: number;
}

export interface LiftEntry {
  date: CivilDate;
  dateIso: string;
  /** One weight per set, in the order they were done. */
  weights: number[];
  /** Heaviest single set. The number a lifter actually cares about. */
  topSet: number;
  /** Sum of the weights. A crude but honest measure of the day's work. */
  volume: number;
  sets: number;
  unit: WeightUnit;
}

/**
 * Lift weights arriving from outside the app: note frontmatter, or a draft read
 * back out of data.json. Both are hand-editable text, so both get the same
 * validation — an unknown lift id, a negative weight or a string where an array
 * belongs is dropped rather than repaired.
 *
 * Shared deliberately. Two copies of this drifted once already: the note parser
 * rounded to two decimals and the draft did not, so a weight typed on the sheet
 * could change the moment it was committed.
 */
export function normalizeLiftSets(raw: unknown): LiftSets {
  const out: LiftSets = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isMainLiftId(key) || !Array.isArray(value)) continue;

    const weights: number[] = [];
    for (const entry of value) {
      const weight = typeof entry === "number" ? entry : Number(entry);
      if (!Number.isFinite(weight) || weight <= 0) continue;
      // Past four digits it is a slip in a hand edited note, not a barbell.
      weights.push(Math.min(9999, Math.round(weight * 100) / 100));
    }
    if (weights.length > 0) out[key] = weights;
  }
  return out;
}

/** How many sets these lifts account for. A lift set is a set like any other. */
export function liftSetCount(lifts: LiftSets): number {
  let total = 0;
  for (const weights of Object.values(lifts)) total += weights.length;
  return total;
}

/**
 * Runs of equal weight, so five sets read as "2 x 135, 3 x 185" rather than as
 * five separate numbers. Consecutive runs only — a 135/185/135 ramp back down
 * stays three groups, because that is what happened.
 */
export function groupSets(weights: readonly number[]): LiftGroup[] {
  const groups: LiftGroup[] = [];
  for (const weight of weights) {
    const last = groups[groups.length - 1];
    if (last && last.weight === weight) last.count++;
    else groups.push({ weight, count: 1 });
  }
  return groups;
}

/** "2 x 145 lb, 2 x 225 lb" — the line shown above a lift card. */
export function formatLiftSets(
  weights: readonly number[],
  unit: WeightUnit,
): string {
  return groupSets(weights)
    .map((group) =>
      group.count > 1
        ? `${group.count} x ${formatWeight(group.weight, unit)}`
        : formatWeight(group.weight, unit),
    )
    .join(", ");
}

function toEntry(session: SessionRecord, weights: number[]): LiftEntry {
  let volume = 0;
  let topSet = 0;
  for (const weight of weights) {
    volume += weight;
    if (weight > topSet) topSet = weight;
  }
  return {
    date: session.date,
    dateIso: session.dateIso,
    weights,
    topSet,
    volume,
    sets: weights.length,
    unit: session.liftUnit,
  };
}

/**
 * Every session that logged this lift, oldest first. Two sessions on one day
 * stay separate entries — they were two trips to the gym.
 */
export function liftHistory(
  sessions: readonly SessionRecord[],
  liftId: string,
): LiftEntry[] {
  const entries: LiftEntry[] = [];
  for (const session of sessions) {
    const weights = session.lifts[liftId];
    if (!weights || weights.length === 0) continue;
    entries.push(toEntry(session, [...weights]));
  }
  return entries.sort(
    (a, b) => compareDates(a.date, b.date) || a.dateIso.localeCompare(b.dateIso),
  );
}

/**
 * The most recent time this lift was trained, optionally ignoring anything on
 * or after `before` — which is how a backdated session is compared against the
 * workout that actually preceded it rather than against a later one.
 */
export function lastLift(
  sessions: readonly SessionRecord[],
  liftId: string,
  before?: CivilDate,
): LiftEntry | null {
  const history = liftHistory(sessions, liftId);
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    if (before && compareDates(entry.date, before) >= 0) continue;
    return entry;
  }
  return null;
}

/**
 * "Last workout, Mon 1 Sep: 2 x 145 lb, 2 x 225 lb" — or null when there is no
 * history yet, which the card renders as its own line rather than as an empty
 * one.
 */
export function describeLastLift(entry: LiftEntry | null): string | null {
  if (!entry) return null;
  return `Last workout, ${formatShortDate(entry.date)}: ${formatLiftSets(entry.weights, entry.unit)}`;
}

/**
 * The weight to put in the box for the first set of a new session: whatever
 * the first set was last time. Lifters ramp from the same place most weeks, so
 * this is right more often than the top set would be.
 *
 * In the unit being logged now. Last time's number carried over as it stands
 * would offer 225 kg to someone who lifted 225 lb, one tap from being logged.
 */
export function prefillWeight(
  entry: LiftEntry | null,
  unit: WeightUnit,
): number | null {
  const first = entry?.weights[0];
  if (!entry || first === undefined) return null;
  if (entry.unit === unit) return first;
  return roundToPlates(convertWeight(first, entry.unit, unit), unit);
}

/** Every weight in a set of lifts, in another unit. */
export function convertLiftSets(
  lifts: LiftSets,
  from: WeightUnit,
  to: WeightUnit,
): LiftSets {
  return Object.fromEntries(
    Object.entries(lifts).map(([id, weights]) => [
      id,
      weights.map((weight) => convertWeight(weight, from, to)),
    ]),
  );
}

/** The entry as it would read had it been logged in `unit`. */
function entryIn(entry: LiftEntry, unit: WeightUnit): LiftEntry {
  if (entry.unit === unit) return entry;
  const convert = (weight: number) => convertWeight(weight, entry.unit, unit);
  return {
    ...entry,
    weights: entry.weights.map(convert),
    topSet: convert(entry.topSet),
    volume: convert(entry.volume),
    unit,
  };
}

/** A target bar weight per main lift. Absent means no goal has been set. */
export type LiftGoals = Partial<Record<MainLiftId, number>>;

/** Goals are bare numbers in the current unit, so they move when it does. */
export function convertGoals(
  goals: LiftGoals,
  from: WeightUnit,
  to: WeightUnit,
): LiftGoals {
  const out: LiftGoals = {};
  for (const { id } of MAIN_LIFTS) {
    const goal = goals[id];
    if (goal !== undefined) out[id] = convertWeight(goal, from, to);
  }
  return out;
}

/**
 * One lift, read over a range. What you did in the range (entries, sessions,
 * totalSets, averageWeight) follows it. What you are capable of (best, latest,
 * change, toGoal) is always read from the full history, because a PR set last
 * year is still your PR.
 */
export interface LiftSummary {
  id: MainLiftId;
  name: string;
  short: string;
  unit: WeightUnit;
  /** Only the sessions in the range. Empty does not mean never lifted. */
  entries: LiftEntry[];
  sessions: number;
  totalSets: number;
  /** Heaviest set ever recorded. */
  best: number;
  /** When that was. Null only for a lift that has never been logged. */
  bestDate: CivilDate | null;
  /** Top set of the most recent session. */
  latest: number;
  latestDate: CivilDate | null;
  /**
   * Change in top set from the previous session to the latest. Null when there
   * is nothing to compare against.
   */
  change: number | null;
  /**
   * Mean weight across every set in the range, warm-ups included. It answers
   * "what do I actually spend my time under" rather than "what can I peak at",
   * which the PR already covers.
   */
  averageWeight: number;
  /** The user's target for this lift, or null if none is set. */
  goal: number | null;
  /**
   * How far the PR is from the goal. Positive means there is still that much
   * to add; zero or negative means the goal has been reached. Null with no
   * goal set.
   */
  toGoal: number | null;
}

/**
 * Pass every session there is, and the days to count as `within`. A list that
 * is already filtered would lose the PR along with the sessions.
 *
 * Everything is read in `unit`, the one being used now, whatever each note was
 * written in. Weights can only be compared, averaged, drawn on one chart or set
 * against a goal once they are in the same unit.
 */
export function summarizeLift(
  sessions: readonly SessionRecord[],
  liftId: MainLiftId,
  unit: WeightUnit,
  goal: number | null = null,
  within: DateRange | null = null,
): LiftSummary {
  const lift = findMainLift(liftId);
  const history = liftHistory(sessions, liftId).map((entry) =>
    entryIn(entry, unit),
  );
  const entries = within
    ? history.filter((entry) => isInRange(entry.date, within))
    : history;

  let best = 0;
  let bestDate: CivilDate | null = null;
  for (const entry of history) {
    if (entry.topSet > best) {
      best = entry.topSet;
      bestDate = entry.date;
    }
  }

  let totalSets = 0;
  let totalVolume = 0;
  for (const entry of entries) {
    totalSets += entry.sets;
    totalVolume += entry.volume;
  }

  const latest = history[history.length - 1] ?? null;
  const previous = history[history.length - 2] ?? null;

  return {
    id: liftId,
    name: lift?.name ?? liftId,
    short: lift?.short ?? liftId,
    unit,
    entries,
    sessions: entries.length,
    totalSets,
    best,
    bestDate,
    latest: latest?.topSet ?? 0,
    latestDate: latest?.date ?? null,
    change:
      latest && previous
        ? Math.round((latest.topSet - previous.topSet) * 100) / 100
        : null,
    // One decimal: an average is already an approximation, and a long tail of
    // digits would imply a precision the bar does not have.
    averageWeight:
      totalSets > 0 ? Math.round((totalVolume / totalSets) * 10) / 10 : 0,
    goal: goal && goal > 0 ? goal : null,
    toGoal: goal && goal > 0 ? Math.round((goal - best) * 10) / 10 : null,
  };
}

/** All three lifts, in the canonical order. Lifts with no history included. */
export function summarizeLifts(
  sessions: readonly SessionRecord[],
  unit: WeightUnit,
  goals: LiftGoals = {},
  within: DateRange | null = null,
): LiftSummary[] {
  return MAIN_LIFTS.map((lift) =>
    summarizeLift(sessions, lift.id, unit, goals[lift.id] ?? null, within),
  );
}

/** True when the vault holds any lift data at all, on any plan. */
export function hasLiftHistory(sessions: readonly SessionRecord[]): boolean {
  return sessions.some((session) => {
    for (const weights of Object.values(session.lifts)) {
      if (weights.length > 0) return true;
    }
    return false;
  });
}
