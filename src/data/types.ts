import type { TFile } from "obsidian";
import type { CivilDate } from "./dates";
import type { WeightUnit } from "../settings/units";
import type { LoggedActivity } from "./activities";
import type { MuscleGroup, TemplateKind } from "./templates";

/**
 * One weight per set, in the order they were done: `[135, 135, 185]` is two
 * sets at 135 then one at 185. No reps — sets are the unit this app counts,
 * and the bar weight is the only extra number a main lift needs.
 */
export type LiftSets = Record<string, number[]>;

/** `slot` as written to frontmatter (spec §5). */
export type SlotKind = "required" | "bonus" | "other";

/** One parsed session note. */
export interface SessionRecord {
  file: TFile;
  date: CivilDate;
  /** ISO date string, as stored. */
  dateIso: string;
  /** Recomputed from the date. This is the one to trust. */
  weekKey: string;
  /**
   * The `week` value actually on disk. Differs from weekKey when the user has
   * changed their week start day since the note was written, which matters
   * because external queries (Dataview, Bases) read the stored value.
   */
  storedWeekKey: string | null;
  templateId: string;
  /**
   * The plan in force when this was logged. Null on notes written before plans
   * existed, or hand-written ones — those fall back to the current plan.
   */
  planId: string | null;
  slot: SlotKind;
  sets: Record<MuscleGroup, number>;
  totalSets: number;
  /** What was done instead of, or as well as, sets, e.g. "Hike". */
  activity: string | null;
  /**
   * Every activity with its own time, when the note lists several. Read it
   * through `activitiesOf`, which also covers the notes that have just the one.
   */
  activities?: readonly LoggedActivity[];
  /**
   * Weight per set for each main lift. Empty on every session that logged
   * none, which is all of them outside the powerlifting plan.
   */
  lifts: LiftSets;
  /**
   * The unit those weights were written in. Stamped per note so changing the
   * setting later cannot silently reinterpret old numbers.
   */
  liftUnit: WeightUnit;
  /**
   * How long it took, in minutes. Null when nothing was recorded — which is
   * every session note written before 0.3.
   */
  minutes: number | null;
}

export interface CommitInput {
  templateId: string;
  sets: Record<MuscleGroup, number>;
  /** The one thing done, for a session with a single activity. */
  activity?: string;
  /**
   * Everything done: name -> minutes, 0 for not timed. Takes the place of
   * `activity` and `minutes`, which the store works out from it.
   */
  activities?: Readonly<Record<string, number>>;
  /** Resolved from the template by DomsData. */
  kind?: TemplateKind;
  /** Stamped onto the note so history stays true to what was actually run. */
  planId?: string;
  /** Defaults to today. */
  date?: CivilDate;
  /** Free form body text, preserved verbatim. */
  note?: string;
  /**
   * Weight per set for each main lift. These sets are folded into `sets` under
   * the lift's muscle at commit, so callers pass accessory work in `sets` and
   * the lift itself here.
   */
  lifts?: LiftSets;
  /** Minutes of activity. Omitted or 0 records nothing. */
  minutes?: number;
}

/** One of the plan's slots for a given week: a guide to what to do next. */
export interface SlotState {
  templateId: string;
  name: string;
  done: boolean;
  /** The session that filled it, if any. */
  session: SessionRecord | null;
}

export interface WeekState {
  weekKey: string;
  startIso: string;
  endIso: string;
  /** Counting today. 7 on the first day of the week. */
  daysLeft: number;
  slots: SlotState[];
  /**
   * Days trained: distinct dates with a workout on them, whatever it was.
   * Capped at `requiredTotal`. Not a count of filled slots, which can be lower
   * (a rehab day in place of push) or higher (two sessions in one day).
   */
  requiredDone: number;
  /** Days the week asks for, from the plan it was run under. */
  requiredTotal: number;
  /** Enough days trained. What the streak counts. */
  complete: boolean;
  /** Gym sessions that fill no slot. Their days count all the same. */
  bonusSessions: SessionRecord[];
  /** Non-gym activity logged this week. Never fills a slot; its day counts. */
  otherSessions: SessionRecord[];
  /** True once the week is complete or every slot is filled. */
  bonusUnlocked: boolean;
  /** What the week actually covered, per muscle. Diagnostic, not a goal. */
  volume: Record<MuscleGroup, number>;
  totalSets: number;
}

export interface StreakState {
  /** Consecutive complete weeks ending now. An in-progress week never breaks it. */
  current: number;
  best: number;
}
