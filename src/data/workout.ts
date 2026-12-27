/**
 * What a workout holds, whatever kind it is: sets of body parts, activities with
 * or without a time, or both.
 *
 * The wording lives here too. A mixed workout used to be described by whichever
 * half a screen happened to look at first, so lifting and then playing
 * pickleball showed up as pickleball.
 */

import {
  activitiesOf,
  activityLabel,
  formatMinutes,
  sameActivity,
} from "./activities";
import { findItem, itemKey, type Item, type Kind } from "./catalogue";
import {
  countSets,
  describeSets,
  muscleLabel,
  muscleRank,
  uncapitalize,
  type MuscleGroup,
} from "./muscles";
import { nth } from "./nth";
import type { SessionRecord } from "./types";

/** Body part -> sets. */
export type SetCounts = Readonly<Record<MuscleGroup, number>>;
/** Activity -> minutes, 0 for not timed. */
export type ActivityTimes = Readonly<Record<string, number>>;

/** What a body part starts at when there is no last time to go by. */
const USUAL_SETS = 3;
export const MAX_SETS = 30;
/** How many recent things are offered. */
const RECENT_LIMIT = 4;

function total(counts: Readonly<Record<string, number>>): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

/**
 * The state behind every counting screen: a prescribed day, a saved day, a
 * custom workout or a day being built. They differ only in whether there is a
 * plan, which is what decides if a body part has a goal.
 */
export class Picks {
  private readonly counts = new Map<MuscleGroup, number>();
  private readonly times = new Map<string, number>();
  private asked: SetCounts;

  constructor(
    plan: SetCounts = {},
    start: { sets?: SetCounts | undefined; activities?: ActivityTimes | undefined } = {},
  ) {
    this.asked = plan;
    for (const id of Object.keys(plan)) this.counts.set(id, 0);
    for (const [id, count] of Object.entries(start.sets ?? {})) this.counts.set(id, count);
    for (const [name, minutes] of Object.entries(start.activities ?? {})) {
      this.times.set(name, minutes);
    }
  }

  /** What the day asks for. Empty when nothing was planned. */
  get plan(): SetCounts {
    return this.asked;
  }

  /** On the day's own list, so it has a goal and cannot be taken off. */
  isPlanned(id: MuscleGroup): boolean {
    return Object.keys(this.plan).includes(id);
  }

  has(kind: Kind, id: string): boolean {
    return kind === "part"
      ? this.counts.has(id)
      : this.names().some((name) => sameActivity(name, id));
  }

  amount(kind: Kind, id: string): number {
    if (kind === "part") return this.counts.get(id) ?? 0;
    const name = this.names().find((mine) => sameActivity(mine, id));
    return name === undefined ? 0 : (this.times.get(name) ?? 0);
  }

  set(kind: Kind, id: string, amount: number): void {
    if (kind === "part") this.counts.set(id, amount);
    else this.times.set(id, amount);
  }

  /**
   * Takes something off and returns the way back, which puts it where it was
   * with the number it had. The day's own body parts stay.
   */
  remove(kind: Kind, id: string): () => void {
    const list: Map<string, number> = kind === "part" ? this.counts : this.times;
    const entries = [...list];
    const at = entries.findIndex(([mine]) =>
      kind === "part" ? mine === id : sameActivity(mine, id),
    );
    const gone = nth(entries, at);
    if (!gone || (kind === "part" && this.isPlanned(id))) return () => undefined;
    list.delete(gone[0]);

    return () => {
      if (this.has(kind, id)) return;
      const now = [...list];
      list.clear();
      for (const [mine, amount] of [...now.slice(0, at), gone, ...now.slice(at)]) {
        list.set(mine, amount);
      }
    };
  }

  /** One of the user's own got a new id. It keeps its place, number and goal. */
  rename(kind: Kind, from: string, to: string): void {
    const swap = (entries: ReadonlyArray<[string, number]>): Array<[string, number]> =>
      entries.map(([id, amount]) => [id === from ? to : id, amount]);
    const list: Map<string, number> = kind === "part" ? this.counts : this.times;
    const entries = swap([...list]);
    list.clear();
    for (const [id, amount] of entries) list.set(id, amount);
    if (kind === "part") this.asked = Object.fromEntries(swap(Object.entries(this.asked)));
  }

