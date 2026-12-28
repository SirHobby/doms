/** What the library knows, as the screens want to see it. */
import { MUSCLE_GROUPS, muscleLabel } from "../../data/muscles";
import type * as Library from "../protocol";
import type {
  ClosedPart,
  Delivery,
  Device,
  FeedPost,
  Friend,
  FriendId,
  FriendsSnapshot,
  Highlight,
  OutgoingRequest,
  PostBody,
  Reply,
  SharedPart,
  SharedWorkout,
} from "../client";
import { canonical } from "../friend-id";
import { HUNDREDTHS } from "./going";
import type { Remembered } from "./memory";
import { wordsOf } from "./words";

type Client = Library.FriendsClient;

const DAY_MS = 86_400_000;
/** As long as the library lets a request wait. It drops them two days later. */
export const REQUEST_DAYS = 14;

/**
 * A post's number is only its author's: two people can have the same one. No
 * account name has a dot in it.
 */
export const postId = (owner: string, id: string): string => `${owner}.${id}`;

export function readPostId(both: string): { owner: string; id: string } {
  const dot = both.indexOf(".");
  return { owner: both.slice(0, Math.max(0, dot)), id: both.slice(dot + 1) };
}

/** The part of the picture that comes from the library, asked for afresh. */
export function view(
  client: Client,
  requests: readonly Library.FriendRequest[],
  remembered: Remembered,
  unreadable: readonly FeedPost[],
  now: number,
  /** The same for two names that look alike, in whatever letters. The library's own. */
  lookOf: (name: string) => string,
): Omit<FriendsSnapshot, "account" | "restoring" | "problem" | "sharing"> {
  const me = client.me();
  // The screens know you by the ID you give out, and friends by their account:
  // nobody is ever told a friend's ID, not even their friends.
  const myId = canonical(me.friendId);
  const friends = client.people();
  const closed = client.paused();
  const known = new Set(friends.map((friend) => friend.uid));
  const { unsend, owed, leaving } = remembered;
  // Accepted a moment ago, they are on both lists until the next look. Left on this
  // one they would be warned about for having the name of a friend: their own.
  const open = requests.filter(({ uid }) => !known.has(uid));
  const asking = open.map(({ uid, name }) => ({ uid, look: lookOf(name) }));
  return {
    me: { id: myId, name: me.name, picture: me.picture },
    friends: friends.map((friend) => friendFrom(client, friend)),
    incoming: open.map(({ uid, name }) => {
      const look = lookOf(name);
      return {
        id: uid,
        name,
        // Not sent along with a request. A stranger has no picture here.
        picture: null,
        state: remembered.checking.includes(uid) ? "checking" : "open",
        // Like a friend, like you, like us, or like somebody else who is asking: then
        // one of the two may only know that the other is about to.
        lookalike:
          client.lookalikes(name).length > 0 ||
          look === lookOf(me.name) ||
          posesAsUs(name) ||
          asking.some((other) => other.uid !== uid && other.look === look),
      };
    }),
    unreadableRequests: client.unreadableRequests(),
    outgoing: client.outgoing().map((asked) => outgoingFrom(asked, now)),
    posts: [
      ...client.feed().map((post) => postFrom(client, myId, post, remembered)),
      ...unreadable.filter((post) => known.has(post.author)),
    ]
      .filter((post) => !unsend.includes(post.id))
      .sort((a, b) => b.at - a.at),
    pending: {
      deletions: owed.posts.length + unsend.length,
      goodbyes: owed.friends.length,
      account: me.leaving || leaving === "asked",
    },
    // The library says so until the list has been looked over. Whoever finds nobody
    // on it then still has to be told why.
    friendsLost: me.friendsLost || (remembered.friendsLost && friends.length === 0),
    updatedAt: client.updatedAt || null,
    devices: client.devices().map((one) => deviceFrom(one, client.updatedAt > 0)),
    closed: closed.flatMap((part): ClosedPart[] =>
      part === "all" ? ["everything"] : part === "replies" ? [] : [part],
    ),
  };
}

