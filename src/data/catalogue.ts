/**
 * Everything you can pick for a workout, and how it is found.
 *
 * Body parts and activities come from two lists that know nothing about each
 * other, plus whatever the user has added to either. This is the one place that
 * sees all four, which is also what makes it the one place that can say whether
 * something is already there.
 */

import {
  ACTIVITY_SECTIONS,
  activityLabel,
  CARDIO_ACTIVITIES,
  COMMON_ACTIVITIES,
  sameActivity,
} from "./activities";
import {
  LEGACY_BACK,
  muscleLabel,
  muscleSections,
  partOf,
  UPPER_BACK,
  LATS_LOWER_BACK,
  uncapitalize,
} from "./muscles";
import { ownActivities, ownParts } from "./own";
import { own } from "./lookup";

export type Kind = "part" | "activity";

export interface Item {
  kind: Kind;
  /** What a note says: a body part's id, or an activity's name. */
  id: string;
  label: string;
  /** Made by the user, so it can be renamed and deleted. */
  own: boolean;
}

export interface ItemSection {
  label: string;
  items: readonly Item[];
}

export const MAX_ITEM_NAME = 40;

/**
 * What people call these things. Each name belongs to one entry, so the same
 * list that lets "abs" find Core also stops anyone making a second one.
 */
const ALSO: Record<Kind, Readonly<Record<string, string>>> = {
  part: {
    chest: "pecs|pectorals|bench",
    shoulders: "delts|deltoids",
    triceps: "tris",
    "upper chest": "incline|clavicular",
    "front delts": "anterior delts|front shoulders",
    "side delts": "lateral delts|side shoulders",
    serratus: "serratus anterior|boxers muscle",
    [UPPER_BACK]: "mid back|middle back",
    [LATS_LOWER_BACK]: "lats|wings",
    biceps: "bis|guns",
    forearms: "lower arms",
    "rear delts": "posterior delts|rear shoulders",
    traps: "trapezius|shrugs",
    rhomboids: "between the shoulder blades",
    grip: "grip strength|dead hang",
    quads: "quadriceps|thighs",
    hamstrings: "hams|hammies|back of thigh",
    glutes: "butt|bum|buttocks",
    calves: "calf|gastrocnemius",
    soleus: "lower calf|bent knee calf",
    core: "abs|ab|abdominals|stomach|six pack",
    obliques: "side abs|love handles|waist",
    "lower abs": "lower stomach",
    "pelvic floor": "kegels",
    "rotator cuff": "cuff|infraspinatus|supraspinatus|external rotation",
    "shoulder blades": "scapula|scaps",
    neck: "cervical spine",
    "thoracic spine": "t spine|mid spine",
    wrists: "carpal tunnel",
    elbows: "tennis elbow|golfers elbow",
    "deep core": "transverse abdominis|tva|inner core",
    "lower back": "low back|lumbar|erectors",
    hips: "abductors|glute med|glute medius|outer hips",
    "hip flexors": "psoas",
    adductors: "groin|inner thighs",
    knees: "patella|patellar tendon",
    "tibialis anterior": "shins|tibialis|shin splints",
    ankles: "ankle mobility",
    feet: "foot|arches|plantar fascia|toes|big toe|heels",
    balance: "stability|single leg balance",
    jaw: "tmj|masseter",
    "hands and fingers": "hands|fingers|thumb",
    piriformis: "deep glute|sciatica",
    "si joint": "sacroiliac|sacrum",
    "it band": "iliotibial band|itb",
    achilles: "achilles tendon|heel cord",
    breathing: "diaphragm|breath work",
    "full body": "total body",
    carries: "farmers walk|farmers carry|loaded carry",
    jumps: "plyos|plyometrics|box jumps",
    stretching: "mobility|flexibility",
  },
  activity: {
    Padel: "paddle tennis",
    Basketball: "hoops",
    Soccer: "football",
    Pickleball: "pickle ball",
    "Table tennis": "ping pong",
    "Martial arts": "karate|judo|bjj|jiu jitsu",
    Sport: "a game",
    Walk: "walking",
    Hike: "hiking",
    "Bike ride": "biking|cycling|bike",
    Run: "running|jog|jogging",
    "Rock climbing": "climbing|bouldering",
    Ruck: "rucking",
    "Mountain biking": "mtb",
    "Ice skating": "skating",
    Kayaking: "canoeing",
    Paddleboarding: "sup",
    Swim: "swimming",
    "Assault bike": "air bike",
    "Stair climber": "stairmaster",
    "Jump rope": "skipping",
    Elliptical: "cross trainer",
    "Spin class": "spinning",
    "HIIT class": "hiit|circuits",
    Yoga: "hot yoga",
    Dance: "dancing|zumba",
    "Yard work": "gardening",
    Housework: "cleaning",
  },
};

