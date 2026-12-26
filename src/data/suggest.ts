import type { Plan } from "./plans";
import type { SlotState, WeekState } from "./types";

export interface Suggestion {
  slot: SlotState;
  /** Copy for the nudge, or null for the plain "next up" case. */
  nudge: string | null;
}

/**
 * The time pressure recommendation: if the week is more than half over and the
 * user is behind, surface the slot that salvages the week rather than the one
 * that is merely next (spec §2).
 *
 * Which slot that is belongs to the plan — full body on the three day plan, a
 * light day on powerlifting — so it is read from `plan.catchUpTemplateId`
 * rather than hardcoded. Plans that name none simply get no nudge.
 */
const FULL_BODY_ID = "full";

export function isSecondHalfOfWeek(week: WeekState): boolean {
  // 7 days, so "more than half over" is day 4 onward, i.e. 3 or fewer left.
  return week.daysLeft <= 3;
}

/**
 * "Behind" scales with the plan: under half the week's days trained. On the
 * three day plan that is the original "fewer than two".
 *
 * Days, not slots: two custom workouts leave every slot open, but that week
 * needs one more day, not rescuing.
 */
function isBehind(week: WeekState): boolean {
  return week.requiredDone < week.requiredTotal / 2;
}

export function catchUpTemplateId(plan?: Plan): string | null {
  return plan?.catchUpTemplateId ?? (plan ? null : FULL_BODY_ID);
}

export function shouldNudgeCatchUp(week: WeekState, plan?: Plan): boolean {
  const id = catchUpTemplateId(plan);
  if (!id) return false;
  return (
    isSecondHalfOfWeek(week) &&
    isBehind(week) &&
    week.slots.some((slot) => slot.templateId === id && !slot.done)
  );
}

/**
 * The app suggests a next slot but never blocks one (spec §2). This only
 * affects ordering and a line of copy.
 */
export function suggestNext(week: WeekState, plan?: Plan): Suggestion | null {
  const open = week.slots.filter((slot) => !slot.done);
  if (open.length === 0) return null;

  if (shouldNudgeCatchUp(week, plan)) {
    const id = catchUpTemplateId(plan);
    const catchUp = open.find((slot) => slot.templateId === id);
    if (catchUp) {
      return { slot: catchUp, nudge: "Short on time? Do this one." };
    }
  }

  return { slot: open[0], nudge: null };
}

/** Open slots in suggested order, completed ones after (spec §4.1). */
export function orderSlots(week: WeekState, plan?: Plan): SlotState[] {
  const suggestion = suggestNext(week, plan);
  const open = week.slots.filter((slot) => !slot.done);
  const done = week.slots.filter((slot) => slot.done);

  if (suggestion) {
    const rest = open.filter((slot) => slot !== suggestion.slot);
    return [suggestion.slot, ...rest, ...done];
  }
  return [...open, ...done];
}
