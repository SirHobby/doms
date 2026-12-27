/** Turning what the client knows into what the page says. No DOM in here. */
import {
  addDays,
  compareDates,
  daysBetween,
  formatShortDate,
  parseIsoDate,
  startOfWeek,
  type CivilDate,
  type WeekDay,
} from "../data/dates";
import {
  findMuscle,
  MUSCLE_SECTION_LABELS,
  MUSCLE_SECTION_ORDER,
  muscleLabel,
  muscleRank,
} from "../data/muscles";
import {
  CUSTOM_TEMPLATE_ID,
  DEFAULT_TEMPLATES,
  findMainLift,
  findTemplate,
} from "../data/templates";
import type {
  FeedPost,
  FriendId,
  Highlight,
  Person,
  Reaction,
  SharedWorkout,
  TrainingStats,
} from "./client";
import { formatWeight, type WeightUnit } from "../settings/units";
import { isOurActivity } from "./names";
import { displayName, displayText, isEmoji } from "./safe-text";
import { isRehab, namesRehab } from "./share";

/** An empty list has neither, which the types only say here. */
export function first<T>(list: readonly T[]): T | undefined {
  return list[0];
}
export function last<T>(list: readonly T[]): T | undefined {
  return list[list.length - 1];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export function civilDate(at: number): CivilDate {
  const date = new Date(at);
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
  };
}

// --- time -------------------------------------------------------------------

/** "6:30 AM" or "18:30", whichever this device uses. */
function clock(at: number): string {
  return new Date(at)
    .toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    .replace(/\s/g, " ");
}

/**
 * "Today at 6:30 AM". A workout logged for an earlier day shows only that day:
 * the time it was typed in says nothing about when it was done.
 */
export function postTime(at: number, now: number, trained?: string): string {
  const today = civilDate(now);
  const posted = civilDate(at);
  const day = parseIsoDate(trained);
  if (day && compareDates(day, posted) < 0) return dayLabel(day, today);
  return `${dayLabel(posted, today)} at ${clock(at)}`;
}

export function updatedLabel(at: number | null, now: number): string {
  if (at === null) return "Not updated yet";
  const age = now - at;
  if (age < MINUTE) return "Updated just now";
  if (age < HOUR) return `Updated ${Math.floor(age / MINUTE)} min ago`;
  if (age < 24 * HOUR) return `Updated ${Math.floor(age / HOUR)} h ago`;
  const day = dayLabel(civilDate(at), civilDate(now));
  return `Updated ${day === "Yesterday" ? "yesterday" : day}`;
}

export function dayLabel(date: CivilDate, today: CivilDate): string {
  const days = daysBetween(date, today);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return formatShortDate(date);
}

export interface FeedDay {
  label: string;
  posts: FeedPost[];
}

/** Newest first, whatever order they arrived in. */
export function groupByDay(posts: readonly FeedPost[], now: number): FeedDay[] {
  const days: FeedDay[] = [];
  const today = civilDate(now);
  for (const post of [...posts].sort((a, b) => b.at - a.at)) {
    const label = dayLabel(civilDate(post.at), today);
    const open = last(days);
    if (open?.label === label) open.posts.push(post);
    else days.push({ label, posts: [post] });
  }
  return days;
}

/** Has anybody done something with this post of yours that you have not seen? */
export function hasNewAnswers({ replies, reactions }: FeedPost): boolean {
  return [...replies, ...reactions].some(({ isNew }) => isNew === true);
}

/**
 * "2 new workouts, 1 new reply", and who it is all from. Null while nobody has
 * answered you: then a friend's latest post says more than a number.
 *
 * Counted from what a snapshot shows, so never from anything you may not see.
 */
