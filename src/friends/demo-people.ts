/** Made-up people for the demo build. None of this is in a released build. */
import { formatIsoDate, addDays } from "../data/dates";
import { muscleLabel } from "../data/muscles";
import type {
  FeedPost,
  Device,
  Friend,
  FriendId,
  Highlight,
  IncomingRequest,
  Person,
  PostBody,
  Reaction,
  Reply,
  SharedWorkout,
} from "./client";
import { civilDate } from "./feed";
import { checkCharacter } from "./friend-id";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A valid ID that is always the same for the same number. */
export function demoId(seed: number): FriendId {
  let state = (seed + 1) * 2654435761;
  let body = "";
  for (let i = 0; i < 15; i++) {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    body += ALPHABET.charAt(state % 32);
  }
  return body + (checkCharacter(body) ?? "");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const isoDay = (daysAgo: number): string =>
  formatIsoDate(addDays(civilDate(Date.now()), -daysAgo));

/** Two of them share a name on purpose. */
export const NAMES = [
  "Maya Okonkwo",
  "Tomasz Wierzba",
  "Zoë Lindqvist",
  "Sam Rivers",
  "Sam Rivers",
  "李小雨",
  "Priya Raman",
  "يوسف الحسن",
  "Grandpa Joe \u{1f3d4}\ufe0f",
  "Kofi Mensah-Boateng",
  "Ingrid Solheim",
  "\u{1f471}\u{1f3fd}\u200d\u2640\ufe0f Bento",
  "Йован Петрић",
  "Abdulrahman A. Weatherby",
  "T",
] as const;

/** Five digits, always the same ones for an ID. */
export function demoCheck(id: FriendId): string {
  let sum = 7;
  for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) % 100_000;
  return String(sum).padStart(5, "0");
}

/** Thirty of them, ending in the same five. */
export function demoSafetyNumber(id: FriendId): string {
  const groups = [1, 2, 3, 4, 5].map((n) => demoCheck(`${n}${id}`));
  return [...groups, demoCheck(id)].join("");
}

export const ME: Person = {
  id: demoId(900),
  name: "Alex Demo",
  picture: null,
  check: demoCheck(demoId(900)),
};

const STREAKS = [12, 31, 4, 9, 0, 22, 7, 52, 3, 15, 1, 6, 10, 2, 18];

export function demoFriend(index: number): Friend {
  const weekStreak = STREAKS[index % STREAKS.length] ?? 0;
  return {
    id: demoId(index),
    name: NAMES[index % NAMES.length] ?? "Demo",
    picture: null,
    check: demoCheck(demoId(index)),
    stats: {
      weekStreak,
      bestStreak: weekStreak + (index % 4) * 3,
      monthWorkouts: 4 + ((index * 5) % 17),
      asOf: isoDay(index % 3),
    },
    rename: null,
    lookalike: false,
    unreachable: false,
  };
}

export const demoFriends = (count: number): Friend[] =>
  Array.from({ length: count }, (_, index) => demoFriend(index));

/** Somebody who is not a friend yet. */
export const stranger = (
  index: number,
  over: Partial<IncomingRequest> = {},
): IncomingRequest => ({
  id: demoId(500 + index),
  name: ["Dana Whitlock", "Maya Okonkwo", "Oskar Nyberg"][index % 3] ?? "Dana Whitlock",
  picture: null,
  check: demoCheck(demoId(500 + index)),
  state: "open",
  lookalike: false,
  ...over,
});

export const demoDevices = (): Device[] => [
  { id: "a", kind: "computer", lastDay: isoDay(0), isThis: true },
  { id: "b", kind: "phone", lastDay: isoDay(1), isThis: false },
  { id: "c", kind: "tablet", lastDay: isoDay(12), isThis: false },
];

// --- posts ------------------------------------------------------------------

/** By id for a body part of ours. Anything else is taken as typed. */
export const parts = (list: Record<string, number>) =>
  Object.entries(list).map(([id, sets]) => ({ id, label: muscleLabel(id), sets }));

export const did = (list: Record<string, number>) =>
  Object.entries(list).map(([name, minutes]) => ({ name, minutes: minutes || null }));

export function workout(over: Partial<SharedWorkout> = {}): SharedWorkout {
  return {
    day: isoDay(0),
    workout: "pull",
    name: null,
    activities: [],
    parts: parts({
      "upper back": 6,
      "lats and lower back": 6,
      biceps: 6,
      forearms: 4,
    }),
    lifts: [],
    unit: "lb",
    minutes: null,
    ...over,
  };
}

