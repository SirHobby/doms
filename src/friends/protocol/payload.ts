/**
 * What friends may learn about a workout, and nothing else.
 *
 * Going out: built field by field from fixed lists, then checked again by
 * `sendable` at the last step before encryption, whoever built it. Names people
 * typed are shared, because they asked for that. So a list cannot say what they
 * contain; what it can do is hold back anything that is, or is called the same as,
 * a body part from the rehab section. The app hands over its own list of those.
 * Coming in: a friend is treated as hostile. Everything is checked against the
 * same shapes and limits and rebuilt from scratch. Which names are private is the
 * sender's business: judging it here would make two versions of the app with
 * different lists refuse each other's posts.
 */
import { utf8 } from "./bytes";
import { DAY_MS, PLAINTEXT_BYTES } from "./limits";
import { fields, int, list, oneOf, parseJson, token } from "./shape";
import { TOKEN_CHARS } from "./sizes";
import { cleanText, CREDIT_LIMITS, LABEL_LIMITS, nameSkeleton, QUOTE_LIMITS, type Cleaned } from "./text";

/**
 * Every body part that is not in the plugin's "rehab" section. The attack suite
 * compares both lists with src/data/muscles.ts and fails if they drift.
 */
export const SHARED_MUSCLES = [
  "chest",
  "shoulders",
  "triceps",
  "upper back",
  "lats and lower back",
  "biceps",
  "forearms",
  "quads",
  "hamstrings",
  "glutes",
  "calves",
  "core",
] as const;
export type SharedMuscle = (typeof SHARED_MUSCLES)[number];

/** One entry of the plugin's list of body parts. MUSCLE_GROUPS fits as it is. */
export interface BodyPart {
  id: string;
  label: string;
  section: string;
}

/**
 * The floor, for an app that hands over an old or empty list. The list that counts
 * is the app's own: a part added to its rehab section is private the same day.
 */
export const PRIVATE_NAMES = [
  "rehab",
  "rehab and accessory",
  "rotator cuff",
  "shoulder blades",
  "neck",
  "thoracic spine",
  "wrists",
  "elbows",
  "deep core",
  "lower back",
  "hips",
  "hips & glute medius",
  "hip flexors",
  "adductors",
  "adductors & groin",
  "knees",
  "tibialis anterior",
  "shins & tibialis",
  "ankles",
  "feet",
  "feet & arches",
  "balance",
  "jaw",
  "hands and fingers",
  "hands & fingers",
  "piriformis",
  "si joint",
  "it band",
  "achilles",
  "breathing",
] as const;

export type IsPrivate = (name: string) => boolean;

/** Compared the way names are: capitals, spaces and look-alike letters make no difference. */
export function privateNames(bodyParts: readonly BodyPart[]): IsPrivate {
  const rehab = bodyParts.filter((part) => part.section === "rehab").flatMap((part) => [part.id, part.label]);
  const names = new Set([...PRIVATE_NAMES, ...rehab].map((name) => nameSkeleton(name)));
  return (name) => names.has(nameSkeleton(name));
}

/**
 * Without sets, the time is the time of the activities that are shared. Always, or
 * the difference would say to the minute how long the rest was.
 */
function total(minutes: number | null, hasSets: boolean, activities: readonly { minutes: number | null }[]): number | null {
  if (hasSets || activities.length === 0) return minutes;
  const known = activities.flatMap((activity) => activity.minutes ?? []);
  return known.length === 0 ? null : wholeMinutes(known.reduce((sum, item) => sum + item, 0));
}

/** Is one of them in a name, as words? "Chest and knees" has one, "Kneeling" does not. */
function mentions(name: string, isPrivate: IsPrivate): boolean {
  const words = name.split(/[\s,+/;:()]+/).filter((word) => word !== "");
  return words.some((_, from) => words.slice(from, from + 6).some((_word, more) => isPrivate(words.slice(from, from + more + 1).join(" "))));
}

/**
 * The app makes up names from everything that was picked, so a day can be called
 * "Chest and knees" by nobody's choice. If something was held back and the name says
 * so, it gets one from what is left. If nothing was, the name is the user's own.
 */