export function answersToYou(
  posts: readonly FeedPost[],
  myId: FriendId | undefined,
): { text: string; from: FriendId[] } | null {
  const here = posts.filter((post) => post.body.kind !== "removed");
  const mine = here.filter((post) => post.author === myId);
  const replies = mine.flatMap((post) =>
    post.replies.flatMap(({ isNew, author, text }) =>
      isNew === true && text !== null && author !== null && author !== myId ? [author] : [],
    ),
  );
  const reactions = mine.flatMap((post) =>
    post.reactions.flatMap(({ isNew, by }) => (isNew === true && by !== myId ? [by] : [])),
  );
  if (replies.length + reactions.length === 0) return null;

  const fresh = here.filter(({ author, isNew }) => author !== myId && isNew);
  const post = fresh.every(({ body }) => body.kind === "workout") ? "workout" : "post";
  const count = (n: number, one: string, more = `${one}s`) =>
    n === 0 ? [] : [`${n} new ${n === 1 ? one : more}`];
  return {
    text: [
      ...count(fresh.length, post),
      ...count(replies.length, "reply", "replies"),
      ...count(reactions.length, "reaction"),
    ].join(", "),
    from: [...new Set([...replies, ...reactions, ...fresh.map(({ author }) => author)])],
  };
}

// --- people -----------------------------------------------------------------

/**
 * A short tag for everybody whose name could be somebody else's on the page.
 *
 * The same name twice is seen here, "alex" and "ＡＬＥＸ" included. Names that only
 * look alike, such as one with a Cyrillic letter in it, are for the client to
 * notice. The tag is the end of their ID, which nobody can choose.
 */
export function nameTags(
  people: readonly (Person & { lookalike?: boolean })[],
): Map<FriendId, string> {
  const look = ({ name }: Person) =>
    displayName(name).normalize("NFKC").toLowerCase();
  const byName = new Map<string, Set<FriendId>>();
  for (const person of people) {
    const ids = byName.get(look(person)) ?? new Set<FriendId>();
    ids.add(person.id);
    byName.set(look(person), ids);
  }

  const tags = new Map<FriendId, string>();
  for (const person of people) {
    const { id, check, lookalike = false } = person;
    const isShared = (byName.get(look(person))?.size ?? 0) > 1;
    if (check !== "" && (lookalike || isShared)) tags.set(id, check);
  }
  return tags;
}

/** One of eight colours, always the same one for the same person. */
export function tintOf(id: FriendId): number {
  let sum = 0;
  for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return sum % 8;
}

/**
 * A friend's numbers as of today rather than as of their last post.
 *
 * Their device only sends them when they train, so somebody who stopped would
 * otherwise keep a streak for ever. A week with nothing in it ends one.
 */
export function liveStats(
  stats: TrainingStats | null,
  today: CivilDate,
  weekStart: WeekDay,
): { weekStreak: number; bestStreak: number; monthWorkouts: number } {
  const asOf = parseIsoDate(stats?.asOf);
  if (!stats || !asOf) return { weekStreak: 0, bestStreak: 0, monthWorkouts: 0 };

  const lastWeek = addDays(startOfWeek(today, weekStart), -7);
  const thisMonth = asOf.year === today.year && asOf.month === today.month;
  const weekStreak =
    compareDates(asOf, lastWeek) >= 0 ? wholeNumber(stats.weekStreak, 9999) : 0;
  return {
    weekStreak,
    bestStreak: Math.max(weekStreak, wholeNumber(stats.bestStreak, 9999)),
    monthWorkouts: thisMonth ? wholeNumber(stats.monthWorkouts, 999) : 0,
  };
}

export function weeks(count: number): string {
  return `${count} ${count === 1 ? "week" : "weeks"}`;
}

// --- workouts ---------------------------------------------------------------

/** What a friend's device sent, held to numbers that can be drawn. */
export function wholeNumber(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(max, Math.round(value));
}

/** Some words on a card, and whether somebody typed them. */
export interface Word {
  text: string;
  typed: boolean;
}

