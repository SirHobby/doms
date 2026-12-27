/**
 * Whose words are these? The plugin's own, or somebody's.
 *
 * Both are shown to friends. It still matters which is which: ours can be put in
 * the middle of a phrase and lower cased, and theirs are left exactly as they
 * were typed, and only ever set as text.
 */
import { muscleLabel } from "../data/muscles";
import { ACTIVITY_SECTIONS, activityLabel, CARDIO_ACTIVITIES } from "../data/activities";
import type { Template } from "../data/templates";

const OUR_ACTIVITIES: ReadonlySet<string> = new Set<string>([
  ...CARDIO_ACTIVITIES,
  ...ACTIVITY_SECTIONS.flatMap((section) => section.names),
]);

export function isOurActivity(name: string): boolean {
  return OUR_ACTIVITIES.has(name);
}

/**
 * What to call things a note only has an id for. The labels live in settings, so
 * they have to be looked up here and sent along: a friend's device has no way to.
 */
/** A day somebody saved: what they call it, and what is on it. */
export interface SavedDay {
  name: string;
  parts: readonly string[];
  activities: readonly string[];
}

export interface Names {
  /** Null for a workout of ours. */
  day: (templateId: string) => SavedDay | null;
  part: (id: string) => string;
  activity: (name: string) => string;
}

export function namesFrom(templates: readonly Template[]): Names {
  return {
    day: (id) => {
      const day = templates.find((template) => template.id === id && template.userDefined);
      if (!day) return null;
      return {
        name: day.name,
        parts: Object.keys(day.sets),
        activities: Object.keys(day.activities ?? {}),
      };
    },
    part: muscleLabel,
    activity: activityLabel,
  };
}