  /** Body parts picked by hand, in the order they were picked. */
  get extras(): MuscleGroup[] {
    return [...this.counts.keys()].filter((id) => !this.isPlanned(id));
  }

  names(): string[] {
    return [...this.times.keys()];
  }

  get sets(): Record<MuscleGroup, number> {
    return Object.fromEntries(this.counts);
  }

  get activities(): Record<string, number> {
    return Object.fromEntries(this.times);
  }

  get setTotal(): number {
    return total(this.sets);
  }

  get isEmpty(): boolean {
    return this.extras.length === 0 && this.times.size === 0;
  }

  /** How many of one kind were picked by hand. */
  picked(kind: Kind): number {
    return kind === "part" ? this.extras.length : this.times.size;
  }

  /**
   * Whether logging now means "I did the plan".
   *
   * It does until one of the day's own body parts is counted, whatever has been
   * added on top: a push day and three sets of core is the push day and three
   * sets of core, not three sets of core. Bar weights are the day's own work, so
   * the sheet passes in how many sets of those there are.
   */
  asPlanned(liftSets = 0): boolean {
    if (liftSets > 0) return false;
    const own = Object.keys(this.plan);
    return own.length > 0 && own.every((id) => this.amount("part", id) === 0);
  }

  /**
   * The sets that would be logged this minute. `whole` is the full plan with any
   * main lifts folded in, which is what "as planned" stands for.
   */
  toLog(whole: SetCounts, liftSets = 0): Record<MuscleGroup, number> {
    if (!this.asPlanned(liftSets)) return this.sets;
    const out: Record<MuscleGroup, number> = { ...whole };
    for (const id of this.extras) out[id] = (out[id] ?? 0) + this.amount("part", id);
    return out;
  }
}

// --- wording ----------------------------------------------------------------

/** "9 sets · 45 min · yoga": what a button is about to log, with nothing left out. */
export function describeAmount(sets: number, activities: ActivityTimes): string {
  const minutes = total(activities);
  const untimed = Object.entries(activities).flatMap(([name, time]) =>
    time > 0 ? [] : activityLabel(name),
  );
  const parts = [
    ...(sets > 0 ? [countSets(sets)] : []),
    ...(minutes > 0 ? [formatMinutes(minutes)] : []),
  ];
  for (const name of untimed) parts.push(parts.length > 0 ? uncapitalize(name) : name);
  return parts.join(" · ");
}

/** The right half of a card: sets if there are any, or else the time. */
export function shortAmount(sets: number, activities: ActivityTimes = {}): string {
  if (sets > 0) return countSets(sets);
  const minutes = total(activities);
  return minutes > 0 ? formatMinutes(minutes) : "";
}

/** "Chest & pickleball", "Chest + 2 more & pickleball". Both halves always show. */
export function describeWorkout(
  sets: SetCounts,
  activities: readonly string[],
  fallback = "Custom workout",
): string {
  const did = activities.map(activityLabel);
  const last = nth(did, did.length - 1);
  if (last === undefined) return describeSets(sets, fallback);

  const parts = Object.keys(sets)
    .filter((id) => (sets[id] ?? 0) > 0)
    .sort((a, b) => muscleRank(a) - muscleRank(b))
    .map(muscleLabel);
  const all = [...parts, ...did];
  const first = nth(all, 0);
  const second = nth(all, 1);
  if (first === undefined || second === undefined) return last;
  if (all.length === 2) return `${first} & ${uncapitalize(second)}`;
  return `${first} + ${all.length - 2} more & ${uncapitalize(last)}`;
}