/**
 * A line put together from words of ours and of theirs.
 *
 * Kept apart until it is drawn, so that each typed one can be isolated. As one
 * string, a name written right to left takes our "+ 2 activities" along with it.
 */
export type Phrase = readonly Word[];

export function phraseText(phrase: Phrase): string {
  return phrase.map(({ text }) => text).join("");
}

const ours = (text: string): Word => ({ text, typed: false });

export interface PartLine {
  id: string;
  label: string;
  sets: number;
  typed: boolean;
}

export interface ActivityLine {
  name: string;
  /** 0 when it was not timed. */
  minutes: number;
  typed: boolean;
}

export interface LiftLine {
  name: string;
  sets: number;
  weights: number[];
  top: number;
}

/** The layouts a workout can take. Each is drawn by its own function. */
export type WorkoutLayout =
  | "plan"
  | "lifts"
  | "cardio"
  | "activity"
  /** More than one of them, and no sets. */
  | "activities"
  | "mixed"
  | "custom"
  | "single"
  | "long";

export interface WorkoutView {
  layout: WorkoutLayout;
  title: Phrase;
  /** What was done that the title does not already say. */
  rest: readonly Word[];
  parts: PartLine[];
  lifts: LiftLine[];
  activities: ActivityLine[];
  minutes: number;
  /** Lift sets included. */
  totalSets: number;
}

const LONG_WORKOUT = 12;
const MAX_PARTS = 40;
const MAX_ACTIVITIES = 20;
const MAX_SETS = 99;
const MAX_MINUTES = 1440;
const MAX_LABEL = 40;

export function viewWorkout(workout: SharedWorkout): WorkoutView {
  const parts: PartLine[] = [];
  for (const { id, label, sets } of workout.parts.slice(0, MAX_PARTS)) {
    const count = wholeNumber(sets, MAX_SETS);
    const muscle = findMuscle(id);
    // It should never have been sent. If a device does, it stops here.
    if (count === 0 || isRehab(id) || isRehab(label)) continue;
    parts.push({
      id,
      label: muscle ? muscleLabel(id) : displayText(label, MAX_LABEL, "Something else"),
      sets: count,
      typed: !muscle,
    });
  }
  parts.sort((a, b) => muscleRank(a.id) - muscleRank(b.id));

  const lifts: LiftLine[] = [];
  for (const { id, sets, weights } of workout.lifts.slice(0, MAX_PARTS)) {
    const lift = findMainLift(id);
    const count = wholeNumber(sets, MAX_SETS);
    if (!lift || count === 0) continue;
    const bar = (weights ?? [])
      .slice(0, MAX_SETS)
      .filter((weight) => weight > 0 && weight < 10_000);
    lifts.push({ name: lift.name, sets: count, weights: bar, top: Math.max(0, ...bar) });
  }

  const did = workout.activities.filter(({ name }) => !isRehab(name));
  const activities = did.slice(0, MAX_ACTIVITIES).map((entry) => ({
    name: displayText(entry.name, MAX_LABEL, "Another activity"),
    minutes: wholeNumber(entry.minutes ?? 0, MAX_MINUTES),
    typed: !isOurActivity(entry.name),
  }));

  let totalSets = 0;
  for (const { sets } of [...parts, ...lifts]) totalSets += sets;
  let timed = 0;
  for (const { minutes } of activities) timed += minutes;

  const base = {
    parts,
    lifts,
    activities,
    minutes: Math.min(MAX_MINUTES, wholeNumber(workout.minutes ?? 0, MAX_MINUTES) || timed),
    totalSets,
  };
  const template = findTemplate(workout.workout, DEFAULT_TEMPLATES);
  const kind = template?.kind ?? "strength";
  const isDay =
    kind === "strength" && template !== null && template.id !== CUSTOM_TEMPLATE_ID;
  const named: Word | null =
    workout.name !== null && !namesRehab(workout.name, false)
      ? { text: displayText(workout.name, MAX_LABEL, "A workout"), typed: true }
      : isDay
        ? ours(template.name)
        : null;
  const layout = layoutFor(base, kind, named !== null);
  return { ...base, layout, ...nameWorkout(base, layout, named) };
}

