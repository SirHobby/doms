/**
 * What this one device remembers, and how that survives updates.
 *
 * Rules that let a user move one version forward *and back* without losing
 * anything:
 *  1. `min` is the oldest version that can read this. Only raise it when an old
 *     version would really do harm.
 *  2. New versions add fields. They never change what an old field means.
 *  3. Fields we do not know are carried along and written back untouched.
 *
 * If it is lost or damaged but the keys are fine, everything that matters comes
 * back from the server with the next sync, and `rebuilt` says that it did.
 */
import { randomBytes } from "./bytes";
import type { Code } from "./errors";
import type { NoteContent } from "./notes";
import type { CardPayload, PostPayload } from "./payload";
import { readPeople, writePeople, type People } from "./people";
import type { Newest, PictureRef } from "./profile";
import { newReplayState, type ReplayState } from "./replay";
import { parseJson } from "./shape";
import type { DisplayName } from "./text";
import { PARTS, type Ending, type Part } from "./wire";

/** This library's version of the stored format. */
export const STORAGE_VERSION = 1;

/** What this device knows about a friend beyond what all devices share. */
export interface Knowledge {
  /** Which friendship this is about. Another one starts over. */
  via: string;
  /** What they call themselves now. They can change it, to anything. */
  name: DisplayName;
  /** Set when the name changed and the user has not been told. */
  renamedFrom: DisplayName | null;
  /** Signed by their root key, newest first. */
  keys: string[];
  /** The last number used on a post to them. */
  sent: number;
  replay: ReplayState;
  /** The newest card and profile accepted. Older ones are replays. */
  card: Newest;
  profile: Newest;
  picture: PictureRef | null;
  /** Where to continue reading. Only saves bandwidth, proves nothing. */
  places: Places;
  /** This device was there from the first post, so a gap means something is missing. */
  fromStart: boolean;
  /** Something could not be sealed to them. They are still a friend. */
  unreachable: boolean;
}

/** Random marks the server made up, one per thing written. Numbers would let a friend count. */
export interface Places {
  post: string;
  card: string;
  profile: string;
  note: string;
}

export const NOWHERE: Places = { post: "", card: "", profile: "", note: "" };

/** Friends' words are in here as plain strings. Views use FriendsClient.feed() instead. */
export interface FeedItem {
  from: string;
  id: string;
  stream: number;
  counter: number;
  /** Minutes since 1970, when it was posted. */
  at: number;
  payload: PostPayload;
  /** Opens replies on this post, together with being the writer's friend. */
  thread: string;
  open: boolean;
}

export interface Note extends NoteContent {
  owner: string;
  post: string;
  writer: string;
  /** On a post of ours, and we cannot open it. Others may, so it can still be removed. */
  unreadable: boolean;
}

/** A post of ours, from whichever of our devices. */
export interface OwnPost {
  id: string;
  at: number;
  payload: PostPayload;
  thread: string;
  open: boolean;
  /** Which of our devices sent it, and the number each friend's copy carried. */
  stream: number;
  counters: Record<string, number>;
}

export interface Ended {
  uid: string;
  how: Ending;
  /** Only this friendship or request. Somebody you met again since is not meant. */
  via: string | null;
}

/** `id` is the post's, for a post. */
export interface GivenUp {
  what: "post" | "profile" | "retraction";
  id: string | null;
  /** "too_old" waited longer than it was worth. "superseded" was changed on another device since. */
  why: Code | "too_old" | "superseded";
}

/** What has been done here and not yet confirmed by the server. */
export interface Waiting {
  posts: { id: string; day: number; notBefore: number }[];
  retractions: { id: string; stream: number; counters: Record<string, number> }[];
  endings: Ended[];
  /** Null picture: remove it. Undefined: leave it alone. */
  profile: { base: number; name?: string; picture?: { ref: PictureRef; blob: string } | null } | null;
  card: { day: number; wire: unknown } | null;
}