function dayName(name: string | null, heldBack: boolean, shown: readonly string[], isPrivate: IsPrivate): string | null {
  if (name === null || isPrivate(name)) return null;
  if (!heldBack || !mentions(name, isPrivate)) return name;
  const [first, second] = shown;
  if (first === undefined) return null;
  const start = first.charAt(0).toUpperCase() + first.slice(1);
  return label(second === undefined ? start : shown.length === 2 ? `${start} and ${second}` : `${start}, ${second} and more`);
}

/** Built-in workouts by id. A day the user named is "custom", with its name beside it. */
export const SHARED_TEMPLATES = [
  "upper",
  "lower",
  "full",
  "push",
  "pull",
  "legs",
  "pl-push-heavy",
  "pl-pull",
  "pl-legs-a",
  "pl-push-moderate",
  "pl-legs-b",
  "cardio",
  "custom",
  "other",
] as const;
export type SharedTemplate = (typeof SHARED_TEMPLATES)[number];

/** Workouts that are worth a post with nothing listed on them. */
const NOTHING_NEEDED: readonly SharedTemplate[] = ["cardio", "other"];

export const SHARED_LIFTS = ["squat", "bench", "deadlift"] as const;
export type SharedLift = (typeof SHARED_LIFTS)[number];

const UNITS = ["lb", "kg"] as const;
export type Unit = (typeof UNITS)[number];

const MAX_SETS = 99;
const MAX_MINUTES = 1440;
const MAX_TOTAL = 99_999;
const MAX_LIFT_SETS = 15;
const MAX_ACTIVITIES = 6;
const MAX_OWN_PARTS = 8;
/** Weights travel as whole hundredths, so there are no fractions to argue about. */
const MAX_HUNDREDTHS = 200_000;
const MAX_WEEKS = 2600;
/** How old a workout may be and still be worth telling friends about. */
const MAX_AGE_DAYS = 31;

export type SharedSets = Readonly<Partial<Record<SharedMuscle, number>>>;

export interface Activity {
  /** Ours or typed. Both are shown the same way: as text, through FriendText. */
  name: string;
  /** Null when it was not timed, which is not the same as none. */
  minutes: number | null;
}

export interface LiftSets {
  id: SharedLift;
  sets: number;
  /** One per set in hundredths of the unit, or null when they keep weights to themselves. */
  weights: readonly number[] | null;
}

export type Highlight =
  | { kind: "first" }
  | { kind: "streak"; weeks: number }
  | { kind: "record"; lift: SharedLift; weight: number }
  /** Reached the days their week asks for. */
  | { kind: "week"; days: number };

export interface WorkoutPayload {
  kind: "workout";
  date: string;
  template: SharedTemplate;
  /** What they called a day they saved themselves. */
  name: string | null;
  /** Sets per body part, without the ones listed under `lifts`. */
  sets: SharedSets;
  /** Body parts they added themselves. */
  own: readonly { name: string; sets: number }[];
  activities: readonly Activity[];
  lifts: readonly LiftSets[];
  unit: Unit;
  minutes: number | null;
  highlight: Highlight | null;
}

/**
 * A milestone on its own. Read, but never sent: a streak goes out as the highlight of a
 * workout. By itself it would say that the day had nothing to show for it, which a
 * day someone simply did not share never does. In other words, rehab.
 */
export interface StreakPayload {
  kind: "streak";
  weeks: number;
}

/** Someone's own words, or words they liked. Show them through FriendText. */
export interface QuotePayload {
  kind: "quote";
  text: string;
  /** Who said it, or null. */
  credit: string | null;
}

export interface CardPayload {
  kind: "card";
  streak: number;
  best: number;
  /** Every workout, private ones too. A bare number, which never says which kind. */
  sessions: { week: number; month: number; all: number };
  /** Body parts of the workouts that were not kept private. */
  week: SharedSets;
  all: SharedSets;
  /** The last day trained, of any kind. A streak nobody is feeding runs out. */
  last: string | null;
}

export interface DeletePayload {
  kind: "delete";
  /** The post to drop, and where it sat in the author's sequence. */
  id: string;
  stream: number;
  counter: number;
}

/** What can appear in the feed. */
export type PostPayload = WorkoutPayload | StreakPayload | QuotePayload;
export type Payload = PostPayload | CardPayload | DeletePayload;

// --- going out ------------------------------------------------------------------