type Contents = Pick<WorkoutView, "parts" | "lifts" | "activities">;

function layoutFor(
  { parts, lifts, activities }: Contents,
  kind: "strength" | "cardio" | "other",
  named: boolean,
): WorkoutLayout {
  if (parts.length + lifts.length === 0) {
    if (activities.length > 1) return "activities";
    return kind === "cardio" ? "cardio" : "activity";
  }
  if (activities.length > 0) return "mixed";
  if (parts.length + lifts.length >= LONG_WORKOUT) return "long";
  if (lifts.length > 0) return "lifts";
  if (parts.length === 1) return "single";
  return named ? "plan" : "custom";
}

/** In the middle of a phrase. "SI joint" keeps its capitals, and so does anybody's own word. */
function midPhrase(word: Word): Word {
  const { text, typed } = word;
  if (typed || /^\p{Lu}{2}/u.test(text)) return word;
  return ours(text.charAt(0).toLowerCase() + text.slice(1));
}

/** "Chest", "Chest & shoulders", "Chest + 3 more". */
function join(words: readonly Word[]): Phrase {
  const [start, second] = [first(words), first(words.slice(1))];
  if (!start) return [];
  if (!second) return [start];
  return words.length === 2
    ? [start, ours(" & "), midPhrase(second)]
    : [start, ours(` + ${words.length - 1} more`)];
}

/**
 * A name for the top of the card, and whatever it leaves unsaid for the line
 * under it. A day with a name goes by it. Otherwise it is what was done, and an
 * activity says more about a workout than the body parts beside it.
 */
function nameWorkout(
  { parts, lifts, activities }: Contents,
  layout: WorkoutLayout,
  named: Word | null,
): { title: Phrase; rest: readonly Word[] } {
  const did = activities.map(({ name, typed }) => ({ text: name, typed }));
  const trained = [
    ...lifts.map(({ name }) => ours(name)),
    ...parts.map(({ label, typed }) => ({ text: label, typed })),
  ];
  const only = first(did);

  if (named !== null) {
    if (!only) return { title: [named], rest: trained };
    return did.length === 1
      ? { title: [named, ours(" & "), midPhrase(only)], rest: trained }
      : { title: [named, ours(` + ${did.length} activities`)], rest: [...trained, ...did] };
  }
  if (only) return { title: join(did), rest: did.length > 2 ? [...trained, ...did] : trained };
  if (trained.length > 0) {
    const title = layout === "long" ? [ours("Full body")] : join(trained);
    return { title, rest: trained.length > 2 ? trained : [] };
  }
  return { title: [ours(layout === "cardio" ? "Cardio" : "Another activity")], rest: [] };
}

export interface RegionLine {
  label: string;
  sets: number;
  parts: PartLine[];
}

/** Body parts under the region they belong to, for a workout with a lot of them. */
export function byRegion(parts: readonly PartLine[]): RegionLine[] {
  const regions: RegionLine[] = [];
  const add = (label: string, members: PartLine[]) => {
    if (members.length === 0) return;
    let sets = 0;
    for (const part of members) sets += part.sets;
    regions.push({ label, sets, parts: members });
  };
  for (const section of MUSCLE_SECTION_ORDER) {
    add(
      MUSCLE_SECTION_LABELS[section],
      parts.filter((part) => findMuscle(part.id)?.section === section),
    );
  }
  add("Other", parts.filter((part) => !findMuscle(part.id)));
  return regions;
}

/** "1h 30m" */
export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** Past this many names, regions say it better. */
const NAMES_ON_A_LINE = 5;