/** A day by its own name, plus whatever else was done that is not part of it. */
export function withActivities(
  name: string,
  session: SessionRecord,
  usual: ActivityTimes = {},
): string {
  const extra = activitiesOf(session)
    .filter((entry) => !Object.keys(usual).some((own) => sameActivity(own, entry.name)))
    .map((entry) => uncapitalize(activityLabel(entry.name)));
  if (extra.length === 0) return name;
  return extra.length === 1 ? `${name} & ${extra.join("")}` : `${name} + ${extra.length} activities`;
}

// --- what was done before ----------------------------------------------------

/** The last number for one thing, or the usual start if it is new. */
export function startAmount(
  history: readonly SessionRecord[],
  kind: Kind,
  id: string,
): number {
  for (const session of [...history].reverse()) {
    if (kind === "part") {
      const sets = session.sets[id] ?? 0;
      if (sets > 0) return Math.min(MAX_SETS, sets);
      continue;
    }
    const entry = activitiesOf(session).find(({ name }) => sameActivity(name, id));
    if (entry) return entry.minutes ?? 0;
  }
  return kind === "part" ? USUAL_SETS : 0;
}

/**
 * The last few different things of one kind, newest first, read from the notes.
 * Something only an old note mentions is left out: if it was deleted from the
 * list, it should not keep coming back.
 */
export function recentItems(
  history: readonly SessionRecord[],
  kind: Kind,
  limit = RECENT_LIMIT,
): Item[] {
  const found = new Map<string, Item>();
  for (const session of [...history].reverse()) {
    const ids =
      kind === "part"
        ? Object.keys(session.sets)
        : activitiesOf(session).map(({ name }) => name);
    for (const id of ids) {
      if (found.size >= limit) return [...found.values()];
      const key = itemKey(kind, id);
      if (found.has(key)) continue;
      const item = findItem(kind, id);
      if (item) found.set(key, item);
    }
  }
  return [...found.values()];
}

// --- names for a day ----------------------------------------------------------

const PUSH = ["chest", "shoulders", "triceps", "upper chest", "front delts", "side delts", "serratus"];
const PULL = ["upper back", "lats and lower back", "biceps", "forearms", "rear delts", "traps", "rhomboids", "grip"];
const LEGS = ["quads", "hamstrings", "glutes", "calves", "soleus"];
const ABS = ["core", "obliques", "lower abs", "deep core"];
const ARMS = ["biceps", "triceps", "forearms", "grip"];
const CUFF = ["rotator cuff", "shoulder blades", "thoracic spine", "neck"];

/** What people would call it, so nobody has to type: "Push", "Arms and abs". */
export function suggestDayName(
  parts: readonly MuscleGroup[],
  activities: readonly string[],
): string {
  const did = activities.map(activityLabel);
  const lifting = nameParts(parts);
  const joined = did.slice(0, lifting ? 1 : 2).map((name, index) =>
    lifting || index > 0 ? uncapitalize(name) : name,
  );
  return [...(lifting ? [lifting] : []), ...joined].join(" and ");
}

function nameParts(parts: readonly MuscleGroup[]): string {
  const main = parts.filter((id) => !ABS.includes(id));
  const first = nth(parts, 0);
  const second = nth(parts, 1);
  if (first === undefined) return "";
  if (main.length === 0) return second === undefined ? muscleLabel(first) : "Abs";

  const abs = main.length < parts.length ? " and abs" : "";
  const all = (list: readonly string[]) =>
    main.length > 1 && main.every((id) => list.includes(id));
  const any = (list: readonly string[]) => main.some((id) => list.includes(id));

  if (all(ARMS)) return `Arms${abs}`;
  if (all(PUSH)) return `Push${abs}`;
  if (all(PULL)) return `Pull${abs}`;
  if (all(LEGS)) return `Legs${abs}`;
  if (all(CUFF) && !abs) return "Shoulder rehab";
  if (any(LEGS) && any(PUSH) && any(PULL)) return "Full body";
  if (all([...PUSH, ...PULL])) return `Upper body${abs}`;
  if (second === undefined) return muscleLabel(first);
  const pair = `${muscleLabel(first)}${parts.length > 2 ? "," : " and"} ${uncapitalize(muscleLabel(second))}`;
  return parts.length > 2 ? `${pair} and more` : pair;
}