/** The parts of the plugin's SessionRecord this file is allowed to look at. */
export interface SessionLike {
  dateIso: string;
  weekKey: string;
  templateId: string;
  sets: Readonly<Record<string, number>>;
  minutes: number | null;
  lifts: Readonly<Record<string, readonly number[]>>;
  liftUnit: Unit;
  activities: readonly Activity[];
  /** Its owner chose not to share this one. */
  kept: boolean;
}

/** Names the user typed, by the id a note has for them. */
export interface TypedNames {
  /** A saved day. Null for a workout of ours. */
  day: string | null;
  /** Body parts the user added. */
  parts: Readonly<Record<string, string>>;
}

export const NO_NAMES: TypedNames = { day: null, parts: {} };

/** Which body part a main lift is already counted under, as in src/data/templates.ts. */
export const LIFT_MUSCLE: Readonly<Record<SharedLift, SharedMuscle>> = { squat: "quads", bench: "chest", deadlift: "hamstrings" };

function label(text: string): string | null {
  const clean = cleanText(text, LABEL_LIMITS);
  return typeof clean === "string" ? null : clean.text;
}

/**
 * What a body part goes out as, when it is not one of SHARED_MUSCLES: by the app's
 * own label, else by the name the user gave it. One that nobody has a name for was
 * written into the note by hand, so its id is a typed name like any other.
 */
function partName(id: string, bodyParts: readonly BodyPart[], typed: TypedNames["parts"]): string {
  return bodyParts.find((part) => part.id === id)?.label ?? new Map(Object.entries(typed)).get(id) ?? id;
}

function wholeMinutes(minutes: number | null): number | null {
  const whole = minutes === null ? 0 : Math.round(minutes);
  return whole < 1 ? null : Math.min(MAX_MINUTES, whole);
}

function pickSets(sets: Readonly<Record<string, number>>, max: number): Partial<Record<SharedMuscle, number>> {
  const shared: Partial<Record<SharedMuscle, number>> = {};
  for (const [muscle, count] of Object.entries(sets)) {
    const known = oneOf(muscle, SHARED_MUSCLES);
    if (known !== null && count >= 1) shared[known] = Math.min(max, Math.round(count));
  }
  return shared;
}

function pickLifts(session: SessionLike, shareWeights: boolean): LiftSets[] {
  return SHARED_LIFTS.flatMap((id) => {
    const bars = (session.lifts[id] ?? []).slice(0, MAX_LIFT_SETS);
    if (bars.length === 0) return [];
    const weights = bars.map((bar) => Math.round(bar * 100));
    const fine = weights.every((weight) => weight >= 1 && weight <= MAX_HUNDREDTHS);
    return [{ id, sets: bars.length, weights: shareWeights && fine ? weights : null }];
  });
}

/**
 * The post for a session, or null when there is nothing friends should see. A
 * rehab day is never a post, not even for the calf sets in it.
 *
 * Minutes go whenever they were recorded. Leaving them out only when something was
 * held back would be the very mark that says so.
 */
export interface Sharing {
  shareWeights: boolean;
  /** The app's whole list. */
  bodyParts: readonly BodyPart[];
  names?: TypedNames;
  highlight?: Highlight | null;
}