/** The quiet line under the title: what was hit, or what kind of thing it was. */
export function whatWasHit(view: WorkoutView): Phrase {
  if (view.layout === "cardio") return view.activities.length > 0 ? [ours("Cardio")] : [];
  const { rest, parts, activities } = view;
  const words =
    parts.length > NAMES_ON_A_LINE
      ? [
          ...byRegion(parts).map(({ label }) => ours(label)),
          ...rest.filter(({ text }) => activities.some(({ name }) => name === text)),
        ]
      : rest;
  return words.flatMap((word, index) =>
    index === 0 ? [word] : [ours(", "), midPhrase(word)],
  );
}

export interface Fact {
  label: string;
  value: string;
}

const MAX_FACTS = 3;

/** Each activity has a column to itself, with its own time in it. */
export function timesEach({ layout, activities }: WorkoutView): boolean {
  return (
    layout === "activities" &&
    activities.length <= MAX_FACTS &&
    activities.every(({ minutes }) => minutes > 0)
  );
}

/** The two or three numbers that say the most about this kind of workout. */
export function facts(view: WorkoutView, unit: WeightUnit): Fact[] {
  if (timesEach(view)) {
    return view.activities.map(({ name, minutes }) => ({
      label: name,
      value: duration(minutes),
    }));
  }
  const out: Fact[] = view.lifts
    .filter((lift) => lift.top > 0)
    .slice(0, 2)
    .map((lift) => ({ label: lift.name, value: formatWeight(lift.top, unit) }));
  if (view.totalSets > 0) out.push({ label: "Sets", value: String(view.totalSets) });
  if (view.minutes > 0) out.push({ label: "Time", value: duration(view.minutes) });
  const worked = view.parts.length + view.lifts.length;
  if (worked > 1) out.push({ label: "Body parts", value: String(worked) });
  if (view.layout === "activities") {
    out.push({ label: "Activities", value: String(view.activities.length) });
  }
  return out.slice(0, MAX_FACTS);
}

export function highlightText(highlight: Highlight, unit: WeightUnit): string {
  switch (highlight.kind) {
    case "first":
      return "First workout here";
    case "streak":
      return streakText(wholeNumber(highlight.weeks, 9999));
    case "record": {
      const lift = findMainLift(highlight.lift)?.name ?? "Lift";
      const weight = Math.min(9999, Math.max(0, highlight.weight));
      return `New best: ${lift} ${formatWeight(weight, unit)}`;
    }
    case "week":
      return "Week completed";
  }
}

export const YEAR_OF_WEEKS = 52;

export function streakText(count: number): string {
  if (count === YEAR_OF_WEEKS) return "One whole year";
  if (count > 0 && count % YEAR_OF_WEEKS === 0) {
    return `${count / YEAR_OF_WEEKS} whole years`;
  }
  return `${weeks(count)} in a row`;
}

// --- reactions --------------------------------------------------------------

export interface ReactionCount {
  emoji: string;
  count: number;
  mine: boolean;
}

/** Most used first. Anything a friend's device sent that is not one emoji is left out. */
export function countReactions(
  reactions: readonly Reaction[],
  me: FriendId,
): ReactionCount[] {
  const counts = new Map<string, ReactionCount>();
  for (const { emoji, by } of reactions) {
    if (!isEmoji(emoji)) continue;
    const entry = counts.get(emoji) ?? { emoji, count: 0, mine: false };
    entry.count++;
    entry.mine ||= by === me;
    counts.set(emoji, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

/** One line for the Stats card. */
export function headline(post: FeedPost): Phrase {
  switch (post.body.kind) {
    case "workout":
      return viewWorkout(post.body.workout).title;
    case "streak":
      return [ours(streakText(wholeNumber(post.body.weeks, 9999)))];
    case "quote":
      return [ours("Shared a quote")];
    case "removed":
      return [ours("Removed a post")];
    case "newer":
    case "unreadable":
      return [ours("Shared something")];
  }
}
