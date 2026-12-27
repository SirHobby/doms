/**
 * What leaves this device when a workout is shared.
 *
 * One function decides, and both the preview in the turn-on screen and the real
 * thing go through it, so the preview cannot promise something else.
 *
 * Names are shared, whether they are ours or typed: a saved day, a body part, an
 * activity. Rehab is not, and neither is the text of a note. Rehab is left out
 * before anything is added up, so no total can give it away.
 */
import { activitiesOf } from "../data/activities";
import { findMuscle, MUSCLE_GROUPS, MUSCLE_SECTION_LABELS } from "../data/muscles";
import { CUSTOM_TEMPLATE_ID, DEFAULT_TEMPLATES, findMainLift, findTemplate } from "../data/templates";
import type { SessionRecord } from "../data/types";
import { suggestDayName } from "../data/workout";
import { convertWeight } from "../settings/units";
import type { Highlight, SharedActivity, SharedLift, SharedPart, SharedWorkout } from "./client";
import { once } from "./lazy";
import { isOurActivity, type Names, type SavedDay } from "./names";
import { displayText } from "./safe-text";

/** Never shared, whole. Rehab sets inside another workout are left out too. */
const REHAB_TEMPLATE_ID = "rehab";
/** As long as the plugin lets a saved day's name be. */
export const MAX_TYPED = 40;

const fold = (text: string) => text.normalize("NFKC").trim().toLowerCase();

/**
 * Everything the plugin files under rehab, by id and by label.
 *
 * Read from the one list of body parts, so a new rehab part is private the day it
 * is added. By label as well, because a note can be written by hand, and "Knees"
 * typed there is the same knees.
 */
const rehabNames = once<ReadonlySet<string>>(
  () =>
    new Set([
      REHAB_TEMPLATE_ID,
      fold(MUSCLE_SECTION_LABELS.rehab),
      ...MUSCLE_GROUPS.filter((muscle) => muscle.section === "rehab").flatMap((muscle) => [
        fold(muscle.id),
        fold(muscle.label),
      ]),
    ]),
);

/** What people call it themselves. The plugin has none of these on its list. */
const TYPED_REHAB: readonly string[] = [
  "rehabilitation",
  "prehab",
  "physio",
  "physiotherapy",
  "physical therapy",
];

/**
 * Also asked about the name of a day and of an activity. Those are shown as they
 * were typed, but one called just "Rehab" would say what we promise never to.
 */
export function isRehab(name: string): boolean {
  const plain = fold(cleaned(name));
  return rehabNames().has(plain) || TYPED_REHAB.includes(plain);
}