export function buildWorkout(session: SessionLike, options: Sharing): WorkoutPayload | null {
  if (session.kept || session.templateId === "rehab") return null;
  const names = options.names ?? NO_NAMES;
  const isPrivate = privateNames(options.bodyParts);
  const template = oneOf(session.templateId, SHARED_TEMPLATES) ?? "custom";
  const lifts = pickLifts(session, options.shareWeights);
  // A note counts lift sets under their body part as well. Take them back out.
  const inLifts = (muscle: string): number => lifts.reduce((sum, lift) => sum + (LIFT_MUSCLE[lift.id] === muscle ? lift.sets : 0), 0);
  const sets = pickSets(Object.fromEntries(Object.entries(session.sets).map(([muscle, count]) => [muscle, count - inLifts(muscle)])), MAX_SETS);
  const own = Object.entries(session.sets).flatMap(([id, count]) => {
    const name = isPrivate(id) || oneOf(id, SHARED_MUSCLES) !== null ? null : label(partName(id, options.bodyParts, names.parts));
    return name === null || isPrivate(name) || !(count >= 1) ? [] : [{ name, sets: Math.min(MAX_SETS, Math.round(count)) }];
  });
  const activities = session.activities.flatMap((activity) => {
    const name = label(activity.name);
    return name === null || isPrivate(name) ? [] : [{ name, minutes: wholeMinutes(activity.minutes) }];
  });
  const something = Object.keys(sets).length + own.length + lifts.length + activities.length > 0;
  const heldBack = Object.values(session.sets).some((count) => count > 0) || session.activities.length > 0;
  if (!something && (heldBack || !NOTHING_NEEDED.includes(template))) return null;
  const highlight = options.highlight ?? null;
  const day = names.day === null ? null : label(names.day);
  const hasPrivate =
    Object.entries(session.sets).some(([id, count]) => count > 0 && (isPrivate(id) || isPrivate(partName(id, options.bodyParts, names.parts)))) ||
    session.activities.some((activity) => isPrivate(activity.name));
  const shown = [...new Set([...Object.keys(sets), ...lifts.map((lift) => LIFT_MUSCLE[lift.id])]), ...own.map((part) => part.name), ...activities.map((activity) => activity.name)];
  return trimmed({
    kind: "workout",
    date: session.dateIso,
    template,
    name: dayName(day, hasPrivate, shown, isPrivate),
    sets,
    own: own.slice(0, MAX_OWN_PARTS),
    activities: activities.slice(0, MAX_ACTIVITIES),
    lifts,
    unit: session.liftUnit,
    minutes: total(wholeMinutes(session.minutes), Object.keys(sets).length + own.length + lifts.length > 0, activities),
    // A record says a weight, so it needs the same permission.
    highlight: highlight?.kind === "record" && !options.shareWeights ? null : highlight,
  });
}

/** What a message has left for the workout itself, beside ids, numbers and the thread key. */
const ROOM = PLAINTEXT_BYTES - 170;

/** Long names in many-byte alphabets can add up to more than one message holds. The last ones go. */
function trimmed(workout: WorkoutPayload): WorkoutPayload {
  let out = workout;
  while (utf8(JSON.stringify(encodePayload(out))).length > ROOM && out.own.length + out.activities.length > 0) {
    out = out.own.length >= out.activities.length ? { ...out, own: out.own.slice(0, -1) } : { ...out, activities: out.activities.slice(0, -1) };
  }
  return out;
}

const EARLY_MILESTONES = [5, 10, 20, 30, 40];
const YEAR_OF_WEEKS = 52;

/** 5, 10, 20, 30, 40, then every full year. The same list as the screens. */
export function isMilestone(weeks: number): boolean {
  return EARLY_MILESTONES.includes(weeks) || (weeks >= YEAR_OF_WEEKS && weeks <= MAX_WEEKS && weeks % YEAR_OF_WEEKS === 0);
}

export function buildStreak(weeks: number): StreakPayload | null {
  return isMilestone(weeks) ? { kind: "streak", weeks } : null;
}

/** Cleaned and ready to send, or what is wrong with it. */
export function buildQuote(text: string, credit: string | null): QuotePayload | "empty" | "too_long" {
  const words = cleanText(text, QUOTE_LIMITS);
  const by: Cleaned = credit === null ? "empty" : cleanText(credit, CREDIT_LIMITS);
  if (typeof words === "string") return words;
  if (by === "too_long") return by;
  return { kind: "quote", text: words.text, credit: by === "empty" ? null : by.text };
}

/**
 * Everyone's stats card.
 *
 * Workouts are counted, all of them, as bare numbers. The streak is the one the
 * app shows its owner. Body parts are added up only from workouts that were not
 * kept private and are not rehab. So a rehab day and a day someone simply did not
 * share move exactly the same numbers by exactly the same amount.
 */
