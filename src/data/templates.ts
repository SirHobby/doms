/** Default plan data from spec §3. Templates are data, editable later. */

import {
  LATS_LOWER_BACK,
  MUSCLE_GROUPS,
  UPPER_BACK,
  type MuscleGroup,
} from "./muscles";

export type { MuscleGroup };

/**
 * Areas offered on a rehab day: everything the canonical list marks as rehab or
 * accessory work, plus the two leg groups that genuinely get rehabbed.
 *
 * A rehab day is pick-and-choose — you do the two or three things that feel off,
 * not the whole list — so most of these default to zero sets. Zero-set entries
 * are dropped at commit, which is what lets the sheet offer everything without
 * inflating what gets logged.
 */
export const REHAB_AREAS: readonly MuscleGroup[] = [
  ...MUSCLE_GROUPS.filter((m) => m.section === "rehab").map((m) => m.id),
  // Tracked leg groups, offered here too: a rehabbed hamstring or achilles is
  // still hamstring and calf work, so it counts toward those weekly bars rather
  // than becoming a shadow group that means the same thing.
  //
  // Quads are deliberately not here. Patellar and quad tendon rehab is quad
  // loading, but that is exactly what the "knees" area already is — Spanish
  // squats, wall sits, terminal knee extension — so a quads entry would be a
  // second name for one thing rather than coverage of a gap.
  "hamstrings",
  "calves",
];

/**
 * The rehab areas that open with a suggested count. Everything else in
 * REHAB_AREAS starts at zero and is dropped at commit unless you count it.
 *
 * These four are the ones people actually come back to week after week, so they
 * are pre-filled; the rest are offers.
 */
const REHAB_SUGGESTED: Record<MuscleGroup, number> = {
  "rotator cuff": 3,
  neck: 2,
  hips: 3,
  ankles: 2,
};

/**
 * Built from REHAB_AREAS rather than written out by hand.
 *
 * The two lists were maintained separately and had already drifted: adding a
 * body part to the canonical list put it in the picker but not on the rehab
 * sheet, which is a silent gap nobody notices until they go looking for it.
 */
function rehabSets(): Record<MuscleGroup, number> {
  const sets: Record<MuscleGroup, number> = {};
  for (const area of REHAB_AREAS) sets[area] = REHAB_SUGGESTED[area] ?? 0;
  return sets;
}

/**
 * What a template is, not what role it plays — the active plan decides which
 * templates are required and which are offered as a bonus.
 *
 * "strength" is gym work with muscle groups and set counts.
 * "cardio" is a conditioning slot: it records an activity rather than sets.
 * "other" is activity outside the plan entirely. It never fills a slot.
 */
export type TemplateKind = "strength" | "cardio" | "other";

/** The build-it-yourself workout. Offered on every plan, required by none. */
export const CUSTOM_TEMPLATE_ID = "custom";

/** Plans whose templates only make sense inside them. */
export const POWERLIFTING_PLAN_ID = "powerlifting";

/**
 * The three lifts a powerlifting week is built around. Deliberately closed:
 * weight tracking exists for the lifts whose number is the point of the
 * session, not as a back door to logging every exercise by name.
 */
export const MAIN_LIFT_IDS = ["squat", "bench", "deadlift"] as const;

export type MainLiftId = (typeof MAIN_LIFT_IDS)[number];

export interface MainLift {
  id: MainLiftId;
  name: string;
  /** Short form, for chart axes and tight rows. */
  short: string;
  /**
   * Where this lift's sets land in the volume readout. A squat is quad volume;
   * pretending otherwise would leave the derived band unreachable on a plan
   * whose main quad work *is* the squat.
   */
  muscle: MuscleGroup;
}

export const MAIN_LIFTS: readonly MainLift[] = [
  { id: "squat", name: "Squat", short: "Squat", muscle: "quads" },
  { id: "bench", name: "Bench press", short: "Bench", muscle: "chest" },
  { id: "deadlift", name: "Deadlift", short: "Deadlift", muscle: "hamstrings" },
] as const;

export function findMainLift(id: string): MainLift | null {
  return MAIN_LIFTS.find((lift) => lift.id === id) ?? null;
}

