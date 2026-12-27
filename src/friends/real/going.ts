/**
 * What goes out: a workout, a quote or your numbers, in the shape the library
 * sends. share.ts has already decided what friends may see. The library checks it
 * once more, against the same list of body parts, and refuses the whole post if one
 * thing in it is wrong. So everything is made to fit here first.
 */
import { formatIsoDate, today } from "../../data/dates";
import { MUSCLE_GROUPS } from "../../data/muscles";
import { findMainLift } from "../../data/templates";
import type * as Library from "../protocol";
import type { CardPayload, SessionLike, WorkoutPayload } from "../protocol";
import type { Highlight, SharedWorkout, TrainingStats } from "../client";
import { displayText } from "../safe-text";
import { namesRehab } from "../share";

export type Protocol = typeof Library;

/** The plugin's own list, so a rehab part added there is private the same day. */
export const BODY_PARTS = MUSCLE_GROUPS;

/** Weights travel as whole hundredths. */
export const HUNDREDTHS = 100;

/** The longest a typed name can be and still go out, ending on a whole word. */
export function fitLabel({ cleanText, LABEL_LIMITS }: Protocol, text: string): string | null {
  for (let max = LABEL_LIMITS.units; max > 0; max--) {
    const cut = cleanText(displayText(text, max, ""), LABEL_LIMITS);
    if (typeof cut !== "string") return cut.text;
    if (cut === "empty") return null;
  }
  return null;
}

/** Null when nothing is left that friends may see. */
export function workoutToSend(
  library: Protocol,
  workout: SharedWorkout,
  highlight: Highlight | null,
): WorkoutPayload | null {
  const sets: Record<string, number> = {};
  const parts: Record<string, string> = {};
  const add = (id: string, count: number) => {
    sets[id] = (sets[id] ?? 0) + count;
  };
  for (const { id, label, sets: count } of workout.parts) {
    const name = fitLabel(library, label);
    if (name === null) continue;
    parts[id] = name;
    add(id, count);
  }
  // A lift is given the way a note has it: one weight per set, counted under the
  // body part as well. No weight is 0, which the library sends as "not told".
  const lifts: Record<string, number[]> = {};
  for (const { id, sets: count, weights } of workout.lifts) {
    const bars = weights ? [...weights] : Array.from({ length: count }, () => 0);
    lifts[id] = bars.slice(0, MOST_LIFT_SETS);
    const muscle = findMainLift(id)?.muscle;
    if (muscle !== undefined) add(muscle, lifts[id].length);
  }
  const session: SessionLike = {
    dateIso: workout.day,
    weekKey: "",
    templateId: workout.workout,
    sets,
    minutes: totalMinutes(workout),
    lifts,
    liftUnit: workout.unit,
    activities: workout.activities.flatMap(({ name, minutes }) => {
      const words = fitLabel(library, name);
      return words === null ? [] : [{ name: words, minutes }];
    }),
    kept: false,
  };
  // Asked here as well, whatever the screen did. The library only knows a name that
  // is a rehab part, not one that has it in a list.
  const name = workout.name === null || namesRehab(workout.name, false) ? null : workout.name;
  return library.buildWorkout(session, {
    // Decided already: a lift nobody may see the weight of has none.
    shareWeights: workout.lifts.some((lift) => lift.weights !== null),
    bodyParts: BODY_PARTS,
    names: { day: name === null ? null : fitLabel(library, name), parts },
    highlight: highlight === null ? null : highlightToSend(library, highlight),
  });
}

/**
 * The whole workout, unless nothing but activities is left of it. Then it is the
 * sum of those: a run of 30 minutes in a total of 50 says that 20 were held back.
 */
function totalMinutes({ parts, lifts, activities, minutes }: SharedWorkout): number | null {
  if (parts.length + lifts.length > 0 || activities.length === 0) return minutes;
  const timed = activities.flatMap((activity) => activity.minutes ?? []);
  return timed.length === 0 ? null : timed.reduce((sum, one) => sum + one, 0);
}

const MOST_LIFT_SETS = 15;

/** One that friends could not be shown is left out. The workout still goes. */
function highlightToSend(
  { isMilestone }: Protocol,
  highlight: Highlight,
): WorkoutPayload["highlight"] {
  switch (highlight.kind) {
    case "first":
      return highlight;
    case "streak":
      return isMilestone(highlight.weeks) ? highlight : null;
    case "week":
      return highlight.days >= 1 && highlight.days <= 7 ? highlight : null;
    case "record": {
      const { lift, weight } = highlight;
      if (lift !== "squat" && lift !== "bench" && lift !== "deadlift") return null;
      return weight > 0 ? { kind: "record", lift, weight: Math.round(weight * HUNDREDTHS) } : null;
    }
  }
}

const upTo = (max: number, value: number): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : 0;

/**
 * The numbers on your profile, and only those. The library has room for totals per
 * body part and for all time as well. No screen shows them and the page that turns
 * Friends on does not mention them, so they stay empty.
 */
export function cardToSend(stats: TrainingStats): CardPayload {
  const now = formatIsoDate(today());
  return {
    kind: "card",
    streak: upTo(2600, stats.weekStreak),
    best: upTo(2600, stats.bestStreak),
    sessions: { week: 0, month: upTo(999, stats.monthWorkouts), all: 0 },
    week: {},
    all: {},
    // A note can be dated ahead by hand.
    last: stats.asOf > now ? now : stats.asOf,
  };
}