// --- people -----------------------------------------------------------------

function friendFrom(client: Client, friend: Library.Person): Friend {
  const { uid, shown, renamedFrom, wasCalled, lookalike, unreachable } = friend;
  const card = client.cardOf(uid);
  const before = renamedFrom ?? wasCalled;
  return {
    id: uid,
    name: shown,
    picture: client.pictureOf(uid),
    stats:
      card?.last == null
        ? null
        : {
            weekStreak: card.streak,
            bestStreak: card.best,
            monthWorkouts: card.sessions.month,
            asOf: card.last,
          },
    rename: before === null ? null : { from: before, seen: renamedFrom === null },
    lookalike: lookalike || posesAsUs(shown),
    unreachable,
  };
}

const plain = (name: string): string => name.normalize("NFKC").toLowerCase();

/** "DOMS support" asking for a recovery code must not look like the app talking. */
const posesAsUs = (name: string): boolean => plain(name).replace(/[^a-z0-9]/g, "").startsWith("doms");

function outgoingFrom(
  { friendId, day }: { friendId: string; day: number },
  now: number,
): OutgoingRequest {
  const age = Math.floor(now / DAY_MS) - day;
  return { id: canonical(friendId), expired: age > REQUEST_DAYS, isRecent: age <= 1 };
}

/** Just brought back, only this device is known to be in use. The server has not said when the others were. */
function deviceFrom({ id, kind, lastDay, isThis }: Library.DeviceView, hasNews: boolean): Device {
  return {
    id,
    kind,
    lastDay: isThis || hasNews ? new Date(lastDay * DAY_MS).toISOString().slice(0, 10) : "",
    isThis,
  };
}

// --- posts ------------------------------------------------------------------

function deliveryOf({ id, waiting }: Library.PostView, toNobody: readonly string[]): Delivery {
  if (waiting) return "waiting";
  return toNobody.includes(id) ? "nobody" : "sent";
}

/**
 * What can be news about a post: a friend's post itself, and on one of yours what
 * was done with it. These are the ids that go on the list of what has been seen.
 */
export function newsIds(
  { id, mine }: { id: string; mine: boolean },
  replies: readonly { id: string }[],
  reactions: readonly { by: string }[],
): string[] {
  if (!mine) return [id];
  return [...replies.map((reply) => `${id}.${reply.id}`), ...reactions.map(({ by }) => `${id}.${by}`)];
}

function postFrom(
  client: Client,
  myId: FriendId,
  view: Library.PostView,
  { seen, replies: unsent, unwanted, toNobody }: Remembered,
): FeedPost {
  const id = postId(view.owner, view.id);
  const mine = view.by === "me";
  const idOf = (by: Library.Author): FriendId => (by === "me" ? myId : by.uid);
  const arrived = new Set(view.replies.map((reply) => reply.id));
  const gone = new Set(unwanted.flatMap((reply) => (reply.post === id ? [reply.id] : [])));
  const isAnswer = (by: Library.Author, what: string) =>
    mine && by !== "me" && !seen.includes(`${id}.${what}`) ? { isNew: true } : {};
  return {
    id,
    author: idOf(view.by),
    // A changed app can put any time on a post. It can't be from after it got here.
    at: mine ? view.at : Math.min(view.at, client.updatedAt),
    isNew: !mine && !seen.includes(id),
    delivery: mine ? deliveryOf(view, toNobody) : null,
    body: bodyFrom(view.post),
    reactions: view.reactions.map(({ by, emoji }) => ({ by: idOf(by), emoji, ...isAnswer(by, idOf(by)) })),
    replies: [
      ...view.replies
        .filter((reply) => !gone.has(reply.id))
        .map((reply): Reply => ({
          id: reply.id,
          author: reply.text === null ? null : idOf(reply.by),
          at: reply.at,
          text: reply.text === null ? null : wordsOf(reply.text),
          state: "sent",
          ...isAnswer(reply.by, reply.id),
        })),
      // Yours that nobody has confirmed, unless it turns out to be there already.
      ...unsent
        .filter((reply) => reply.post === id && !arrived.has(reply.id))
        .map(({ id: reply, at, text, state }): Reply => ({ id: reply, author: myId, at, text, state })),
    ],
    // While the service has replies switched off, nobody can write one here.
    repliesClosed: !view.repliesOpen || client.paused().includes("replies"),
  };
}