export function isMainLiftId(value: unknown): value is MainLiftId {
  return (
    typeof value === "string" &&
    (MAIN_LIFT_IDS as readonly string[]).includes(value)
  );
}

/** A main lift a template asks for, with the sets it suggests. */
export interface TemplateLift {
  id: MainLiftId;
  sets: number;
}

export interface Template {
  id: string;
  name: string;
  kind: TemplateKind;
  /** muscle group -> suggested set count */
  sets: Record<MuscleGroup, number>;
  /**
   * A day the user built on the custom routine. Kept out of the bonus offers on
   * prescribed plans: it belongs to the routine it was created under, not to
   * every routine.
   */
  userDefined?: boolean;
  /**
   * Main lifts tracked by weight on this template. Only the powerlifting
   * templates declare any.
   */
  lifts?: readonly TemplateLift[];
  /**
   * A plan this template belongs to and only makes sense inside. "Squat day"
   * is not a coherent bonus session on the three day routine, so templates
   * naming a plan are hidden from every other one.
   */
  exclusiveTo?: string;
}

export const DEFAULT_TEMPLATES: readonly Template[] = [
  // The three-day templates keep the set counts they have always had. Their
  // session totals are already about right at 16-17 sets, and the weekly target
  // for each muscle is derived from whatever the plan delivers, so there is
  // nothing here to normalize upward.
  //
  // The only change is the back split, applied in place: the old single `back`
  // number is halved across the two groups that replaced it, odd set to upper
  // back. Session totals are unchanged.
  {
    id: "upper",
    name: "Upper body",
    kind: "strength",
    sets: {
      chest: 4,
      [UPPER_BACK]: 2,
      [LATS_LOWER_BACK]: 2,
      shoulders: 3,
      biceps: 2,
      triceps: 2,
      core: 1,
    },
  },
  {
    id: "lower",
    name: "Lower body",
    kind: "strength",
    sets: { quads: 5, hamstrings: 4, glutes: 4, calves: 3 },
  },
  {
    id: "full",
    name: "Full body",
    kind: "strength",
    sets: {
      chest: 3,
      [UPPER_BACK]: 2,
      [LATS_LOWER_BACK]: 1,
      shoulders: 2,
      quads: 3,
      hamstrings: 2,
      glutes: 2,
      core: 2,
    },
  },

  // Push, pull and legs are sized so that two exposures a week land every
  // tracked group on twelve sets. Six gym days previously delivered eight to
  // twelve sets per muscle, which is less than the three-day plan asks of some
  // groups — a lot of time in the gym for volume that did not reflect it.
  {
    id: "push",
    name: "Push",
    kind: "strength",
    sets: { chest: 6, shoulders: 6, triceps: 6 },
  },
  {
    id: "pull",
    name: "Pull",
    kind: "strength",
    // Shoulders is gone: it was standing in for upper back work, which now has
    // its own group. Forearms and grip get trained on pull day in practice, so
    // they are on the sheet rather than left to be remembered.
    sets: {
      [UPPER_BACK]: 6,
      [LATS_LOWER_BACK]: 6,
      biceps: 6,
      forearms: 6,
    },
  },
  {
    id: "legs",
    name: "Legs",
    kind: "strength",
    sets: { quads: 6, hamstrings: 6, glutes: 6, calves: 6 },
  },
  {
    id: "rehab",
    name: "Rehab",
    kind: "strength",
    // Every rehab area is offered; the common ones carry a suggested count and
    // the rest start at zero. Kept out of the derived volume targets, which are
    // computed from the required templates only.
    sets: rehabSets(),
  },
  // --- powerlifting -------------------------------------------------------
  // A push/pull/legs week with the three competition lifts written into it,
  // rather than a day named after each lift. Bench, squat and deadlift each get
  // a heavy exposure and a lighter second one, which is what actually drives
  // strength; the accessory work around them is ordinary push, pull and legs.
  //
  // The list on each day stays short on purpose. Every muscle here carries a
  // weekly target derived from these templates, so a body part nobody programs
  // becomes a bar nobody can fill.
  //
  // A lift's suggested sets are folded into the muscle it trains before
  // anything downstream sees them, so a completed day lands on its own target.
  {
    id: "pl-push-heavy",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Push, heavy bench",
    kind: "strength",
    lifts: [{ id: "bench", sets: 5 }],
    sets: { shoulders: 4, triceps: 4 },
  },
  {
    id: "pl-pull",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Pull",
    kind: "strength",
    // Rear delts are upper back on the canonical list, which is where traps and
    // rhomboids live too, so pull day needs no shoulder row of its own.
    sets: {
      [UPPER_BACK]: 5,
      [LATS_LOWER_BACK]: 5,
      biceps: 4,
      forearms: 3,
    },
  },
  {
    id: "pl-legs-a",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Legs, heavy squat",
    kind: "strength",
    // Heavy squat, then RDLs or light speed pulls. Both are logged against the
    // deadlift, because they are the same bar at a lower intensity and the
    // weight is worth keeping next to the heavy day's.
    lifts: [
      { id: "squat", sets: 5 },
      { id: "deadlift", sets: 3 },
    ],
    sets: { quads: 3, calves: 3 },
  },
  {
    id: "pl-push-moderate",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Push, moderate bench",
    kind: "strength",
    lifts: [{ id: "bench", sets: 4 }],
    sets: { shoulders: 4, triceps: 4 },
  },
  {
    id: "pl-legs-b",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Legs, heavy deadlift",
    kind: "strength",
    lifts: [
      { id: "deadlift", sets: 4 },
      { id: "squat", sets: 3 },
    ],
    sets: { hamstrings: 3, calves: 3 },
  },
  {
    id: "cardio",
    name: "Cardio",
    kind: "cardio",
    // Conditioning is recorded as an activity, not as sets per muscle.
    sets: {},
  },
  {
    id: CUSTOM_TEMPLATE_ID,
    name: "Custom workout",
    kind: "strength",
    // Deliberately empty. The sheet opens with no rows and you add the body
    // parts you actually trained, which is the point: a workout the plugin
    // never prescribed still has to be loggable as gym work, counting toward
    // the week and the volume readout like any other.
    sets: {},
  },
  {
    id: "other",
    name: "A different workout",
    kind: "other",
    // No muscle groups: this records that something happened, not what it hit.
    sets: {},
  },
] as const;

