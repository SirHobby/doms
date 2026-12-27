/**
 * In-progress sessions, kept across a view teardown.
 *
 * The session sheet writes nothing to disk until you commit, which is what makes
 * cancel and undo trivial (spec §4.2). The cost of that was everything living in
 * one component's memory: switch tabs, open a note, or let the phone sleep long
 * enough for Obsidian to drop the leaf, and a half-counted workout was gone.
 * That is precisely the moment it matters, because the counting happens *during*
 * the session rather than after it.
 *
 * A draft is therefore the counted state, persisted on every change. It is not a
 * session: nothing appears in the log, in the week count or in the stats until
 * the user commits. Undo still just deletes one file.
 */

import { MAX_MINUTES } from "./activities";
import { MAX_DAY_NAME, normalizeCounts } from "./custom-days";
import type { MuscleGroup } from "./muscles";
import { formatIsoDate, parseIsoDate, today, type CivilDate } from "./dates";
import { convertLiftSets, liftSetCount, normalizeLiftSets } from "./lifts";
import type { WeightUnit } from "../settings/units";
import type { LiftSets } from "./types";

export interface SessionDraft {
  templateId: string;
  /** The day being logged for, as chosen in the sheet header. */
  dateIso: string;
  /** Counted so far. Body parts the user added are in here too. */
  sets: Record<MuscleGroup, number>;
  /**
   * Weight per set for each main lift counted so far, on the powerlifting days
   * that track one. Empty on every other sheet.
   *
   * These are sets like any other, so leaving them out made a lift day the one
   * place a draft lost work: the accessory rows came back and the bar weights
   * did not, which is the half of the session you cannot reconstruct from
   * memory an hour later.
   */
  lifts: LiftSets;
  /** Free text typed into the note field. */
  note: string;
  /** The first activity, or empty. What versions before `activities` read. */
  activity: string;
  /**
   * Minutes per activity, 0 for not timed yet. Absent when the ones on the sheet
   * are still exactly what the day opened with, so having it means something
   * changed, even if what changed is that the last one was taken off.
   */
  activities?: Record<string, number>;
  /**
   * Body parts picked by hand. Picking one is worth keeping before it has a
   * single set, and `sets` cannot say so: a planned day writes its own rows
   * there at zero from the start.
   */
  added?: MuscleGroup[];
  /**
   * Present on a saved day being built or changed, with the id of the one being
   * changed. These share the list so that leaving the screen keeps them too, but
   * they are never logged.
   */
  day?: { id: string | null; name: string };
  /**
   * Tells unfinished workouts for the same day apart. Only ever set when one is
   * moved to a date that already has one, which would otherwise overwrite it.
   */
  copy?: number;
  /** Epoch ms of the last edit. Drives the stale sweep. */
  updatedAt: number;
}

/** What a day being built or changed is filed under. Never a real template. */
export const DAY_DRAFT_ID = "new-day";

export type DraftMap = Record<string, SessionDraft>;

/**
 * A draft has no unit of its own: it is stamped with the current one when it is
 * logged. So when the setting changes, the weights already counted change with
 * it, or 225 lb would be written down as 225 kg.
 */
export function convertDraftLifts(
  drafts: DraftMap,
  from: WeightUnit,
  to: WeightUnit,
): DraftMap {
  return Object.fromEntries(
    Object.entries(drafts).map(([key, draft]) => [
      key,
      { ...draft, lifts: convertLiftSets(draft.lifts, from, to) },
    ]),
  );
}

/**
 * Drafts are keyed by workout *and* day, so starting a second workout never
 * clobbers the first, and a session you backdated stays attached to the day it
 * belongs to rather than to whichever week you happen to be looking at.
 */
export function draftKey(templateId: string, dateIso: string): string {
  return `${templateId}|${dateIso}`;
}

export function draftKeyFor(templateId: string, date: CivilDate): string {
  return draftKey(templateId, formatIsoDate(date));
}

export function keyOf(draft: SessionDraft): string {
  const key = draftKey(draft.templateId, draft.dateIso);
  const day = draft.day?.id ? `|${draft.day.id}` : "";
  return `${key}${day}${draft.copy ? `|${draft.copy}` : ""}`;
}

/** The same draft on another date, next to whatever is already there. */
export function movedTo(
  draft: SessionDraft,
  date: CivilDate,
  drafts: DraftMap,
): SessionDraft {
  const moved = { ...draft, dateIso: formatIsoDate(date) };
  delete moved.copy;
  for (let copy = 2; keyOf(moved) in drafts; copy++) moved.copy = copy;
  return moved;
}

/** The activities on a draft, from before or after there could be several. */
export function draftActivities(draft: SessionDraft): Record<string, number> {
  if (draft.activities) return draft.activities;
  return draft.activity ? { [draft.activity]: 0 } : {};
}

/**
 * A draft nobody came back to is a draft nobody wants. Without a sweep, one
 * abandoned tap leaves an "In progress" card on a slot forever, and the user has
 * to clear a workout they do not remember starting.
 */