export interface Local {
  v: number;
  min: number;
  /** The signed call that makes, joins or takes over the account. Sent until it is answered. */
  joining: { op: "register" | "rekey"; body: Record<string, unknown>; /** The epoch it starts, if it does. */ adds: number | null; /** This device had no access before. */ fresh: boolean; /** How things were, for when the server says no. */ before: { people: unknown; rebuilt: boolean } | null } | null;
  /** The keys document to go back to if a change of keys is refused. */
  oldKeysDoc: string;
  /** The list of friends came back from the server and nobody has looked it over. */
  rebuilt: boolean;
  /** The list that came back is an older one, or empty. Friends may have to be added again. */
  friendsLost: boolean;
  /** Told to go. Tried again until the server says it is gone. */
  deleting: boolean;
  people: People;
  /** Which version of `people` the server has. */
  rev: number;
  /** What the server has is not `people`, but something older or damaged. Ours has to be written back. */
  unwritten: boolean;
  /** Who the server says is a friend. Counts only for people who are in `people` too. */
  edges: string[];
  known: Record<string, Knowledge>;
  /** This device's name in friends' replay windows. */
  stream: number;
  cardVersion: number;
  /** Friends have not been told about the latest profile yet. */
  profileDirty: boolean;
  incoming: { uid: string; id: string; box: string; unreadable?: true }[];
  /** Short hashes of requests that made no sense, so none is reported twice. */
  refused: string[];
  feed: FeedItem[];
  own: OwnPost[];
  ownPlaces: { post: string; note: string };
  /** Replies and reactions we may see, on friends' posts and our own. */
  notes: Note[];
  cards: Record<string, CardPayload>;
  /** Friend to a checked JPEG, base64url, and the hash it was fetched for. */
  pictures: Record<string, { hash: string; jpeg: string }>;
  waiting: Waiting;
  /** Things done here that will never be sent, until a sync has reported them. */
  givenUp: GivenUp[];
  /** Posts from a newer version than ours. Read again after an update. */
  later: { from: string; text: string; epoch: number }[];
  /** Parts the owner has switched off, as of the last sync. */
  paused: Part[];
  /** Our devices and the day each was last here, as the server saw it. */
  devices: { id: string; day: number }[];
  updatedAt: number;
  backoff: { retryAt: number; failures: number; code: Code };
}

/** 47 random bits. Not a time, and never the same twice. */
export function newStream(): number {
  return randomBytes(6).reduce((sum, byte) => sum * 256 + byte, 0) % (2 ** 47) + 1;
}

export function newLocal(people: People): Local {
  return {
    v: STORAGE_VERSION,
    min: 1,
    joining: null,
    oldKeysDoc: "",
    rebuilt: false,
    friendsLost: false,
    deleting: false,
    people,
    rev: 0,
    unwritten: false,
    edges: [],
    known: {},
    stream: newStream(),
    cardVersion: 0,
    profileDirty: false,
    incoming: [],
    refused: [],
    feed: [],
    own: [],
    ownPlaces: { post: "", note: "" },
    notes: [],
    cards: {},
    pictures: {},
    waiting: { posts: [], retractions: [], endings: [], profile: null, card: null },
    givenUp: [],
    later: [],
    paused: [],
    devices: [],
    updatedAt: 0,
    backoff: { retryAt: 0, failures: 0, code: "offline" },
  };
}

export function newKnowledge(via: string, name: DisplayName, keys: string[], fromStart: boolean): Knowledge {
  return {
    via,
    name,
    renamedFrom: null,
    keys,
    sent: 0,
    replay: newReplayState(),
    card: { epoch: 0, version: 0 },
    profile: { epoch: 0, version: 0 },
    picture: null,
    places: { ...NOWHERE },
    fromStart,
    unreachable: false,
  };
}

type Loose = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Loose => typeof value === "object" && value !== null && !Array.isArray(value);

/** Same shape as a fresh one? Null in a fresh one means "anything, for now". */
function sameKind(fresh: unknown, stored: unknown): boolean {
  if (fresh === null) return true;
  return stored !== null && typeof stored === typeof fresh && Array.isArray(stored) === Array.isArray(fresh);
}

/** Every field a fresh one has, taken from the stored one where that is usable. The rest rides along. */
function fill<T extends object>(fresh: T, stored: Loose): T {
  const out: T = { ...fresh, ...stored };
  for (const [key, value] of Object.entries(fresh)) if (!sameKind(value, stored[key])) Object.assign(out, { [key]: value as unknown });
  return out;
}

/**
 * Null when it is missing or broken. Our own file, written by us, so this checks
 * for damage and age, not for attacks.
 */
export async function readLocal(stored: string): Promise<Local | "newer" | null> {
  const map = parseJson(stored, 50_000_000);
  if (!isObject(map) || typeof map.min !== "number") return null;
  if (map.min > STORAGE_VERSION) return "newer";
  const people = await readPeople(map.people);
  if (people === "newer") return "newer";
  if (people === null) return null;
  const fresh = newLocal(people);
  const local = fill(fresh, map);
  local.people = people;
  local.v = STORAGE_VERSION;
  local.min = 1;
  local.known = Object.fromEntries(
    people.friends.flatMap((friend) => {
      const known = isObject(map.known) ? map.known[friend.uid] : undefined;
      return isObject(known) ? [[friend.uid, fill(newKnowledge(friend.via, friend.firstName, [], false), known)]] : [];
    }),
  );
  local.waiting = fill(fresh.waiting, isObject(map.waiting) ? map.waiting : {});
  local.ownPlaces = fill(fresh.ownPlaces, isObject(map.ownPlaces) ? map.ownPlaces : {});
  local.backoff = fill(fresh.backoff, isObject(map.backoff) ? map.backoff : {});
  local.paused = local.paused.filter((part) => PARTS.includes(part));
  return local;
}

export function writeLocal(local: Local): string {
  return JSON.stringify({ ...local, people: writePeople(local.people) });
}