export const SAMPLE_WORKOUTS = {
  plan: workout(),
  lifts: workout({
    workout: "pl-legs-a",
    parts: parts({ quads: 3, calves: 3 }),
    lifts: [
      { id: "squat", sets: 5, weights: [135, 185, 225, 245, 245] },
      { id: "deadlift", sets: 3, weights: [225, 275, 275] },
    ],
  }),
  cardio: workout({
    workout: "cardio",
    activities: did({ "Zone 2 cycling": 45 }),
    parts: [],
    minutes: 45,
  }),
  activity: workout({
    workout: "other",
    activities: did({ Pickleball: 90 }),
    parts: [],
    minutes: 90,
  }),
  activities: workout({
    workout: "custom",
    activities: did({ Walk: 30, Yoga: 45, Pickleball: 75 }),
    parts: [],
    minutes: 150,
  }),
  mixed: workout({
    workout: "custom",
    activities: did({ "Rock climbing": 75 }),
    parts: parts({ forearms: 4, core: 3, "upper back": 3 }),
    minutes: 75,
  }),
  custom: workout({
    workout: "custom",
    parts: parts({ chest: 5, shoulders: 4 }),
  }),
  single: workout({ workout: "custom", parts: parts({ calves: 8 }) }),
  long: workout({
    workout: "full",
    parts: parts({
      chest: 4,
      shoulders: 3,
      triceps: 3,
      "upper back": 3,
      "lats and lower back": 3,
      biceps: 3,
      forearms: 2,
      quads: 4,
      hamstrings: 3,
      glutes: 3,
      calves: 3,
      core: 4,
    }),
    minutes: 110,
  }),
} as const;

/** Names people typed. A saved day, an activity and a body part each. */
export const TYPED_WORKOUTS = {
  day: workout({
    workout: "custom",
    name: "Garage day",
    parts: parts({ quads: 3, "Step downs": 4 }),
  }),
  activity: workout({
    workout: "custom",
    activities: did({ "Dad's softball league": 110 }),
    parts: [],
    minutes: 110,
  }),
  long: workout({
    workout: "custom",
    name: "Tuesday night strength and conditioning",
    activities: did({ "Obstacle course with the whole running…": 55, "Cool down walk home": 0 }),
    parts: parts({ "Single leg Romanian deadlift variations": 4, "Supercalifragilisticexpialidociouslifts": 3, chest: 5 }),
    minutes: 55,
  }),
  emoji: workout({
    workout: "custom",
    name: "\u{1f998} Leg day \u{1f469}\u{1f3fd}\u200d\u{1f91d}\u200d\u{1f468}\u{1f3ff}",
    activities: did({ "\u{1f3d3} with \u{1f1ef}\u{1f1f5} friends": 40 }),
    parts: parts({ quads: 5, "\u{1f351} work": 6 }),
    minutes: 40,
  }),
  rtl: workout({
    workout: "custom",
    name: "تمرين الصباح مع Ana",
    activities: did({ "المشي حول البحيرة": 35, Yoga: 20 }),
    parts: parts({ chest: 4, "تمارين الكتف": 3 }),
    minutes: 55,
  }),
  many: workout({
    workout: "custom",
    activities: did({ Walk: 20, "Kids' football practice": 60, Yoga: 0, Swim: 25, "Chasing the dog": 0 }),
    parts: [],
    minutes: 105,
  }),
  added: workout({
    workout: "push",
    activities: did({ "Bike ride": 25 }),
    parts: parts({ chest: 6, shoulders: 5, triceps: 5 }),
    minutes: 25,
  }),
} as const;

let nextPost = 0;

export function post(
  author: FriendId,
  body: PostBody,
  over: Partial<FeedPost> = {},
): FeedPost {
  return {
    id: `demo-post-${++nextPost}`,
    author,
    at: Date.now() - HOUR,
    isNew: false,
    delivery: null,
    body,
    reactions: [],
    replies: [],
    repliesClosed: false,
    ...over,
  };
}

export const workoutPost = (
  author: FriendId,
  shared: SharedWorkout,
  over: Partial<FeedPost> = {},
  highlight: Highlight | null = null,
): FeedPost => post(author, { kind: "workout", workout: shared, highlight }, over);

let nextReply = 0;

export const reply = (
  author: FriendId | null,
  text: string | null,
  over: Partial<Reply> = {},
): Reply => ({
  id: `demo-reply-${++nextReply}`,
  author,
  at: Date.now() - 20 * MINUTE,
  text,
  state: "sent",
  ...over,
});

const CHAT = [
  "Nice one!",
  "That's a lot of pulling \u{1f605}",
  "\u{1f4aa}\u{1f4aa}\u{1f4aa}",
  "Tomorrow, same time?",
  "My forearms hurt just reading this.",
  "\u{1f525}",
  "How long did that take you?",
  "Legs next. No excuses.",
  "أحسنت \u{1f44f}",
  "I'm in.",
];

export function chat(authors: readonly FriendId[], count: number): Reply[] {
  return Array.from({ length: count }, (_, index) =>
    reply(authors[index % authors.length] ?? ME.id, CHAT[index % CHAT.length] ?? "Nice!", {
      at: Date.now() - (count - index) * 7 * MINUTE,
    }),
  );
}

