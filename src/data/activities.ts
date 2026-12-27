/**
 * Things you do that are not counted in sets: a hike, pickleball, a class.
 *
 * An activity is its name. Session notes say `activity: Hike`, so unlike a body
 * part there is no separate id, and two spellings that differ only in case are
 * the same activity.
 */

import { ownActivities } from "./own";
import type { SessionRecord } from "./types";

export interface ActivitySection {
  label: string;
  names: readonly string[];
}

export const ACTIVITY_SECTIONS: readonly ActivitySection[] = [
  {
    label: "Sports",
    names: [
      "Pickleball", "Padel", "Tennis", "Basketball", "Soccer", "Volleyball",
      "Badminton", "Squash", "Table tennis", "Golf", "Baseball", "Hockey",
      "Boxing", "Martial arts", "Sport",
    ],
  },
  {
    label: "Outdoors",
    names: [
      "Walk", "Hike", "Bike ride", "Run", "Rock climbing", "Ruck", "Trail run",
      "Mountain biking", "Skiing", "Snowboarding", "Ice skating", "Kayaking",
      "Paddleboarding", "Surfing", "Horse riding",
    ],
  },
  {
    label: "Cardio",
    names: [
      "Swim", "Easy run", "Zone 2 cycling", "Rowing intervals",
      "Incline treadmill walk", "Assault bike", "Stair climber", "Jump rope",
      "Elliptical", "Spin class", "HIIT class",
    ],
  },
  {
    label: "Classes, mind and body",
    names: ["Yoga", "Pilates", "Dance", "Barre", "Tai chi"],
  },
  {
    label: "Everyday",
    names: [
      "Yard work", "Housework", "Shoveling snow", "Moving house",
      "Playing with the kids",
    ],
  },
];

/** Offered first, before anyone has to open the whole list. */
export const COMMON_ACTIVITIES = [
  "Walk", "Run", "Bike ride", "Hike", "Swim", "Pickleball", "Yoga",
  "Rock climbing",
] as const;

/** The same, for a cardio slot. */
export const CARDIO_ACTIVITIES = [
  "Zone 2 cycling", "Rowing intervals", "Incline treadmill walk", "Easy run",
  "Assault bike", "Stair climber", "Jump rope", "Swim", "Ruck",
] as const;

/** A day is the ceiling; anything past it is a typo, not a workout. */
export const MAX_MINUTES = 1440;

/** One activity in a session. */
export interface LoggedActivity {
  name: string;
  /** Null when no time was recorded, which is not the same as none. */
  minutes: number | null;
}

export function sameActivity(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * What to call an activity. Only the user's own can be renamed, and renaming one
 * leaves notes alone, so the word in the note may not be the name any more.
 */
export function activityLabel(name: string): string {
  return ownActivities().find((own) => sameActivity(own.id, name))?.label ?? name;
}

/**
 * Every activity in a session, with its own time.
 *
 * A note with one activity says so in `activity` and `minutes`, as they always
 * have. With two or more there is a map as well, and `minutes` is their total.
 * If someone edits `activity` by hand to something the map does not mention,
 * both are shown: nothing the note says is hidden.
 */
export function activitiesOf(
  session: Pick<SessionRecord, "activity" | "activities" | "minutes">,
): readonly LoggedActivity[] {
  const first = session.activity?.trim() ?? "";
  const listed = session.activities ?? [];

  if (listed.length === 0) {
    return first ? [{ name: first, minutes: session.minutes }] : [];
  }
  if (!first || listed.some((entry) => sameActivity(entry.name, first))) {
    return listed;
  }
  return [{ name: first, minutes: null }, ...listed];
}

/** Time across several activities. Null when none of them was timed. */
export function totalMinutes(entries: readonly LoggedActivity[]): number | null {
  const timed = entries.flatMap(({ minutes }) => minutes ?? []);
  if (timed.length === 0) return null;
  return timed.reduce((sum, minutes) => sum + minutes, 0);
}

/** "1 h 30 m" past the hour, "45 min" below it. */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} m`;
}
