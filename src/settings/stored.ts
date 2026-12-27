import { convertDraftLifts, normalizeDrafts, type DraftMap } from "../data/drafts";
import { convertGoals } from "../data/lifts";
import { DEFAULT_SETTINGS, normalizeSettings, readMarks, type DomsSettings, type KeyMarks } from "./types";
import type { WeightUnit } from "./units";

/**
 * What data.json holds, and how two copies of it become one.
 *
 * The file is shared by every device that syncs this vault, and each of them
 * used to read it once, at startup, and write its whole memory back on every
 * tap. A computer left open all day therefore undid whatever the phone had saved
 * since. So a save first looks at what is there, and merges change by change:
 * whatever only one side touched is kept, from either side.
 */
export interface Stored {
  settings: DomsSettings;
  drafts: DraftMap;
  /**
   * Keys this version has never heard of. A newer version on another device put
   * them there, and writing the file without them would delete its data.
   */
  unknown: Record<string, unknown>;
}

/** Null for anything that is not a settings file, such as one half synced. */
export function readStored(raw: unknown): Stored | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  return {
    settings: normalizeSettings(data),
    drafts: normalizeDrafts(data.drafts),
    unknown: Object.fromEntries(
      Object.entries(data).filter(
        ([key]) => key !== "drafts" && !(key in DEFAULT_SETTINGS),
      ),
    ),
  };
}

export function toFile(stored: Stored): Record<string, unknown> {
  return { ...stored.unknown, ...stored.settings, drafts: stored.drafts };
}

export function sameStored(a: Stored, b: Stored): boolean {
  return same(plain(a), plain(b));
}

/**
 * `base` is what both sides started from: the file as this device last read or
 * wrote it. Where both changed the same thing this device wins, except for a
 * workout in progress, where the later one does.
 */
export function mergeStored(base: Stored, mine: Stored, theirs: Stored): Stored {
  const from = base.settings;
  const unit = pick(
    from.weightUnit,
    mine.settings.weightUnit,
    theirs.settings.weightUnit,
  );
  // Goals and drafts are bare numbers in whatever unit their side was using, so
  // they are only comparable once all three are in the one that won.
  const [b, m, t] = [base, mine, theirs].map((side) => inUnit(plain(side), unit)) as [Stored, Stored, Stored];

  const keys = Object.keys(DEFAULT_SETTINGS) as Array<keyof DomsSettings>;
  const settings = Object.fromEntries(
    keys.map((key) => [key, pick<unknown>(b.settings[key], m.settings[key], t.settings[key])]),
  ) as unknown as DomsSettings;
  settings.weightUnit = unit;
  settings.liftGoals = mergeKeys(b.settings.liftGoals, m.settings.liftGoals, t.settings.liftGoals);
  // The later no. A version that doesn't know the key drops it, which is not a yes.
  settings.friendsNoWorkouts = Math.max(m.settings.friendsNoWorkouts, t.settings.friendsNoWorkouts);
  settings.friendsNoWeights = Math.max(m.settings.friendsNoWeights, t.settings.friendsNoWeights);
  settings.friendsKeys = mergeMarks(m.settings.friendsKeys, t.settings.friendsKeys);
  settings.customDays = mergeList(b.settings.customDays, m.settings.customDays, t.settings.customDays);
  settings.customParts = mergeList(b.settings.customParts, m.settings.customParts, t.settings.customParts);
  settings.customActivities = mergeList(b.settings.customActivities, m.settings.customActivities, t.settings.customActivities);

  // A routine and the switch scheduled for it only make sense together.
  const plan = (s: DomsSettings) => [s.planId, s.pendingPlanId, s.pendingPlanFrom];
  const side = same(plan(b.settings), plan(m.settings)) ? t.settings : m.settings;
  settings.planId = side.planId;
  settings.pendingPlanId = side.pendingPlanId;
  settings.pendingPlanFrom = side.pendingPlanFrom;

  return {
    settings,
    drafts: mergeKeys(b.drafts, m.drafts, t.drafts, (ours, other) =>
      other.updatedAt > ours.updatedAt ? other : ours,
    ),
    unknown: mergeKeys(b.unknown, m.unknown, t.unknown),
  };
}

/**
 * Everything either side knows. A version that doesn't know the list drops it, which
 * must not make the right note look like a stranger's. A deleted account stays deleted.
 */
function mergeMarks(mine: KeyMarks, theirs: KeyMarks): KeyMarks {
  const both = Object.keys({ ...mine, ...theirs });
  return readMarks(Object.fromEntries(both.map((mark) => [mark, (mine[mark] ?? true) && (theirs[mark] ?? true)])));
}

/** As it would read back from disk, so two equal things always look equal. */
function plain(stored: Stored): Stored {
  const copy = readStored(JSON.parse(JSON.stringify(toFile(stored))));
  return copy ?? stored;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Theirs if only they changed it, otherwise mine. */
function pick<T>(base: T, mine: T, theirs: T): T {
  return same(base, mine) ? theirs : mine;
}

function inUnit(stored: Stored, unit: WeightUnit): Stored {
  const { weightUnit: from, liftGoals } = stored.settings;
  if (from === unit) return stored;
  return {
    ...stored,
    settings: { ...stored.settings, liftGoals: convertGoals(liftGoals, from, unit) },
    drafts: convertDraftLifts(stored.drafts, from, unit),
  };
}

/** One entry at a time. Gone from one side and untouched on the other is gone. */
function mergeKeys<T extends object>(
  base: T,
  mine: T,
  theirs: T,
  both: (mine: T[keyof T], theirs: T[keyof T]) => T[keyof T] = (ours) => ours,
): T {
  const out = new Map<string, unknown>();
  const [b, m, t] = [base, mine, theirs].map((side) => new Map<string, unknown>(Object.entries(side))) as [Map<string, unknown>, Map<string, unknown>, Map<string, unknown>];

  for (const key of new Set([...m.keys(), ...t.keys()])) {
    const ours = m.get(key);
    const other = t.get(key);
    let value: unknown;
    if (same(b.get(key), ours)) value = other;
    else if (same(b.get(key), other) || other === undefined || ours === undefined) value = ours ?? other;
    else value = both(ours as T[keyof T], other as T[keyof T]);
    // Mine was deleted here and never touched there.
    if (ours === undefined && same(b.get(key), other)) value = undefined;
    if (value !== undefined) out.set(key, value);
  }
  return Object.fromEntries(out) as T;
}

/** Like mergeKeys, for lists whose order belongs to the user. */
function mergeList<T extends { id: string }>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
): T[] {
  const byId = (list: readonly T[]) =>
    Object.fromEntries(list.map((entry) => [`id:${entry.id}`, entry]));
  const merged = new Map(
    Object.values(mergeKeys<Record<string, T>>(byId(base), byId(mine), byId(theirs))).map(
      (entry) => [entry.id, entry],
    ),
  );

  const ids = (list: readonly T[]) => list.map((entry) => entry.id);
  const [first, second] = same(ids(base), ids(mine)) ? [theirs, mine] : [mine, theirs];
  const out: T[] = [];
  for (const { id } of [...first, ...second]) {
    const entry = merged.get(id);
    if (!entry) continue;
    out.push(entry);
    merged.delete(id);
  }
  return out;
}
