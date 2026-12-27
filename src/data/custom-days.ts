/**
 * Days the user built themselves.
 *
 * The custom routine prescribes nothing, which makes logging the same workout
 * twice a week of retyping: pick the body parts, count, repeat. A saved day is
 * that choice made once: a name with body parts and suggested counts, activities
 * or both, offered on the Week tab as a one tap workout like any prescribed one.
 *
 * They live in settings rather than in the vault. A template is configuration,
 * not training history: nothing about it belongs in a folder the user reads, and
 * deleting one must never touch the sessions logged under it.
 */

import { MAX_MINUTES } from "./activities";
import { fold } from "./catalogue";
import type { MuscleGroup } from "./muscles";
import { DEFAULT_TEMPLATES, findTemplate, type Template } from "./templates";

export interface CustomDay {
  /**
   * Written straight into session frontmatter as `template:`, so it is a
   * readable slug rather than a number. Stable across renames — the sessions
   * already logged under it must keep resolving.
   */
  id: string;
  name: string;
  /** Body part -> suggested set count. */
  sets: Record<MuscleGroup, number>;
  /** Activity -> usual minutes, 0 for not timed. Absent when there are none. */
  activities?: Record<string, number>;
}

export const MAX_DAY_NAME = 40;

/**
 * Ids are namespaced so a created day can never collide with a built-in
 * template — a day called "Push" must not shadow the real push template, in the
 * plugin or in a Dataview query.
 */
export const CUSTOM_DAY_PREFIX = "day-";

export function isCustomDayId(id: string): boolean {
  return id.startsWith(CUSTOM_DAY_PREFIX);
}

/** Offered until the user has days of their own, and to copy from after that. */
const READY_MADE_DAY_IDS = ["full", "upper", "lower", "push", "pull", "legs"] as const;

export function readyMadeDays(
  templates: readonly Template[] = DEFAULT_TEMPLATES,
): Template[] {
  return READY_MADE_DAY_IDS.flatMap((id) => findTemplate(id, templates) ?? []);
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "day";
}

/**
 * A readable id, suffixed only as far as it takes to be unique.
 *
 * `taken` has to hold every id the notes use, not just the days there are now:
 * a deleted day leaves its workouts behind, and a new one that took over its id
 * would take over those too. `DayBook` is what gathers them.
 */
export function makeDayId(name: string, taken: ReadonlySet<string>): string {
  const base = `${CUSTOM_DAY_PREFIX}${slugify(name)}`;
  if (!taken.has(base)) return base;

  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** "Legs", or "Legs 2" when there is one already. Cut so the number always fits. */
export function freeDayName(name: string, days: readonly CustomDay[]): string {
  const taken = new Set(days.map((day) => fold(day.name)));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : ` ${n}`;
    const candidate = `${name.slice(0, MAX_DAY_NAME - suffix.length).trim()}${suffix}`;
    if (!taken.has(fold(candidate))) return candidate;
  }
}

/**
 * A created day, as the rest of the plugin sees it. `userDefined` is what keeps
 * these out of the bonus offers on prescribed routines: they belong to the
 * custom plan, not to every plan.
 */
export function dayTemplate(day: CustomDay): Template {
  return {
    id: day.id,
    name: day.name,
    kind: "strength",
    sets: { ...day.sets },
    ...(day.activities ? { activities: { ...day.activities } } : {}),
    userDefined: true,
  };
}

export function daySetTotal(day: Pick<CustomDay, "sets">): number {
  let total = 0;
  for (const count of Object.values(day.sets)) total += count;
  return total;
}

/** Whether two days, or a day and a workout, come to the same thing. */
export function sameDay(
  a: Pick<CustomDay, "sets" | "activities">,
  b: Pick<CustomDay, "sets" | "activities">,
): boolean {
  const flat = (counts: Readonly<Record<string, number>>) =>
    JSON.stringify(
      Object.entries(counts).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
    );
  return flat(a.sets) === flat(b.sets) && flat(a.activities ?? {}) === flat(b.activities ?? {});
}

/**
 * Created days arrive from disk as untrusted JSON, same as everything else in
 * data.json. A malformed entry is dropped rather than repaired: a day the user
 * cannot have created is not a day worth reconstructing.
 */
export function normalizeCustomDays(raw: unknown): CustomDay[] {
  if (!Array.isArray(raw)) return [];

  const out: CustomDay[] = [];
  const seen = new Set<string>();

  for (const entry of raw) {
    const day = normalizeDay(entry);
    if (!day || seen.has(day.id)) continue;
    seen.add(day.id);
    out.push(day);
  }
  return out;
}

/** Name -> whole number, dropping anything a stepper or a time could not be. */
export function normalizeCounts(raw: unknown, max = Infinity): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, count] of Object.entries(raw as Record<string, unknown>)) {
    if (!name.trim() || typeof count !== "number") continue;
    if (Number.isInteger(count) && count >= 0) out[name] = Math.min(max, count);
  }
  return out;
}

function normalizeDay(raw: unknown): CustomDay | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;

  if (typeof data.id !== "string" || !isCustomDayId(data.id)) return null;
  if (typeof data.name !== "string" || !data.name.trim()) return null;

  const sets = normalizeCounts(data.sets);
  const activities = normalizeCounts(data.activities, MAX_MINUTES);
  const active = Object.keys(activities).length > 0;

  // A day with nothing on it cannot be logged, so it is not kept.
  if (Object.keys(sets).length === 0 && !active) return null;

  return {
    id: data.id,
    name: data.name.trim().slice(0, MAX_DAY_NAME),
    sets,
    ...(active ? { activities } : {}),
  };
}