/** Words that mean several body parts at once, and the parts, likeliest first. */
const SEVERAL: Readonly<Record<string, readonly string[]>> = {
  back: [UPPER_BACK, LATS_LOWER_BACK, "lower back"],
  arm: ["biceps", "triceps", "forearms"],
  leg: ["quads", "hamstrings", "glutes", "calves"],
};

const COMMON_PARTS = [
  "chest", "shoulders", "triceps", UPPER_BACK, LATS_LOWER_BACK, "biceps",
  "quads", "hamstrings", "glutes", "calves", "core",
] as const;

const part = (id: string, own = false): Item => ({
  kind: "part", id, label: muscleLabel(id), own,
});
const activity = (id: string, own = false): Item => ({
  kind: "activity", id, label: activityLabel(id), own,
});

/** One key per thing you can pick. Activities ignore case, as notes do. */
export function itemKey(kind: Kind, id: string): string {
  return `${kind}:${kind === "activity" ? id.trim().toLowerCase() : id}`;
}

/** The built-in list under its headings. Never holds the user's own. */
export function catalogueSections(kind: Kind): readonly ItemSection[] {
  if (kind === "part") {
    return muscleSections().map(({ label, muscles }) => ({
      label,
      items: muscles.map(({ id }) => part(id)),
    }));
  }
  return ACTIVITY_SECTIONS.map(({ label, names }) => ({
    label,
    items: names.map((name) => activity(name)),
  }));
}

export function catalogue(kind: Kind): readonly Item[] {
  return catalogueSections(kind).flatMap(({ items }) => items);
}

export function ownItems(kind: Kind): readonly Item[] {
  return kind === "part"
    ? ownParts().map(({ id }) => part(id, true))
    : ownActivities().map(({ id }) => activity(id, true));
}

/** The short list at the top. A cardio slot has a better one than everybody else. */
export function commonItems(kind: Kind, cardio = false): readonly Item[] {
  if (kind === "part") return COMMON_PARTS.map((id) => part(id));
  return (cardio ? CARDIO_ACTIVITIES : COMMON_ACTIVITIES).map((name) => activity(name));
}

function everything(): readonly Item[] {
  return [
    ...catalogue("part"), ...catalogue("activity"),
    ...ownItems("part"), ...ownItems("activity"),
  ];
}

/** The entry with this id, or null for something only an old note mentions. */
export function findItem(kind: Kind, id: string): Item | null {
  const same = (item: Item) =>
    kind === "part" ? item.id === id : sameActivity(item.id, id);
  return [...catalogue(kind), ...ownItems(kind)].find(same) ?? null;
}

/**
 * One spelling per idea: case, accents, "&", punctuation, spacing and a plural s
 * all fold away, so "Tricep" and " triceps" are the same name.
 */
export function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .map((word) =>
      word.length > 3 && word.endsWith("s") && !word.endsWith("ss")
        ? word.slice(0, -1)
        : word,
    )
    .join(" ");
}

/** Its own names first, then what else people call it. */
function namesOf(item: Item): readonly string[] {
  const also = ALSO[item.kind][item.id];
  return [item.label, item.id, ...(also ? also.split("|") : [])];
}

/** The entry this text already names outright. What stops duplicates. */
export function exactItem(text: string, except?: Item): Item | null {
  const key = fold(text);
  if (!key) return null;
  return (
    everything().find(
      (item) =>
        !(except && except.kind === item.kind && except.id === item.id) &&
        namesOf(item).some((name) => fold(name) === key),
    ) ?? null
  );
}

export interface Hit {
  item: Item;
  /** Why this turned up, when its own name does not say. */
  hint: string;
}

export interface SearchResult {
  hits: readonly Hit[];
  /** Near misses, offered only when nothing matched. */
  close: readonly Hit[];
}

/** Lower is better. Null when the name does not match at all. */
function score(name: string, key: string): number | null {
  if (name === key) return 0;
  if (name.startsWith(key)) return 1;
  if (` ${name}`.includes(` ${key}`)) return 2;
  const words = name.split(" ");
  if (key.split(" ").every((want) => words.some((word) => word.startsWith(want)))) {
    return 3;
  }
  return key.length > 2 && name.includes(key) ? 4 : null;
}