/** What the plugin calls a day of nothing but the rotator cuff and its neighbours. */
const shoulderRehab = once(() => fold(suggestDayName(["rotator cuff", "shoulder blades"], [])));
const spaced = (text: string) => ` ${fold(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/**
 * Every way the name of a day could have one of them in it: each half of "Shins &
 * tibialis", and one knee as well as two.
 */
const rehabWords = once<readonly string[]>(() => [
  ...new Set(
    [...rehabNames(), ...TYPED_REHAB]
      .flatMap((name) => [name, ...name.split(/ & | and /)])
      .flatMap((name) => [name, oneOf(name), `${oneOf(name)}s`])
      .map(spaced),
  ),
]);

/** "knees" to "knee". Enough for the names on that list, not for English. */
function oneOf(name: string): string {
  return name
    .replace(/feet$/, "foot")
    .replace(/arches$/, "arch")
    .replace(/([^s])s$/, "$1");
}

/**
 * Would the name of a day say which rehab was in it?
 *
 * Names people typed are shared. But an empty name box fills itself in, with what
 * the day has in it: "Chest and knees". Nobody typed that, and it is on days that
 * were saved long before there was anybody to share them with. Such a list is
 * known by one of its entries being rehab. A name that only has the word in it,
 * such as "Neck day", is left out when there really was rehab that day.
 */
export function namesRehab(name: string, hadRehab: boolean): boolean {
  const whole = fold(cleaned(name)).replace(/ \d+$/, "");
  // A list ends in "and more", or in what was left of that when it was cut to fit.
  const entries = whole.replace(/ a(?:nd?(?: m(?:ore?|o)?)?)?$/, "").split(/, | and /);
  if (entries.some((entry) => rehabNames().has(entry) || entry === shoulderRehab())) return true;
  // Or in the middle of the last body part.
  const end = entries[entries.length - 1] ?? "";
  if (whole.length >= MAX_TYPED - 3 && end.length > 3 && [...rehabNames()].some((rehab) => rehab.startsWith(end))) return true;
  return hadRehab && rehabWords().some((words) => spaced(cleaned(name)).includes(words));
}

/**
 * What friends see a day called.
 *
 * Its own name, unless that says what was held back. Then it is named again from
 * what they do see, the way the plugin names a day itself. With one or two things
 * left the card says them, so there is no need for a name on top.
 */
function sharedName(
  day: SavedDay | null,
  session: LoggedWorkout,
  hadRehab: boolean,
  shared: { parts: readonly SharedPart[]; lifts: readonly SharedLift[] },
): string | null {
  if (day === null) return null;
  // "Arms and abs" has no rehab in it, until the abs were the deep core. It was
  // named after the day as it was saved, or after today, and "2" is only a number.
  const bare = cleaned(day.name).replace(/ \d+$/, "");
  const isMadeUp = [
    suggestDayName(Object.keys(session.sets), listedActivities(session).map(({ name }) => name)),
    suggestDayName(day.parts, day.activities),
  ].some((made) => made === bare || (bare.length >= MAX_TYPED - 4 && made.startsWith(bare)));
  if (!namesRehab(day.name, hadRehab) && !(hadRehab && isMadeUp)) return typed(day.name) || null;

  const ids = new Set([
    ...shared.lifts.flatMap(({ id }) => findMainLift(id)?.muscle ?? []),
    ...shared.parts.map(({ id }) => id),
  ]);
  if (ids.size < 3) return null;
  const again = suggestDayName([...ids], []);
  return again === "" || namesRehab(again, true) ? null : typed(again);
}

/** Is there any point offering to share this one? */
export function canShare(templateId: string): boolean {
  return templateId !== REHAB_TEMPLATE_ID;
}

/**
 * The parts of a logged workout this file looks at.
 *
 * `activities` is on notes that list several, each with its own time. A note with
 * one says so in `activity` and `minutes`, as they always have.
 */
export type LoggedWorkout = Pick<
  SessionRecord,
  "dateIso" | "templateId" | "activity" | "sets" | "lifts" | "liftUnit" | "minutes"
> & {
  activities?: readonly { name: string; minutes: number | null }[];
};

export interface SharingRules {
  /** Bar weights are only sent when somebody has switched them on. */
  weights: boolean;
  names: Names;
}

/** Null when nothing is left to share, such as a day of nothing but rehab. */
export function toSharedWorkout(
  session: LoggedWorkout,
  { weights, names }: SharingRules,
): SharedWorkout | null {
  if (!canShare(session.templateId)) return null;

  const template = findTemplate(session.templateId, DEFAULT_TEMPLATES);
  const { lifts, setsOf } = sharedLifts(session, weights);
  const parts: SharedPart[] = [];
  const listed = listedActivities(session);
  let hadRehab = listed.some(
    (entry) => isRehab(entry.name) || isRehab(names.activity(entry.name)),
  );
  for (const [id, logged] of Object.entries(session.sets)) {
    const label = names.part(id);
    if (isRehab(id) || isRehab(label)) {
      hadRehab = true;
      continue;
    }
    // A note folds lift sets into the muscle they train. Take them back out, or
    // a friend counts them twice.
    const sets = logged - (setsOf.get(id) ?? 0);
    const words = findMuscle(id) ? label : typed(label);
    if (sets > 0 && words !== "") parts.push({ id, label: words, sets });
  }
  const activities = sharedActivities(session, names);

  // An activity nobody named is still one. A workout with nothing left of it is
  // not: it was rehab, whichever button it was logged with.
  const isActivity =
    template !== null &&
    template.kind !== "strength" &&
    session.activity === null &&
    (session.activities ?? []).length === 0 &&
    Object.keys(session.sets).length === 0;
  if (parts.length + lifts.length + activities.length === 0 && !isActivity) return null;

  const day = names.day(session.templateId);
  // Skipped today, it is still in the name of the day.
  const isOnTheDay =
    day !== null &&
    (day.parts.some((id) => isRehab(id) || isRehab(names.part(id))) ||
      day.activities.some((name) => isRehab(name) || isRehab(names.activity(name))));
  return {
    day: session.dateIso,
    workout: template?.id ?? CUSTOM_TEMPLATE_ID,
    name: sharedName(day, session, hadRehab || isOnTheDay, { parts, lifts }),
    activities,
    parts,
    lifts,
    unit: session.liftUnit,
    // A total is what its activities add up to. With one of them left out, the
    // difference would say to the minute how long it took.
    minutes: activities.length < listed.length ? addUp(activities) : session.minutes,
  };
}

/** Judged as it will be read. A hidden character in "Knees" is not seen by anybody. */
function cleaned(text: string): string {
  if (isPlain(text)) return text;
  // The library drops the two joiners between letters, so they can't hide a word here.
  return displayText(text, MAX_TYPED * 4, "").replace(/[\u200c\u200d]/g, "");
}

/**
 * Letters, digits and signs from any keyboard, with one space between them. There
 * is nothing to clean in those, and nearly every name is one. The feed and Stats
 * ask for every part of every post, which took as long as drawing them.
 */
export function isPlain(text: string): boolean {
  return text.length <= MAX_TYPED && /^[!-~]+(?: [!-~]+)*$/.test(text);
}

/** Words somebody typed, cleaned the same way they will be on the other side. */
function typed(text: string): string {
  return displayText(text, MAX_TYPED, "");
}

function sharedLifts(
  session: LoggedWorkout,
  weights: boolean,
): { lifts: SharedLift[]; setsOf: Map<string, number> } {
  const lifts: SharedLift[] = [];
  const setsOf = new Map<string, number>();
  for (const [id, bars] of Object.entries(session.lifts)) {
    const lift = findMainLift(id);
    if (!lift || bars.length === 0) continue;
    lifts.push({ id: lift.id, sets: bars.length, weights: weights ? [...bars] : null });
    setsOf.set(lift.muscle, (setsOf.get(lift.muscle) ?? 0) + bars.length);
  }
  return { lifts, setsOf };
}

/** Null when none of them was timed. */
function addUp(activities: readonly SharedActivity[]): number | null {
  const timed = activities.flatMap(({ minutes }) => (minutes === null ? [] : [minutes]));
  return timed.length === 0 ? null : timed.reduce((sum, minutes) => sum + minutes, 0);
}

const listedActivities = (session: LoggedWorkout) =>
  activitiesOf({ ...session, activities: session.activities ?? [] });

function sharedActivities(session: LoggedWorkout, names: Names): SharedActivity[] {
  return listedActivities(session).flatMap((entry) => {
    const name = names.activity(entry.name);
    const words = isOurActivity(name) ? name : typed(name);
    if (words === "" || isRehab(entry.name) || isRehab(name)) return [];
    return [{ name: words, minutes: entry.minutes }];
  });
}

/** The words in a shared workout that somebody typed, the day's own name first. */
export function typedNames({ name, activities, parts }: SharedWorkout): string[] {
  return [
    ...(name === null ? [] : [name]),
    ...activities.map((entry) => entry.name).filter((entry) => !isOurActivity(entry)),
    ...parts.filter((part) => !findMuscle(part.id)).map((part) => part.label),
  ];
}

// --- worth celebrating ------------------------------------------------------

const EARLY_MILESTONES = [5, 10, 20, 30, 40, 52] as const;
const YEAR_OF_WEEKS = 52;

/**
 * The streak worth telling friends about after going from `before` weeks to
 * `after`, or null. Past the first year it is once a year.
 */
export function milestoneReached(before: number, after: number): number | null {
  if (after <= before) return null;
  const years = Math.floor(after / YEAR_OF_WEEKS) * YEAR_OF_WEEKS;
  const early = EARLY_MILESTONES.filter((weeks) => weeks <= after);
  const best = Math.max(years, early[early.length - 1] ?? 0);
  return best > before ? best : null;
}

type LiftRecord = Extract<Highlight, { kind: "record" }>;

/**
 * The heaviest set of this workout that beats every earlier one of that lift.
 * The first time a lift is logged is a start, not a record.
 */
export function newRecord(
  session: SessionRecord,
  history: readonly SessionRecord[],
): LiftRecord | null {
  let record: LiftRecord | null = null;
  for (const [id, weights] of Object.entries(session.lifts)) {
    const top = Math.max(0, ...weights);
    const earlier = history
      .filter((other) => other.file.path !== session.file.path)
      .flatMap((other) =>
        Object.entries(other.lifts)
          .filter(([lift]) => lift === id)
          .flatMap(([, bars]) => bars)
          .map((bar) => convertWeight(bar, other.liftUnit, session.liftUnit)),
      );
    if (earlier.length === 0 || top <= Math.max(...earlier)) continue;
    if (!record || top > record.weight) record = { kind: "record", lift: id, weight: top };
  }
  return record;
}