const react = (emoji: string, ...by: FriendId[]): Reaction[] =>
  by.map((id) => ({ emoji, by: id }));

/** A few ordinary days with a bit of everything in them. */
export function everydayFeed(): FeedPost[] {
  const id = (index: number) => demoId(index);
  const now = Date.now();
  const ago = (hours: number) => now - hours * HOUR - 13 * MINUTE;
  const s = SAMPLE_WORKOUTS;
  return [
    workoutPost(id(0), s.plan, {
      at: ago(1),
      isNew: true,
      reactions: [...react("\u{1f4aa}", id(1), id(2)), ...react("\u{1f525}", id(3))],
      replies: chat([id(1), ME.id, id(2)], 3),
    }),
    workoutPost(
      id(1),
      s.lifts,
      { at: ago(3), isNew: true, reactions: react("\u{1f44f}", id(0)) },
      { kind: "record", lift: "squat", weight: 245 },
    ),
    post(
      id(2),
      { kind: "quote", text: "Nothing compares to squats.", by: "Tom Platz" },
      { at: ago(5), isNew: true, reactions: react("\u2764\ufe0f", ME.id, id(6)) },
    ),
    workoutPost(ME.id, s.custom, {
      at: ago(8),
      delivery: "sent",
      reactions: react("\u{1f44a}", id(0), id(6)),
      replies: chat([id(6)], 1),
    }),
    post(
      id(12),
      { kind: "streak", weeks: 10 },
      { at: ago(25), reactions: react("\u{1f525}", id(0), id(1), id(2), id(6)) },
    ),
    workoutPost(id(6), s.activity, { at: ago(27), replies: chat([id(0), id(1)], 2) }),
    workoutPost(id(3), s.cardio, { at: ago(30) }),
    workoutPost(id(4), s.single, { at: ago(33) }),
    workoutPost(id(9), s.long, { at: ago(50) }, { kind: "week", days: 7 }),
    workoutPost(id(5), s.mixed, { at: ago(54) }),
    workoutPost(id(11), TYPED_WORKOUTS.day, { at: ago(55) }),
    workoutPost(id(1), s.activities, { at: ago(58) }),
    workoutPost(id(0), TYPED_WORKOUTS.added, { at: ago(60) }),
    workoutPost(
      id(10),
      {
        ...s.plan,
        workout: "push",
        day: isoDay(5),
        parts: parts({ chest: 6, shoulders: 5, triceps: 6 }),
      },
      { at: ago(56) },
      { kind: "first" },
    ),
    post(id(8), { kind: "removed" }, { at: ago(75) }),
    post(id(7), { kind: "streak", weeks: 52 }, { at: ago(77) }),
  ];
}

/**
 * Thirty days of fifteen people who train most days and talk about it. As much as
 * a feed can ever hold, since posts are kept for a month.
 */
export function monthOfPosts(): FeedPost[] {
  const kinds = [...Object.values(SAMPLE_WORKOUTS), ...Object.values(TYPED_WORKOUTS)];
  const out: FeedPost[] = [];
  for (let day = 0; day < 30; day++) {
    for (let person = 0; person < 15; person++) {
      if ((day * 7 + person * 3) % 5 === 0) continue;
      const kind = kinds[(day * 15 + person) % kinds.length] ?? SAMPLE_WORKOUTS.plan;
      out.push(
        workoutPost(demoId(person), kind, {
          at: Date.now() - day * DAY - person * 40 * MINUTE,
          reactions: react("\u{1f4aa}", demoId((person + 1) % 15), demoId((person + 2) % 15)),
          replies: chat([demoId((person + 3) % 15), demoId((person + 4) % 15)], day % 4),
        }),
      );
    }
  }
  return out;
}

// --- the worst anybody could send -------------------------------------------

export const HOSTILE: readonly string[] = [
  "<img src=x onerror=\"window.pwned=1\">",
  "<script>window.pwned=1</script>",
  "<b>bold</b><svg onload=window.pwned=1>",
  "\"><iframe src=\"javascript:window.pwned=1\"></iframe>",
  "[click me](javascript:window.pwned=1)",
  "![[Home]] [[Home]] ![x](https://example.com/x.png)",
  "javascript:window.pwned=1",
  "`code` **bold** # heading\n- list",
  "\u202egnp.exe\u202c",
  "\u2066\u2067left\u2069right\u2069",
  "a\u200b\u200c\u200d\ufeffb",
  "\u200b\u200b\u200b",
  "Z\u0351\u036b\u0343\u036a\u0302\u036b\u033d\u0334\u0319\u0324\u031ea\u0349\u034e\u034d\u0347",
  "A".repeat(10_000),
  `${"\u{1f468}\u200d".repeat(400)}\u{1f468}`,
  "constructor",
  "__proto__",
];