export const DRAFT_TTL_DAYS = 7;

export function isStale(
  draft: SessionDraft,
  now: number = Date.now(),
): boolean {
  return now - draft.updatedAt > DRAFT_TTL_DAYS * 24 * 60 * 60 * 1000;
}

/** Total counted so far. What the "In progress" line reports. */
export function draftTotal(draft: SessionDraft): number {
  let total = 0;
  for (const value of Object.values(draft.sets)) total += value;
  // Lift sets count here for the same reason they count on the sheet: three
  // sets of bench and nothing else is three sets, not an empty draft.
  return total + liftSetCount(draft.lifts);
}

/**
 * True when there is something worth keeping. An opened-then-abandoned sheet has
 * counted nothing, picked nothing and typed nothing, and should not leave a card
 * behind.
 */
export function isWorthKeeping(draft: SessionDraft): boolean {
  return (
    draftTotal(draft) > 0 ||
    draft.note.length > 0 ||
    draft.activity.length > 0 ||
    (draft.added?.length ?? 0) > 0 ||
    draft.activities !== undefined ||
    (draft.day?.name.length ?? 0) > 0
  );
}

export function newDraft(
  templateId: string,
  date: CivilDate = today(),
): SessionDraft {
  return {
    templateId,
    dateIso: formatIsoDate(date),
    sets: {},
    lifts: {},
    note: "",
    activity: "",
    updatedAt: Date.now(),
  };
}

/** The day a draft is for, or today if the stored value is unusable. */
export function draftDate(draft: SessionDraft): CivilDate {
  return parseIsoDate(draft.dateIso) ?? today();
}

/**
 * Drafts arrive from disk as untrusted JSON, same as settings: a hand-edited or
 * older data.json must not be able to put a negative set count or a non-object
 * where the sheet expects one. Anything unrecognised is dropped rather than
 * repaired, because a draft is disposable by definition.
 */
export function normalizeDrafts(raw: unknown): DraftMap {
  if (!raw || typeof raw !== "object") return {};

  const out: DraftMap = {};
  for (const value of Object.values(raw as Record<string, unknown>)) {
    const draft = normalizeDraft(value);
    // Filed by what it says, not by where it was: one under the wrong key could
    // be seen on the week and never be got rid of.
    if (!draft) continue;
    // 0.4.0 drops the field that tells two workouts for one day apart. They are
    // still two workouts.
    const placed = { ...draft };
    for (let copy = 2; keyOf(placed) in out; copy++) placed.copy = copy;
    out[keyOf(placed)] = placed;
  }
  return out;
}

function normalizeDraft(raw: unknown): SessionDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;

  if (typeof data.templateId !== "string" || !data.templateId) return null;
  if (!parseIsoDate(data.dateIso)) return null;

  // Whole, non-negative counts only. A stepper can never produce anything else,
  // so anything else came from a hand edit.
  const sets = normalizeCounts(data.sets);
  const added = Array.isArray(data.added)
    ? data.added.filter((id): id is string => typeof id === "string" && id in sets)
    : [];
  // An older version keeps these but drops the field that says which day it was.
  // What was picked is still there, so it carries on as a new one.
  const day =
    normalizeDraftDay(data.day) ??
    (data.templateId === DAY_DRAFT_ID ? { id: null, name: "" } : null);

  return {
    templateId: data.templateId,
    dateIso: data.dateIso as string,
    sets,
    // Same validation the note parser uses, so a weight cannot mean one thing
    // in a draft and another once it is committed.
    lifts: normalizeLiftSets(data.lifts),
    note: typeof data.note === "string" ? data.note : "",
    activity: typeof data.activity === "string" ? data.activity : "",
    ...(data.activities && typeof data.activities === "object"
      ? { activities: normalizeCounts(data.activities, MAX_MINUTES) }
      : {}),
    ...(added.length > 0 ? { added } : {}),
    ...(day ? { day } : {}),
    ...(typeof data.copy === "number" && Number.isInteger(data.copy) && data.copy > 1
      ? { copy: data.copy }
      : {}),
    updatedAt:
      typeof data.updatedAt === "number" && Number.isFinite(data.updatedAt)
        ? data.updatedAt
        : Date.now(),
  };
}

function normalizeDraftDay(raw: unknown): { id: string | null; name: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  return {
    id: typeof data.id === "string" && data.id ? data.id : null,
    name: typeof data.name === "string" ? data.name.slice(0, MAX_DAY_NAME) : "",
  };
}

/** Drops stale and empty drafts. Run on load, so a sweep costs no extra write. */
export function sweepDrafts(
  drafts: DraftMap,
  now: number = Date.now(),
): DraftMap {
  const out: DraftMap = {};
  for (const [key, draft] of Object.entries(drafts)) {
    if (isStale(draft, now) || !isWorthKeeping(draft)) continue;
    out[key] = draft;
  }
  return out;
}