/** Suggested conditioning for a cardio slot. Free text is always allowed. */
export const CARDIO_ACTIVITIES = [
  "Zone 2 cycling",
  "Rowing intervals",
  "Incline treadmill walk",
  "Easy run",
  "Assault bike",
  "Stair climber",
  "Jump rope",
  "Swim",
  "Ruck",
] as const;

export const CARDIO_TEMPLATE_ID = "cardio";

/**
 * Suggestions for "a different workout". Free text is always allowed — this is
 * just a fast path for the common ones.
 */
export const DEFAULT_ACTIVITIES = [
  "Bike ride",
  "Hike",
  "Run",
  "Swim",
  "Pickleball",
  "Rock climbing",
  "Walk",
  "Yoga",
  "Sport",
] as const;

export const OTHER_TEMPLATE_ID = "other";



export function findTemplate(
  id: string,
  templates: readonly Template[] = DEFAULT_TEMPLATES,
): Template | null {
  return templates.find((t) => t.id === id) ?? null;
}

/**
 * A template's suggested sets with its main lifts folded into their muscles.
 *
 * This is the shape the session note ends up in, so it is also the shape the
 * derived volume band has to be computed from. Using raw `sets` instead would
 * put the quads band at 3 on squat day while a completed day logs 8.
 */
export function templateSetsWithLifts(
  template: Template,
): Record<MuscleGroup, number> {
  const out: Record<MuscleGroup, number> = { ...template.sets };
  for (const lift of template.lifts ?? []) {
    const muscle = findMainLift(lift.id)?.muscle;
    if (!muscle) continue;
    out[muscle] = (out[muscle] ?? 0) + lift.sets;
  }
  return out;
}

/** Suggested sets for one main lift on this template, or 0 if it has none. */
export function templateLiftSets(template: Template, id: string): number {
  return template.lifts?.find((lift) => lift.id === id)?.sets ?? 0;
}

export function templateTotal(template: Template): number {
  return sumSets(templateSetsWithLifts(template));
}

export function sumSets(sets: Record<MuscleGroup, number>): number {
  let total = 0;
  for (const value of Object.values(sets)) total += value;
  return total;
}