export function buildCard(
  sessions: readonly SessionLike[],
  streaks: { current: number; best: number },
  now: { weekKey: string; dateIso: string },
): CardPayload {
  const week: Partial<Record<SharedMuscle, number>> = {};
  const all: Partial<Record<SharedMuscle, number>> = {};
  const counts = { week: 0, month: 0, all: 0 };
  let last: string | null = null;
  for (const session of sessions) {
    counts.all++;
    if (session.dateIso.slice(0, 7) === now.dateIso.slice(0, 7)) counts.month++;
    if (session.weekKey === now.weekKey) counts.week++;
    if (last === null || session.dateIso > last) last = session.dateIso;
    if (session.kept || session.templateId === "rehab") continue;
    const sets = pickSets(session.sets, MAX_SETS);
    for (const muscle of SHARED_MUSCLES) {
      const count = sets[muscle] ?? 0;
      if (count > 0) all[muscle] = Math.min(MAX_TOTAL, (all[muscle] ?? 0) + count);
      if (count > 0 && session.weekKey === now.weekKey) week[muscle] = Math.min(MAX_TOTAL, (week[muscle] ?? 0) + count);
    }
  }
  const cap = (value: number, max: number): number => Math.max(0, Math.min(max, Math.round(value)));
  return {
    kind: "card",
    streak: cap(streaks.current, MAX_WEEKS),
    best: cap(streaks.best, MAX_WEEKS),
    sessions: { week: cap(counts.week, 99), month: cap(counts.month, 999), all: cap(counts.all, MAX_TOTAL) },
    week,
    all,
    last,
  };
}

function encodeHighlight(highlight: Highlight): unknown {
  switch (highlight.kind) {
    case "first":
      return ["f"];
    case "streak":
      return ["s", highlight.weeks];
    case "record":
      return ["r", highlight.lift, highlight.weight];
    case "week":
      return ["w", highlight.days];
  }
}

/** The wire form: short keys, fixed order, only what the types above allow. */
export function encodePayload(payload: Payload): unknown {
  switch (payload.kind) {
    case "workout":
      return {
        k: "w",
        d: payload.date,
        t: payload.template,
        s: payload.sets,
        u: payload.unit,
        ...(payload.name === null ? {} : { c: payload.name }),
        ...(payload.own.length === 0 ? {} : { o: payload.own.map((part) => [part.name, part.sets]) }),
        ...(payload.activities.length === 0 ? {} : { a: payload.activities.map((activity) => [activity.name, activity.minutes]) }),
        ...(payload.lifts.length === 0 ? {} : { l: payload.lifts.map((lift) => [lift.id, lift.sets, lift.weights]) }),
        ...(payload.minutes === null ? {} : { m: payload.minutes }),
        ...(payload.highlight === null ? {} : { h: encodeHighlight(payload.highlight) }),
      };
    case "streak":
      return { k: "s", n: payload.weeks };
    case "quote":
      return { k: "q", q: payload.text, ...(payload.credit === null ? {} : { a: payload.credit }) };
    case "card":
      return {
        k: "c",
        c: payload.streak,
        b: payload.best,
        n: [payload.sessions.week, payload.sessions.month, payload.sessions.all],
        w: payload.week,
        a: payload.all,
        ...(payload.last === null ? {} : { l: payload.last }),
      };
    case "delete":
      return { k: "d", i: payload.id, s: payload.stream, n: payload.counter };
  }
}

/** Without the names that are private. Null when nothing but those was on it. */
function withoutPrivate(payload: Payload, isPrivate: IsPrivate): Payload | null {
  if (payload.kind !== "workout") return payload;
  const { sets, own, activities, lifts } = payload;
  const out = { ...payload, own: own.filter((part) => !isPrivate(part.name)), activities: activities.filter((activity) => !isPrivate(activity.name)) };
  const heldBack = own.length + activities.length > out.own.length + out.activities.length;
  const shown = [...new Set([...Object.keys(sets), ...lifts.map((lift) => LIFT_MUSCLE[lift.id])]), ...out.own.map((part) => part.name), ...out.activities.map((activity) => activity.name)];
  out.minutes = total(payload.minutes, Object.keys(sets).length + out.own.length + lifts.length > 0, out.activities);
  out.name = dayName(payload.name, heldBack, shown, isPrivate);
  return heldBack && Object.keys(sets).length + lifts.length + out.own.length + out.activities.length === 0 ? null : out;
}

/**
 * The last check before encryption. Takes anything, whatever its type claims, and
 * gives back the wire form of exactly what a friend's app would accept, or null.
 *
 * A name that is private is taken out here, whether or not the screen did. Anything
 * else that is wrong refuses the whole thing rather than quietly dropping a part of
 * it, so a mistake in the app shows up on the first try.
 */