/** "part of upper back", for a finer body part. Empty for everything else. */
export function hintFor(item: Item): string {
  const whole = item.kind === "part" ? partOf(item.id) : null;
  return whole ? `part of ${uncapitalize(muscleLabel(whole))}` : "";
}

/** Best match first, the user's own included. */
export function searchItems(text: string): SearchResult {
  const key = fold(text);
  if (!key) return { hits: [], close: [] };

  const several = own(SEVERAL, key) ?? [];
  const hits: Array<Hit & { rank: number }> = [];
  const close: Array<Hit & { rank: number }> = [];

  for (const item of everything()) {
    const meant = item.kind === "part" ? several.indexOf(item.id) : -1;
    if (meant !== -1) {
      hits.push({ item, hint: hintFor(item), rank: meant / 10 - 1 });
      continue;
    }

    let best: (Hit & { rank: number }) | null = null;
    for (const [index, name] of namesOf(item).entries()) {
      const matched = score(fold(name), key);
      if (matched === null) continue;
      const nickname = index > 1;
      const rank = matched + (nickname ? 0.5 : 0);
      if (best && best.rank <= rank) continue;
      best = { item, hint: nickname ? `also called ${name}` : hintFor(item), rank };
    }
    if (best) {
      hits.push(best);
      continue;
    }

    const distance = typoDistance(namesOf(item), key);
    if (distance !== null) close.push({ item, hint: hintFor(item), rank: distance });
  }

  // A stable sort, so ties stay in the order of the lists.
  const byRank = (a: { rank: number }, b: { rank: number }) => a.rank - b.rank;
  return { hits: hits.sort(byRank), close: close.sort(byRank).slice(0, 3) };
}

/** How far off a name is, when it is close enough to be a slip of the thumb. */
function typoDistance(names: readonly string[], key: string): number | null {
  const slack = key.length >= 7 ? 2 : key.length >= 4 ? 1 : 0;
  if (slack === 0) return null;

  let best = slack + 1;
  for (const name of names) {
    const folded = fold(name);
    best = Math.min(best, editDistance(folded, key));
    // One word right out of several, "tricpes pushdown" for Triceps.
    for (const word of folded.split(" ")) {
      for (const want of key.split(" ")) {
        if (word.length < 4 || want.length < 4) continue;
        const off = editDistance(word, want);
        if (off <= (want.length >= 7 ? 2 : 1)) best = Math.min(best, off + 0.5);
      }
    }
  }
  return best <= slack + 0.5 ? best : null;
}

/** Letters added, dropped, changed or swapped to get from one word to the other. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return Infinity;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      let cost = Math.min(
        (last[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (last[j - 1] ?? 0) + change,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cost = Math.min(cost, (before[j - 2] ?? 0) + 1);
      }
      row.push(cost);
    }
    before = last;
    last = row;
  }
  return last[b.length] ?? Infinity;
}

/** Fit to be a name: no emoji, no markup, one space between words, not endless. */
export function tidyName(raw: string): string {
  const clean = raw
    .replace(/[^\p{L}\p{M}\p{N}\s&'’()/-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  // By character rather than by code unit, so a rare letter is not cut in half.
  return Array.from(clean).slice(0, MAX_ITEM_NAME).join("").trim();
}

export function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type NameCheck =
  | { ok: true; name: string }
  | { ok: false; error: string; twin: Item | null };

/** Whether something new, or renamed, can be called this. One check for every way in. */
export function checkName(raw: string, renaming?: Item): NameCheck {
  const no = (error: string, twin: Item | null = null): NameCheck => ({
    ok: false, error, twin,
  });

  const name = sentenceCase(tidyName(raw));
  if (!name) return no("Type a name first.");
  if (!/\p{L}/u.test(name)) return no("A name needs at least one letter.");
  // Notes from before the back was split say `back`, and every read splits it.
  // A body part of that name would be cut in two the moment it was logged.
  if (fold(name) === LEGACY_BACK) {
    return no("Back is covered by Upper back, Lats & lower back and Lower back.");
  }
  // "constructor" and friends: names every JavaScript object already answers to.
  if (name.toLowerCase() in {}) return no("That name cannot be used.");

  const twin = exactItem(name, renaming);
  if (!twin) return { ok: true, name };
  return no(
    twin.own ? `You already have ${twin.label}.` : `Already on the list as ${twin.label}.`,
    twin,
  );
}