function bodyFrom(post: Library.PostView["post"]): PostBody {
  switch (post.kind) {
    case "streak":
      return { kind: "streak", weeks: post.weeks };
    case "quote":
      return {
        kind: "quote",
        text: wordsOf(post.text),
        by: post.credit === null ? null : wordsOf(post.credit),
      };
    case "workout":
      return { kind: "workout", workout: workoutFrom(post), highlight: highlightFrom(post.highlight) };
  }
}

function highlightFrom(highlight: Library.Highlight | null): Highlight | null {
  return highlight?.kind === "record"
    ? { ...highlight, weight: highlight.weight / HUNDREDTHS }
    : highlight;
}

function workoutFrom(workout: Library.WorkoutView): SharedWorkout {
  return {
    day: workout.date,
    workout: workout.template,
    name: workout.name === null ? null : wordsOf(workout.name),
    activities: workout.activities.map(({ name, minutes }) => ({ name: wordsOf(name), minutes })),
    parts: [
      ...Object.entries(workout.sets).map(([id, sets]) => ({ id, label: muscleLabel(id), sets })),
      ...workout.own.map(({ name, sets }) => partFrom(wordsOf(name), sets)),
    ],
    lifts: workout.lifts.map(({ id, sets, weights }) => ({
      id,
      sets,
      weights: weights === null ? null : weights.map((weight) => weight / HUNDREDTHS),
    })),
    unit: workout.unit,
    minutes: workout.minutes,
  };
}

/** Smaller body parts of ours travel by name, next to the ones people made up. */
function partFrom(label: string, sets: number): SharedPart {
  const ours = MUSCLE_GROUPS.find((muscle) => muscle.label === label);
  // With a colon in it, so no id a friend thinks up can pass for one of ours.
  return { id: ours?.id ?? `typed:${label}`, label, sets };
}

/**
 * A post that arrived and could not be opened. The library says whose it was and
 * no more, so it stands where it was noticed, for as long as the app stays open.
 */
export function unreadablePost(author: string, at: number): FeedPost {
  return {
    id: postId(author, "unreadable"),
    author,
    at,
    isNew: false,
    delivery: null,
    body: { kind: "unreadable" },
    reactions: [],
    replies: [],
    repliesClosed: true,
  };
}


// --- the same thing twice ---------------------------------------------------

/**
 * `next`, but made of the parts of `before` that did not change. Screens compare
 * by identity, and would otherwise redraw every picture after every call.
 */
export function keep<T>(before: unknown, next: T): T {
  return same(before, next) as T;
}

function same(before: unknown, next: unknown): unknown {
  if (Object.is(before, next)) return before;
  if (typeof before !== "object" || typeof next !== "object" || !before || !next) return next;
  if (before instanceof Uint8Array || next instanceof Uint8Array) {
    const equal =
      before instanceof Uint8Array &&
      next instanceof Uint8Array &&
      before.length === next.length &&
      before.every((byte, at) => byte === next[at]);
    return equal ? before : next;
  }
  if (Array.isArray(before) !== Array.isArray(next)) return next;
  const old = new Map<string, unknown>(Object.entries(before));
  const entries = Object.entries(next).map(([key, value]): [string, unknown] => [key, same(old.get(key), value)]);
  if (entries.length === old.size && entries.every(([key, value]) => old.has(key) && Object.is(old.get(key), value))) {
    return before;
  }
  return Array.isArray(next) ? entries.map(([, value]) => value) : Object.fromEntries(entries);
}