export function sendable(payload: unknown, today: number, isPrivate: IsPrivate): { payload: Payload; wire: unknown } | null {
  try {
    const allowed = withoutPrivate(payload as Payload, isPrivate);
    if (allowed === null) return null;
    const wire: unknown = JSON.parse(JSON.stringify(encodePayload(allowed)));
    const read = readPayload(wire, today);
    if (read === null || read === "unknown" || read.kind === "streak") return null;
    return JSON.stringify(encodePayload(read)) === JSON.stringify(wire) ? { payload: read, wire } : null;
  } catch {
    return null;
  }
}

// --- coming in ------------------------------------------------------------------

function readSets(value: unknown, max: number): SharedSets | null {
  const map = fields(value, [], SHARED_MUSCLES);
  if (map === null) return null;
  const out: Partial<Record<SharedMuscle, number>> = {};
  for (const [name, raw] of map) {
    const muscle = oneOf(name, SHARED_MUSCLES);
    const count = int(raw, 1, max);
    if (muscle === null || count === null) return null;
    out[muscle] = count;
  }
  return out;
}

/** Null if any of them is wrong. `value` may be absent, which is an empty list. */
function readEach<T>(value: unknown, max: number, read: (entry: unknown) => T | null): T[] | null {
  if (value === undefined) return [];
  const entries = list(value, max);
  if (entries === null || entries.length === 0) return null;
  const out: T[] = [];
  for (const entry of entries) {
    const item = read(entry);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

/** Typed words must arrive already clean, so there is one spelling of every post. */
function readLabel(value: unknown): string | null {
  return typeof value === "string" && label(value) === value ? value : null;
}

function tuple(value: unknown, length: number): readonly unknown[] | null {
  const entries = list(value, length);
  return entries?.length === length ? entries : null;
}

function readOwn(value: unknown): { name: string; sets: number } | null {
  const [rawName, rawSets] = tuple(value, 2) ?? [];
  const name = readLabel(rawName);
  const sets = int(rawSets, 1, MAX_SETS);
  return name === null || sets === null ? null : { name, sets };
}

function readActivity(value: unknown): Activity | null {
  const [rawName, rawMinutes] = tuple(value, 2) ?? [];
  const name = readLabel(rawName);
  const minutes = int(rawMinutes, 1, MAX_MINUTES);
  return name === null || (rawMinutes !== null && minutes === null) ? null : { name, minutes };
}

function readLift(value: unknown): LiftSets | null {
  const [rawId, rawSets, rawWeights] = tuple(value, 3) ?? [];
  const id = oneOf(rawId, SHARED_LIFTS);
  const sets = int(rawSets, 1, MAX_LIFT_SETS);
  if (id === null || sets === null) return null;
  if (rawWeights === null) return { id, sets, weights: null };
  const weights = readEach(rawWeights ?? null, MAX_LIFT_SETS, (weight) => int(weight, 1, MAX_HUNDREDTHS));
  return weights?.length === sets ? { id, sets, weights } : null;
}

function readHighlight(value: unknown): Highlight | null {
  const entries = list(value, 3) ?? [];
  const [kind, first, second] = entries;
  if (kind === "f" && entries.length === 1) return { kind: "first" };
  if (kind === "s" && entries.length === 2) return typeof first === "number" && isMilestone(first) ? { kind: "streak", weeks: first } : null;
  const days = int(first, 1, 7);
  if (kind === "w" && entries.length === 2) return days === null ? null : { kind: "week", days };
  const lift = oneOf(first, SHARED_LIFTS);
  const weight = int(second, 1, MAX_HUNDREDTHS);
  return kind === "r" && lift !== null && weight !== null ? { kind: "record", lift, weight } : null;
}

/** A real calendar date, not in the future and not ancient. `today` is days since 1970. */
function readDate(value: unknown, today: number, oldest: number): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null;
  const day = ms / DAY_MS;
  // One day of slack ahead: it may already be tomorrow where they are.
  return day <= today + 1 && day >= today - oldest - 1 ? value : null;
}

const repeats = (names: readonly string[]): boolean => new Set(names).size !== names.length;

function readWorkout(value: unknown, today: number): WorkoutPayload | null {
  const map = fields(value, ["k", "d", "t", "s", "u"], ["c", "o", "a", "l", "m", "h"]);
  if (map === null) return null;
  const date = readDate(map.get("d"), today, MAX_AGE_DAYS);
  const template = oneOf(map.get("t"), SHARED_TEMPLATES);
  const sets = readSets(map.get("s"), MAX_SETS);
  const unit = oneOf(map.get("u"), UNITS);
  const own = readEach(map.get("o"), MAX_OWN_PARTS, readOwn);
  const activities = readEach(map.get("a"), MAX_ACTIVITIES, readActivity);
  const lifts = readEach(map.get("l"), SHARED_LIFTS.length, readLift);
  if (date === null || template === null || sets === null || unit === null || own === null || activities === null || lifts === null) return null;
  if (repeats(lifts.map((lift) => lift.id))) return null;
  const name = map.has("c") ? readLabel(map.get("c")) : null;
  const minutes = map.has("m") ? int(map.get("m"), 1, MAX_MINUTES) : null;
  const highlight = map.has("h") ? readHighlight(map.get("h")) : null;
  if ((map.has("c") && name === null) || (map.has("m") && minutes === null) || (map.has("h") && highlight === null)) return null;
  const listed = Object.keys(sets).length + own.length + activities.length + lifts.length;
  if (listed === 0 && !NOTHING_NEEDED.includes(template)) return null;
  return { kind: "workout", date, template, name, sets, own, activities, lifts, unit, minutes, highlight };
}

function readCard(value: unknown, today: number): CardPayload | null {
  const map = fields(value, ["k", "c", "b", "n", "w", "a"], ["l"]);
  const [rawWeek, rawMonth, rawAll] = tuple(map?.get("n"), 3) ?? [];
  const streak = int(map?.get("c"), 0, MAX_WEEKS);
  const best = int(map?.get("b"), 0, MAX_WEEKS);
  const inWeek = int(rawWeek, 0, 99);
  const inMonth = int(rawMonth, 0, 999);
  const inAll = int(rawAll, 0, MAX_TOTAL);
  const week = readSets(map?.get("w"), MAX_TOTAL);
  const all = readSets(map?.get("a"), MAX_TOTAL);
  const last = map?.has("l") === true ? readDate(map.get("l"), today, 40_000) : null;
  if (streak === null || best === null || inWeek === null || inMonth === null || inAll === null || week === null || all === null) return null;
  if (map?.has("l") === true && last === null) return null;
  return { kind: "card", streak, best, sessions: { week: inWeek, month: inMonth, all: inAll }, week, all, last };
}

function readQuote(value: unknown): QuotePayload | null {
  const map = fields(value, ["k", "q"], ["a"]);
  const text = map?.get("q");
  const credit = map?.get("a") ?? null;
  if (typeof text !== "string" || (credit !== null && typeof credit !== "string")) return null;
  const quote = buildQuote(text, credit);
  return typeof quote === "string" ? null : quote;
}

function readDelete(value: unknown): DeletePayload | null {
  const map = fields(value, ["k", "i", "s", "n"]);
  const id = token(map?.get("i"), TOKEN_CHARS);
  const stream = int(map?.get("s"), 1, Number.MAX_SAFE_INTEGER);
  const counter = int(map?.get("n"), 1, MAX_COUNTER);
  return id === null || stream === null || counter === null ? null : { kind: "delete", id, stream, counter };
}

export const MAX_COUNTER = 1_000_000;

/**
 * "unknown" is a kind this version has never heard of: skip it quietly, they have
 * a newer plugin. null is a payload that breaks the rules: drop it and count it.
 */
export function readPayload(value: unknown, today: number): Payload | "unknown" | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const kind = new Map<string, unknown>(Object.entries(value)).get("k");
  switch (kind) {
    case "w":
      return readWorkout(value, today);
    case "s": {
      const weeks = int(fields(value, ["k", "n"])?.get("n"), 1, MAX_WEEKS);
      return weeks === null ? null : buildStreak(weeks);
    }
    case "q":
      return readQuote(value);
    case "c":
      return readCard(value, today);
    case "d":
      return readDelete(value);
    default:
      return typeof kind === "string" && /^[a-z]{1,8}$/.test(kind) ? "unknown" : null;
  }
}

/** For tests and tools: the same check, starting from text. */
export function readPayloadText(text: string, today: number): Payload | "unknown" | null {
  return readPayload(parseJson(text, 4096), today);
}
