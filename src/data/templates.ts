/** Default plan data from spec §3. Templates are data, editable later. */

/**
 * Areas trained on a rehab day. Separate from the main muscle groups on purpose:
 * they are stabilisers, and mixing them into the volume readout would distort it.
 *
 * The rehab template lists all of them, but most default to zero sets. A rehab
 * day is pick-and-choose — you do the two or three things that feel off, not the
 * whole list — and zero-set entries are dropped at commit, so the sheet can
 * offer everything without inflating what gets logged.
 */
export const REHAB_AREAS = [
  "rotator cuff",
  "shoulder blades",
  "neck",
  "thoracic spine",
  "wrists",
  "elbows",
  "deep core",
  "lower back",
  "hips",
  "hip flexors",
  "knees",
  "hamstrings",
  "calves",
  "ankles",
  "feet",
  "balance",
] as const;

/**
 * Declared here rather than imported from plans.ts, which imports this module:
 * the id is a plain string on both sides and a cycle would be worse.
 */
export const POWERLIFTING_PLAN_ID = "powerlifting";

export const DEFAULT_MUSCLE_GROUPS = [
  "chest",
  "back",
  "shoulders",
  "biceps",
  "triceps",
  "quads",
  "hamstrings",
  "glutes",
  "calves",
  "core",
] as const;

export type MuscleGroup = string;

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

/**
 * What a template is, not what role it plays — the active plan decides which
 * templates are required and which are offered as a bonus.
 *
 * "strength" is gym work with muscle groups and set counts.
 * "cardio" is a conditioning slot: it records an activity rather than sets.
 * "blank" is a scheduled session with nothing prescribed — a light day. It
 * fills its slot like any other, which is what separates it from "other".
 * "other" is activity outside the plan entirely. It never fills a slot.
 */
export type TemplateKind = "strength" | "cardio" | "blank" | "other";

export interface Template {
  id: string;
  name: string;
  kind: TemplateKind;
  /** muscle group -> suggested set count */
  sets: Record<MuscleGroup, number>;
  /**
   * Main lifts tracked by weight on this template. Only the powerlifting
   * templates declare any.
   */
  lifts?: readonly TemplateLift[];
  /** Headline copy for a blank sheet. */
  blankPrompt?: string;
  /** Fast-path suggestions offered on a blank or cardio sheet. */
  activities?: readonly string[];
  /**
   * A plan this template belongs to and only makes sense inside. "Squat day"
   * is not a coherent bonus session on the three day routine, so templates
   * naming a plan are hidden from every other one.
   */
  exclusiveTo?: string;
}

export const DEFAULT_TEMPLATES: readonly Template[] = [
  {
    id: "upper",
    name: "Upper body",
    kind: "strength",
    sets: { chest: 4, back: 4, shoulders: 3, biceps: 2, triceps: 2, core: 1 },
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
      back: 3,
      shoulders: 2,
      quads: 3,
      hamstrings: 2,
      glutes: 2,
      core: 2,
    },
  },
  {
    id: "push",
    name: "Push",
    kind: "strength",
    sets: { chest: 5, shoulders: 4, triceps: 4 },
  },
  {
    id: "pull",
    name: "Pull",
    kind: "strength",
    sets: { back: 6, biceps: 4, shoulders: 2 },
  },
  {
    id: "legs",
    name: "Legs",
    kind: "strength",
    sets: { quads: 5, hamstrings: 4, glutes: 4, calves: 4 },
  },
  {
    id: "rehab",
    name: "Rehab",
    kind: "strength",
    // Every rehab area is offered; the common ones carry a suggested count and
    // the rest start at zero. Kept out of the derived volume targets, which are
    // computed from the required templates only.
    sets: {
      "rotator cuff": 3,
      "shoulder blades": 0,
      neck: 2,
      "thoracic spine": 0,
      wrists: 0,
      elbows: 0,
      "deep core": 0,
      "lower back": 0,
      hips: 3,
      "hip flexors": 0,
      knees: 0,
      hamstrings: 0,
      calves: 0,
      ankles: 2,
      feet: 0,
      balance: 0,
    },
  },
  // --- powerlifting -------------------------------------------------------
  // Each lift day is the lift plus the one body part it is paired with, and
  // nothing else. The split is deliberately narrow: padding a squat day with
  // glutes, calves and core would put muscles on the sheet the plan never
  // asked for, and every one of them would then carry a weekly target that
  // nothing in the routine is programmed to hit.
  //
  // The lift's suggested sets are folded into its muscle when the weekly band
  // is derived, so a completed day lands inside the band rather than looking
  // like a shortfall.
  {
    id: "pl-squat",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Squat day",
    kind: "strength",
    lifts: [{ id: "squat", sets: 5 }],
    sets: { quads: 3 },
  },
  {
    id: "pl-shoulders-arms",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Shoulders and arms",
    kind: "strength",
    // "Arms" is biceps and triceps — the two groups the app already counts.
    sets: { shoulders: 5, biceps: 4, triceps: 4 },
  },
  {
    id: "pl-light",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Light day",
    kind: "blank",
    // Nothing prescribed on purpose: a light day is whatever you needed it to
    // be. Body parts can be added on the sheet if any of it was real work.
    sets: {},
    blankPrompt: "Remember, it's a light day.",
    activities: [
      "Mobility",
      "Core",
      "Easy conditioning",
      "Stretching",
      "Walk",
      "Yoga",
      "Foam rolling",
    ],
  },
  {
    id: "pl-deadlift",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Deadlift day",
    kind: "strength",
    lifts: [{ id: "deadlift", sets: 4 }],
    sets: { hamstrings: 3 },
  },
  {
    id: "pl-bench",
    exclusiveTo: POWERLIFTING_PLAN_ID,
    name: "Bench day",
    kind: "strength",
    lifts: [{ id: "bench", sets: 5 }],
    sets: { chest: 3 },
  },
  {
    id: "cardio",
    name: "Cardio",
    kind: "cardio",
    // Conditioning is recorded as an activity, not as sets per muscle.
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
